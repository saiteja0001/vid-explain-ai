import { z } from "zod";
import {
  type InstagramConfig,
  instagramGraphOrigin,
} from "../instagram/config.ts";
import { boundedBody } from "../projects/providers.ts";

const id = z.string().regex(/^\d{1,100}$/);
const status = z.enum([
  "IN_PROGRESS",
  "FINISHED",
  "ERROR",
  "EXPIRED",
  "PUBLISHED",
]);
const responseId = z.object({ id });
const providerError = z.object({ error: z.object({ code: z.number() }) });

export class PublishProviderError extends Error {
  readonly authorization: boolean;

  constructor(authorization: boolean) {
    super(
      authorization
        ? "Instagram authorization rejected."
        : "Instagram request failed.",
    );
    this.authorization = authorization;
  }
}

export function instagramPublisher(config: InstagramConfig, send = fetch) {
  const graph = `${instagramGraphOrigin(config)}/${config.version}`;
  async function json(path: string, token: string, body?: URLSearchParams) {
    const response = await send(
      `${graph}/${path}`,
      {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${token}` },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => {});
      throw new PublishProviderError(true);
    }
    const data: unknown = JSON.parse(
      new TextDecoder().decode(await boundedBody(response, 32_768)),
    );
    if (!response.ok) {
      const parsed = providerError.safeParse(data);
      throw new PublishProviderError(
        parsed.success && [10, 190, 200].includes(parsed.data.error.code),
      );
    }
    return data;
  }

  return {
    async create(
      account: string,
      token: string,
      videoUrl: string,
      caption: string,
    ) {
      const body = new URLSearchParams({
        media_type: "REELS",
        video_url: videoUrl,
        caption,
      });
      return responseId.parse(
        await json(`${id.parse(account)}/media`, token, body),
      ).id;
    },
    async status(container: string, token: string) {
      return z
        .object({ status_code: status })
        .parse(
          await json(`${id.parse(container)}?fields=status_code`, token),
        ).status_code;
    },
    async publish(account: string, token: string, container: string) {
      const body = new URLSearchParams({
        creation_id: id.parse(container),
      });
      return responseId.parse(
        await json(`${id.parse(account)}/media_publish`, token, body),
      ).id;
    },
    async permalink(media: string, token: string) {
      const { permalink } = z
        .object({ permalink: z.string().max(500) })
        .parse(await json(`${id.parse(media)}?fields=permalink`, token));
      const url = URL.parse(permalink);
      if (
        url?.origin === "https://www.instagram.com" &&
        !url.username &&
        !url.password &&
        /^\/(reel|reels|p)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
      ) {
        return url.origin + url.pathname;
      }
      return null;
    },
  };
}

export type PublishProvider = ReturnType<typeof instagramPublisher>;
