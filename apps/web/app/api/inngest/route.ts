import { serve } from "inngest/next";
import type { NextRequest } from "next/server";
import {
  inngest,
  localInngest,
  loopback,
  maintainGenerationQueue,
  runRequestedGeneration,
} from "@/src/jobs/inngest";

export const runtime = "nodejs";
export const maxDuration = 60;
const handlers = serve({
  client: inngest,
  functions: [runRequestedGeneration, maintainGenerationQueue],
});

function available(request: NextRequest) {
  return localInngest
    ? loopback(request.nextUrl.hostname)
    : Boolean(process.env.INNGEST_SIGNING_KEY);
}
const unavailable = () => new Response(null, { status: 503 });
export const GET = (request: NextRequest) =>
  available(request) ? handlers.GET(request, undefined) : unavailable();
export const POST = (request: NextRequest) =>
  available(request) ? handlers.POST(request, undefined) : unavailable();
export const PUT = (request: NextRequest) =>
  available(request) ? handlers.PUT(request, undefined) : unavailable();
