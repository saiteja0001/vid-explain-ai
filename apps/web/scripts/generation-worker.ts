import { setTimeout as delay } from "node:timers/promises";
import {
  createDatabaseClient,
  readDatabaseConfig,
} from "../src/db/connection.ts";
import { verifyGenerationSchema } from "../src/jobs/migration.ts";
import {
  dispatchGeneration,
  reconcileGeneration,
  runGeneration,
} from "../src/jobs/worker.ts";

const config = readDatabaseConfig(process.env, "MONGODB_URI");
const client = createDatabaseClient(config);
const db = client.db(config.database);
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => stop.abort());

try {
  await verifyGenerationSchema(db);
  console.log("Generation preflight worker is ready.");
  while (!stop.signal.aborted) {
    try {
      await reconcileGeneration(db);
      await dispatchGeneration(db, (event) =>
        runGeneration(db, event.data.jobId),
      );
    } catch {
      console.error(
        "Generation processing was interrupted. The worker will check the queue again.",
      );
    }
    await delay(1_500, undefined, { signal: stop.signal }).catch(() => {});
  }
} catch {
  console.error("Generation worker could not verify the database schema.");
  process.exitCode = 1;
} finally {
  await client.close();
}
