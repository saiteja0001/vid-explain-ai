import type { Db } from "mongodb";
import {
  type CollectionDefinition,
  record,
} from "../db/foundation-schema.ts";
import {
  applyMigration,
  type Migration,
  verifyMigration,
} from "../db/migrations.ts";
import { verifyInstagramSchema } from "../instagram/migration.ts";
import { cacheVerification } from "../projects/migration.ts";
import { captionLimit, errorCodes, immediateStates } from "./contracts.ts";

const text = { bsonType: "string", minLength: 1 };
const hash = { bsonType: "string", pattern: "^[a-f0-9]{64}$" };
const date = { bsonType: "date" };
const number = { bsonType: "int", minimum: 1 };
const migration: Migration = {
  migrationName: "018-publishing",
  migrationId: "mig_immediate_publishing001",
  collections: [
    {
      name: "publishIntents",
      validator: record(
        {
          ownerId: text,
          projectId: text,
          videoId: text,
          title: text,
          videoApprovalId: text,
          assetId: text,
          assetHash: hash,
          outputHash: hash,
          renderSpecHash: hash,
          connectionId: text,
          instagramUserId: text,
          appId: text,
          destinationEpoch: number,
          usernameAtApproval: text,
          caption: { bsonType: "string", maxLength: captionLimit * 2 },
          revision: number,
          attempt: number,
          state: { enum: immediateStates },
          polls: { bsonType: "int", minimum: 0 },
          nextRunAt: date,
          deadlineAt: date,
          leaseUntil: date,
          containerId: text,
          containerReady: { bsonType: "bool" },
          providerMediaId: text,
          permalink: text,
          publishedAt: date,
          errorCode: { enum: errorCodes },
          encryptedToken: {
            bsonType: "object",
            additionalProperties: false,
            required: ["keyId", "nonce", "tag", "ciphertext"],
            properties: {
              keyId: text,
              nonce: text,
              tag: text,
              ciphertext: text,
            },
          },
        },
        [
          "leaseUntil",
          "containerId",
          "encryptedToken",
          "containerReady",
          "providerMediaId",
          "permalink",
          "publishedAt",
          "errorCode",
        ],
      ),
      indexes: [
        {
          name: "publish_destination",
          key: { ownerId: 1, videoId: 1, instagramUserId: 1 },
          unique: true,
        },
        {
          name: "publish_history",
          key: { ownerId: 1, projectId: 1, createdAt: -1, _id: -1 },
        },
        {
          name: "publish_video_history",
          key: {
            ownerId: 1,
            projectId: 1,
            videoId: 1,
            createdAt: -1,
            _id: -1,
          },
        },
        { name: "publish_due", key: { state: 1, nextRunAt: 1 } },
        {
          name: "publish_connection_state",
          key: { ownerId: 1, connectionId: 1, state: 1 },
        },
      ],
    },
    {
      name: "publishCommands",
      validator: record({
        ownerId: text,
        intentId: text,
        keyHash: hash,
        requestHash: hash,
      }),
      indexes: [
        {
          name: "publish_command_key",
          key: { ownerId: 1, keyHash: 1 },
          unique: true,
        },
      ],
    },
    {
      name: "publishMediaGrants",
      validator: record({
        ownerId: text,
        projectId: text,
        intentId: text,
        assetId: text,
        assetHash: hash,
        attempt: number,
        tokenHash: hash,
        expiresAt: date,
      }),
      indexes: [
        {
          name: "publish_ingest_token",
          key: { tokenHash: 1 },
          unique: true,
        },
        {
          name: "publish_ingest_attempt",
          key: { intentId: 1, attempt: 1 },
          unique: true,
        },
        {
          name: "publish_ingest_expiry",
          key: { expiresAt: 1 },
          expireAfterSeconds: 0,
        },
      ],
    },
  ],
};

const immediateIntents = migration.collections[0];
const immediateValidator = immediateIntents.validator.$jsonSchema;
const scheduleFields = {
  bsonType: "object",
  additionalProperties: false,
  required: ["localTime", "timezone", "utcOffset", "utc"],
  properties: {
    localTime: text,
    timezone: text,
    utcOffset: text,
    utc: date,
  },
};
const timingFields = {
  mode: { enum: ["now", "schedule"] },
  schedule: { anyOf: [scheduleFields, { bsonType: "null" }] },
};
const scheduledIntents: CollectionDefinition = {
  ...immediateIntents,
  validator: {
    $jsonSchema: {
      ...immediateValidator,
      properties: {
        ...immediateValidator.properties,
        ...timingFields,
        state: { enum: [...immediateStates, "scheduled"] },
      },
      oneOf: [
        {
          not: {
            anyOf: [{ required: ["mode"] }, { required: ["schedule"] }],
          },
          properties: { state: { enum: immediateStates } },
        },
        {
          required: ["mode", "schedule"],
          properties: {
            mode: { enum: ["now"] },
            schedule: { bsonType: "null" },
            state: { enum: immediateStates },
          },
        },
        {
          required: ["mode", "schedule"],
          properties: {
            mode: { enum: ["schedule"] },
            schedule: scheduleFields,
          },
        },
      ],
    },
  },
  indexes: [
    ...immediateIntents.indexes,
    {
      name: "publish_project_due",
      key: { ownerId: 1, projectId: 1, state: 1, nextRunAt: 1, _id: 1 },
    },
    { name: "publish_expiry", key: { state: 1, deadlineAt: 1 } },
  ],
};
migration.compatibleValidators = {
  publishIntents: [scheduledIntents.validator],
};

const scheduling: Migration = {
  migrationName: "019-scheduling",
  migrationId: "mig_instagram_scheduling001",
  predecessorValidators: { publishIntents: immediateIntents.validator },
  collections: [
    scheduledIntents,
    {
      name: "publishRevisions",
      validator: record({
        ownerId: text,
        projectId: text,
        intentId: text,
        revision: number,
        approvedAt: date,
        videoId: text,
        title: text,
        videoApprovalId: text,
        assetId: text,
        assetHash: hash,
        outputHash: hash,
        renderSpecHash: hash,
        appId: text,
        connectionId: text,
        instagramUserId: text,
        destinationEpoch: number,
        usernameAtApproval: text,
        caption: { bsonType: "string", maxLength: captionLimit * 2 },
        ...timingFields,
        deadlineAt: date,
      }),
      indexes: [
        {
          name: "publish_approval_revision",
          key: { intentId: 1, revision: 1 },
          unique: true,
        },
      ],
    },
  ],
};

export async function applySchedulingSchema(db: Db) {
  await verifyPublishingSchema(db);
  return applyMigration(db, scheduling);
}

export function verifySchedulingSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, scheduling, signal);
}

export async function applyPublishingSchema(db: Db) {
  await verifyInstagramSchema(db);
  return applyMigration(db, migration);
}

export function verifyPublishingSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, migration, signal);
}

export const ensurePublishingSchema = cacheVerification(
  async (db, signal) => {
    await Promise.all([
      verifyPublishingSchema(db, signal),
      verifySchedulingSchema(db, signal),
    ]);
  },
);
