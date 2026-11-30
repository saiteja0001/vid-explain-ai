import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createAuthEngine, signInWithPassword } from "../src/auth/engine.ts";
import { createDatabaseClient } from "../src/db/connection.ts";
import { applyDatabaseFoundation } from "../src/db/foundation.ts";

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

test("invite-only accounts, private sessions, throttling and revocation", async () => {
  const uri = process.env.MONGODB_TEST_URI;
  assert.ok(uri, "Set MONGODB_TEST_URI to a disposable MongoDB replica set.");
  const database = `videxplain_auth_test_${randomBytes(12).toString("hex")}`;
  const client = createDatabaseClient({ uri, database });
  const db = client.db(database);
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const secret = randomBytes(32).toString("hex");
  const password = randomBytes(16).toString("hex");
  const env = {
    ...process.env,
    MONGODB_URI: uri,
    MONGODB_MIGRATION_URI: uri,
    MONGODB_DATABASE: database,
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: secret,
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
        require.resolve("next/dist/bin/next"),
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      { env: { ...env, MONGODB_MIGRATION_URI: "" }, windowsHide: true },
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
      (await post(recoveryPath, { token, newPassword: "short" })).status,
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
