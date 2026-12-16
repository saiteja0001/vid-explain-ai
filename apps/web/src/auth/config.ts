import { z } from "zod";
import { maxPasswordLength, minPasswordLength } from "./password-policy.ts";

export const sessionCookiePrefix = "videxplain";
export const recoveryLinkLifetimeSeconds = 15 * 60;

export const emailAddress = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email());
export const signInInput = z.strictObject({
  email: emailAddress,
  password: z.string().min(1).max(maxPasswordLength),
});
const newPassword = z.string().min(minPasswordLength).max(maxPasswordLength);
export const passwordResetInput = z.strictObject({
  token: z.string().regex(/^[a-zA-Z0-9_-]{24,128}$/),
  newPassword,
});
export const provisionInput = z.strictObject({
  email: emailAddress,
  name: z.string().trim().min(1).max(100),
  operatorRef: z.string().trim().min(1).max(100),
  password: newPassword,
});

export class AuthConfigurationError extends Error {}

export function parseAuthOrigin(value: string | undefined) {
  const rawOrigin = value?.trim();
  const url = rawOrigin && URL.parse(rawOrigin);
  if (
    !url ||
    (rawOrigin !== url.origin && rawOrigin !== `${url.origin}/`) ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ))
  )
    return null;
  return url;
}

export function readAuthConfig(env: NodeJS.ProcessEnv) {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret || secret.trim() !== secret || secret.length < 32) {
    throw new AuthConfigurationError(
      "Set BETTER_AUTH_SECRET to a generated secret of at least 32 characters.",
    );
  }

  const url = parseAuthOrigin(env.BETTER_AUTH_URL);
  if (!url) {
    throw new AuthConfigurationError(
      "Set BETTER_AUTH_URL to the app origin. HTTPS is required outside loopback.",
    );
  }
  return { secret, origin: url.origin, secure: url.protocol === "https:" };
}

export type AuthConfig = ReturnType<typeof readAuthConfig>;
