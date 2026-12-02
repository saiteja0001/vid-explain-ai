import { Buffer } from "node:buffer";
import type { RenderConfig } from "./config.ts";
import { type Speech, speechSchema } from "./timing.ts";

export type Synthesize = (
  config: RenderConfig,
  text: string,
  signal: AbortSignal,
) => Promise<Speech>;
export const maxSpeechBytes = 8 * 1024 * 1024;

export function elevenLabsSpeech(apiKey: string): Synthesize {
  return async (config, text, signal) => {
    const url = new URL(
      `https://api.elevenlabs.io/v1/text-to-speech/${config.voiceId}/with-timestamps`,
    );
    url.searchParams.set("output_format", config.outputFormat);
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
      headers: { "Content-Type": "application/json", "xi-api-key": apiKey },
      body: JSON.stringify({ text, model_id: config.model }),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error("Speech provider response could not be confirmed.");
    }
    let size = 0;
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > maxSpeechBytes)
        throw new Error("Speech response exceeded its limit.");
      chunks.push(chunk);
    }
    return speechSchema.parse(
      JSON.parse(Buffer.concat(chunks, size).toString("utf8")),
    );
  };
}
