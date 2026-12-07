import { instagramConfig } from "../instagram/config.ts";
import { origin } from "../media/protocol.ts";

export function publishingConfig(
  appOrigin: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const instagram = instagramConfig(appOrigin, env);
  const gateway = origin(env.MEDIA_GATEWAY_URL);
  const secret = env.INSTAGRAM_PUBLISH_SCHEDULER_SECRET?.trim();
  if (
    env.INSTAGRAM_PUBLISH_ENABLED !== "1" ||
    !instagram ||
    !gateway?.startsWith("https://") ||
    (env.MEDIA_SERVICE_SECRET?.length ?? 0) < 32 ||
    !secret ||
    secret.length < 32 ||
    secret === env.MEDIA_SERVICE_SECRET
  )
    return null;
  return { instagram, gateway, secret };
}

export type PublishingConfig = NonNullable<
  ReturnType<typeof publishingConfig>
>;
