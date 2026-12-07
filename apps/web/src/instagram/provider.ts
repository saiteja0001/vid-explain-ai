import { z } from "zod";
import { boundedBody } from "../projects/providers.ts";
import { type InstagramConfig, instagramScopes } from "./config.ts";

export type InstagramAccount = {
  id: string;
  username: string;
  type: "BUSINESS" | "CREATOR" | "PROFESSIONAL";
};

export class InstagramRejection extends Error {
  readonly outcome: "permissions_denied" | "ineligible" | "provider_error";

  constructor(outcome: InstagramRejection["outcome"]) {
    super(outcome);
    this.outcome = outcome;
  }
}

export function instagramAuthorization(config: InstagramConfig, state: string) {
  const url = new URL("https://www.instagram.com/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: config.appId,
    redirect_uri: config.redirect,
    response_type: "code",
    scope: instagramScopes.join(","),
    state,
    enable_fb_login: "false",
    force_reauth: "true",
  }).toString();
  return url.href;
}

const token = z.string().min(1).max(4096);
const shortToken = z.object({
  access_token: token,
  permissions: z.union([z.string(), z.array(z.string())]).optional(),
});
const shortResponse = z.union([
  shortToken,
  z.object({ data: z.tuple([shortToken]) }),
]);
const longToken = z.object({
  access_token: token,
  expires_in: z
    .int()
    .positive()
    .max(365 * 86400),
});
const profile = z.object({
  user_id: z.string().regex(/^\d{1,100}$/),
  username: z.string().regex(/^[A-Za-z0-9._]{1,100}$/),
  account_type: z.string().optional(),
});
const profileResponse = z.union([
  z.object({ data: z.tuple([profile]) }),
  profile,
]);

export async function exchangeInstagramCode(
  config: InstagramConfig,
  code: string,
  send = fetch,
) {
  async function json(url: string | URL, init?: RequestInit) {
    const response = await send(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new InstagramRejection("provider_error");
    }
    return JSON.parse(
      new TextDecoder().decode(await boundedBody(response, 32_768)),
    ) as unknown;
  }
  const short = shortResponse.parse(
    await json("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: config.appId,
        client_secret: config.secret,
        grant_type: "authorization_code",
        redirect_uri: config.redirect,
        code,
      }),
    }),
  );
  const grant = "data" in short ? short.data[0] : short;
  const scopes =
    typeof grant.permissions === "string"
      ? grant.permissions.split(/[\s,]+/)
      : (grant.permissions ?? []);
  if (!instagramScopes.every((scope) => scopes.includes(scope)))
    throw new InstagramRejection("permissions_denied");

  const url = new URL("https://graph.instagram.com/access_token");
  url.search = new URLSearchParams({
    grant_type: "ig_exchange_token",
    client_secret: config.secret,
    access_token: grant.access_token,
  }).toString();
  const issued = longToken.parse(await json(url));
  const response = profileResponse.parse(
    await json(
      `https://graph.instagram.com/${config.version}/me?fields=user_id,username`,
      { headers: { Authorization: `Bearer ${issued.access_token}` } },
    ),
  );
  const data = "data" in response ? response.data[0] : response;
  let type: InstagramAccount["type"] = "PROFESSIONAL";
  if (data.account_type === "BUSINESS") type = "BUSINESS";
  else if (["CREATOR", "MEDIA_CREATOR"].includes(data.account_type ?? ""))
    type = "CREATOR";
  else if (data.account_type && data.account_type !== "PROFESSIONAL")
    throw new InstagramRejection("ineligible");
  const account: InstagramAccount = {
    id: data.user_id,
    username: data.username,
    type,
  };
  return {
    account,
    token: issued.access_token,
    expiresAt: new Date(Date.now() + issued.expires_in * 1000),
  };
}
