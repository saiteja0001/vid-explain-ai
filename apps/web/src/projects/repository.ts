import { createHash, randomBytes } from "node:crypto";
import {
  type ClientSession,
  type Db,
  type Filter,
  Long,
  MongoServerError,
} from "mongodb";
import { HttpError } from "../http.ts";
import {
  decodeCursor,
  encodeCursor,
  flags,
  type ProjectFilter,
} from "./contracts.ts";

type RecordBase = {
  _id: string;
  schemaVersion: 1;
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
};
type Flags = Record<(typeof flags)[keyof typeof flags], boolean>;
type Project = RecordBase & {
  title: string;
  revision: number;
  draftRevision: number;
  contentRevision: Long;
  conversationId: string;
  deletedAt: Date | null;
  flags: Flags;
  currentStoryboardId?: string;
  latestReadyVideoId?: string;
  selectedVideoId?: string;
  activeJobId?: string;
};
type Draft = RecordBase & {
  projectId: string;
  revision: number;
  topic: string;
  audience: string;
  notes: string;
  voicePreset: string;
  editablePlan: null;
  planStale: boolean;
  canonicalizationVersion: 1;
  contentHash: string;
  validationIssues: unknown[];
};
type Conversation = RecordBase & {
  projectId: string;
  kind: "project";
  nextSequence: Long;
};
type Command = RecordBase &
  CommandScope & {
    projectId: string;
    requestHash: string;
    acceptedStatus: 201 | 204;
    snapshot?: Project;
  };
type CommandScope = {
  ownerId: string;
  method: "POST" | "DELETE";
  path: string;
  keyHash: string;
};
type CommandResult =
  | { status: 201; project: Project; replayed: boolean }
  | { status: 204; replayed: boolean };

export const hash = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const snapshotOptions = { promoteLongs: false };
const draftFlags = {
  drafts: true,
  ready: false,
  scheduled: false,
  published: false,
  needsAttention: false,
};
const deletedFlags = { ...draftFlags, drafts: false };
const notFound = () => new HttpError(404, "NOT_FOUND", "Project not found.");
const deletionUnavailable = () =>
  new HttpError(
    409,
    "PROJECT_DELETE_UNAVAILABLE",
    "Only empty projects can be deleted at this stage.",
  );
export const base = (
  prefix: string,
  ownerId: string,
  now: Date,
): RecordBase => ({
  _id: `${prefix}_${randomBytes(16).toString("hex")}`,
  schemaVersion: 1,
  ownerId,
  createdAt: now,
  updatedAt: now,
});
const activeProject = (ownerId: string, _id: string) => ({
  ownerId,
  _id,
  deletedAt: null,
});

export function projectView(project: Project) {
  return {
    id: project._id,
    title: project.title,
    revision: project.revision,
    draftRevision: project.draftRevision,
    conversationId: project.conversationId,
    currentStoryboardId: project.currentStoryboardId ?? null,
    latestReadyVideoId: project.latestReadyVideoId ?? null,
    selectedVideoId: project.selectedVideoId ?? null,
    activeJobId: project.activeJobId ?? null,
    flags: project.flags,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

export async function getProject(db: Db, owner: string, id: string) {
  const result = await db
    .collection<Project>("projects")
    .findOne(activeProject(owner, id), snapshotOptions);
  if (!result) throw notFound();
  return result;
}

type DraftChanges = Partial<
  Pick<Draft, "topic" | "audience" | "notes" | "voicePreset">
>;

export async function loadDraft(
  db: Db,
  owner: string,
  id: string,
  session: ClientSession,
) {
  const options = { ...snapshotOptions, session };
  const scope = activeProject(owner, id);
  const project = await db
    .collection<Project>("projects")
    .findOne(scope, options);
  if (!project) throw notFound();
  const draft = await db
    .collection<Draft>("drafts")
    .findOne({ ownerId: owner, projectId: id }, options);
  if (!draft || draft.revision !== project.draftRevision)
    throw new Error("Project draft is inconsistent.");
  return { project, draft, scope };
}

function draftView(draft: Draft, conversationId: string) {
  const {
    projectId,
    revision,
    topic,
    audience,
    notes,
    voicePreset,
    contentHash,
    updatedAt,
  } = draft;
  return {
    projectId,
    conversationId,
    revision,
    topic,
    audience,
    notes,
    voicePreset,
    contentHash,
    editablePlan: null,
    sourceStoryboardId: null,
    planStale: false,
    validation: {
      valid: false,
      issues: [
        {
          path: "editablePlan",
          code: "STORYBOARD_REQUIRED",
          message: "A storyboard is required.",
        },
      ],
    },
    updatedAt: updatedAt.toISOString(),
  };
}

export function getIdeaDraft(db: Db, owner: string, id: string) {
  return db.client.withSession((session) =>
    session.withTransaction(
      async () => {
        const { draft, project } = await loadDraft(db, owner, id, session);
        return draftView(draft, project.conversationId);
      },
      { readConcern: { level: "snapshot" } },
    ),
  );
}

export function saveIdeaDraft(
  db: Db,
  owner: string,
  id: string,
  expected: number,
  changes: DraftChanges,
) {
  return db.client.withSession((session) =>
    session.withTransaction(
      async () => {
        const { draft, project, scope } = await loadDraft(
          db,
          owner,
          id,
          session,
        );
        if (draft.revision !== expected || expected === 2_147_483_647) {
          throw new HttpError(
            409,
            "REVISION_CONFLICT",
            "The idea changed in another tab. Review the latest version.",
            {
              currentRevision: draft.revision,
              reloadUrl: `/api/projects/${id}/draft`,
            },
          );
        }
        const voicePreset = changes.voicePreset ?? draft.voicePreset;
        if (
          voicePreset !== draft.voicePreset &&
          voicePreset !== "daniel-test"
        ) {
          throw new HttpError(
            422,
            "VOICE_UNAVAILABLE",
            "That voice is unavailable.",
          );
        }
        const content = {
          audience: changes.audience ?? draft.audience,
          editablePlan: null,
          notes: changes.notes ?? draft.notes,
          topic: changes.topic ?? draft.topic,
          voicePreset,
        };
        const revision = expected + 1;
        const update = {
          ...content,
          revision,
          updatedAt: new Date(),
          contentHash: hash(JSON.stringify(content)),
        };
        const parent = await db.collection<Project>("projects").updateOne(
          {
            ...scope,
            draftRevision: expected,
            contentRevision: project.contentRevision,
          },
          {
            $set: { draftRevision: revision, updatedAt: update.updatedAt },
            $inc: { contentRevision: Long.ONE },
          },
          { session },
        );
        const child = await db.collection<Draft>("drafts").updateOne(
          {
            _id: draft._id,
            ownerId: owner,
            projectId: id,
            revision: expected,
          },
          { $set: update },
          { session },
        );
        if (parent.matchedCount !== 1 || child.matchedCount !== 1)
          throw new Error("Draft save lost its revision guard.");
        return draftView({ ...draft, ...update }, project.conversationId);
      },
      { readConcern: { level: "snapshot" } },
    ),
  );
}

export async function listProjects(
  db: Db,
  owner: string,
  secret: string,
  input: { limit: number; filter: ProjectFilter; cursor?: string },
) {
  const { filter, limit, cursor } = input;
  const query: Filter<Project> = { ownerId: owner, deletedAt: null };
  if (filter !== "all") query[`flags.${flags[filter]}`] = true;
  if (cursor !== undefined) {
    const { updatedAt, _id } = decodeCursor(cursor, owner, filter, secret);
    query.$or = [
      { updatedAt: { $lt: updatedAt } },
      { updatedAt, _id: { $lt: _id } },
    ];
  }
  const rows = await db
    .collection<Project>("projects")
    .find(query, snapshotOptions)
    .sort({ updatedAt: -1, _id: -1 })
    .limit(limit + 1)
    .toArray();
  const items = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  const last = items.at(-1);
  return {
    data: items.map(projectView),
    page: {
      hasMore,
      nextCursor:
        hasMore && last ? encodeCursor(last, owner, filter, secret) : null,
    },
  };
}

function conflict(project: Project) {
  return new HttpError(
    409,
    "REVISION_CONFLICT",
    "The project changed. Reload it before trying again.",
    {
      currentRevision: project.revision,
      reloadUrl: `/api/projects/${project._id}`,
    },
  );
}

export async function renameProject(
  db: Db,
  owner: string,
  id: string,
  title: string,
  expectedRevision: number,
) {
  const projects = db.collection<Project>("projects");
  const scope = activeProject(owner, id);
  const result =
    expectedRevision < 2_147_483_647 &&
    (await projects.findOneAndUpdate(
      { ...scope, revision: expectedRevision },
      {
        $set: { title, updatedAt: new Date() },
        $inc: { revision: 1, contentRevision: Long.ONE },
      },
      { ...snapshotOptions, returnDocument: "after" },
    ));
  if (!result) throw conflict(await getProject(db, owner, id));
  return result;
}

async function runCommand(
  db: Db,
  scope: CommandScope,
  body: unknown,
  execute: (session: ClientSession) => Promise<{
    projectId: string;
    snapshot?: Project;
    acceptedStatus: 201 | 204;
  }>,
): Promise<CommandResult> {
  const commands = db.collection<Command>("projectCommands");
  const requestHash = hash(JSON.stringify([scope.method, scope.path, body]));
  async function replay(session: ClientSession): Promise<CommandResult | null> {
    const command = await commands.findOne(scope, {
      ...snapshotOptions,
      session,
    });
    if (!command) return null;
    if (
      command.acceptedStatus === 201 &&
      !(await db
        .collection<Project>("projects")
        .findOne(activeProject(scope.ownerId, command.projectId), {
          session,
          projection: { _id: 1 },
        }))
    )
      throw notFound();
    if (command.requestHash !== requestHash)
      throw new HttpError(
        409,
        "IDEMPOTENCY_KEY_REUSED",
        "Use the original request with this command key.",
      );
    if (command.acceptedStatus === 204) return { status: 204, replayed: true };
    if (!command.snapshot) throw notFound();
    return { status: 201, project: command.snapshot, replayed: true };
  }
  try {
    return await db.client.withSession((session) =>
      session.withTransaction(async () => {
        const previous = await replay(session);
        if (previous) return previous;
        const accepted = await execute(session);
        await commands.insertOne(
          {
            ...base("cmd", scope.ownerId, new Date()),
            ...scope,
            requestHash,
            ...accepted,
          },
          { session },
        );
        return accepted.snapshot
          ? { status: 201, project: accepted.snapshot, replayed: false }
          : { status: 204, replayed: false };
      }),
    );
  } catch (error) {
    if (!(error instanceof MongoServerError && error.code === 11000))
      throw error;
    const previous = await db.client.withSession((session) =>
      session.withTransaction(() => replay(session)),
    );
    if (previous) return previous;
    throw error;
  }
}

export function createProject(
  db: Db,
  ownerId: string,
  title: string,
  key: string,
) {
  return runCommand(
    db,
    { ownerId, method: "POST", path: "/api/projects", keyHash: hash(key) },
    { title },
    async (session) => {
      const now = new Date();
      const prefer = await db
        .collection<{ defaultVoicePreset: string }>("preferences")
        .findOne({ ownerId }, { session });
      const projectBase = base("prj", ownerId, now);
      const conversation: Conversation = {
        ...base("cnv", ownerId, now),
        projectId: projectBase._id,
        kind: "project",
        nextSequence: Long.ONE,
      };
      const project: Project = {
        ...projectBase,
        title,
        flags: draftFlags,
        revision: 1,
        draftRevision: 1,
        contentRevision: Long.ONE,
        conversationId: conversation._id,
        deletedAt: null,
      };
      const content = {
        audience: "",
        editablePlan: null,
        notes: "",
        topic: "",
        voicePreset: prefer?.defaultVoicePreset ?? "daniel-test",
      };
      const draft: Draft = {
        ...base("drf", ownerId, now),
        projectId: project._id,
        ...content,
        revision: 1,
        planStale: false,
        canonicalizationVersion: 1,
        contentHash: hash(JSON.stringify(content)),
        validationIssues: [],
      };
      await db.collection<Project>("projects").insertOne(project, { session });
      await db.collection<Draft>("drafts").insertOne(draft, { session });
      await db
        .collection<Conversation>("conversations")
        .insertOne(conversation, { session });
      return { projectId: project._id, snapshot: project, acceptedStatus: 201 };
    },
  );
}

export function deleteProject(
  db: Db,
  ownerId: string,
  id: string,
  expectedRevision: number,
  key: string,
) {
  return runCommand(
    db,
    {
      ownerId,
      method: "DELETE",
      path: `/api/projects/${id}`,
      keyHash: hash(key),
    },
    { expectedRevision, confirm: true },
    async (session) => {
      const projects = db.collection<Project>("projects");
      const scope = activeProject(ownerId, id);
      const options = { ...snapshotOptions, session };
      const project = await projects.findOne(scope, options);
      if (!project) throw notFound();
      if (
        project.revision !== expectedRevision ||
        expectedRevision === 2_147_483_647
      )
        throw conflict(project);
      const children = { ownerId, projectId: id };
      const drafts = db.collection<Draft>("drafts");
      const conversations = db.collection<Conversation>("conversations");
      const draft = await drafts.findOne(children, options);
      const conversation = await conversations.findOne(
        { ...children, _id: project.conversationId },
        options,
      );
      if (
        project.draftRevision !== 1 ||
        !project.flags.drafts ||
        project.flags.ready ||
        project.flags.scheduled ||
        project.flags.published ||
        project.flags.needsAttention ||
        project.currentStoryboardId ||
        project.latestReadyVideoId ||
        project.selectedVideoId ||
        project.activeJobId ||
        !draft ||
        draft.revision !== 1 ||
        draft.topic ||
        draft.audience ||
        draft.notes ||
        draft.editablePlan !== null ||
        draft.planStale ||
        draft.validationIssues.length ||
        !conversation ||
        !conversation.nextSequence.equals(Long.ONE) ||
        (await db
          .collection("ideaSuggestions")
          .findOne(children, { session, projection: { _id: 1 } })) ||
        (await db
          .collection("messages")
          .findOne(children, { session, projection: { _id: 1 } }))
      )
        throw deletionUnavailable();
      const now = new Date();
      const updated = await projects.updateOne(
        {
          ...scope,
          revision: expectedRevision,
          contentRevision: project.contentRevision,
        },
        {
          $set: {
            title: "Deleted project",
            flags: deletedFlags,
            updatedAt: now,
            deletedAt: now,
          },
          $inc: { revision: 1, contentRevision: Long.ONE },
        },
        { session },
      );
      if (updated.matchedCount !== 1) throw conflict(project);
      await drafts.deleteOne({ ...children, _id: draft._id }, { session });
      await conversations.deleteOne(
        { ...children, _id: conversation._id },
        { session },
      );
      await db
        .collection<Command>("projectCommands")
        .updateMany(
          { ...children, method: "POST" },
          { $unset: { snapshot: "" }, $set: { updatedAt: now } },
          { session },
        );
      return { projectId: id, acceptedStatus: 204 };
    },
  );
}
