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
import { ensureStoryboardSchema } from "./migration";
import { generateStoryboard, promptVersion, storyboardConfig } from "./planner";
import { receiptView } from "./receipts";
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

export function startStoryboard(request: Request, route: Route) {
  return projectResponse(request, async ({ db, owner, headers, requestId }) => {
    emptyQuery(request);
    await ensureStoryboardSchema(db);
    const id = await routeId(route);
    const key = validate(commandKey, request.headers.get("Idempotency-Key"));
    const input = validate(startInput, await readJson(request));
    const { model, key: apiKey } = storyboardConfig();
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
              { model, key: apiKey },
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
