import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { Collection } from "mongodb";
import { type MediaBucket, serveMedia } from "../../media-gateway/worker.ts";
import { createAuthEngine, signInWithPassword } from "../src/auth/engine.ts";
import { createDatabaseClient } from "../src/db/connection.ts";
import { applyDatabaseFoundation } from "../src/db/foundation.ts";
import { applyGenerationSchema } from "../src/jobs/migration.ts";
import { jobs, outbox } from "../src/jobs/repository.ts";
import {
  dispatchGeneration,
  reconcileGeneration,
  runGeneration,
} from "../src/jobs/worker.ts";
import { applyMediaSchema } from "../src/media/migration.ts";
import {
  type AssetKind,
  mediaAuthorizePath,
  type MediaMime,
  mediaSignature,
} from "../src/media/protocol.ts";
import type { Asset } from "../src/media/repository.ts";
import {
  applyIdeaDraftSchema,
  applyIdeaSuggestionSchema,
  applyProjectSchema,
} from "../src/projects/migration.ts";
import { applyStoryboardSchema } from "../src/storyboards/migration.ts";
import { applyStoryboardEditorSchema } from "../src/storyboards/editor-migration.ts";
import { applyStoryboardVersionSchemas } from "../src/storyboards/version-migrations.ts";
import {
  acceptStoryboard,
  finishStoryboard,
  insertStoryboard,
} from "../src/storyboards/repository.ts";

const require = createRequire(import.meta.url);

async function availablePort() {
  const socket = createServer();
  const listening = once(socket, "listening");
  socket.listen(0, "127.0.0.1");
  await listening;
  const address = socket.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return address.port;
}

function cookieHeader(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";", 1)[0])
    .join("; ");
}

test("invite-only accounts, private sessions, throttling and revocation", async (t) => {
  const uri = process.env.MONGODB_TEST_URI;
  assert.ok(uri, "Set MONGODB_TEST_URI to a disposable MongoDB replica set.");
  const database = `videxplain_auth_test_${randomBytes(12).toString("hex")}`;
  const client = createDatabaseClient({ uri, database });
  const db = client.db(database);
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const secret = randomBytes(32).toString("hex");
  const mediaSecret = randomBytes(32).toString("hex");
  const password = randomBytes(16).toString("hex");
  const env = {
    ...process.env,
    OPENAI_API_KEY: "",
    MONGODB_URI: uri,
    MONGODB_MIGRATION_URI: uri,
    MONGODB_DATABASE: database,
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: secret,
    MEDIA_GATEWAY_URL: origin,
    MEDIA_SERVICE_SECRET: mediaSecret,
    INNGEST_SIGNING_KEY: `signkey-test-${randomBytes(32).toString("hex")}`,
    NEXT_TELEMETRY_DISABLED: "1",
  };

  async function operator(args: string[], stdin = "", status = 0) {
    const command = spawn(process.execPath, ["scripts/accounts.ts", ...args], {
      env,
      windowsHide: true,
    });
    let output = "";
    command.stdout.on("data", (chunk) => {
      output += chunk;
    });
    command.stderr.on("data", (chunk) => {
      output += chunk;
    });
    command.stdin.end(stdin);
    const [code] = await once(command, "exit");
    assert.ok(
      !output.includes(password) && !output.includes(secret),
      "Operator output exposed a secret.",
    );
    assert.equal(code, status, output);
    return output;
  }

  let web: ReturnType<typeof spawn> | undefined;
  let storyWorker: ReturnType<typeof spawn> | undefined;
  let workerStopped: Promise<unknown[]> | undefined;
  let stopped: Promise<unknown> | undefined;
  try {
    await applyDatabaseFoundation(db);
    await operator(["setup"]);
    await operator(["setup"]);
    const email = "first@example.test";
    const otherEmail = "second@example.test";
    const first = [
      "provision",
      "  FIRST@example.test  ",
      "First Creator",
      "test-operator",
    ];
    const results = await Promise.all([
      operator(first, `${password}\n`),
      operator(first, `${password}\n`),
    ]);
    assert.equal(
      results.filter((output) => /Account provisioned\./.test(output)).length,
      1,
    );
    assert.match(
      await operator(first, "different-password\n"),
      /already provisioned/,
    );
    await operator(
      ["provision", otherEmail, "Second Creator", "test-operator"],
      `${password}\n`,
    );
    assert.equal(await db.collection("user").countDocuments({ email }), 1);

    const rogueEmail = "unlinked@example.test";
    const operatorEngine = createAuthEngine(
      db,
      { origin, secret, secure: false },
      { allowProvisioning: true },
    );
    await operatorEngine.api.signUpEmail({
      body: { email: rogueEmail, name: "Unlinked", password },
    });
    assert.match(
      await operator(
        ["provision", rogueEmail, "Unlinked", "test-operator"],
        `${password}\n`,
        1,
      ),
      /without a provisioning record/,
    );

    web = spawn(
      process.execPath,
      [
        "--import",
        "./tests/idea-providers.fixture.mjs",
        require.resolve("next/dist/bin/next"),
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      {
        env: {
          ...env,
          MONGODB_MIGRATION_URI: "",
          GEMINI_API_KEY: "fixture-gemini",
          GEMINI_BRAINSTORM_MODEL: "gemini-3.5-flash-lite",
          GEMINI_STORYBOARD_MODEL: "gemini-3.8-flash",
          ELEVENLABS_API_KEY: "fixture-elevenlabs",
          ELEVENLABS_DANIEL_VOICE_ID: "fixture-daniel",
        },
        windowsHide: true,
      },
    );
    stopped = once(web, "exit");
    let output = "";
    web.stdout?.on("data", (chunk) => {
      output += chunk;
    });
    web.stderr?.on("data", (chunk) => {
      output += chunk;
    });
    const startBy = Date.now() + 20_000;
    while (
      !output.includes("Ready in") &&
      web.exitCode === null &&
      Date.now() < startBy
    ) {
      await setTimeout(100);
    }
    assert.match(output, /Ready in/);

    const request = (path: string, init: RequestInit = {}) =>
      fetch(origin + path, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
    const post = (
      path: string,
      body: unknown,
      options?: { cookie?: string; source?: string | null },
    ) => {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (options?.source !== null)
        headers.set("Origin", options?.source ?? origin);
      if (options?.cookie) headers.set("Cookie", options.cookie);
      return request(path, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    };
    const login = (address: string, submittedPassword = password) =>
      post("/api/session/sign-in", {
        email: address,
        password: submittedPassword,
      });
    const sessionView = (cookie: string) =>
      request("/api/session", { headers: { Cookie: cookie } });
    const dashboard = (cookie: string) =>
      request("/dashboard", { headers: cookie ? { Cookie: cookie } : {} });

    assert.equal((await dashboard("")).headers.get("location"), "/sign-in");
    assert.equal(
      (await dashboard("unrelated_cookie=1")).headers.get("location"),
      "/sign-in",
    );
    const instagramProject = `prj_${randomBytes(16).toString("hex")}`;
    const instagramSettings = `/settings/instagram?project=${instagramProject}`;
    const instagramSignIn = `/sign-in?destination=instagram&project=${instagramProject}`;
    assert.equal(
      (await request(instagramSettings)).headers.get("location"),
      instagramSignIn,
    );
    assert.ok((await (await request(instagramSignIn)).text()).includes(instagramSettings));
    assert.equal(
      (await post("/api/auth/sign-up/email", { email, password })).status,
      404,
    );
    assert.equal(
      (
        await post(
          "/api/session/sign-in",
          { email, password },
          { source: null },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await post(
          "/api/session/sign-in",
          { email, password },
          { source: "https://example.test" },
        )
      ).status,
      403,
    );
    assert.equal(
      (await post("/api/session/sign-in", { email, password, role: "admin" }))
        .status,
      422,
    );
    assert.equal(
      (
        await post("/api/session/sign-in", {
          email,
          password: "x".repeat(256 * 1024),
        })
      ).status,
      413,
    );

    for (const attempt of [
      await login(email, "incorrect"),
      await login("missing@example.test"),
      await login(rogueEmail),
    ]) {
      assert.equal(attempt.status, 401);
      assert.equal(attempt.headers.getSetCookie().length, 0);
      assert.equal((await attempt.json()).error.code, "INVALID_CREDENTIALS");
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal((await login("throttled@example.test")).status, 401);
    }
    const limited = await login("throttled@example.test");
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);

    const loginResponse = await login("  FIRST@example.test ");
    assert.equal(loginResponse.status, 200);
    assert.equal(
      loginResponse.headers.get("cache-control"),
      "private, no-store",
    );
    assert.match(loginResponse.headers.getSetCookie().join("\n"), /httponly/i);
    assert.match(
      loginResponse.headers.getSetCookie().join("\n"),
      /samesite=lax/i,
    );
    const firstCookie = cookieHeader(loginResponse);
    const body = await loginResponse.json();
    assert.deepEqual(Object.keys(body.data).sort(), [
      "capabilities",
      "expiresAt",
      "user",
      "workspaceId",
    ]);
    assert.deepEqual(Object.keys(body.data.user).sort(), [
      "email",
      "id",
      "name",
    ]);
    assert.equal(body.data.user.email, email);
    assert.equal(body.data.user.id, body.data.workspaceId);
    assert.equal(
      body.meta.requestId,
      loginResponse.headers.get("x-request-id"),
    );
    assert.ok(Date.parse(body.data.expiresAt) <= Date.now() + 7 * 86400 * 1000);

    const secondLogin = await login(otherEmail);
    assert.equal(secondLogin.status, 200);
    const secondCookie = cookieHeader(secondLogin);
    const firstDashboard = await dashboard(firstCookie);
    assert.match(firstDashboard.headers.get("cache-control") ?? "", /no-store/);
    const firstPage = await firstDashboard.text();
    const secondPage = await (await dashboard(secondCookie)).text();
    assert.ok(firstPage.includes(email) && !firstPage.includes(otherEmail));
    assert.ok(secondPage.includes(otherEmail) && !secondPage.includes(email));

    const preferenceRequest = (
      cookie: string,
      fields?: unknown,
      requestOrigin = origin,
    ) =>
      request("/api/preferences", {
        method: fields === undefined ? "GET" : "PATCH",
        headers: {
          Cookie: cookie,
          Origin: requestOrigin,
          "Content-Type": "application/json",
        },
        ...(fields !== undefined && { body: JSON.stringify(fields) }),
      });
    const currentPreferences = async (cookie: string) => {
      const response = await preferenceRequest(cookie);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      return (await response.json()).data;
    };
    const condition = {
      revision: 0,
      timezone: "Asia/Kolkata",
      defaultVoicePreset: "daniel-test",
    };
    assert.equal(
      (await request("/settings")).headers.get("location"),
      "/sign-in",
    );
    assert.equal(
      (await request("/settings", { headers: { Cookie: firstCookie } })).status,
      200,
    );
    assert.equal((await preferenceRequest("")).status, 401);
    assert.equal(
      (
        await request("/api/preferences?extra=true", {
          headers: { Cookie: firstCookie },
        })
      ).status,
      400,
    );
    assert.deepEqual(await currentPreferences(firstCookie), condition);
    assert.equal(await db.collection("preferences").countDocuments(), 0);
    assert.equal(
      (
        await preferenceRequest(
          firstCookie,
          { expectedRevision: 0, timezone: "UTC" },
          "https://other.test",
        )
      ).status,
      403,
    );
    const numericTimezone = await preferenceRequest(firstCookie, {
      expectedRevision: 0,
      timezone: "+05:30",
    });
    assert.equal(numericTimezone.status, 422);
    assert.equal((await numericTimezone.json()).error.code, "INVALID_TIMEZONE");
    assert.equal(
      (
        await preferenceRequest(firstCookie, {
          expectedRevision: 0,
          defaultVoicePreset: "removed-voice",
        })
      ).status,
      422,
    );
    assert.equal(
      (
        await preferenceRequest(firstCookie, {
          expectedRevision: 0,
          timezone: "UTC",
          ownerId: body.data.user.id,
        })
      ).status,
      422,
    );
    const competingPreferences = await Promise.all([
      preferenceRequest(firstCookie, { expectedRevision: 0, timezone: "UTC" }),
      preferenceRequest(firstCookie, {
        expectedRevision: 0,
        timezone: "US/Eastern",
      }),
    ]);
    assert.deepEqual(
      competingPreferences.map((response) => response.status).sort(),
      [200, 409],
    );
    const committedPreferences = await currentPreferences(firstCookie);
    assert.equal(committedPreferences.revision, 1);
    assert.deepEqual(await currentPreferences(secondCookie), condition);
    const followup = await preferenceRequest(firstCookie, {
      expectedRevision: 1,
      timezone: "Europe/Paris",
    });
    assert.equal(followup.status, 200);
    assert.equal(
      (
        await preferenceRequest(firstCookie, {
          expectedRevision: 1,
          timezone: "Europe/Paris",
        })
      ).status,
      409,
    );
    assert.deepEqual(await currentPreferences(firstCookie), {
      revision: 2,
      timezone: "Europe/Paris",
      defaultVoicePreset: "daniel-test",
    });

    function projectRequest(
      path: string,
      method = "GET",
      cookie = firstCookie,
      body?: unknown,
      key?: string,
      source = origin,
    ) {
      const headers = new Headers(cookie ? { Cookie: cookie } : undefined);
      if (method !== "GET") {
        headers.set("Content-Type", "application/json");
        headers.set("Origin", source);
      }
      if (key) headers.set("Idempotency-Key", key);
      return request(`/api/projects${path}`, {
        method,
        headers,
        body: JSON.stringify(body),
      });
    }
    assert.equal((await projectRequest("", "GET", "")).status, 401);
    assert.equal((await projectRequest("")).status, 503);
    const foundationBefore = await db
      .collection("schemaMigrations")
      .findOne({ migrationName: "001-foundation" });
    assert.equal(await applyProjectSchema(db), "applied");
    assert.equal(await applyProjectSchema(db), "already applied");
    assert.equal((await request("/api/readiness")).status, 503);
    const projectMigration = await db
      .collection("schemaMigrations")
      .findOne({ migrationName: "002-projects" });
    assert.equal(await applyIdeaDraftSchema(db), "applied");
    assert.equal(await applyIdeaDraftSchema(db), "already applied");
    assert.equal((await request("/api/readiness")).status, 503);
    assert.equal(await applyIdeaSuggestionSchema(db), "applied");
    assert.equal(await applyIdeaSuggestionSchema(db), "already applied");
    assert.equal((await request("/api/readiness")).status, 503);
    assert.equal(await applyStoryboardSchema(db), "applied");
    assert.equal(await applyStoryboardSchema(db), "already applied");
    assert.equal((await request("/api/readiness")).status, 503);
    assert.equal(await applyStoryboardEditorSchema(db), "applied");
    assert.equal(await applyStoryboardEditorSchema(db), "already applied");
    assert.equal((await request("/api/readiness")).status, 503);
    assert.ok(
      (await applyStoryboardVersionSchemas(db)).every(
        ({ result }) => result === "applied",
      ),
    );
    assert.ok(
      (await applyStoryboardVersionSchemas(db)).every(
        ({ result }) => result === "already applied",
      ),
    );
    assert.equal((await request("/api/readiness")).status, 503);
    assert.equal(await applyMediaSchema(db), "applied");
    assert.equal(await applyMediaSchema(db), "already applied");
    assert.equal(await applyGenerationSchema(db), "applied");
    assert.equal(await applyGenerationSchema(db), "already applied");
    assert.equal(await applyStoryboardSchema(db), "already applied");
    assert.equal(await applyIdeaDraftSchema(db), "already applied");
    assert.equal(await applyProjectSchema(db), "already applied");
    assert.deepEqual(
      await db
        .collection("schemaMigrations")
        .findOne({ migrationName: "002-projects" }),
      projectMigration,
    );
    assert.deepEqual(
      await db
        .collection("schemaMigrations")
        .findOne({ migrationName: "001-foundation" }),
      foundationBefore,
    );
    assert.equal((await request("/api/readiness")).status, 200);
    const wrongAccount = await request("/api/projects", {
      method: "POST",
      headers: {
        Cookie: secondCookie,
        Origin: origin,
        "Content-Type": "application/json",
        "Idempotency-Key": randomBytes(16).toString("hex"),
        "X-Studio-Account": body.data.user.id,
      },
      body: "{}",
    });
    assert.equal(wrongAccount.status, 401);
    assert.equal((await wrongAccount.json()).error.code, "SESSION_CHANGED");
    assert.equal(await db.collection("projects").countDocuments(), 0);
    assert.equal((await projectRequest("")).status, 200);
    const projectCollection = db.collection("projects");
    await projectCollection.dropIndex("project_list");
    try {
      assert.equal((await request("/api/readiness")).status, 503);
      assert.equal((await projectRequest("")).status, 200);
    } finally {
      await projectCollection.createIndex(
        { ownerId: 1, deletedAt: 1, updatedAt: -1, _id: -1 },
        { name: "project_list" },
      );
    }
    assert.equal(
      (
        await request("/api/projects", {
          method: "HEAD",
          headers: { Cookie: firstCookie },
        })
      ).status,
      200,
    );

    const createKey = randomBytes(16).toString("hex");
    const bodyInput = { title: "  My first project  " };
    assert.equal(
      (await projectRequest("", "POST", firstCookie, bodyInput)).status,
      422,
    );
    assert.equal(
      (
        await projectRequest(
          "",
          "POST",
          firstCookie,
          bodyInput,
          createKey,
          "https://foreign.test",
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await projectRequest(
          "",
          "POST",
          firstCookie,
          { ownerId: "another-user" },
          createKey,
        )
      ).status,
      422,
    );
    const creates = await Promise.all([
      projectRequest("", "POST", firstCookie, bodyInput, createKey),
      projectRequest(
        "",
        "POST",
        firstCookie,
        { title: "My first project" },
        createKey,
      ),
    ]);
    assert.ok(creates.every((item) => item.status === 201));
    assert.equal(
      creates.filter(
        (item) => item.headers.get("idempotency-replayed") === "true",
      ).length,
      1,
    );
    const [{ data: created }, { data: repeated }] = await Promise.all(
      creates.map((response) => response.json()),
    );
    assert.deepEqual(created, repeated);
    assert.equal(created.title, "My first project");
    assert.equal(created.revision, 1);
    assert.equal(created.draftRevision, 1);
    assert.equal(
      creates[0].headers.get("location"),
      `/api/projects/${created.id}`,
    );
    assert.equal(creates[0].headers.get("cache-control"), "private, no-store");
    const item = `/${created.id}`;
    const children = { projectId: created.id };
    assert.equal(await db.collection("projects").countDocuments(), 1);
    assert.equal(await db.collection("drafts").countDocuments(children), 1);
    assert.equal(
      await db.collection("conversations").countDocuments(children),
      1,
    );
    assert.equal(
      (
        await projectRequest(
          "",
          "POST",
          firstCookie,
          { title: "Changed" },
          createKey,
        )
      ).status,
      409,
    );
    assert.equal((await projectRequest(item, "GET", secondCookie)).status, 404);
    assert.equal(
      (await projectRequest(`${item}/draft`, "GET", secondCookie)).status,
      404,
    );
    assert.equal(
      (
        await projectRequest(item, "PATCH", secondCookie, {
          title: "Foreign",
          expectedRevision: 1,
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await projectRequest(
          item,
          "DELETE",
          secondCookie,
          { expectedRevision: 1, confirm: true },
          createKey,
        )
      ).status,
      404,
    );

    const rename = await projectRequest(item, "PATCH", firstCookie, {
      title: "Renamed project",
      expectedRevision: 1,
    });
    assert.equal(rename.status, 200);
    assert.equal((await rename.json()).data.revision, 2);
    const stale = await projectRequest(item, "PATCH", firstCookie, {
      title: "Stale",
      expectedRevision: 1,
    });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error.details.currentRevision, 2);
    const snapshot = await projectRequest(
      "",
      "POST",
      firstCookie,
      bodyInput,
      createKey,
    );
    assert.equal((await snapshot.json()).data.title, "My first project");
    assert.equal(
      (
        await projectRequest(
          "",
          "POST",
          firstCookie,
          {},
          randomBytes(16).toString("hex"),
        )
      ).status,
      201,
    );
    const listed = await (
      await projectRequest("?limit=1&filter=drafts")
    ).json();
    assert.equal(listed.data.length, 1);
    assert.equal(listed.page.hasMore, true);
    const cursorQuery = `?limit=1&filter=drafts&cursor=${encodeURIComponent(listed.page.nextCursor)}`;
    const following = await (await projectRequest(cursorQuery)).json();
    assert.equal(following.data.length, 1);
    assert.notEqual(following.data[0].id, listed.data[0].id);
    assert.equal(following.page.hasMore, false);
    assert.equal(
      (await projectRequest(cursorQuery, "GET", secondCookie)).status,
      400,
    );
    assert.equal(
      (await projectRequest(cursorQuery.replace("filter=drafts", "filter=all")))
        .status,
      400,
    );
    assert.equal((await projectRequest(`${cursorQuery}x`)).status, 400);
    assert.equal((await projectRequest("?limit=1&limit=2")).status, 400);
    const invalidCursor = await projectRequest("?cursor=");
    assert.equal((await invalidCursor.json()).error.code, "INVALID_CURSOR");

    const deleteKey = randomBytes(16).toString("hex");
    const deletion = { expectedRevision: 2, confirm: true };
    await db
      .collection("messages")
      .insertOne({ ...children, ownerId: body.data.user.id });
    const populated = await projectRequest(
      item,
      "DELETE",
      firstCookie,
      deletion,
      deleteKey,
    );
    assert.equal(populated.status, 409);
    assert.equal(
      (await populated.json()).error.code,
      "PROJECT_DELETE_UNAVAILABLE",
    );
    await db.collection("messages").deleteMany(children);
    assert.equal(
      (await projectRequest(item, "DELETE", firstCookie, deletion, deleteKey))
        .status,
      204,
    );
    const deleteReplay = await projectRequest(
      item,
      "DELETE",
      firstCookie,
      deletion,
      deleteKey,
    );
    assert.equal(deleteReplay.status, 204);
    assert.equal(deleteReplay.headers.get("idempotency-replayed"), "true");
    assert.equal((await projectRequest(item)).status, 404);
    assert.equal(
      (await projectRequest("", "POST", firstCookie, bodyInput, createKey))
        .status,
      404,
    );
    assert.equal(
      (
        await projectRequest(
          "",
          "POST",
          firstCookie,
          { title: "Changed after deletion" },
          createKey,
        )
      ).status,
      404,
    );
    assert.equal(await db.collection("drafts").countDocuments(children), 0);
    assert.equal(
      await db.collection("conversations").countDocuments(children),
      0,
    );
    assert.equal(
      await db
        .collection("projectCommands")
        .countDocuments({ ...children, snapshot: { $exists: true } }),
      0,
    );
    assert.equal(
      (
        await db
          .collection<{ _id: string; title: string }>("projects")
          .findOne({ _id: created.id })
      )?.title,
      "Deleted project",
    );
    const ideaProject = await projectRequest(
      "",
      "POST",
      firstCookie,
      { title: "Idea editor" },
      randomBytes(16).toString("hex"),
    );
    assert.equal(ideaProject.status, 201);
    const idea = (await ideaProject.json()).data;
    const ideaPath = `/${idea.id}/draft`;
    assert.equal((await projectRequest(ideaPath)).status, 200);
    const migrations = db.collection("schemaMigrations");
    const draftMigration = { migrationName: "003-idea-drafts" };
    await migrations.updateOne(draftMigration, { $set: { state: "failed" } });
    try {
      assert.equal((await request("/api/readiness")).status, 503);
      assert.equal((await projectRequest(ideaPath)).status, 200);
    } finally {
      await migrations.updateOne(draftMigration, {
        $set: { state: "completed" },
      });
    }
    assert.equal(
      (await projectRequest(ideaPath, "GET", secondCookie)).status,
      404,
    );
    assert.equal(
      (
        await request(`/projects/${idea.id}/idea`, {
          headers: { Cookie: secondCookie },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await request(`/projects/${idea.id}/idea`, {
          headers: { Cookie: firstCookie },
        })
      ).status,
      200,
    );
    const blank = (await (await projectRequest(ideaPath)).json()).data;
    assert.equal(blank.revision, 1);
    assert.equal(blank.topic, "");
    const changes = {
      topic: "  🌿 Photosynthesis  ",
      audience: "Grade 6",
      notes: "Keep the equation simple.",
    };
    assert.equal(
      (
        await projectRequest(
          ideaPath,
          "PATCH",
          firstCookie,
          { changes, expectedRevision: 1 },
          undefined,
          "https://foreign.test",
        )
      ).status,
      403,
    );
    const competing = await Promise.all([
      projectRequest(ideaPath, "PATCH", firstCookie, {
        changes,
        expectedRevision: 1,
      }),
      projectRequest(ideaPath, "PATCH", firstCookie, {
        changes,
        expectedRevision: 1,
      }),
    ]);
    assert.deepEqual(
      competing.map((response) => response.status).sort(),
      [200, 409],
    );
    const savedDraft = (await (await projectRequest(ideaPath)).json()).data;
    assert.equal(savedDraft.topic, changes.topic);
    assert.equal(savedDraft.revision, 2);
    assert.notEqual(savedDraft.contentHash, blank.contentHash);
    const updatedIdea = (await (await projectRequest(`/${idea.id}`)).json())
      .data;
    assert.equal(updatedIdea.revision, 1);
    assert.equal(updatedIdea.draftRevision, 2);
    const suggestionPath = `/${idea.id}/idea-suggestions`;
    const command = { expectedDraftRevision: 2, prompt: "Explain magnets" };
    const suggestionKey = randomBytes(16).toString("hex");
    const submitIdeas = (input = command, key = suggestionKey) =>
      projectRequest(suggestionPath, "POST", firstCookie, input, key);
    const previousIdeas = await projectRequest(suggestionPath);
    assert.equal((await previousIdeas.json()).data, null);
    assert.equal(
      (await projectRequest(suggestionPath, "GET", secondCookie)).status,
      404,
    );
    assert.equal(
      (
        await projectRequest(
          suggestionPath,
          "POST",
          secondCookie,
          command,
          suggestionKey,
        )
      ).status,
      404,
    );
    const staleSuggestion = await submitIdeas({
      ...command,
      expectedDraftRevision: 1,
    });
    assert.equal(staleSuggestion.status, 409);
    assert.equal(
      (await staleSuggestion.json()).error.code,
      "REVISION_CONFLICT",
    );

    const receiptCollection = db.collection("ideaSuggestions");
    const accepted = submitIdeas();
    for (let attempt = 0; attempt < 40; attempt++) {
      if (await receiptCollection.findOne({ projectId: idea.id })) break;
      await setTimeout(20);
    }
    const [replay, busy, response] = await Promise.all([
      submitIdeas(),
      submitIdeas(command, randomBytes(16).toString("hex")),
      accepted,
    ]);
    assert.equal(replay.status, 202);
    assert.equal(replay.headers.get("Idempotency-Replayed"), "true");
    assert.equal(busy.status, 409);
    assert.equal((await busy.json()).error.code, "PROJECT_BUSY");
    assert.equal(response.status, 200);
    const suggestion = (await response.json()).data;
    assert.equal(suggestion.state, "completed");
    assert.equal(suggestion.sourceDraftRevision, 2);
    assert.equal(suggestion.suggestions.length, 3);
    assert.equal(suggestion.suggestions[0].topic, "Explain magnets 1");
    assert.deepEqual(
      (await (await projectRequest(suggestionPath)).json()).data,
      suggestion,
    );
    assert.deepEqual((await (await submitIdeas()).json()).data, suggestion);
    const reused = await submitIdeas({
      ...command,
      prompt: "Different request",
    });
    assert.equal(reused.status, 409);
    assert.equal((await reused.json()).error.code, "IDEMPOTENCY_KEY_REUSED");
    assert.equal(output.split(suggestion.id).length - 1, 1);
    assert.deepEqual(
      (await (await projectRequest(ideaPath)).json()).data,
      savedDraft,
    );
    for (const [prompt, state, code] of [
      ["Provider limit", "failed", "PROVIDER_LIMIT"],
      ["Invalid ideas", "failed", "PROVIDER_RESPONSE_INVALID"],
      ["Transport ambiguity", "unknown", "PROVIDER_OUTCOME_UNKNOWN"],
    ]) {
      const failure = await submitIdeas(
        { ...command, prompt },
        randomBytes(16).toString("hex"),
      );
      assert.equal(failure.status, 200);
      const { data } = await failure.json();
      assert.equal(data.state, state);
      assert.equal(data.errorCode, code);
    }
    const latest = await receiptCollection.findOne(
      { projectId: idea.id },
      { sort: { sequence: -1 } },
    );
    assert.ok(latest);
    await receiptCollection.updateOne(
      { _id: latest._id },
      { $set: { state: "running", deadline: new Date(0) } },
    );
    const expired = (await (await projectRequest(suggestionPath)).json()).data;
    assert.equal(expired.id, latest._id);
    assert.equal(expired.state, "unknown");
    assert.equal(
      (await receiptCollection.findOne({ _id: latest._id }))?.state,
      "unknown",
    );

    const storyPath = `/${idea.id}/storyboards`;
    const latestStoryPath = `/${idea.id}/storyboard-requests/latest`;
    const storyInput = { expectedDraftRevision: 2 };
    const storyKey = randomBytes(16).toString("hex");
    const submitStoryboard = (input = storyInput, key = storyKey) =>
      projectRequest(storyPath, "POST", firstCookie, input, key);
    assert.equal(
      (
        await projectRequest(
          storyPath,
          "POST",
          secondCookie,
          storyInput,
          storyKey,
        )
      ).status,
      404,
    );
    assert.equal(
      (await submitStoryboard({ expectedDraftRevision: 1 })).status,
      409,
    );
    assert.equal(
      (await (await projectRequest(latestStoryPath)).json()).data,
      null,
    );
    const generated = submitStoryboard();
    const storyReceipts = db.collection<{ _id: string; projectId: string }>(
      "storyboardRequests",
    );
    for (let attempt = 0; attempt < 40; attempt++) {
      if (await storyReceipts.findOne({ projectId: idea.id })) break;
      await setTimeout(20);
    }
    const [storyReplay, storyBusy, brainstormBusy] = await Promise.all([
      submitStoryboard(),
      submitStoryboard(storyInput, randomBytes(16).toString("hex")),
      submitIdeas(
        { ...command, prompt: "While storyboard runs" },
        randomBytes(16).toString("hex"),
      ),
    ]);
    assert.equal(storyReplay.status, 202);
    assert.equal(storyReplay.headers.get("idempotency-replayed"), "true");
    assert.equal(storyBusy.status, 409);
    assert.equal(brainstormBusy.status, 409);
    const storyboardResponse = await generated;
    assert.equal(storyboardResponse.status, 200);
    const { data: storyReceipt } = await storyboardResponse.json();
    assert.equal(storyReceipt.state, "completed", JSON.stringify(storyReceipt));
    assert.equal(output.split("Storyboard fixture initial").length - 1, 1);
    assert.equal(output.split("Storyboard fixture repair").length - 1, 1);
    assert.deepEqual(
      (await (await submitStoryboard()).json()).data,
      storyReceipt,
    );
    const duplicate = await submitStoryboard(
      storyInput,
      randomBytes(16).toString("hex"),
    );
    assert.equal(duplicate.status, 409);
    assert.equal(
      (await duplicate.json()).error.code,
      "STORYBOARD_ALREADY_EXISTS",
    );
    const ideaWithStoryboard = await request(`/projects/${idea.id}/idea`, {
      headers: { Cookie: firstCookie },
    });
    assert.equal(ideaWithStoryboard.status, 200);
    const ideaWithStoryboardHtml = await ideaWithStoryboard.text();
    assert.match(ideaWithStoryboardHtml, />Review storyboard<\/a>/);
    assert.doesNotMatch(ideaWithStoryboardHtml, />Generate storyboard<\/button>/);
    const storyboardTab = await request(`/projects/${idea.id}/storyboard`, {
      headers: { Cookie: firstCookie },
    });
    assert.equal(storyboardTab.status, 307);
    assert.equal(
      new URL(storyboardTab.headers.get("location") ?? "", origin).pathname,
      `/storyboards/${storyReceipt.storyboardId}`,
    );
    assert.equal(
      (await submitStoryboard({ expectedDraftRevision: 1 })).status,
      409,
    );
    const candidatePath = `/api/storyboards/${storyReceipt.storyboardId}`;
    const getCandidate = (cookie = firstCookie) =>
      request(candidatePath, { headers: { Cookie: cookie } });
    assert.equal((await getCandidate(secondCookie)).status, 404);
    const { data: candidate } = await (await getCandidate()).json();
    assert.equal(candidate.content.scenes.length, 3);
    assert.equal(candidate.stale, false);
    assert.ok(
      candidate.estimatedDurationSeconds >= 60 &&
        candidate.estimatedDurationSeconds <= 90,
    );
    assert.match(candidate.storyHash, /^[0-9a-f]{64}$/);
    assert.deepEqual(
      (await (await projectRequest(ideaPath)).json()).data,
      savedDraft,
    );
    const {
      data: [listedStoryboard],
    } = await (await projectRequest(storyPath)).json();
    assert.equal(listedStoryboard.id, candidate.id);
    assert.equal(listedStoryboard.content, undefined);
    await assert.rejects(
      db.collection<{ _id: string }>("storyboards").updateOne(
        { _id: candidate.id },
        {
          $set: { "content.scenes.0.visual.component": "unknown-component" },
        },
      ),
      { code: 121 },
    );
    // Older projects can have multiple candidates for a draft. Seed one for pagination.
    const secondStoryboard = await client.withSession((session) =>
      insertStoryboard(db, session, {
        ownerId: body.data.user.id,
        projectId: idea.id,
        sourceDraftRevision: storyInput.expectedDraftRevision,
        content: candidate.content,
        wordCount: candidate.wordCount,
        plannerConfig: { provider: "manual", model: "none", promptVersion: "fixture" },
        createdByJobId: `job_${randomBytes(16).toString("hex")}`,
      }),
    );
    const firstStoryboardPage = await (
      await projectRequest(`${storyPath}?limit=1`)
    ).json();
    assert.equal(firstStoryboardPage.data[0].id, secondStoryboard._id);
    const nextStoryboardPage = await (
      await projectRequest(
        `${storyPath}?limit=1&cursor=${encodeURIComponent(firstStoryboardPage.page.nextCursor)}`,
      )
    ).json();
    assert.equal(nextStoryboardPage.data[0].id, candidate.id);
    assert.equal(nextStoryboardPage.page.hasMore, false);
    assert.equal(
      (await projectRequest(`${storyPath}?limit=1&limit=2`)).status,
      422,
    );
    assert.equal(
      (await projectRequest(`${storyPath}?cursor=tampered`)).status,
      400,
    );
    assert.equal(
      (
        await request(`/storyboards/${candidate.id}`, {
          headers: { Cookie: firstCookie },
        })
      ).status,
      200,
    );

    const applyPath = `${ideaPath}/apply`;
    const applyKey = randomBytes(16).toString("hex");
    const applyInput = {
      expectedDraftRevision: 2,
      storyboardId: candidate.id,
      expectedContentHash: candidate.contentHash,
    };
    const applyCandidate = (input = applyInput) =>
      projectRequest(applyPath, "POST", firstCookie, input, applyKey);
    assert.equal(
      (
        await projectRequest(
          applyPath,
          "POST",
          secondCookie,
          applyInput,
          applyKey,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await applyCandidate({
          ...applyInput,
          expectedContentHash: "a".repeat(64),
        })
      ).status,
      409,
    );
    const applied = await applyCandidate();
    assert.equal(applied.status, 200);
    const { data: appliedDraft } = await applied.json();
    assert.equal(appliedDraft.revision, 3);
    assert.equal(appliedDraft.sourceStoryboardId, candidate.id);
    assert.equal(appliedDraft.validation.valid, true);
    assert.equal(
      (await (await projectRequest(`/${idea.id}`)).json()).data
        .currentStoryboardId,
      candidate.id,
    );

    const duplicateScenes = structuredClone(candidate.content);
    duplicateScenes.scenes[1].id = duplicateScenes.scenes[0].id;
    const rejectedScenes = await projectRequest(
      ideaPath,
      "PATCH",
      firstCookie,
      {
        expectedRevision: 3,
        changes: { editablePlan: duplicateScenes },
      },
    );
    assert.equal(rejectedScenes.status, 422);
    assert.deepEqual(
      (await (await projectRequest(ideaPath)).json()).data,
      appliedDraft,
    );

    const edited = structuredClone(candidate.content);
    edited.scenes[0].narration = "";
    edited.scenes[0].visual.data.labels[0] = "Edited label";
    const editedResponse = await projectRequest(
      ideaPath,
      "PATCH",
      firstCookie,
      {
        expectedRevision: 3,
        changes: { editablePlan: edited },
      },
    );
    assert.equal(editedResponse.status, 200);
    const { data: editedDraft } = await editedResponse.json();
    assert.equal(editedDraft.revision, 4);
    assert.equal(editedDraft.validation.valid, false);
    assert.deepEqual(editedDraft.editablePlan, edited);
    assert.deepEqual(
      (await (await getCandidate()).json()).data.content,
      candidate.content,
    );
    assert.equal(
      (
        await projectRequest(ideaPath, "PATCH", firstCookie, {
          expectedRevision: 3,
          changes: { editablePlan: edited },
        })
      ).status,
      409,
    );
    const applyReplay = await applyCandidate();
    assert.equal(applyReplay.headers.get("idempotency-replayed"), "true");
    assert.deepEqual((await applyReplay.json()).data, appliedDraft);
    assert.equal(
      (await applyCandidate({ ...applyInput, expectedDraftRevision: 4 }))
        .status,
      409,
    );

    const updatedAfterStoryboard = await projectRequest(
      ideaPath,
      "PATCH",
      firstCookie,
      {
        expectedRevision: 4,
        changes: { topic: "Invalid storyboard" },
      },
    );
    assert.equal(updatedAfterStoryboard.status, 200);
    const { data: staleWorkingCopy } = await updatedAfterStoryboard.json();
    assert.equal(staleWorkingCopy.planStale, true);
    assert.deepEqual(staleWorkingCopy.editablePlan, edited);
    assert.equal(
      (
        await request(`/projects/${idea.id}/storyboard`, {
          headers: { Cookie: secondCookie },
        })
      ).status,
      404,
    );
    const { data: invalidStory } = await (
      await submitStoryboard(
        { expectedDraftRevision: 5 },
        randomBytes(16).toString("hex"),
      )
    ).json();
    assert.equal(invalidStory.errorCode, "STORYBOARD_INVALID");
    assert.deepEqual(invalidStory.issueCodes, ["CUE_NOT_FOUND"]);
    assert.equal(invalidStory.storyboardId, null);
    assert.equal(
      await db.collection("storyboards").countDocuments({ projectId: idea.id }),
      2,
    );
    assert.equal((await (await getCandidate()).json()).data.stale, true);
    await storyReceipts.updateOne(
      { _id: invalidStory.id },
      { $set: { state: "running", deadline: new Date(0) } },
    );
    await db
      .collection<{ _id: string }>("projects")
      .updateOne({ _id: idea.id }, { $set: { activeJobId: invalidStory.id } });
    const { data: expiredStoryboard } = await (
      await projectRequest(latestStoryPath)
    ).json();
    assert.equal(expiredStoryboard.state, "unknown");
    assert.equal(
      (await (await projectRequest(`/${idea.id}`)).json()).data.activeJobId,
      null,
    );
    const late = await acceptStoryboard(
      db,
      body.data.user.id,
      idea.id,
      randomBytes(16).toString("hex"),
      5,
      "gemini-fixture",
      true,
    );
    assert.ok(late.idea);
    const deadline = Date.now() + 2_000;
    await storyReceipts.updateOne(
      { _id: late.receipt._id },
      { $set: { deadline: new Date(deadline) } },
    );
    const insertOne = Collection.prototype.insertOne;
    const delayedInsert = t.mock.method(
      Collection.prototype,
      "insertOne",
      async function (
        this: Collection,
        ...args: Parameters<Collection["insertOne"]>
      ) {
        const result = await insertOne.apply(this, args);
        if (this.collectionName === "storyboards") {
          assert.ok(
            Date.now() < deadline,
            "The candidate insert should start before expiry.",
          );
          await setTimeout(Math.max(0, deadline - Date.now()) + 100);
        }
        return result;
      },
    );
    try {
      const result = await finishStoryboard(
        db,
        late.receipt,
        late.idea,
        {
          state: "completed",
          plan: candidate.content,
          wordCount: candidate.wordCount,
          provider: "gemini",
          model: late.receipt.model,
        },
        "fixture",
      );
      assert.equal(result.state, "unknown");
      assert.equal(result.storyboardId, null);
    } finally {
      delayedInsert.mock.restore();
    }
    assert.equal(
      await db
        .collection("storyboards")
        .countDocuments({ createdByJobId: late.receipt._id }),
      0,
    );
    assert.equal(
      (await (await projectRequest(`/${idea.id}`)).json()).data.activeJobId,
      null,
    );
    const quotaProject = await projectRequest(
      "",
      "POST",
      firstCookie,
      {},
      randomBytes(16).toString("hex"),
    );
    assert.equal(quotaProject.status, 201);
    const { data: anotherProject } = await quotaProject.json();
    const remainingWindow = 60_000 - (Date.now() % 60_000);
    if (remainingWindow < 12_000) await setTimeout(remainingWindow + 100);
    const now = new Date();
    const start = Math.floor(now.getTime() / 60_000) * 60_000;
    const digest = (value: string) =>
      createHash("sha256").update(value).digest("hex");
    const subjectHash = digest(JSON.stringify(["planning", body.data.user.id]));
    const bucketId = `rate_${digest(`${subjectHash}:${start}`).slice(0, 32)}`;
    const planningBuckets = db.collection<{ _id: string; count: number }>(
      "rateLimitBuckets",
    );
    await planningBuckets.updateOne(
      { _id: bucketId },
      {
        $set: { count: 9, updatedAt: now },
        $setOnInsert: {
          schemaVersion: 1,
          action: "planning",
          subjectHash,
          windowStart: new Date(start),
          expiresAt: new Date(start + 60_000),
          createdAt: now,
        },
      },
      { upsert: true },
    );
    const attempt = (path: string, revision: number) => {
      const key = randomBytes(16).toString("hex");
      return () =>
        projectRequest(
          path,
          "POST",
          firstCookie,
          {
            expectedDraftRevision: revision,
            prompt: "Planning quota check",
          },
          key,
        );
    };
    const requests = [
      attempt(suggestionPath, 5),
      attempt(`/${anotherProject.id}/idea-suggestions`, 1),
    ];
    const quotaResults = await Promise.all(requests.map((send) => send()));
    assert.deepEqual(
      quotaResults.map(({ status }) => status).sort(),
      [200, 429],
    );
    const quotaRejection = quotaResults.find(({ status }) => status === 429);
    assert.ok(quotaRejection);
    assert.equal((await quotaRejection.json()).error.code, "RATE_LIMITED");
    assert.ok(Number(quotaRejection.headers.get("retry-after")) > 0);
    const acceptedIndex = quotaResults.findIndex(
      ({ status }) => status === 200,
    );
    const freeReplay = await requests[acceptedIndex]();
    assert.equal(freeReplay.status, 200);
    assert.equal(freeReplay.headers.get("idempotency-replayed"), "true");
    assert.equal((await planningBuckets.findOne({ _id: bucketId }))?.count, 10);
    assert.equal((await request("/api/voices")).status, 401);
    const voiceHeaders = { Cookie: firstCookie };
    const versionResponse = await projectRequest(
      "",
      "POST",
      secondCookie,
      { title: "Version workflow" },
      randomBytes(16).toString("hex"),
    );
    assert.equal(versionResponse.status, 201);
    const { data: versionProject } = await versionResponse.json();
    const versionBase = `/${versionProject.id}`;
    const versionDraft = async () =>
      (
        await (
          await projectRequest(`${versionBase}/draft`, "GET", secondCookie)
        ).json()
      ).data;
    const versionPost = (
      path: string,
      input: unknown,
      key = randomBytes(16).toString("hex"),
      cookie = secondCookie,
    ) => projectRequest(`${versionBase}/${path}`, "POST", cookie, input, key);
    const readVersion = async (id: string) =>
      (
        await (
          await request(`/api/storyboards/${id}`, {
            headers: { Cookie: secondCookie },
          })
        ).json()
      ).data;
    assert.equal(
      (
        await projectRequest(`${versionBase}/draft`, "PATCH", secondCookie, {
          expectedRevision: 1,
          changes: { topic: "How magnets interact" },
        })
      ).status,
      200,
    );
    const generatedVersion = (
      await (
        await versionPost("storyboards", { expectedDraftRevision: 2 })
      ).json()
    ).data;
    const baseline = await readVersion(generatedVersion.storyboardId);
    const applyVersion = {
      expectedDraftRevision: 2,
      storyboardId: baseline.id,
      expectedContentHash: baseline.contentHash,
    };
    assert.equal((await versionPost("draft/apply", applyVersion)).status, 200);
    const workingPlan = structuredClone((await versionDraft()).editablePlan);
    workingPlan.scenes[1].title = "Classroom compass test";
    const [opening, compass, ending] = workingPlan.scenes;
    workingPlan.scenes = [compass, opening, { ...ending, id: "new-ending" }];
    assert.equal(
      (
        await projectRequest(`${versionBase}/draft`, "PATCH", secondCookie, {
          expectedRevision: 3,
          changes: { editablePlan: workingPlan },
        })
      ).status,
      200,
    );
    const working = await versionDraft();
    const snapshotInput = {
      expectedDraftRevision: working.revision,
      expectedContentHash: working.contentHash,
    };
    const snapshotKey = randomBytes(16).toString("hex");
    const snapshotResponse = await versionPost(
      "storyboard-snapshots",
      snapshotInput,
      snapshotKey,
    );
    assert.equal(snapshotResponse.status, 200);
    const manualVersion = await readVersion(
      (await snapshotResponse.json()).data.storyboardId,
    );
    assert.equal(manualVersion.origin, "manual");
    assert.equal(manualVersion.parentId, baseline.id);
    assert.deepEqual(
      manualVersion.changedSceneIds,
      workingPlan.scenes.map(({ id }: { id: string }) => id),
    );
    const editorUrl = `/projects/${versionProject.id}/storyboard`;
    const editorAfterSnapshot = await request(editorUrl, {
      headers: { Cookie: secondCookie },
    });
    assert.equal(editorAfterSnapshot.status, 200);
    const reviewUrl = `/storyboards/${manualVersion.id}?from=editor`;
    const editorHtml = await editorAfterSnapshot.text();
    assert.ok(editorHtml.includes(`href="${reviewUrl}"`));
    assert.doesNotMatch(editorHtml, />Save and review<\/button>/);
    const editorReview = await request(reviewUrl, {
      headers: { Cookie: secondCookie },
    });
    assert.equal(editorReview.status, 200);
    const editorReviewHtml = await editorReview.text();
    assert.ok(
      editorReviewHtml.includes(`href="${editorUrl}">Back to editor`),
    );
    assert.doesNotMatch(editorReviewHtml, /This is the saved source\./);
    const comparisonPage = await request(`/storyboards/${manualVersion.id}`, {
      headers: { Cookie: secondCookie },
    });
    assert.equal(comparisonPage.status, 200);
    const comparison = await comparisonPage.text();
    assert.match(comparison, /Removed from this version/);
    assert.match(comparison, /Scene order changed/);
    assert.deepEqual(
      (await readVersion(baseline.id)).content,
      baseline.content,
    );
    const replaySnapshot = await versionPost(
      "storyboard-snapshots",
      snapshotInput,
      snapshotKey,
    );
    assert.equal(
      (await replaySnapshot.json()).data.storyboardId,
      manualVersion.id,
    );
    assert.equal(replaySnapshot.headers.get("idempotency-replayed"), "true");

    const reviseKey = randomBytes(16).toString("hex");
    const revisedInput = {
      expectedDraftRevision: working.revision,
      instruction: "Add a kicker to the compass example.",
      source: {
        kind: "storyboard",
        id: manualVersion.id,
        hash: manualVersion.contentHash,
      },
      sceneId: workingPlan.scenes[1].id,
    };
    assert.equal(
      (await versionPost("revisions", revisedInput, reviseKey, firstCookie))
        .status,
      404,
    );
    const queued = await versionPost("revisions", revisedInput, reviseKey);
    assert.equal(queued.status, 202);
    const queuedRow = (await queued.json()).data;
    const queuedReplay = await versionPost(
      "revisions",
      revisedInput,
      reviseKey,
    );
    assert.equal(queuedReplay.status, 202);
    assert.equal((await queuedReplay.json()).data.id, queuedRow.id);
    assert.equal(
      (
        await versionPost(
          "revisions",
          { ...revisedInput, instruction: "Different" },
          reviseKey,
        )
      ).status,
      409,
    );
    assert.equal(
      (await versionPost("storyboard-snapshots", snapshotInput)).status,
      409,
    );
    await storyReceipts.updateOne(
      { _id: queuedRow.id },
      { $set: { deadline: new Date(0) } },
    );
    const expiredRevision = await versionPost(
      "revisions",
      revisedInput,
      reviseKey,
    );
    assert.equal(expiredRevision.status, 200);
    assert.equal(
      (await expiredRevision.json()).data.errorCode,
      "QUEUE_EXPIRED",
    );
    const replacement = await versionPost("revisions", revisedInput);
    assert.equal(replacement.status, 202);
    storyWorker = spawn(
      process.execPath,
      [
        "--conditions=react-server",
        "--import",
        "./tests/idea-providers.fixture.mjs",
        "scripts/storyboard-worker.ts",
      ],
      {
        env: { ...env, GEMINI_API_KEY: "fixture-gemini" },
        windowsHide: true,
      },
    );
    workerStopped = once(storyWorker, "exit");
    let workerOutput = "";
    storyWorker.stdout?.on("data", (chunk) => {
      workerOutput += chunk.toString();
    });
    storyWorker.stderr?.on("data", (chunk) => {
      workerOutput += chunk.toString();
    });
    let resultRow = (await replacement.json()).data;
    for (
      let attempt = 0;
      attempt < 100 &&
      resultRow.state === "running" &&
      storyWorker.exitCode === null;
      attempt++
    ) {
      await setTimeout(100);
      resultRow = (
        await (
          await projectRequest(
            `${versionBase}/storyboard-requests/latest`,
            "GET",
            secondCookie,
          )
        ).json()
      ).data;
    }
    assert.equal(
      resultRow.state,
      "completed",
      workerOutput + JSON.stringify(resultRow),
    );
    const conversation = (
      await (
        await projectRequest(`${versionBase}/revisions`, "GET", secondCookie)
      ).json()
    ).data;
    assert.equal(conversation[0].instruction, revisedInput.instruction);
    assert.equal(conversation[0].storyboardId, resultRow.storyboardId);
    const revisedVersion = await readVersion(resultRow.storyboardId);
    assert.equal(revisedVersion.parentId, manualVersion.id);
    assert.equal(revisedVersion.origin, "revision");
    assert.deepEqual(revisedVersion.changedSceneIds, [revisedInput.sceneId]);
    assert.equal((await versionDraft()).contentHash, working.contentHash);

    const approvalKey = randomBytes(16).toString("hex");
    const approvalInput = {
      storyboardId: revisedVersion.id,
      expectedDraftRevision: working.revision,
      expectedDraftHash: working.contentHash,
      expectedContentHash: revisedVersion.contentHash,
      approve: true,
    };
    assert.equal(
      (
        await versionPost(
          "storyboard-approvals",
          approvalInput,
          approvalKey,
          firstCookie,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await versionPost(
          "storyboard-approvals",
          { ...approvalInput, expectedContentHash: "a".repeat(64) },
          approvalKey,
        )
      ).status,
      409,
    );
    const approvedResponse = await versionPost(
      "storyboard-approvals",
      approvalInput,
      approvalKey,
    );
    assert.equal(approvedResponse.status, 200);
    const approvedVersion = (await approvedResponse.json()).data;
    assert.equal(
      (await readVersion(revisedVersion.id)).approvalId,
      approvedVersion.id,
    );
    assert.equal((await readVersion(manualVersion.id)).approvalId, null);
    assert.equal(
      (await (await versionPost("storyboard-approvals", approvalInput)).json())
        .data.id,
      approvedVersion.id,
    );
    const generationInput = {
      storyboardId: revisedVersion.id,
      approvalId: approvedVersion.id,
      expectedDraftRevision: working.revision,
      expectedDraftHash: working.contentHash,
      expectedContentHash: revisedVersion.contentHash,
      confirm: true,
    };
    const queueKey = randomBytes(16).toString("hex");
    const queue = (key = randomBytes(16).toString("hex")) =>
      versionPost("generations", generationInput, key);
    const readJob = (id: string, cookie = secondCookie) =>
      request(`/api/jobs/${id}`, { headers: { Cookie: cookie } });
    const cancelKey = randomBytes(16).toString("hex");
    const cancel = (
      id: string,
      expectedRevision: number,
      key = randomBytes(16).toString("hex"),
    ) =>
      request(`/api/jobs/${id}/cancel`, {
        method: "POST",
        headers: {
          Cookie: secondCookie,
          Origin: origin,
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify({ expectedRevision }),
      });
    const tokenId = `apr_${"a".repeat(32)}`;
    assert.equal(
      (
        await versionPost("generations", {
          ...generationInput,
          approvalId: tokenId,
        })
      ).status,
      409,
    );
    assert.equal(
      (await versionPost("generations", generationInput, queueKey, firstCookie))
        .status,
      404,
    );
    const unsigned = await request("/api/inngest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(unsigned.status, 401);
    const [firstGenerationResponse, repeatedGenerationResponse] =
      await Promise.all([queue(queueKey), queue(queueKey)]);
    assert.equal(firstGenerationResponse.status, 202);
    assert.equal(repeatedGenerationResponse.status, 202);
    const initialJob = (await firstGenerationResponse.json()).data;
    assert.deepEqual(
      (await repeatedGenerationResponse.json()).data,
      initialJob,
    );
    assert.equal(
      [firstGenerationResponse, repeatedGenerationResponse].filter(
        (res) => res.headers.get("idempotency-replayed") === "true",
      ).length,
      1,
    );
    assert.equal(initialJob.inputSnapshot, undefined);
    assert.equal((await readJob(initialJob.id, firstCookie)).status, 404);
    assert.equal((await queue()).status, 409);
    assert.equal((await cancel(initialJob.id, 2)).status, 409);
    const cancelled = await cancel(initialJob.id, 1, cancelKey);
    assert.equal(cancelled.status, 200);
    const cancelledView = (await cancelled.json()).data;
    assert.equal(cancelledView.state, "cancelled");
    assert.deepEqual(
      (await (await cancel(initialJob.id, 1, cancelKey)).json()).data,
      cancelledView,
    );
    let eventsSent = 0;
    await dispatchGeneration(db, async () => {
      eventsSent++;
    });
    assert.equal(eventsSent, 0);

    const dispatched = (await (await queue()).json()).data;
    await dispatchGeneration(db, async () => {
      throw new Error("fixture transport unavailable");
    });
    const pending = await outbox(db).findOne({ jobId: dispatched.id });
    assert.equal(pending?.state, "pending");
    await outbox(db).updateOne(
      { jobId: dispatched.id },
      { $set: { availableAt: new Date(0) } },
    );
    await dispatchGeneration(db, async (event) => {
      assert.equal(event.id, pending?._id);
      assert.deepEqual(event.data, { jobId: dispatched.id });
      await Promise.all([
        runGeneration(db, event.data.jobId),
        runGeneration(db, event.data.jobId),
      ]);
      eventsSent++;
    });
    const prepared = (await (await readJob(dispatched.id)).json()).data;
    assert.equal(prepared.state, "needs_input");
    assert.equal(prepared.errorCode, "RENDERER_NOT_CONNECTED");
    assert.equal(prepared.attempt, 1);
    assert.equal(eventsSent, 1);

    const interrupted = (await (await queue()).json()).data;
    await jobs(db).updateOne(
      { _id: interrupted.id },
      {
        $set: { state: "running", stage: "checking", leaseUntil: new Date(0) },
        $inc: { fence: 1, attempt: 1, revision: 1 },
      },
    );
    await reconcileGeneration(db);
    const resumed = (await (await readJob(interrupted.id)).json()).data;
    assert.equal(resumed.state, "needs_input");
    assert.equal(resumed.attempt, 2);

    const running = (await (await queue()).json()).data;
    await jobs(db).updateOne(
      { _id: running.id },
      {
        $set: {
          state: "running",
          stage: "checking",
          leaseUntil: new Date(Date.now() + 90_000),
        },
      },
    );
    const cancellation = await cancel(running.id, 1);
    assert.equal(cancellation.status, 200);
    assert.equal((await cancellation.json()).data.state, "cancel_requested");
    await reconcileGeneration(db);
    assert.equal(
      (await (await readJob(running.id)).json()).data.state,
      "cancelled",
    );
    const expiredGeneration = (await (await queue()).json()).data;
    await jobs(db).updateOne(
      { _id: expiredGeneration.id },
      { $set: { deadlineAt: new Date(0) } },
    );
    await reconcileGeneration(db);
    assert.equal(
      (await (await readJob(expiredGeneration.id)).json()).data.errorCode,
      "QUEUE_EXPIRED",
    );

    const restoredResponse = await versionPost("draft/restore", {
      ...applyVersion,
      expectedDraftRevision: working.revision,
    });
    assert.equal(restoredResponse.status, 200);
    const restored = (await restoredResponse.json()).data;
    assert.deepEqual(restored.editablePlan, baseline.content);
    assert.equal(restored.planStale, true);
    assert.equal(
      (await versionPost("storyboard-approvals", approvalInput)).status,
      409,
    );
    const approvalReplay = await versionPost(
      "storyboard-approvals",
      approvalInput,
      approvalKey,
    );
    assert.equal(approvalReplay.headers.get("idempotency-replayed"), "true");
    assert.deepEqual((await approvalReplay.json()).data, approvedVersion);
    assert.equal((await readVersion(revisedVersion.id)).state, "approved");
    assert.equal((await queue()).status, 409);
    const generationReplay = await queue(queueKey);
    assert.equal(generationReplay.headers.get("idempotency-replayed"), "true");
    assert.deepEqual((await generationReplay.json()).data, initialJob);

    const mediaProjectResponse = await projectRequest(
      "",
      "POST",
      firstCookie,
      { title: "Private media" },
      randomBytes(16).toString("hex"),
    );
    assert.equal(mediaProjectResponse.status, 201);
    const { data: mediaProject } = await mediaProjectResponse.json();
    const ownerId = body.data.user.id;
    const assetScope = { ownerId, projectId: mediaProject.id };
    const mediaId = `ast_${"a".repeat(32)}`;
    const captionId = `ast_${"b".repeat(32)}`;
    const internalId = `ast_${"c".repeat(32)}`;
    const privateAssets = db.collection<Asset>("assets");
    const dataBytes = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const mediaDigest = createHash("sha256").update(dataBytes).digest("hex");
    const metadata = {
      size: dataBytes.length,
      etag: "r2-fixture",
      httpMetadata: { contentType: "video/mp4" },
      customMetadata: { sha256: mediaDigest },
    };
    const assetTime = new Date();
    const insertMedia = (
      _id: string,
      kind: AssetKind,
      contentType: MediaMime,
      suffix: string,
    ) =>
      privateAssets.insertOne({
        _id,
        ...assetScope,
        schemaVersion: 1,
        kind,
        state: "ready",
        contentType,
        sha256: mediaDigest,
        objectKey: `owners/${digest(ownerId)}/projects/${mediaProject.id}/assets/${_id}.${suffix}`,
        bytes: dataBytes.length,
        createdAt: assetTime,
        updatedAt: assetTime,
        readyAt: assetTime,
        producerFingerprint: digest(_id),
      });
    await insertMedia(mediaId, "video", "video/mp4", "mp4");
    await insertMedia(captionId, "captions", "text/vtt", "vtt");
    await insertMedia(internalId, "timeline", "application/json", "json");
    const assetListPath = `/${mediaProject.id}/assets`;
    assert.equal(
      (await projectRequest(assetListPath, "GET", secondCookie)).status,
      404,
    );
    assert.equal(
      (await projectRequest(`${assetListPath}?limit=1&limit=2`)).status,
      422,
    );
    const firstAssets = await (
      await projectRequest(`${assetListPath}?limit=1`)
    ).json();
    assert.equal(firstAssets.data[0].id, mediaId);
    assert.equal(firstAssets.data[0].objectKey, undefined);
    assert.equal(firstAssets.page.nextCursor, mediaId);
    const laterAssets = await (
      await projectRequest(`${assetListPath}?cursor=${mediaId}`)
    ).json();
    assert.deepEqual(
      laterAssets.data.map(({ id }: { id: string }) => id),
      [captionId, internalId],
    );
    assert.equal(
      (
        await projectRequest(
          `/${mediaProject.id}`,
          "DELETE",
          firstCookie,
          { expectedRevision: 1, confirm: true },
          randomBytes(16).toString("hex"),
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await request(`/projects/${mediaProject.id}/media`, {
          headers: { Cookie: secondCookie },
        })
      ).status,
      404,
    );

    const accessMedia = (
      id: string,
      purpose: string,
      cookie = firstCookie,
      source = origin,
    ) => post(`/api/assets/${id}/access`, { purpose }, { cookie, source });
    assert.equal(
      (await accessMedia(mediaId, "preview", secondCookie)).status,
      404,
    );
    assert.equal(
      (await accessMedia(mediaId, "preview", firstCookie, "https://other.test"))
        .status,
      403,
    );
    assert.equal((await accessMedia(captionId, "preview")).status, 422);
    assert.equal((await accessMedia(internalId, "download")).status, 422);
    const issued = await accessMedia(mediaId, "preview");
    assert.equal(issued.status, 200);
    const { data: mediaGrant } = await issued.json();
    assert.equal(mediaGrant.objectKey, undefined);
    const mediaToken = new URL(mediaGrant.url).pathname.split("/").at(-1);
    assert.ok(mediaToken);
    const grantRow = await db
      .collection("mediaGrants")
      .findOne({ tokenHash: digest(mediaToken) });
    assert.ok(grantRow);
    assert.equal(grantRow.token, undefined);
    let objectPresent = true;
    const bucket: MediaBucket = {
      async head() {
        return objectPresent ? metadata : null;
      },
      async get(_key, options) {
        assert.equal(options.onlyIf.etagMatches, metadata.etag);
        const data = options.range
          ? dataBytes.slice(
              options.range.offset,
              options.range.offset + options.range.length,
            )
          : dataBytes;
        return { ...metadata, body: new Response(data).body ?? undefined };
      },
    };
    const gateway = (url: string, init?: RequestInit) =>
      serveMedia(new Request(url, init), {
        MEDIA_APP_ORIGIN: origin,
        MEDIA_SERVICE_SECRET: mediaSecret,
        MEDIA_BUCKET: bucket,
      });
    const ranged = await gateway(mediaGrant.url, {
      headers: { Range: "bytes=2-4", Origin: origin },
    });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get("content-range"), "bytes 2-4/8");
    assert.equal(ranged.headers.get("access-control-allow-origin"), origin);
    assert.deepEqual(
      new Uint8Array(await ranged.arrayBuffer()),
      dataBytes.slice(2, 5),
    );
    for (const range of ["bytes=-2", "bytes=8-9"]) {
      const headMedia = await gateway(mediaGrant.url, {
        method: "HEAD",
        headers: { Range: range },
      });
      assert.equal(headMedia.status, 200);
      assert.equal(headMedia.headers.get("content-length"), "8");
      assert.equal(headMedia.headers.get("content-range"), null);
      assert.equal(await headMedia.text(), "");
    }
    assert.equal(
      (await gateway(mediaGrant.url, { headers: { Range: "bytes=0-1,3-4" } }))
        .status,
      416,
    );
    assert.equal(
      (
        await gateway(mediaGrant.url, {
          headers: { Origin: "https://other.test" },
        })
      ).status,
      404,
    );
    const downloadGrant = (
      await (await accessMedia(mediaId, "download")).json()
    ).data;
    assert.match(
      (await gateway(downloadGrant.url)).headers.get("content-disposition") ??
        "",
      /^attachment;/,
    );
    objectPresent = false;
    assert.equal((await gateway(mediaGrant.url)).status, 404);
    objectPresent = true;
    const signatureBody = JSON.stringify({ token: mediaToken, method: "GET" });
    const nonce = crypto.randomUUID();
    const time = String(Date.now());
    const signedServiceRequest = {
      method: "POST",
      body: signatureBody,
      headers: {
        "Content-Type": "application/json",
        "x-media-time": time,
        "x-media-nonce": nonce,
        "x-media-signature": await mediaSignature(
          mediaSecret,
          signatureBody,
          time,
          nonce,
        ),
      },
    };
    assert.equal(
      (await request(mediaAuthorizePath, signedServiceRequest)).status,
      200,
    );
    assert.equal(
      (await request(mediaAuthorizePath, signedServiceRequest)).status,
      404,
    );
    assert.equal(
      (await post(`/api/assets/${mediaId}/revoke`, {}, { cookie: firstCookie }))
        .status,
      200,
    );
    assert.equal((await gateway(mediaGrant.url)).status, 404);
    assert.equal((await gateway(downloadGrant.url)).status, 404);
    const expiring = (await (await accessMedia(mediaId, "preview")).json())
      .data;
    await db
      .collection("mediaGrants")
      .updateOne(
        { tokenHash: digest(new URL(expiring.url).pathname.slice(7)) },
        { $set: { expiresAt: new Date(0) } },
      );
    assert.equal((await gateway(expiring.url)).status, 404);
    const tombstoneGrant = (
      await (await accessMedia(mediaId, "preview")).json()
    ).data;
    await db
      .collection<{ _id: string }>("projects")
      .updateOne({ _id: mediaProject.id }, { $set: { deletedAt: new Date() } });
    assert.equal((await gateway(tombstoneGrant.url)).status, 404);
    assert.equal((await projectRequest(assetListPath)).status, 404);

    const voiceList = await request("/api/voices", { headers: voiceHeaders });
    const {
      data: [voice],
    } = await voiceList.json();
    assert.deepEqual(Object.keys(voice).sort(), ["id", "name", "previewPath"]);
    assert.equal(voice.id, "daniel-test");
    assert.equal((await request(voice.previewPath)).status, 401);
    const audio = await request(voice.previewPath, { headers: voiceHeaders });
    assert.equal(audio.headers.get("Content-Type"), "audio/mpeg");
    assert.equal(audio.headers.get("Cache-Control"), "private, no-store");
    const audioBytes = new Uint8Array(await audio.arrayBuffer());
    assert.deepEqual([...audioBytes.slice(0, 4)], [0xff, 0xfb, 0x90, 0x04]);
    const preferenceOwner = (await (await sessionView(secondCookie)).json())
      .data.user.id;
    const preferenceTime = new Date();
    await db
      .collection<{ _id: string } & import("mongodb").Document>("preferences")
      .insertOne({
        _id: `pref_${randomBytes(16).toString("hex")}`,
        ownerId: preferenceOwner,
        schemaVersion: 1,
        createdAt: preferenceTime,
        updatedAt: preferenceTime,
        revision: 1,
        timezone: "Asia/Kolkata",
        defaultVoicePreset: "legacy-fixture",
      });
    const projectForPreferences = async (title: string) => {
      const response = await projectRequest(
        "",
        "POST",
        secondCookie,
        { title },
        randomBytes(16).toString("hex"),
      );
      assert.equal(response.status, 201);
      return (await response.json()).data.id as string;
    };
    const beforePreferenceSave = await projectForPreferences(
      "Previous preferences",
    );
    const preferencesUpdated = await preferenceRequest(secondCookie, {
      expectedRevision: 1,
      defaultVoicePreset: "daniel-test",
      timezone: "UTC",
    });
    assert.equal(preferencesUpdated.status, 200);
    const afterPreferenceSave = await projectForPreferences("New preferences");
    const draftVoice = async (id: string) =>
      (await (await projectRequest(`/${id}/draft`, "GET", secondCookie)).json())
        .data.voicePreset;
    assert.equal(await draftVoice(beforePreferenceSave), "legacy-fixture");
    assert.equal(await draftVoice(afterPreferenceSave), "daniel-test");
    assert.equal(
      (
        await projectRequest(
          `/${idea.id}`,
          "DELETE",
          firstCookie,
          { expectedRevision: 1, confirm: true },
          randomBytes(16).toString("hex"),
        )
      ).status,
      409,
    );

    await db
      .collection("internalAccess")
      .updateOne({ normalizedEmail: email }, { $set: { enabled: false } });
    assert.equal((await sessionView(firstCookie)).status, 403);
    assert.equal(
      (await dashboard(firstCookie)).headers.get("location"),
      "/sign-in",
    );
    await operator(["disable", email, "test-operator"]);
    assert.equal((await sessionView(firstCookie)).status, 401);
    assert.equal((await login(email)).status, 401);
    assert.equal((await sessionView(secondCookie)).status, 200);

    assert.equal(
      (
        await post(
          "/api/session/sign-out",
          {},
          { cookie: secondCookie, source: null },
        )
      ).status,
      403,
    );
    const signedOut = await post(
      "/api/session/sign-out",
      {},
      { cookie: secondCookie },
    );
    assert.equal(signedOut.status, 204);
    assert.match(signedOut.headers.getSetCookie().join("\n"), /max-age=0/i);
    assert.equal((await sessionView(secondCookie)).status, 401);
    assert.equal(
      (await post("/api/session/sign-out", {}, { cookie: secondCookie }))
        .status,
      204,
    );

    const relogin = await login(otherEmail);
    assert.equal(relogin.status, 200);
    const expiredCookie = cookieHeader(relogin);
    assert.deepEqual(await currentPreferences(expiredCookie), {
      revision: 2,
      timezone: "UTC",
      defaultVoicePreset: "daniel-test",
    });
    await db
      .collection("session")
      .updateMany({}, { $set: { expiresAt: new Date(0) } });
    assert.equal((await sessionView(expiredCookie)).status, 401);
    assert.equal(
      (await dashboard(expiredCookie)).headers.get("location"),
      "/sign-in",
    );

    const httpsOrigin = "https://studio.example.test";
    const secureEngine = createAuthEngine(db, {
      origin: httpsOrigin,
      secret,
      secure: true,
    });
    const secureLogin = await signInWithPassword(
      secureEngine,
      { email: otherEmail, password },
      new Headers({ origin: httpsOrigin }),
    );
    assert.equal(secureLogin.status, 200);
    const secureCookie = secureLogin.headers
      .getSetCookie()
      .find((entry) => entry.startsWith("__Secure-videxplain.session_token="));
    assert.ok(secureCookie);
    assert.match(secureCookie, /; Secure(?:;|$)/i);

    const recoveryPath = "/api/session/reset-password";
    async function issueLink(address: string) {
      const output = await operator(["recovery", address, "recovery-fixture"]);
      const url = new URL(output.trim());
      assert.equal(url.origin, origin);
      assert.equal(url.pathname, "/reset-password");
      assert.equal(url.search, "");
      const token = new URLSearchParams(url.hash.slice(1)).get("token");
      assert.ok(token);
      return token;
    }
    assert.equal(
      (await post("/api/auth/request-password-reset", { email: otherEmail }))
        .status,
      404,
    );
    assert.match(
      await operator(["recovery", email, "recovery-fixture"], "", 1),
      /active approved account/,
    );
    assert.match(
      await operator(["recovery", rogueEmail, "recovery-fixture"], "", 1),
      /active approved account/,
    );

    const expiredToken = await issueLink(otherEmail);
    const verification = await db.collection("verification").findOne();
    assert.ok(verification);
    assert.ok(!verification.identifier.includes(expiredToken));
    const lifetime =
      verification.expiresAt.getTime() - verification.createdAt.getTime();
    assert.ok(lifetime > 0 && lifetime <= 15 * 60 * 1000);
    await db
      .collection("verification")
      .updateOne(
        { _id: verification._id },
        { $set: { expiresAt: new Date(0) } },
      );
    const candidates = [
      randomBytes(16).toString("hex"),
      randomBytes(16).toString("hex"),
    ];
    assert.equal(
      (
        await post(recoveryPath, {
          token: expiredToken,
          newPassword: candidates[0],
        })
      ).status,
      400,
    );

    const thirdEmail = "third@example.test";
    await operator(
      ["provision", thirdEmail, "Third Creator", "test-operator"],
      `${password}\n`,
    );
    const thirdLogin = await login(thirdEmail);
    assert.equal(thirdLogin.status, 200);
    const thirdCookie = cookieHeader(thirdLogin);
    const recoverySessions = [
      cookieHeader(await login(otherEmail)),
      cookieHeader(await login(otherEmail)),
    ];
    for (const cookie of recoverySessions)
      assert.equal((await sessionView(cookie)).status, 200);

    const token = await issueLink(otherEmail);
    const recoveryPage = await request(`/reset-password#token=${token}`);
    assert.equal(recoveryPage.status, 200);
    const recoveryHtml = await recoveryPage.text();
    assert.match(recoveryHtml, /no-referrer/);
    assert.ok(
      !recoveryHtml.includes(token),
      "The fragment token must stay out of server HTML.",
    );
    assert.equal(
      (
        await post(
          recoveryPath,
          { token, newPassword: candidates[0] },
          { source: null },
        )
      ).status,
      403,
    );
    assert.equal(
      (await post(recoveryPath, { token, newPassword: "X".repeat(11) })).status,
      422,
    );
    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal((await login(otherEmail, "incorrect")).status, 401);
    }
    assert.equal((await login(otherEmail)).status, 429);
    const ipSubject = createHmac("sha256", secret)
      .update("sign-in:ip:unavailable")
      .digest("hex");
    const buckets = db.collection("rateLimitBuckets");
    const ipBucket = await buckets.findOne(
      { subjectHash: ipSubject },
      { sort: { windowStart: -1 } },
    );
    assert.ok(ipBucket);

    const checkedPassword = Promise.withResolvers<void>();
    const resumeSignIn = Promise.withResolvers<void>();
    const { password: credentialPassword } = await operatorEngine.$context;
    const verifyPassword = credentialPassword.verify;
    credentialPassword.verify = async (input) => {
      const valid = await verifyPassword(input);
      if (valid) {
        checkedPassword.resolve();
        await resumeSignIn.promise;
      }
      return valid;
    };
    const pendingSignIn = signInWithPassword(
      operatorEngine,
      { email: otherEmail, password },
      new Headers({ origin }),
    );
    let attempts: Response[];
    let overlappingSignIn: Response;
    try {
      await Promise.race([
        checkedPassword.promise,
        pendingSignIn.then(() => {
          throw new Error("Sign-in ended before the credential was checked.");
        }),
      ]);
      attempts = await Promise.all(
        candidates.map((newPassword) =>
          post(recoveryPath, { token, newPassword }),
        ),
      );
    } finally {
      resumeSignIn.resolve();
      overlappingSignIn = await pendingSignIn;
    }
    assert.equal(overlappingSignIn.status, 401);
    assert.equal(overlappingSignIn.headers.getSetCookie().length, 0);
    assert.equal(
      (await buckets.findOne({ _id: ipBucket._id }))?.count,
      ipBucket.count,
    );
    assert.deepEqual(
      attempts.map((attempt) => attempt.status).sort(),
      [204, 400],
    );
    const winner =
      candidates[attempts.findIndex((attempt) => attempt.status === 204)];
    assert.equal(
      (await post(recoveryPath, { token, newPassword: candidates[0] })).status,
      400,
    );
    for (const cookie of recoverySessions)
      assert.equal((await sessionView(cookie)).status, 401);
    assert.equal((await sessionView(thirdCookie)).status, 200);
    assert.equal((await login(otherEmail)).status, 401);
    assert.equal((await login(otherEmail, winner)).status, 200);

    const disabledToken = await issueLink(thirdEmail);
    await operator(["disable", thirdEmail, "test-operator"]);
    assert.equal(
      (
        await post(recoveryPath, {
          token: disabledToken,
          newPassword: candidates[0],
        })
      ).status,
      400,
    );
  } finally {
    if (storyWorker) {
      if (storyWorker.exitCode === null) storyWorker.kill();
      await workerStopped;
    }
    if (web) {
      if (web.exitCode === null) web.kill();
      await stopped;
    }
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  }
});
