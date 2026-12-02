import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { parseByteRange } from "../../media-gateway/worker.ts";
import { createDatabaseClient } from "../src/db/connection.ts";
import { applyDatabaseFoundation } from "../src/db/foundation.ts";
import { applyMediaSchema } from "../src/media/migration.ts";
import { createR2MediaStore } from "../src/media/r2.ts";
import { assets, type Asset } from "../src/media/repository.ts";
import {
  type MediaObject,
  type MediaStore,
  storeMediaAsset,
} from "../src/media/storage.ts";
import {
  applyIdeaDraftSchema,
  applyIdeaSuggestionSchema,
  applyProjectSchema,
} from "../src/projects/migration.ts";
import { createProject } from "../src/projects/repository.ts";
import { applyStoryboardEditorSchema } from "../src/storyboards/editor-migration.ts";
import { applyStoryboardSchema } from "../src/storyboards/migration.ts";
import { applyStoryboardVersionSchemas } from "../src/storyboards/version-migrations.ts";

const digest = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

test("publishes private assets only after an exact streamed readback", async () => {
  const uri = process.env.MONGODB_TEST_URI;
  assert.ok(uri, "Set MONGODB_TEST_URI to a disposable MongoDB replica set.");
  const database = `videxplain_media_test_${randomBytes(12).toString("hex")}`;
  const client = createDatabaseClient({ uri, database });
  const db = client.db(database);
  const objects = new Map<string, { asset: Asset; bytes: Uint8Array }>();
  let writes = 0;
  let corrupted = true;
  const store: MediaStore = {
    async putIfAbsent(asset, body) {
      writes += 1;
      if (!objects.has(asset.objectKey))
        objects.set(asset.objectKey, { asset, bytes: new Uint8Array(body) });
    },
    async read(key) {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        bytes: entry.asset.bytes,
        contentType: entry.asset.contentType,
        sha256: entry.asset.sha256,
        body: (async function* () {
          yield corrupted
            ? new Uint8Array(entry.bytes.length)
            : entry.bytes.subarray(0, 2);
          if (!corrupted) yield entry.bytes.subarray(2);
        })(),
      };
    },
  };
  try {
    await applyDatabaseFoundation(db);
    await applyProjectSchema(db);
    await applyIdeaDraftSchema(db);
    await applyIdeaSuggestionSchema(db);
    await applyStoryboardSchema(db);
    await applyStoryboardEditorSchema(db);
    await applyStoryboardVersionSchemas(db);
    await applyMediaSchema(db);
    const ownerId = "producer-fixture";
    const created = await createProject(
      db,
      ownerId,
      "Media fixtures",
      randomBytes(16).toString("hex"),
    );
    if (created.status !== 201)
      assert.fail("The fixture project was not created.");
    const input = {
      ownerId,
      projectId: created.project._id,
      assetId: `ast_${randomBytes(16).toString("hex")}`,
      kind: "video" as const,
      contentType: "video/mp4" as const,
      producerFingerprint: digest("fixture input"),
    };
    const payload = Uint8Array.of(1, 2, 3, 4);
    await assert.rejects(storeMediaAsset(db, store, input, payload), {
      code: "STORAGE_UNAVAILABLE",
    });
    assert.equal(
      (await assets(db).findOne({ _id: input.assetId }))?.state,
      "staging",
    );
    corrupted = false;
    const ready = await storeMediaAsset(db, store, input, payload);
    assert.equal(ready.state, "ready");
    assert.equal(ready.sha256, digest(payload));
    assert.ok(ready.readyAt);
    const replay = await storeMediaAsset(db, store, input, payload);
    assert.equal(replay.readyAt?.getTime(), ready.readyAt.getTime());
    assert.equal(writes, 2);
    await assert.rejects(storeMediaAsset(db, store, input, Uint8Array.of(9)), {
      code: "ASSET_CONFLICT",
    });
    await assert.rejects(
      storeMediaAsset(
        db,
        store,
        { ...input, contentType: "text/vtt" },
        payload,
      ),
      { code: "INVALID_ASSET" },
    );
    const copyInput = {
      ...input,
      assetId: `ast_${randomBytes(16).toString("hex")}`,
    };
    const copying = storeMediaAsset(db, store, copyInput, payload);
    payload.fill(0);
    assert.equal((await copying).sha256, digest(Uint8Array.of(1, 2, 3, 4)));
  } finally {
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  }
});

test("R2 adapter uses conditional writes and reads the stored stream", async (t) => {
  const bytes = Uint8Array.of(1, 2, 3);
  const sha256 = digest(bytes);
  let stalledBody: Readable | undefined;
  const sent = t.mock.method(
    S3Client.prototype,
    "send",
    async (command: unknown) => {
      if (command instanceof PutObjectCommand) {
        assert.equal(command.input.Bucket, "fixture-bucket");
        assert.equal(command.input.IfNoneMatch, "*");
        assert.deepEqual(command.input.Metadata, { sha256 });
        throw Object.assign(new Error("Existing object"), {
          $metadata: { httpStatusCode: 412 },
        });
      }
      assert.ok(command instanceof GetObjectCommand);
      return {
        Body: stalledBody ?? Readable.from([bytes]),
        ContentLength: bytes.length,
        ContentType: "video/mp4",
        Metadata: { sha256 },
      };
    },
  );
  const store = createR2MediaStore({
    NODE_ENV: "test",
    R2_ACCOUNT_ID: "a".repeat(32),
    R2_BUCKET_NAME: "fixture-bucket",
    R2_ACCESS_KEY_ID: "fixture-access",
    R2_SECRET_ACCESS_KEY: "fixture-secret",
  });
  const asset = {
    objectKey: "fixture-key",
    bytes: bytes.length,
    sha256,
    contentType: "video/mp4",
  } as Asset;
  await store.putIfAbsent(asset, bytes);
  const stored: MediaObject | null = await store.read(asset.objectKey);
  assert.ok(stored);
  assert.equal(stored.sha256, sha256);
  const chunks = [];
  for await (const chunk of stored.body) chunks.push(chunk);
  assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes));

  stalledBody = new Readable({ read() {} });
  const stop = new AbortController();
  const stalled = await store.read(asset.objectKey, stop.signal);
  assert.ok(stalled);
  const interrupted = assert.rejects(
    stalled.body[Symbol.asyncIterator]().next(),
    { name: "AbortError" },
  );
  stop.abort();
  await interrupted;
  assert.equal(stalledBody.destroyed, true);
  assert.equal(sent.mock.callCount(), 3);
});

test("normalizes one range and rejects malformed or impossible requests", () => {
  assert.deepEqual(parseByteRange("bytes=2-", 8), { offset: 2, length: 6 });
  assert.deepEqual(parseByteRange("bytes=-20", 8), { offset: 0, length: 8 });
  assert.deepEqual(parseByteRange("bytes=2-999999999999999999999", 8), {
    offset: 2,
    length: 6,
  });
  for (const range of [
    "bytes=-0",
    "bytes=8-",
    "bytes=2-1",
    "bytes=1-2,3-4",
    "items=1-2",
  ])
    assert.equal(parseByteRange(range, 8), null);
});
