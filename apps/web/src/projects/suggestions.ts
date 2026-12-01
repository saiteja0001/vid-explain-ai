import { type ClientSession, type Db, Long } from "mongodb";
import { HttpError } from "../http.ts";
import { expireStoryboards } from "../storyboards/receipts.ts";
import { reservePlanningAttempt, withPlanningRetry } from "./planning-limit.ts";
import { base, hash, loadDraft } from "./repository.ts";

export type IdeaSuggestion = { topic: string; angle: string };
type Outcome = {
  state: "completed" | "unknown" | "failed";
  suggestions: IdeaSuggestion[];
  errorCode: string | null;
};
type Receipt = Omit<Outcome, "state"> & {
  _id: string;
  schemaVersion: 1;
  ownerId: string;
  projectId: string;
  sequence: Long;
  keyHash: string;
  requestHash: string;
  sourceDraftRevision: number;
  model: string;
  state: Outcome["state"] | "running";
  deadline: Date;
  createdAt: Date;
  updatedAt: Date;
};
const receipts = (db: Db) => db.collection<Receipt>("ideaSuggestions");
const unknown: Outcome = {
  state: "unknown",
  suggestions: [],
  errorCode: "PROVIDER_OUTCOME_UNKNOWN",
};

export function suggestionView(receipt: Receipt) {
  return {
    id: receipt._id,
    state: receipt.state,
    sourceDraftRevision: receipt.sourceDraftRevision,
    model: receipt.model,
    suggestions: receipt.suggestions,
    errorCode: receipt.errorCode,
    createdAt: receipt.createdAt.toISOString(),
  };
}

async function expire(
  db: Db,
  receipt: Receipt,
  now: Date,
  session?: ClientSession,
) {
  if (receipt.state !== "running" || receipt.deadline > now) return receipt;
  return (
    (await receipts(db).findOneAndUpdate(
      { _id: receipt._id, state: "running", deadline: { $lte: now } },
      { $set: { ...unknown, updatedAt: now } },
      { session, returnDocument: "after" },
    )) ??
    (await receipts(db).findOne({ _id: receipt._id }, { session })) ??
    receipt
  );
}

export function latestIdeaSuggestions(db: Db, owner: string, id: string) {
  return db.client.withSession((session) =>
    session.withTransaction(async () => {
      const { project } = await loadDraft(db, owner, id, session);
      if (project.activeJobId)
        await expireStoryboards(
          db,
          { ownerId: owner, projectId: id },
          project.activeJobId,
          session,
        );
      const receipt = await receipts(db).findOne(
        { ownerId: owner, projectId: id },
        { sort: { sequence: -1 }, session },
      );
      return receipt ? expire(db, receipt, new Date(), session) : null;
    }),
  );
}

export function acceptIdeaSuggestions(
  db: Db,
  owner: string,
  id: string,
  key: string,
  input: { expectedDraftRevision: number; prompt: string },
  model: string,
  configured: boolean,
) {
  const accept = () =>
    db.client.withSession((session) =>
      session.withTransaction(async () => {
        const {
          draft,
          project,
          scope: liveProject,
        } = await loadDraft(db, owner, id, session);
        const scope = { ownerId: owner, projectId: id };
        const keyHash = hash(key);
        const requestHash = hash(
          JSON.stringify([input.expectedDraftRevision, input.prompt]),
        );
        const now = new Date();
        const existing = await receipts(db).findOne(
          { ...scope, keyHash },
          { session },
        );
        if (existing) {
          if (existing.requestHash !== requestHash)
            throw new HttpError(
              409,
              "IDEMPOTENCY_KEY_REUSED",
              "Use the original request with this command key.",
            );
          return { receipt: await expire(db, existing, now, session) };
        }
        if (draft.revision !== input.expectedDraftRevision)
          throw new HttpError(
            409,
            "REVISION_CONFLICT",
            "The saved idea changed. Review the latest version first.",
            {
              currentRevision: draft.revision,
            },
          );
        const latest = await receipts(db).findOne(scope, {
          sort: { sequence: -1 },
          session,
        });
        if (
          latest &&
          (await expire(db, latest, now, session)).state === "running"
        )
          throw new HttpError(
            409,
            "PROJECT_BUSY",
            "An idea request is already running.",
          );
        const expired =
          project.activeJobId &&
          (await expireStoryboards(db, scope, project.activeJobId, session));
        if (project.activeJobId && !expired)
          throw new HttpError(
            409,
            "PROJECT_BUSY",
            "Another project operation is already running.",
          );
        if (!configured)
          throw new HttpError(
            503,
            "PROVIDER_CONFIGURATION",
            "Idea suggestions are unavailable until Gemini is configured.",
          );

        await reservePlanningAttempt(db, owner, session);
        const contentRevision = expired
          ? project.contentRevision.add(Long.ONE)
          : project.contentRevision;
        // Serialize admission with edits, deletion, and concurrent provider requests.
        const updated = await db
          .collection<typeof project>("projects")
          .updateOne(
            {
              ...liveProject,
              contentRevision,
            },
            { $inc: { contentRevision: Long.ONE } },
            { session },
          );
        if (updated.matchedCount !== 1)
          throw new HttpError(
            409,
            "REVISION_CONFLICT",
            "The project changed. Try again.",
          );
        const receipt: Receipt = {
          ...base("igs", owner, now),
          ...scope,
          sequence: contentRevision.add(Long.ONE),
          keyHash,
          requestHash,
          sourceDraftRevision: draft.revision,
          model,
          state: "running",
          deadline: new Date(now.getTime() + 75_000),
          errorCode: null,
          suggestions: [],
        };
        await receipts(db).insertOne(receipt, { session });
        return {
          receipt,
          context: {
            topic: draft.topic,
            audience: draft.audience,
            notes: draft.notes,
          },
        };
      }),
    );
  return withPlanningRetry(accept);
}

export async function finishIdeaSuggestions(
  db: Db,
  receipt: Receipt,
  outcome: Outcome,
) {
  const now = new Date();
  if (receipt.deadline <= now) return expire(db, receipt, now);
  return (
    (await receipts(db).findOneAndUpdate(
      { _id: receipt._id, state: "running", deadline: { $gt: now } },
      { $set: { ...outcome, updatedAt: now } },
      { returnDocument: "after" },
    )) ??
    (await receipts(db).findOne({ _id: receipt._id })) ??
    receipt
  );
}
