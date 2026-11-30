import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { type Db, MongoServerError } from "mongodb";
import {
  type CollectionDefinition,
  foundationCollections,
  migrationCollection,
} from "./foundation-schema.ts";

export class DatabaseFoundationError extends Error {}

const migrationName = "001-foundation";
const migrationId = "mig_foundation000001";
const definitions = [migrationCollection, ...foundationCollections];
const checksum = createHash("sha256")
  .update(JSON.stringify({ migrationName, definitions }))
  .digest("hex");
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
) {
  const info = await db
    .listCollections({ name: definition.name }, { nameOnly: false, signal })
    .next();
  const options = info?.options;
  if (
    info?.type !== "collection" ||
    !isDeepStrictEqual(options?.validator, definition.validator) ||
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
) {
  await assertCollectionValidator(db, definition, signal);
  await assertCollectionIndexes(db, definition, signal);
}

async function ensureCollection(db: Db, definition: CollectionDefinition) {
  try {
    await db.createCollection(definition.name, {
      validator: definition.validator,
      validationLevel: "strict",
      validationAction: "error",
    });
  } catch (error) {
    // A retry or a concurrent operator may already have created this collection.
    if (!(error instanceof MongoServerError && error.code === 48)) throw error;
  }
  await assertCollectionValidator(db, definition);
  await db.collection(definition.name).createIndexes(definition.indexes);
  await assertCollectionIndexes(db, definition);
}

export async function verifyDatabaseFoundation(db: Db, signal?: AbortSignal) {
  await assertTransactionTopology(db, signal);
  const options = { signal };
  const migration = await db
    .collection<MigrationRecord>(migrationCollection.name)
    .findOne(
      { _id: migrationId, migrationName, checksum, state: "completed" },
      options,
    );
  if (!migration || migration.checkpoint !== foundationCollections.length) {
    throw new DatabaseFoundationError(
      "MongoDB foundation migration is missing, incomplete, or has an unexpected checksum.",
    );
  }
  await Promise.all(
    definitions.map((definition) => verifyCollection(db, definition, signal)),
  );
}

export async function applyDatabaseFoundation(
  db: Db,
): Promise<"applied" | "already applied"> {
  await assertTransactionTopology(db);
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
        "The foundation migration identity or checksum differs from the recorded migration.",
      );
    }
    if (existing.state !== "completed") {
      throw new DatabaseFoundationError(
        "Another operator holds the foundation migration lease. Retry after it finishes or the lease expires.",
      );
    }
    await verifyDatabaseFoundation(db);
    return "already applied";
  }

  const fence = (now: Date) => ({
    ...key,
    state: "running" as const,
    "lease.token": token,
    "lease.until": { $gt: now },
  });
  try {
    if (claimed.checkpoint > foundationCollections.length) {
      throw new DatabaseFoundationError(
        "The foundation migration has an unknown checkpoint.",
      );
    }
    for (const [index, definition] of foundationCollections.entries()) {
      if (index < claimed.checkpoint) {
        await verifyCollection(db, definition);
      } else {
        await ensureCollection(db, definition);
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
          "The foundation migration lease expired. Retry setup.",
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
        "The foundation migration lease expired. Retry setup.",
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
          errorCode: "FOUNDATION_SETUP_FAILED",
        },
        $unset: { lease: "" },
      })
      .catch(() => {
        // Preserve the original failure if the database connection was lost.
      });
    throw error;
  }
}
