import type { Db } from "mongodb";
import { record } from "../db/foundation-schema.ts";
import {
  applyMigration,
  type Migration,
  verifyMigration,
} from "../db/migrations.ts";
import { cacheVerification } from "../projects/migration.ts";
import { verifyStoryboardEditorSchema } from "./editor-migration.ts";
import {
  applyOpenAIStoryboardSchema,
  manualCandidateCollection,
  openAICandidateCollection,
  originalCandidateValidator,
  verifyOpenAIStoryboardSchema,
} from "./migration.ts";

const string = (maxLength: number, minLength = 1) => ({
  bsonType: "string",
  minLength,
  maxLength,
});
const ref = (prefix: string) => ({
  bsonType: "string",
  pattern: `^${prefix}_[A-Za-z0-9_-]{16,64}$`,
});
const hash = { bsonType: "string", pattern: "^[a-f0-9]{64}$" };
const revision = { bsonType: "int", minimum: 1 };
const scope = { ownerId: string(128), projectId: ref("prj") };
const keyIndex = { ownerId: 1, projectId: 1, keyHash: 1 } as const;
const command = { ...scope, keyHash: hash, requestHash: hash };
const versionDetails = {
  name: "storyboardVersionDetails",
  validator: record({
    _id: ref("stb"),
    ...scope,
    parentId: ref("stb"),
    origin: { enum: ["revision", "manual"] },
    changedSceneIds: { bsonType: "array", maxItems: 10, items: string(50) },
    changeSummary: string(200),
  }),
  indexes: [
    {
      name: "storyboard_lineage",
      key: { ownerId: 1, projectId: 1, parentId: 1 },
    },
  ],
};
const revisions: Migration = {
  migrationName: "008-storyboard-revisions",
  migrationId: "mig_storyrevs0000001",
  collections: [
    versionDetails,
    {
      name: "storyboardRevisions",
      validator: record({
        _id: ref("job"),
        ...scope,
        sourceStoryboardId: ref("stb"),
        sourceContentHash: hash,
        instruction: string(4_000),
        sceneId: { bsonType: ["null", "string"], maxLength: 50 },
        state: { enum: ["queued", "running", "done"] },
        deadline: { bsonType: "date" },
        idea: {
          bsonType: ["object", "null"],
          additionalProperties: false,
          required: ["topic", "audience", "notes", "voicePreset"],
          properties: {
            topic: string(2_000),
            audience: string(200, 0),
            notes: string(20_000, 0),
            voicePreset: string(64),
          },
        },
      }),
      indexes: [
        {
          name: "revision_project_history",
          key: { ownerId: 1, projectId: 1, createdAt: -1, _id: -1 },
        },
        { name: "revision_worker_claim", key: { state: 1, createdAt: 1 } },
        { name: "revision_worker_expiry", key: { state: 1, deadline: 1 } },
      ],
    },
  ],
};
const revisionJobs = revisions.collections[1];
const revisionJobsWithFallback = {
  ...revisionJobs,
  validator: {
    $jsonSchema: {
      ...revisionJobs.validator.$jsonSchema,
      properties: {
        ...revisionJobs.validator.$jsonSchema.properties,
        fallbackModel: string(100),
      },
    },
  },
};
revisions.compatibleValidators = {
  storyboardRevisions: [revisionJobsWithFallback.validator],
};
const revisionProviderPins: Migration = {
  migrationName: "021-revision-provider-pins",
  migrationId: "mig_revisionpins00001",
  collections: [revisionJobsWithFallback],
  predecessorValidators: { storyboardRevisions: revisionJobs.validator },
};
const snapshots: Migration = {
  migrationName: "009-storyboard-snapshots",
  migrationId: "mig_storysnap0000001",
  predecessorValidators: { storyboards: originalCandidateValidator },
  compatibleValidators: { storyboards: [openAICandidateCollection.validator] },
  collections: [
    manualCandidateCollection,
    {
      name: "storyboardSnapshots",
      validator: record({
        ...command,
        storyboardId: ref("stb"),
        sourceStoryboardId: ref("stb"),
        sourceContentHash: hash,
      }),
      indexes: [
        { name: "storyboard_snapshot_key", key: keyIndex, unique: true },
      ],
    },
  ],
};
const approvals: Migration = {
  migrationName: "010-storyboard-approvals",
  migrationId: "mig_storyappr0000001",
  collections: [
    {
      name: "storyboardApprovals",
      validator: record({
        _id: ref("apr"),
        ...scope,
        subjectId: ref("stb"),
        subjectHash: hash,
        contentHash: hash,
        canonicalizationVersion: { enum: [1] },
        approvedBy: string(128),
        approvedAt: { bsonType: "date" },
        reviewedDraftRevision: revision,
        reviewedDraftHash: hash,
      }),
      indexes: [
        {
          name: "storyboard_approval_subject",
          key: { ownerId: 1, projectId: 1, subjectId: 1 },
          unique: true,
        },
      ],
    },
    {
      name: "storyboardApprovalCommands",
      validator: record({ ...command, approvalId: ref("apr") }),
      indexes: [
        { name: "storyboard_approval_key", key: keyIndex, unique: true },
      ],
    },
  ],
};

export async function applyStoryboardVersionSchemas(db: Db) {
  await verifyStoryboardEditorSchema(db);
  const results = [];
  for (const migration of [revisions, snapshots, approvals])
    results.push({
      name: migration.migrationName,
      result: await applyMigration(db, migration),
    });
  if (process.env.OPENAI_API_KEY?.trim()) {
    results.push(
      {
        name: "020-storyboard-openai",
        result: await applyOpenAIStoryboardSchema(db),
      },
      {
        name: revisionProviderPins.migrationName,
        result: await applyMigration(db, revisionProviderPins),
      },
    );
  }
  return results;
}

export async function verifyStoryboardVersionSchemas(
  db: Db,
  signal?: AbortSignal,
) {
  await Promise.all(
    [
      ...[revisions, snapshots, approvals].map((migration) =>
        verifyMigration(db, migration, signal),
      ),
      ...(process.env.OPENAI_API_KEY?.trim()
        ? [
            verifyOpenAIStoryboardSchema(db, signal),
            verifyMigration(db, revisionProviderPins, signal),
          ]
        : []),
    ],
  );
}
export const ensureStoryboardVersionSchemas = cacheVerification(
  verifyStoryboardVersionSchemas,
);
