import { patchDraft, readDraft } from "@/src/projects/http";

export const runtime = "nodejs";
export const GET = readDraft;
export const PATCH = patchDraft;
