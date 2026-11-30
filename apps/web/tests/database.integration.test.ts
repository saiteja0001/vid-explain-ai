import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { type Document, MongoServerError } from "mongodb";
import { createDatabaseClient } from "../src/db/connection.ts";
import {
  applyDatabaseFoundation,
  verifyDatabaseFoundation,
} from "../src/db/foundation.ts";

function record(prefix: string) {
  const now = new Date();
  return {
    _id: `${prefix}_${randomBytes(16).toString("hex")}`,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function hasServerCode(code: number) {
  return (error: unknown) =>
    error instanceof MongoServerError && error.code === code;
}

test("foundation setup, recovery, indexes and transactions", async () => {
  const uri = process.env.MONGODB_TEST_URI;
  assert.ok(uri, "Set MONGODB_TEST_URI to a disposable MongoDB replica set.");
  const database = `videxplain_test_${randomBytes(12).toString("hex")}`;
  const client = createDatabaseClient({ uri, database });
  const db = client.db(database);
  try {
    await assert.rejects(verifyDatabaseFoundation(db), /migration is missing/);

    const attempts = await Promise.allSettled([
      applyDatabaseFoundation(db),
      applyDatabaseFoundation(db),
    ]);
    assert.equal(
      attempts.filter(
        (attempt) =>
          attempt.status === "fulfilled" && attempt.value === "applied",
      ).length,
      1,
    );
    for (const attempt of attempts) {
      if (attempt.status === "rejected") {
        assert.match(
          String(attempt.reason),
          /holds the foundation migration lease/,
        );
      }
    }
    await verifyDatabaseFoundation(db);

    const access = db.collection<Document & { _id: string }>("internalAccess");
    const accessFields = {
      enabled: false,
      provisioningState: "pending",
      operatorRef: "test-operator",
    };
    await access.insertMany([
      {
        ...record("acc"),
        ...accessFields,
        normalizedEmail: "first@example.test",
      },
      {
        ...record("acc"),
        ...accessFields,
        normalizedEmail: "second@example.test",
      },
    ]);
    await assert.rejects(
      access.insertOne({
        ...record("acc"),
        ...accessFields,
        normalizedEmail: "first@example.test",
      }),
      hasServerCode(11000),
    );
    await access.insertOne({
      ...record("acc"),
      ...accessFields,
      normalizedEmail: "linked@example.test",
      provisionedUserId: "user-fixture",
    });
    await assert.rejects(
      access.insertOne({
        ...record("acc"),
        ...accessFields,
        normalizedEmail: "duplicate-link@example.test",
        provisionedUserId: "user-fixture",
      }),
      hasServerCode(11000),
    );
    await assert.rejects(
      access.insertOne({
        ...record("acc"),
        ...accessFields,
        normalizedEmail: "unknown-field@example.test",
        unexpectedField: true,
      }),
      hasServerCode(121),
    );

    const preferences = db.collection<Document & { _id: string }>(
      "preferences",
    );
    const preferenceFields = {
      revision: 1,
      timezone: "Asia/Kolkata",
      defaultVoicePreset: "daniel-test",
    };
    await preferences.insertOne({
      ...record("pref"),
      ...preferenceFields,
      ownerId: "user-fixture",
    });
    await assert.rejects(
      preferences.insertOne({
        ...record("pref"),
        ...preferenceFields,
        ownerId: "user-fixture",
      }),
      hasServerCode(11000),
    );
    await assert.rejects(
      preferences.insertOne({
        ...record("pref"),
        ...preferenceFields,
        ownerId: "invalid-revision",
        revision: 1.5,
      }),
      hasServerCode(121),
    );

    const buckets = db.collection<Document & { _id: string }>(
      "rateLimitBuckets",
    );
    const windowStart = new Date();
    const bucketFields = {
      subjectHash: "a".repeat(64),
      action: "sign-in",
      windowStart,
      count: 0,
      expiresAt: new Date(windowStart.getTime() + 60_000),
    };
    await buckets.insertOne({ ...record("rate"), ...bucketFields });
    await assert.rejects(
      buckets.insertOne({ ...record("rate"), ...bucketFields }),
      hasServerCode(11000),
    );
    const expired = record("rate");
    await assert.rejects(
      buckets.insertOne({
        ...expired,
        ...bucketFields,
        expiresAt: expired.createdAt,
      }),
      hasServerCode(121),
    );

    const abort = new Error("abort test transaction");
    const transactionRecord = record("pref");
    await assert.rejects(
      client.withSession((session) =>
        session.withTransaction(async () => {
          await preferences.insertOne(
            {
              ...transactionRecord,
              ...preferenceFields,
              ownerId: "transaction-fixture",
            },
            { session },
          );
          throw abort;
        }),
      ),
      abort,
    );
    assert.equal(
      await preferences.findOne({ _id: transactionRecord._id }),
      null,
    );

    const ledger = db.collection("schemaMigrations");
    const migration = { migrationName: "001-foundation" };
    const recorded = await ledger.findOne(migration);
    assert.ok(recorded);
    assert.equal(await applyDatabaseFoundation(db), "already applied");
    await ledger.updateOne(migration, {
      $set: {
        state: "running",
        checkpoint: 1,
        lease: {
          token: randomBytes(16).toString("hex"),
          until: new Date(Date.now() + 60_000),
        },
      },
    });
    await assert.rejects(
      applyDatabaseFoundation(db),
      /holds the foundation migration lease/,
    );
    await ledger.updateOne(migration, { $set: { "lease.until": new Date(0) } });
    assert.equal(await applyDatabaseFoundation(db), "applied");
    await verifyDatabaseFoundation(db);
    assert.equal(await preferences.countDocuments(), 1);

    await ledger.updateOne(migration, { $set: { checksum: "0".repeat(64) } });
    await assert.rejects(applyDatabaseFoundation(db), /checksum differs/);
    await ledger.updateOne(migration, {
      $set: { checksum: recorded.checksum },
    });
    await access.dropIndex("access_user");
    await assert.rejects(verifyDatabaseFoundation(db), /Index access_user/);
    await assert.rejects(applyDatabaseFoundation(db), /Index access_user/);
  } finally {
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  }
});
