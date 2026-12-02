import "server-only";
import { z } from "zod";
import { HttpError, readJson } from "../http";
import { commandKey } from "../projects/contracts";
import {
  emptyQuery,
  projectResponse,
  routeId,
  validate,
} from "../projects/http";
import { readRenderConfig } from "../render/config";
import { ensureVideoSchema } from "../videos/migration";
import { jobIdPattern } from "./contracts";
import { ensureGenerationSchema, ensureRenderSchema } from "./migration";
import {
  cancelGeneration,
  latestGeneration,
  queueGeneration,
  readGeneration,
} from "./repository";

type Route = { params: Promise<{ id: string }> };
const idFormat = z.string().regex(jobIdPattern);
const revision = z.int().min(1).max(2_147_483_647);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const generationInput = z.strictObject({
  storyboardId: z.string().regex(/^stb_[a-f0-9]{32}$/),
  approvalId: z.string().regex(/^apr_[a-f0-9]{32}$/),
  expectedDraftRevision: revision,
  expectedDraftHash: hash,
  expectedContentHash: hash,
  confirm: z.literal(true),
  acknowledgePossibleRepeat: z.literal(true).optional(),
});

async function jobId(route: Route) {
  const id = idFormat.safeParse((await route.params).id);
  if (!id.success)
    throw new HttpError(404, "NOT_FOUND", "Generation job not found.");
  return id.data;
}

export function readLatestGeneration(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const projectId = await routeId(route);
    await ensureGenerationSchema(db);
    const data = await latestGeneration(db, { ownerId: owner, projectId });
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}

export function startGeneration(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const projectId = await routeId(route);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const input = validate(generationInput, await readJson(request));
    await ensureGenerationSchema(db);
    if (process.env.VIDEO_RENDER_MODE === "local") {
      await ensureRenderSchema(db);
      await ensureVideoSchema(db);
    }
    const { data, replayed } = await queueGeneration(
      db,
      { ownerId: owner, projectId },
      key,
      input,
      readRenderConfig,
    );
    if (replayed) headers.set("Idempotency-Replayed", "true");
    return Response.json(
      { data, meta: { requestId } },
      { headers, status: 202 },
    );
  });
}

export function readJob(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const id = await jobId(route);
    await ensureGenerationSchema(db);
    const data = await readGeneration(db, owner, id);
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}

export function cancelJob(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const id = await jobId(route);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const { expectedRevision } = validate(
      z.strictObject({ expectedRevision: revision }),
      await readJson(request),
    );
    await ensureGenerationSchema(db);
    const { data, replayed } = await cancelGeneration(
      db,
      owner,
      id,
      key,
      expectedRevision,
    );
    if (replayed) headers.set("Idempotency-Replayed", "true");
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}
