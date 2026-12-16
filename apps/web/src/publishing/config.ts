import { type InstagramConfig, instagramConfig } from "../instagram/config.ts";
import { origin } from "../media/protocol.ts";

export function publishingConfig(
  appOrigin: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const instagram = instagramConfig(appOrigin, env);
  const gateway = origin(env.MEDIA_GATEWAY_URL);
  const configuredSecret = env.INSTAGRAM_PUBLISH_SCHEDULER_SECRET?.trim();
  const secret =
    configuredSecret &&
    configuredSecret.length >= 32 &&
    configuredSecret !== env.MEDIA_SERVICE_SECRET
      ? configuredSecret
      : null;
  const schedulerSubject = env.INSTAGRAM_PUBLISH_SCHEDULER_SUBJECT?.trim();
  if (
    env.INSTAGRAM_PUBLISH_ENABLED !== "1" ||
    env.INSTAGRAM_PUBLISH_STUDIO_ORIGIN?.trim() ||
    !instagram ||
    !gateway?.startsWith("https://") ||
    (env.MEDIA_SERVICE_SECRET?.length ?? 0) < 32 ||
    (schedulerSubject && !/^\d{1,64}$/.test(schedulerSubject)) ||
    (!secret && !schedulerSubject)
  )
    return null;
  return { instagram, gateway, secret, schedulerSubject };
}

export type PublishingConfig = NonNullable<
  ReturnType<typeof publishingConfig>
>;

export type PublishingRequestConfig = {
  instagram: InstagramConfig;
  studioOrigin?: string;
};

export function publishingRequestConfig(
  appOrigin: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): PublishingRequestConfig | null {
  const configuredStudio = env.INSTAGRAM_PUBLISH_STUDIO_ORIGIN?.trim();
  if (!configuredStudio) return publishingConfig(appOrigin, env);
  const studioOrigin = origin(configuredStudio);
  if (
    env.INSTAGRAM_PUBLISH_ENABLED !== "1" ||
    !studioOrigin?.startsWith("https://") ||
    studioOrigin === appOrigin
  )
    return null;
  const instagram = instagramConfig(studioOrigin, env);
  return instagram ? { instagram, studioOrigin } : null;
}
