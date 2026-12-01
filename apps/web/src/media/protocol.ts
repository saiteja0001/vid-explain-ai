export const mediaAuthorizePath = "/api/internal/media-authorize";
export const mediaGrantLifetimeMs = 10 * 60 * 1_000;
export const mediaClockSkewMs = 30_000;
export const mediaAuthorizationBytes = 4_096;
export const maxMediaBytes = 64 * 1024 * 1024;
export const grantTokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const digestPattern = /^[a-f0-9]{64}$/;
export const assetIdPattern = /^ast_[a-f0-9]{32}$/;
export const objectKeyPattern =
  /^owners\/[a-f0-9]{64}\/projects\/prj_[A-Za-z0-9_-]{16,64}\/assets\/ast_[a-f0-9]{32}\.(mp4|mp3|wav|png|jpg|webp|vtt|json)$/;

const mimeExtensions = {
  "video/mp4": "mp4",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "text/vtt": "vtt",
  "application/json": "json",
} as const;
export type MediaMime = keyof typeof mimeExtensions;
export const mediaTypes = Object.keys(mimeExtensions);
export const browserMediaTypes = mediaTypes.filter(
  (mime) => mime !== "application/json",
);
export const mediaExtension = (mime: MediaMime) => mimeExtensions[mime];
export const assetKinds = [
  "video",
  "preview",
  "audio",
  "thumbnail",
  "alignment",
  "timeline",
  "captions",
  "qa",
] as const;
export const assetStates = ["staging", "ready", "deleting", "deleted"] as const;
export type AssetKind = (typeof assetKinds)[number];
export type AssetState = (typeof assetStates)[number];
export type GrantPurpose = "preview" | "download";

export type MediaAuthorization = {
  objectKey: string;
  contentType: MediaMime;
  bytes: number;
  sha256: string;
  disposition: "inline" | "attachment";
};

export function assetCanUse(kind: AssetKind, purpose: GrantPurpose) {
  if (kind === "captions") return purpose === "download";
  return (
    kind === "video" ||
    kind === "preview" ||
    kind === "audio" ||
    kind === "thumbnail"
  );
}

export function assetMimeAllowed(kind: AssetKind, mime: string) {
  if (kind === "video") return mime === "video/mp4";
  if (kind === "preview")
    return (
      mime === "video/mp4" ||
      mime === "image/png" ||
      mime === "image/jpeg" ||
      mime === "image/webp"
    );
  if (kind === "audio") return mime === "audio/mpeg" || mime === "audio/wav";
  if (kind === "thumbnail")
    return (
      mime === "image/png" || mime === "image/jpeg" || mime === "image/webp"
    );
  if (kind === "captions") return mime === "text/vtt";
  return mime === "application/json";
}

export function origin(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
      return null;
    return value === url.origin || value === `${url.origin}/`
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

export const mediaHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const encoder = new TextEncoder();
const hex = (binary: ArrayBuffer) =>
  [...new Uint8Array(binary)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
export async function mediaSignature(
  secret: string,
  body: string,
  time: string,
  nonce: string,
) {
  const hash = hex(await crypto.subtle.digest("SHA-256", encoder.encode(body)));
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(
        ["POST", mediaAuthorizePath, hash, time, nonce].join("\n"),
      ),
    ),
  );
}
