import { readRevisionHistory, requestRevision } from "@/src/storyboards/http";

export const runtime = "nodejs";
export const POST = requestRevision;
export const GET = readRevisionHistory;
