export const jobIdPattern = /^job_[a-f0-9]{32}$/;
export const generationStates = [
  "queued",
  "running",
  "cancel_requested",
  "cancelled",
  "needs_input",
  "failed",
  "succeeded",
] as const;
export const activeStates = ["queued", "running", "cancel_requested"] as const;
export const generationStages = [
  "queued",
  "checking",
  "stopped",
  "speech",
  "rendering",
  "uploading",
  "complete",
] as const;
export const generationErrors = [
  "RENDERER_NOT_CONNECTED",
  "INPUT_INVALID",
  "QUEUE_EXPIRED",
  "JOB_DEADLINE",
  "ACCESS_REVOKED",
  "PROVIDER_OUTCOME_UNKNOWN",
  "SPEECH_RECOVERY_REQUIRED",
  "SPEECH_TIMING_INVALID",
  "RENDER_FAILED",
  "STORAGE_UNAVAILABLE",
] as const;
export type GenerationState = (typeof generationStates)[number];
export type GenerationStage = (typeof generationStages)[number];
export type GenerationError = (typeof generationErrors)[number];
export type GenerationInput = {
  storyboardId: string;
  approvalId: string;
  expectedDraftRevision: number;
  expectedDraftHash: string;
  expectedContentHash: string;
  confirm: true;
  acknowledgePossibleRepeat?: true;
};

export type JobView = {
  id: string;
  projectId: string;
  storyboardId: string;
  state: GenerationState;
  stage: GenerationStage;
  revision: number;
  attempt: number;
  errorCode: GenerationError | null;
  createdAt: string;
  updatedAt: string;
  deadlineAt: string;
  actions: { cancel: boolean };
  output?: {
    videoAssetId: string;
    captionsAssetId: string;
    durationSeconds: number;
  };
};
