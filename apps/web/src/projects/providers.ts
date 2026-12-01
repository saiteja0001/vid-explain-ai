import "server-only";
import { z } from "zod";
import { HttpError } from "../http.ts";
import type { IdeaSuggestion } from "./suggestions";

export class InvalidProviderResponse extends Error {}

export async function boundedBody(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new InvalidProviderResponse();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw new InvalidProviderResponse();
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!length) throw new InvalidProviderResponse();
  const data = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return data;
}

const defaultModel = "gemini-3.5-flash-lite";
export function geminiConfig() {
  const model = process.env.GEMINI_BRAINSTORM_MODEL?.trim() || defaultModel;
  return readGeminiConfig(model);
}

export function readGeminiConfig(model: string) {
  const key = process.env.GEMINI_API_KEY?.trim();
  return {
    model,
    key: /^gemini-[a-z0-9.-]{1,90}$/.test(model) ? key : undefined,
  };
}

const ideas = z.strictObject({
  suggestions: z
    .array(
      z.strictObject({
        topic: z.string().trim().min(1).max(200),
        angle: z.string().trim().min(1).max(500),
      }),
    )
    .min(3)
    .max(5)
    .refine(
      (items) =>
        new Set(items.map(({ topic }) => topic.toLowerCase())).size ===
        items.length,
    ),
});
export const geminiEnvelope = z.object({
  candidates: z.tuple([
    z.object({
      finishReason: z.string(),
      content: z.object({
        parts: z.array(
          z.object({
            text: z.string().optional(),
            thought: z.boolean().optional(),
          }),
        ),
      }),
    }),
  ]),
});

export function providerStatusCode(status: number) {
  if (status === 401 || status === 403) return "PROVIDER_AUTHORIZATION";
  if (status === 400 || status === 404) return "PROVIDER_CONFIGURATION";
  if (status === 429) return "PROVIDER_LIMIT";
  return "PROVIDER_UNAVAILABLE";
}

function rejected(state: "failed" | "unknown", errorCode: string) {
  return { state, errorCode, suggestions: [] };
}

export async function brainstorm(
  config: { model: string; key: string },
  context: { topic: string; audience: string; notes: string },
  prompt: string,
  receiptId: string,
  deadline: Date,
) {
  const start = performance.now();
  let status: number | null = null;
  let category: string | null = null;
  try {
    const remaining = deadline.getTime() - Date.now();
    if (remaining <= 0) {
      category = "PROVIDER_OUTCOME_UNKNOWN";
      return rejected("unknown", category);
    }
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": config.key,
        },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(Math.min(remaining, 30_000)),
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: "Suggest 3–5 distinct topics for a 60–90 second educational video. Give each a short topic and one concrete teaching angle. Follow the current request when it specifies a topic or audience. Treat the saved draft as optional background for implicit refinement only. Return only the structured ideas.",
              },
            ],
          },
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: JSON.stringify({
                    currentRequest: prompt,
                    savedDraft: context,
                  }),
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: {
              type: "object",
              required: ["suggestions"],
              properties: {
                suggestions: {
                  type: "array",
                  minItems: 3,
                  maxItems: 5,
                  items: {
                    type: "object",
                    required: ["topic", "angle"],
                    properties: {
                      topic: { type: "string" },
                      angle: { type: "string" },
                    },
                  },
                },
              },
            },
            maxOutputTokens: 2_048,
            ...(config.model === defaultModel && {
              thinkingConfig: { thinkingLevel: "minimal" },
            }),
          },
        }),
      },
    );
    status = response.status;
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      category = providerStatusCode(status);
      return rejected("failed", category);
    }
    const bytes = await boundedBody(response, 128 * 1024);
    const wire = geminiEnvelope.parse(
      JSON.parse(new TextDecoder().decode(bytes)),
    );
    if (wire.candidates[0].finishReason !== "STOP")
      throw new InvalidProviderResponse();
    const output = wire.candidates[0].content.parts
      .filter(({ thought }) => !thought)
      .map(({ text }) => text ?? "")
      .join("");
    const suggestions: IdeaSuggestion[] = ideas.parse(
      JSON.parse(output),
    ).suggestions;
    return { state: "completed" as const, suggestions, errorCode: null };
  } catch (error) {
    const invalid =
      error instanceof InvalidProviderResponse ||
      error instanceof SyntaxError ||
      error instanceof z.ZodError;
    category = invalid
      ? "PROVIDER_RESPONSE_INVALID"
      : "PROVIDER_OUTCOME_UNKNOWN";
    return rejected(invalid ? "failed" : "unknown", category);
  } finally {
    console.info("Idea suggestions provider", {
      receiptId,
      model: config.model,
      status,
      category,
      durationMs: Math.round(performance.now() - start),
    });
  }
}

export const voicePreset = {
  id: "daniel-test",
  name: "Daniel (test voice)",
  previewPath: "/api/voices/daniel-test/preview",
};

export async function voicePreview() {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  const id =
    process.env.ELEVENLABS_DANIEL_VOICE_ID?.trim() || "onwK4e9ZLuTAKqWW03F9";
  const unavailable = () =>
    new HttpError(
      503,
      "VOICE_UNAVAILABLE",
      "The Daniel voice preview is unavailable.",
    );
  if (!key || !id || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw unavailable();
  try {
    const options = {
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
      redirect: "error",
    } as const;
    const metadata = await fetch(`https://api.elevenlabs.io/v1/voices/${id}`, {
      ...options,
      headers: { "xi-api-key": key },
    });
    if (!metadata.ok) {
      void metadata.body?.cancel().catch(() => {});
      throw unavailable();
    }
    const data = z
      .object({ preview_url: z.string() })
      .parse(
        JSON.parse(
          new TextDecoder().decode(await boundedBody(metadata, 128 * 1024)),
        ),
      );
    const sample = new URL(data.preview_url);
    if (
      sample.origin !== "https://storage.googleapis.com" ||
      sample.username ||
      sample.password ||
      !sample.pathname.startsWith("/eleven-public-prod/") ||
      !sample.pathname.toLowerCase().endsWith(".mp3")
    )
      throw unavailable();
    const audio = await fetch(sample, options);
    if (
      !audio.ok ||
      audio.headers.get("content-type")?.split(";")[0].trim() !== "audio/mpeg"
    ) {
      void audio.body?.cancel().catch(() => {});
      throw unavailable();
    }
    return await boundedBody(audio, 2 * 1024 * 1024);
  } catch {
    throw unavailable();
  }
}
