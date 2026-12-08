import type { Db } from "mongodb";
import { z } from "zod";
import { bsonSchema } from "../db/bson-schema.ts";
import { record } from "../db/foundation-schema.ts";
import {
  applyMigration,
  type Migration,
  verifyMigration,
} from "../db/migrations.ts";
import {
  cacheVerification,
  verifyIdeaSuggestionSchema,
} from "../projects/migration.ts";
import { planSchema } from "./contracts.ts";

const ownerId = { bsonType: "string", minLength: 1 };
const projectId = { bsonType: "string", pattern: "^prj_[A-Za-z0-9_-]{16,64}$" };
const storyboardId = { bsonType: "string", pattern: "^stb_[0-9a-f]{32}$" };
const jobId = { bsonType: "string", pattern: "^job_[0-9a-f]{32}$" };
const sourceDraftRevision = { bsonType: "int", minimum: 1 };
const model = { bsonType: "string", minLength: 1, maxLength: 100 };
const hash = { bsonType: "string", pattern: "^[0-9a-f]{64}$" };
const historyIndex = {
  ownerId: 1,
  projectId: 1,
  createdAt: -1,
  _id: -1,
} as const;
const migration: Migration = {
  migrationName: "005-storyboard-candidates",
  migrationId: "mig_storyboards000001",
  collections: [
    {
      name: "storyboardRequests",
      validator: record({
        _id: jobId,
        ownerId,
        projectId,
        sourceDraftRevision,
        model,
        keyHash: hash,
        requestHash: hash,
        state: { enum: ["running", "completed", "failed", "unknown"] },
        storyboardId: { ...storyboardId, bsonType: ["string", "null"] },
        errorCode: { bsonType: ["string", "null"], maxLength: 80 },
        issueCodes: {
          bsonType: "array",
          maxItems: 30,
          items: { bsonType: "string", maxLength: 80 },
        },
        deadline: { bsonType: "date" },
      }),
      indexes: [
        {
          name: "storyboard_request_key",
          key: { ownerId: 1, projectId: 1, keyHash: 1 },
          unique: true,
        },
        { name: "storyboard_request_latest", key: historyIndex },
      ],
    },
    {
      name: "storyboards",
      validator: record({
        _id: storyboardId,
        ownerId,
        projectId,
        sourceDraftRevision,
        content: bsonSchema(z.toJSONSchema(planSchema)),
        contentHash: hash,
        storyHash: hash,
        state: { enum: ["review_ready"] },
        canonicalizationVersion: { bsonType: "int", enum: [1] },
        estimatedDurationSeconds: {
          bsonType: ["int", "double"],
          minimum: 60,
          maximum: 90,
        },
        wordCount: { bsonType: "int", minimum: 150, maximum: 225 },
        plannerConfig: {
          bsonType: "object",
          required: ["provider", "model", "promptVersion"],
          additionalProperties: false,
          properties: {
            provider: { enum: ["gemini"] },
            model,
            promptVersion: { bsonType: "string" },
          },
        },
        createdByJobId: jobId,
      }),
      indexes: [
        { name: "storyboard_history", key: historyIndex },
        {
          name: "storyboard_request_result",
          key: { createdByJobId: 1 },
          unique: true,
        },
      ],
    },
  ],
};

export async function applyStoryboardSchema(db: Db) {
  await verifyIdeaSuggestionSchema(db);
  return applyMigration(db, candidateMigration());
}

const originalCandidateCollection = migration.collections[1];
export const originalCandidateValidator = originalCandidateCollection.validator;
const planProperties = originalCandidateValidator.$jsonSchema.properties;
const plannerConfig = planProperties.plannerConfig;
function candidateCollectionWithProviders(providers: string[]) {
  return {
    ...originalCandidateCollection,
    validator: {
      $jsonSchema: {
        ...originalCandidateValidator.$jsonSchema,
        properties: {
          ...planProperties,
          plannerConfig: {
            ...plannerConfig,
            properties: {
              ...plannerConfig.properties,
              provider: { enum: providers },
            },
          },
        },
      },
    },
  };
}
export const manualCandidateCollection = candidateCollectionWithProviders([
  "gemini",
  "manual",
]);
export const openAICandidateCollection = candidateCollectionWithProviders([
  "gemini",
  "manual",
  "openai",
]);
const openAIPlannerMigration: Migration = {
  migrationName: "020-storyboard-openai",
  migrationId: "mig_storyopenai00001",
  collections: [openAICandidateCollection],
  predecessorValidators: { storyboards: manualCandidateCollection.validator },
};
const candidateMigration = () => ({
  ...migration,
  compatibleValidators: {
    storyboards: [
      manualCandidateCollection.validator,
      openAICandidateCollection.validator,
    ],
  },
});

export function applyOpenAIStoryboardSchema(db: Db) {
  return applyMigration(db, openAIPlannerMigration);
}

export function verifyOpenAIStoryboardSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, openAIPlannerMigration, signal);
}

export function verifyStoryboardSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, candidateMigration(), signal);
}

export const ensureStoryboardSchema = cacheVerification(verifyStoryboardSchema);
export const ensureOpenAIStoryboardSchema = cacheVerification(
  verifyOpenAIStoryboardSchema,
);
