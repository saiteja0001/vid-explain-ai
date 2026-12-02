import type { Db } from "mongodb";
import { HttpError } from "../http.ts";
import { queueVideoRevision, validSnapshot } from "../jobs/repository.ts";
import type { MediaStore } from "../media/storage.ts";
import {
  captionKey,
  type CaptionGroup,
  type CaptionOverride,
  type CaptionReview,
  validateOverrides,
} from "../render/captions.ts";
import { groupsForScene, savedScene } from "../render/saved-speech.ts";
import { readRevisionSource } from "./repository.ts";

type Video = Awaited<ReturnType<typeof readRevisionSource>>;
type RevisionInput = {
  expectedRenderSpecHash: string;
  overrides?: CaptionOverride[];
};

const captionReadConcurrency = 3;
const captionReadDeadlineMs = 12_000;

async function readGroups(
  db: Db,
  video: Video,
  openStorage: () => MediaStore,
  requestSignal?: AbortSignal,
) {
  const snapshot = video.renderSpec;
  if (
    !snapshot.renderConfig ||
    !validSnapshot({ inputHash: video.renderSpecHash, inputSnapshot: snapshot })
  )
    throw new HttpError(
      409,
      "SOURCE_CHANGED",
      "The saved video source could not be verified.",
    );
  let storage: MediaStore;
  try {
    storage = openStorage();
  } catch {
    throw new HttpError(
      503,
      "SPEECH_RECOVERY_REQUIRED",
      "Verified narration storage is unavailable.",
    );
  }
  const speechSourceJobId =
    snapshot.captionRevision?.speechSourceJobId ?? video.jobId;
  const deadline = AbortSignal.timeout(captionReadDeadlineMs);
  const stop = new AbortController();
  const signal = AbortSignal.any(
    requestSignal
      ? [deadline, stop.signal, requestSignal]
      : [deadline, stop.signal],
  );
  const { scenes } = snapshot.plan;
  const scope = { ownerId: video.ownerId, projectId: video.projectId };
  const byScene: CaptionGroup[][] = [];
  let nextScene = 0;
  async function readSceneGroups() {
    while (nextScene < scenes.length) {
      signal.throwIfAborted();
      const index = nextScene++;
      const { timed, stage } = await savedScene(
        db,
        storage,
        scope,
        speechSourceJobId,
        snapshot,
        scenes[index],
        index,
        signal,
      );
      signal.throwIfAborted();
      byScene[index] = groupsForScene(timed, stage.fingerprint);
    }
  }
  try {
    await Promise.all(
      Array.from(
        { length: Math.min(captionReadConcurrency, scenes.length) },
        readSceneGroups,
      ),
    );
  } catch (error) {
    if (deadline.aborted)
      throw new HttpError(
        503,
        "SPEECH_RECOVERY_REQUIRED",
        "Saved narration verification timed out. Try again.",
      );
    throw error;
  } finally {
    stop.abort();
  }
  const groups = byScene.flat();
  const overrides = validateOverrides(
    groups,
    snapshot.captionRevision?.overrides ?? [],
  );
  return {
    groups,
    overrides,
    speechSourceJobId,
    fps: snapshot.renderConfig.fps,
  };
}

export async function readCaptionReview(
  db: Db,
  ownerId: string,
  id: string,
  openStorage: () => MediaStore,
  requestSignal?: AbortSignal,
): Promise<CaptionReview> {
  const video = await readRevisionSource(db, ownerId, id);
  const { groups, overrides, fps } = await readGroups(
    db,
    video,
    openStorage,
    requestSignal,
  );
  const display = new Map(
    overrides.map((override) => [captionKey(override), override.displayText]),
  );
  return {
    sourceVideoId: video._id,
    renderSpecHash: video.renderSpecHash,
    fps,
    groups: groups.map((group) => ({
      ...group,
      displayText: display.get(captionKey(group)) ?? group.originalText,
    })),
  };
}

export async function reviseVideo(
  db: Db,
  ownerId: string,
  id: string,
  key: string,
  input: RevisionInput,
  openStorage: () => MediaStore,
  configured: boolean,
  requestSignal?: AbortSignal,
) {
  const video = await readRevisionSource(db, ownerId, id);
  const action = input.overrides === undefined ? "regenerate" : "captions";
  const result = await queueVideoRevision(
    db,
    { ownerId, projectId: video.projectId },
    { storyboardId: video.storyboardId, approvalId: video.storyApprovalId },
    { videoId: id, action, key, body: input },
    async () => {
      if (input.expectedRenderSpecHash !== video.renderSpecHash)
        throw new HttpError(
          409,
          "SOURCE_CHANGED",
          "Refresh the video and review its captions again.",
        );
      if (!configured)
        throw new HttpError(
          503,
          "RENDERER_NOT_CONNECTED",
          "Local video rendering is unavailable.",
        );
      const {
        groups,
        overrides: previous,
        speechSourceJobId,
      } = await readGroups(db, video, openStorage, requestSignal);
      const overrides = input.overrides
        ? validateOverrides(groups, input.overrides)
        : previous;
      if (
        action === "captions" &&
        JSON.stringify(previous) === JSON.stringify(overrides)
      )
        throw new HttpError(
          409,
          "NO_CHANGES",
          "Update the captions or choose Render again.",
        );
      return {
        ...video.renderSpec,
        captionRevision: {
          version: 1,
          rendererVersion: "plan-v2-2",
          parentVideoId: id,
          speechSourceJobId,
          overrides,
        },
      };
    },
  );
  return {
    data: {
      sourceVideoId: id,
      sourceRenderSpecHash: video.renderSpecHash,
      job: result.data,
    },
    replayed: result.replayed,
  };
}
