import { setTimeout as delay } from "node:timers/promises";
import {
  createDatabaseClient,
  readDatabaseConfig,
} from "../src/db/connection.ts";
import { verifyRenderSchema } from "../src/jobs/migration.ts";
import { reconcileGeneration } from "../src/jobs/worker.ts";
import { createR2MediaStore } from "../src/media/r2.ts";
import { readRenderConfig } from "../src/render/config.ts";
import { localRender } from "../src/render/local.ts";
import { elevenLabsSpeech } from "../src/render/speech.ts";
import { processRender } from "../src/render/worker.ts";
import { verifyVideoSchema } from "../src/videos/migration.ts";

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => stop.abort());
const config = readDatabaseConfig(process.env, "MONGODB_URI");
const client = createDatabaseClient(config);
const db = client.db(config.database);
try {
  const credential = process.env.ELEVENLABS_API_KEY?.trim();
  if (!readRenderConfig() || !credential)
    throw new Error("Enable local rendering and configure an ElevenLabs key.");
  const storage = createR2MediaStore();
  await verifyRenderSchema(db);
  await verifyVideoSchema(db);
  const dependencies = {
    storage,
    synthesize: elevenLabsSpeech(credential),
    render: localRender(process.env.RENDER_BROWSER_EXECUTABLE),
  };
  console.log("Local video renderer is ready.");
  while (!stop.signal.aborted) {
    try {
      await reconcileGeneration(db);
      if (
        !stop.signal.aborted &&
        (await processRender(db, dependencies, stop.signal))
      )
        continue;
    } catch {
      if (!stop.signal.aborted)
        console.error("The render worker will recheck the queue.");
    }
    await delay(1_500, undefined, { signal: stop.signal }).catch(() => {});
  }
} catch {
  console.error(
    "The render worker could not start. Check mode, provider/storage configuration, and migrations 013–014.",
  );
  process.exitCode = 1;
} finally {
  await client.close();
}
