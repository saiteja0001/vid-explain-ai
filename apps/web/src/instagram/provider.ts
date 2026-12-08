import { z } from "zod";
import { boundedBody } from "../projects/providers.ts";
import {
  type InstagramConfig,
  instagramGraphOrigin,
  instagramScopes,
} from "./config.ts";

export type InstagramAccount = {
  id: string;
  username: string;
  type: "BUSINESS" | "CREATOR" | "PROFESSIONAL";
};

export class InstagramRejection extends Error {
  readonly outcome:
    | "permissions_denied"
    | "ineligible"
    | "multiple_accounts"
    | "provider_error";

  constructor(outcome: InstagramRejection["outcome"]) {
    super(outcome);
    this.outcome = outcome;
  }
}

export function instagramAuthorization(config: InstagramConfig, state: string) {
  const url = new URL(
    config.configurationId
      ? "https://www.facebook.com/dialog/oauth"
      : "https://www.instagram.com/oauth/authorize",
  );
  url.search = new URLSearchParams({
    client_id: config.appId,
    redirect_uri: config.redirect,
    response_type: "code",
    state,
    ...(config.configurationId
      ? { config_id: config.configurationId, prompt: "login" }
      : {
          scope: instagramScopes.join(","),
          enable_fb_login: "false",
          force_reauth: "true",
        }),
  }).toString();
  return url.href;
}

const token = z.string().min(1).max(4096);
const instagramId = z.string().regex(/^\d{1,100}$/);
const username = z.string().regex(/^[A-Za-z0-9._]{1,100}$/);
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
  user_id: instagramId,
  username,
  account_type: z.string().optional(),
});
const profileResponse = z.union([
  z.object({ data: z.tuple([profile]) }),
  profile,
]);

export type InstagramGrant = {
  account: InstagramAccount;
  token: string;
  expiresAt: Date | null;
  unifiedLogin?: { configurationId: string; businessId: string };
};

const unifiedToken = z.object({
  access_token: token.max(3900).regex(/^[A-Za-z0-9._~+/-]+=*$/),
});
const timestamp = z.int().nonnegative().max(8_640_000_000_000);
const tokenDetails = z.object({
  data: z.object({
    app_id: instagramId,
    is_valid: z.boolean(),
    scopes: z.array(z.string()),
    expires_at: timestamp,
    data_access_expires_at: timestamp.optional(),
  }),
});
const assignedAccounts = z.object({
  data: z.array(z.object({ id: instagramId, username })),
  paging: z.object({ next: z.string().optional() }).optional(),
});

function bearer(accessToken: string): RequestInit {
  return { headers: { Authorization: `Bearer ${accessToken}` } };
}

async function exchangeUnifiedCode(
  config: InstagramConfig,
  configurationId: string,
  code: string,
  json: (url: string | URL, init?: RequestInit) => Promise<unknown>,
): Promise<InstagramGrant> {
  const graph = `${instagramGraphOrigin(config)}/${config.version}`;
  const exchange = new URL(`${graph}/oauth/access_token`);
  exchange.search = new URLSearchParams({
    client_id: config.appId,
    client_secret: config.secret,
    redirect_uri: config.redirect,
    code,
  }).toString();
  const issued = unifiedToken.parse(await json(exchange));
  const debug = new URL(`${graph}/debug_token`);
  debug.searchParams.set("input_token", issued.access_token);
  const { data: details } = tokenDetails.parse(
    await json(debug, bearer(`${config.appId}|${config.secret}`)),
  );
  if (!details.is_valid || details.app_id !== config.appId)
    throw new InstagramRejection("provider_error");
  if (
    !["instagram_basic", "instagram_content_publish"].every((scope) =>
      details.scopes.includes(scope),
    )
  )
    throw new InstagramRejection("permissions_denied");
  const expiration = Math.min(
    details.expires_at || Infinity,
    details.data_access_expires_at || Infinity,
  );
  if (expiration * 1000 <= Date.now())
    throw new InstagramRejection("provider_error");

  const auth = bearer(issued.access_token);
  const [business, accounts] = await Promise.all([
    json(`${graph}/me?fields=client_business_id`, auth),
    json(
      `${graph}/me/assigned_instagram_accounts?fields=id,username&limit=2`,
      auth,
    ),
  ]);
  const { client_business_id: businessId } = z
    .object({ client_business_id: instagramId })
    .parse(business);
  const { data, paging } = assignedAccounts.parse(accounts);
  if (data.length > 1 || paging?.next)
    throw new InstagramRejection("multiple_accounts");
  if (!data[0]) throw new InstagramRejection("ineligible");
  return {
    account: { ...data[0], type: "PROFESSIONAL" },
    token: issued.access_token,
    expiresAt: Number.isFinite(expiration) ? new Date(expiration * 1000) : null,
    unifiedLogin: { configurationId, businessId },
  };
}

export async function exchangeInstagramCode(
  config: InstagramConfig,
  code: string,
  send = fetch,
): Promise<InstagramGrant> {
  async function json(url: string | URL, init?: RequestInit) {
    const response = await send(url, {
      ...init,
      cache: "no-store",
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
  if (config.configurationId)
    return exchangeUnifiedCode(config, config.configurationId, code, json);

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
