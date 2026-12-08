import { createHash, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { PublishingConfig } from "./config.ts";

const googleKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
  { timeoutDuration: 3000 },
);
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function authenticatePublishTick(
  authorization: string,
  config: Pick<PublishingConfig, "secret" | "schedulerSubject">,
  audience: string,
  keys: JWTVerifyGetKey = googleKeys,
) {
  if (authorization.length > 8192 || !authorization.startsWith("Bearer "))
    return false;
  const token = authorization.slice(7);
  if (config.secret && timingSafeEqual(digest(token), digest(config.secret)))
    return true;
  if (!config.schedulerSubject || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
    return false;
  try {
    await jwtVerify(token, keys, {
      algorithms: ["RS256"],
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience,
      subject: config.schedulerSubject,
      requiredClaims: ["iat", "exp"],
      maxTokenAge: "1h",
      clockTolerance: 5,
    });
    return true;
  } catch {
    return false;
  }
}
