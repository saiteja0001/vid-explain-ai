import { randomUUID } from "node:crypto";
import type { Db } from "mongodb";
import { activeStates } from "./contracts.ts";
import {
  jobs,
  leaseMs,
  liveProject,
  outbox,
  settleGeneration,
  transaction,
  validSnapshot,
} from "./repository.ts";

export const generationEvent = "videxplain/generation.requested";
export type Dispatch = (event: {
  id: string;
  name: typeof generationEvent;
  data: { jobId: string };
}) => Promise<unknown>;

export async function runGeneration(db: Db, id: string) {
  const now = new Date();
  const claimed = await jobs(db).findOneAndUpdate(
    {
      _id: id,
      "inputSnapshot.renderConfig": { $exists: false },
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
    { returnDocument: "after" },
  );
  if (!claimed) return;
  const valid = validSnapshot(claimed);
  await transaction(db, async (session) => {
    const readAt = new Date();
    const row = await jobs(db).findOne(
      {
        _id: id,
        fence: claimed.fence,
        state: "running",
        leaseUntil: { $gt: readAt },
      },
      { session },
    );
    if (!row) return;
    if (row.deadlineAt <= readAt)
      return settleGeneration(db, row, session, "failed", "JOB_DEADLINE");
    const parent = await db
      .collection<{ _id: string; activeJobId?: string }>("projects")
      .findOne(
        {
          ...liveProject(row),
          activeJobId: row._id,
        },
        { session, projection: { _id: 1 } },
      );
    const access = await db.collection("internalAccess").findOne(
      {
        provisionedUserId: row.ownerId,
        provisioningState: "active",
        enabled: true,
      },
      { session, projection: { _id: 1 } },
    );
    if (!parent || !access)
      return settleGeneration(db, row, session, "failed", "ACCESS_REVOKED");
    return valid
      ? settleGeneration(
          db,
          row,
          session,
          "needs_input",
          "RENDERER_NOT_CONNECTED",
        )
      : settleGeneration(db, row, session, "failed", "INPUT_INVALID");
  });
}

export async function reconcileGeneration(db: Db) {
  const now = new Date();
  const due = await jobs(db)
    .find(
      {
        $or: [
          { state: { $in: ["queued", "running"] }, deadlineAt: { $lte: now } },
          {
            state: "cancel_requested",
            $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
          },
          {
            state: "running",
            leaseUntil: { $lte: now },
            "inputSnapshot.renderConfig": { $exists: false },
          },
        ],
      },
      { limit: 50, projection: { _id: 1 } },
    )
    .toArray();
  for (const { _id } of due) {
    const restart = await transaction(db, async (session) => {
      const row = await jobs(db).findOne(
        { _id, state: { $in: [...activeStates] } },
        { session },
      );
      if (!row) return false;
      if (row.state === "cancel_requested") {
        if (!row.leaseUntil || row.leaseUntil <= now)
          await settleGeneration(db, row, session, "cancelled", null);
        return false;
      }
      if (row.deadlineAt <= now) {
        await settleGeneration(
          db,
          row,
          session,
          "failed",
          row.state === "queued" ? "QUEUE_EXPIRED" : "JOB_DEADLINE",
        );
        return false;
      }
      return (
        row.state === "running" &&
        row.leaseUntil !== null &&
        row.leaseUntil <= now
      );
    });
    if (restart) await runGeneration(db, _id);
  }
  return due.length;
}

export async function dispatchGeneration(db: Db, send: Dispatch) {
  let processed = 0;
  for (; processed < 20; processed += 1) {
    const now = new Date();
    const leaseToken = randomUUID();
    const row = await outbox(db).findOneAndUpdate(
      {
        availableAt: { $lte: now },
        $or: [
          { state: "pending" },
          { state: "leased", leaseUntil: { $lte: now } },
        ],
      },
      {
        $set: {
          state: "leased",
          leaseToken,
          leaseUntil: new Date(now.getTime() + leaseMs),
        },
        $currentDate: { updatedAt: true },
      },
      { sort: { availableAt: 1 }, returnDocument: "after" },
    );
    if (!row) break;
    const fence = { _id: row._id, state: "leased" as const, leaseToken };
    const queued = await jobs(db).findOne(
      {
        _id: row.jobId,
        ownerId: row.ownerId,
        projectId: row.projectId,
        state: "queued",
        deadlineAt: { $gt: new Date() },
      },
      { projection: { _id: 1 } },
    );
    try {
      if (queued)
        await send({
          id: row._id,
          name: generationEvent,
          data: { jobId: row.jobId },
        });
    } catch {
      await outbox(db).updateOne(fence, {
        $set: {
          state: "pending",
          leaseToken: null,
          leaseUntil: null,
          availableAt: new Date(Date.now() + 60_000),
        },
        $currentDate: { updatedAt: true },
      });
      continue;
    }
    await outbox(db).updateOne(fence, {
      $set: { state: "sent", leaseToken: null, leaseUntil: null },
      $currentDate: { updatedAt: true },
    });
  }
  return processed;
}
