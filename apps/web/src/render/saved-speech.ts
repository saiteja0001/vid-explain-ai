import type { Db } from "mongodb";
import { HttpError } from "../http.ts";
import { type Snapshot, snapshotHash } from "../jobs/repository.ts";
import {
  mediaObjectKey,
  type MediaStore,
  readVerifiedMedia,
} from "../media/storage.ts";
import { type base, hash } from "../projects/repository.ts";
import type { Plan } from "../storyboards/contracts.ts";
import type { CaptionGroup } from "./captions.ts";
import {
  compileSpeech,
  type Speech,
  speechSchema,
  spokenNarration,
  type TimedScene,
} from "./timing.ts";

type Scope = { ownerId: string; projectId: string };
type Scene = Plan["scenes"][number];
export type SpeechStage = ReturnType<typeof base> &
  Scope & {
    jobId: string;
    sceneId: string;
    fingerprint: string;
    objectKey: string;
    state: "request_started" | "stored";
    result: { bytes: number; sha256: string } | null;
  };
export const speechStages = (db: Db) =>
  db.collection<SpeechStage>("speechStages");
export const speechAssetId = (jobId: string, sceneId: string) =>
  `ast_${hash(`speech/${jobId}/${sceneId}`).slice(0, 32)}`;
export const speechFingerprint = (
  inputHash: string,
  sceneId: string,
  text: string,
) => hash(JSON.stringify([inputHash, sceneId, text]));

export async function readSpeechObject(
  store: MediaStore,
  stage: SpeechStage,
  signal?: AbortSignal,
): Promise<Speech> {
  if (!stage.result)
    throw new Error("The speech object lacks verification metadata.");
  const chunks: Uint8Array[] = [];
  await readVerifiedMedia(
    store,
    {
      ...stage.result,
      objectKey: stage.objectKey,
      contentType: "application/json",
    },
    (chunk) => chunks.push(chunk),
    signal,
  );
  return speechSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

export async function savedScene(
  db: Db,
  storage: MediaStore,
  scope: Scope,
  originalJobId: string,
  snapshot: Snapshot,
  scene: Scene,
  index: number,
  signal?: AbortSignal,
) {
  if (!snapshot.renderConfig) throw unavailable();
  const text = spokenNarration(scene).text;
  const fingerprint = speechFingerprint(
    snapshotHash({ ...snapshot, captionRevision: undefined }),
    scene.id,
    text,
  );
  const objectKey = mediaObjectKey(
    scope,
    speechAssetId(originalJobId, scene.id),
    "application/json",
  );
  const stage = await speechStages(db).findOne(
    {
      ...scope,
      jobId: originalJobId,
      sceneId: scene.id,
      state: "stored",
      fingerprint,
      objectKey,
    },
    { signal },
  );
  if (!stage?.result) throw unavailable();
  let speech: Speech;
  try {
    speech = await readSpeechObject(storage, stage, signal);
  } catch {
    throw unavailable();
  }
  try {
    const compiled = await compileSpeech(
      scene,
      speech,
      snapshot.renderConfig.fps,
      `scene-${index}.mp3`,
    );
    return { ...compiled, stage };
  } catch {
    throw new HttpError(
      422,
      "SPEECH_TIMING_INVALID",
      "The saved narration does not match the storyboard timing.",
    );
  }
}

export function groupsForScene(
  timed: TimedScene,
  fingerprint: string,
): CaptionGroup[] {
  return timed.captions.map(({ text, ...caption }) => ({
    ...caption,
    sceneId: timed.id,
    speechFingerprint: fingerprint,
    originalText: text,
    displayText: text,
  }));
}

function unavailable() {
  return new HttpError(
    503,
    "SPEECH_RECOVERY_REQUIRED",
    "Verified narration is unavailable for this video.",
  );
}
