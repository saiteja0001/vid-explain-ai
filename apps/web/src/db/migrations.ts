import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { type Db, type Document, MongoServerError } from "mongodb";
import {
  type CollectionDefinition,
  migrationCollection,
} from "./foundation-schema.ts";

export class DatabaseFoundationError extends Error {}

export type Migration = {
  migrationName: string;
  migrationId: string;
  collections: CollectionDefinition[];
  compatibleValidators?: Record<string, Document[]>;
  predecessorValidators?: Record<string, Document>;
};
function migrationDetails({
  migrationName,
  migrationId,
  collections,
}: Migration) {
  const definitions = [migrationCollection, ...collections];
  const checksum = createHash("sha256")
    .update(JSON.stringify({ migrationName, definitions }))
    .digest("hex");
  return { migrationName, migrationId, definitions, checksum };
}
const leaseDuration = 120_000;

type MigrationRecord = {
  _id: string;
  schemaVersion: 1;
  createdAt: Date;
  updatedAt: Date;
  migrationName: string;
  checksum: string;
  state: "running" | "completed" | "failed";
  checkpoint: number;
  lease?: { token: string; until: Date };
  errorCode?: string;
};

async function assertTransactionTopology(db: Db, signal?: AbortSignal) {
  const server = await db.admin().command({ hello: 1 }, { signal });
  if (
    typeof server.logicalSessionTimeoutMinutes !== "number" ||
    (!server.setName && server.msg !== "isdbgrid")
  ) {
    throw new DatabaseFoundationError(
      "MongoDB must be a replica set or sharded cluster with session support.",
    );
  }
}

async function assertCollectionValidator(
  db: Db,
  definition: CollectionDefinition,
  signal?: AbortSignal,
  compatibleValidators: Document[] = [],
) {
  const info = await db
    .listCollections({ name: definition.name }, { nameOnly: false, signal })
    .next();
  const options = info?.options;
  if (
    info?.type !== "collection" ||
    ![definition.validator, ...compatibleValidators].some((validator) =>
      isDeepStrictEqual(options?.validator, validator),
    ) ||
    (options?.validationLevel ?? "strict") !== "strict" ||
    (options?.validationAction ?? "error") !== "error" ||
    options?.collation ||
    options?.capped ||
    options?.clusteredIndex
  ) {
    throw new DatabaseFoundationError(
      `Collection ${definition.name} is missing or has an unexpected validator or options.`,
    );
  }
  return options?.validator;
}

async function assertCollectionIndexes(
  db: Db,
  definition: CollectionDefinition,
  signal?: AbortSignal,
) {
  const options = { signal, maxTimeMS: 5_000 };
  const indexes = await db.collection(definition.name).indexes(options);
  for (const expected of definition.indexes) {
    const actual = indexes.find((index) => index.name === expected.name);
    if (
      !actual ||
      !isDeepStrictEqual(
        Object.entries(actual.key),
        Object.entries(expected.key),
      ) ||
      Boolean(actual.unique) !== Boolean(expected.unique) ||
      !isDeepStrictEqual(
        actual.partialFilterExpression,
        expected.partialFilterExpression,
      ) ||
      actual.expireAfterSeconds !== expected.expireAfterSeconds ||
      actual.hidden ||
      actual.sparse ||
      actual.collation
    ) {
      throw new DatabaseFoundationError(
        `Index ${expected.name} on ${definition.name} is missing or differs from the migration.`,
      );
    }
  }
}

async function verifyCollection(
  db: Db,
  definition: CollectionDefinition,
  signal?: AbortSignal,
  compatibleValidators?: Document[],
) {
  await assertCollectionValidator(db, definition, signal, compatibleValidators);
  await assertCollectionIndexes(db, definition, signal);
}

async function ensureCollection(
  db: Db,
  definition: CollectionDefinition,
  predecessor?: Document,
) {
  const options = {
    validator: definition.validator,
    validationLevel: "strict" as const,
    validationAction: "error" as const,
  };
  if (predecessor) {
    const current = await assertCollectionValidator(db, definition, undefined, [
      predecessor,
    ]);
    if (isDeepStrictEqual(current, predecessor)) {
      try {
        await db.command({
          collMod: definition.name,
          ...options,
          writeConcern: { w: "majority" },
        });
      } catch (error) {
        if (
          error instanceof MongoServerError &&
          (error.code === 13 ||
            (error.code === 8000 &&
              error.message.includes("not allowed to do action [collMod]")))
        ) {
          throw new DatabaseFoundationError(
            `MongoDB denied collMod on ${db.databaseName}.${definition.name}. Grant collMod on this collection to the account configured by MONGODB_MIGRATION_URI and rerun npm run db:setup.`,
            { cause: error },
          );
        }
        throw error;
      }
    }
  } else {
    try {
      await db.createCollection(definition.name, options);
    } catch (error) {
      if (!(error instanceof MongoServerError && error.code === 48))
        throw error;
    }
  }
  await assertCollectionValidator(db, definition);
  if (definition.indexes.length)
    await db.collection(definition.name).createIndexes(definition.indexes);
  await assertCollectionIndexes(db, definition);
}

export async function verifyMigration(
  db: Db,
  definition: Migration,
  signal?: AbortSignal,
) {
  const { migrationName, migrationId, definitions, checksum } =
    migrationDetails(definition);
  await assertTransactionTopology(db, signal);
  const options = { signal };
  const migration = await db
    .collection<MigrationRecord>(migrationCollection.name)
    .findOne(
      { _id: migrationId, migrationName, checksum, state: "completed" },
      options,
    );
  if (!migration || migration.checkpoint !== definition.collections.length) {
    throw new DatabaseFoundationError(
      `MongoDB ${migrationName} migration is missing, incomplete, or has an unexpected checksum.`,
    );
  }
  await Promise.all(
    definitions.map((collection) =>
      verifyCollection(
        db,
        collection,
        signal,
        definition.compatibleValidators?.[collection.name],
      ),
    ),
  );
}

export async function applyMigration(
  db: Db,
  definition: Migration,
): Promise<"applied" | "already applied"> {
  await assertTransactionTopology(db);
  const { migrationName, migrationId, checksum } = migrationDetails(definition);
  const label = migrationName.replace(/^\d+-/, "");
  await ensureCollection(db, migrationCollection);

  const migrations = db.collection<MigrationRecord>(migrationCollection.name);
  const key = { _id: migrationId, migrationName, checksum };
  const startedAt = new Date();
  await migrations.updateOne(
    { _id: migrationId },
    {
      $setOnInsert: {
        ...key,
        schemaVersion: 1,
        createdAt: startedAt,
        updatedAt: startedAt,
        state: "running",
        checkpoint: 0,
      },
    },
    { upsert: true },
  );

  const token = randomBytes(16).toString("hex");
  const claimedAt = new Date();
  const claimed = await migrations.findOneAndUpdate(
    {
      ...key,
      state: { $ne: "completed" },
      $or: [
        { lease: { $exists: false } },
        { "lease.until": { $lte: claimedAt } },
      ],
    },
    {
      $set: {
        state: "running",
        updatedAt: claimedAt,
        lease: { token, until: new Date(claimedAt.getTime() + leaseDuration) },
      },
      $unset: { errorCode: "" },
    },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const existing = await migrations.findOne({ _id: migrationId });
    if (
      existing?.migrationName !== migrationName ||
      existing.checksum !== checksum
    ) {
      throw new DatabaseFoundationError(
        `The ${label} migration identity or checksum differs from the recorded migration.`,
      );
    }
    if (existing.state !== "completed") {
      throw new DatabaseFoundationError(
        `Another operator holds the ${label} migration lease. Retry after it finishes or the lease expires.`,
      );
    }
    await verifyMigration(db, definition);
    return "already applied";
  }

  const fence = (now: Date) => ({
    ...key,
    state: "running" as const,
    "lease.token": token,
    "lease.until": { $gt: now },
  });
  try {
    if (claimed.checkpoint > definition.collections.length) {
      throw new DatabaseFoundationError(
        `The ${label} migration has an unknown checkpoint.`,
      );
    }
    for (const [index, collection] of definition.collections.entries()) {
      if (index < claimed.checkpoint) {
        await verifyCollection(db, collection);
      } else {
        await ensureCollection(
          db,
          collection,
          definition.predecessorValidators?.[collection.name],
        );
      }
      const updatedAt = new Date();
      const result = await migrations.updateOne(fence(updatedAt), {
        $set: {
          checkpoint: index + 1,
          updatedAt,
          "lease.until": new Date(updatedAt.getTime() + leaseDuration),
        },
      });
      if (result.matchedCount !== 1) {
        throw new DatabaseFoundationError(
          `The ${label} migration lease expired. Retry setup.`,
        );
      }
    }

    const updatedAt = new Date();
    const result = await migrations.updateOne(fence(updatedAt), {
      $set: { state: "completed", updatedAt },
      $unset: { lease: "" },
    });
    if (result.matchedCount !== 1) {
      throw new DatabaseFoundationError(
        `The ${label} migration lease expired. Retry setup.`,
      );
    }
    return "applied";
  } catch (error) {
    const updatedAt = new Date();
    await migrations
      .updateOne(fence(updatedAt), {
        $set: {
          state: "failed",
          updatedAt,
          errorCode: `${label.toUpperCase()}_SETUP_FAILED`,
        },
        $unset: { lease: "" },
      })
      .catch(() => {
        // Preserve the original failure if the database connection was lost.
      });
    throw error;
  }
}
