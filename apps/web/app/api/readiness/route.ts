import { getApplicationDatabase } from "@/src/db/client";
import {
  verifyGenerationSchema,
  verifyRenderSchema,
} from "@/src/jobs/migration";
import { verifyMediaSchema } from "@/src/media/migration";
import { verifyDatabaseFoundation } from "@/src/db/foundation";
import {
  verifyIdeaDraftSchema,
  verifyIdeaSuggestionSchema,
  verifyProjectSchema,
} from "@/src/projects/migration";
import { verifyStoryboardSchema } from "@/src/storyboards/migration";
import { verifyStoryboardEditorSchema } from "@/src/storyboards/editor-migration";
import { verifyStoryboardVersionSchemas } from "@/src/storyboards/version-migrations";
import { verifyVideoSchema } from "@/src/videos/migration";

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
      verifyStoryboardSchema(db, signal),
      verifyStoryboardEditorSchema(db, signal),
      verifyStoryboardVersionSchemas(db, signal),
      verifyMediaSchema(db, signal),
      verifyGenerationSchema(db, signal),
      ...(process.env.VIDEO_RENDER_MODE === "local"
        ? [verifyRenderSchema(db, signal), verifyVideoSchema(db, signal)]
        : []),
    ]);
    return Response.json({ status: "ready" }, { headers });
  } catch {
    return Response.json({ status: "not_ready" }, { status: 503, headers });
  }
}
