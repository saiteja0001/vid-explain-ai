import type { ClientSession, Db } from "mongodb";
import { HttpError } from "../http.ts";
import { base, hash, loadDraft } from "../projects/repository.ts";
import {
  type CaptionRevision,
  captionRevisionSchema,
  revisionIdentity,
} from "../render/captions.ts";
import {
  type RenderConfig,
  renderConfigIdentity,
  renderConfigSchema,
} from "../render/config.ts";
import {
  type Idea,
  type Plan,
  validatePlan,
} from "../storyboards/contracts.ts";
import { releaseSlot } from "../storyboards/receipts.ts";
import { candidates, storyboardHashes } from "../storyboards/repository.ts";
import { approvals } from "../storyboards/version-views.ts";
import { checkCandidate, fenceIdleProject } from "../storyboards/versions.ts";
import {
  activeStates,
  type GenerationError,
  type GenerationInput,
  type GenerationStage,
  type GenerationState,
  type JobView,
} from "./contracts.ts";

type Scope = { ownerId: string; projectId: string };
type Base = ReturnType<typeof base> & Scope;
export type Snapshot = Idea & {
  plan: Plan;
  contentHash: string;
  storyHash: string;
  canonicalizationVersion: 1;
  renderConfig?: RenderConfig;
  captionRevision?: CaptionRevision;
};
export type GenerationJob = Base & {
  storyboardId: string;
  approvalId: string;
  inputSnapshot: Snapshot;
  inputHash: string;
  state: GenerationState;
  stage: GenerationStage;
  revision: number;
  attempt: number;
  fence: number;
  leaseUntil: Date | null;
  deadlineAt: Date;
  errorCode: GenerationError | null;
};
type Command = Base & {
  route: "enqueue" | "cancel";
  keyHash: string;
  requestHash: string;
  jobId: string;
  response: JobView;
};
type Outbox = Base & {
  jobId: string;
  state: "pending" | "leased" | "sent";
  leaseToken: string | null;
  leaseUntil: Date | null;
  availableAt: Date;
};
export type RenderOutput = Base &
  NonNullable<JobView["output"]> & {
    jobId: string;
    inputHash: string;
  };
export const renderOutputs = (db: Db) =>
  db.collection<RenderOutput>("renderOutputs");
export const jobs = (db: Db) => db.collection<GenerationJob>("generationJobs");
const commands = (db: Db) => db.collection<Command>("generationCommands");
export const outbox = (db: Db) => db.collection<Outbox>("generationOutbox");
const unavailable = () =>
  new HttpError(404, "NOT_FOUND", "Generation job not found.");
export const leaseMs = 90_000;
const deadlineMs = 15 * 60_000;

export function transaction<T>(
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

export const liveProject = ({ ownerId, projectId }: Scope) => ({
  _id: projectId,
  ownerId,
  deletedAt: null,
});

export function jobView(row: GenerationJob): JobView {
  return {
    id: row._id,
    projectId: row.projectId,
    storyboardId: row.storyboardId,
    state: row.state,
    stage: row.stage,
    revision: row.revision,
    attempt: row.attempt,
    errorCode: row.errorCode,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deadlineAt: row.deadlineAt.toISOString(),
    actions: { cancel: row.state === "queued" || row.state === "running" },
  };
}

export function snapshotHash(value: Snapshot) {
  return hash(
    JSON.stringify([
      value.contentHash,
      value.storyHash,
      value.canonicalizationVersion,
      value.topic,
      value.audience,
      value.notes,
      value.voicePreset,
      ...(value.renderConfig ? [renderConfigIdentity(value.renderConfig)] : []),
      ...(value.captionRevision
        ? [revisionIdentity(value.captionRevision)]
        : []),
    ]),
  );
}

export function validSnapshot(
  job: Pick<GenerationJob, "inputHash" | "inputSnapshot">,
) {
  try {
    const snapshot = job.inputSnapshot;
    const plan = validatePlan(snapshot.plan, snapshot).plan;
    if (!plan || snapshot.canonicalizationVersion !== 1) return false;
    if (
      snapshot.renderConfig !== undefined &&
      !renderConfigSchema.safeParse(snapshot.renderConfig).success
    )
      return false;
    if (
      snapshot.captionRevision !== undefined &&
      (!snapshot.renderConfig ||
        !captionRevisionSchema.safeParse(snapshot.captionRevision).success)
    )
      return false;
    const hashes = storyboardHashes(plan);
    return (
      hashes.contentHash === snapshot.contentHash &&
      hashes.storyHash === snapshot.storyHash &&
      snapshotHash(snapshot) === job.inputHash
    );
  } catch {
    return false;
  }
}

async function assertParent(db: Db, scope: Scope, session: ClientSession) {
  if (
    !(await db
      .collection<{ _id: string }>("projects")
      .findOne(liveProject(scope), {
        session,
        projection: { _id: 1 },
      }))
  )
    throw unavailable();
}

type CommandResult = { data: JobView; replayed: boolean };
async function replay(
  db: Db,
  receipt: Omit<Command, "response">,
  session: ClientSession,
): Promise<CommandResult | null> {
  const { ownerId, projectId, route, keyHash, requestHash } = receipt;
  const previous = await commands(db).findOne(
    { ownerId, projectId, route, keyHash },
    { session },
  );
  if (!previous) return null;
  if (previous.requestHash !== requestHash)
    throw new HttpError(
      409,
      "IDEMPOTENCY_CONFLICT",
      "This command key was used with different input.",
    );
  return { data: previous.response, replayed: true };
}

export function queueGeneration(
  db: Db,
  scope: Scope,
  key: string,
  input: GenerationInput,
  configure?: () => RenderConfig | null,
) {
  const { ownerId, projectId } = scope;
  const now = new Date();
  const identity = base("job", ownerId, now);
  const receipt = {
    ...base("gcmd", ownerId, now),
    ...scope,
    route: "enqueue" as const,
    keyHash: hash(key),
    requestHash: hash(
      JSON.stringify([
        input.storyboardId,
        input.approvalId,
        input.expectedDraftRevision,
        input.expectedDraftHash,
        input.expectedContentHash,
        input.confirm,
        ...(input.acknowledgePossibleRepeat ? [true] : []),
      ]),
    ),
    jobId: identity._id,
  };
  return transaction(db, async (session) => {
    const loaded = await loadDraft(db, ownerId, projectId, session);
    const prior = await replay(db, receipt, session);
    if (prior) return prior;
    const { draft } = loaded;
    if (
      draft.revision !== input.expectedDraftRevision ||
      draft.contentHash !== input.expectedDraftHash
    )
      throw new HttpError(
        409,
        "REVISION_CONFLICT",
        "The saved draft changed. Review the current storyboard.",
      );
    const candidate = await candidates(db).findOne(
      { ...scope, _id: input.storyboardId },
      { session },
    );
    if (!candidate)
      throw new HttpError(404, "NOT_FOUND", "Storyboard not found.");
    if (candidate.contentHash !== input.expectedContentHash)
      throw new HttpError(
        409,
        "HASH_MISMATCH",
        "The storyboard content changed.",
      );
    checkCandidate(draft, candidate);

    if (
      !(await approvals(db).findOne(
        {
          ...scope,
          _id: input.approvalId,
          subjectId: candidate._id,
          approvedBy: ownerId,
          subjectHash: candidate.storyHash,
          contentHash: candidate.contentHash,
          canonicalizationVersion: candidate.canonicalizationVersion,
        },
        { session },
      ))
    )
      throw new HttpError(
        409,
        "APPROVAL_REQUIRED",
        "Approve this exact storyboard before preparing generation.",
      );

    const renderConfig = configure?.();
    if (renderConfig && !input.acknowledgePossibleRepeat) {
      const earlierSpeech = await db
        .collection("speechStages")
        .findOne(scope, { session, projection: { _id: 1 } });
      throw new HttpError(
        409,
        earlierSpeech ? "REPEAT_ACK_REQUIRED" : "SPEECH_ACK_REQUIRED",
        earlierSpeech
          ? "A new generation may use speech credits again. Confirm to continue."
          : "Confirm the speech-credit acknowledgement to generate video.",
      );
    }
    const snapshot: Snapshot = {
      plan: candidate.content,
      topic: draft.topic,
      audience: draft.audience,
      notes: draft.notes,
      voicePreset: draft.voicePreset,
      contentHash: candidate.contentHash,
      storyHash: candidate.storyHash,
      canonicalizationVersion: candidate.canonicalizationVersion,
      ...(renderConfig && { renderConfig }),
    };
    return persistQueued(
      db,
      loaded,
      session,
      receipt,
      { storyboardId: candidate._id, approvalId: input.approvalId },
      snapshot,
    );
  });
}

async function persistQueued(
  db: Db,
  loaded: Awaited<ReturnType<typeof loadDraft>>,
  session: ClientSession,
  receipt: Omit<Command, "response">,
  source: Pick<GenerationJob, "storyboardId" | "approvalId">,
  snapshot: Snapshot,
): Promise<CommandResult> {
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 128 * 1024)
    throw new HttpError(
      422,
      "INPUT_TOO_LARGE",
      "This video exceeds the generation input limit.",
    );
  const { ownerId, projectId, jobId } = receipt;
  const scope = { ownerId, projectId };
  const now = new Date();
  await fenceIdleProject(db, loaded, scope, session, jobId);
  const row: GenerationJob = {
    ...scope,
    _id: jobId,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
    ...source,
    inputSnapshot: snapshot,
    inputHash: snapshotHash(snapshot),
    state: "queued",
    stage: "queued",
    revision: 1,
    attempt: 0,
    fence: 0,
    leaseUntil: null,
    deadlineAt: new Date(now.getTime() + deadlineMs),
    errorCode: null,
  };
  const data = jobView(row);
  await jobs(db).insertOne(row, { session });
  await commands(db).insertOne({ ...receipt, response: data }, { session });
  await outbox(db).insertOne(
    {
      ...base("gout", ownerId, now),
      ...scope,
      jobId,
      state: "pending",
      leaseToken: null,
      leaseUntil: null,
      availableAt: now,
    },
    { session },
  );
  return { data, replayed: false };
}

export async function queueVideoRevision(
  db: Db,
  scope: Scope,
  source: Pick<GenerationJob, "storyboardId" | "approvalId">,
  identity: {
    videoId: string;
    action: "captions" | "regenerate";
    key: string;
    body: unknown;
  },
  prepare: () => Promise<Snapshot>,
) {
  const { ownerId, projectId } = scope;
  const receipt = {
    ...base("gcmd", ownerId, new Date()),
    ...scope,
    route: "enqueue" as const,
    keyHash: hash(
      `video-revision\0${JSON.stringify([identity.videoId, identity.action, identity.key])}`,
    ),
    requestHash: hash(JSON.stringify(identity.body)),
    jobId: base("job", ownerId, new Date())._id,
  };
  const previous = await transaction(db, async (session) => {
    await assertParent(db, scope, session);
    return replay(db, receipt, session);
  });
  if (previous) return previous;
  const snapshot = await prepare();
  return transaction(db, async (session) => {
    const loaded = await loadDraft(db, ownerId, projectId, session);
    return (
      (await replay(db, receipt, session)) ??
      (await persistQueued(db, loaded, session, receipt, source, snapshot))
    );
  });
}

async function currentView(db: Db, row: GenerationJob, session: ClientSession) {
  const view = jobView(row);
  if (row.state !== "succeeded") return view;
  const output = await renderOutputs(db).findOne(
    {
      ownerId: row.ownerId,
      projectId: row.projectId,
      jobId: row._id,
      inputHash: row.inputHash,
    },
    { session },
  );
  if (!output) throw new Error("Generation output is missing.");
  const { videoAssetId, captionsAssetId, durationSeconds } = output;
  return {
    ...view,
    output: { videoAssetId, captionsAssetId, durationSeconds },
  };
}

export function latestGeneration(db: Db, scope: Scope) {
  return transaction(db, async (session) => {
    await assertParent(db, scope, session);
    const row = await jobs(db).findOne(scope, {
      session,
      sort: { createdAt: -1, _id: -1 },
    });
    return row ? currentView(db, row, session) : null;
  });
}

async function ownedJob(
  db: Db,
  ownerId: string,
  id: string,
  session: ClientSession,
) {
  const row = await jobs(db).findOne({ ownerId, _id: id }, { session });
  if (!row) throw unavailable();
  await assertParent(db, row, session);
  return row;
}

export function readGeneration(db: Db, ownerId: string, id: string) {
  return transaction(db, async (session) =>
    currentView(db, await ownedJob(db, ownerId, id, session), session),
  );
}

export function cancelGeneration(
  db: Db,
  ownerId: string,
  id: string,
  key: string,
  expectedRevision: number,
) {
  const identity = base("gcmd", ownerId, new Date());
  const keyHash = hash(key);
  const requestHash = hash(JSON.stringify([id, expectedRevision]));
  return transaction(db, async (session) => {
    const row = await ownedJob(db, ownerId, id, session);
    const receipt = {
      ...identity,
      projectId: row.projectId,
      route: "cancel" as const,
      keyHash,
      requestHash,
      jobId: id,
    };
    const prior = await replay(db, receipt, session);
    if (prior) return prior;
    if (expectedRevision !== row.revision)
      throw new HttpError(
        409,
        "REVISION_CONFLICT",
        "Job progress changed. Check the current status before cancelling.",
      );
    if (!jobView(row).actions.cancel)
      throw new HttpError(
        409,
        "JOB_NOT_CANCELLABLE",
        "This job can no longer be cancelled.",
      );
    const queued = row.state === "queued";
    const updated = await jobs(db).findOneAndUpdate(
      { _id: id, state: row.state, revision: row.revision },
      {
        $set: {
          state: queued ? "cancelled" : "cancel_requested",
          stage: queued ? "stopped" : row.stage,
          leaseUntil:
            !queued && row.inputSnapshot.renderConfig ? row.leaseUntil : null,
        },
        $inc: { revision: 1, fence: 1 },
        $currentDate: { updatedAt: true },
      },
      { session, returnDocument: "after" },
    );
    if (!updated) throw new Error("Job cancellation lost its state fence.");
    if (queued) await releaseSlot(db, row, id, session);
    const data = jobView(updated);
    await commands(db).insertOne({ ...receipt, response: data }, { session });
    return { data, replayed: false };
  });
}

export async function settleGeneration(
  db: Db,
  row: GenerationJob,
  session: ClientSession,
  state: "cancelled" | "needs_input" | "failed",
  errorCode: GenerationError | null,
) {
  const result = await jobs(db).updateOne(
    { _id: row._id, fence: row.fence, state: { $in: [...activeStates] } },
    {
      $set: { state, stage: "stopped", errorCode, leaseUntil: null },
      $inc: { revision: 1, fence: 1 },
      $currentDate: { updatedAt: true },
    },
    { session },
  );
  if (result.matchedCount) await releaseSlot(db, row, row._id, session);
}
