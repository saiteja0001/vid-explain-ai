import "server-only";
import { z } from "zod";
import { getWebAuth, readAdmittedSession } from "../auth/runtime";
import { HttpError, readJson } from "../http";
import { commandKey, projectId } from "../projects/contracts";
import { emptyQuery, projectResponse, validate } from "../projects/http";
import { publishingRequestConfig } from "../publishing/config";
import { instagramConnectionConfig } from "./config";
import { ensureInstagramSchema } from "./migration";
import {
  exchangeInstagramCode,
  InstagramRejection,
  instagramAuthorization,
} from "./provider";
import {
  beginConnection,
  claimConnection,
  disconnectInstagram,
  failConnection,
  finishConnection,
  readConnection,
} from "./repository";

const connectInput = z.strictObject({
  returnProjectId: projectId.optional(),
});
const disconnectInput = z.strictObject({
  expectedRevision: z.int().min(1).max(2_147_483_647),
  confirmPausePending: z.literal(true),
});

export function connect(request: Request) {
  return projectResponse(
    request,
    async ({ db, config, owner, sessionId, headers, requestId }) => {
      emptyQuery(request);
      const { returnProjectId } = validate(
        connectInput,
        await readJson(request),
      );
      const provider = instagramConnectionConfig(config.origin);
      if (!provider)
        throw new HttpError(
          503,
          "INSTAGRAM_NOT_CONFIGURED",
          "Instagram connection is unavailable.",
        );
      const { nonce, expiresAt } = await beginConnection(
        db,
        owner,
        sessionId,
        provider,
        returnProjectId,
      );
      headers.set("Referrer-Policy", "no-referrer");
      return Response.json(
        {
          data: {
            authorizationUrl: instagramAuthorization(provider, nonce),
            expiresAt,
          },
          meta: { requestId },
        },
        { headers },
      );
    },
    ensureInstagramSchema,
  );
}

export function connection(request: Request) {
  return projectResponse(
    request,
    async ({ db, config, owner, headers, requestId }) => {
      emptyQuery(request);
      const account = request.headers.get("X-Studio-Account");
      if (account !== null && account !== owner)
        throw new HttpError(
          401,
          "SESSION_CHANGED",
          "Sign in with the account that opened this page.",
        );
      const provider = instagramConnectionConfig(config.origin);
      const publishing = publishingRequestConfig(config.origin);
      headers.set("X-Instagram-Configured", String(Boolean(provider)));
      headers.set("X-Instagram-Provider", "instagram");
      return Response.json(
        {
          data: await readConnection(
            db,
            owner,
            provider ?? publishing?.instagram,
            Boolean(publishing),
          ),
          meta: { requestId },
        },
        { headers },
      );
    },
    ensureInstagramSchema,
  );
}

export function disconnect(request: Request) {
  return projectResponse(
    request,
    async ({ db, owner, headers, requestId }) => {
      emptyQuery(request);
      const key = validate(commandKey, request.headers.get("Idempotency-Key"));
      const { expectedRevision } = validate(
        disconnectInput,
        await readJson(request),
      );
      const result = await disconnectInstagram(
        db,
        owner,
        key,
        expectedRevision,
      );
      if (result.replayed) headers.set("Idempotency-Replayed", "true");
      return Response.json(
        { data: result.data, meta: { requestId } },
        { headers },
      );
    },
    ensureInstagramSchema,
  );
}

function outcome(value: string, returnProjectId?: string) {
  const query = new URLSearchParams({ status: value });
  if (returnProjectId) query.set("project", returnProjectId);
  return new Response(null, {
    status: 303,
    headers: {
      Location: `/settings/instagram?${query}`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export async function callback(request: Request) {
  let returnProjectId: string | undefined;
  try {
    const session = await readAdmittedSession(request.headers);
    if (session.status !== "active") return outcome("session_required");
    const { db, config } = await getWebAuth();
    const provider = instagramConnectionConfig(config.origin);
    if (!provider) return outcome("unavailable");
    const query = new URL(request.url).searchParams;
    const state = query.get("state");
    const code = query.get("code");
    const cancelled = query.get("error") === "access_denied";
    if (
      !state ||
      !/^[A-Za-z0-9_-]{43}$/.test(state) ||
      query.getAll("state").length !== 1 ||
      query.getAll("code").length > 1 ||
      query.getAll("error").length > 1 ||
      (!query.has("error") && (!code || code.length > 2048)) ||
      (code && query.has("error"))
    )
      return outcome("invalid_state");
    await ensureInstagramSchema(db);
    const receipt = await claimConnection(
      db,
      session.data.user.id,
      session.sessionId,
      provider,
      state,
    );
    if (!receipt) return outcome("invalid_state");
    returnProjectId = receipt.returnProjectId;
    try {
      if (!code) {
        await failConnection(db, receipt);
        return outcome(
          cancelled ? "cancelled" : "provider_error",
          returnProjectId,
        );
      }
      const result = await exchangeInstagramCode(provider, code);
      const current = await readAdmittedSession(request.headers);
      if (
        current.status !== "active" ||
        current.sessionId !== session.sessionId
      ) {
        await failConnection(db, receipt);
        return outcome("session_required", returnProjectId);
      }
      if (await finishConnection(db, receipt, provider, result))
        return outcome("connected", returnProjectId);
      await failConnection(db, receipt);
      return outcome("invalid_state", returnProjectId);
    } catch (error) {
      await failConnection(db, receipt).catch(() => {});
      if (error instanceof InstagramRejection)
        return outcome(error.outcome, returnProjectId);
      if (
        error instanceof HttpError &&
        error.code === "INSTAGRAM_ACCOUNT_CONFLICT"
      )
        return outcome("account_conflict", returnProjectId);
      return outcome("provider_error", returnProjectId);
    }
  } catch {
    return outcome("unavailable", returnProjectId);
  }
}
