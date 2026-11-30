import "server-only";
import type { Db } from "mongodb";
import { createDatabaseClient, readDatabaseConfig } from "./connection.ts";

const processState = globalThis as typeof globalThis & {
  vidExplainDatabase?: Db;
};

export function getApplicationDatabase(): Db {
  if (!processState.vidExplainDatabase) {
    const config = readDatabaseConfig(process.env, "MONGODB_URI");
    processState.vidExplainDatabase = createDatabaseClient(config).db(
      config.database,
    );
  }
  return processState.vidExplainDatabase;
}
