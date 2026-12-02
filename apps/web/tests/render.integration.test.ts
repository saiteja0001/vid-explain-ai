import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { createDatabaseClient } from "../src/db/connection.ts";
import { applyDatabaseFoundation } from "../src/db/foundation.ts";
import {
  applyGenerationSchema,
  applyRenderSchema,
} from "../src/jobs/migration.ts";
import {
  cancelGeneration,
  jobs,
  queueGeneration,
  readGeneration,
  transaction,
} from "../src/jobs/repository.ts";
import { reconcileGeneration } from "../src/jobs/worker.ts";
import { applyMediaSchema } from "../src/media/migration.ts";
import { type Asset, assets } from "../src/media/repository.ts";
import type { MediaStore } from "../src/media/storage.ts";
import {
  applyIdeaDraftSchema,
  applyIdeaSuggestionSchema,
  applyProjectSchema,
} from "../src/projects/migration.ts";
import { createProject, saveIdeaDraft } from "../src/projects/repository.ts";
import { type RenderConfig, renderSettings } from "../src/render/config.ts";
import { fitCaption } from "../src/render/caption-layout.ts";
import { localRender } from "../src/render/local.ts";
import { revealOpacity } from "../src/render/motion.ts";
import { compileSpeech } from "../src/render/timing.ts";
import { processRender } from "../src/render/worker.ts";
import type { Plan } from "../src/storyboards/contracts.ts";
import { applyStoryboardEditorSchema } from "../src/storyboards/editor-migration.ts";
import { applyStoryboardSchema } from "../src/storyboards/migration.ts";
import { insertStoryboard } from "../src/storyboards/repository.ts";
import { applyStoryboardVersionSchemas } from "../src/storyboards/version-migrations.ts";
import { approveStoryboard } from "../src/storyboards/versions.ts";
import { videoIdForJob } from "../src/videos/contracts.ts";
import { applyVideoSchema } from "../src/videos/migration.ts";
import {
  listVideos,
  readVideo,
  reviewVideo,
} from "../src/videos/repository.ts";
import { readCaptionReview, reviseVideo } from "../src/videos/revisions.ts";

const key = () => randomBytes(16).toString("hex");
const uri = process.env.MONGODB_TEST_URI;
const fixture = process.env.RENDER_TEST_MP3;
const browser = process.env.RENDER_BROWSER_EXECUTABLE;
const narration =
  "Hold two bar magnets near each other and notice whether they pull together or push apart. The first magnet has two poles, and the second does too. When the north pole of one magnet faces the south pole of the other, the magnets attract. Turn one magnet around and feel the push.";
const plan: Plan = {
  schemaVersion: 2,
  title: "How magnets interact",
  audience: "",
  learningObjective: "Predict magnetic attraction.",
  language: "en",
  voicePreset: "daniel-test",
  sources: [],
  scenes: ["intro", "example", "takeaway"].map((id, index) => ({
    id,
    title: ["Magnetic poles", "Try it", "Predict the result"][index],
    kicker: "",
    narration,
    pronunciation: [],
    events: [],
    sourceIds: [],
    visual: {
      component: "takeaway",
      version: 1,
      data: { labels: ["Opposite poles attract"] },
    },
  })),
};

test("reveal opacity follows the compiled frame range", () => {
  const reveal = { start: 12, end: 42 };
  assert.equal(revealOpacity(11, reveal), 0);
  assert.equal(revealOpacity(19, reveal), 8 / 30);
  assert.equal(revealOpacity(26, reveal), 0.5);
  assert.equal(revealOpacity(41, reveal), 1);
  assert.equal(revealOpacity(50, reveal), 1);
  assert.equal(revealOpacity(12, { start: 12, end: 13 }), 1);
});

test("an approved job renders once and promotes both verified assets", async () => {
  assert.ok(
    uri && fixture,
    "Set MONGODB_TEST_URI and RENDER_TEST_MP3 to the disposable render fixtures.",
  );
  const database = `videxplain_render_test_${key()}`;
  const client = createDatabaseClient({ uri, database });
  const db = client.db(database);
  const mp3 = await readFile(fixture);
  const ownerId = "render-fixture";
  const config = () => ({
    ...renderSettings,
    rendererVersion: "plan-v2-1" as const,
    voiceId: "f".repeat(20),
  });
  const objects = new Map<string, { asset: Asset; body: Uint8Array }>();
  let failCaptionUpload = false;
  const storage: MediaStore = {
    async putIfAbsent(asset, body) {
      if (failCaptionUpload && asset.kind === "captions")
        throw new Error("Fixture storage failure.");
      if (!objects.has(asset.objectKey))
        objects.set(asset.objectKey, { asset, body: Buffer.from(body) });
    },
    async read(objectKey) {
      const stored = objects.get(objectKey);
      if (!stored) return null;
      return {
        bytes: stored.asset.bytes,
        contentType: stored.asset.contentType,
        sha256: stored.asset.sha256,
        body: (async function* () {
          yield stored.body;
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
    await applyGenerationSchema(db);
    const before = await db
      .collection("schemaMigrations")
      .findOne({ migrationName: "012-generation-jobs" });
    assert.equal(await applyRenderSchema(db), "applied");
    assert.equal(await applyGenerationSchema(db), "already applied");
    assert.equal(await applyRenderSchema(db), "already applied");
    assert.equal(await applyVideoSchema(db), "applied");
    const after = await db
      .collection("schemaMigrations")
      .findOne({ migrationName: "012-generation-jobs" });
    assert.equal(after?.checksum, before?.checksum);
    const now = new Date();
    await db
      .collection<{ _id: string } & import("mongodb").Document>(
        "internalAccess",
      )
      .insertOne({
        _id: `ia_${key()}`,
        schemaVersion: 1,
        createdAt: now,
        updatedAt: now,
        normalizedEmail: "render@example.test",
        enabled: true,
        provisionedUserId: ownerId,
        provisioningState: "active",
        operatorRef: "fixture",
      });
    const created = await createProject(db, ownerId, plan.title, key());
    if (created.status !== 201) assert.fail("Fixture project missing.");
    const projectId = created.project._id;
    const scope = { ownerId, projectId };
    const draft = await saveIdeaDraft(db, ownerId, projectId, 1, {
      topic: plan.title,
    });
    const candidate = await transaction(db, (session) =>
      insertStoryboard(db, session, {
        ...scope,
        sourceDraftRevision: draft.revision,
        content: plan,
        wordCount: 159,
        plannerConfig: {
          provider: "gemini",
          model: "fixture",
          promptVersion: "fixture",
        },
        createdByJobId: `job_${key()}`,
      }),
    );
    const source = {
      storyboardId: candidate._id,
      expectedDraftRevision: draft.revision,
      expectedDraftHash: draft.contentHash,
      expectedContentHash: candidate.contentHash,
    };
    const approval = await approveStoryboard(db, scope, key(), {
      ...source,
      approve: true,
    });
    const input = {
      ...source,
      approvalId: approval.data.id,
      confirm: true as const,
    };
    await assert.rejects(queueGeneration(db, scope, key(), input, config), {
      code: "SPEECH_ACK_REQUIRED",
    });
    const confirmed = { ...input, acknowledgePossibleRepeat: true as const };
    const queued = await queueGeneration(db, scope, key(), confirmed, config);
    const signal = new AbortController().signal;
    assert.equal(
      await processRender(
        db,
        { storage, render: async () => assert.fail("Speech is required") },
        signal,
        queued.data.id,
      ),
      false,
    );
    assert.deepEqual(
      await readGeneration(db, ownerId, queued.data.id),
      queued.data,
    );
    let calls = 0;
    const speech = async (_settings: RenderConfig, text: string) => {
      calls += 1;
      const characters = [...text];
      return {
        audio_base64: mp3.toString("base64"),
        alignment: {
          characters,
          character_start_times_seconds: characters.map(
            (_, i) => (i * 20) / characters.length,
          ),
          character_end_times_seconds: characters.map(
            (_, i) => ((i + 1) * 20) / characters.length,
          ),
        },
      };
    };
    const start = performance.now();
    let verifiedVideo:
      | Awaited<ReturnType<ReturnType<typeof localRender>>>
      | undefined;
    await processRender(
      db,
      {
        storage,
        synthesize: speech,
        render: async (...args) => {
          verifiedVideo = await localRender(browser)(...args);
          return verifiedVideo;
        },
      },
      signal,
      queued.data.id,
    );
    const completed = await readGeneration(db, ownerId, queued.data.id);
    assert.equal(completed.state, "succeeded", JSON.stringify(completed));
    assert.ok(completed.output && verifiedVideo);
    assert.equal(calls, 3);
    const outputAssets = await assets(db)
      .find({ ...scope, state: "ready" })
      .toArray();
    assert.equal(outputAssets.length, 2);
    assert.ok(outputAssets.some((asset) => asset.contentType === "text/vtt"));
    if (process.env.RENDER_TEST_EXPORT)
      await writeFile(process.env.RENDER_TEST_EXPORT, verifiedVideo.video);
    const firstPage = await listVideos(db, scope);
    assert.equal(firstPage.data.length, 1);
    const version = firstPage.data[0];
    assert.equal(firstPage.project.selectedVideoId, version.id);
    assert.equal(version.outputAssetId, completed.output.videoAssetId);
    await assert.rejects(readVideo(db, "another-owner", version.id), {
      code: "NOT_FOUND",
    });
    const approveInput = {
      action: "approve" as const,
      expectedOutputHash: version.outputHash,
      expectedRenderSpecHash: version.renderSpecHash,
      approve: true as const,
    };
    await assert.rejects(
      reviewVideo(db, ownerId, version.id, key(), {
        ...approveInput,
        expectedOutputHash: "a".repeat(64),
      }),
      { code: "HASH_MISMATCH" },
    );
    const approveKey = key();
    const videoApproval = await reviewVideo(
      db,
      ownerId,
      version.id,
      approveKey,
      approveInput,
    );
    assert.deepEqual(
      await reviewVideo(db, ownerId, version.id, approveKey, approveInput),
      { ...videoApproval, replayed: true },
    );
    console.log(
      "Fixture render",
      Math.round((performance.now() - start) / 1000),
      "seconds,",
      verifiedVideo.video.length,
      "bytes,",
      verifiedVideo.durationSeconds,
      "seconds of video.",
    );

    await assert.rejects(queueGeneration(db, scope, key(), input, config), {
      code: "REPEAT_ACK_REQUIRED",
    });
    const unknown = await queueGeneration(db, scope, key(), confirmed, config);
    await processRender(
      db,
      {
        storage,
        synthesize: async () => {
          calls += 1;
          throw Error("Fixture response lost.");
        },
        render: async () => assert.fail("No render expected"),
      },
      signal,
      unknown.data.id,
    );
    assert.equal(
      (await readGeneration(db, ownerId, unknown.data.id)).errorCode,
      "PROVIDER_OUTCOME_UNKNOWN",
    );
    await processRender(
      db,
      {
        storage,
        synthesize: speech,
        render: async () => assert.fail("No render expected"),
      },
      signal,
      unknown.data.id,
    );
    assert.equal(calls, 4);
    assert.equal(
      await db
        .collection("speechStages")
        .countDocuments({ jobId: unknown.data.id }),
      1,
    );

    const incomplete = await queueGeneration(
      db,
      scope,
      key(),
      confirmed,
      config,
    );
    failCaptionUpload = true;
    const rendered = verifiedVideo;
    await processRender(
      db,
      { storage, synthesize: speech, render: async () => rendered },
      signal,
      incomplete.data.id,
    );
    assert.equal(
      (await readGeneration(db, ownerId, incomplete.data.id)).errorCode,
      "STORAGE_UNAVAILABLE",
    );
    assert.equal(await assets(db).countDocuments(scope), 2);
    assert.equal(
      await jobs(db).countDocuments({ ...scope, state: "succeeded" }),
      1,
    );

    failCaptionUpload = false;
    const nextJob = await queueGeneration(db, scope, key(), confirmed, config);
    await processRender(
      db,
      { storage, synthesize: speech, render: async () => rendered },
      signal,
      nextJob.data.id,
    );
    assert.equal(
      (await readGeneration(db, ownerId, nextJob.data.id)).state,
      "succeeded",
    );
    const latest = await listVideos(db, scope, 1);
    assert.equal(latest.data[0].approval, null);
    assert.equal(latest.project.selectedVideoId, version.id);
    assert.equal(latest.project.latestReadyVideoId, latest.data[0].id);
    assert.equal(
      (await listVideos(db, scope, 1, latest.page.nextCursor ?? undefined))
        .data[0].id,
      version.id,
    );
    await assert.rejects(
      reviewVideo(db, ownerId, latest.data[0].id, key(), {
        action: "select",
        expectedProjectRevision: latest.project.revision + 1,
      }),
      { code: "REVISION_CONFLICT" },
    );
    const selection = {
      action: "select" as const,
      expectedProjectRevision: latest.project.revision,
    };
    const selectionKey = key();
    const selected = await reviewVideo(
      db,
      ownerId,
      latest.data[0].id,
      selectionKey,
      selection,
    );
    assert.deepEqual(
      await reviewVideo(
        db,
        ownerId,
        latest.data[0].id,
        selectionKey,
        selection,
      ),
      { ...selected, replayed: true },
    );
    assert.equal(
      (await listVideos(db, scope)).project.selectedVideoId,
      latest.data[0].id,
    );
    assert.ok((await readVideo(db, ownerId, version.id)).approval);
    assert.equal(await applyVideoSchema(db), "already applied");

    const active = await queueGeneration(db, scope, key(), confirmed, config);
    const other = await createProject(
      db,
      ownerId,
      "Second render project",
      key(),
    );
    if (other.status !== 201) assert.fail("Second fixture project missing.");
    const competitorId = `job_${key()}`;
    const queuedRow = await jobs(db).findOne({ _id: active.data.id });
    assert.ok(queuedRow);
    await jobs(db).insertOne({
      ...queuedRow,
      _id: competitorId,
      projectId: other.project._id,
    });
    const enteredSpeech = Promise.withResolvers<void>();
    const releaseSpeech = Promise.withResolvers<void>();
    const competing = {
      storage,
      synthesize: async () => assert.fail("Competing speech must not start"),
      render: async () => assert.fail("Competing render must not start"),
    };
    const work = processRender(
      db,
      {
        ...competing,
        synthesize: async (...args) => {
          enteredSpeech.resolve();
          await releaseSpeech.promise;
          return speech(args[0], args[1]);
        },
      },
      signal,
      active.data.id,
    );
    try {
      await Promise.race([
        enteredSpeech.promise,
        work.then(() => assert.fail("Render stopped before starting speech.")),
      ]);
      const running = await readGeneration(db, ownerId, active.data.id);
      const cancellation = await cancelGeneration(
        db,
        ownerId,
        running.id,
        key(),
        running.revision,
      );
      assert.equal(cancellation.data.state, "cancel_requested");
      await reconcileGeneration(db);
      assert.equal(
        (await readGeneration(db, ownerId, running.id)).state,
        "cancel_requested",
      );
      assert.equal(
        await processRender(db, competing, signal, competitorId),
        false,
      );
      assert.equal(
        (await readGeneration(db, ownerId, competitorId)).state,
        "queued",
      );
    } finally {
      releaseSpeech.resolve();
      await work;
    }
    assert.equal(
      (await readGeneration(db, ownerId, active.data.id)).state,
      "cancelled",
    );
    assert.equal(
      await processRender(db, competing, signal, competitorId),
      true,
    );

    const abandoned = await queueGeneration(
      db,
      scope,
      key(),
      confirmed,
      config,
    );
    await jobs(db).updateOne(
      { _id: abandoned.data.id },
      { $set: { state: "running", leaseUntil: new Date(0) } },
    );
    await cancelGeneration(db, ownerId, abandoned.data.id, key(), 1);
    await reconcileGeneration(db);
    assert.equal(
      (await readGeneration(db, ownerId, abandoned.data.id)).state,
      "cancelled",
    );

    const unicodeScene = {
      ...plan.scenes[0],
      narration: `🧲 ${narration}`,
      events: [],
    };
    const unicode = await compileSpeech(
      unicodeScene,
      await speech(config(), unicodeScene.narration),
      30,
      "scene-0.mp3",
    );
    assert.equal(
      unicode.timed.captions[0].sourceEnd,
      [..."🧲 Hold two bar magnets"].length,
    );

    const openStorage = () => storage;
    const neverOpen = () => assert.fail("This request must not access storage");
    const reads = new EventEmitter();
    let startedReads = 0;
    const saved = await readCaptionReview(db, ownerId, version.id, () => ({
      ...storage,
      async read(objectKey, signal) {
        startedReads += 1;
        if (startedReads < plan.scenes.length)
          await once(reads, "all-started", { signal });
        else reads.emit("all-started");
        return storage.read(objectKey, signal);
      },
    }));
    assert.deepEqual(
      [...new Set(saved.groups.map((group) => group.sceneId))],
      plan.scenes.map((scene) => scene.id),
    );
    await assert.rejects(
      readCaptionReview(db, "another-owner", version.id, neverOpen),
      { code: "NOT_FOUND" },
    );
    const {
      originalText,
      displayText: _displayText,
      start: _start,
      end: _end,
      ...group
    } = saved.groups[0];
    const displayText = originalText.toUpperCase().replace(" ", "   ");
    const override = { ...group, displayText };
    const expectedRenderSpecHash = version.renderSpecHash;
    const renderInput = { expectedRenderSpecHash, overrides: [override] };
    await assert.rejects(
      reviseVideo(
        db,
        ownerId,
        version.id,
        key(),
        { expectedRenderSpecHash: "a".repeat(64) },
        neverOpen,
        true,
      ),
      { code: "SOURCE_CHANGED" },
    );
    await assert.rejects(
      reviseVideo(
        db,
        ownerId,
        version.id,
        key(),
        { expectedRenderSpecHash, overrides: [] },
        openStorage,
        true,
      ),
      { code: "NO_CHANGES" },
    );
    await assert.rejects(
      reviseVideo(
        db,
        ownerId,
        version.id,
        key(),
        {
          ...renderInput,
          overrides: [{ ...override, displayText: `${displayText} extra` }],
        },
        openStorage,
        true,
      ),
      { code: "CAPTION_MEANING_CHANGE" },
    );
    await assert.rejects(
      reviseVideo(
        db,
        ownerId,
        version.id,
        key(),
        {
          ...renderInput,
          overrides: [override, override],
        },
        openStorage,
        true,
      ),
      { code: "INVALID_SPAN" },
    );
    const revisionKey = key();
    const revision = await reviseVideo(
      db,
      ownerId,
      version.id,
      revisionKey,
      renderInput,
      openStorage,
      true,
    );
    assert.deepEqual(
      await reviseVideo(
        db,
        ownerId,
        version.id,
        revisionKey,
        renderInput,
        neverOpen,
        false,
      ),
      {
        ...revision,
        replayed: true,
      },
    );
    await assert.rejects(
      reviseVideo(
        db,
        ownerId,
        version.id,
        key(),
        { expectedRenderSpecHash },
        openStorage,
        true,
      ),
      { code: "PROJECT_BUSY" },
    );
    const speechCount = calls;
    await processRender(
      db,
      {
        storage,
        render: async (scenes, settings) => {
          assert.equal(settings.rendererVersion, "plan-v2-2");
          assert.equal(scenes[0].captions[0].text, displayText);
          assert.equal(scenes[0].captions[0].start, saved.groups[0].start);
          assert.equal(scenes[0].captions[0].end, saved.groups[0].end);
          return rendered;
        },
      },
      signal,
      revision.data.job.id,
    );
    const revisionResult = await readGeneration(
      db,
      ownerId,
      revision.data.job.id,
    );
    assert.equal(revisionResult.state, "succeeded");
    assert.ok(revisionResult.output);
    const captionAsset = await assets(db).findOne({
      _id: revisionResult.output.captionsAssetId,
    });
    assert.ok(captionAsset);
    assert.ok(
      Buffer.from(objects.get(captionAsset.objectKey)?.body ?? [])
        .toString()
        .includes(displayText),
    );
    const descendants = await listVideos(db, scope);
    const revised = descendants.data[0];
    assert.equal(revised.id, videoIdForJob(revision.data.job.id));
    assert.equal(revised.parentVideoId, version.id);
    assert.equal(revised.approval, null);
    assert.equal(descendants.project.selectedVideoId, latest.data[0].id);
    assert.ok((await readVideo(db, ownerId, version.id)).approval);
    const revisedCaptions = await readCaptionReview(
      db,
      ownerId,
      revised.id,
      openStorage,
    );
    assert.equal(revisedCaptions.groups[0].displayText, displayText);

    const regenerated = await reviseVideo(
      db,
      ownerId,
      revised.id,
      key(),
      { expectedRenderSpecHash: revised.renderSpecHash },
      openStorage,
      true,
    );
    const speechStage = await db
      .collection("speechStages")
      .findOne({ jobId: queued.data.id });
    assert.ok(speechStage);
    objects.delete(speechStage.objectKey);
    await processRender(
      db,
      {
        storage,
        render: async () => assert.fail("Missing speech must stop the job"),
      },
      signal,
      regenerated.data.job.id,
    );
    const missing = await readGeneration(db, ownerId, regenerated.data.job.id);
    assert.equal(missing.state, "needs_input");
    assert.equal(missing.errorCode, "SPEECH_RECOVERY_REQUIRED");
    assert.equal(calls, speechCount);
    assert.equal((await listVideos(db, scope)).data[0].id, revised.id);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});

test("caption layout retains interior spacing and refuses text that cannot fit", () => {
  const estimate = (text: string, size: number) => text.length * size;
  assert.deepEqual(fitCaption("hello   world", estimate, 320), {
    lines: ["hello   ", "world"],
    size: 40,
  });
  assert.throws(
    () => fitCaption("word".repeat(20), estimate, 200),
    /safe area/,
  );
});
