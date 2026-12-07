import { z } from "zod";
import { digestPattern } from "../media/protocol.ts";
import { projectId } from "../projects/contracts.ts";
import { videoIdPattern } from "../videos/contracts.ts";

export const captionLimit = 2200;
export const deliveryWindowMs = 15 * 60_000;
export const intentId = z.string().regex(/^pub_[a-f0-9]{32}$/);
const publication = {
  projectId,
  payload: z.strictObject({
    videoId: z.string().regex(videoIdPattern),
    videoApprovalId: z.string().regex(/^apr_[a-f0-9]{32}$/),
    expectedOutputHash: z.string().regex(digestPattern),
    destination: z.strictObject({
      connectionId: z.string().regex(/^igc_[a-f0-9]{32}$/),
      instagramUserId: z.string().regex(/^\d{1,100}$/),
      destinationEpoch: z.int().min(1).max(2_147_483_647),
    }),
    caption: z
      .string()
      .refine(
        (value) =>
          value.length <= captionLimit * 2 &&
          [...value].length <= captionLimit &&
          !value.includes("\0") &&
          value === value.toWellFormed(),
      ),
  }),
};
export const scheduleInput = z.strictObject({
  localTime: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  timezone: z.string().min(1).max(100),
  utcOffset: z
    .string()
    .regex(/^[+-](?:0\d|1\d|2[0-3]):[0-5]\d$/)
    .optional(),
});
const immediateInput = z.strictObject({
  ...publication,
  mode: z.literal("now"),
  confirm: z.literal(true),
});
const scheduledInput = z.strictObject({
  ...publication,
  mode: z.literal("schedule"),
  schedule: scheduleInput,
  confirm: z.literal(true),
});
export const createInput = z.discriminatedUnion("mode", [
  immediateInput,
  scheduledInput,
]);
const revision = z.int().min(1).max(2_147_483_647);
export const replaceInput = z.discriminatedUnion("mode", [
  immediateInput.extend({ expectedRevision: revision }),
  scheduledInput.extend({ expectedRevision: revision }),
]);
export const actionInput = z.strictObject({
  expectedRevision: z.int().min(1).max(2_147_483_647),
  confirm: z.literal(true),
});
export const historyQuery = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9]\d?$/)
    .transform(Number)
    .pipe(z.int().max(50))
    .default(20),
  cursor: intentId.optional(),
  focus: intentId.optional(),
  videoId: z.string().regex(videoIdPattern).optional(),
});
export type PublishInput = z.output<typeof createInput>;
export type PublishAction = "cancel" | "retry";
export type ReplaceInput = z.output<typeof replaceInput>;
export type ScheduleInput = z.output<typeof scheduleInput>;
export type ScheduleView = Required<ScheduleInput> & { utc: string };
export type NextSchedule = ScheduleView & {
  intentId: string;
  videoId: string;
};

const immediatePreSubmitStates = [
  "queued",
  "preparing",
  "processing",
] as const;
export const submittedStates = [
  "submitting",
  "outcome_unknown",
  "needs_attention",
] as const;
export const retryableStates = [
  "paused_auth",
  "failed_safe",
  "cancelled",
] as const;
export const preSubmitStates = [
  "scheduled",
  ...immediatePreSubmitStates,
] as const;
export const immediateStates = [
  ...immediatePreSubmitStates,
  ...submittedStates,
  ...retryableStates,
  "published",
] as const;
export type PublishState = (typeof immediateStates)[number] | "scheduled";
export const errorCodes = [
  "RECONNECT_REQUIRED",
  "VIDEO_UNAVAILABLE",
  "ACCESS_DISABLED",
  "CONTAINER_FAILED",
  "PROCESSING_TIMEOUT",
  "PUBLISH_UNCONFIRMED",
  "WORKER_INTERRUPTED",
  "DELIVERY_WINDOW_EXPIRED",
] as const;
export type PublishError = (typeof errorCodes)[number];

export type PublishIntentView = {
  id: string;
  projectId: string;
  videoId: string;
  title: string;
  assetHash: string;
  destination: PublishInput["payload"]["destination"] & {
    usernameAtApproval: string;
  };
  caption: string;
  revision: number;
  state: PublishState;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  providerMediaId: string | null;
  permalink: string | null;
  errorCode: PublishError | null;
  mode: "now" | "schedule";
  schedule: ScheduleView | null;
  retryDeadlineAt: string;
  actions: { cancel: boolean; retry: boolean; edit: boolean };
};
export type PublishHistory = {
  data: PublishIntentView[];
  page: { nextCursor: string | null };
};
