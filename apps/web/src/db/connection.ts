import { MongoClient } from "mongodb";

export class DatabaseConfigurationError extends Error {}

type DatabaseConfig = {
  uri: string;
  database: string;
};

export function readDatabaseConfig(
  env: NodeJS.ProcessEnv,
  uriVariable: "MONGODB_URI" | "MONGODB_MIGRATION_URI",
): DatabaseConfig {
  const uri = env[uriVariable]?.trim();
  if (!uri || !/^mongodb(?:\+srv)?:\/\//.test(uri)) {
    throw new DatabaseConfigurationError(
      `Set ${uriVariable} to a MongoDB connection string.`,
    );
  }

  const database = env.MONGODB_DATABASE?.trim();
  if (
    !database ||
    !/^[a-zA-Z0-9_-]{1,63}$/.test(database) ||
    /^(admin|config|local)$/i.test(database)
  ) {
    throw new DatabaseConfigurationError(
      "Set MONGODB_DATABASE to an application database name using letters, numbers, underscores, or hyphens.",
    );
  }

  return { uri, database };
}

export function createDatabaseClient(config: DatabaseConfig) {
  return new MongoClient(config.uri, {
    appName: "videxplain-ai",
    connectTimeoutMS: 5_000,
    serverSelectionTimeoutMS: 5_000,
    socketTimeoutMS: 15_000,
    waitQueueTimeoutMS: 5_000,
    maxPoolSize: 10,
    maxIdleTimeMS: 30_000,
    readPreference: "primary",
    writeConcern: { w: "majority" },
  });
}
