import "server-only";
import { getSessionCookie } from "better-auth/cookies";
import { getApplicationDatabase } from "@/src/db/client";
import { publishingRequestConfig } from "@/src/publishing/config";
import { findActiveAccess } from "./access";
import { readAuthConfig, sessionCookiePrefix } from "./config";
import { createAuthEngine } from "./engine";
import { verifyAuthIndexes } from "./indexes";

async function startAuth() {
  const config = readAuthConfig(process.env);
  const db = getApplicationDatabase();
  await verifyAuthIndexes(db);
  return { config, db, engine: createAuthEngine(db, config) };
}

let runtime: ReturnType<typeof startAuth> | undefined;

export function getWebAuth() {
  runtime ??= startAuth().catch((error: unknown) => {
    runtime = undefined;
    throw error;
  });
  return runtime;
}

export async function readAdmittedSession(headers: Headers) {
  if (!getSessionCookie(headers, { cookiePrefix: sessionCookiePrefix })) {
    return { status: "missing" } as const;
  }
  const { engine, db, config } = await getWebAuth();
  const session = await engine.api.getSession({ headers });
  if (!session) return { status: "missing" } as const;
  const { id, email, name } = session.user;
  if (!(await findActiveAccess(db, id, email)))
    return { status: "disabled" } as const;
  return {
    status: "active",
    sessionId: session.session.id,
    data: {
      user: { id, email, name },
      expiresAt: session.session.expiresAt.toISOString(),
      workspaceId: id,
      capabilities: {
        generation: false,
        instagramPublishing: Boolean(publishingRequestConfig(config.origin)),
      },
    },
  } as const;
}
