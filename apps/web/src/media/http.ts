import "server-only";
import { timingSafeEqual } from "node:crypto";
import { MongoServerError } from "mongodb";
import { z } from "zod";
import { parseAuthOrigin } from "../auth/config";
import { getApplicationDatabase } from "../db/client";
import { HttpError, readJson } from "../http";
import {
  emptyQuery,
  projectResponse,
  routeId,
  validate,
} from "../projects/http";
import { publishingConfig } from "../publishing/config";
import { ensurePublishingSchema } from "../publishing/migration";
import { authorizePublishGrant } from "../publishing/store";
import { ensureMediaSchema } from "./migration";
import {
  assetIdPattern,
  digestPattern,
  grantTokenPattern,
  mediaAuthorizationBytes,
  mediaClockSkewMs,
  mediaHeaders,
  mediaSignature,
  origin,
} from "./protocol";
import {
  authorizeMediaGrant,
  issueMediaGrant,
  listAssets,
  revokeMediaGrants,
} from "./repository";

type Route = { params: Promise<{ id: string }> };
const assetId = z.string().regex(assetIdPattern);
const issueInput = z.strictObject({ purpose: z.enum(["preview", "download"]) });
const listInput = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.int().max(50))
    .default(20),
  cursor: assetId.optional(),
});
const authorizeInput = z.strictObject({
  token: z.string().regex(grantTokenPattern),
  method: z.enum(["GET", "HEAD"]),
  range: z.string().max(256).optional(),
});
const noncePattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function readAssets(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    const search = new URL(request.url).searchParams;
    const values = Object.fromEntries(search);
    const { limit, cursor } = validate(
      listInput,
      search.size === Object.keys(values).length ? values : null,
    );
    const projectId = await routeId(route);
    await ensureMediaSchema(db);
    const result = await listAssets(
      db,
      { ownerId: owner, projectId },
      limit,
      cursor,
    );
    return Response.json({ ...result, meta: { requestId } }, { headers });
  });
}

async function routeAsset(route: Route) {
  const parsed = assetId.safeParse((await route.params).id);
  if (!parsed.success)
    throw new HttpError(404, "NOT_FOUND", "Media was not found.");
  return parsed.data;
}

function gatewayOrigin() {
  const gateway = origin(process.env.MEDIA_GATEWAY_URL);
  if (!gateway || (process.env.MEDIA_SERVICE_SECRET?.length ?? 0) < 32)
    throw new HttpError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "The private media gateway is not configured.",
    );
  return gateway;
}

export function createMediaGrant(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const id = await routeAsset(route);
    const { purpose } = validate(issueInput, await readJson(request));
    const base = gatewayOrigin();
    await ensureMediaSchema(db);
    const { token, ...data } = await issueMediaGrant(db, owner, id, purpose);
    headers.set("Referrer-Policy", "no-referrer");
    return Response.json(
      { data: { ...data, url: `${base}/media/${token}` }, meta: { requestId } },
      { headers },
    );
  });
}

export function revokeMedia(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    const id = await routeAsset(route);
    validate(z.strictObject({}), await readJson(request));
    await ensureMediaSchema(db);
    await revokeMediaGrants(db, owner, id);
    return Response.json(
      { data: { revoked: true }, meta: { requestId } },
      { headers },
    );
  });
}

async function serviceBody(request: Request) {
  if (Number(request.headers.get("content-length")) > mediaAuthorizationBytes)
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(mediaAuthorizationBytes);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done)
        return new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(buffer.subarray(0, offset));
      if (offset + value.byteLength > buffer.length) {
        void reader.cancel().catch(() => {});
        return null;
      }
      buffer.set(value, offset);
      offset += value.byteLength;
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

const denied = () =>
  Response.json(
    { error: { code: "NOT_FOUND" } },
    { status: 404, headers: mediaHeaders },
  );
const unavailable = () =>
  Response.json(
    { error: { code: "SERVICE_UNAVAILABLE" } },
    { status: 503, headers: mediaHeaders },
  );

export async function authorizeMedia(request: Request) {
  const secret = process.env.MEDIA_SERVICE_SECRET;
  if (!secret || secret.length < 32) return unavailable();
  const time = request.headers.get("x-media-time") ?? "";
  const nonce = request.headers.get("x-media-nonce") ?? "";
  const signature = request.headers.get("x-media-signature") ?? "";
  if (
    new URL(request.url).searchParams.size ||
    !/^\d{13}$/.test(time) ||
    !noncePattern.test(nonce) ||
    !digestPattern.test(signature) ||
    Math.abs(Date.now() - Number(time)) >= mediaClockSkewMs
  )
    return denied();
  try {
    const body = await serviceBody(request);
    if (body === null) return denied();
    const expected = await mediaSignature(secret, body, time, nonce);
    if (
      !timingSafeEqual(
        Buffer.from(signature, "hex"),
        Buffer.from(expected, "hex"),
      ) ||
      Math.abs(Date.now() - Number(time)) >= mediaClockSkewMs
    )
      return denied();
    let input: unknown;
    try {
      input = JSON.parse(body);
    } catch {
      return denied();
    }
    const parsed = authorizeInput.safeParse(input);
    if (!parsed.success) return denied();
    const db = getApplicationDatabase();
    await ensureMediaSchema(db);
    const now = new Date();
    await db
      .collection<{
        _id: string;
        schemaVersion: 1;
        createdAt: Date;
        updatedAt: Date;
        expiresAt: Date;
      }>("mediaServiceNonces")
      .insertOne({
        _id: nonce,
        schemaVersion: 1,
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + 2 * mediaClockSkewMs),
      });
    let data = await authorizeMediaGrant(db, parsed.data.token);
    const appOrigin = parseAuthOrigin(process.env.BETTER_AUTH_URL)?.origin;
    if (!data && appOrigin && publishingConfig(appOrigin)) {
      await ensurePublishingSchema(db);
      data = await authorizePublishGrant(db, parsed.data.token);
    }
    return data ? Response.json({ data }, { headers: mediaHeaders }) : denied();
  } catch (error) {
    return error instanceof MongoServerError && error.code === 11000
      ? denied()
      : unavailable();
  }
}
