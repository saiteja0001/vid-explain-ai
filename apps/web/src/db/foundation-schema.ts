import type { Document, IndexDescription } from "mongodb";

export type CollectionDefinition = {
  name: string;
  validator: Document;
  indexes: IndexDescription[];
};

const utcDate = { bsonType: "date" };
const hash = { bsonType: "string", pattern: "^[a-f0-9]{64}$" };
const userId = { bsonType: "string", minLength: 1 };
const baseFields = {
  _id: { bsonType: "string", pattern: "^[a-z]{2,8}_[A-Za-z0-9_-]{16,64}$" },
  schemaVersion: { bsonType: "int", enum: [1] },
  createdAt: utcDate,
  updatedAt: utcDate,
};

export function record(fields: Document, optional: string[] = []) {
  const properties = { ...baseFields, ...fields };
  return {
    $jsonSchema: {
      bsonType: "object",
      additionalProperties: false,
      required: Object.keys(properties).filter(
        (field) => !optional.includes(field),
      ),
      properties,
    },
  };
}

export const foundationCollections: CollectionDefinition[] = [
  {
    name: "internalAccess",
    validator: record(
      {
        normalizedEmail: {
          bsonType: "string",
          pattern: "^[^\\s@]+@[^\\s@]+$",
          maxLength: 254,
        },
        enabled: { bsonType: "bool" },
        provisionedUserId: userId,
        provisioningState: { enum: ["pending", "active", "disabled"] },
        operatorRef: { bsonType: "string", minLength: 1 },
      },
      ["provisionedUserId"],
    ),
    indexes: [
      { name: "access_email", key: { normalizedEmail: 1 }, unique: true },
      {
        name: "access_user",
        key: { provisionedUserId: 1 },
        unique: true,
        partialFilterExpression: { provisionedUserId: { $type: "string" } },
      },
    ],
  },
  {
    name: "preferences",
    validator: record({
      ownerId: userId,
      revision: { bsonType: "int", minimum: 1 },
      timezone: { bsonType: "string", minLength: 1, maxLength: 100 },
      defaultVoicePreset: { bsonType: "string", minLength: 1, maxLength: 64 },
    }),
    indexes: [{ name: "preference_owner", key: { ownerId: 1 }, unique: true }],
  },
  {
    name: "rateLimitBuckets",
    validator: {
      $and: [
        record({
          subjectHash: hash,
          action: { bsonType: "string", minLength: 1, maxLength: 80 },
          windowStart: utcDate,
          count: { bsonType: "int", minimum: 0 },
          expiresAt: utcDate,
        }),
        { $expr: { $gt: ["$expiresAt", "$createdAt"] } },
      ],
    },
    indexes: [
      {
        name: "rate_bucket",
        key: { subjectHash: 1, action: 1, windowStart: 1 },
        unique: true,
      },
      { name: "rate_expiry", key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    ],
  },
];

export const migrationCollection: CollectionDefinition = {
  name: "schemaMigrations",
  validator: record(
    {
      migrationName: { bsonType: "string", minLength: 1, maxLength: 100 },
      checksum: hash,
      state: { enum: ["running", "completed", "failed"] },
      checkpoint: { bsonType: "int", minimum: 0 },
      lease: {
        bsonType: "object",
        additionalProperties: false,
        required: ["token", "until"],
        properties: {
          token: { bsonType: "string", pattern: "^[a-f0-9]{32}$" },
          until: utcDate,
        },
      },
      errorCode: { bsonType: "string", minLength: 1, maxLength: 80 },
    },
    ["lease", "errorCode"],
  ),
  indexes: [
    { name: "migration_name", key: { migrationName: 1 }, unique: true },
  ],
};
