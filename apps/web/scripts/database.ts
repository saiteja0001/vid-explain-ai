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
    } else {
      await verifyDatabaseFoundation(db, AbortSignal.timeout(10_000));
      console.log("MongoDB foundation is ready.");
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
