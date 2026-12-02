import type { Db } from "mongodb";
import { record } from "../db/foundation-schema.ts";
import {
  applyMigration,
  type Migration,
  verifyMigration,
} from "../db/migrations.ts";
import { verifyMediaSchema } from "../media/migration.ts";
import { cacheVerification } from "../projects/migration.ts";
import {
  generationErrors,
  generationStages,
  generationStates,
  jobIdPattern,
} from "./contracts.ts";

const ref = (prefix: string) => ({
  bsonType: "string",
  pattern: `^${prefix}_[a-f0-9]{32}$`,
});
const job = { bsonType: "string", pattern: jobIdPattern.source };
const date = { bsonType: "date" };
const nullableDate = { bsonType: ["null", "date"] };
const counter = { bsonType: "int", minimum: 0 };
const digest = { bsonType: "string", pattern: "^[a-f0-9]{64}$" };
const scope = {
  ownerId: { bsonType: "string", minLength: 1 },
  projectId: { bsonType: "string", pattern: "^prj_[A-Za-z0-9_-]{16,64}$" },
};
const originalJobSchema = record({
  _id: job,
  ...scope,
  storyboardId: ref("stb"),
  approvalId: ref("apr"),
  inputSnapshot: { bsonType: "object" },
  inputHash: digest,
  state: {
    enum: [
      "queued",
      "running",
      "cancel_requested",
      "cancelled",
      "needs_input",
      "failed",
    ],
  },
  stage: { enum: ["queued", "checking", "stopped"] },
  revision: counter,
  attempt: counter,
  fence: counter,
  leaseUntil: nullableDate,
  deadlineAt: date,
  errorCode: {
    enum: [
      null,
      "RENDERER_NOT_CONNECTED",
      "INPUT_INVALID",
      "QUEUE_EXPIRED",
      "JOB_DEADLINE",
      "ACCESS_REVOKED",
    ],
  },
});
const jobIndexes = [
  {
    name: "generation_project_latest",
    key: { ownerId: 1, projectId: 1, createdAt: -1, _id: -1 },
  },
  { name: "generation_deadline", key: { state: 1, deadlineAt: 1 } },
  { name: "generation_lease", key: { state: 1, leaseUntil: 1 } },
] as const;
const renderJobSchema = {
  $jsonSchema: {
    ...originalJobSchema.$jsonSchema,
    properties: {
      ...originalJobSchema.$jsonSchema.properties,
      state: { enum: [...generationStates] },
      stage: { enum: [...generationStages] },
      errorCode: { enum: [null, ...generationErrors] },
    },
  },
};

const migration: Migration = {
  migrationName: "012-generation-jobs",
  migrationId: "mig_generationjobs01",
  compatibleValidators: { generationJobs: [renderJobSchema] },
  collections: [
    {
      name: "generationJobs",
      validator: originalJobSchema,
      indexes: [...jobIndexes],
    },
    {
      name: "generationCommands",
      validator: record({
        ...scope,
        route: { enum: ["enqueue", "cancel"] },
        keyHash: digest,
        requestHash: digest,
        jobId: job,
        response: { bsonType: "object" },
      }),
      indexes: [
        {
          name: "generation_command_key",
          key: { ownerId: 1, projectId: 1, route: 1, keyHash: 1 },
          unique: true,
        },
      ],
    },
    {
      name: "generationOutbox",
      validator: record({
        ...scope,
        jobId: job,
        state: { enum: ["pending", "leased", "sent"] },
        leaseToken: { bsonType: ["null", "string"] },
        leaseUntil: nullableDate,
        availableAt: date,
      }),
      indexes: [
        { name: "generation_outbox_job", key: { jobId: 1 }, unique: true },
        {
          name: "generation_outbox_dispatch",
          key: { state: 1, availableAt: 1, leaseUntil: 1 },
        },
      ],
    },
  ],
};

const execution: Migration = {
  migrationName: "013-render-execution",
  migrationId: "mig_renderexecution01",
  predecessorValidators: { generationJobs: originalJobSchema },
  collections: [
    {
      name: "generationJobs",
      validator: renderJobSchema,
      indexes: [...jobIndexes],
    },
    {
      name: "renderScheduler",
      validator: record({
        _id: { enum: ["render"] },
        revision: { bsonType: "long" },
      }),
      indexes: [],
    },
    {
      name: "speechStages",
      validator: record({
        ...scope,
        jobId: job,
        sceneId: { bsonType: "string", pattern: "^[a-z][a-z0-9-]{0,49}$" },
        fingerprint: digest,
        objectKey: { bsonType: "string", minLength: 1, maxLength: 300 },
        state: { enum: ["request_started", "stored"] },
        result: {
          bsonType: ["object", "null"],
          additionalProperties: false,
          required: ["bytes", "sha256"],
          properties: {
            bytes: { bsonType: "int", minimum: 1, maximum: 8 * 1024 * 1024 },
            sha256: digest,
          },
        },
      }),
      indexes: [
        {
          name: "speech_job_scene",
          key: { jobId: 1, sceneId: 1 },
          unique: true,
        },
        { name: "speech_project", key: { ownerId: 1, projectId: 1, _id: 1 } },
      ],
    },
    {
      name: "renderOutputs",
      validator: record({
        ...scope,
        jobId: job,
        inputHash: digest,
        videoAssetId: ref("ast"),
        captionsAssetId: ref("ast"),
        durationSeconds: { bsonType: "number", minimum: 60, maximum: 90 },
      }),
      indexes: [
        { name: "render_output_job", key: { jobId: 1 }, unique: true },
        {
          name: "render_output_project",
          key: { ownerId: 1, projectId: 1, createdAt: -1, _id: -1 },
        },
      ],
    },
  ],
};

export async function applyRenderSchema(db: Db) {
  await verifyGenerationSchema(db);
  return applyMigration(db, execution);
}

export function verifyRenderSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, execution, signal);
}

export const ensureRenderSchema = cacheVerification(verifyRenderSchema);

export async function applyGenerationSchema(db: Db) {
  await verifyMediaSchema(db);
  return applyMigration(db, migration);
}

export function verifyGenerationSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, migration, signal);
}

export const ensureGenerationSchema = cacheVerification(verifyGenerationSchema);
