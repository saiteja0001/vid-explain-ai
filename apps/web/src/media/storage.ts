import "server-only";
import { createHash } from "node:crypto";
import type { Db } from "mongodb";
import { HttpError } from "../http.ts";
import { base, hash } from "../projects/repository.ts";
import { projectId } from "../projects/contracts.ts";
import {
  assetIdPattern,
  assetMimeAllowed,
  type AssetKind,
  digestPattern,
  maxMediaBytes,
  mediaExtension,
  type MediaMime,
} from "./protocol.ts";
import {
  type Asset,
  assets,
  fenceMediaProject,
  type MediaScope,
  mediaTransaction,
} from "./repository.ts";

export type MediaObject = {
  contentType: string;
  bytes: number;
  sha256: string;
  body: AsyncIterable<Uint8Array>;
};
export interface MediaStore {
  putIfAbsent(asset: Asset, body: Uint8Array): Promise<void>;
  read(key: string, signal?: AbortSignal): Promise<MediaObject | null>;
}
type ProduceInput = MediaScope & {
  assetId: string;
  kind: AssetKind;
  contentType: MediaMime;
  producerFingerprint: string;
};
export function mediaObjectKey(
  scope: MediaScope,
  assetId: string,
  contentType: MediaMime,
) {
  return `owners/${hash(scope.ownerId)}/projects/${scope.projectId}/assets/${assetId}.${mediaExtension(contentType)}`;
}

export function describeMediaAsset(input: ProduceInput, payload: Uint8Array) {
  if (
    !assetIdPattern.test(input.assetId) ||
    !projectId.safeParse(input.projectId).success ||
    !digestPattern.test(input.producerFingerprint) ||
    !assetMimeAllowed(input.kind, input.contentType) ||
    !payload.byteLength ||
    payload.byteLength > maxMediaBytes
  )
    throw new HttpError(
      422,
      "INVALID_ASSET",
      "The producer asset metadata or size is invalid.",
    );
  const sha256 = createHash("sha256").update(payload).digest("hex");
  const {
    ownerId,
    projectId: project,
    kind,
    contentType,
    producerFingerprint,
    assetId,
  } = input;
  const scope = { ownerId, projectId: project };
  const objectKey = mediaObjectKey(scope, assetId, contentType);
  const now = new Date();
  return {
    ...base("ast", ownerId, now),
    ...scope,
    _id: assetId,
    kind,
    contentType,
    producerFingerprint,
    bytes: payload.byteLength,
    sha256,
    objectKey,
    state: "staging",
    readyAt: null,
  } satisfies Asset;
}

export async function readVerifiedMedia(
  store: MediaStore,
  expected: Pick<Asset, "objectKey" | "contentType" | "bytes" | "sha256">,
  collect?: (chunk: Uint8Array) => void,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const stored = await store.read(expected.objectKey, signal);
  if (!stored) throw new Error("Missing private object.");
  const digest = createHash("sha256");
  let bytes = 0;
  for await (const chunk of stored.body) {
    signal?.throwIfAborted();
    bytes += chunk.byteLength;
    if (
      bytes > expected.bytes ||
      stored.contentType !== expected.contentType ||
      stored.bytes !== expected.bytes ||
      stored.sha256 !== expected.sha256
    )
      throw new Error("Private object metadata differs.");
    digest.update(chunk);
    collect?.(chunk);
  }
  signal?.throwIfAborted();
  if (bytes !== expected.bytes || digest.digest("hex") !== expected.sha256)
    throw new Error("Private object bytes differ.");
}

export async function storeMediaAsset(
  db: Db,
  store: MediaStore,
  input: ProduceInput,
  payload: Uint8Array,
) {
  const body = Buffer.from(payload);
  const expected = describeMediaAsset(input, body);
  const {
    assetId,
    ownerId,
    projectId: project,
    kind,
    contentType,
    producerFingerprint,
  } = input;
  const scope = { ownerId, projectId: project };
  const { sha256, objectKey } = expected;
  const asset = await mediaTransaction(db, async (session) => {
    await fenceMediaProject(db, scope, session);
    const existing = await assets(db).findOne({ _id: assetId }, { session });
    if (existing) {
      if (
        existing.ownerId !== ownerId ||
        existing.projectId !== project ||
        existing.objectKey !== objectKey ||
        existing.kind !== kind ||
        existing.contentType !== contentType ||
        existing.bytes !== body.byteLength ||
        existing.producerFingerprint !== producerFingerprint ||
        existing.sha256 !== sha256 ||
        !["staging", "ready"].includes(existing.state)
      )
        throw new HttpError(
          409,
          "ASSET_CONFLICT",
          "The asset ID already identifies a different object.",
        );
      return existing;
    }
    await assets(db).insertOne(expected, { session });
    return expected;
  });
  try {
    if (asset.state === "staging") await store.putIfAbsent(asset, body);
    await readVerifiedMedia(store, asset);
  } catch {
    throw new HttpError(
      503,
      "STORAGE_UNAVAILABLE",
      "The private object could not be verified.",
    );
  }
  return mediaTransaction(db, async (session) => {
    await fenceMediaProject(db, scope, session);
    const ready = await assets(db).findOneAndUpdate(
      { ...scope, _id: assetId, sha256, state: "staging" },
      {
        $set: { state: "ready" },
        $currentDate: { readyAt: true, updatedAt: true },
      },
      { session, returnDocument: "after" },
    );
    if (ready) return ready;
    const existing = await assets(db).findOne(
      { ...scope, _id: assetId, sha256, state: "ready" },
      { session },
    );
    if (!existing) throw missingAssetState();
    return existing;
  });
}

function missingAssetState() {
  return new HttpError(
    409,
    "ASSET_CONFLICT",
    "The asset state changed while storing the object.",
  );
}
