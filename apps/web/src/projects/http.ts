import "server-only";
import { randomBytes } from "node:crypto";
import type { z } from "zod";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { HttpError, readJson, verifyOrigin } from "@/src/http";
import { ensureStoryboardEditorSchema } from "@/src/storyboards/editor-migration";
import {
  applyStoryboardInput,
  commandKey,
  createInput,
  deleteInput,
  draftInput,
  projectId,
  readListQuery,
  renameInput,
  suggestionInput,
} from "./contracts";
import {
  ensureIdeaDraftSchema,
  ensureIdeaSuggestionSchema,
  ensureProjectSchema,
} from "./migration";
import { PlanningRateLimitError } from "./planning-limit";
import {
  brainstorm,
  geminiConfig,
  voicePreset,
  voicePreview,
} from "./providers";
import {
  acceptIdeaSuggestions,
  finishIdeaSuggestions,
  latestIdeaSuggestions,
  suggestionView,
} from "./suggestions";
import {
  applyStoryboardDraft,
  createProject,
  deleteProject,
  getIdeaDraft,
  getProject,
  listProjects,
  projectView,
  renameProject,
  saveIdeaDraft,
} from "./repository";

type Context = Awaited<ReturnType<typeof getWebAuth>> & {
  owner: string;
  sessionId: string;
  headers: Headers;
  requestId: string;
};
type ProjectRoute = { params: Promise<{ id: string }> };

export function validate<T extends z.ZodType>(
  schema: T,
  value: unknown,
): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HttpError(
      422,
      "VALIDATION_FAILED",
      "Check the project command fields and required headers.",
    );
  return result.data;
}

export async function projectResponse(
  request: Request,
  handle: (ctx: Context) => Promise<Response>,
  verify = ensureProjectSchema,
) {
  const requestId = `req_${randomBytes(16).toString("hex")}`;
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Request-Id": requestId,
  });
  try {
    const session = await readAdmittedSession(request.headers);
    if (session.status === "disabled")
      throw new HttpError(
        403,
        "ACCESS_DISABLED",
        "This account no longer has studio access.",
      );
    if (session.status !== "active")
      throw new HttpError(401, "UNAUTHENTICATED", "Sign in to continue.");
    const auth = await getWebAuth();
    if (request.method !== "GET" && request.method !== "HEAD") {
      verifyOrigin(request, auth.config.origin);
      const account = request.headers.get("X-Studio-Account");
      if (account !== null && account !== session.data.user.id) {
        throw new HttpError(
          401,
          "SESSION_CHANGED",
          "Sign in with the account that started this request.",
        );
      }
    }
    await verify(auth.db);
    return await handle({
      ...auth,
      owner: session.data.user.id,
      sessionId: session.sessionId,
      headers,
      requestId,
    });
  } catch (error) {
    const failure =
      error instanceof HttpError
        ? error
        : new HttpError(
            503,
            "SERVICE_UNAVAILABLE",
            "Project storage is temporarily unavailable.",
          );
    if (failure instanceof PlanningRateLimitError)
      headers.set("Retry-After", String(failure.retryAfter));
    return Response.json(
      {
        error: {
          code: failure.code,
          message: failure.message,
          requestId,
          retryable: failure.status === 503 || failure.status === 429,
          ...(failure.details ? { details: failure.details } : {}),
        },
        meta: { requestId },
      },
      { status: failure.status, headers },
    );
  }
}

export function emptyQuery(request: Request) {
  if (new URL(request.url).searchParams.size)
    throw new HttpError(
      400,
      "INVALID_QUERY",
      "This endpoint does not accept query parameters.",
    );
}

export async function routeId(route: ProjectRoute) {
  const id = projectId.safeParse((await route.params).id);
  if (!id.success) throw new HttpError(404, "NOT_FOUND", "Project not found.");
  return id.data;
}

export function readDraft(request: Request, route: ProjectRoute) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureIdeaDraftSchema(db);
    const data = await getIdeaDraft(db, owner, await routeId(route));
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}

export function patchDraft(request: Request, route: ProjectRoute) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureStoryboardEditorSchema(db);
    const id = await routeId(route);
    const { expectedRevision, changes } = validate(
      draftInput,
      await readJson(request),
    );
    const data = await saveIdeaDraft(db, owner, id, expectedRevision, changes);
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}

export function applyDraft(request: Request, route: ProjectRoute) {
  return selectStoryboard(request, route, "apply");
}

export function restoreDraft(request: Request, route: ProjectRoute) {
  return selectStoryboard(request, route, "restore");
}

function selectStoryboard(
  request: Request,
  route: ProjectRoute,
  action: "apply" | "restore",
) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureStoryboardEditorSchema(db);
    const id = await routeId(route);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const input = validate(applyStoryboardInput, await readJson(request));
    const { data, replayed } = await applyStoryboardDraft(
      db,
      owner,
      id,
      key,
      input,
      action,
    );
    if (replayed) headers.set("Idempotency-Replayed", "true");
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}

export function readSuggestions(request: Request, route: ProjectRoute) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureIdeaSuggestionSchema(db);
    const latest = await latestIdeaSuggestions(db, owner, await routeId(route));
    return Response.json(
      { data: latest ? suggestionView(latest) : null, meta: { requestId } },
      { headers },
    );
  });
}

export function requestSuggestions(request: Request, route: ProjectRoute) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureIdeaSuggestionSchema(db);
    const id = await routeId(route);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const input = validate(suggestionInput, await readJson(request));
    const config = geminiConfig();
    const { receipt, context } = await acceptIdeaSuggestions(
      db,
      owner,
      id,
      key,
      input,
      config.model,
      Boolean(config.key),
    );
    const result =
      context && config.key
        ? await finishIdeaSuggestions(
            db,
            receipt,
            await brainstorm(
              { model: config.model, key: config.key },
              context,
              input.prompt,
              receipt._id,
              receipt.deadline,
            ),
          )
        : receipt;
    if (!context) headers.set("Idempotency-Replayed", "true");
    return Response.json(
      { data: suggestionView(result), meta: { requestId } },
      { headers, status: result.state === "running" ? 202 : 200 },
    );
  });
}

export function readVoices(request: Request) {
  return projectResponse(request, async ({ headers, requestId }) => {
    emptyQuery(request);
    return Response.json(
      { data: [voicePreset], meta: { requestId } },
      { headers },
    );
  });
}

export function readVoicePreview(request: Request) {
  return projectResponse(request, async ({ headers }) => {
    emptyQuery(request);
    const audio = await voicePreview();
    headers.set("Content-Type", "audio/mpeg");
    headers.set("Content-Length", String(audio.byteLength));
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(audio, { headers });
  });
}

export function list(request: Request) {
  return projectResponse(
    request,
    async ({ db, owner, config, requestId, headers }) => {
      const result = await listProjects(
        db,
        owner,
        config.secret,
        readListQuery(new URL(request.url)),
      );
      return Response.json({ ...result, meta: { requestId } }, { headers });
    },
  );
}

export function create(request: Request) {
  return projectResponse(request, async ({ db, owner, requestId, headers }) => {
    emptyQuery(request);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const { title } = validate(createInput, await readJson(request));
    const result = await createProject(db, owner, title, key);
    if (result.status !== 201)
      throw new Error("Unexpected project creation result.");
    if (result.replayed) headers.set("Idempotency-Replayed", "true");
    headers.set("Location", `/api/projects/${result.project._id}`);
    return Response.json(
      { data: projectView(result.project), meta: { requestId } },
      { headers, status: 201 },
    );
  });
}

export function read(request: Request, route: ProjectRoute) {
  return projectResponse(request, async ({ db, owner, requestId, headers }) => {
    emptyQuery(request);
    const result = await getProject(db, owner, await routeId(route));
    return Response.json(
      { data: projectView(result), meta: { requestId } },
      { headers },
    );
  });
}

export function rename(request: Request, route: ProjectRoute) {
  return projectResponse(request, async ({ db, owner, requestId, headers }) => {
    emptyQuery(request);
    const id = await routeId(route);
    const { title, expectedRevision } = validate(
      renameInput,
      await readJson(request),
    );
    const result = await renameProject(db, owner, id, title, expectedRevision);
    return Response.json(
      { data: projectView(result), meta: { requestId } },
      { headers },
    );
  });
}

export function remove(request: Request, route: ProjectRoute) {
  return projectResponse(request, async ({ db, owner, headers }) => {
    emptyQuery(request);
    const id = await routeId(route);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const { expectedRevision } = validate(deleteInput, await readJson(request));
    const result = await deleteProject(db, owner, id, expectedRevision, key);
    if (result.replayed) headers.set("Idempotency-Replayed", "true");
    return new Response(null, { status: 204, headers });
  });
}
