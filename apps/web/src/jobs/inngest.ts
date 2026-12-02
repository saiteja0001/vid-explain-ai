import "server-only";
import { cron, eventType, Inngest } from "inngest";
import { z } from "zod";
import { getApplicationDatabase } from "../db/client";
import { jobIdPattern } from "./contracts";
import { ensureGenerationSchema } from "./migration";
import {
  dispatchGeneration,
  generationEvent,
  reconcileGeneration,
  runGeneration,
} from "./worker";

export const loopback = (hostname: string) =>
  ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
function localOrigin(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" &&
      loopback(url.hostname) &&
      url.origin === value
      ? value
      : null;
  } catch {
    return null;
  }
}

const devOrigin =
  process.env.NODE_ENV === "development" &&
  !process.env.VERCEL &&
  localOrigin(process.env.BETTER_AUTH_URL) &&
  localOrigin(process.env.INNGEST_LOCAL_URL);
export const localInngest = Boolean(devOrigin);
export const inngest = new Inngest({
  id: "videxplain-ai",
  isDev: localInngest,
  ...(devOrigin && { baseUrl: devOrigin }),
  fetch(input, init) {
    const timeout = AbortSignal.timeout(10_000);
    return fetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    });
  },
});

const requested = eventType(generationEvent, {
  schema: z.strictObject({ jobId: z.string().regex(jobIdPattern) }),
});
export const runRequestedGeneration = inngest.createFunction(
  {
    id: "run-generation-preflight",
    triggers: [requested],
  },
  async ({ event, step }) =>
    step.run("check-frozen-generation-input", async () => {
      const db = getApplicationDatabase();
      await ensureGenerationSchema(db);
      await runGeneration(db, event.data.jobId);
    }),
);

export const maintainGenerationQueue = inngest.createFunction(
  {
    id: "maintain-generation-queue",
    triggers: [cron("* * * * *")],
    concurrency: 1,
  },
  async ({ step }) => {
    await step.run("reconcile-interrupted-jobs", async () => {
      const db = getApplicationDatabase();
      await ensureGenerationSchema(db);
      return reconcileGeneration(db);
    });
    await step.run("dispatch-pending-generation-events", async () => {
      const db = getApplicationDatabase();
      await ensureGenerationSchema(db);
      return dispatchGeneration(db, (event) => inngest.send(event));
    });
  },
);
