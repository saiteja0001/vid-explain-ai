import { createHmac, timingSafeEqual } from "node:crypto";
import { type ClientSession, type Db, Long } from "mongodb";
import { z } from "zod";
import { HttpError } from "../http.ts";
import {
  reservePlanningAttempt,
  withPlanningRetry,
} from "../projects/planning-limit.ts";
import { base, getProject, hash, loadDraft } from "../projects/repository.ts";
import { type Idea, type Plan, validatePlan } from "./contracts.ts";
import type { generateStoryboard } from "./planner";
import {
  versionViews,
  type VersionDetails,
  writeVersionDetails,
} from "./version-views.ts";
import {
  expireStoryboards,
  newestFirst,
  receipts,
  releaseSlot,
  type StoryboardReceipt,
} from "./receipts.ts";

export type Candidate = {
  _id: string;
  schemaVersion: 1;
  ownerId: string;
  projectId: string;
  sourceDraftRevision: number;
  content: Plan;
  contentHash: string;
  storyHash: string;
  canonicalizationVersion: 1;
  state: "review_ready";
  estimatedDurationSeconds: number;
  wordCount: number;
  plannerConfig: {
    provider: "gemini" | "manual" | "openai";
    model: string;
    promptVersion: string;
  };
  createdByJobId: string;
  createdAt: Date;
  updatedAt: Date;
};
export const candidates = (db: Db) => db.collection<Candidate>("storyboards");

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}

export function storyboardHashes(plan: Plan) {
  const story = {
    ...plan,
    scenes: plan.scenes.map(({ events, ...scene }) => {
      void events;
      return scene;
    }),
  };
  return {
    contentHash: hash(JSON.stringify(canonical(plan))),
    storyHash: hash(JSON.stringify(canonical(story))),
  };
}

export async function insertStoryboard(
  db: Db,
  session: ClientSession,
  input: {
    ownerId: string;
    projectId: string;
    sourceDraftRevision: number;
    content: Plan;
    wordCount: number;
    plannerConfig: Candidate["plannerConfig"];
    createdByJobId: string;
  },
  details?: Pick<
    VersionDetails,
    "origin" | "parentId" | "changedSceneIds" | "changeSummary"
  >,
) {
  const row: Candidate = {
    ...base("stb", input.ownerId, new Date()),
    ...input,
    ...storyboardHashes(input.content),
    canonicalizationVersion: 1,
    state: "review_ready",
    estimatedDurationSeconds: (input.wordCount * 60) / 150,
  };
  await candidates(db).insertOne(row, { session });
  if (details) await writeVersionDetails(db, session, row, details);
  return row;
}

type RevisionFingerprint = [
  sourceId: string,
  sourceHash: string,
  instruction: string,
  sceneId: string | null,
];

export function storyboardRequestHash(
  projectId: string,
  revision: number,
  fingerprint?: RevisionFingerprint,
) {
  return hash(
    JSON.stringify([
      "POST",
      `/api/projects/${projectId}/${fingerprint ? "revisions" : "storyboards"}`,
      revision,
      ...(fingerprint ? [fingerprint] : []),
    ]),
  );
}

export async function findStoryboardForRevision(
  db: Db,
  ownerId: string,
  projectId: string,
  revision: number,
  {
    contentHash,
    session,
  }: { contentHash?: string; session?: ClientSession } = {},
) {
  const row = await candidates(db).findOne(
    {
      ownerId,
      projectId,
      sourceDraftRevision: revision,
      ...(contentHash && { contentHash }),
    },
    { session, sort: newestFirst, projection: { _id: 1 } },
  );
  return row?._id ?? null;
}

export function acceptStoryboard(
  db: Db,
  ownerId: string,
  projectId: string,
  key: string,
  revision: number,
  model: string,
  configured: boolean,
  revisionCommand?: {
    fingerprint: RevisionFingerprint;
    prepare: (
      db: Db,
      session: ClientSession,
      current: Awaited<ReturnType<typeof loadDraft>>,
      receipt: StoryboardReceipt,
      idea: Idea,
    ) => Promise<void>;
  },
) {
  const scope = { ownerId, projectId };
  const keyHash = hash(key);
  const requestHash = storyboardRequestHash(
    projectId,
    revision,
    revisionCommand?.fingerprint,
  );
  return withPlanningRetry(() =>
    db.client.withSession((session) =>
      session.withTransaction(
        async () => {
          const loaded = await loadDraft(db, ownerId, projectId, session);
          const { project, draft, scope: liveProject } = loaded;
          const expired =
            project.activeJobId &&
            (await expireStoryboards(db, scope, project.activeJobId, session));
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
            return { receipt: existing };
          }
          if (draft.revision !== revision)
            throw new HttpError(
              409,
              "REVISION_CONFLICT",
              "The saved idea changed. Review the latest version first.",
              {
                currentRevision: draft.revision,
              },
            );
          if (
            !revisionCommand &&
            ((draft.editablePlan && !draft.planStale) ||
              (await findStoryboardForRevision(
                db,
                ownerId,
                projectId,
                revision,
                { session },
              )))
          )
            throw new HttpError(
              409,
              "STORYBOARD_ALREADY_EXISTS",
              "A storyboard is ready for this idea. Open the saved storyboard to continue.",
            );
          if (!draft.topic.trim())
            throw new HttpError(
              422,
              "INVALID_DRAFT",
              "Save a topic before generating a storyboard.",
            );
          if (draft.voicePreset !== "daniel-test")
            throw new HttpError(
              422,
              "VOICE_UNAVAILABLE",
              "Select the Daniel test voice first.",
            );
          const runningIdeas = await db
            .collection("ideaSuggestions")
            .findOne(
              { ...scope, state: "running", deadline: { $gt: new Date() } },
              { session, projection: { _id: 1 } },
            );
          if ((project.activeJobId && !expired) || runningIdeas)
            throw new HttpError(
              409,
              "PROJECT_BUSY",
              "Another project operation is already running.",
            );
          if (!configured)
            throw new HttpError(
              503,
              "PROVIDER_CONFIGURATION",
              "Storyboard generation is unavailable until Gemini is configured.",
            );

          await reservePlanningAttempt(db, ownerId, session);
          const now = new Date();
          const receipt: StoryboardReceipt = {
            ...base("job", ownerId, now),
            ...scope,
            keyHash,
            requestHash,
            sourceDraftRevision: revision,
            model,
            state: "running",
            storyboardId: null,
            errorCode: null,
            issueCodes: [],
            deadline: new Date(
              now.getTime() + (revisionCommand ? 180_000 : 75_000),
            ),
          };
          const claimed = await db
            .collection<typeof project>("projects")
            .updateOne(
              {
                ...liveProject,
                activeJobId: { $exists: false },
                contentRevision: expired
                  ? project.contentRevision.add(Long.ONE)
                  : project.contentRevision,
              },
              {
                $set: { activeJobId: receipt._id },
                $inc: { contentRevision: Long.ONE },
              },
              { session },
            );
          if (!claimed.matchedCount)
            throw new HttpError(
              409,
              "PROJECT_BUSY",
              "Another project operation is already running.",
            );
          await receipts(db).insertOne(receipt, { session });
          const idea = {
            topic: draft.topic,
            audience: draft.audience,
            notes: draft.notes,
            voicePreset: draft.voicePreset,
          };
          if (revisionCommand)
            await revisionCommand.prepare(db, session, loaded, receipt, idea);
          return { receipt, idea };
        },
        { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
      ),
    ),
  );
}

export function latestStoryboardRequest(
  db: Db,
  ownerId: string,
  projectId: string,
) {
  return db.client.withSession((session) =>
    session.withTransaction(async () => {
      const { project } = await loadDraft(db, ownerId, projectId, session);
      const scope = { ownerId, projectId };
      if (project.activeJobId)
        await expireStoryboards(db, scope, project.activeJobId, session);
      return receipts(db).findOne(scope, { sort: newestFirst, session });
    }),
  );
}

class StoryboardDeadlineElapsed extends Error {}

export function finishStoryboard(
  db: Db,
  receipt: StoryboardReceipt,
  idea: Idea,
  outcome: Awaited<ReturnType<typeof generateStoryboard>>,
  promptVersion: string,
  details?: Pick<
    VersionDetails,
    "origin" | "parentId" | "changedSceneIds" | "changeSummary"
  >,
) {
  const { ownerId, projectId } = receipt;
  const scope = { ownerId, projectId };
  const checked =
    outcome.state === "completed"
      ? validatePlan(outcome.plan, idea)
      : undefined;
  return db.client
    .withSession((session) =>
      session.withTransaction(
        async () => {
          const { project } = await loadDraft(db, ownerId, projectId, session);
          if (
            details &&
            !(await db.collection("internalAccess").findOne(
              {
                provisionedUserId: ownerId,
                enabled: true,
                provisioningState: "active",
              },
              { session, projection: { _id: 1 } },
            ))
          )
            throw new Error("Storyboard owner access changed.");
          const now = new Date();
          const current = await receipts(db).findOne(
            { ...scope, _id: receipt._id },
            { session },
          );
          if (!current) throw new Error("Storyboard receipt is missing.");
          if (current.state !== "running") return current;
          if (project.activeJobId !== receipt._id)
            throw new Error("Storyboard lost its active slot.");
          let state: StoryboardReceipt["state"] = "failed";
          let storyboardId: string | null = null;
          let errorCode: string | null = "STORYBOARD_INVALID";
          let issueCodes = checked?.issues.map(({ code }) => code) ?? [];
          if (outcome.state !== "completed") {
            state = outcome.state;
            errorCode = outcome.errorCode;
            issueCodes = outcome.issues?.map(({ code }) => code) ?? [];
          } else if (checked?.plan && checked.wordCount) {
            const { plan, wordCount } = checked;
            const row = await insertStoryboard(
              db,
              session,
              {
                ...scope,
                sourceDraftRevision: receipt.sourceDraftRevision,
                content: plan,
                wordCount,
                plannerConfig: {
                  provider: outcome.provider,
                  model: outcome.model,
                  promptVersion,
                },
                createdByJobId: receipt._id,
              },
              details,
            );
            state = "completed";
            storyboardId = row._id;
            errorCode = null;
          }
          const changes = {
            state,
            storyboardId,
            errorCode,
            issueCodes: [...new Set(issueCodes)],
            updatedAt: now,
          };
          const committed = await receipts(db).updateOne(
            {
              ...scope,
              _id: receipt._id,
              state: "running",
              $expr: { $gt: ["$deadline", "$$NOW"] },
            },
            { $set: changes },
            { session },
          );
          if (!committed.matchedCount) throw new StoryboardDeadlineElapsed();
          if (!(await releaseSlot(db, scope, receipt._id, session)))
            throw new Error("Storyboard could not commit its receipt.");
          return { ...current, ...changes };
        },
        { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
      ),
    )
    .catch((error: unknown) => {
      if (!(error instanceof StoryboardDeadlineElapsed)) throw error;
      // The failed deadline guard rolled back the candidate insert.
      return db.client.withSession((session) =>
        session.withTransaction(async () => {
          await expireStoryboards(db, scope, receipt._id, session);
          const current = await receipts(db).findOne(
            { ...scope, _id: receipt._id },
            { session },
          );
          if (!current || current.state === "running")
            throw new Error("Storyboard expiry could not be recorded.");
          return current;
        }),
      );
    });
}

function summary(row: Candidate, currentRevision: number) {
  return {
    id: row._id,
    projectId: row.projectId,
    parentId: null,
    approvalId: null,
    changeSummary: null,
    changedSceneIds: [],
    warnings: [],
    title: row.content.title,
    state: row.state,
    sourceDraftRevision: row.sourceDraftRevision,
    stale: row.sourceDraftRevision !== currentRevision,
    contentHash: row.contentHash,
    storyHash: row.storyHash,
    estimatedDurationSeconds: row.estimatedDurationSeconds,
    wordCount: row.wordCount,
    createdAt: row.createdAt.toISOString(),
  };
}
export async function getStoryboard(db: Db, ownerId: string, id: string) {
  const row = await candidates(db).findOne({ _id: id, ownerId });
  if (!row) throw new HttpError(404, "NOT_FOUND", "Storyboard not found.");
  const project = await getProject(db, ownerId, row.projectId);
  const views = await versionViews(db, ownerId, row.projectId, [row]);
  return {
    ...summary(row, project.draftRevision),
    ...views.get(row._id),
    content: row.content,
  };
}

export const storyboardId = z.string().regex(/^stb_[0-9a-f]{32}$/);
const cursorPosition = z.tuple([z.iso.datetime(), storyboardId, z.int()]);
const pageOrder = (date: Date, id: string) => ({
  $or: [{ createdAt: { $lt: date } }, { createdAt: date, _id: { $lt: id } }],
});
export async function listStoryboards(
  db: Db,
  ownerId: string,
  projectId: string,
  secret: string,
  limit: number,
  cursor?: string,
) {
  const project = await getProject(db, ownerId, projectId);
  const sign = (payload: string) =>
    createHmac("sha256", secret)
      .update(
        JSON.stringify(["storyboard-history-v1", ownerId, projectId, payload]),
      )
      .digest();
  let after: ReturnType<typeof pageOrder> | undefined;
  if (cursor !== undefined) {
    const parts =
      cursor.length <= 2_048 &&
      cursor.match(/^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/);
    if (parts) {
      const [, payload, signature] = parts;
      const bytes = Buffer.from(signature, "base64url");
      if (
        bytes.toString("base64url") === signature &&
        timingSafeEqual(bytes, sign(payload))
      ) {
        const [date, id, expiry] = cursorPosition.parse(
          JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
        );
        if (expiry > Date.now()) after = pageOrder(new Date(date), id);
      }
    }
    if (!after)
      throw new HttpError(
        400,
        "INVALID_CURSOR",
        "Start a new storyboard history list.",
      );
  }
  const rows = await candidates(db)
    .find(
      { ownerId, projectId, ...after },
      { sort: newestFirst, limit: limit + 1 },
    )
    .toArray();
  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  let nextCursor: string | null = null;
  const last = rows.at(-1);
  if (hasMore && last) {
    const payload = Buffer.from(
      JSON.stringify([
        last.createdAt.toISOString(),
        last._id,
        Date.now() + 86_400_000,
      ]),
    ).toString("base64url");
    nextCursor = `${payload}.${sign(payload).toString("base64url")}`;
  }
  const views = await versionViews(db, ownerId, projectId, rows);
  return {
    data: rows.map((row) => ({
      ...summary(row, project.draftRevision),
      ...views.get(row._id),
    })),
    page: { hasMore, nextCursor },
  };
}
