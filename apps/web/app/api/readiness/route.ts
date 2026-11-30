import { getApplicationDatabase } from "@/src/db/client";
import { verifyDatabaseFoundation } from "@/src/db/foundation";

export const runtime = "nodejs";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    await verifyDatabaseFoundation(
      getApplicationDatabase(),
      AbortSignal.timeout(5_000),
    );
    return Response.json({ status: "ready" }, { headers });
  } catch {
    return Response.json({ status: "not_ready" }, { status: 503, headers });
  }
}
