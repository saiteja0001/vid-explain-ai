import { type ClientSession, type Db, MongoServerError } from "mongodb";
import { HttpError } from "../http.ts";
import {
  type InstagramConfig,
  instagramCredentialId,
} from "../instagram/config.ts";
import {
  connectionAccessToken,
  connections,
} from "../instagram/repository.ts";
import { liveProject, transaction } from "../jobs/repository.ts";
import { fenceMediaProject } from "../media/repository.ts";
import { base, hash } from "../projects/repository.ts";
import {
  readReadyVideoMedia,
  readVideoInSession,
} from "../videos/repository.ts";
import type { PublishingRequestConfig } from "./config.ts";
import {
  deliveryWindowMs,
  type PublishAction,
  type PublishHistory,
  type PublishInput,
  type ReplaceInput,
} from "./contracts.ts";
import { validateSchedule } from "./schedule.ts";
import {
  admitted,
  appendApproval,
  archiveLegacyApproval,
  canCancel,
  canEdit,
  canRetry,
  commands,
  grants,
  type Intent,
  intents,
  intentView,
  projectPublishFlags,
  snapshot,
} from "./store.ts";

const missing = () =>
  new HttpError(404, "NOT_FOUND", "Publication was not found.");
const disabled = () =>
  new HttpError(
    503,
    "PUBLISHING_DISABLED",
    "Instagram publishing is unavailable on this deployment.",
  );
const reconnect = () =>
  new HttpError(
    409,
    "RECONNECT_REQUIRED",
    "Reconnect the approved Instagram account to continue.",
  );
type Destination = PublishInput["payload"]["destination"];

export async function activeDestination(
  db: Db,
  session: ClientSession,
  ownerId: string,
  config: InstagramConfig,
  destination: Destination,
  requireEpoch: boolean,
) {
  const row = await connections(db).findOneAndUpdate(
    {
      _id: destination.connectionId,
      ownerId,
      appId: instagramCredentialId(config),
      instagramUserId: destination.instagramUserId,
      ...(requireEpoch && {
        destinationEpoch: destination.destinationEpoch,
      }),
      $or: [
        { expiresAt: { $gt: new Date() } },
        ...(config.configurationId ? [{ expiresAt: { $exists: false } }] : []),
      ],
    },
    { $currentDate: { updatedAt: true } },
    { session, returnDocument: "after" },
  );
  if (!row) {
    const current = await connections(db).findOne({ ownerId }, { session });
    if (
      current?.instagramUserId &&
      (current.instagramUserId !== destination.instagramUserId ||
        current._id !== destination.connectionId ||
        (requireEpoch &&
          current.destinationEpoch !== destination.destinationEpoch))
    )
      throw new HttpError(
        409,
        "DESTINATION_CHANGED",
        "Review the current Instagram account before posting.",
      );
    throw reconnect();
  }
  if (!row.encryptedToken || !row.username) throw reconnect();
  try {
    const token = connectionAccessToken(config, row);
    return { row, token, username: row.username };
  } catch {
    throw reconnect();
  }
}

type Approval = Pick<
  Intent,
  "ownerId" | "projectId" | "videoId" | "videoApprovalId" | "outputHash"
>;
async function verifyVideo(
  db: Db,
  session: ClientSession,
  approval: Approval,
) {
  const video = await readVideoInSession(
    db,
    approval.ownerId,
    approval.videoId,
    session,
  );
  if (video.projectId !== approval.projectId) throw missing();
  if (
    video.outputHash !== approval.outputHash ||
    video.approval?.id !== approval.videoApprovalId ||
    video.approval.subjectHash !==
      hash(
        JSON.stringify({
          outputHash: video.outputHash,
          renderSpecHash: video.renderSpecHash,
        }),
      )
  )
    throw new HttpError(
      409,
      "VIDEO_NOT_APPROVED",
      "Approve this exact video version before posting.",
    );
  const media = await readReadyVideoMedia(
    db,
    { ownerId: approval.ownerId, projectId: approval.projectId },
    video.outputAssetId,
    video.captionsAssetId,
    session,
  );
  if (
    !media ||
    video.outputHash !==
      hash(JSON.stringify([media.video.sha256, media.captions.sha256])) ||
    media.video.producerFingerprint !== video.renderSpecHash ||
    media.captions.producerFingerprint !== video.renderSpecHash
  )
    throw new HttpError(
      409,
      "VIDEO_NOT_READY",
      "The approved video file is unavailable.",
    );
  return {
    assetId: video.outputAssetId,
    assetHash: media.video.sha256,
    renderSpecHash: video.renderSpecHash,
    title: video.title,
  };
}

export async function verifyIntentVideo(
  db: Db,
  session: ClientSession,
  intent: Intent,
) {
  const video = await verifyVideo(db, session, intent);
  if (
    video.assetId !== intent.assetId ||
    video.assetHash !== intent.assetHash ||
    video.renderSpecHash !== intent.renderSpecHash
  )
    throw new HttpError(
      409,
      "VIDEO_NOT_APPROVED",
      "The approved video version changed.",
    );
}

export async function fenceAdmission(
  db: Db,
  session: ClientSession,
  ownerId: string,
) {
  const result = await db
    .collection("internalAccess")
    .updateOne(
      admitted(ownerId),
      { $currentDate: { updatedAt: true } },
      { session },
    );
  return Boolean(result.matchedCount);
}

async function command(
  db: Db,
  ownerId: string,
  key: string,
  input: unknown,
  perform: (session: ClientSession) => Promise<Intent>,
) {
  const keyHash = hash(key);
  const requestHash = hash(JSON.stringify(input));
  const run = () =>
    transaction(db, async (session) => {
      const prior = await commands(db).findOne(
        { ownerId, keyHash },
        { session },
      );
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new HttpError(
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "Use the original request with this command key.",
          );
        const row = await intents(db).findOne(
          { _id: prior.intentId, ownerId },
          { session },
        );
        if (
          !row ||
          !(await db
            .collection<{ _id: string }>("projects")
            .findOne(liveProject(row), { session, projection: { _id: 1 } }))
        )
          throw missing();
        return { data: intentView(row), replayed: true };
      }
      if (!(await fenceAdmission(db, session, ownerId)))
        throw new HttpError(
          403,
          "ACCESS_DISABLED",
          "This account no longer has studio access.",
        );
      const row = await perform(session);
      await commands(db).insertOne(
        {
          ...base("pubcmd", ownerId, new Date()),
          intentId: row._id,
          keyHash,
          requestHash,
        },
        { session },
      );
      return { data: intentView(row), replayed: false };
    });
  try {
    return await run();
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000)
      return run();
    throw error;
  }
}

async function approvedPublication(
  db: Db,
  session: ClientSession,
  ownerId: string,
  input: PublishInput,
  config: PublishingRequestConfig,
  existingId?: string,
) {
  const { projectId, payload } = input;
  const {
    videoId,
    videoApprovalId,
    expectedOutputHash: outputHash,
    caption,
    destination,
  } = payload;
  const approval = {
    ownerId,
    projectId,
    videoId,
    videoApprovalId,
    outputHash,
  };
  const video = await verifyVideo(db, session, approval);
  const { username } = await activeDestination(
    db,
    session,
    ownerId,
    config.instagram,
    destination,
    true,
  );
  await fenceMediaProject(db, approval, session);
  const existing = await intents(db).findOne(
    {
      ownerId,
      videoId,
      instagramUserId: destination.instagramUserId,
      ...(existingId && { _id: { $ne: existingId } }),
    },
    { session, projection: { _id: 1, state: 1 } },
  );
  if (existing)
    throw new HttpError(
      409,
      existing.state === "published"
        ? "ALREADY_PUBLISHED"
        : "PUBLICATION_EXISTS",
      "Open the existing publication for this video and Instagram account.",
    );

  const now = new Date();
  const schedule =
    input.mode === "schedule"
      ? validateSchedule(input.schedule, now)
      : null;
  const nextRunAt = schedule?.utc ?? now;
  return {
    now,
    fields: {
      ...approval,
      ...video,
      ...destination,
      caption,
      usernameAtApproval: username,
      appId: instagramCredentialId(config.instagram),
      mode: input.mode,
      schedule,
      state: schedule ? ("scheduled" as const) : ("queued" as const),
      nextRunAt,
      deadlineAt: new Date(nextRunAt.getTime() + deliveryWindowMs),
      polls: 0,
    },
  };
}

export function createIntent(
  db: Db,
  ownerId: string,
  key: string,
  input: PublishInput,
  config: PublishingRequestConfig | null,
) {
  return command(db, ownerId, key, ["create", input], async (session) => {
    if (!config) throw disabled();
    const { now, fields } = await approvedPublication(
      db,
      session,
      ownerId,
      input,
      config,
    );
    const row: Intent = {
      ...base("pub", ownerId, now),
      ...fields,
      revision: 1,
      attempt: 1,
    };
    await intents(db).insertOne(row, { session });
    await appendApproval(db, row, now, session);
    if (row.state === "scheduled")
      await projectPublishFlags(db, row, session);
    return row;
  });
}

const revisionConflict = () =>
  new HttpError(
    409,
    "REVISION_CONFLICT",
    "Refresh the publication before trying again.",
  );

const clearLease = {
  leaseUntil: "",
  encryptedToken: "",
  errorCode: "",
} as const;
const clearAttempt = {
  ...clearLease,
  containerId: "",
  containerReady: "",
} as const;

async function saveChange(
  db: Db,
  session: ClientSession,
  row: Intent,
  changes: Partial<Intent>,
  renewedAt?: Date,
) {
  if (renewedAt) await archiveLegacyApproval(db, row, session);
  const updated = await intents(db).findOneAndUpdate(
    snapshot(row),
    {
      $set: changes,
      $inc: { revision: 1, ...(renewedAt && { attempt: 1 }) },
      $unset: renewedAt ? clearAttempt : clearLease,
      $currentDate: { updatedAt: true },
    },
    { session, returnDocument: "after" },
  );
  if (!updated) throw revisionConflict();
  if (renewedAt) await appendApproval(db, updated, renewedAt, session);
  await grants(db).deleteOne(
    { ownerId: row.ownerId, intentId: row._id, attempt: row.attempt },
    { session },
  );
  await projectPublishFlags(db, updated, session);
  return updated;
}

export function replaceIntent(
  db: Db,
  ownerId: string,
  id: string,
  key: string,
  input: ReplaceInput,
  config: PublishingRequestConfig | null,
) {
  return command(
    db,
    ownerId,
    key,
    ["replace", id, input],
    async (session) => {
      const row = await intents(db).findOne(
        { _id: id, ownerId, projectId: input.projectId },
        { session },
      );
      if (!row) throw missing();
      if (!canEdit(row.state))
        throw new HttpError(
          409,
          "INTENT_ALREADY_CLAIMED",
          "This publication is already being delivered or has been sent.",
        );
      if (row.revision !== input.expectedRevision) throw revisionConflict();
      if (!config) throw disabled();
      const { now, fields } = await approvedPublication(
        db,
        session,
        ownerId,
        input,
        config,
        id,
      );
      return saveChange(db, session, row, fields, now);
    },
  );
}

export function changeIntent(
  db: Db,
  ownerId: string,
  id: string,
  key: string,
  action: PublishAction,
  expectedRevision: number,
  config: PublishingRequestConfig | null,
) {
  return command(
    db,
    ownerId,
    key,
    [action, id, expectedRevision],
    async (session) => {
      const row = await intents(db).findOne(
        { _id: id, ownerId },
        { session },
      );
      if (!row) throw missing();
      await fenceMediaProject(db, row, session);
      if (row.revision !== expectedRevision) throw revisionConflict();
      if (action === "cancel") {
        if (!canCancel(row.state))
          throw new HttpError(
            409,
            "INTENT_ALREADY_CLAIMED",
            "This publication has already been sent to Instagram.",
          );
        return saveChange(db, session, row, { state: "cancelled" });
      }
      const now = new Date();
      if (!canRetry(row, now)) {
        if (
          canEdit(row.state) &&
          (row.errorCode === "DELIVERY_WINDOW_EXPIRED" ||
            row.deadlineAt <= now)
        )
          throw new HttpError(
            409,
            "RETRY_WINDOW_EXPIRED",
            "The delivery window expired. Review a new publish time.",
          );
        throw new HttpError(
          409,
          "INTENT_NOT_RETRYABLE",
          "This publication cannot be retried safely.",
        );
      }
      if (!config) throw disabled();
      if (instagramCredentialId(config.instagram) !== row.appId)
        throw reconnect();
      await verifyIntentVideo(db, session, row);
      const { row: current, username } = await activeDestination(
        db,
        session,
        ownerId,
        config.instagram,
        row,
        false,
      );
      const confirmedAt = new Date();
      if (row.deadlineAt <= confirmedAt)
        throw new HttpError(
          409,
          "RETRY_WINDOW_EXPIRED",
          "The delivery window expired. Review a new publish time.",
        );
      const nextRunAt = row.schedule?.utc ?? confirmedAt;
      return saveChange(
        db,
        session,
        row,
        {
          mode: row.mode ?? "now",
          schedule: row.schedule ?? null,
          state: nextRunAt > confirmedAt ? "scheduled" : "queued",
          nextRunAt,
          polls: 0,
          destinationEpoch: current.destinationEpoch,
          usernameAtApproval: username,
        },
        confirmedAt,
      );
    },
  );
}

export function readIntent(db: Db, ownerId: string, id: string) {
  return transaction(db, async (session) => {
    const row = await intents(db).findOne(
      { _id: id, ownerId },
      { session },
    );
    if (
      !row ||
      !(await db
        .collection<{ _id: string }>("projects")
        .findOne(liveProject(row), { session, projection: { _id: 1 } }))
    )
      throw missing();
    return intentView(row);
  });
}

export function listIntents(
  db: Db,
  ownerId: string,
  projectId: string,
  query: {
    limit: number;
    cursor?: string;
    videoId?: string;
    focus?: string;
  },
): Promise<PublishHistory> {
  return transaction(db, async (session) => {
    const scope = {
      ownerId,
      projectId,
      ...(query.videoId && { videoId: query.videoId }),
    };
    if (
      !(await db
        .collection<{ _id: string }>("projects")
        .findOne(liveProject(scope), { session, projection: { _id: 1 } }))
    )
      throw missing();
    const anchor = query.cursor
      ? await intents(db).findOne(
          { ...scope, _id: query.cursor },
          { session, projection: { createdAt: 1 } },
        )
      : null;
    if (query.cursor && !anchor)
      throw new HttpError(
        422,
        "INVALID_CURSOR",
        "Choose a publication cursor from this project.",
      );
    const rows = await intents(db)
      .find(
        {
          ...scope,
          ...(anchor && {
            $or: [
              { createdAt: { $lt: anchor.createdAt } },
              { createdAt: anchor.createdAt, _id: { $lt: anchor._id } },
            ],
          }),
        },
        {
          session,
          sort: { createdAt: -1, _id: -1 },
          limit: query.limit + 1,
        },
      )
      .toArray();
    const page = rows.slice(0, query.limit);
    const data = page.map(intentView);
    if (!query.cursor && query.focus) {
      const focused =
        page.find((row) => row._id === query.focus) ??
        (await intents(db).findOne(
          { ...scope, _id: query.focus },
          { session },
        ));
      if (focused)
        return {
          data: [
            intentView(focused),
            ...data.filter((item) => item.id !== focused._id),
          ],
          page: {
            nextCursor:
              rows.length > query.limit ? (page.at(-1)?._id ?? null) : null,
          },
        };
    }
    return {
      data,
      page: {
        nextCursor:
          rows.length > query.limit ? (page.at(-1)?._id ?? null) : null,
      },
    };
  });
}
