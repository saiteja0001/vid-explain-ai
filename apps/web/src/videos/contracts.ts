export const videoIdPattern = /^vid_[a-f0-9]{32}$/;
export const videoIdForJob = (jobId: string) => `vid_${jobId.slice(4)}`;
export const captionRequestTimeoutMs = 20_000;
export type VideoApproval = {
  id: string;
  projectId: string;
  subjectId: string;
  kind: "video";
  subjectHash: string;
  outputHash: string;
  renderSpecHash: string;
  approvedAt: string;
};
export type VideoView = {
  parentVideoId: string | null;
  id: string;
  projectId: string;
  storyboardId: string;
  title: string;
  durationSeconds: number;
  outputHash: string;
  renderSpecHash: string;
  outputAssetId: string;
  captionsAssetId: string;
  createdAt: string;
  approval: VideoApproval | null;
};
export type Selection = {
  projectId: string;
  videoId: string;
  projectRevision: number;
};
export type ReviewInput =
  | {
      action: "approve";
      expectedOutputHash: string;
      expectedRenderSpecHash: string;
      approve: true;
    }
  | { action: "select"; expectedProjectRevision: number };
export type VideoPage = {
  data: VideoView[];
  project: {
    id: string;
    title: string;
    revision: number;
    selectedVideoId: string | null;
    latestReadyVideoId: string | null;
  };
  page: { hasMore: boolean; nextCursor: string | null };
};
