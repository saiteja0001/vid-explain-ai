import type { ClientSession, Db } from "mongodb";
import { Long } from "mongodb";
import { HttpError } from "../http.ts";
import type { GenerationError, GenerationStage } from "../jobs/contracts.ts";
import {
  type GenerationJob,
  type RenderOutput,
  jobs,
  leaseMs,
  liveProject,
  renderOutputs,
  settleGeneration,
  transaction,
  validSnapshot,
} from "../jobs/repository.ts";
import { assets } from "../media/repository.ts";
import {
  describeMediaAsset,
  mediaObjectKey,
  type MediaStore,
  readVerifiedMedia,
} from "../media/storage.ts";
import { base, hash } from "../projects/repository.ts";
import type { Plan } from "../storyboards/contracts.ts";
import { materializeVideo } from "../videos/repository.ts";
import {
  captionKey,
  type CaptionGroup,
  validateOverrides,
} from "./captions.ts";
import type { RenderConfig } from "./config.ts";
import {
  groupsForScene,
  readSpeechObject,
  savedScene,
  speechAssetId,
  speechFingerprint,
  speechStages as journal,
  type SpeechStage,
} from "./saved-speech.ts";
import { maxSpeechBytes, type Synthesize } from "./speech.ts";
import {
  captionsFile,
  compileSpeech,
  type Speech,
  speechSchema,
  spokenNarration,
  type TimedScene,
} from "./timing.ts";

type Scene = Plan["scenes"][number];
type Scope = { ownerId: string; projectId: string };
export type RenderScene = TimedScene & { bytes: Buffer };
export type Render = (
  scenes: RenderScene[],
  config: RenderConfig,
  signal: AbortSignal,
) => Promise<{ video: Buffer; durationSeconds: number }>;
export type RenderDependencies = {
  storage: MediaStore;
  synthesize?: Synthesize;
  render: Render;
};
const scheduler = (db: Db) =>
  db.collection<{ _id: string; revision: Long }>("renderScheduler");
const projectRows = (db: Db) =>
  db.collection<{ _id: string; activeJobId?: string; contentRevision: Long }>(
    "projects",
  );
const assetId = (seed: string) => `ast_${hash(seed).slice(0, 32)}`;
const scopeOf = ({ ownerId, projectId }: Scope) => ({ ownerId, projectId });

class RenderFailure extends Error {
  readonly code: GenerationError;
  readonly needsInput: boolean;
  constructor(code: GenerationError, needsInput = false) {
    super(code);
    this.code = code;
    this.needsInput = needsInput;
  }
}
class LeaseLost extends Error {}

async function claimRender(db: Db, canSynthesize: boolean, id?: string) {
  const stamp = new Date();
  await scheduler(db).updateOne(
    { _id: "render" },
    {
      $setOnInsert: {
        _id: "render",
        revision: Long.ZERO,
        schemaVersion: 1,
        createdAt: stamp,
        updatedAt: stamp,
      },
    },
    { upsert: true },
  );
  return transaction(db, async (session) => {
    const now = new Date();
    await scheduler(db).updateOne(
      { _id: "render" },
      {
        $inc: { revision: Long.ONE },
        $currentDate: { updatedAt: true },
      },
      { session },
    );
    const active = await jobs(db)
      .find(
        {
          state: { $in: ["running", "cancel_requested"] },
          leaseUntil: { $gt: now },
          "inputSnapshot.renderConfig": { $exists: true },
        },
        { session, limit: 2, projection: { ownerId: 1 } },
      )
      .toArray();
    if (active.length >= 2) return null;
    return jobs(db).findOneAndUpdate(
      {
        ...(id && { _id: id }),
        "inputSnapshot.renderConfig": { $exists: true },
        ...(!canSynthesize && {
          "inputSnapshot.captionRevision": { $type: "object" },
        }),
        ownerId: { $nin: active.map((row) => row.ownerId) },
        deadlineAt: { $gt: now },
        $or: [
          { state: "queued" },
          { state: "running", leaseUntil: { $lte: now } },
        ],
      },
      {
        $set: {
          state: "running",
          stage: "checking",
          leaseUntil: new Date(now.getTime() + leaseMs),
        },
        $inc: { attempt: 1, revision: 1, fence: 1 },
        $currentDate: { updatedAt: true },
      },
      { session, sort: { createdAt: 1, _id: 1 }, returnDocument: "after" },
    );
  });
}

const leaseFilter = (job: GenerationJob, now = new Date()) => ({
  _id: job._id,
  fence: job.fence,
  state: "running" as const,
  leaseUntil: { $gt: now },
  deadlineAt: { $gt: now },
});

async function fenced<T>(
  db: Db,
  job: GenerationJob,
  operation: (session: ClientSession) => Promise<T>,
) {
  return transaction(db, async (session) => {
    // The job write serializes stage commits with cancellation and lease takeover.
    const lease = await jobs(db).updateOne(
      leaseFilter(job),
      { $currentDate: { updatedAt: true } },
      { session },
    );
    if (!lease.matchedCount) throw new LeaseLost();
    const parent = await projectRows(db).findOne(
      { ...liveProject(job), activeJobId: job._id },
      { session, projection: { _id: 1 } },
    );
    const admission = await db.collection("internalAccess").findOne(
      {
        provisionedUserId: job.ownerId,
        enabled: true,
        provisioningState: "active",
      },
      { session, projection: { _id: 1 } },
    );
    if (!parent || !admission) throw new RenderFailure("ACCESS_REVOKED");
    return operation(session);
  });
}

function changeStage(db: Db, job: GenerationJob, stage: GenerationStage) {
  return fenced(db, job, (session) =>
    jobs(db).updateOne(
      { _id: job._id },
      {
        $set: { stage },
        $inc: { revision: 1 },
      },
      { session },
    ),
  );
}

async function readSpeech(
  storage: MediaStore,
  stage: SpeechStage,
): Promise<Speech> {
  if (!stage.result) throw new RenderFailure("PROVIDER_OUTCOME_UNKNOWN", true);
  try {
    return await readSpeechObject(storage, stage);
  } catch {
    throw new RenderFailure(
      stage.state === "stored"
        ? "SPEECH_RECOVERY_REQUIRED"
        : "PROVIDER_OUTCOME_UNKNOWN",
      true,
    );
  }
}

async function sceneSpeech(
  db: Db,
  job: GenerationJob,
  scene: Scene,
  config: RenderConfig,
  dependencies: RenderDependencies,
  signal: AbortSignal,
) {
  const text = spokenNarration(scene).text;
  const key = speechAssetId(job._id, scene.id);
  const fingerprint = speechFingerprint(job.inputHash, scene.id, text);
  const stage: SpeechStage = {
    ...base("speech", job.ownerId, new Date()),
    ...scopeOf(job),
    _id: `speech_${key.slice(4)}`,
    jobId: job._id,
    sceneId: scene.id,
    fingerprint,
    objectKey: mediaObjectKey(job, key, "application/json"),
    state: "request_started",
    result: null,
  };
  const prior = await fenced(db, job, async (session) => {
    const previous = await journal(db).findOne(
      { ...scopeOf(job), jobId: job._id, sceneId: scene.id },
      { session },
    );
    if (!previous) await journal(db).insertOne(stage, { session });
    return previous;
  });
  if (prior) {
    if (
      prior.fingerprint !== fingerprint ||
      prior.objectKey !== stage.objectKey
    )
      throw new RenderFailure("SPEECH_RECOVERY_REQUIRED", true);
    const recovered = await readSpeech(dependencies.storage, prior);
    if (prior.state !== "stored") {
      await fenced(db, job, (session) =>
        journal(db).updateOne(
          { _id: prior._id },
          { $set: { state: "stored" }, $currentDate: { updatedAt: true } },
          { session },
        ),
      );
    }
    return recovered;
  }
  signal.throwIfAborted();
  if (!dependencies.synthesize)
    throw new RenderFailure("RENDERER_NOT_CONNECTED", true);
  let speech: Speech;
  try {
    speech = speechSchema.parse(
      await dependencies.synthesize(config, text, signal),
    );
  } catch {
    throw new RenderFailure("PROVIDER_OUTCOME_UNKNOWN", true);
  }
  const bytes = Buffer.from(JSON.stringify(speech), "utf8");
  if (bytes.length > maxSpeechBytes)
    throw new RenderFailure("PROVIDER_OUTCOME_UNKNOWN", true);
  const descriptor = describeMediaAsset(
    {
      ...scopeOf(job),
      assetId: key,
      kind: "alignment",
      contentType: "application/json",
      producerFingerprint: fingerprint,
    },
    bytes,
  );
  const result = { bytes: descriptor.bytes, sha256: descriptor.sha256 };
  await fenced(db, job, (session) =>
    journal(db).updateOne(
      { _id: stage._id },
      {
        $set: { result },
        $currentDate: { updatedAt: true },
      },
      { session },
    ),
  );
  try {
    signal.throwIfAborted();
    await dependencies.storage.putIfAbsent(descriptor, bytes);
    await readVerifiedMedia(dependencies.storage, descriptor);
  } catch {
    throw new RenderFailure("SPEECH_RECOVERY_REQUIRED", true);
  }
  await fenced(db, job, (session) =>
    journal(db).updateOne(
      { _id: stage._id },
      {
        $set: { state: "stored" },
        $currentDate: { updatedAt: true },
      },
      { session },
    ),
  );
  return speech;
}

async function promote(
  db: Db,
  job: GenerationJob,
  dependencies: RenderDependencies,
  video: Buffer,
  captions: Buffer,
  durationSeconds: number,
  signal: AbortSignal,
) {
  const prefix = `output/${job._id}/${job.fence}`;
  const videoAssetId = assetId(`${prefix}/video`);
  const captionsAssetId = assetId(`${prefix}/captions`);
  const input = { ...scopeOf(job), producerFingerprint: job.inputHash };
  const pair = [
    {
      bytes: video,
      asset: describeMediaAsset(
        {
          ...input,
          assetId: videoAssetId,
          kind: "video",
          contentType: "video/mp4",
        },
        video,
      ),
    },
    {
      bytes: captions,
      asset: describeMediaAsset(
        {
          ...input,
          assetId: captionsAssetId,
          kind: "captions",
          contentType: "text/vtt",
        },
        captions,
      ),
    },
  ];
  for (const { bytes, asset } of pair) {
    signal.throwIfAborted();
    await fenced(db, job, async () => {});
    try {
      await dependencies.storage.putIfAbsent(asset, bytes);
      await readVerifiedMedia(dependencies.storage, asset);
    } catch {
      throw new RenderFailure("STORAGE_UNAVAILABLE");
    }
  }
  await fenced(db, job, async (session) => {
    const now = new Date();
    const output: RenderOutput = {
      ...base("rend", job.ownerId, now),
      ...scopeOf(job),
      jobId: job._id,
      inputHash: job.inputHash,
      videoAssetId,
      captionsAssetId,
      durationSeconds,
    };
    const parent = await projectRows(db).updateOne(
      { ...liveProject(job), activeJobId: job._id },
      {
        $unset: { activeJobId: "" },
        $inc: { contentRevision: Long.ONE },
        $set: { "flags.ready": true },
      },
      { session },
    );
    if (!parent.matchedCount) throw new LeaseLost();
    await assets(db).insertMany(
      pair.map(({ asset }) => ({ ...asset, state: "ready", readyAt: now })),
      { session },
    );
    await renderOutputs(db).insertOne(output, { session });
    await materializeVideo(
      db,
      job,
      output,
      session,
      !job.inputSnapshot.captionRevision,
    );
    const finished = await jobs(db).updateOne(
      leaseFilter(job),
      {
        $set: { state: "succeeded", stage: "complete", leaseUntil: null },
        $inc: { revision: 1, fence: 1 },
        $currentDate: { updatedAt: true },
      },
      { session },
    );
    if (!finished.matchedCount) throw new LeaseLost();
  });
}

async function renderRevisionScenes(
  db: Db,
  job: GenerationJob,
  storage: MediaStore,
  signal: AbortSignal,
) {
  const revision = job.inputSnapshot.captionRevision;
  if (!revision) throw new RenderFailure("INPUT_INVALID");
  const prepared: { scene: RenderScene; groups: CaptionGroup[] }[] = [];
  for (const [index, scene] of job.inputSnapshot.plan.scenes.entries()) {
    signal.throwIfAborted();
    const { timed, bytes, stage } = await savedScene(
      db,
      storage,
      scopeOf(job),
      revision.speechSourceJobId,
      job.inputSnapshot,
      scene,
      index,
    ).catch((error: unknown) => {
      throw error instanceof HttpError &&
        error.code === "SPEECH_RECOVERY_REQUIRED"
        ? new RenderFailure("SPEECH_RECOVERY_REQUIRED", true)
        : new RenderFailure("SPEECH_TIMING_INVALID");
    });
    await fenced(db, job, (session) =>
      journal(db).updateOne(
        { jobId: job._id, sceneId: scene.id },
        {
          $setOnInsert: {
            ...stage,
            ...base("speech", job.ownerId, new Date()),
            _id: `speech_${speechAssetId(job._id, scene.id).slice(4)}`,
            jobId: job._id,
          },
        },
        { session, upsert: true },
      ),
    );
    prepared.push({
      scene: { ...timed, bytes },
      groups: groupsForScene(timed, stage.fingerprint),
    });
  }
  const overrides = new Map(
    validateOverrides(
      prepared.flatMap((row) => row.groups),
      revision.overrides,
    ).map((override) => [captionKey(override), override.displayText]),
  );
  return prepared.map(({ scene, groups }) => ({
    ...scene,
    captions: scene.captions.map((caption, index) => ({
      ...caption,
      text: overrides.get(captionKey(groups[index])) ?? caption.text,
    })),
  }));
}

export async function processRender(
  db: Db,
  dependencies: RenderDependencies,
  signal: AbortSignal,
  id?: string,
) {
  signal.throwIfAborted();
  const job = await claimRender(db, Boolean(dependencies.synthesize), id);
  if (!job) return false;
  const operation = new AbortController();
  const deadline = AbortSignal.timeout(
    Math.max(1, job.deadlineAt.getTime() - Date.now()),
  );
  const abort = AbortSignal.any([signal, deadline, operation.signal]);
  let heartbeat: Promise<unknown> | undefined;
  const interval = setInterval(() => {
    if (abort.aborted || heartbeat) return;
    heartbeat = fenced(db, job, (session) =>
      jobs(db).updateOne(
        leaseFilter(job),
        {
          $set: { leaseUntil: new Date(Date.now() + leaseMs) },
        },
        { session },
      ),
    )
      .catch(() => operation.abort())
      .finally(() => {
        heartbeat = undefined;
      });
  }, 20_000);
  try {
    const config = job.inputSnapshot.renderConfig;
    if (!config || !validSnapshot(job))
      throw new RenderFailure("INPUT_INVALID");
    await changeStage(db, job, "speech");
    const revision = job.inputSnapshot.captionRevision;
    const scenes: RenderScene[] = revision
      ? await renderRevisionScenes(db, job, dependencies.storage, abort)
      : [];
    for (const [index, scene] of (revision
      ? []
      : job.inputSnapshot.plan.scenes
    ).entries()) {
      abort.throwIfAborted();
      const speech = await sceneSpeech(
        db,
        job,
        scene,
        config,
        dependencies,
        abort,
      );
      try {
        const { timed, bytes } = await compileSpeech(
          scene,
          speech,
          config.fps,
          `scene-${index}.mp3`,
        );
        scenes.push({ ...timed, bytes });
      } catch {
        throw new RenderFailure("SPEECH_TIMING_INVALID");
      }
    }
    const duration =
      scenes.reduce((sum, scene) => sum + scene.frames, 0) / config.fps;
    if (duration < 60 || duration > 90)
      throw new RenderFailure("SPEECH_TIMING_INVALID");
    await changeStage(db, job, "rendering");
    const output = await dependencies.render(
      scenes,
      revision
        ? { ...config, rendererVersion: revision.rendererVersion }
        : config,
      abort,
    );
    if (
      output.durationSeconds < 60 ||
      output.durationSeconds > 90 ||
      Math.abs(duration - output.durationSeconds) > 0.1
    )
      throw new RenderFailure("RENDER_FAILED");
    await changeStage(db, job, "uploading");
    await promote(
      db,
      job,
      dependencies,
      output.video,
      captionsFile(scenes, config.fps),
      output.durationSeconds,
      abort,
    );
  } catch (error) {
    if (
      !(error instanceof LeaseLost) &&
      !signal.aborted &&
      !operation.signal.aborted
    ) {
      const failure =
        error instanceof RenderFailure
          ? error
          : new RenderFailure("RENDER_FAILED");
      await transaction(db, async (session) => {
        const row = await jobs(db).findOne(leaseFilter(job), { session });
        if (row)
          await settleGeneration(
            db,
            row,
            session,
            failure.needsInput ? "needs_input" : "failed",
            failure.code,
          );
      });
    }
  } finally {
    clearInterval(interval);
    await heartbeat;
    await transaction(db, async (session) => {
      const cancelled = await jobs(db).findOne(
        { _id: job._id, state: "cancel_requested", fence: job.fence + 1 },
        { session },
      );
      if (cancelled)
        await settleGeneration(db, cancelled, session, "cancelled", null);
    });
  }
  return true;
}
