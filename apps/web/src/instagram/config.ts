import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const instagramScopes = [
  "instagram_business_basic",
  "instagram_business_content_publish",
] as const;

export function instagramConfig(
  origin: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const appId = env.INSTAGRAM_APP_ID?.trim();
  const configurationId = env.INSTAGRAM_LOGIN_CONFIG_ID?.trim() || undefined;
  const secret = env.INSTAGRAM_APP_SECRET?.trim();
  const key = env.INSTAGRAM_TOKEN_KEY?.trim();
  const keyId = env.INSTAGRAM_TOKEN_KEY_ID?.trim() || "v1";
  const version = env.INSTAGRAM_API_VERSION?.trim() || "v27.0";
  const redirect =
    env.INSTAGRAM_REDIRECT_URI?.trim() ||
    `${origin}/api/instagram/callback`;
  if (
    !appId ||
    !/^\d{1,32}$/.test(appId) ||
    (configurationId && !/^\d{1,32}$/.test(configurationId)) ||
    !secret ||
    !key ||
    !/^[a-f0-9]{64}$/i.test(key) ||
    !/^[\w-]{1,32}$/.test(keyId) ||
    !/^v\d{1,3}\.\d$/.test(version) ||
    ![
      `${origin}/api/instagram/callback`,
      `${origin}/api/instagram/callback/`,
    ].includes(redirect) ||
    !redirect.startsWith("https://")
  )
    return null;
  return {
    appId,
    configurationId,
    secret,
    key: Buffer.from(key, "hex"),
    keyId,
    version,
    redirect,
  };
}

export type InstagramConfig = NonNullable<
  ReturnType<typeof instagramConfig>
>;

export function instagramConnectionConfig(
  origin: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  return env.INSTAGRAM_PUBLISH_STUDIO_ORIGIN?.trim()
    ? null
    : instagramConfig(origin, env);
}

export function instagramCredentialId(config: InstagramConfig) {
  return config.configurationId
    ? `${config.appId}:${config.configurationId}`
    : config.appId;
}

export function instagramGraphOrigin(config: InstagramConfig) {
  return config.configurationId
    ? "https://graph.facebook.com"
    : "https://graph.instagram.com";
}

function tokenContext(
  config: InstagramConfig,
  owner: string,
  recordId: string,
) {
  return Buffer.from(
    JSON.stringify([owner, recordId, instagramCredentialId(config)]),
  );
}

export function encryptToken(
  config: InstagramConfig,
  owner: string,
  connection: string,
  token: string,
) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", config.key, nonce);
  cipher.setAAD(tokenContext(config, owner, connection));
  const ciphertext = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return {
    keyId: config.keyId,
    nonce: nonce.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
  };
}

export function decryptToken(
  config: InstagramConfig,
  owner: string,
  recordId: string,
  token: ReturnType<typeof encryptToken>,
) {
  if (token.keyId !== config.keyId)
    throw new Error("Instagram token key unavailable.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    config.key,
    Buffer.from(token.nonce, "base64url"),
  );
  decipher.setAAD(tokenContext(config, owner, recordId));
  decipher.setAuthTag(Buffer.from(token.tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(token.ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
