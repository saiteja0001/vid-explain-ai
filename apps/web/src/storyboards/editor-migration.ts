import type { Db } from "mongodb";
import { applyMigration, verifyMigration } from "../db/migrations.ts";
import { cacheVerification } from "../projects/migration.ts";
import {
  editableDraftCollection,
  ideaDraftCollection,
  storyboardApplyCollection,
} from "../projects/schema.ts";
import { verifyStoryboardSchema } from "./migration.ts";

const migration = {
  migrationName: "007-editable-storyboard",
  migrationId: "mig_storyedit0000001",
  collections: [editableDraftCollection, storyboardApplyCollection],
  predecessorValidators: { drafts: ideaDraftCollection.validator },
};

export async function applyStoryboardEditorSchema(db: Db) {
  await verifyStoryboardSchema(db);
  return applyMigration(db, migration);
}

export function verifyStoryboardEditorSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, migration, signal);
}

export const ensureStoryboardEditorSchema = cacheVerification(
  verifyStoryboardEditorSchema,
);
