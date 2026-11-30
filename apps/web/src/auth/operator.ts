import { randomBytes } from "node:crypto";
import type { Db } from "mongodb";
import type { z } from "zod";
import { accessCollection } from "./access.ts";
import type { AuthConfig, provisionInput } from "./config.ts";
import { type AuthEngine, createAuthEngine } from "./engine.ts";

export class AccountOperatorError extends Error {}

export async function provisionAccount(
  db: Db,
  engine: AuthEngine,
  input: z.output<typeof provisionInput>,
) {
  const { email, name, password, operatorRef } = input;
  const access = accessCollection(db);
  const auth = await engine.$context;
  const existing = await access.findOne({ normalizedEmail: email });
  if (!existing && (await auth.internalAdapter.findUserByEmail(email))) {
    throw new AccountOperatorError(
      "An auth account for this email already exists without a provisioning record.",
    );
  }

  const now = new Date();
  const invite = await access.findOneAndUpdate(
    { normalizedEmail: email },
    {
      $setOnInsert: {
        _id: `acc_${randomBytes(16).toString("hex")}`,
        schemaVersion: 1,
        normalizedEmail: email,
        enabled: false,
        provisioningState: "pending",
        operatorRef,
        createdAt: now,
        updatedAt: now,
      },
    },
    { upsert: true, returnDocument: "after" },
  );
  if (
    invite?.provisioningState === "active" &&
    invite.enabled &&
    invite.provisionedUserId
  ) {
    return "already provisioned";
  }
  if (
    invite?.provisioningState !== "pending" ||
    invite.enabled ||
    invite.provisionedUserId
  ) {
    throw new AccountOperatorError("This access record cannot be provisioned.");
  }

  let account = await auth.internalAdapter.findUserByEmail(email);
  if (!account) {
    try {
      await engine.api.signUpEmail({ body: { email, name, password } });
    } catch (error) {
      // Another operator may have created the same account while this command was running.
      account = await auth.internalAdapter.findUserByEmail(email);
      if (!account) throw error;
    }
    account ??= await auth.internalAdapter.findUserByEmail(email);
  }

  const credential =
    account &&
    (await auth.internalAdapter.findCredentialAccount(account.user.id));
  if (
    !account ||
    !credential?.password ||
    !(await auth.password.verify({ hash: credential.password, password }))
  ) {
    throw new AccountOperatorError(
      "Retry provisioning with the original password for this pending account.",
    );
  }

  const link = await access.updateOne(
    {
      _id: invite._id,
      enabled: false,
      provisioningState: "pending",
      provisionedUserId: { $exists: false },
    },
    {
      $set: {
        enabled: true,
        provisioningState: "active",
        provisionedUserId: account.user.id,
        operatorRef,
        updatedAt: new Date(),
      },
    },
  );
  if (link.matchedCount === 1) return "provisioned";
  const completed = await access.findOne({
    _id: invite._id,
    enabled: true,
    provisioningState: "active",
    provisionedUserId: account.user.id,
  });
  if (completed) return "already provisioned";
  throw new AccountOperatorError(
    "The access record changed during provisioning.",
  );
}

export async function disableAccount(
  db: Db,
  engine: AuthEngine,
  email: string,
  operatorRef: string,
) {
  const invite = await accessCollection(db).findOneAndUpdate(
    { normalizedEmail: email },
    {
      $set: {
        enabled: false,
        provisioningState: "disabled",
        operatorRef,
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
  if (!invite)
    throw new AccountOperatorError("No access record exists for that email.");
  if (invite.provisionedUserId) {
    const auth = await engine.$context;
    await auth.internalAdapter.deleteUserSessions(invite.provisionedUserId);
  }
}

export async function issueAccountRecovery(
  db: Db,
  config: AuthConfig,
  email: string,
  operatorRef: string,
) {
  const access = accessCollection(db);
  const invite = await access.findOne({
    normalizedEmail: email,
    enabled: true,
    provisioningState: "active",
  });
  if (!invite?.provisionedUserId) {
    throw new AccountOperatorError(
      "Recovery requires an active approved account.",
    );
  }

  let token: string | undefined;
  const engine = createAuthEngine(db, config, {
    captureRecoveryToken(userId, value) {
      if (userId === invite.provisionedUserId) token = value;
    },
  });
  const auth = await engine.$context;
  const account = await auth.internalAdapter.findUserByEmail(email);
  if (
    account?.user.id !== invite.provisionedUserId ||
    !(await auth.internalAdapter.findCredentialAccount(account.user.id))
      ?.password
  ) {
    throw new AccountOperatorError(
      "Recovery requires an active linked password account.",
    );
  }

  await engine.api.requestPasswordReset({ body: { email } });
  if (!token)
    throw new AccountOperatorError("The recovery link could not be issued.");

  const audit = await access.updateOne(
    {
      _id: invite._id,
      provisionedUserId: invite.provisionedUserId,
      enabled: true,
      provisioningState: "active",
    },
    { $set: { operatorRef, updatedAt: new Date() } },
  );
  if (audit.matchedCount !== 1) {
    throw new AccountOperatorError(
      "Account access changed while issuing recovery.",
    );
  }

  const link = new URL("/reset-password", config.origin);
  link.hash = new URLSearchParams({ token }).toString();
  return link.href;
}
