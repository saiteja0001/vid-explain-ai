import { readSuggestions, requestSuggestions } from "@/src/projects/http";

export const runtime = "nodejs";
export const maxDuration = 75;
export const GET = readSuggestions;
export const POST = requestSuggestions;
