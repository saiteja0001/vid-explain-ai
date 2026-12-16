import { randomUUID } from "node:crypto";
import { getCurrentAdapter, runWithTransaction } from "@better-auth/core/context";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import type { Db } from "mongodb";
import type { z } from "zod";
import { findActiveAccess } from "./access.ts";
import {
  type AuthConfig,
  recoveryLinkLifetimeSeconds,
  sessionCookiePrefix,
  type signInInput,
} from "./config.ts";
import { maxPasswordLength, minPasswordLength } from "./password-policy.ts";

type AuthEngineOptions = {
  allowProvisioning?: boolean;
  captureRecoveryToken?: (userId: string, token: string) => void;
};

export function createAuthEngine(
  db: Db,
  config: AuthConfig,
  options: AuthEngineOptions = {},
) {
  const captureRecoveryToken = options.captureRecoveryToken;
  return betterAuth({
    appName: "videxplain ai",
    baseURL: config.origin,
    secret: config.secret,
    trustedOrigins: [config.origin],
    database: mongodbAdapter(db, { client: db.client }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !options.allowProvisioning,
      autoSignIn: false,
      minPasswordLength,
      maxPasswordLength,
      resetPasswordTokenExpiresIn: recoveryLinkLifetimeSeconds,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: captureRecoveryToken
        ? async ({ user, token }) => captureRecoveryToken(user.id, token)
        : undefined,
    },
    verification: { storeIdentifier: "hashed" },
    account: {
      additionalFields: {
        sessionWriteFence: {
          type: "string",
          required: false,
          input: false,
          returned: false,
        },
      },
    },
    session: {
      expiresIn: 7 * 24 * 60 * 60,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
    },
    advanced: {
      cookiePrefix: sessionCookiePrefix,
      useSecureCookies: config.secure,
      ipAddress: { disableIpTracking: true },
    },
    rateLimit: { enabled: false },
    logger: { disabled: true },
    databaseHooks: {
      session: {
        create: {
          before: async (session, context) => {
            if (!(await findActiveAccess(db, session.userId))) return false;
            if (context?.path !== "/sign-in/email") return;

            // The sign-in transaction and password reset both write the credential
            // row. A write conflict forces a retry from a fresh password snapshot.
            const adapter = await getCurrentAdapter(context.context.adapter);
            if (adapter === context.context.adapter) return false;
            const credential = await adapter.update({
              model: "account",
              where: [
                { field: "userId", value: session.userId },
                { field: "providerId", value: "credential" },
                { field: "accountId", value: session.userId },
              ],
              update: { sessionWriteFence: randomUUID() },
            });
            if (!credential) return false;
          },
        },
      },
    },
  });
}

export type AuthEngine = ReturnType<typeof createAuthEngine>;

export async function signInWithPassword(
  engine: AuthEngine,
  body: z.output<typeof signInInput>,
  headers: Headers,
) {
  const { adapter } = await engine.$context;
  return runWithTransaction(adapter, () =>
    engine.api.signInEmail({ body, headers, asResponse: true }),
  );
}
