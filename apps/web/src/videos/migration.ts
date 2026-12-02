import type { Db } from "mongodb";
import { record } from "../db/foundation-schema.ts";
import {
  applyMigration,
  type Migration,
  verifyMigration,
} from "../db/migrations.ts";
import { verifyRenderSchema } from "../jobs/migration.ts";
import { cacheVerification } from "../projects/migration.ts";
import { backfillVideos } from "./repository.ts";

const ref = (prefix: string) => ({
  bsonType: "string",
  pattern: `^${prefix}_[a-f0-9]{32}$`,
});
const digest = { bsonType: "string", pattern: "^[a-f0-9]{64}$" };
const scope = {
  ownerId: { bsonType: "string", minLength: 1 },
  projectId: { bsonType: "string", pattern: "^prj_[A-Za-z0-9_-]{16,64}$" },
};
const versionHashes = { outputHash: digest, renderSpecHash: digest };
const migration: Migration = {
  migrationName: "014-video-review",
  migrationId: "mig_videoreview00001",
  collections: [
    {
      name: "videos",
      validator: record({
        ...scope,
        _id: ref("vid"),
        jobId: ref("job"),
        storyboardId: ref("stb"),
        storyApprovalId: ref("apr"),
        title: { bsonType: "string", minLength: 1, maxLength: 100 },
        renderSpec: { bsonType: "object" },
        ...versionHashes,
        outputAssetId: ref("ast"),
        captionsAssetId: ref("ast"),
        durationSeconds: { bsonType: "number", minimum: 60, maximum: 90 },
      }),
      indexes: [
        { name: "video_job", key: { jobId: 1 }, unique: true },
        {
          name: "video_project",
          key: { ownerId: 1, projectId: 1, createdAt: -1, _id: -1 },
        },
      ],
    },
    {
      name: "videoApprovals",
      validator: record({
        ...scope,
        _id: ref("apr"),
        kind: { enum: ["video"] },
        subjectId: ref("vid"),
        subjectHash: digest,
        ...versionHashes,
        approvedBy: { bsonType: "string", minLength: 1 },
        approvedAt: { bsonType: "date" },
      }),
      indexes: [
        {
          name: "video_approval_subject",
          key: { ownerId: 1, projectId: 1, subjectId: 1 },
          unique: true,
        },
      ],
    },
    {
      name: "videoCommands",
      validator: record({
        ...scope,
        videoId: ref("vid"),
        action: { enum: ["approve", "select"] },
        keyHash: digest,
        requestHash: digest,
        response: { bsonType: "object" },
      }),
      indexes: [
        {
          name: "video_command_key",
          key: { ownerId: 1, videoId: 1, action: 1, keyHash: 1 },
          unique: true,
        },
      ],
    },
  ],
};

export async function applyVideoSchema(db: Db) {
  await verifyRenderSchema(db);
  const result = await applyMigration(db, migration);
  await backfillVideos(db);
  return result;
}

export function verifyVideoSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, migration, signal);
}
export const ensureVideoSchema = cacheVerification(verifyVideoSchema);
