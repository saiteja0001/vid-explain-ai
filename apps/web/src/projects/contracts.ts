import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { HttpError } from "../http.ts";
import { editablePlanSchema } from "../storyboards/contracts.ts";

const title = z
  .string()
  .trim()
  .refine((text) => {
    const length = [...text].length;
    return length >= 1 && length <= 100;
  });
const revision = z.int().min(1).max(2_147_483_647);
export const projectId = z.string().regex(/^prj_[A-Za-z0-9_-]{16,64}$/);
export const createInput = z.strictObject({
  title: title.default("Untitled video"),
});
export const renameInput = z.strictObject({
  title,
  expectedRevision: revision,
});
export const deleteInput = z.strictObject({
  expectedRevision: revision,
  confirm: z.literal(true),
});
export const commandKey = z.string().regex(/^[!-~]{16,128}$/);
const draftText = (limit: number) =>
  z.string().refine((text) => [...text].length <= limit);
export const draftInput = z.strictObject({
  expectedRevision: revision,
  changes: z
    .strictObject({
      topic: draftText(2_000).optional(),
      audience: draftText(200).optional(),
      notes: draftText(20_000).optional(),
      voicePreset: z.string().min(1).max(64).optional(),
      editablePlan: editablePlanSchema
        .refine(
          ({ scenes }) =>
            new Set(scenes.map(({ id }) => id)).size === scenes.length,
          { path: ["scenes"], message: "Scene IDs must be unique." },
        )
        .nullable()
        .optional(),
    })
    .refine((changes) => Object.keys(changes).length > 0),
});
export const applyStoryboardInput = z.strictObject({
  expectedDraftRevision: revision,
  storyboardId: z.string().regex(/^stb_[0-9a-f]{32}$/),
  expectedContentHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export const suggestionInput = z.strictObject({
  expectedDraftRevision: revision,
  prompt: draftText(2_000).refine((text) => text.trim().length > 0),
});
export const flags = {
  drafts: "drafts",
  ready: "ready",
  scheduled: "scheduled",
  published: "published",
  needs_attention: "needsAttention",
} as const;

const listInput = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.int().max(50))
    .default(20),
  cursor: z.string().optional(),
  filter: z
    .enum([
      "all",
      "drafts",
      "ready",
      "scheduled",
      "published",
      "needs_attention",
    ])
    .default("all"),
});
export function readListQuery(url: URL) {
  const values = Object.fromEntries(url.searchParams);
  const input = listInput.safeParse(values);
  if (url.searchParams.size !== Object.keys(values).length || !input.success) {
    throw new HttpError(
      400,
      "INVALID_QUERY",
      "Use a supported project filter, page size, and cursor.",
    );
  }
  return input.data;
}

export type ProjectFilter = z.output<typeof listInput>["filter"];
const position = z.tuple([z.iso.datetime(), projectId]);
type Position = { updatedAt: Date; _id: string };

function sign(
  value: string,
  owner: string,
  filter: ProjectFilter,
  secret: string,
) {
  return createHmac("sha256", secret)
    .update(JSON.stringify(["project-list-v1", owner, filter, value]))
    .digest();
}

export function encodeCursor(
  item: Position,
  owner: string,
  filter: ProjectFilter,
  secret: string,
) {
  const value = Buffer.from(
    JSON.stringify([item.updatedAt.toISOString(), item._id]),
  ).toString("base64url");
  return `${value}.${sign(value, owner, filter, secret).toString("base64url")}`;
}

export function decodeCursor(
  cursor: string,
  owner: string,
  filter: ProjectFilter,
  secret: string,
): Position {
  const parts =
    cursor.length <= 2048 &&
    cursor.match(/^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/);
  if (parts) {
    const [, value, signature] = parts;
    const bytes = Buffer.from(signature, "base64url");
    if (
      bytes.toString("base64url") === signature &&
      timingSafeEqual(bytes, sign(value, owner, filter, secret))
    ) {
      const decoded = position.parse(
        JSON.parse(Buffer.from(value, "base64url").toString("utf8")),
      );
      return { updatedAt: new Date(decoded[0]), _id: decoded[1] };
    }
  }
  throw new HttpError(
    400,
    "INVALID_CURSOR",
    "Start a new project list to refresh the page cursor.",
  );
}
