import {
  browserMediaTypes,
  digestPattern,
  grantTokenPattern,
  maxMediaBytes,
  mediaAuthorizePath,
  mediaHeaders,
  mediaSignature,
  objectKeyPattern,
  origin,
  type MediaAuthorization,
} from "../web/src/media/protocol.ts";

type R2Metadata = {
  size: number;
  etag: string;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
};
type ByteRange = { offset: number; length: number };
export type MediaBucket = {
  head(key: string): Promise<R2Metadata | null>;
  get(
    key: string,
    options: {
      range?: ByteRange;
      onlyIf: { etagMatches: string };
    },
  ): Promise<(R2Metadata & { body?: ReadableStream<Uint8Array> }) | null>;
};
export type MediaGatewayEnv = {
  MEDIA_APP_ORIGIN: string;
  MEDIA_SERVICE_SECRET: string;
  MEDIA_BUCKET: MediaBucket;
};

export function parseByteRange(
  header: string,
  bytes: number,
): ByteRange | null {
  if (header.length > 256) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const length = BigInt(bytes);
  if (!match[1]) {
    const suffix = BigInt(match[2]);
    if (!suffix) return null;
    const count = suffix < length ? suffix : length;
    return { offset: Number(length - count), length: Number(count) };
  }
  const start = BigInt(match[1]);
  const end = match[2] ? BigInt(match[2]) : length - 1n;
  if (start >= length || end < start) return null;
  return {
    offset: Number(start),
    length: Number((end < length ? end + 1n : length) - start),
  };
}

function mediaMetadata(value: unknown): value is MediaAuthorization {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<MediaAuthorization>;
  return (
    typeof row.objectKey === "string" &&
    objectKeyPattern.test(row.objectKey) &&
    typeof row.sha256 === "string" &&
    digestPattern.test(row.sha256) &&
    typeof row.bytes === "number" &&
    Number.isInteger(row.bytes) &&
    row.bytes > 0 &&
    row.bytes <= maxMediaBytes &&
    typeof row.contentType === "string" &&
    browserMediaTypes.includes(row.contentType) &&
    (row.disposition === "inline" || row.disposition === "attachment")
  );
}

function bytesMatch(object: R2Metadata, asset: MediaAuthorization) {
  return (
    object.size === asset.bytes &&
    object.httpMetadata?.contentType === asset.contentType &&
    object.customMetadata?.sha256 === asset.sha256
  );
}

export async function serveMedia(
  request: Request,
  env: MediaGatewayEnv,
  authorizeFetch = fetch,
) {
  const app = origin(env.MEDIA_APP_ORIGIN);
  const requestedOrigin = request.headers.get("origin");
  const headers = new Headers(mediaHeaders);
  headers.set("Vary", "Origin");
  const reject = (status: number) => new Response(null, { status, headers });
  if (!app || (env.MEDIA_SERVICE_SECRET?.length ?? 0) < 32 || !env.MEDIA_BUCKET)
    return reject(503);
  if (requestedOrigin && requestedOrigin !== app) return reject(404);
  if (requestedOrigin === app) {
    headers.set("Access-Control-Allow-Origin", app);
    headers.set(
      "Access-Control-Expose-Headers",
      "Accept-Ranges, Content-Range, ETag, Content-Disposition",
    );
  }
  const url = new URL(request.url);
  const token = url.pathname.startsWith("/media/") ? url.pathname.slice(7) : "";
  if (url.search || !grantTokenPattern.test(token)) return reject(404);
  if (request.method === "OPTIONS" && requestedOrigin === app) {
    headers.set("Access-Control-Allow-Methods", "GET, HEAD");
    headers.set("Access-Control-Allow-Headers", "Range, If-Range");
    return reject(204);
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    headers.set("Allow", "GET, HEAD, OPTIONS");
    return reject(405);
  }
  const range = request.method === "GET" ? request.headers.get("range") : null;
  try {
    const body = JSON.stringify({
      token,
      method: request.method,
      ...(range && range.length <= 256 && { range }),
    });
    const time = String(Date.now());
    const nonce = crypto.randomUUID();
    const authorization = await authorizeFetch(`${app}${mediaAuthorizePath}`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
      headers: {
        "Content-Type": "application/json",
        "x-media-time": time,
        "x-media-nonce": nonce,
        "x-media-signature": await mediaSignature(
          env.MEDIA_SERVICE_SECRET,
          body,
          time,
          nonce,
        ),
      },
      body,
    });
    if (authorization.status !== 200) {
      void authorization.body?.cancel().catch(() => {});
      return reject(authorization.status === 404 ? 404 : 503);
    }
    const { data } = await authorization.json();
    if (!mediaMetadata(data)) return reject(503);
    const asset = data;
    const head = await env.MEDIA_BUCKET.head(asset.objectKey);
    if (!head) return reject(404);
    if (!bytesMatch(head, asset)) return reject(503);
    const etag = `"${asset.sha256}"`;
    const ifRange = request.headers.get("if-range");
    const useRange = range !== null && (ifRange === null || ifRange === etag);
    const slice = useRange ? parseByteRange(range, asset.bytes) : null;
    headers.set("Accept-Ranges", "bytes");
    if (useRange && !slice) {
      headers.set("Content-Range", `bytes */${asset.bytes}`);
      return reject(416);
    }

    let stream: ReadableStream<Uint8Array> | null = null;
    if (request.method === "GET") {
      const object = await env.MEDIA_BUCKET.get(asset.objectKey, {
        ...(slice && { range: slice }),
        onlyIf: { etagMatches: head.etag },
      });
      if (!object) return reject(404);
      if (
        !object.body ||
        !bytesMatch(object, asset) ||
        object.etag !== head.etag
      ) {
        void object.body?.cancel().catch(() => {});
        return reject(503);
      }
      stream = object.body;
    }
    const filename = asset.objectKey.split("/").at(-1);
    headers.set(
      "Content-Disposition",
      `${asset.disposition}; filename="${filename}"`,
    );
    headers.set("Content-Type", asset.contentType);
    headers.set("Content-Length", String(slice?.length ?? asset.bytes));
    headers.set("ETag", etag);
    if (slice)
      headers.set(
        "Content-Range",
        `bytes ${slice.offset}-${slice.offset + slice.length - 1}/${asset.bytes}`,
      );
    return new Response(stream, { status: slice ? 206 : 200, headers });
  } catch {
    return reject(503);
  }
}

export default {
  fetch: (request: Request, env: MediaGatewayEnv) => serveMedia(request, env),
};
