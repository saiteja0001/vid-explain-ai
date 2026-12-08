import { isDeepStrictEqual } from "node:util";
import { type ClientSession, type Db, Long } from "mongodb";
import { HttpError } from "../http.ts";
import { base, hash, loadDraft } from "../projects/repository.ts";
import { type Plan, validatePlan } from "./contracts.ts";
import {
  expireStoryboards,
  revisionJobs,
  type StoryboardReceipt,
} from "./receipts.ts";
import {
  acceptStoryboard,
  type Candidate,
  candidates,
  insertStoryboard,
  storyboardHashes,
} from "./repository.ts";
import {
  approvals,
  approvalView,
  compareStoryboardScenes,
  type StoryApproval,
} from "./version-views.ts";

type Loaded = Awaited<ReturnType<typeof loadDraft>>;
type Scope = { ownerId: string; projectId: string };
type Command = ReturnType<typeof base> &
  Scope & { keyHash: string; requestHash: string };
type RevisionInput = {
  expectedDraftRevision: number;
  source: { kind: "storyboard"; id: string; hash: string };
  instruction: string;
  sceneId?: string;
};
type ReviewedDraft = {
  expectedDraftRevision: number;
  expectedContentHash: string;
};
type ApprovalInput = ReviewedDraft & {
  storyboardId: string;
  expectedDraftHash: string;
  approve: true;
};

function checkRevision({ draft }: Loaded, expected: number) {
  if (draft.revision !== expected)
    throw new HttpError(
      409,
      "REVISION_CONFLICT",
      "The saved draft changed. Review the current version first.",
      { currentRevision: draft.revision },
    );
}

async function getCandidate(
  db: Db,
  scope: Scope,
  id: string,
  session: ClientSession,
) {
  const row = await candidates(db).findOne({ ...scope, _id: id }, { session });
  if (!row) throw new HttpError(404, "NOT_FOUND", "Storyboard not found.");
  return row;
}

export function checkCandidate(draft: Loaded["draft"], row: Candidate) {
  const exactCopy =
    !draft.planStale &&
    draft.sourceStoryboardId === row._id &&
    isDeepStrictEqual(draft.editablePlan, row.content);
  if (!exactCopy && row.sourceDraftRevision !== draft.revision)
    throw new HttpError(
      409,
      "SOURCE_CHANGED",
      "Choose a current storyboard or save your edited version first.",
    );
  const hashes = storyboardHashes(row.content);
  if (
    row.contentHash !== hashes.contentHash ||
    row.storyHash !== hashes.storyHash
  )
    throw new HttpError(
      409,
      "SOURCE_CHANGED",
      "The storyboard failed its content check.",
    );
  if (!validatePlan(row.content, draft).plan)
    throw new HttpError(
      422,
      "INVALID_DRAFT",
      "The storyboard needs validation before continuing.",
    );
}

export function queueRevision(
  db: Db,
  scope: Scope,
  key: string,
  input: RevisionInput,
  model: string,
  configured: boolean,
  fallbackModel?: string,
) {
  const { ownerId, projectId } = scope;
  return acceptStoryboard(
    db,
    ownerId,
    projectId,
    key,
    input.expectedDraftRevision,
    model,
    configured,
    {
      fingerprint: [
        input.source.id,
        input.source.hash,
        input.instruction,
        input.sceneId ?? null,
      ],
      async prepare(db, session, { draft }, receipt: StoryboardReceipt, idea) {
        const row = await getCandidate(db, scope, input.source.id, session);
        if (row.contentHash !== input.source.hash)
          throw new HttpError(
            409,
            "SOURCE_CHANGED",
            "The storyboard changed. Open the current version.",
          );
        checkCandidate(draft, row);
        if (
          input.sceneId &&
          !row.content.scenes.some((scene) => scene.id === input.sceneId)
        )
          throw new HttpError(
            422,
            "INVALID_SCENE",
            "The selected scene is unavailable.",
          );
        await revisionJobs(db).insertOne(
          {
            ...scope,
            _id: receipt._id,
            schemaVersion: 1,
            sourceStoryboardId: row._id,
            sourceContentHash: row.contentHash,
            instruction: input.instruction,
            ...(fallbackModel && { fallbackModel }),
            sceneId: input.sceneId ?? null,
            state: "queued",
            deadline: receipt.deadline,
            createdAt: receipt.createdAt,
            updatedAt: receipt.updatedAt,
            idea,
          },
          { session },
        );
      },
    },
  );
}

export function changedScenes(before: Plan, after: Plan) {
  return compareStoryboardScenes(before, after)
    .filter(({ current }) => current)
    .map(({ id }) => id);
}

export async function fenceIdleProject(
  db: Db,
  loaded: Loaded,
  scope: Scope,
  session: ClientSession,
  activeJobId?: string,
) {
  const { project, scope: live } = loaded;
  const expired =
    project.activeJobId &&
    (await expireStoryboards(db, scope, project.activeJobId, session));
  const busy = await db.collection("ideaSuggestions").findOne(
    {
      ...scope,
      state: "running",
      $expr: { $gt: ["$deadline", "$$NOW"] },
    },
    { session, projection: { _id: 1 } },
  );
  if ((project.activeJobId && !expired) || busy)
    throw new HttpError(
      409,
      "PROJECT_BUSY",
      "Wait for the current project operation to finish.",
    );
  const result = await db.collection<typeof project>("projects").updateOne(
    {
      ...live,
      contentRevision: expired
        ? project.contentRevision.add(Long.ONE)
        : project.contentRevision,
    },
    {
      $inc: { contentRevision: Long.ONE },
      ...(activeJobId && { $set: { activeJobId } }),
    },
    { session },
  );
  if (!result.matchedCount)
    throw new HttpError(409, "REVISION_CONFLICT", "The project changed.");
}

function versionCommand<T extends Command, Output>(
  db: Db,
  scope: Scope,
  key: string,
  body: unknown,
  collection: string,
  replay: (previous: T, session: ClientSession) => Promise<Output> | Output,
  write: (context: {
    command: Command;
    loaded: Loaded;
    session: ClientSession;
  }) => Promise<Output>,
) {
  const keyHash = hash(key);
  const requestHash = hash(JSON.stringify(body));
  return db.client.withSession((session) =>
    session.withTransaction(
      async () => {
        const loaded = await loadDraft(
          db,
          scope.ownerId,
          scope.projectId,
          session,
        );
        const previous = await db.collection<Command>(collection).findOne<T>(
          { ...scope, keyHash },
          {
            session,
          },
        );
        if (previous) {
          if (previous.requestHash !== requestHash)
            throw new HttpError(
              409,
              "IDEMPOTENCY_KEY_REUSED",
              "Use the original request with this command key.",
            );
          // Project ownership was verified before the receipt read.
          return { data: await replay(previous, session), replayed: true };
        }
        const command = {
          ...base("cmd", scope.ownerId, new Date()),
          ...scope,
          keyHash,
          requestHash,
        };
        return {
          data: await write({ command, loaded, session }),
          replayed: false,
        };
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    ),
  );
}

export function saveStoryboardSnapshot(
  db: Db,
  scope: Scope,
  key: string,
  input: ReviewedDraft,
) {
  type Receipt = Command & {
    storyboardId: string;
    sourceStoryboardId: string;
    sourceContentHash: string;
  };
  type Output = { storyboardId: string };
  const name = "storyboardSnapshots";
  return versionCommand<Receipt, Output>(
    db,
    scope,
    key,
    [input.expectedDraftRevision, input.expectedContentHash],
    name,
    (previous) => ({ storyboardId: previous.storyboardId }),
    async ({ command, loaded, session }) => {
      const { draft } = loaded;
      checkRevision(loaded, input.expectedDraftRevision);
      if (draft.contentHash !== input.expectedContentHash)
        throw new HttpError(409, "HASH_MISMATCH", "The working copy changed.");
      if (!draft.editablePlan || !draft.sourceStoryboardId)
        throw new HttpError(
          422,
          "STORYBOARD_REQUIRED",
          "Apply a storyboard before saving a version.",
        );
      if (draft.planStale)
        throw new HttpError(
          422,
          "PLAN_STALE",
          "Update the storyboard for the current idea first.",
        );
      const checked = validatePlan(draft.editablePlan, draft);
      if (!checked.plan || !checked.wordCount)
        throw new HttpError(
          422,
          "INVALID_DRAFT",
          "Resolve storyboard validation issues first.",
        );
      const parent = await getCandidate(
        db,
        scope,
        draft.sourceStoryboardId,
        session,
      );
      await fenceIdleProject(db, loaded, scope, session);
      const row = await insertStoryboard(
        db,
        session,
        {
          ...scope,
          sourceDraftRevision: draft.revision,
          content: checked.plan,
          wordCount: checked.wordCount,
          plannerConfig: {
            provider: "manual",
            model: "none",
            promptVersion: "manual-snapshot-v1",
          },
          createdByJobId: `job_${command._id.slice(4)}`,
        },
        {
          origin: "manual",
          parentId: parent._id,
          changeSummary: "Saved working storyboard edits",
          changedSceneIds: changedScenes(parent.content, checked.plan),
        },
      );
      await db.collection<Receipt>(name).insertOne(
        {
          ...command,
          storyboardId: row._id,
          sourceStoryboardId: parent._id,
          sourceContentHash: parent.contentHash,
        },
        { session },
      );
      return { storyboardId: row._id };
    },
  );
}

export function approveStoryboard(
  db: Db,
  scope: Scope,
  key: string,
  input: ApprovalInput,
) {
  type Receipt = Command & { approvalId: string };
  const name = "storyboardApprovalCommands";
  return versionCommand<Receipt, ReturnType<typeof approvalView>>(
    db,
    scope,
    key,
    [
      input.storyboardId,
      input.expectedDraftRevision,
      input.expectedDraftHash,
      input.expectedContentHash,
      true,
    ],
    name,
    async (previous, session) => {
      const approved = await approvals(db).findOne(
        { ...scope, _id: previous.approvalId },
        { session },
      );
      if (!approved) throw new Error("Approval receipt is inconsistent.");
      return approvalView(approved);
    },
    async ({ command, loaded, session }) => {
      const { draft } = loaded;
      checkRevision(loaded, input.expectedDraftRevision);
      const candidate = await getCandidate(
        db,
        scope,
        input.storyboardId,
        session,
      );
      if (
        draft.contentHash !== input.expectedDraftHash ||
        candidate.contentHash !== input.expectedContentHash
      )
        throw new HttpError(
          409,
          "HASH_MISMATCH",
          "The reviewed draft or storyboard changed.",
        );
      checkCandidate(draft, candidate);
      await fenceIdleProject(db, loaded, scope, session);
      let approval = await approvals(db).findOne(
        { ...scope, subjectId: candidate._id },
        { session },
      );
      if (!approval) {
        const approvedAt = new Date();
        const row: StoryApproval = {
          ...base("apr", scope.ownerId, approvedAt),
          ...scope,
          subjectId: candidate._id,
          subjectHash: candidate.storyHash,
          contentHash: candidate.contentHash,
          canonicalizationVersion: 1,
          approvedBy: scope.ownerId,
          approvedAt,
          reviewedDraftRevision: draft.revision,
          reviewedDraftHash: draft.contentHash,
        };
        await approvals(db).insertOne(row, { session });
        approval = row;
      }
      await db
        .collection<Receipt>(name)
        .insertOne({ ...command, approvalId: approval._id }, { session });
      return approvalView(approval);
    },
  );
}
