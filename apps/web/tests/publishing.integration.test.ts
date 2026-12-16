import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import { type Document, MongoClient } from "mongodb";
import { applyDatabaseFoundation } from "../src/db/foundation.ts";
import { instagramConnectionConfig } from "../src/instagram/config.ts";
import { applyInstagramSchema } from "../src/instagram/migration.ts";
import {
  beginConnection,
  claimConnection,
  disconnectInstagram,
  finishConnection,
  readConnection,
} from "../src/instagram/repository.ts";
import {
  applyGenerationSchema,
  applyRenderSchema,
} from "../src/jobs/migration.ts";
import { applyMediaSchema } from "../src/media/migration.ts";
import { assets, authorizeMediaGrant } from "../src/media/repository.ts";
import { describeMediaAsset } from "../src/media/storage.ts";
import {
  applyIdeaDraftSchema,
  applyIdeaSuggestionSchema,
  applyProjectSchema,
} from "../src/projects/migration.ts";
import {
  base,
  createProject,
  getProject,
  hash,
  listProjects,
} from "../src/projects/repository.ts";
import {
  publishingConfig,
  publishingRequestConfig,
} from "../src/publishing/config.ts";
import { createInput } from "../src/publishing/contracts.ts";
import {
  applyPublishingSchema,
  applySchedulingSchema,
  verifyPublishingSchema,
  verifySchedulingSchema,
} from "../src/publishing/migration.ts";
import { instagramPublisher } from "../src/publishing/provider.ts";
import { authenticatePublishTick } from "../src/publishing/scheduler-auth.ts";
import {
  changeIntent,
  createIntent,
  listIntents,
  readIntent,
  replaceIntent,
} from "../src/publishing/repository.ts";
import {
  scheduleChoices,
  validateSchedule,
} from "../src/publishing/schedule.ts";
import {
  authorizePublishGrant,
  grants,
  intents,
} from "../src/publishing/store.ts";
import {
  runPublishBatch,
  runPublishTick,
} from "../src/publishing/worker.ts";
import { applyStoryboardEditorSchema } from "../src/storyboards/editor-migration.ts";
import { applyStoryboardSchema } from "../src/storyboards/migration.ts";
import { applyStoryboardVersionSchemas } from "../src/storyboards/version-migrations.ts";
import { applyVideoSchema } from "../src/videos/migration.ts";
import { reviewVideo } from "../src/videos/repository.ts";

const env = {
  INSTAGRAM_APP_ID: "1234",
  INSTAGRAM_APP_SECRET: "fixture-app-secret",
  INSTAGRAM_TOKEN_KEY: randomBytes(32).toString("hex"),
  INSTAGRAM_PUBLISH_ENABLED: "1",
  INSTAGRAM_PUBLISH_SCHEDULER_SECRET: randomBytes(32).toString("hex"),
  MEDIA_GATEWAY_URL: "https://media.example.test",
  MEDIA_SERVICE_SECRET: randomBytes(32).toString("hex"),
};
const config = publishingConfig("https://studio.example.test", env);
assert.ok(config);
const setup = config;
const token = "fixture-instagram-token";

test("additional Studio hosts can queue publications without running a publisher", () => {
  const local = "http://localhost:3002";
  const studio = "https://studio.example.test";
  const submitter = {
    ...env,
    INSTAGRAM_PUBLISH_STUDIO_ORIGIN: studio,
    MEDIA_GATEWAY_URL: "http://127.0.0.1:8787",
    INSTAGRAM_PUBLISH_SCHEDULER_SECRET: "",
  };
  const request = publishingRequestConfig(local, submitter);
  assert.equal(request?.studioOrigin, studio);
  assert.equal(request?.instagram.redirect, `${studio}/api/instagram/callback`);
  const httpsSubmitter = "https://secondary.example.test";
  assert.equal(instagramConnectionConfig(httpsSubmitter, submitter), null);
  assert.equal(
    publishingRequestConfig(httpsSubmitter, submitter)?.studioOrigin,
    studio,
  );
  assert.equal(instagramConnectionConfig(studio, env)?.redirect, request?.instagram.redirect);
  assert.equal(publishingConfig(local, submitter), null);
  assert.equal(
    publishingConfig(local, {
      ...submitter,
      MEDIA_GATEWAY_URL: env.MEDIA_GATEWAY_URL,
      INSTAGRAM_PUBLISH_SCHEDULER_SECRET: env.INSTAGRAM_PUBLISH_SCHEDULER_SECRET,
    }),
    null,
  );
  assert.equal(
    publishingRequestConfig(local, {
      ...submitter,
      INSTAGRAM_PUBLISH_ENABLED: "0",
    }),
    null,
  );
  assert.equal(
    publishingRequestConfig(local, {
      ...submitter,
      INSTAGRAM_PUBLISH_STUDIO_ORIGIN: "http://localhost:3003",
    }),
    null,
  );
  assert.equal(
    publishingRequestConfig(local, {
      ...submitter,
      INSTAGRAM_REDIRECT_URI: "https://wrong.example.test/api/instagram/callback",
    }),
    null,
  );
});

test("Cloud Scheduler tokens are bound to the dedicated identity and tick URL", async () => {
  const origin = "https://studio.example.test";
  const audience = `${origin}/api/internal/publish-tick`;
  const config = publishingConfig(origin, {
    ...env,
    INSTAGRAM_PUBLISH_SCHEDULER_SECRET: "",
    INSTAGRAM_PUBLISH_SCHEDULER_SUBJECT: "987654321",
  });
  assert.ok(config);
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const keys = async () => publicKey;
  const sign = (sub: string, aud: string, expires = "1m") =>
    new SignJWT({})
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer("https://accounts.google.com")
      .setSubject(sub)
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime(expires)
      .sign(privateKey);
  for (const [token, expected] of [
    [await sign("987654321", audience), true],
    [await sign("123456789", audience), false],
    [await sign("987654321", origin), false],
    [await sign("987654321", audience, "-1m"), false],
  ] as const) {
    assert.equal(
      await authenticatePublishTick(`Bearer ${token}`, config, audience, keys),
      expected,
    );
  }
  assert.equal(
    await authenticatePublishTick(`Bearer ${setup.secret}`, setup, audience),
    true,
  );
});

test("the Unified Login publisher sends Reels through the Facebook Graph API", async () => {
  const config = { ...setup.instagram, configurationId: "4321" };
  const publisher = instagramPublisher(config, async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://graph.facebook.com");
    assert.equal(url.pathname, `/${config.version}/123456/media`);
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      `Bearer ${token}`,
    );
    assert.ok(init?.body instanceof URLSearchParams);
    assert.equal(init.body.get("media_type"), "REELS");
    return Response.json({ id: "654321" });
  });
  assert.equal(
    await publisher.create(
      "123456",
      token,
      "https://media.example.test/fixture.mp4",
      "Fixture",
    ),
    "654321",
  );
});

test("publishing is opt-in and accepts only the exact immediate approval payload", () => {
  const origin = "https://studio.example.test";
  assert.equal(
    publishingConfig(origin, { ...env, INSTAGRAM_PUBLISH_ENABLED: "0" }),
    null,
  );
  assert.equal(
    publishingConfig(origin, {
      ...env,
      INSTAGRAM_PUBLISH_SCHEDULER_SECRET: env.MEDIA_SERVICE_SECRET,
    }),
    null,
  );
  assert.equal(
    publishingConfig(origin, {
      ...env,
      MEDIA_GATEWAY_URL: "http://localhost:4444",
    }),
    null,
  );
  const approval = {
    projectId: base("prj", "owner", new Date())._id,
    mode: "now",
    confirm: true,
    payload: {
      videoId: base("vid", "owner", new Date())._id,
      videoApprovalId: base("apr", "owner", new Date())._id,
      expectedOutputHash: hash("sample"),
      destination: {
        connectionId: base("igc", "owner", new Date())._id,
        instagramUserId: "1234",
        destinationEpoch: 1,
      },
      caption: "📽".repeat(2200),
    },
  };
  assert.equal(createInput.safeParse(approval).success, true);
  assert.equal(
    createInput.safeParse({ ...approval, mode: "schedule" }).success,
    false,
  );
  assert.equal(
    createInput.safeParse({ ...approval, confirm: false }).success,
    false,
  );
  assert.equal(
    createInput.safeParse({
      ...approval,
      payload: { ...approval.payload, caption: "📽".repeat(2201) },
    }).success,
    false,
  );
});

test("wall times validate calendar dates, DST folds and gaps, and the five-minute boundary", () => {
  const eastern = "America/New_York";
  const india = "Asia/Kolkata";
  assert.equal(scheduleChoices("2027-02-29T12:00", india), null);
  assert.equal(scheduleChoices("2027-03-01T24:00", india), null);
  assert.equal(scheduleChoices("2027-03-01T12:00", "Not/A_Zone"), null);
  assert.deepEqual(scheduleChoices("2027-03-14T02:30", eastern), []);
  const fold = scheduleChoices("2027-11-07T01:30", eastern);
  assert.deepEqual(
    fold?.map(({ utcOffset, utc }) => [utcOffset, utc.toISOString()]),
    [
      ["-04:00", "2027-11-07T05:30:00.000Z"],
      ["-05:00", "2027-11-07T06:30:00.000Z"],
    ],
  );
  const lordHowe = scheduleChoices(
    "2027-04-04T01:45",
    "Australia/Lord_Howe",
  );
  assert.deepEqual(
    lordHowe?.map(({ utcOffset }) => utcOffset),
    ["+11:00", "+10:30"],
  );
  assert.throws(
    () =>
      validateSchedule(
        { localTime: "2027-11-07T01:30", timezone: eastern },
        new Date("2027-11-07T00:00:00Z"),
      ),
    { code: "AMBIGUOUS_LOCAL_TIME" },
  );
  const noon = {
    localTime: "2027-03-01T12:00",
    timezone: india,
    utcOffset: "+05:30",
  };
  const boundary = new Date("2027-03-01T06:25:00Z");
  assert.equal(
    validateSchedule(noon, boundary).utc.toISOString(),
    "2027-03-01T06:30:00.000Z",
  );
  assert.throws(
    () => validateSchedule(noon, new Date(boundary.getTime() + 1)),
    { code: "INVALID_SCHEDULE" },
  );
  assert.throws(
    () => validateSchedule({ ...noon, utcOffset: "+05:00" }, boundary),
    { code: "INVALID_UTC_OFFSET" },
  );
});

test("reviewed publishing survives concurrent commands, credential changes and uncertain delivery", async () => {
  const uri = process.env.MONGODB_TEST_URI;
  assert.ok(uri, "Set MONGODB_TEST_URI to a disposable replica set.");
  const client = new MongoClient(uri);
  const db = client.db(
    `videxplain_publish_test_${randomBytes(10).toString("hex")}`,
  );
  const owner = "publishing-fixture-owner";
  const other = "publishing-fixture-other";
  const now = new Date();
  const sessionId = "publish-fixture-session";

  async function claimReconnect() {
    const flow = await beginConnection(db, owner, sessionId, setup.instagram);
    const state = await claimConnection(
      db,
      owner,
      sessionId,
      setup.instagram,
      flow.nonce,
    );
    assert.ok(state);
    return state;
  }

  async function connect(id = "123456", username = "test_creator") {
    assert.equal(
      await finishConnection(db, await claimReconnect(), setup.instagram, {
        account: { id, username, type: "CREATOR" },
        token,
        expiresAt: new Date(Date.now() + 2 * 86_400_000),
      }),
      true,
    );
    const connection = await readConnection(
      db,
      owner,
      setup.instagram,
      true,
    );
    assert.ok(connection?.publishingAvailable && connection.account);
    return {
      connectionId: connection.id,
      instagramUserId: connection.account.id,
      destinationEpoch: connection.destinationEpoch,
    };
  }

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
    await applyRenderSchema(db);
    await applyVideoSchema(db);
    await applyInstagramSchema(db);
    assert.equal(await applyPublishingSchema(db), "applied");
    const legacy = {
      ...base("pub", "legacy-owner", now),
      projectId: base("prj", owner, now)._id,
      videoId: base("vid", owner, now)._id,
      title: "Legacy immediate",
      videoApprovalId: base("apr", owner, now)._id,
      assetId: base("ast", owner, now)._id,
      assetHash: hash("legacy-mp4"),
      outputHash: hash("legacy-output"),
      renderSpecHash: hash("legacy-render"),
      connectionId: base("igc", owner, now)._id,
      instagramUserId: "987",
      appId: "1234",
      destinationEpoch: 1,
      usernameAtApproval: "legacy_owner",
      caption: "",
      state: "cancelled" as const,
      revision: 2,
      attempt: 1,
      polls: 0,
      nextRunAt: now,
      deadlineAt: new Date(now.getTime() + 900_000),
    };
    await intents(db).insertOne(legacy);
    assert.equal(await applySchedulingSchema(db), "applied");
    assert.equal(await applyPublishingSchema(db), "already applied");
    assert.equal(await applySchedulingSchema(db), "already applied");
    await verifyPublishingSchema(db);
    await verifySchedulingSchema(db);
    assert.deepEqual(
      await intents(db).findOne({ _id: legacy._id }),
      legacy,
    );
    await assert.rejects(
      intents(db).updateOne(
        { _id: legacy._id },
        { $set: { state: "scheduled" } },
      ),
      { code: 121 },
    );

    for (const ownerId of [owner, other]) {
      const { _id, createdAt, updatedAt, schemaVersion } = base(
        "int",
        ownerId,
        now,
      );
      await db
        .collection<Document & { _id: string }>("internalAccess")
        .insertOne({
          _id,
          createdAt,
          updatedAt,
          schemaVersion,
          normalizedEmail: `${ownerId}@example.test`,
          enabled: true,
          provisionedUserId: ownerId,
          provisioningState: "active",
          operatorRef: "integration-test",
        });
    }
    const project = await createProject(
      db,
      owner,
      "Publish fixtures",
      randomUUID(),
    );
    assert.equal(project.status, 201);
    const projectId = project.project._id;

    async function approveVideo(destination = originalDestination) {
      const renderSpecHash = hash(`render-${randomUUID()}`);
      const media = {
        ownerId: owner,
        projectId,
        producerFingerprint: renderSpecHash,
      };
      const video = describeMediaAsset(
        {
          ...media,
          assetId: base("ast", owner, now)._id,
          kind: "video",
          contentType: "video/mp4",
        },
        Buffer.from("fixture mp4 bytes"),
      );
      const captions = describeMediaAsset(
        {
          ...media,
          assetId: base("ast", owner, now)._id,
          kind: "captions",
          contentType: "text/vtt",
        },
        Buffer.from("WEBVTT\n"),
      );
      await assets(db).insertMany([
        { ...video, state: "ready", readyAt: now },
        { ...captions, state: "ready", readyAt: now },
      ]);
      const version = base("vid", owner, now);
      const outputHash = hash(
        JSON.stringify([video.sha256, captions.sha256]),
      );
      await db.collection<Document & { _id: string }>("videos").insertOne({
        ...version,
        projectId,
        jobId: base("job", owner, now)._id,
        storyboardId: base("stb", owner, now)._id,
        storyApprovalId: base("apr", owner, now)._id,
        title: "Exact approved video",
        renderSpec: {},
        renderSpecHash,
        outputHash,
        outputAssetId: video._id,
        captionsAssetId: captions._id,
        durationSeconds: 65,
      });
      const approved = await reviewVideo(
        db,
        owner,
        version._id,
        randomUUID(),
        {
          action: "approve",
          expectedOutputHash: outputHash,
          expectedRenderSpecHash: renderSpecHash,
          approve: true,
        },
      );
      assert.ok("id" in approved.data);
      return createInput.parse({
        projectId,
        mode: "now",
        confirm: true,
        payload: {
          videoId: version._id,
          videoApprovalId: approved.data.id,
          expectedOutputHash: outputHash,
          destination,
          caption: "Fixture caption\nSecond line",
        },
      });
    }
    const originalDestination = await connect();
    const first = await approveVideo();
    await assert.rejects(
      createIntent(db, owner, randomUUID(), first, null),
      {
        code: "PUBLISHING_DISABLED",
      },
    );
    await assert.rejects(
      createIntent(db, other, randomUUID(), first, setup),
      {
        status: 404,
      },
    );
    await assert.rejects(
      createIntent(
        db,
        owner,
        randomUUID(),
        {
          ...first,
          payload: { ...first.payload, expectedOutputHash: hash("stale") },
        },
        setup,
      ),
      { code: "VIDEO_NOT_APPROVED" },
    );

    const key = randomUUID();
    const created = await Promise.all([
      createIntent(db, owner, key, first, setup),
      createIntent(db, owner, key, first, setup),
    ]);
    const id = created[0].data.id;
    assert.equal(created[1].data.id, id);
    assert.equal(created.filter((row) => row.replayed).length, 1);
    await assert.rejects(
      createIntent(db, owner, randomUUID(), first, setup),
      {
        code: "PUBLICATION_EXISTS",
      },
    );
    await assert.rejects(
      createIntent(
        db,
        owner,
        key,
        {
          ...first,
          payload: { ...first.payload, caption: "changed" },
        },
        setup,
      ),
      { code: "IDEMPOTENCY_KEY_REUSED" },
    );
    await assert.rejects(readIntent(db, other, id), { status: 404 });
    await assert.rejects(listIntents(db, other, projectId, { limit: 10 }), {
      status: 404,
    });

    let tickTime = Date.now();
    let attempts = 0;
    let ingest = "";
    let reply = "published";
    let status = "FINISHED";
    let expiredGrantChecked = false;
    let container = 10;
    const provider = instagramPublisher(
      setup.instagram,
      async (input, init) => {
        const url = new URL(String(input));
        assert.equal(url.origin, "https://graph.instagram.com");
        assert.equal(
          new Headers(init?.headers).get("authorization"),
          `Bearer ${token}`,
        );
        if (url.pathname.endsWith("/media")) {
          assert.ok(init?.body instanceof URLSearchParams);
          assert.equal(init.body.get("media_type"), "REELS");
          assert.equal(init.body.get("caption"), first.payload.caption);
          const media = new URL(init.body.get("video_url") ?? "");
          assert.equal(media.origin, setup.gateway);
          ingest = media.pathname.split("/").at(-1) ?? "";
          assert.equal(
            (await authorizePublishGrant(db, ingest))?.contentType,
            "video/mp4",
          );
          assert.equal(await authorizeMediaGrant(db, ingest), null);
          if (!expiredGrantChecked) {
            await grants(db).updateOne(
              { tokenHash: hash(ingest) },
              { $set: { expiresAt: new Date(Date.now() - 1000) } },
            );
            assert.equal(await authorizePublishGrant(db, ingest), null);
            expiredGrantChecked = true;
          }
          if (reply === "revoked")
            return Response.json({ error: { code: 190 } }, { status: 400 });
          return Response.json({ id: String(container++) });
        }
        if (url.pathname.endsWith("/media_publish")) {
          attempts++;
          assert.ok(
            await intents(db).findOne({
              ownerId: owner,
              state: "submitting",
            }),
          );
          assert.ok(init?.body instanceof URLSearchParams);
          assert.match(init.body.get("creation_id") ?? "", /^\d+$/);
          if (reply === "unknown")
            throw new Error("fixture provider response lost");
          return Response.json({ id: "98765" });
        }
        if (url.searchParams.get("fields") === "status_code")
          return Response.json({ status_code: status });
        assert.equal(url.searchParams.get("fields"), "permalink");
        return Response.json({
          permalink: "https://www.instagram.com/reel/fixture/",
        });
      },
    );
    const tick = () =>
      runPublishTick(db, setup, provider, () => new Date(tickTime));
    const minute = () => {
      tickTime += 61_000;
    };

    assert.equal(
      await runPublishTick(db, setup, provider, () => new Date(tickTime), "pub_missing"),
      false,
    );
    assert.equal((await readIntent(db, owner, id)).state, "queued");
    await runPublishTick(db, setup, provider, () => new Date(tickTime), id);
    assert.equal(expiredGrantChecked, true);
    assert.equal((await readIntent(db, owner, id)).state, "processing");
    minute();
    await tick();
    await Promise.all([tick(), tick(), tick()]);
    assert.equal(attempts, 1);
    const published = await readIntent(db, owner, id);
    assert.equal(published.state, "published");
    assert.equal(
      published.permalink,
      "https://www.instagram.com/reel/fixture/",
    );
    assert.equal(
      (await getProject(db, owner, projectId)).flags.published,
      true,
    );
    assert.equal(await authorizePublishGrant(db, ingest), null);
    assert.equal(
      (await createIntent(db, owner, key, first, null)).data.state,
      "published",
    );

    const uncertain = await createIntent(
      db,
      owner,
      randomUUID(),
      await approveVideo(),
      setup,
    );
    const nextId = uncertain.data.id;
    reply = "unknown";
    await tick();
    minute();
    await tick();
    await tick();
    assert.equal(attempts, 2);
    const unknown = await readIntent(db, owner, nextId);
    assert.equal(unknown.state, "outcome_unknown");
    assert.deepEqual(unknown.actions, {
      cancel: false,
      retry: false,
      edit: false,
    });
    await assert.rejects(
      changeIntent(
        db,
        owner,
        nextId,
        randomUUID(),
        "retry",
        unknown.revision,
        setup,
      ),
      { code: "INTENT_NOT_RETRYABLE" },
    );
    let connection = await readConnection(db, owner);
    assert.ok(connection);
    const disconnected = await disconnectInstagram(
      db,
      owner,
      randomUUID(),
      connection.revision,
    );
    assert.equal(disconnected.data.reconciliationPending, true);
    assert.ok((await intents(db).findOne({ _id: nextId }))?.encryptedToken);
    status = "PUBLISHED";
    minute();
    await tick();
    assert.equal(attempts, 2);
    assert.equal((await readIntent(db, owner, nextId)).state, "published");
    assert.equal(
      (await intents(db).findOne({ _id: nextId }))?.encryptedToken,
      undefined,
    );

    const renewed = await connect();
    const revocable = await createIntent(
      db,
      owner,
      randomUUID(),
      await approveVideo(renewed),
      setup,
    );
    reply = "revoked";
    await tick();
    const paused = await readIntent(db, owner, revocable.data.id);
    assert.equal(paused.state, "paused_auth");
    assert.equal(await authorizePublishGrant(db, ingest), null);
    await connect("55555", "different_creator");
    await assert.rejects(
      changeIntent(
        db,
        owner,
        paused.id,
        randomUUID(),
        "retry",
        paused.revision,
        setup,
      ),
      { code: "DESTINATION_CHANGED" },
    );
    await connect();
    const retried = await changeIntent(
      db,
      owner,
      paused.id,
      randomUUID(),
      "retry",
      paused.revision,
      setup,
    );
    assert.equal(retried.data.state, "queued");
    connection = await readConnection(db, owner);
    assert.ok(connection);
    const pausedOnDisconnect = await disconnectInstagram(
      db,
      owner,
      randomUUID(),
      connection.revision,
    );
    assert.equal(pausedOnDisconnect.data.pausedIntentCount, 1);
    const stopped = await readIntent(db, owner, paused.id);
    assert.equal(stopped.state, "paused_auth");
    await changeIntent(
      db,
      owner,
      stopped.id,
      randomUUID(),
      "cancel",
      stopped.revision,
      null,
    );
    assert.equal(
      (await getProject(db, owner, projectId)).flags.needsAttention,
      false,
    );

    const view = await listIntents(db, owner, projectId, { limit: 1 });
    assert.ok(view.page.nextCursor);
    const more = await listIntents(db, owner, projectId, {
      limit: 2,
      cursor: view.page.nextCursor,
    });
    assert.equal(more.data.length, 2);
    assert.ok(more.data.every((row) => row.id !== view.data[0].id));
    assert.ok(!JSON.stringify(more).includes(token));

    const batchDestination = await connect();
    reply = "published";
    status = "FINISHED";
    const batch = () =>
      runPublishBatch(db, setup, provider, () => new Date(tickTime));
    const queuedIds = [];
    for (let index = 0; index < 9; index += 1) {
      const publication = await createIntent(
        db,
        owner,
        randomUUID(),
        await approveVideo(batchDestination),
        setup,
      );
      queuedIds.push(publication.data.id);
    }
    const backlog = { _id: { $in: queuedIds } };
    assert.equal(await batch(), true);
    assert.equal(
      await intents(db).countDocuments({ ...backlog, state: "processing" }),
      8,
    );
    assert.equal(await batch(), true);
    assert.equal(await batch(), false);

    minute();
    const previousAttempts = attempts;
    for (let tick = 0; tick < 3; tick += 1) {
      assert.equal(await batch(), true);
      minute();
    }
    assert.equal(await batch(), false);
    assert.equal(attempts - previousAttempts, queuedIds.length);
    assert.equal(
      await intents(db).countDocuments({ ...backlog, state: "published" }),
      queuedIds.length,
    );

    const scheduledAt = (minutes: number) =>
      new Date(Date.now() + minutes * 60_000).toISOString().slice(0, 16);
    const makeSchedule = (
      input: Awaited<ReturnType<typeof approveVideo>>,
      time: string,
    ) =>
      createInput.parse({
        ...input,
        mode: "schedule",
        schedule: { localTime: time, timezone: "UTC", utcOffset: "+00:00" },
      });
    const firstSchedule = makeSchedule(
      await approveVideo(batchDestination),
      scheduledAt(12),
    );
    const secondSchedule = makeSchedule(
      await approveVideo(batchDestination),
      scheduledAt(27),
    );
    const submittingStudio = publishingRequestConfig("http://localhost:3002", {
      ...env,
      INSTAGRAM_PUBLISH_STUDIO_ORIGIN: "https://studio.example.test",
      MEDIA_GATEWAY_URL: "http://127.0.0.1:8787",
      INSTAGRAM_PUBLISH_SCHEDULER_SECRET: "",
    });
    assert.ok(submittingStudio);
    const firstKey = randomUUID();
    const pair = await Promise.all([
      createIntent(db, owner, firstKey, firstSchedule, submittingStudio),
      createIntent(db, owner, firstKey, firstSchedule, submittingStudio),
    ]);
    const scheduled = pair[0].data;
    assert.equal(scheduled.state, "scheduled");
    assert.equal(pair[1].data.id, scheduled.id);
    assert.equal(pair.filter((result) => result.replayed).length, 1);
    const late = (
      await createIntent(db, owner, randomUUID(), secondSchedule, setup)
    ).data;

    const reconnectReceipt = await claimReconnect();
    await db
      .collection<{ _id: string; expiresAt: Date }>("oauthStates")
      .updateOne(
        { _id: reconnectReceipt._id },
        { $set: { expiresAt: new Date(Date.now() - 1_000) } },
      );
    assert.equal(
      await finishConnection(db, reconnectReceipt, setup.instagram, {
        account: { id: "654321", username: "replacement", type: "CREATOR" },
        token,
        expiresAt: new Date(Date.now() + 86_400_000),
      }),
      false,
    );
    assert.deepEqual(await readIntent(db, owner, scheduled.id), scheduled);
    assert.deepEqual(await readIntent(db, owner, late.id), late);

    const upcoming = () =>
      listProjects(db, owner, "fixture-secret", {
        filter: "scheduled",
        limit: 20,
      });
    assert.equal(
      (await upcoming()).data[0].nextSchedule?.intentId,
      scheduled.id,
    );
    assert.equal(
      (
        await listProjects(db, other, "fixture-secret", {
          filter: "scheduled",
          limit: 20,
        })
      ).data.length,
      0,
    );
    const beforeScheduledContainers = container;
    assert.equal(await tick(), false);
    assert.equal(container, beforeScheduledContainers);

    const renewedAsset = await approveVideo(batchDestination);
    const replacement = {
      ...makeSchedule(renewedAsset, scheduledAt(17)),
      expectedRevision: scheduled.revision,
    };
    await assert.rejects(
      replaceIntent(
        db,
        owner,
        scheduled.id,
        randomUUID(),
        {
          ...secondSchedule,
          expectedRevision: scheduled.revision,
        },
        setup,
      ),
      { code: "PUBLICATION_EXISTS" },
    );
    const replaceKey = randomUUID();
    const replaced = (
      await replaceIntent(
        db,
        owner,
        scheduled.id,
        replaceKey,
        replacement,
        submittingStudio,
      )
    ).data;
    assert.equal(replaced.videoId, renewedAsset.payload.videoId);
    assert.equal(replaced.id, scheduled.id);
    assert.equal(
      (
        await replaceIntent(
          db,
          owner,
          scheduled.id,
          replaceKey,
          replacement,
          null,
        )
      ).replayed,
      true,
    );
    await assert.rejects(
      replaceIntent(
        db,
        owner,
        scheduled.id,
        randomUUID(),
        replacement,
        setup,
      ),
      { code: "REVISION_CONFLICT" },
    );
    const approvals = await db
      .collection("publishRevisions")
      .find({ intentId: scheduled.id })
      .sort({ revision: 1 })
      .toArray();
    assert.deepEqual(
      approvals.map((item) => item.videoId),
      [scheduled.videoId, replaced.videoId],
    );
    assert.equal(
      (await upcoming()).data[0].nextSchedule?.utc,
      replaced.schedule?.utc,
    );

    connection = await readConnection(db, owner);
    assert.ok(connection);
    assert.equal(
      (
        await disconnectInstagram(
          db,
          owner,
          randomUUID(),
          connection.revision,
        )
      ).data.pausedIntentCount,
      2,
    );
    const reconnecting = await readIntent(db, owner, replaced.id);
    assert.equal(reconnecting.state, "paused_auth");
    assert.equal((await upcoming()).data.length, 0);
    await connect();
    const restored = (
      await changeIntent(
        db,
        owner,
        replaced.id,
        randomUUID(),
        "retry",
        reconnecting.revision,
        submittingStudio,
      )
    ).data;
    assert.equal(restored.state, "scheduled");
    assert.deepEqual(restored.schedule, replaced.schedule);
    assert.ok(restored.schedule);
    tickTime = Date.parse(restored.schedule.utc) - 1;
    assert.equal(await tick(), false);
    tickTime++;
    assert.equal(await tick(), true);
    assert.equal(container, beforeScheduledContainers + 1);
    const claimed = await readIntent(db, owner, restored.id);
    assert.equal(claimed.state, "processing");
    assert.equal((await upcoming()).data.length, 0);
    await assert.rejects(
      replaceIntent(
        db,
        owner,
        claimed.id,
        randomUUID(),
        { ...replacement, expectedRevision: claimed.revision },
        setup,
      ),
      { code: "INTENT_ALREADY_CLAIMED" },
    );
    minute();
    await tick();
    await Promise.all([tick(), tick()]);
    assert.equal(
      (await readIntent(db, owner, restored.id)).state,
      "published",
    );
    assert.equal(attempts - previousAttempts, queuedIds.length + 1);

    tickTime = Date.parse(late.retryDeadlineAt);
    await tick();
    const expired = await readIntent(db, owner, late.id);
    assert.equal(expired.state, "failed_safe");
    assert.equal(expired.errorCode, "DELIVERY_WINDOW_EXPIRED");
    assert.equal(expired.actions.retry, false);
    await assert.rejects(
      changeIntent(
        db,
        owner,
        expired.id,
        randomUUID(),
        "retry",
        expired.revision,
        setup,
      ),
      { code: "RETRY_WINDOW_EXPIRED" },
    );
    assert.equal(container, beforeScheduledContainers + 1);

    const current = await readConnection(db, owner);
    assert.ok(current?.account);
    const cancellationDestination = {
      connectionId: current.id,
      instagramUserId: current.account.id,
      destinationEpoch: current.destinationEpoch,
    };
    const cancellation = (
      await createIntent(
        db,
        owner,
        randomUUID(),
        makeSchedule(
          await approveVideo(cancellationDestination),
          scheduledAt(60),
        ),
        setup,
      )
    ).data;
    const concurrentVideo = await approveVideo(cancellationDestination);
    const race = await Promise.allSettled([
      changeIntent(
        db,
        owner,
        cancellation.id,
        randomUUID(),
        "cancel",
        cancellation.revision,
        setup,
      ),
      replaceIntent(
        db,
        owner,
        cancellation.id,
        randomUUID(),
        {
          ...makeSchedule(concurrentVideo, scheduledAt(62)),
          expectedRevision: cancellation.revision,
        },
        setup,
      ),
    ]);
    assert.equal(
      race.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(
      race.find((result) => result.status === "rejected")?.reason.code,
      "REVISION_CONFLICT",
    );
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
