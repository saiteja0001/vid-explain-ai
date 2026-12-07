import type { ClientSession, Db } from "mongodb";
import type { encryptToken } from "../instagram/config.ts";
import { liveProject } from "../jobs/repository.ts";
import type { MediaAuthorization } from "../media/protocol.ts";
import { assets, mediaTransaction } from "../media/repository.ts";
import { base, hash } from "../projects/repository.ts";
import {
  type PublishError,
  type PublishIntentView,
  type PublishState,
  preSubmitStates,
  retryableStates,
  submittedStates,
} from "./contracts.ts";
import { type StoredSchedule, scheduleView } from "./schedule.ts";

type Base = ReturnType<typeof base>;
type Scope = { ownerId: string; projectId: string };
export type Intent = Base &
  Scope & {
    videoId: string;
    title: string;
    videoApprovalId: string;
    assetId: string;
    assetHash: string;
    outputHash: string;
    renderSpecHash: string;
    connectionId: string;
    instagramUserId: string;
    appId: string;
    destinationEpoch: number;
    usernameAtApproval: string;
    caption: string;
    state: PublishState;
    revision: number;
    attempt: number;
    polls: number;
    nextRunAt: Date;
    deadlineAt: Date;
    mode?: "now" | "schedule";
    schedule?: StoredSchedule | null;
    leaseUntil?: Date;
    containerId?: string;
    containerReady?: boolean;
    providerMediaId?: string;
    permalink?: string;
    publishedAt?: Date;
    errorCode?: PublishError;
    encryptedToken?: ReturnType<typeof encryptToken>;
  };
export const intents = (db: Db) => db.collection<Intent>("publishIntents");
export const commands = (db: Db) =>
  db.collection<
    Base & { keyHash: string; requestHash: string; intentId: string }
  >("publishCommands");
export const grants = (db: Db) =>
  db.collection<
    Base &
      Scope & {
        intentId: string;
        assetId: string;
        assetHash: string;
        attempt: number;
        tokenHash: string;
        expiresAt: Date;
      }
  >("publishMediaGrants");
export const admitted = (ownerId: string) => ({
  provisionedUserId: ownerId,
  enabled: true,
  provisioningState: "active",
});
export const snapshot = (row: Intent) => ({
  _id: row._id,
  ownerId: row.ownerId,
  revision: row.revision,
  attempt: row.attempt,
});
export const canCancel = (state: PublishState) =>
  [...preSubmitStates, "paused_auth"].some((value) => value === state);
export const canEdit = (state: PublishState) =>
  ["scheduled", "queued", ...retryableStates].some(
    (value) => value === state,
  );

export const canRetry = (row: Intent, now: Date) =>
  retryableStates.some((value) => value === row.state) &&
  row.errorCode !== "DELIVERY_WINDOW_EXPIRED" &&
  row.deadlineAt > now;

type ApprovalRevision = Base &
  Pick<
    Intent,
    | "projectId"
    | "revision"
    | "videoId"
    | "title"
    | "videoApprovalId"
    | "assetId"
    | "assetHash"
    | "outputHash"
    | "renderSpecHash"
    | "appId"
    | "connectionId"
    | "instagramUserId"
    | "destinationEpoch"
    | "usernameAtApproval"
    | "caption"
    | "deadlineAt"
  > &
  Required<Pick<Intent, "mode" | "schedule">> & {
    intentId: string;
    approvedAt: Date;
  };

const revisions = (db: Db) =>
  db.collection<ApprovalRevision>("publishRevisions");

export async function appendApproval(
  db: Db,
  row: Intent,
  approvedAt: Date,
  session: ClientSession,
) {
  const {
    ownerId,
    projectId,
    revision,
    videoId,
    title,
    videoApprovalId,
    assetId,
    assetHash,
    outputHash,
    renderSpecHash,
    appId,
    connectionId,
    instagramUserId,
    destinationEpoch,
    usernameAtApproval,
    caption,
    deadlineAt,
  } = row;
  await revisions(db).insertOne(
    {
      ...base("pubrev", ownerId, approvedAt),
      projectId,
      intentId: row._id,
      revision,
      approvedAt,
      videoId,
      title,
      videoApprovalId,
      assetId,
      assetHash,
      outputHash,
      renderSpecHash,
      appId,
      connectionId,
      instagramUserId,
      destinationEpoch,
      usernameAtApproval,
      caption,
      deadlineAt,
      mode: row.mode ?? "now",
      schedule: row.schedule ?? null,
    },
    { session },
  );
}

export async function archiveLegacyApproval(
  db: Db,
  row: Intent,
  session: ClientSession,
) {
  if (
    !(await revisions(db).findOne(
      { intentId: row._id },
      { session, projection: { _id: 1 } },
    ))
  )
    await appendApproval(db, row, row.createdAt, session);
}

export function intentView(row: Intent): PublishIntentView {
  return {
    id: row._id,
    projectId: row.projectId,
    videoId: row.videoId,
    title: row.title,
    assetHash: row.assetHash,
    caption: row.caption,
    revision: row.revision,
    state: row.state,
    destination: {
      connectionId: row.connectionId,
      instagramUserId: row.instagramUserId,
      destinationEpoch: row.destinationEpoch,
      usernameAtApproval: row.usernameAtApproval,
    },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    providerMediaId: row.providerMediaId ?? null,
    permalink: row.permalink ?? null,
    errorCode: row.errorCode ?? null,
    mode: row.mode ?? "now",
    schedule: row.schedule ? scheduleView(row.schedule) : null,
    retryDeadlineAt: row.deadlineAt.toISOString(),
    actions: {
      cancel: canCancel(row.state),
      retry: canRetry(row, new Date()),
      edit: canEdit(row.state),
    },
  };
}

export function approvedAsset(
  db: Db,
  row: Pick<Intent, "ownerId" | "projectId" | "assetId" | "assetHash">,
  session: ClientSession,
) {
  return assets(db).findOne(
    {
      _id: row.assetId,
      ownerId: row.ownerId,
      projectId: row.projectId,
      kind: "video",
      contentType: "video/mp4",
      state: "ready",
      sha256: row.assetHash,
    },
    { session },
  );
}

export async function projectPublishFlags(
  db: Db,
  scope: Scope,
  session: ClientSession,
) {
  const filter = { ownerId: scope.ownerId, projectId: scope.projectId };
  const options = { session, projection: { _id: 1 } };
  const published = await intents(db).findOne(
    { ...filter, state: "published" },
    options,
  );
  const scheduled = await intents(db).findOne(
    { ...filter, state: "scheduled" },
    options,
  );
  const attention = await intents(db).findOne(
    {
      ...filter,
      state: {
        $in: [
          "paused_auth",
          "failed_safe",
          "outcome_unknown",
          "needs_attention",
        ],
      },
    },
    options,
  );
  await db.collection<{ _id: string }>("projects").updateOne(
    liveProject(scope),
    {
      $set: {
        "flags.published": Boolean(published),
        "flags.scheduled": Boolean(scheduled),
        "flags.needsAttention": Boolean(attention),
      },
    },
    { session },
  );
}

export async function pauseConnectionIntents(
  db: Db,
  ownerId: string,
  connectionId: string,
  session: ClientSession,
) {
  const scope = { ownerId, connectionId };
  const pending = await intents(db)
    .find(
      {
        ...scope,
        state: { $in: [...preSubmitStates] },
      },
      { session, projection: { _id: 1, projectId: 1 } },
    )
    .toArray();
  if (pending.length) {
    await intents(db).updateMany(
      { ...scope, _id: { $in: pending.map(({ _id }) => _id) } },
      {
        $set: { state: "paused_auth", errorCode: "RECONNECT_REQUIRED" },
        $unset: { leaseUntil: "", encryptedToken: "" },
        $inc: { revision: 1 },
        $currentDate: { updatedAt: true },
      },
      { session },
    );
    await grants(db).deleteMany(
      { ownerId, intentId: { $in: pending.map(({ _id }) => _id) } },
      { session },
    );
    for (const projectId of new Set(pending.map((row) => row.projectId))) {
      await projectPublishFlags(db, { ownerId, projectId }, session);
    }
  }
  const reconciliationPending = Boolean(
    await intents(db).findOne(
      {
        ...scope,
        state: { $in: [...submittedStates] },
      },
      { session, projection: { _id: 1 } },
    ),
  );
  return { pausedIntentCount: pending.length, reconciliationPending };
}

export async function countConnectionIntents(
  db: Db,
  ownerId: string,
  connectionId: string,
) {
  return intents(db).countDocuments({
    ownerId,
    connectionId,
    state: { $in: [...preSubmitStates, ...submittedStates, "paused_auth"] },
  });
}

export function authorizePublishGrant(
  db: Db,
  token: string,
): Promise<MediaAuthorization | null> {
  return mediaTransaction(db, async (session) => {
    const grant = await grants(db).findOne(
      {
        tokenHash: hash(token),
        $expr: { $gt: ["$expiresAt", "$$NOW"] },
      },
      { session },
    );
    if (!grant) return null;
    const row = await intents(db).findOne(
      {
        _id: grant.intentId,
        ownerId: grant.ownerId,
        projectId: grant.projectId,
        assetId: grant.assetId,
        assetHash: grant.assetHash,
        attempt: grant.attempt,
        state: {
          $in: ["preparing", "processing", "submitting", "outcome_unknown"],
        },
      },
      { session, projection: { _id: 1 } },
    );
    if (
      !row ||
      !(await db
        .collection("internalAccess")
        .findOne(admitted(grant.ownerId), {
          session,
          projection: { _id: 1 },
        })) ||
      !(await db
        .collection<{ _id: string }>("projects")
        .findOne(liveProject(grant), { session, projection: { _id: 1 } }))
    )
      return null;
    const asset = await approvedAsset(db, grant, session);
    if (!asset) return null;
    const { objectKey, contentType, bytes, sha256 } = asset;
    return {
      objectKey,
      contentType,
      bytes,
      sha256,
      disposition: "inline" as const,
    };
  });
}
