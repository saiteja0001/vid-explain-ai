import {
  createDatabaseClient,
  DatabaseConfigurationError,
  readDatabaseConfig,
} from "../src/db/connection.ts";
import {
  applyDatabaseFoundation,
  DatabaseFoundationError,
  verifyDatabaseFoundation,
} from "../src/db/foundation.ts";
import {
  applyInstagramSchema,
  verifyInstagramSchema,
} from "../src/instagram/migration.ts";
import {
  applyGenerationSchema,
  applyRenderSchema,
  verifyGenerationSchema,
  verifyRenderSchema,
} from "../src/jobs/migration.ts";
import { applyMediaSchema, verifyMediaSchema } from "../src/media/migration.ts";
import {
  applyIdeaDraftSchema,
  applyIdeaSuggestionSchema,
  applyProjectSchema,
  verifyIdeaDraftSchema,
  verifyIdeaSuggestionSchema,
  verifyProjectSchema,
} from "../src/projects/migration.ts";
import {
  applyPublishingSchema,
  applySchedulingSchema,
  verifyPublishingSchema,
  verifySchedulingSchema,
} from "../src/publishing/migration.ts";
import {
  applyStoryboardEditorSchema,
  verifyStoryboardEditorSchema,
} from "../src/storyboards/editor-migration.ts";
import {
  applyStoryboardSchema,
  verifyStoryboardSchema,
} from "../src/storyboards/migration.ts";
import {
  applyStoryboardVersionSchemas,
  verifyStoryboardVersionSchemas,
} from "../src/storyboards/version-migrations.ts";
import {
  applyVideoSchema,
  verifyVideoSchema,
} from "../src/videos/migration.ts";

const command = process.argv[2];
if (command !== "setup" && command !== "check") {
  console.error("Use npm run db:setup or npm run db:check.");
  process.exitCode = 1;
} else {
  let client: ReturnType<typeof createDatabaseClient> | undefined;
  try {
    const config = readDatabaseConfig(
      process.env,
      command === "setup" ? "MONGODB_MIGRATION_URI" : "MONGODB_URI",
    );
    client = createDatabaseClient(config);
    const db = client.db(config.database);
    if (command === "setup") {
      const result = await applyDatabaseFoundation(db);
      console.log(`MongoDB foundation migration ${result}.`);
      console.log(`MongoDB project migration ${await applyProjectSchema(db)}.`);
      console.log(
        `MongoDB idea draft migration ${await applyIdeaDraftSchema(db)}.`,
      );
      console.log(
        `MongoDB idea suggestions migration ${await applyIdeaSuggestionSchema(db)}.`,
      );
      console.log(
        `MongoDB storyboard migration ${await applyStoryboardSchema(db)}.`,
      );
      console.log(
        `MongoDB storyboard editor migration ${await applyStoryboardEditorSchema(db)}.`,
      );
      for (const { name, result } of await applyStoryboardVersionSchemas(db))
        console.log(`MongoDB ${name} migration ${result}.`);
      console.log(
        `MongoDB private media migration ${await applyMediaSchema(db)}.`,
      );
      console.log(
        `MongoDB generation jobs migration ${await applyGenerationSchema(db)}.`,
      );
      if (process.env.VIDEO_RENDER_MODE === "local") {
        console.log(
          `MongoDB render execution migration ${await applyRenderSchema(db)}.`,
        );
        console.log(
          `MongoDB video review migration ${await applyVideoSchema(db)}.`,
        );
      }
      console.log(
        `MongoDB Instagram migration ${await applyInstagramSchema(db)}.`,
      );
      console.log(
        `MongoDB publishing migration ${await applyPublishingSchema(db)}.`,
      );
      console.log(`MongoDB scheduling migration ${await applySchedulingSchema(db)}.`);
    } else {
      await verifyDatabaseFoundation(db, AbortSignal.timeout(10_000));
      await verifyProjectSchema(db, AbortSignal.timeout(10_000));
      await verifyIdeaDraftSchema(db, AbortSignal.timeout(10_000));
      await verifyIdeaSuggestionSchema(db, AbortSignal.timeout(10_000));
      await verifyStoryboardSchema(db, AbortSignal.timeout(10_000));
      await verifyStoryboardEditorSchema(db, AbortSignal.timeout(10_000));
      await verifyStoryboardVersionSchemas(db, AbortSignal.timeout(10_000));
      await verifyMediaSchema(db, AbortSignal.timeout(10_000));
      await verifyGenerationSchema(db, AbortSignal.timeout(10_000));
      await verifyInstagramSchema(db, AbortSignal.timeout(10_000));
      await verifyPublishingSchema(db, AbortSignal.timeout(10_000));
      await verifySchedulingSchema(db, AbortSignal.timeout(10_000));
      if (process.env.VIDEO_RENDER_MODE === "local") {
        await verifyRenderSchema(db, AbortSignal.timeout(10_000));
        await verifyVideoSchema(db, AbortSignal.timeout(10_000));
      }
      console.log(
        "MongoDB foundation, project, draft, suggestion, storyboard, media, and generation schemas are ready.",
      );
    }
  } catch (error) {
    const message =
      error instanceof DatabaseConfigurationError ||
      error instanceof DatabaseFoundationError
        ? error.message
        : "MongoDB connection or command failed. Check the connection settings and database permissions.";
    console.error(message);
    process.exitCode = 1;
  } finally {
    try {
      await client?.close();
    } catch {
      console.error("MongoDB connection cleanup failed.");
      process.exitCode = 1;
    }
  }
}
