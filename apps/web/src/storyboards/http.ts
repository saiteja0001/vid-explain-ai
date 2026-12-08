import "server-only";
import { z } from "zod";
import { readJson } from "../http";
import { commandKey } from "../projects/contracts";
import {
  emptyQuery,
  projectResponse,
  routeId,
  validate,
} from "../projects/http";
import {
  ensureOpenAIStoryboardSchema,
  ensureStoryboardSchema,
} from "./migration";
import { generateStoryboard, promptVersion, storyboardConfig } from "./planner";
import { HttpError } from "../http";
import { receiptView, receipts, revisionJobs, newestFirst } from "./receipts";
import { ensureStoryboardVersionSchemas } from "./version-migrations";
import {
  approveStoryboard,
  queueRevision,
  saveStoryboardSnapshot,
} from "./versions";
import {
  acceptStoryboard,
  finishStoryboard,
  getStoryboard,
  latestStoryboardRequest,
  listStoryboards,
  storyboardId,
} from "./repository";

type Route = { params: Promise<{ id: string }> };
const startInput = z.strictObject({
  expectedDraftRevision: z.int().min(1).max(2_147_483_647),
});
const listInput = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.int().max(50))
    .default(20),
  cursor: z.string().optional(),
});
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const snapshotInput = startInput.extend({ expectedContentHash: hash });
const approvalInput = snapshotInput.extend({
  storyboardId,
  expectedDraftHash: hash,
  approve: z.literal(true),
});
const revisionInput = startInput.extend({
  source: z.strictObject({
    kind: z.literal("storyboard"),
    id: storyboardId,
    hash,
  }),
  instruction: z
    .string()
    .trim()
    .refine((text) => [...text].length > 0 && [...text].length <= 4_000),
  sceneId: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,49}$/)
    .optional(),
});

export function requestRevision(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureStoryboardVersionSchemas(db);
    const scope = { ownerId: owner, projectId: await routeId(route) };
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const input = validate(revisionInput, await readJson(request));
    const config = storyboardConfig();
    const { receipt, idea } = await queueRevision(
      db,
      scope,
      key,
      input,
      config.model,
      Boolean(config.key),
      config.fallback?.model,
    );
    if (!idea) headers.set("Idempotency-Replayed", "true");
    return Response.json(
      { data: receiptView(receipt), meta: { requestId } },
      {
        headers,
        status: receipt.state === "running" ? 202 : 200,
      },
    );
  });
}

export function readRevisionHistory(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    await ensureStoryboardVersionSchemas(db);
    const projectId = await routeId(route);
    const scope = { ownerId: owner, projectId };
    await latestStoryboardRequest(db, owner, projectId);
    const query = new URL(request.url).searchParams;
    const before = validate(
      z.strictObject({
        before: z
          .string()
          .regex(/^job_[0-9a-f]{32}$/)
          .optional(),
      }),
      query.size <= 1 ? Object.fromEntries(query) : null,
    ).before;
    const cursor = before
      ? await revisionJobs(db).findOne({ ...scope, _id: before })
      : null;
    if (before && !cursor)
      throw new HttpError(
        400,
        "INVALID_CURSOR",
        "Start a new revision history list.",
      );
    const rows = await revisionJobs(db)
      .find(
        {
          ...scope,
          ...(cursor && {
            $or: [
              { createdAt: { $lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, _id: { $lt: cursor._id } },
            ],
          }),
        },
        { sort: newestFirst, limit: 21, projection: { idea: 0 } },
      )
      .toArray();
    const hasMore = rows.length > 20;
    if (hasMore) rows.pop();
    const results = await receipts(db)
      .find({ ...scope, _id: { $in: rows.map(({ _id }) => _id) } })
      .toArray();
    const byId = new Map(results.map((row) => [row._id, row]));
    const data = rows.flatMap(
      ({ _id, sourceStoryboardId, sceneId, instruction, state }) => {
        const receipt = byId.get(_id);
        return receipt
          ? [
              {
                ...receiptView(receipt),
                sourceStoryboardId,
                sceneId,
                instruction,
                stage: state,
              },
            ]
          : [];
      },
    );
    return Response.json(
      {
        data,
        page: { nextCursor: hasMore ? rows.at(-1)?._id : null },
        meta: { requestId },
      },
      { headers },
    );
  });
}

export function createSnapshot(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureStoryboardVersionSchemas(db);
    const scope = { ownerId: owner, projectId: await routeId(route) };
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const input = validate(snapshotInput, await readJson(request));
    const { data, replayed } = await saveStoryboardSnapshot(
      db,
      scope,
      key,
      input,
    );
    if (replayed) headers.set("Idempotency-Replayed", "true");
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}

export function createApproval(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureStoryboardVersionSchemas(db);
    const scope = { ownerId: owner, projectId: await routeId(route) };
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const input = validate(approvalInput, await readJson(request));
    const { data, replayed } = await approveStoryboard(db, scope, key, input);
    if (replayed) headers.set("Idempotency-Replayed", "true");
    return Response.json({ data, meta: { requestId } }, { headers });
  });
}

export function startStoryboard(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureStoryboardSchema(db);
    const id = await routeId(route);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const input = validate(startInput, await readJson(request));
    const config = storyboardConfig();
    const { model, key: apiKey } = config;
    if (apiKey && config.fallback) await ensureOpenAIStoryboardSchema(db);
    const { receipt, idea } = await acceptStoryboard(
      db,
      owner,
      id,
      key,
      input.expectedDraftRevision,
      model,
      Boolean(apiKey),
    );
    const result =
      idea && apiKey
        ? await finishStoryboard(
            db,
            receipt,
            idea,
            await generateStoryboard(
              { ...config, key: apiKey },
              idea,
              receipt.deadline,
            ),
            promptVersion,
          )
        : receipt;
    if (!idea) headers.set("Idempotency-Replayed", "true");
    return Response.json(
      { data: receiptView(result), meta: { requestId } },
      { headers, status: result.state === "running" ? 202 : 200 },
    );
  });
}

export function readLatestStoryboard(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureStoryboardSchema(db);
    const result = await latestStoryboardRequest(
      db,
      owner,
      await routeId(route),
    );
    return Response.json(
      { data: result ? receiptView(result) : null, meta: { requestId } },
      { headers, status: result?.state === "running" ? 202 : 200 },
    );
  });
}

export function readStoryboardList(request: Request, route: Route) {
  return projectResponse(
    request,
    async ({ db, owner, config, headers, requestId }) => {
      await ensureStoryboardSchema(db);
      const search = new URL(request.url).searchParams;
      const values = Object.fromEntries(search);
      const input = validate(
        listInput,
        search.size === Object.keys(values).length ? values : null,
      );
      const result = await listStoryboards(
        db,
        owner,
        await routeId(route),
        config.secret,
        input.limit,
        input.cursor,
      );
      return Response.json({ ...result, meta: { requestId } }, { headers });
    },
  );
}

export function readStoryboard(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureStoryboardSchema(db);
    const id = validate(storyboardId, (await route.params).id);
    return Response.json(
      { data: await getStoryboard(db, owner, id), meta: { requestId } },
      { headers },
    );
  });
}
