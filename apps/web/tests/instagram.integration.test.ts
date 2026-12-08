import assert from "node:assert/strict";
import { createDecipheriv, randomBytes } from "node:crypto";
import test from "node:test";
import { MongoClient } from "mongodb";
import { parseAuthOrigin } from "../src/auth/config.ts";
import { applyDatabaseFoundation } from "../src/db/foundation.ts";
import { instagramConfig, instagramScopes } from "../src/instagram/config.ts";
import {
  applyInstagramSchema,
  verifyInstagramSchema,
} from "../src/instagram/migration.ts";
import {
  exchangeInstagramCode,
  instagramAuthorization,
} from "../src/instagram/provider.ts";
import {
  beginConnection,
  claimConnection,
  connectionAccessToken,
  connections,
  disconnectInstagram,
  failConnection,
  finishConnection,
  readConnection,
} from "../src/instagram/repository.ts";
import { transaction } from "../src/jobs/repository.ts";
import { applyProjectSchema } from "../src/projects/migration.ts";
import { activeDestination } from "../src/publishing/repository.ts";

const fixtureConfig = instagramConfig("https://studio.example.test", {
  INSTAGRAM_APP_ID: "1234",
  INSTAGRAM_APP_SECRET: "fixture-app-secret",
  INSTAGRAM_TOKEN_KEY: randomBytes(32).toString("hex"),
});
assert.ok(fixtureConfig);
const config = fixtureConfig;
const unified = { ...config, configurationId: "8901" };

test("Unified Login verifies the grant and connects the single assigned Instagram account", async () => {
  const url = new URL(instagramAuthorization(unified, "state-fixture"));
  assert.equal(
    url.origin + url.pathname,
    "https://www.facebook.com/dialog/oauth",
  );
  assert.equal(url.searchParams.get("client_id"), unified.appId);
  assert.equal(url.searchParams.get("config_id"), unified.configurationId);
  assert.equal(url.searchParams.get("redirect_uri"), unified.redirect);
  assert.equal(url.searchParams.get("state"), "state-fixture");
  assert.equal(url.searchParams.get("prompt"), "login");
  assert.equal(url.searchParams.has("scope"), false);

  const account = { id: "17841400000000000", username: "creator_fixture" };
  const scopes = ["instagram_basic", "instagram_content_publish"];
  function fixture(
    accounts = [account],
    granted = scopes,
    expiresAt = 0,
    next?: string,
  ) {
    return (async (input, init) => {
      const request = new URL(String(input));
      assert.equal(request.origin, "https://graph.facebook.com");
      assert.equal(init?.redirect, "error");
      const auth = new Headers(init?.headers).get("authorization");
      switch (request.pathname) {
        case `/${unified.version}/oauth/access_token`:
          assert.equal(request.searchParams.get("code"), "code-fixture");
          assert.equal(
            request.searchParams.get("redirect_uri"),
            unified.redirect,
          );
          return Response.json({ access_token: "system-token" });
        case `/${unified.version}/debug_token`:
          assert.equal(auth, `Bearer ${unified.appId}|${unified.secret}`);
          assert.equal(request.searchParams.get("input_token"), "system-token");
          return Response.json({
            data: {
              app_id: unified.appId,
              is_valid: true,
              scopes: granted,
              expires_at: expiresAt,
            },
          });
        case `/${unified.version}/me`:
          assert.equal(auth, "Bearer system-token");
          assert.equal(request.searchParams.get("fields"), "client_business_id");
          return Response.json({ client_business_id: "12345" });
        case `/${unified.version}/me/assigned_instagram_accounts`:
          assert.equal(auth, "Bearer system-token");
          return Response.json({ data: accounts, paging: { next } });
        default:
          throw Error("Unexpected Meta API request.");
      }
    }) satisfies typeof fetch;
  }
  const exchange = (send: typeof fetch) =>
    exchangeInstagramCode(unified, "code-fixture", send);
  assert.deepEqual(await exchange(fixture()), {
    account: { ...account, type: "PROFESSIONAL" },
    token: "system-token",
    expiresAt: null,
    unifiedLogin: { configurationId: unified.configurationId, businessId: "12345" },
  });
  const future = Math.floor(Date.now() / 1000) + 3600;
  assert.deepEqual(
    (await exchange(fixture([account], scopes, future))).expiresAt,
    new Date(future * 1000),
  );
  await assert.rejects(exchange(fixture([], scopes)), { outcome: "ineligible" });
  await assert.rejects(exchange(fixture([account], ["instagram_basic"])), {
    outcome: "permissions_denied",
  });
  await assert.rejects(exchange(fixture([account], scopes, 1)), {
    outcome: "provider_error",
  });
  await assert.rejects(
    exchange(fixture([account], scopes, 0, "https://graph.facebook.com/next")),
    { outcome: "multiple_accounts" },
  );
});

test("the direct provider checks grants and resolves the authenticated professional profile", async () => {
  const url = new URL(instagramAuthorization(config, "state-fixture"));
  assert.deepEqual(url.searchParams.get("scope")?.split(","), [
    ...instagramScopes,
  ]);
  assert.equal(url.searchParams.get("redirect_uri"), config.redirect);
  assert.equal(url.searchParams.get("enable_fb_login"), "false");
  assert.equal(url.searchParams.get("state"), "state-fixture");

  const calls: string[] = [];
  const result = await exchangeInstagramCode(
    config,
    "code-fixture",
    async (input, init) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      assert.equal(init?.redirect, "error");
      if (calls.length === 1) {
        assert.ok(init?.body instanceof URLSearchParams);
        assert.equal(init.method, "POST");
        assert.equal(init.body.get("redirect_uri"), config.redirect);
        return Response.json({
          data: [
            {
              access_token: "short-token",
              permissions: instagramScopes.join(","),
            },
          ],
        });
      }
      if (calls.length === 2)
        return Response.json({ access_token: "long-token", expires_in: 7200 });
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        "Bearer long-token",
      );
      return Response.json({
        data: [{ user_id: "17841400000000000", username: "creator_fixture" }],
      });
    },
  );
  assert.deepEqual(calls, [
    "/oauth/access_token",
    "/access_token",
    `/${config.version}/me`,
  ]);
  assert.equal(result.account.id, "17841400000000000");
  assert.equal(result.account.type, "PROFESSIONAL");
  await assert.rejects(
    exchangeInstagramCode(config, "code-fixture", async () =>
      Response.json({
        access_token: "short-token",
        permissions: [instagramScopes[0]],
      }),
    ),
    { outcome: "permissions_denied" },
  );
});

test("Instagram configuration uses the canonical auth origin", () => {
  const origin = parseAuthOrigin("https://studio.example.test/");
  assert.ok(origin);
  const provider = instagramConfig(origin.origin, {
    INSTAGRAM_APP_ID: "1234",
    INSTAGRAM_APP_SECRET: "fixture-app-secret",
    INSTAGRAM_TOKEN_KEY: randomBytes(32).toString("hex"),
    INSTAGRAM_REDIRECT_URI: config.redirect,
  });
  assert.equal(provider?.redirect, config.redirect);
});

test("connection claims, destination changes and disconnects stay scoped to the owner and session", async () => {
  const uri = process.env.MONGODB_TEST_URI;
  assert.ok(uri, "Set MONGODB_TEST_URI to a disposable replica set.");
  const client = new MongoClient(uri);
  const db = client.db(
    `videxplain_instagram_test_${randomBytes(12).toString("hex")}`,
  );
  const owner = "instagram-fixture-owner";
  const other = "instagram-fixture-other";
  const session = "instagram-fixture-session";
  const result = {
    account: {
      id: "123456",
      username: "first_fixture",
      type: "CREATOR" as const,
    },
    token: "fixture-password-free-token",
    expiresAt: new Date(Date.now() + 30 * 86_400_000),
  };
  async function claim(user = owner) {
    const attempt = await beginConnection(db, user, session, config);
    const receipt = await claimConnection(
      db,
      user,
      session,
      config,
      attempt.nonce,
    );
    assert.ok(receipt);
    return receipt;
  }
  try {
    await applyDatabaseFoundation(db);
    await applyProjectSchema(db);
    assert.equal(await applyInstagramSchema(db), "applied");
    assert.equal(await applyInstagramSchema(db), "already applied");
    await verifyInstagramSchema(db);

    const initial = await beginConnection(db, owner, session, config);
    assert.equal(
      await claimConnection(db, other, session, config, initial.nonce),
      null,
    );
    assert.equal(
      await claimConnection(
        db,
        owner,
        "different-session",
        config,
        initial.nonce,
      ),
      null,
    );
    const old = await claimConnection(
      db,
      owner,
      session,
      config,
      initial.nonce,
    );
    assert.ok(old);
    assert.equal(
      await claimConnection(db, owner, session, config, initial.nonce),
      null,
    );
    const first = await claim();
    assert.equal(await finishConnection(db, old, config, result), false);
    assert.equal(await finishConnection(db, first, config, result), true);
    assert.equal(await finishConnection(db, first, config, result), false);

    const view = await readConnection(db, owner, config);
    assert.ok(view);
    assert.equal(view.account?.username, result.account.username);
    assert.equal(view.publishingAvailable, false);
    assert.equal(JSON.stringify(view).includes(result.token), false);
    assert.equal(await readConnection(db, other), null);

    const row = await db
      .collection("instagramConnections")
      .findOne({ ownerId: owner });
    assert.ok(row?.encryptedToken);
    const { nonce, ciphertext, tag } = row.encryptedToken;
    const cipher = createDecipheriv(
      "aes-256-gcm",
      config.key,
      Buffer.from(nonce, "base64url"),
    );
    cipher.setAAD(Buffer.from(JSON.stringify([owner, row._id, config.appId])));
    cipher.setAuthTag(Buffer.from(tag, "base64url"));
    assert.equal(
      Buffer.concat([
        cipher.update(Buffer.from(ciphertext, "base64url")),
        cipher.final(),
      ]).toString(),
      result.token,
    );

    await failConnection(db, await claim());
    assert.equal((await readConnection(db, owner))?.revision, view.revision);
    const expiring = await beginConnection(db, owner, session, config);
    await db
      .collection("oauthStates")
      .updateOne(
        { ownerId: owner, state: "pending" },
        { $set: { expiresAt: new Date(Date.now() - 1000) } },
      );
    assert.equal(
      await claimConnection(db, owner, session, config, expiring.nonce),
      null,
    );
    await assert.rejects(
      finishConnection(db, await claim(other), config, result),
      { code: "INSTAGRAM_ACCOUNT_CONFLICT" },
    );
    assert.equal((await readConnection(db, other))?.state, "disconnected");

    assert.equal(
      await finishConnection(db, await claim(), config, result),
      true,
    );
    assert.equal(
      (await readConnection(db, owner))?.destinationEpoch,
      view.destinationEpoch,
    );
    assert.equal(
      await finishConnection(db, await claim(), config, {
        ...result,
        account: { ...result.account, id: "98765", username: "second_fixture" },
      }),
      true,
    );
    const switched = await readConnection(db, owner);
    assert.ok(switched);
    assert.equal(switched.destinationEpoch, view.destinationEpoch + 1);
    const inFlight = await claim();
    const command = randomBytes(16).toString("hex");
    const disconnected = await disconnectInstagram(
      db,
      owner,
      command,
      switched.revision,
    );
    assert.equal(disconnected.data.connection.state, "disconnected");
    assert.deepEqual(
      await disconnectInstagram(db, owner, command, switched.revision),
      { ...disconnected, replayed: true },
    );
    assert.equal(await finishConnection(db, inFlight, config, result), false);
    assert.equal(
      (await db.collection("instagramConnections").findOne({ ownerId: owner }))
        ?.encryptedToken,
      undefined,
    );

    assert.equal(await finishConnection(db, await claim(), config, result), true);
    const attempt = await beginConnection(db, owner, session, unified);
    assert.equal(
      await claimConnection(db, owner, session, config, attempt.nonce),
      null,
    );
    const unifiedReceipt = await claimConnection(
      db,
      owner,
      session,
      unified,
      attempt.nonce,
    );
    assert.ok(unifiedReceipt);
    assert.equal(
      await finishConnection(db, unifiedReceipt, unified, {
        ...result,
        expiresAt: null,
        unifiedLogin: {
          configurationId: unified.configurationId,
          businessId: "12345",
        },
      }),
      true,
    );
    const unifiedView = await readConnection(db, owner, unified, true);
    assert.equal(unifiedView?.state, "connected");
    assert.equal(unifiedView?.expiresAt, null);
    assert.equal(unifiedView?.publishingAvailable, true);
    assert.equal(
      (await readConnection(db, owner, config, true))?.state,
      "reconnect_required",
    );
    const stored = await connections(db).findOne({ ownerId: owner });
    assert.ok(stored?.encryptedToken);
    assert.equal(stored.expiresAt, undefined);
    assert.equal(connectionAccessToken(unified, stored), result.token);
    assert.throws(() => connectionAccessToken(config, stored));
    assert.equal(
      (await readConnection(db, owner, { ...unified, configurationId: "8902" }))
        ?.state,
      "reconnect_required",
    );
    const destination = {
      connectionId: stored._id,
      instagramUserId: result.account.id,
      destinationEpoch: stored.destinationEpoch,
    };
    const active = await transaction(db, (session) =>
      activeDestination(db, session, owner, unified, destination, true),
    );
    assert.equal(active.token, result.token);
    await assert.rejects(
      transaction(db, (session) =>
        activeDestination(db, session, owner, config, destination, true),
      ),
      { code: "RECONNECT_REQUIRED" },
    );
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
