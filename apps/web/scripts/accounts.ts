import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { z } from "zod";
import {
  AuthConfigurationError,
  emailAddress,
  provisionInput,
  readAuthConfig,
} from "../src/auth/config.ts";
import { createAuthEngine } from "../src/auth/engine.ts";
import { setupAuthIndexes, verifyAuthIndexes } from "../src/auth/indexes.ts";
import {
  AccountOperatorError,
  disableAccount,
  issueAccountRecovery,
  provisionAccount,
} from "../src/auth/operator.ts";
import { maxPasswordLength, minPasswordLength } from "../src/auth/password-policy.ts";
import {
  createDatabaseClient,
  DatabaseConfigurationError,
  readDatabaseConfig,
} from "../src/db/connection.ts";
import {
  DatabaseFoundationError,
  verifyDatabaseFoundation,
} from "../src/db/foundation.ts";

async function readPassword() {
  const silentOutput = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  const terminal = Boolean(process.stdin.isTTY);
  const lines = createInterface({
    input: process.stdin,
    output: silentOutput,
    terminal,
  });
  try {
    if (!terminal) {
      for await (const line of lines) return line;
      return "";
    }
    process.stderr.write(`Password (${minPasswordLength}–${maxPasswordLength} characters, hidden): `);
    const password = await lines.question("");
    process.stderr.write("\nConfirm password (hidden): ");
    const confirmation = await lines.question("");
    process.stderr.write("\n");
    if (password !== confirmation)
      throw new AccountOperatorError("The passwords differ.");
    return password;
  } finally {
    lines.close();
  }
}

const operatorAccountInput = z.strictObject({
  email: emailAddress,
  operatorRef: z.string().trim().min(1).max(100),
});

let client: ReturnType<typeof createDatabaseClient> | undefined;
try {
  const [command, ...args] = process.argv.slice(2);
  if (
    !(
      (command === "setup" && args.length === 0) ||
      (command === "provision" && args.length === 3) ||
      ((command === "disable" || command === "recovery") && args.length === 2)
    )
  ) {
    throw new AccountOperatorError(
      'Use auth:setup, auth:provision -- <email> "<name>" <operator-reference>, auth:disable -- <email> <operator-reference>, or auth:recovery -- <email> <operator-reference>.',
    );
  }
  const databaseConfig = readDatabaseConfig(
    process.env,
    "MONGODB_MIGRATION_URI",
  );
  client = createDatabaseClient(databaseConfig);
  const db = client.db(databaseConfig.database);
  if (command === "setup") {
    await verifyDatabaseFoundation(db);
    await setupAuthIndexes(db);
    console.log("Better Auth indexes are ready.");
  } else {
    const config = readAuthConfig(process.env);
    await verifyAuthIndexes(db);
    if (command === "provision") {
      const engine = createAuthEngine(db, config, { allowProvisioning: true });
      const [email, name, operatorRef] = args;
      const password = await readPassword();
      const input = provisionInput.safeParse({
        email,
        name,
        operatorRef,
        password,
      });
      if (!input.success) {
        throw new AccountOperatorError(
          `Enter a valid email, name, operator reference, and password of ${minPasswordLength}–${maxPasswordLength} characters.`,
        );
      }
      console.log(`Account ${await provisionAccount(db, engine, input.data)}.`);
    } else {
      const input = operatorAccountInput.safeParse({
        email: args[0],
        operatorRef: args[1],
      });
      if (!input.success)
        throw new AccountOperatorError(
          "Enter a valid email and operator reference.",
        );
      const { email, operatorRef } = input.data;
      if (command === "recovery") {
        console.log(await issueAccountRecovery(db, config, email, operatorRef));
      } else {
        await disableAccount(
          db,
          createAuthEngine(db, config),
          email,
          operatorRef,
        );
        console.log("Account disabled and sessions revoked.");
      }
    }
  }
} catch (error) {
  const message =
    error instanceof AuthConfigurationError ||
    error instanceof DatabaseConfigurationError ||
    error instanceof DatabaseFoundationError ||
    error instanceof AccountOperatorError
      ? error.message
      : "Account command failed. Check database access and run db:setup and auth:setup before updating accounts.";
  console.error(message);
  process.exitCode = 1;
} finally {
  await client?.close().catch(() => {
    console.error("MongoDB connection cleanup failed.");
    process.exitCode = 1;
  });
}
