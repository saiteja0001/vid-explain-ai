import { randomBytes } from "node:crypto";
import { type ClientSession, type Db, Long } from "mongodb";
import { HttpError } from "../http.ts";
import { base, hash } from "../projects/repository.ts";
import {
  assetCanUse,
  assetMimeAllowed,
  type AssetKind,
  type AssetState,
  type GrantPurpose,
  type MediaAuthorization,
  mediaGrantLifetimeMs,
  type MediaMime,
} from "./protocol.ts";

export type MediaScope = { ownerId: string; projectId: string };
export type Asset = ReturnType<typeof base> &
  MediaScope & {
    kind: AssetKind;
    state: AssetState;
    objectKey: string;
    sha256: string;
    producerFingerprint: string;
    bytes: number;
    contentType: MediaMime;
    readyAt: Date | null;
  };
type Grant = ReturnType<typeof base> &
  MediaScope & {
    assetId: string;
    tokenHash: string;
    purpose: GrantPurpose;
    expiresAt: Date;
    revokedAt: Date | null;
  };
export const assets = (db: Db) => db.collection<Asset>("assets");
const grants = (db: Db) => db.collection<Grant>("mediaGrants");
const projects = (db: Db) =>
  db.collection<{ _id: string; contentRevision: Long }>("projects");
const activeProject = ({ ownerId, projectId }: MediaScope) => ({
  _id: projectId,
  ownerId,
  deletedAt: null,
});
const missing = () => new HttpError(404, "NOT_FOUND", "Media was not found.");

export function mediaTransaction<T>(
  db: Db,
  run: (session: ClientSession) => Promise<T>,
) {
  return db.client.withSession((session) =>
    session.withTransaction(() => run(session), {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
    }),
  );
}

export async function fenceMediaProject(
  db: Db,
  scope: MediaScope,
  session: ClientSession,
) {
  const parent = await projects(db).updateOne(
    activeProject(scope),
    { $inc: { contentRevision: Long.ONE } },
    { session },
  );
  if (!parent.matchedCount) throw missing();
}

export function assetView({
  _id,
  projectId,
  kind,
  state,
  contentType,
  bytes,
  createdAt,
}: Asset) {
  return {
    id: _id,
    projectId,
    kind,
    state,
    contentType,
    bytes,
    createdAt: createdAt.toISOString(),
  };
}

export function listAssets(
  db: Db,
  scope: MediaScope,
  limit: number,
  cursor?: string,
) {
  return mediaTransaction(db, async (session) => {
    if (
      !(await projects(db).findOne(activeProject(scope), {
        session,
        projection: { _id: 1 },
      }))
    )
      throw missing();
    const rows = await assets(db)
      .find(
        { ...scope, ...(cursor && { _id: { $gt: cursor } }) },
        { session, sort: { _id: 1 }, limit: limit + 1 },
      )
      .toArray();
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    return {
      data: rows.map(assetView),
      page: {
        hasMore,
        nextCursor: hasMore ? (rows.at(-1)?._id ?? null) : null,
      },
    };
  });
}

function deliverable(asset: Asset, purpose: GrantPurpose) {
  return (
    assetCanUse(asset.kind, purpose) &&
    assetMimeAllowed(asset.kind, asset.contentType)
  );
}

export function issueMediaGrant(
  db: Db,
  ownerId: string,
  assetId: string,
  purpose: GrantPurpose,
) {
  const token = randomBytes(32).toString("base64url");
  return mediaTransaction(db, async (session) => {
    const asset = await assets(db).findOne(
      { _id: assetId, ownerId },
      { session },
    );
    if (!asset) throw missing();
    const { projectId } = asset;
    await fenceMediaProject(db, { ownerId, projectId }, session);
    if (asset.state !== "ready")
      throw new HttpError(409, "ASSET_NOT_READY", "This asset is not ready.");
    if (!deliverable(asset, purpose))
      throw new HttpError(
        422,
        "PREVIEW_UNAVAILABLE",
        "This asset is unavailable for that action.",
      );
    const now = new Date();
    const expiresAt = new Date(now.getTime() + mediaGrantLifetimeMs);
    await grants(db).insertOne(
      {
        ...base("mgr", ownerId, now),
        projectId,
        assetId,
        tokenHash: hash(token),
        purpose,
        expiresAt,
        revokedAt: null,
      },
      { session },
    );
    return {
      token,
      expiresAt: expiresAt.toISOString(),
      contentType: asset.contentType,
      bytes: asset.bytes,
    };
  });
}

export function revokeMediaGrants(db: Db, ownerId: string, assetId: string) {
  return mediaTransaction(db, async (session) => {
    const asset = await assets(db).findOne(
      { _id: assetId, ownerId },
      { session },
    );
    if (!asset) throw missing();
    const { projectId } = asset;
    await fenceMediaProject(db, { ownerId, projectId }, session);
    await grants(db).updateMany(
      { ownerId, projectId, assetId, revokedAt: null },
      {
        $currentDate: { revokedAt: true, updatedAt: true },
      },
      { session },
    );
  });
}

export function authorizeMediaGrant(
  db: Db,
  token: string,
): Promise<MediaAuthorization | null> {
  return mediaTransaction(db, async (session) => {
    const grant = await grants(db).findOne(
      {
        tokenHash: hash(token),
        revokedAt: null,
        $expr: { $gt: ["$expiresAt", "$$NOW"] },
      },
      { session },
    );
    if (!grant) return null;
    const { ownerId, projectId, assetId } = grant;
    const access = await db.collection("internalAccess").findOne(
      {
        provisionedUserId: ownerId,
        enabled: true,
        provisioningState: "active",
      },
      { session, projection: { _id: 1 } },
    );
    if (
      !access ||
      !(await projects(db).findOne(activeProject(grant), {
        session,
        projection: { _id: 1 },
      }))
    )
      return null;
    const asset = await assets(db).findOne(
      { _id: assetId, ownerId, projectId, state: "ready" },
      { session },
    );
    if (!asset || !deliverable(asset, grant.purpose)) return null;
    const { objectKey, contentType, bytes, sha256 } = asset;
    return {
      objectKey,
      contentType,
      bytes,
      sha256,
      disposition: grant.purpose === "preview" ? "inline" : "attachment",
    };
  });
}
