import type { Db } from "mongodb";
import { foundationCollections } from "./foundation-schema.ts";
import { applyMigration, verifyMigration } from "./migrations.ts";

export { DatabaseFoundationError } from "./migrations.ts";

const foundation = {
  migrationName: "001-foundation",
  migrationId: "mig_foundation000001",
  collections: foundationCollections,
};

export function verifyDatabaseFoundation(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, foundation, signal);
}

export function applyDatabaseFoundation(db: Db) {
  return applyMigration(db, foundation);
}
