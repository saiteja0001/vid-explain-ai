import "server-only";
import { z } from "zod";
import { HttpError, readJson } from "../http";
import { createR2MediaStore } from "../media/r2";
import { commandKey } from "../projects/contracts";
import {
  emptyQuery,
  projectResponse,
  routeId,
  validate,
} from "../projects/http";
import { overridesSchema } from "../render/captions";
import { videoIdPattern } from "./contracts";
import { ensureVideoSchema } from "./migration";
import { listVideos, readVideo, reviewVideo } from "./repository";
import { readCaptionReview, reviseVideo } from "./revisions";

type Route = { params: Promise<{ id: string }> };
const id = z.string().regex(videoIdPattern);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const approval = z.strictObject({
  expectedOutputHash: hash,
  expectedRenderSpecHash: hash,
  approve: z.literal(true),
});
const selection = z.strictObject({
  expectedProjectRevision: z.int().min(1).max(2_147_483_647),
});
const list = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.int().max(50))
    .default(20),
  cursor: z.string().optional(),
});
async function videoId(route: Route) {
  const result = id.safeParse((await route.params).id);
  if (!result.success)
    throw new HttpError(404, "NOT_FOUND", "Video not found.");
  return result.data;
}

export function getProjectVideos(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    const projectId = await routeId(route);
    const query = new URL(request.url).searchParams;
    const raw = Object.fromEntries(query);
    const { limit, cursor } = validate(
      list,
      query.size === Object.keys(raw).length ? raw : null,
    );
    if (cursor !== undefined && !videoIdPattern.test(cursor))
      throw new HttpError(
        400,
        "INVALID_CURSOR",
        "Refresh the video list before loading more.",
      );
    await ensureVideoSchema(db);
    const result = await listVideos(
      db,
      { ownerId: owner, projectId },
      limit,
      cursor,
    );
    return Response.json({ ...result, meta: { requestId } }, { headers });
  });
}

export function getVideoVersion(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const version = await videoId(route);
    await ensureVideoSchema(db);
    return Response.json(
      { data: await readVideo(db, owner, version), meta: { requestId } },
      { headers },
    );
  });
}

function command(request: Request, route: Route, action: "approve" | "select") {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const version = await videoId(route);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const body = await readJson(request);
    const input =
      action === "approve"
        ? { action, ...validate(approval, body) }
        : { action, ...validate(selection, body) };
    await ensureVideoSchema(db);
    const { data, replayed } = await reviewVideo(
      db,
      owner,
      version,
      key,
      input,
    );
    if (replayed) headers.set("Idempotency-Replayed", "true");
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}

export const approveVideoVersion = (request: Request, route: Route) =>
  command(request, route, "approve");
export const selectVideoVersion = (request: Request, route: Route) =>
  command(request, route, "select");

const regenerate = z.strictObject({ expectedRenderSpecHash: hash });
const reviseCaptions = regenerate.extend({ overrides: overridesSchema });
export function getVideoCaptions(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const version = await videoId(route);
    await ensureVideoSchema(db);
    const data = await readCaptionReview(
      db,
      owner,
      version,
      createR2MediaStore,
      request.signal,
    );
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}

function revision(request: Request, route: Route, captions: boolean) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const version = await videoId(route);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const body = await readJson(request);
    const input = captions
      ? validate(reviseCaptions, body)
      : validate(regenerate, body);
    await ensureVideoSchema(db);
    const { data, replayed } = await reviseVideo(
      db,
      owner,
      version,
      key,
      input,
      createR2MediaStore,
      process.env.VIDEO_RENDER_MODE === "local",
      request.signal,
    );
    if (replayed) headers.set("Idempotency-Replayed", "true");
    return Response.json(
      { data, meta: { requestId } },
      { headers, status: 202 },
    );
  });
}

export const patchVideoCaptions = (request: Request, route: Route) =>
  revision(request, route, true);
export const regenerateVideoVersion = (request: Request, route: Route) =>
  revision(request, route, false);
