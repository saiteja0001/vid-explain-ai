import "server-only";
import { after } from "next/server";
import { parseAuthOrigin } from "../auth/config";
import { getApplicationDatabase } from "../db/client";
import { HttpError, readJson } from "../http";
import { commandKey } from "../projects/contracts";
import {
  emptyQuery,
  projectResponse,
  routeId,
  validate,
} from "../projects/http";
import { ensureVideoSchema } from "../videos/migration";
import {
  type PublishingConfig,
  publishingConfig,
  publishingRequestConfig,
} from "./config";
import {
  actionInput,
  createInput,
  historyQuery,
  intentId,
  type PublishAction,
  replaceInput,
} from "./contracts";
import { ensurePublishingSchema } from "./migration";
import {
  changeIntent,
  createIntent,
  listIntents,
  readIntent,
  replaceIntent,
} from "./repository";
import { authenticatePublishTick } from "./scheduler-auth";
import { runPublishBatch, runPublishTick } from "./worker";

type Database = ReturnType<typeof getApplicationDatabase>;
type Route = { params: Promise<{ id: string }> };
async function verify(idRoute: Route) {
  const result = intentId.safeParse((await idRoute.params).id);
  if (!result.success)
    throw new HttpError(404, "NOT_FOUND", "Publication was not found.");
  return result.data;
}

function wake(db: Database, config: PublishingConfig | null) {
  if (config)
    after(async () => {
      try {
        await runPublishTick(db, config);
      } catch {
        console.error("Instagram publication tick failed.");
      }
    });
}

export function create(request: Request) {
  return projectResponse(
    request,
    async ({ db, owner, config, headers, requestId }) => {
      emptyQuery(request);
      const key = validate(
        commandKey,
        request.headers.get("Idempotency-Key"),
      );
      const input = validate(createInput, await readJson(request));
      const publishing = publishingRequestConfig(config.origin);
      await ensurePublishingSchema(db);
      if (publishing) await ensureVideoSchema(db);
      const { data, replayed } = await createIntent(
        db,
        owner,
        key,
        input,
        publishing,
      );
      headers.set("Location", `/api/publish-intents/${data.id}`);
      if (replayed) headers.set("Idempotency-Replayed", "true");
      wake(db, publishingConfig(config.origin));
      return Response.json(
        { data, meta: { requestId } },
        { status: 201, headers },
      );
    },
  );
}

export function history(request: Request, route: Route) {
  return projectResponse(
    request,
    async ({ db, owner, config, headers, requestId }) => {
      const id = await routeId(route);
      const search = new URL(request.url).searchParams;
      const values = Object.fromEntries(search);
      if (search.size !== Object.keys(values).length)
        throw new HttpError(
          422,
          "INVALID_QUERY",
          "Use each query parameter once.",
        );
      const result = await listIntents(
        db,
        owner,
        id,
        validate(historyQuery, values),
      );
      wake(db, publishingConfig(config.origin));
      return Response.json({ ...result, meta: { requestId } }, { headers });
    },
    ensurePublishingSchema,
  );
}

export function read(request: Request, route: Route) {
  return projectResponse(
    request,
    async ({ db, owner, config, headers, requestId }) => {
      emptyQuery(request);
      const data = await readIntent(db, owner, await verify(route));
      wake(db, publishingConfig(config.origin));
      return Response.json({ data, meta: { requestId } }, { headers });
    },
    ensurePublishingSchema,
  );
}

export function change(
  request: Request,
  route: Route,
  action: PublishAction,
) {
  return projectResponse(
    request,
    async ({ db, owner, config, headers, requestId }) => {
      emptyQuery(request);
      const id = await verify(route);
      const key = validate(
        commandKey,
        request.headers.get("Idempotency-Key"),
      );
      const { expectedRevision } = validate(
        actionInput,
        await readJson(request),
      );
      const publishing = publishingRequestConfig(config.origin);
      if (publishing && action === "retry") await ensureVideoSchema(db);
      const { data, replayed } = await changeIntent(
        db,
        owner,
        id,
        key,
        action,
        expectedRevision,
        publishing,
      );
      if (replayed) headers.set("Idempotency-Replayed", "true");
      wake(db, publishingConfig(config.origin));
      return Response.json({ data, meta: { requestId } }, { headers });
    },
    ensurePublishingSchema,
  );
}

export function replace(request: Request, route: Route) {
  return projectResponse(
    request,
    async ({ db, owner, config, headers, requestId }) => {
      emptyQuery(request);
      const id = await verify(route);
      const key = validate(
        commandKey,
        request.headers.get("Idempotency-Key"),
      );
      const input = validate(replaceInput, await readJson(request));
      const publishing = publishingRequestConfig(config.origin);
      if (publishing) await ensureVideoSchema(db);
      const { data, replayed } = await replaceIntent(
        db,
        owner,
        id,
        key,
        input,
        publishing,
      );
      if (replayed) headers.set("Idempotency-Replayed", "true");
      wake(db, publishingConfig(config.origin));
      return Response.json({ data, meta: { requestId } }, { headers });
    },
    ensurePublishingSchema,
  );
}

async function emptyTickBody(request: Request) {
  const length = request.headers.get("Content-Length");
  if (length !== null && length !== "0") return false;
  if (!request.body) return true;
  const reader = request.body.getReader();
  try {
    const { done } = await reader.read();
    if (!done) void reader.cancel().catch(() => {});
    return done;
  } catch {
    return false;
  } finally {
    reader.releaseLock();
  }
}

export async function tick(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const origin = parseAuthOrigin(process.env.BETTER_AUTH_URL)?.origin;
  const config = origin && publishingConfig(origin);
  const auth = request.headers.get("Authorization") ?? "";
  if (
    !origin ||
    !config ||
    !(await authenticatePublishTick(
      auth,
      config,
      `${origin}/api/internal/publish-tick`,
    ))
  )
    return new Response(null, { status: 404, headers });
  if (
    new URL(request.url).searchParams.size ||
    !(await emptyTickBody(request))
  )
    return new Response(null, { status: 400, headers });
  try {
    const db = getApplicationDatabase();
    await ensurePublishingSchema(db);
    await ensureVideoSchema(db);
    const advanced = await runPublishBatch(db, config);
    return Response.json({ advanced }, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
