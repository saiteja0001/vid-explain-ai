import type { Db } from "mongodb";
import { verifyDatabaseFoundation } from "../db/foundation.ts";
import { applyMigration, verifyMigration } from "../db/migrations.ts";
import {
  blankDraftCollection,
  editableDraftCollection,
  ideaDraftCollection,
  ideaSuggestionCollection,
  projectCollections,
} from "./schema.ts";

const migration = {
  migrationName: "002-projects",
  migrationId: "mig_projects00000001",
  collections: projectCollections,
  compatibleValidators: {
    drafts: [ideaDraftCollection.validator, editableDraftCollection.validator],
  },
};

const draftMigration = {
  migrationName: "003-idea-drafts",
  migrationId: "mig_ideadrafts000001",
  collections: [ideaDraftCollection],
  predecessorValidators: { drafts: blankDraftCollection.validator },
  compatibleValidators: { drafts: [editableDraftCollection.validator] },
};

const suggestionMigration = {
  migrationName: "004-idea-suggestions",
  migrationId: "mig_ideasuggest000001",
  collections: [ideaSuggestionCollection],
};

export async function applyIdeaSuggestionSchema(db: Db) {
  await verifyIdeaDraftSchema(db);
  return applyMigration(db, suggestionMigration);
}

export function verifyIdeaSuggestionSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, suggestionMigration, signal);
}

export async function applyIdeaDraftSchema(db: Db) {
  await verifyProjectSchema(db);
  return applyMigration(db, draftMigration);
}

export function verifyIdeaDraftSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, draftMigration, signal);
}

export async function applyProjectSchema(db: Db) {
  await verifyDatabaseFoundation(db);
  return applyMigration(db, migration);
}

export function verifyProjectSchema(db: Db, signal?: AbortSignal) {
  return verifyMigration(db, migration, signal);
}

const verificationTtlMs = 30_000;
export function cacheVerification(verify: typeof verifyProjectSchema) {
  const cache = new WeakMap<Db, { expiresAt: number; check: Promise<void> }>();
  return (db: Db) => {
    const cached = cache.get(db);
    if (cached && cached.expiresAt > performance.now()) return cached.check;

    const entry = {
      expiresAt: Number.POSITIVE_INFINITY,
      check: verify(db, AbortSignal.timeout(5_000)).then(
        () => {
          entry.expiresAt = performance.now() + verificationTtlMs;
        },
        (error: unknown) => {
          cache.delete(db);
          throw error;
        },
      ),
    };
    cache.set(db, entry);
    return entry.check;
  };
}

export const ensureProjectSchema = cacheVerification(verifyProjectSchema);
export const ensureIdeaDraftSchema = cacheVerification(verifyIdeaDraftSchema);
export const ensureIdeaSuggestionSchema = cacheVerification(
  verifyIdeaSuggestionSchema,
);
