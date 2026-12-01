import { setTimeout as delay } from "node:timers/promises";
import {
  createDatabaseClient,
  readDatabaseConfig,
} from "../src/db/connection.ts";
import { processStoryboardRevision } from "../src/storyboards/revision-worker.ts";
import { verifyStoryboardVersionSchemas } from "../src/storyboards/version-migrations.ts";

const config = readDatabaseConfig(process.env, "MONGODB_URI");
const client = createDatabaseClient(config);
const db = client.db(config.database);
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    stopping = true;
  });
try {
  await verifyStoryboardVersionSchemas(db);
  console.log("Storyboard revision worker is ready.");
  while (!stopping) {
    try {
      if (await processStoryboardRevision(db)) continue;
    } catch {
      console.error(
        "A storyboard revision could not complete. Its receipt will expire if unresolved.",
      );
    }
    await delay(1_500);
  }
} catch {
  console.error(
    "Storyboard revision worker could not verify the database schema.",
  );
  process.exitCode = 1;
} finally {
  await client.close();
}
