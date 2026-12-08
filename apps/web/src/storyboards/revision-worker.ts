import "server-only";
import type { Db } from "mongodb";
import { findActiveAccess } from "../auth/access.ts";
import { readGeminiConfig } from "../projects/providers.ts";
import { expireStoryboards, receipts, revisionJobs } from "./receipts.ts";
import {
  candidates,
  finishStoryboard,
  storyboardHashes,
  storyboardRequestHash,
} from "./repository.ts";
import { reviseStoryboard } from "./revision.ts";

export async function processStoryboardRevision(db: Db) {
  const jobs = revisionJobs(db);
  const expired = await jobs.findOne(
    { state: { $in: ["queued", "running"] }, deadline: { $lte: new Date() } },
    { sort: { deadline: 1 } },
  );
  if (expired) {
    const { ownerId, projectId, _id } = expired;
    await db.client.withSession((session) =>
      session.withTransaction(async () => {
        await expireStoryboards(db, { ownerId, projectId }, _id, session);
        const receipt = await receipts(db).findOne(
          { _id, ownerId, projectId },
          { session },
        );
        if (receipt?.state !== "running")
          await jobs.updateOne(
            { _id, ownerId, projectId },
            {
              $set: { state: "done", idea: null },
              $currentDate: { updatedAt: true },
            },
            { session },
          );
      }),
    );
  }
  const job = await jobs.findOneAndUpdate(
    { state: "queued", $expr: { $gt: ["$deadline", "$$NOW"] } },
    { $set: { state: "running" }, $currentDate: { updatedAt: true } },
    { sort: { createdAt: 1, _id: 1 }, returnDocument: "after" },
  );
  if (!job) return Boolean(expired);
  const { ownerId, projectId, _id, idea } = job;
  const scope = { ownerId, projectId };
  const receipt = await receipts(db).findOne({ ...scope, _id });
  if (!receipt || !idea)
    throw new Error("Revision request storage is inconsistent.");
  if (receipt.state === "running") {
    const source = await candidates(db).findOne({
      ...scope,
      _id: job.sourceStoryboardId,
    });
    const project = await db
      .collection<{ _id: string; activeJobId?: string }>("projects")
      .findOne(
        {
          _id: projectId,
          ownerId,
          deletedAt: null,
          activeJobId: _id,
        },
        { projection: { _id: 1 } },
      );
    if (!project) throw new Error("Revision lost its project slot.");
    const config = readGeminiConfig(receipt.model, job.fallbackModel ?? null);
    const { key } = config;
    const permitted = await findActiveAccess(db, ownerId);
    const pinned =
      source &&
      source.contentHash === job.sourceContentHash &&
      storyboardHashes(source.content).contentHash === job.sourceContentHash &&
      receipt.requestHash ===
        storyboardRequestHash(projectId, receipt.sourceDraftRevision, [
          job.sourceStoryboardId,
          job.sourceContentHash,
          job.instruction,
          job.sceneId,
        ]);
    const result =
      permitted && pinned && key
        ? await reviseStoryboard(
            { ...config, key },
            {
              source: source.content,
              idea,
              sourceFresh: true,
              deadline: receipt.deadline,
              request: {
                instruction: job.instruction,
                ...(job.sceneId ? { sceneId: job.sceneId } : {}),
              },
            },
          )
        : {
            state: "failed" as const,
            errorCode: !permitted
              ? "ACCESS_DISABLED"
              : !pinned
                ? "SOURCE_CHANGED"
                : "PROVIDER_CONFIGURATION",
          };
    const stillPermitted =
      result.state !== "completed" || (await findActiveAccess(db, ownerId));
    await finishStoryboard(
      db,
      receipt,
      idea,
      stillPermitted
        ? result
        : { state: "failed", errorCode: "ACCESS_DISABLED" },
      result.state === "completed"
        ? result.plannerConfig.promptVersion
        : "storyboard-revision-v1",
      stillPermitted && result.state === "completed"
        ? {
            origin: "revision",
            parentId: job.sourceStoryboardId,
            changedSceneIds: result.changedSceneIds,
            changeSummary: job.sceneId
              ? "Revised selected scene"
              : "Revised storyboard",
          }
        : undefined,
    );
  }
  await jobs.updateOne(
    { ...scope, _id, state: "running" },
    {
      $set: { state: "done", idea: null },
      $currentDate: { updatedAt: true },
    },
  );
  return true;
}
