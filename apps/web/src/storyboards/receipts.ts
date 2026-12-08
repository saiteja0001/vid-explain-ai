import { type ClientSession, type Db, Long } from "mongodb";
import type { Idea } from "./contracts.ts";

export type StoryboardReceipt = {
  _id: string;
  schemaVersion: 1;
  ownerId: string;
  projectId: string;
  sourceDraftRevision: number;
  model: string;
  keyHash: string;
  requestHash: string;
  state: "running" | "completed" | "failed" | "unknown";
  storyboardId: string | null;
  errorCode: string | null;
  issueCodes: string[];
  createdAt: Date;
  updatedAt: Date;
  deadline: Date;
};

export const receipts = (db: Db) =>
  db.collection<StoryboardReceipt>("storyboardRequests");
export type RevisionJob = {
  _id: string;
  schemaVersion: 1;
  ownerId: string;
  projectId: string;
  sourceStoryboardId: string;
  sourceContentHash: string;
  instruction: string;
  fallbackModel?: string;
  sceneId: string | null;
  state: "queued" | "running" | "done";
  deadline: Date;
  createdAt: Date;
  updatedAt: Date;
  idea: Idea | null;
};
export const revisionJobs = (db: Db) =>
  db.collection<RevisionJob>("storyboardRevisions");
export const newestFirst = { createdAt: -1, _id: -1 } as const;

export function receiptView({
  _id,
  projectId,
  state,
  sourceDraftRevision,
  model,
  storyboardId,
  errorCode,
  issueCodes,
  createdAt,
  updatedAt,
  deadline,
}: StoryboardReceipt) {
  return {
    id: _id,
    projectId,
    state,
    sourceDraftRevision,
    model,
    storyboardId,
    errorCode,
    issueCodes,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    deadline: deadline.toISOString(),
  };
}

export async function releaseSlot(
  db: Db,
  scope: { ownerId: string; projectId: string },
  receiptId: string,
  session: ClientSession,
) {
  const released = await db
    .collection<{ _id: string; activeJobId?: string; contentRevision: Long }>(
      "projects",
    )
    .updateOne(
      {
        _id: scope.projectId,
        ownerId: scope.ownerId,
        deletedAt: null,
        activeJobId: receiptId,
      },
      { $unset: { activeJobId: "" }, $inc: { contentRevision: Long.ONE } },
      { session },
    );
  return released.matchedCount === 1;
}

export async function expireStoryboards(
  db: Db,
  scope: { ownerId: string; projectId: string },
  activeJobId: string,
  session: ClientSession,
) {
  const expired = await receipts(db).updateOne(
    {
      ...scope,
      _id: activeJobId,
      state: "running",
      $expr: { $lte: ["$deadline", "$$NOW"] },
    },
    {
      $set: {
        state: "unknown",
        errorCode: "PROVIDER_OUTCOME_UNKNOWN",
      },
      $currentDate: { updatedAt: true },
    },
    { session },
  );
  if (expired.matchedCount !== 1) return false;
  const job = await revisionJobs(db).findOneAndUpdate(
    { ...scope, _id: activeJobId, state: { $in: ["queued", "running"] } },
    { $set: { state: "done", idea: null }, $currentDate: { updatedAt: true } },
    { session, returnDocument: "before" },
  );
  if (job?.state === "queued")
    await receipts(db).updateOne(
      { ...scope, _id: activeJobId },
      {
        $set: { state: "failed", errorCode: "QUEUE_EXPIRED" },
      },
      { session },
    );
  return releaseSlot(db, scope, activeJobId, session);
}
