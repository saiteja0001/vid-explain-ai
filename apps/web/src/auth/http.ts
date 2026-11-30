import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { findActiveAccess } from "./access";
import { passwordResetInput, readAuthConfig, signInInput } from "./config";
import { signInWithPassword } from "./engine";
import { getWebAuth, readAdmittedSession } from "./runtime";
import { reserveSignInAttempt, SignInRateLimitError } from "./throttle";

const bodyLimit = 256 * 1024;
const credentialsMessage = "The email or password is incorrect.";

class SessionHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function verifyOrigin(request: Request) {
  const config = readAuthConfig(process.env);
  if (request.headers.get("origin") !== config.origin) {
    throw new SessionHttpError(
      403,
      "INVALID_ORIGIN",
      "Open the studio at its configured address and try again.",
    );
  }
}

async function readJson(request: Request) {
  const type = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (type !== "application/json") {
    throw new SessionHttpError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Send an application/json request.",
    );
  }
  if (Number(request.headers.get("content-length")) > bodyLimit) {
    throw new SessionHttpError(
      413,
      "PAYLOAD_TOO_LARGE",
      "The request is too large.",
    );
  }

  const reader = request.body?.getReader();
  if (reader) {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let text = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > bodyLimit) {
          throw new SessionHttpError(
            413,
            "PAYLOAD_TOO_LARGE",
            "The request is too large.",
          );
        }
        text += decoder.decode(value, { stream: true });
      }
      return JSON.parse(text + decoder.decode()) as unknown;
    } catch (error) {
      await reader.cancel().catch(() => {});
      if (error instanceof SessionHttpError) throw error;
    } finally {
      reader.releaseLock();
    }
  }
  throw new SessionHttpError(
    400,
    "INVALID_JSON",
    "Send a valid JSON request body.",
  );
}

function forwardCookies(source: Headers, destination: Headers) {
  for (const cookie of source.getSetCookie())
    destination.append("Set-Cookie", cookie);
}

async function sessionResponse(
  handler: (headers: Headers, requestId: string) => Promise<Response>,
  unavailableMessage = "Sign-in is temporarily unavailable.",
) {
  const requestId = `req_${randomBytes(16).toString("hex")}`;
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Request-Id": requestId,
  });
  try {
    return await handler(headers, requestId);
  } catch (error) {
    let failure = new SessionHttpError(
      503,
      "AUTH_UNAVAILABLE",
      unavailableMessage,
    );
    if (error instanceof SessionHttpError) failure = error;
    if (error instanceof SignInRateLimitError) {
      failure = new SessionHttpError(429, "RATE_LIMITED", error.message);
      headers.set("Retry-After", String(error.retryAfter));
    }
    return Response.json(
      {
        error: {
          code: failure.code,
          message: failure.message,
          requestId,
          retryable: failure.status === 503 || failure.status === 429,
        },
        meta: { requestId },
      },
      { status: failure.status, headers },
    );
  }
}

export function signIn(request: Request) {
  return sessionResponse(async (headers, requestId) => {
    verifyOrigin(request);
    const input = signInInput.safeParse(await readJson(request));
    if (!input.success) {
      throw new SessionHttpError(
        422,
        "VALIDATION_FAILED",
        "Enter a valid email and password.",
      );
    }
    const { engine, db, config } = await getWebAuth();
    const { internalAdapter } = await engine.$context;
    const { email } = input.data;
    const account = await internalAdapter.findUserByEmail(email, {
      includeAccounts: true,
    });
    const credential = account?.accounts.find(
      ({ providerId, accountId }) =>
        providerId === "credential" && accountId === account.user.id,
    );
    const release = await reserveSignInAttempt(
      db,
      config.secret,
      email,
      credential?.password,
      request.headers,
    );
    const result = await signInWithPassword(engine, input.data, request.headers);
    if (!result.ok) {
      const failure = (await result.json().catch(() => null)) as {
        code?: string;
      } | null;
      if (
        result.status === 401 ||
        failure?.code === "FAILED_TO_CREATE_SESSION"
      ) {
        throw new SessionHttpError(
          401,
          "INVALID_CREDENTIALS",
          credentialsMessage,
        );
      }
      throw new Error("Authentication engine failed.");
    }

    const cookies = result.headers.getSetCookie();
    const cookie = cookies.map((value) => value.split(";", 1)[0]).join("; ");
    const session = await readAdmittedSession(new Headers({ cookie }));
    if (session.status !== "active") {
      throw new SessionHttpError(
        401,
        "INVALID_CREDENTIALS",
        credentialsMessage,
      );
    }
    await release().catch(() => {
      // The reservation will expire if the database cannot release it.
    });
    forwardCookies(result.headers, headers);
    return Response.json(
      { data: session.data, meta: { requestId } },
      { headers },
    );
  });
}

export function getSession(request: Request) {
  return sessionResponse(async (headers, requestId) => {
    const session = await readAdmittedSession(request.headers);
    if (session.status === "disabled") {
      throw new SessionHttpError(
        403,
        "ACCESS_DISABLED",
        "This account no longer has studio access.",
      );
    }
    if (session.status !== "active") {
      throw new SessionHttpError(
        401,
        "UNAUTHENTICATED",
        "Sign in to continue.",
      );
    }
    return Response.json(
      { data: session.data, meta: { requestId } },
      { headers },
    );
  });
}

const signOutInput = z.strictObject({});

export function signOut(request: Request) {
  return sessionResponse(async (headers) => {
    verifyOrigin(request);
    if (!signOutInput.safeParse(await readJson(request)).success) {
      throw new SessionHttpError(
        422,
        "VALIDATION_FAILED",
        "Send an empty JSON object.",
      );
    }
    const { engine } = await getWebAuth();
    const result = await engine.api.signOut({
      headers: request.headers,
      asResponse: true,
    });
    if (!result.ok) throw new Error("Sign-out failed.");
    forwardCookies(result.headers, headers);
    return new Response(null, { status: 204, headers });
  });
}

function invalidRecoveryLink() {
  return new SessionHttpError(
    400,
    "INVALID_RECOVERY_LINK",
    "This recovery link is invalid or expired. Ask your studio operator for a new one.",
  );
}

export function resetPassword(request: Request) {
  return sessionResponse(async (headers) => {
    verifyOrigin(request);
    const input = passwordResetInput.safeParse(await readJson(request));
    if (!input.success) {
      throw new SessionHttpError(
        422,
        "VALIDATION_FAILED",
        "Use a recovery link and a new password of 12–128 characters.",
      );
    }

    const { engine, db } = await getWebAuth();
    const auth = await engine.$context;
    const verification = await auth.internalAdapter.findVerificationValue(
      `reset-password:${input.data.token}`,
    );
    if (!verification || verification.expiresAt.getTime() <= Date.now()) {
      throw invalidRecoveryLink();
    }
    const account = await auth.internalAdapter.findUserById(verification.value);
    if (!account || !(await findActiveAccess(db, account.id, account.email))) {
      throw invalidRecoveryLink();
    }

    const result = await engine.api.resetPassword({
      body: input.data,
      headers: request.headers,
      asResponse: true,
    });
    if (!result.ok) {
      const failure = (await result.json().catch(() => null)) as {
        code?: string;
      } | null;
      if (
        failure?.code === "INVALID_TOKEN" ||
        failure?.code === "USER_NOT_FOUND"
      ) {
        throw invalidRecoveryLink();
      }
      throw new Error("Password recovery failed.");
    }
    return new Response(null, { status: 204, headers });
  }, "Password recovery is temporarily unavailable.");
}
