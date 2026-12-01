import { isDeepStrictEqual } from "node:util";
import type { ClientSession, Db } from "mongodb";
import type { base } from "../projects/repository.ts";
import type { Plan } from "./contracts.ts";

export function compareStoryboardScenes(before: Plan, after: Plan) {
  const previousById = new Map(before.scenes.map((scene) => [scene.id, scene]));
  const currentById = new Map(after.scenes.map((scene) => [scene.id, scene]));
  const earlierOrder = before.scenes.filter(({ id }) => currentById.has(id));
  const currentOrder = after.scenes.filter(({ id }) => previousById.has(id));
  const moved = new Set(
    currentOrder
      .filter(({ id }, index) => id !== earlierOrder[index].id)
      .map(({ id }) => id),
  );
  return [...new Set([...currentById.keys(), ...previousById.keys()])].flatMap(
    (id) => {
      const previous = previousById.get(id);
      const current = currentById.get(id);
      const reordered = moved.has(id);
      return reordered || !isDeepStrictEqual(previous, current)
        ? [{ id, previous, current, reordered }]
        : [];
    },
  );
}

export type VersionDetails = ReturnType<typeof base> & {
  projectId: string;
  origin: "manual" | "revision";
  parentId: string;
  changedSceneIds: string[];
  changeSummary: string;
};
export type StoryApproval = ReturnType<typeof base> & {
  projectId: string;
  subjectId: string;
  subjectHash: string;
  contentHash: string;
  canonicalizationVersion: 1;
  approvedBy: string;
  approvedAt: Date;
  reviewedDraftRevision: number;
  reviewedDraftHash: string;
};
export const approvals = (db: Db) =>
  db.collection<StoryApproval>("storyboardApprovals");
const lineage = (db: Db) =>
  db.collection<VersionDetails>("storyboardVersionDetails");

export function approvalView({
  _id,
  projectId,
  subjectId,
  subjectHash,
  contentHash,
  canonicalizationVersion,
  approvedBy,
  approvedAt,
  reviewedDraftRevision,
  reviewedDraftHash,
}: StoryApproval) {
  return {
    id: _id,
    projectId,
    subjectId,
    subjectHash,
    contentHash,
    canonicalizationVersion,
    kind: "story",
    reason: "explicit",
    approvedBy,
    approvedAt: approvedAt.toISOString(),
    reviewedDraftRevision,
    reviewedDraftHash,
  };
}

export async function writeVersionDetails(
  db: Db,
  session: ClientSession,
  row: { _id: string; ownerId: string; projectId: string; createdAt: Date },
  details: Pick<
    VersionDetails,
    "origin" | "parentId" | "changedSceneIds" | "changeSummary"
  >,
) {
  await lineage(db).insertOne(
    {
      _id: row._id,
      schemaVersion: 1,
      ownerId: row.ownerId,
      projectId: row.projectId,
      createdAt: row.createdAt,
      updatedAt: row.createdAt,
      ...details,
    },
    { session },
  );
}

export async function versionViews(
  db: Db,
  ownerId: string,
  projectId: string,
  rows: {
    _id: string;
    contentHash: string;
    storyHash: string;
    canonicalizationVersion: 1;
  }[],
) {
  const ids = rows.map(({ _id }) => _id);
  const scope = { ownerId, projectId };
  const [details, approved] = await Promise.all([
    lineage(db)
      .find({ ...scope, _id: { $in: ids } })
      .toArray(),
    approvals(db)
      .find({ ...scope, subjectId: { $in: ids } })
      .toArray(),
  ]);
  const byId = new Map(details.map((row) => [row._id, row]));
  const bySubject = new Map(approved.map((row) => [row.subjectId, row]));
  return new Map(
    rows.map((row) => {
      const detail = byId.get(row._id);
      const approval = bySubject.get(row._id);
      const exact =
        approval?.contentHash === row.contentHash &&
        approval.subjectHash === row.storyHash &&
        approval.canonicalizationVersion === row.canonicalizationVersion;
      return [
        row._id,
        {
          origin: detail?.origin ?? "generated",
          parentId: detail?.parentId ?? null,
          changedSceneIds: detail?.changedSceneIds ?? [],
          changeSummary: detail?.changeSummary ?? null,
          approvalId: exact ? approval._id : null,
          state: exact ? ("approved" as const) : ("review_ready" as const),
        },
      ];
    }),
  );
}
