import type { Db } from "mongodb";
import { record } from "../db/foundation-schema.ts";
import {
  applyMigration,
  type Migration,
  verifyMigration,
} from "../db/migrations.ts";
import {
  cacheVerification,
  verifyProjectSchema,
} from "../projects/migration.ts";

const text = { bsonType: "string", minLength: 1, maxLength: 100 };
const hash = { bsonType: "string", pattern: "^[a-f0-9]{64}$" };
const date = { bsonType: "date" };
const counter = { bsonType: "int", minimum: 1 };
const migration: Migration = {
  migrationName: "015-instagram-connections",
  migrationId: "mig_instagram_connections001",
  collections: [
    {
      name: "instagramConnections",
      validator: record(
        {
          ownerId: text,
          revision: counter,
          oauthEpoch: counter,
          destinationEpoch: counter,
          appId: text,
          instagramUserId: text,
          username: text,
          accountType: { enum: ["BUSINESS", "CREATOR", "PROFESSIONAL"] },
          encryptedToken: {
            bsonType: "object",
            additionalProperties: false,
            required: ["keyId", "nonce", "ciphertext", "tag"],
            properties: {
              keyId: text,
              nonce: text,
              ciphertext: { bsonType: "string", minLength: 1, maxLength: 5500 },
              tag: text,
            },
          },
          expiresAt: date,
        },
        [
          "appId",
          "instagramUserId",
          "username",
          "accountType",
          "encryptedToken",
          "expiresAt",
        ],
      ),
      indexes: [
        { name: "instagram_owner", key: { ownerId: 1 }, unique: true },
        {
          name: "instagram_account",
          key: { instagramUserId: 1 },
          unique: true,
          partialFilterExpression: { instagramUserId: { $type: "string" } },
        },
      ],
    },
    {
      name: "oauthStates",
      validator: record(
        {
          ownerId: text,
          stateHash: hash,
          initiatingSessionHash: hash,
          configHash: hash,
          epoch: counter,
          expiresAt: date,
          returnProjectId: text,
          state: { enum: ["pending", "exchanging", "consumed", "failed"] },
        },
        ["returnProjectId"],
      ),
      indexes: [
        { name: "oauth_state", key: { stateHash: 1 }, unique: true },
        { name: "oauth_expiry", key: { expiresAt: 1 }, expireAfterSeconds: 0 },
      ],
    },
    {
      name: "instagramCommands",
      validator: record({
        ownerId: text,
        keyHash: hash,
        requestHash: hash,
        response: { bsonType: "object" },
      }),
      indexes: [
        {
          name: "instagram_command_key",
          key: { ownerId: 1, keyHash: 1 },
          unique: true,
        },
      ],
    },
  ],
};

export async function applyInstagramSchema(db: Db) {
  await verifyProjectSchema(db);
  return applyMigration(db, migration);
}
export function verifyInstagramSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, migration, signal);
}
export const ensureInstagramSchema = cacheVerification(verifyInstagramSchema);
