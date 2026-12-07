import { type ClientSession, type Db, Long } from "mongodb";
import { HttpError } from "../http.ts";
import {
  type GenerationJob,
  jobs,
  liveProject,
  type RenderOutput,
  renderOutputs,
  transaction,
} from "../jobs/repository.ts";
import { assets } from "../media/repository.ts";
import { base, hash } from "../projects/repository.ts";
import {
  type ReviewInput,
  type Selection,
  type VideoApproval,
  type VideoPage,
  type VideoView,
  videoIdForJob,
} from "./contracts.ts";

type Scope = { ownerId: string; projectId: string };
type Base = ReturnType<typeof base> & Scope;
type Video = Base &
  Omit<VideoView, "id" | "approval" | "createdAt" | "parentVideoId"> & {
    jobId: string;
    storyApprovalId: string;
    renderSpec: GenerationJob["inputSnapshot"];
  };
type Approval = Base &
  Omit<VideoApproval, "id" | "approvedAt"> & {
    approvedAt: Date;
    approvedBy: string;
  };
type Receipt = Base & {
  videoId: string;
  action: ReviewInput["action"];
  keyHash: string;
  requestHash: string;
  response: VideoApproval | Selection;
};
type Project = {
  _id: string;
  title: string;
  revision: number;
  selectedVideoId?: string;
  latestReadyVideoId?: string;
};
const videos = (db: Db) => db.collection<Video>("videos");
const projects = (db: Db) => db.collection<Project>("projects");
const approvals = (db: Db) => db.collection<Approval>("videoApprovals");
const commands = (db: Db) => db.collection<Receipt>("videoCommands");
const missing = () => new HttpError(404, "NOT_FOUND", "Video not found.");
const scopeOf = ({ ownerId, projectId }: Scope) => ({ ownerId, projectId });

export async function readReadyVideoMedia(
  db: Db,
  scope: Scope,
  videoId: string,
  captionsId: string,
  session: ClientSession,
) {
  const filter = { ...scope, state: "ready" as const };
  const video = await assets(db).findOne(
    { ...filter, _id: videoId, kind: "video", contentType: "video/mp4" },
    { session },
  );
  const captions = await assets(db).findOne(
    { ...filter, _id: captionsId, kind: "captions", contentType: "text/vtt" },
    { session },
  );
  return video && captions ? { video, captions } : null;
}

export async function materializeVideo(
  db: Db,
  job: GenerationJob,
  output: RenderOutput,
  session: ClientSession,
  initializeSelection: boolean,
) {
  const scope = scopeOf(job);
  const _id = videoIdForJob(job._id);
  const pair = await readReadyVideoMedia(
    db,
    scope,
    output.videoAssetId,
    output.captionsAssetId,
    session,
  );
  if (
    !pair ||
    pair.video.producerFingerprint !== output.inputHash ||
    pair.captions.producerFingerprint !== output.inputHash ||
    output.inputHash !== job.inputHash
  )
    throw new Error("A verified rendered asset pair is required.");
  const row: Video = {
    ...base("vid", job.ownerId, output.createdAt),
    ...scope,
    _id,
    jobId: job._id,
    storyboardId: job.storyboardId,
    storyApprovalId: job.approvalId,
    title: job.inputSnapshot.plan.title,
    renderSpec: job.inputSnapshot,
    renderSpecHash: job.inputHash,
    outputHash: hash(JSON.stringify([pair.video.sha256, pair.captions.sha256])),
    outputAssetId: output.videoAssetId,
    captionsAssetId: output.captionsAssetId,
    durationSeconds: output.durationSeconds,
  };
  const parent = await projects(db).findOne(liveProject(scope), { session });
  if (!parent) throw missing();
  const previous =
    parent.latestReadyVideoId &&
    (await videos(db).findOne(
      { ...scope, _id: parent.latestReadyVideoId },
      { session },
    ));
  const latest =
    !previous ||
    row.createdAt > previous.createdAt ||
    (row.createdAt.getTime() === previous.createdAt.getTime() &&
      row._id > previous._id);
  await videos(db).insertOne(row, { session });
  await projects(db).updateOne(
    liveProject(scope),
    {
      $inc: { contentRevision: Long.ONE },
      $set: {
        "flags.ready": true,
        ...(latest && { latestReadyVideoId: _id }),
        ...(initializeSelection &&
          !parent.selectedVideoId && { selectedVideoId: _id }),
      },
    },
    { session },
  );
}

export async function backfillVideos(db: Db) {
  for await (const output of renderOutputs(db)
    .find()
    .sort({ createdAt: 1, _id: 1 })) {
    await transaction(db, async (session) => {
      const scope = scopeOf(output);
      if (
        await videos(db).findOne({ ...scope, jobId: output.jobId }, { session })
      )
        return;
      if (
        !(await projects(db).findOne(liveProject(scope), {
          session,
          projection: { _id: 1 },
        }))
      )
        return;
      const job = await jobs(db).findOne(
        {
          ...scope,
          _id: output.jobId,
          state: "succeeded",
          inputHash: output.inputHash,
        },
        { session },
      );
      if (job) await materializeVideo(db, job, output, session, false);
    });
  }
}

function approvalView(row: Approval): VideoApproval {
  return {
    id: row._id,
    projectId: row.projectId,
    kind: row.kind,
    subjectId: row.subjectId,
    subjectHash: row.subjectHash,
    outputHash: row.outputHash,
    renderSpecHash: row.renderSpecHash,
    approvedAt: row.approvedAt.toISOString(),
  };
}

function videoView(row: Video, approval?: Approval): VideoView {
  return {
    id: row._id,
    parentVideoId: row.renderSpec.captionRevision?.parentVideoId ?? null,
    projectId: row.projectId,
    storyboardId: row.storyboardId,
    title: row.title,
    durationSeconds: row.durationSeconds,
    outputHash: row.outputHash,
    renderSpecHash: row.renderSpecHash,
    outputAssetId: row.outputAssetId,
    captionsAssetId: row.captionsAssetId,
    createdAt: row.createdAt.toISOString(),
    approval:
      approval?.outputHash === row.outputHash &&
      approval.renderSpecHash === row.renderSpecHash
        ? approvalView(approval)
        : null,
  };
}

export function listVideos(
  db: Db,
  scope: Scope,
  limit = 20,
  cursor?: string,
): Promise<VideoPage> {
  return transaction(db, async (session) => {
    const parent = await projects(db).findOne(liveProject(scope), { session });
    if (!parent) throw missing();
    const after = cursor
      ? await videos(db).findOne({ ...scope, _id: cursor }, { session })
      : null;
    if (cursor && !after)
      throw new HttpError(
        400,
        "INVALID_CURSOR",
        "Refresh the video list before loading more.",
      );
    const rows = await videos(db)
      .find(
        {
          ...scope,
          ...(after && {
            $or: [
              { createdAt: { $lt: after.createdAt } },
              { createdAt: after.createdAt, _id: { $lt: after._id } },
            ],
          }),
        },
        { session, sort: { createdAt: -1, _id: -1 }, limit: limit + 1 },
      )
      .toArray();
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    const approved = await approvals(db)
      .find(
        { ...scope, subjectId: { $in: rows.map((row) => row._id) } },
        { session },
      )
      .toArray();
    const bySubject = new Map(approved.map((row) => [row.subjectId, row]));
    return {
      data: rows.map((row) => videoView(row, bySubject.get(row._id))),
      project: {
        id: parent._id,
        title: parent.title,
        revision: parent.revision,
        selectedVideoId: parent.selectedVideoId ?? null,
        latestReadyVideoId: parent.latestReadyVideoId ?? null,
      },
      page: {
        hasMore,
        nextCursor: hasMore ? (rows.at(-1)?._id ?? null) : null,
      },
    };
  });
}

async function ownedVideo(
  db: Db,
  ownerId: string,
  _id: string,
  session: ClientSession,
) {
  const row = await videos(db).findOne({ ownerId, _id }, { session });
  if (!row) throw missing();
  const scope = scopeOf(row);
  const parent = await projects(db).findOne(liveProject(scope), { session });
  if (!parent) throw missing();
  return { row, scope, parent };
}

export async function readVideoInSession(
  db: Db,
  ownerId: string,
  id: string,
  session: ClientSession,
) {
  const { row, scope } = await ownedVideo(db, ownerId, id, session);
  const approval = await approvals(db).findOne(
    { ...scope, subjectId: id },
    { session },
  );
  return videoView(row, approval ?? undefined);
}

export function readVideo(db: Db, ownerId: string, id: string) {
  return transaction(db, (session) =>
    readVideoInSession(db, ownerId, id, session),
  );
}

export function readRevisionSource(db: Db, ownerId: string, id: string) {
  return transaction(
    db,
    async (session) => (await ownedVideo(db, ownerId, id, session)).row,
  );
}

export function reviewVideo(
  db: Db,
  ownerId: string,
  id: string,
  key: string,
  input: ReviewInput,
) {
  const common = base("vcmd", ownerId, new Date());
  const keyHash = hash(key);
  const requestHash = hash(
    JSON.stringify(
      input.action === "approve"
        ? [
            input.action,
            input.expectedOutputHash,
            input.expectedRenderSpecHash,
            true,
          ]
        : [input.action, input.expectedProjectRevision],
    ),
  );
  return transaction(db, async (session) => {
    const { row, parent, scope } = await ownedVideo(db, ownerId, id, session);
    const previous = await commands(db).findOne(
      { ...scope, videoId: id, action: input.action, keyHash },
      { session },
    );
    if (previous) {
      if (previous.requestHash !== requestHash)
        throw new HttpError(
          409,
          "IDEMPOTENCY_KEY_REUSED",
          "Use the original request with this command key.",
        );
      return { data: previous.response, replayed: true };
    }
    if (
      !(await readReadyVideoMedia(
        db,
        scope,
        row.outputAssetId,
        row.captionsAssetId,
        session,
      ))
    )
      throw new HttpError(
        409,
        "VIDEO_NOT_READY",
        "This version’s files are unavailable.",
      );
    let data: VideoApproval | Selection;
    if (input.action === "select") {
      const saved = await projects(db).updateOne(
        { ...liveProject(scope), revision: input.expectedProjectRevision },
        {
          $set: { selectedVideoId: id },
          $inc: { revision: 1, contentRevision: Long.ONE },
          $currentDate: { updatedAt: true },
        },
        { session },
      );
      if (!saved.matchedCount)
        throw new HttpError(
          409,
          "REVISION_CONFLICT",
          "Selection changed. Refresh and try again.",
        );
      data = {
        projectId: scope.projectId,
        videoId: id,
        projectRevision: parent.revision + 1,
      };
    } else {
      if (
        row.outputHash !== input.expectedOutputHash ||
        row.renderSpecHash !== input.expectedRenderSpecHash
      )
        throw new HttpError(
          409,
          "HASH_MISMATCH",
          "Refresh and review this exact video version first.",
        );
      await projects(db).updateOne(
        liveProject(scope),
        { $inc: { contentRevision: Long.ONE } },
        { session },
      );
      const existing = await approvals(db).findOne(
        { ...scope, subjectId: id },
        { session },
      );
      const { outputHash, renderSpecHash } = row;
      if (
        existing &&
        (existing.outputHash !== outputHash ||
          existing.renderSpecHash !== renderSpecHash)
      )
        throw new Error(
          "The video approval hashes do not match the immutable video.",
        );
      const now = new Date();
      const approval: Approval = existing ?? {
        ...base("apr", ownerId, now),
        ...scope,
        subjectId: id,
        kind: "video",
        approvedAt: now,
        approvedBy: ownerId,
        subjectHash: hash(JSON.stringify({ outputHash, renderSpecHash })),
        outputHash,
        renderSpecHash,
      };
      if (!existing) await approvals(db).insertOne(approval, { session });
      data = approvalView(approval);
    }
    await commands(db).insertOne(
      {
        ...common,
        ...scope,
        action: input.action,
        videoId: id,
        keyHash,
        requestHash,
        response: data,
      },
      { session },
    );
    return { data, replayed: false };
  });
}
