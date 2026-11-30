import { getApplicationDatabase } from "@/src/db/client";
import { verifyDatabaseFoundation } from "@/src/db/foundation";
import {
  verifyIdeaDraftSchema,
  verifyIdeaSuggestionSchema,
  verifyProjectSchema,
} from "@/src/projects/migration";

export const runtime = "nodejs";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    const db = getApplicationDatabase();
    const signal = AbortSignal.timeout(5_000);
    await Promise.all([
      verifyDatabaseFoundation(db, signal),
      verifyProjectSchema(db, signal),
      verifyIdeaDraftSchema(db, signal),
      verifyIdeaSuggestionSchema(db, signal),
    ]);
    return Response.json({ status: "ready" }, { headers });
  } catch {
    return Response.json({ status: "not_ready" }, { status: 503, headers });
  }
}
