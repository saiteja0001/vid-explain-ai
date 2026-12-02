import { z } from "zod";

export const renderSettings = {
  rendererVersion: "plan-v2-1",
  model: "eleven_multilingual_v2",
  outputFormat: "mp3_44100_128",
  width: 1080,
  height: 1920,
  fps: 30,
} as const;

export const renderConfigSchema = z.strictObject({
  rendererVersion: z.literal(renderSettings.rendererVersion),
  model: z.literal(renderSettings.model),
  outputFormat: z.literal(renderSettings.outputFormat),
  width: z.literal(renderSettings.width),
  height: z.literal(renderSettings.height),
  fps: z.literal(renderSettings.fps),
  voiceId: z.string().regex(/^[a-zA-Z0-9]{20,64}$/),
});
export type RenderConfig = z.infer<typeof renderConfigSchema>;

export function readRenderConfig(env = process.env) {
  if (env.VIDEO_RENDER_MODE !== "local") return null;
  return renderConfigSchema.parse({
    ...renderSettings,
    voiceId: env.ELEVENLABS_DANIEL_VOICE_ID?.trim() || "onwK4e9ZLuTAKqWW03F9",
  });
}

export function renderConfigIdentity(config: RenderConfig) {
  return [
    config.rendererVersion,
    config.voiceId,
    config.model,
    config.outputFormat,
    config.width,
    config.height,
    config.fps,
  ];
}
