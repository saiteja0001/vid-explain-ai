import { parseAuthOrigin } from "@/src/auth/config";
import { getApplicationDatabase } from "@/src/db/client";
import { verifyDatabaseFoundation } from "@/src/db/foundation";
import { instagramConnectionConfig } from "@/src/instagram/config";
import { verifyInstagramSchema } from "@/src/instagram/migration";
import {
  verifyGenerationSchema,
  verifyRenderSchema,
} from "@/src/jobs/migration";
import { verifyMediaSchema } from "@/src/media/migration";
import {
  verifyIdeaDraftSchema,
  verifyIdeaSuggestionSchema,
  verifyProjectSchema,
} from "@/src/projects/migration";
import { publishingRequestConfig } from "@/src/publishing/config";
import { verifyPublishingSchema, verifySchedulingSchema } from "@/src/publishing/migration";
import { verifyStoryboardEditorSchema } from "@/src/storyboards/editor-migration";
import { verifyStoryboardSchema } from "@/src/storyboards/migration";
import { verifyStoryboardVersionSchemas } from "@/src/storyboards/version-migrations";
import { verifyVideoSchema } from "@/src/videos/migration";

export const runtime = "nodejs";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    const db = getApplicationDatabase();
    const signal = AbortSignal.timeout(5_000);
    const authOrigin = parseAuthOrigin(process.env.BETTER_AUTH_URL);
    const publishing = process.env.INSTAGRAM_PUBLISH_ENABLED === "1";
    const publishingRequest =
      authOrigin && publishingRequestConfig(authOrigin.origin);
    if (publishing && !publishingRequest)
      return Response.json({ status: "not_ready" }, { status: 503, headers });
    const instagram =
      publishingRequest ||
      (authOrigin && instagramConnectionConfig(authOrigin.origin));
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
      ...(instagram ? [verifyInstagramSchema(db, signal)] : []),
      ...(publishing ? [verifyPublishingSchema(db, signal), verifySchedulingSchema(db, signal)] : []),
      ...(process.env.VIDEO_RENDER_MODE === "local"
        ? [verifyRenderSchema(db, signal)]
        : []),
      ...(publishing || process.env.VIDEO_RENDER_MODE === "local"
        ? [verifyVideoSchema(db, signal)]
        : []),
    ]);
    return Response.json({ status: "ready" }, { headers });
  } catch {
    return Response.json({ status: "not_ready" }, { status: 503, headers });
  }
}
