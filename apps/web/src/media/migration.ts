import type { Db } from "mongodb";
import { record } from "../db/foundation-schema.ts";
import {
  applyMigration,
  type Migration,
  verifyMigration,
} from "../db/migrations.ts";
import { cacheVerification } from "../projects/migration.ts";
import { verifyStoryboardVersionSchemas } from "../storyboards/version-migrations.ts";
import {
  assetKinds,
  assetStates,
  digestPattern,
  maxMediaBytes,
  mediaTypes,
  objectKeyPattern,
} from "./protocol.ts";

const owner = {
  ownerId: { bsonType: "string", minLength: 1 },
  projectId: { bsonType: "string", pattern: "^prj_[A-Za-z0-9_-]{16,64}$" },
};
const asset = { bsonType: "string", pattern: "^ast_[a-f0-9]{32}$" };
const digest = { bsonType: "string", pattern: digestPattern.source };
const time = { bsonType: "date" };
const migration: Migration = {
  migrationName: "011-private-storage",
  migrationId: "mig_privatestorage001",
  collections: [
    {
      name: "assets",
      validator: record({
        ...owner,
        _id: asset,
        kind: { enum: [...assetKinds] },
        state: { enum: [...assetStates] },
        objectKey: { bsonType: "string", pattern: objectKeyPattern.source },
        sha256: digest,
        producerFingerprint: digest,
        bytes: { bsonType: "int", minimum: 1, maximum: maxMediaBytes },
        contentType: { enum: mediaTypes },
        readyAt: { bsonType: ["null", "date"] },
      }),
      indexes: [
        { name: "asset_object", key: { objectKey: 1 }, unique: true },
        {
          name: "asset_project_page",
          key: { ownerId: 1, projectId: 1, _id: 1 },
        },
        {
          name: "asset_reuse",
          key: {
            ownerId: 1,
            projectId: 1,
            kind: 1,
            producerFingerprint: 1,
            state: 1,
          },
        },
        { name: "asset_cleanup", key: { ownerId: 1, projectId: 1, state: 1 } },
      ],
    },
    {
      name: "mediaGrants",
      validator: record({
        ...owner,
        assetId: asset,
        tokenHash: digest,
        purpose: { enum: ["preview", "download"] },
        expiresAt: time,
        revokedAt: { bsonType: ["null", "date"] },
      }),
      indexes: [
        { name: "media_grant_token", key: { tokenHash: 1 }, unique: true },
        {
          name: "media_grant_expiry",
          key: { expiresAt: 1 },
          expireAfterSeconds: 0,
        },
        {
          name: "media_grant_asset",
          key: { ownerId: 1, projectId: 1, assetId: 1 },
        },
      ],
    },
    {
      name: "mediaServiceNonces",
      validator: record({
        _id: {
          bsonType: "string",
          pattern:
            "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$",
        },
        expiresAt: time,
      }),
      indexes: [
        {
          name: "media_nonce_expiry",
          key: { expiresAt: 1 },
          expireAfterSeconds: 0,
        },
      ],
    },
  ],
};

export async function applyMediaSchema(db: Db) {
  await verifyStoryboardVersionSchemas(db);
  return applyMigration(db, migration);
}
export function verifyMediaSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, migration, signal);
}
export const ensureMediaSchema = cacheVerification(verifyMediaSchema);
