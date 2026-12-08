import { randomBytes } from "node:crypto";
import type { ClientSession, Db } from "mongodb";
import { HttpError } from "../http.ts";
import {
  decryptToken,
  encryptToken,
  instagramCredentialId,
} from "../instagram/config.ts";
import { transaction } from "../jobs/repository.ts";
import { fenceMediaProject } from "../media/repository.ts";
import { base, hash } from "../projects/repository.ts";
import type { PublishingConfig } from "./config.ts";
import type { PublishError, PublishState } from "./contracts.ts";
import {
  instagramPublisher,
  type PublishProvider,
  PublishProviderError,
} from "./provider.ts";
import {
  activeDestination,
  fenceAdmission,
  verifyIntentVideo,
} from "./repository.ts";
import {
  grants,
  type Intent,
  intents,
  projectPublishFlags,
  snapshot,
} from "./store.ts";

const pollDelay = 60_000;
const leaseMs = 60_000;
const grantLifetime = 60 * 60_000;
const processingPolls = 5;
const reconciliationPolls = 15;
const tickBatchLimit = 8;
// Leave time for the last operation's publish and permalink calls.
const tickClaimBudgetMs = 25_000;
type Work = { row: Intent; token: string } & (
  | { operation: "create"; url: string }
  | { operation: "process" | "submit" | "reconcile"; containerId: string }
);
type Changes = Partial<
  Pick<
    Intent,
    | "state"
    | "polls"
    | "nextRunAt"
    | "leaseUntil"
    | "containerId"
    | "containerReady"
    | "encryptedToken"
    | "errorCode"
    | "providerMediaId"
    | "permalink"
    | "publishedAt"
  >
>;

async function settle(
  db: Db,
  session: ClientSession,
  row: Intent,
  changes: Changes,
) {
  const terminal =
    changes.state &&
    ["published", "failed_safe", "paused_auth", "needs_attention"].includes(
      changes.state,
    );
  const result = await intents(db).updateOne(
    snapshot(row),
    {
      $set: changes,
      $inc: { revision: 1 },
      $currentDate: { updatedAt: true },
      $unset: {
        leaseUntil: "",
        ...(terminal && changes.state !== "needs_attention"
          ? { encryptedToken: "" }
          : {}),
        ...(!changes.errorCode ? { errorCode: "" } : {}),
      },
    },
    { session },
  );
  if (!result.matchedCount) return;
  if (terminal)
    await grants(db).deleteOne(
      { intentId: row._id, attempt: row.attempt },
      { session },
    );
  if (terminal || changes.state === "outcome_unknown")
    await projectPublishFlags(db, row, session);
}

const fail = (
  errorCode: PublishError,
  state: PublishState = "failed_safe",
) => ({ state, errorCode });
const nextPoll = (now: Date) => new Date(now.getTime() + pollDelay);
const unknown = (now: Date, polls = 0): Changes =>
  polls >= reconciliationPolls
    ? fail("PUBLISH_UNCONFIRMED", "needs_attention")
    : {
        state: "outcome_unknown",
        polls,
        nextRunAt: nextPoll(now),
        errorCode: "PUBLISH_UNCONFIRMED",
      };
const preSubmitFailure = (error: unknown, fallback: PublishError) =>
  error instanceof PublishProviderError && error.authorization
    ? fail("RECONNECT_REQUIRED", "paused_auth")
    : fail(fallback);

function lease(now: Date) {
  return new Date(now.getTime() + leaseMs);
}

async function claim(
  db: Db,
  config: PublishingConfig,
  clock: () => Date,
  intentId?: string,
): Promise<Work | "advanced" | null> {
  return transaction(db, async (session) => {
    const now = clock();
    const row = await intents(db).findOne(
      {
        ...(intentId && { _id: intentId }),
        $or: [
          {
            state: {
              $in: [
                "scheduled",
                "queued",
                "preparing",
                "processing",
                "submitting",
                "outcome_unknown",
              ],
            },
            nextRunAt: { $lte: now },
            $or: [
              { leaseUntil: { $exists: false } },
              { leaseUntil: { $lte: now } },
            ],
          },
          { state: "paused_auth", deadlineAt: { $lte: now } },
        ],
      },
      { session, sort: { nextRunAt: 1, _id: 1 } },
    );
    if (!row) return null;
    if (row.state === "paused_auth") {
      await settle(db, session, row, fail("DELIVERY_WINDOW_EXPIRED"));
      return "advanced";
    }
    if (row.state === "preparing") {
      await settle(
        db,
        session,
        row,
        fail(
          row.deadlineAt <= now
            ? "DELIVERY_WINDOW_EXPIRED"
            : "WORKER_INTERRUPTED",
        ),
      );
      return "advanced";
    }
    if (row.state === "submitting") {
      // The previous request might have reached Meta. Reconcile without a second POST.
      await settle(db, session, row, unknown(now));
      return "advanced";
    }

    const reconciliation = row.state === "outcome_unknown";
    if (
      reconciliation &&
      (row.polls >= reconciliationPolls || !row.containerId)
    ) {
      await settle(
        db,
        session,
        row,
        fail("PUBLISH_UNCONFIRMED", "needs_attention"),
      );
      return "advanced";
    }
    let token: string;
    if (reconciliation) {
      try {
        if (
          !row.encryptedToken ||
          row.appId !== instagramCredentialId(config.instagram)
        )
          throw new Error();
        token = decryptToken(
          config.instagram,
          row.ownerId,
          row._id,
          row.encryptedToken,
        );
      } catch {
        await settle(
          db,
          session,
          row,
          fail("PUBLISH_UNCONFIRMED", "needs_attention"),
        );
        return "advanced";
      }
    } else {
      if (row.deadlineAt <= now) {
        await settle(db, session, row, fail("DELIVERY_WINDOW_EXPIRED"));
        return "advanced";
      }
      if (!(await fenceAdmission(db, session, row.ownerId))) {
        await settle(db, session, row, fail("ACCESS_DISABLED"));
        return "advanced";
      }
      try {
        if (row.appId !== instagramCredentialId(config.instagram))
          throw new HttpError(
            409,
            "RECONNECT_REQUIRED",
            "Instagram connection changed.",
          );
        ({ token } = await activeDestination(
          db,
          session,
          row.ownerId,
          config.instagram,
          row,
          true,
        ));
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        await settle(
          db,
          session,
          row,
          fail("RECONNECT_REQUIRED", "paused_auth"),
        );
        return "advanced";
      }
      try {
        await verifyIntentVideo(db, session, row);
        await fenceMediaProject(db, row, session);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        await settle(db, session, row, fail("VIDEO_UNAVAILABLE"));
        return "advanced";
      }
    }

    if (row.state === "scheduled" || row.state === "queued") {
      const grant = randomBytes(32).toString("base64url");
      await grants(db).insertOne(
        {
          ...base("pubgrant", row.ownerId, now),
          projectId: row.projectId,
          intentId: row._id,
          assetId: row.assetId,
          assetHash: row.assetHash,
          attempt: row.attempt,
          tokenHash: hash(grant),
          expiresAt: new Date(now.getTime() + grantLifetime),
        },
        { session },
      );
      const claimed = await takeLease(db, session, row, {
        leaseUntil: lease(now),
        state: "preparing",
      });
      if (row.state === "scheduled")
        await projectPublishFlags(db, row, session);
      return {
        row: claimed,
        token,
        operation: "create",
        url: `${config.gateway}/media/${grant}`,
      };
    }

    if (!row.containerId) {
      await settle(db, session, row, fail("CONTAINER_FAILED"));
      return "advanced";
    }
    if (!reconciliation && row.containerReady) {
      if (row.deadlineAt <= clock()) {
        await settle(db, session, row, fail("DELIVERY_WINDOW_EXPIRED"));
        return "advanced";
      }
      const claimed = await takeLease(db, session, row, {
        leaseUntil: lease(now),
        state: "submitting",
        polls: 0,
        encryptedToken: encryptToken(
          config.instagram,
          row.ownerId,
          row._id,
          token,
        ),
      });
      return {
        row: claimed,
        token,
        operation: "submit",
        containerId: row.containerId,
      };
    }
    // Count status calls when acquiring the lease so repeated worker deaths stay bounded.
    if (!reconciliation && row.polls >= processingPolls) {
      await settle(db, session, row, fail("PROCESSING_TIMEOUT"));
      return "advanced";
    }
    const claimed = await takeLease(db, session, row, {
      leaseUntil: lease(now),
      polls: row.polls + 1,
    });
    return {
      row: claimed,
      token,
      operation: reconciliation ? "reconcile" : "process",
      containerId: row.containerId,
    };
  });
}

async function takeLease(
  db: Db,
  session: ClientSession,
  row: Intent,
  changes: Changes,
) {
  const claimed = await intents(db).findOneAndUpdate(
    snapshot(row),
    {
      $set: changes,
      $inc: { revision: 1 },
      $currentDate: { updatedAt: true },
    },
    { session, returnDocument: "after" },
  );
  if (!claimed) throw new Error("Publication claim changed.");
  return claimed;
}

async function deliver(
  work: Work,
  provider: PublishProvider,
  now: () => Date,
): Promise<Changes> {
  if (work.operation === "create") {
    try {
      const containerId = await provider.create(
        work.row.instagramUserId,
        work.token,
        work.url,
        work.row.caption,
      );
      return {
        state: "processing",
        containerId,
        nextRunAt: nextPoll(now()),
      };
    } catch (error) {
      return preSubmitFailure(error, "CONTAINER_FAILED");
    }
  }
  if (work.operation === "submit") {
    let mediaId: string;
    try {
      mediaId = await provider.publish(
        work.row.instagramUserId,
        work.token,
        work.containerId,
      );
    } catch {
      return unknown(now());
    }
    return {
      state: "published",
      providerMediaId: mediaId,
      publishedAt: now(),
    };
  }
  const status = await provider
    .status(work.containerId, work.token)
    .catch((error: unknown) => error);
  if (status === "PUBLISHED")
    return { state: "published", publishedAt: now() };
  if (work.operation === "reconcile") {
    if (
      status === "ERROR" ||
      status === "EXPIRED" ||
      (status instanceof PublishProviderError && status.authorization)
    )
      return fail("PUBLISH_UNCONFIRMED", "needs_attention");
    return unknown(now(), work.row.polls);
  }
  if (status === "FINISHED")
    return { containerReady: true, nextRunAt: now() };
  if (status === "ERROR" || status === "EXPIRED")
    return fail("CONTAINER_FAILED");
  if (status instanceof PublishProviderError && status.authorization)
    return fail("RECONNECT_REQUIRED", "paused_auth");
  return work.row.polls >= processingPolls
    ? fail("PROCESSING_TIMEOUT")
    : { nextRunAt: nextPoll(now()) };
}

export async function runPublishTick(
  db: Db,
  config: PublishingConfig,
  provider = instagramPublisher(config.instagram),
  now = () => new Date(),
  intentId?: string,
) {
  const work = await claim(db, config, now, intentId);
  if (!work || work === "advanced") return work !== null;
  const result = await deliver(work, provider, now);
  await transaction(db, (session) => settle(db, session, work.row, result));
  if (result.providerMediaId) {
    const permalink = await provider
      .permalink(result.providerMediaId, work.token)
      .catch(() => null);
    if (permalink)
      await intents(db).updateOne(
        {
          _id: work.row._id,
          ownerId: work.row.ownerId,
          state: "published",
          providerMediaId: result.providerMediaId,
        },
        {
          $set: { permalink },
          $inc: { revision: 1 },
          $currentDate: { updatedAt: true },
        },
      );
  }
  return true;
}

export async function runPublishBatch(
  db: Db,
  config: PublishingConfig,
  provider = instagramPublisher(config.instagram),
  now = () => new Date(),
) {
  const stopClaimingAt = performance.now() + tickClaimBudgetMs;
  let advanced = false;
  for (let count = 0; count < tickBatchLimit; count += 1) {
    if (performance.now() >= stopClaimingAt) break;
    if (!(await runPublishTick(db, config, provider, now))) break;
    advanced = true;
  }
  return advanced;
}
