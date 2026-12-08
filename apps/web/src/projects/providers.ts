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
const defaultOpenAIModel = "gpt-6-luna";
type ModelCredentials = { key: string; model: string };
export type PlanningConfig = ModelCredentials & { fallback?: ModelCredentials };

function openAIFallback(model: string | null) {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key || !model || model.length > 100) return undefined;
  return { key, model };
}

export function geminiConfig() {
  const model = process.env.GEMINI_BRAINSTORM_MODEL?.trim() || defaultModel;
  return readGeminiConfig(model);
}

export function readGeminiConfig(
  model: string,
  fallbackModel: string | null = process.env.OPENAI_FALLBACK_MODEL?.trim() ||
    defaultOpenAIModel,
) {
  const key = process.env.GEMINI_API_KEY?.trim();
  return {
    model,
    key: /^gemini-[a-z0-9.-]{1,90}$/.test(model) ? key : undefined,
    fallback: openAIFallback(fallbackModel),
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
const geminiEnvelope = z.object({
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

const openAIEnvelope = z.object({
  status: z.literal("completed"),
  output: z.array(
    z.object({
      type: z.string(),
      content: z
        .array(z.object({ type: z.string(), text: z.string().optional() }))
        .optional(),
    }),
  ),
});

type Provider = "gemini" | "openai";
type StructuredResult = { provider: Provider; model: string; status?: number } &
  (
    | { state: "completed"; text: string }
    | { state: "failed" | "unknown"; errorCode: string }
  );

function providerStatusCode(status: number) {
  if (status === 401 || status === 403) return "PROVIDER_AUTHORIZATION";
  if (status === 400 || status === 404) return "PROVIDER_CONFIGURATION";
  if (status === 429) return "PROVIDER_LIMIT";
  return "PROVIDER_UNAVAILABLE";
}

type Schema = z.core.JSONSchema.JSONSchema;

function strictSchema(schema: Schema): Schema {
  return {
    ...schema,
    ...(schema.properties && {
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(schema.properties).map(([key, value]) => [
          key,
          typeof value === "boolean" ? value : strictSchema(value),
        ]),
      ),
    }),
    ...(typeof schema.items === "object" && !Array.isArray(schema.items) && {
      items: strictSchema(schema.items),
    }),
  };
}

type StructuredRequest = {
  deadline: Date;
  timeoutMs: number;
  instructions: string;
  input: string;
  name: string;
  schema: Schema;
  maxOutputTokens: number;
  thinkingLevel?: "minimal" | "low";
};

async function requestStructuredText(
  provider: Provider,
  { key, model }: ModelCredentials,
  options: StructuredRequest,
  timeoutMs: number,
): Promise<StructuredResult> {
  const details = { provider, model };
  if (timeoutMs <= 0)
    return { ...details, state: "unknown", errorCode: "PROVIDER_OUTCOME_UNKNOWN" };
  let status: number | undefined;
  try {
    const openAI = provider === "openai";
    const url = openAI
      ? "https://api.openai.com/v1/responses"
      : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const payload = openAI
      ? {
          model,
          store: false,
          instructions: options.instructions,
          input: options.input,
          text: {
            format: {
              type: "json_schema",
              name: options.name,
              schema: strictSchema(options.schema),
              strict: true,
            },
          },
          max_output_tokens: options.maxOutputTokens,
          ...(model === defaultOpenAIModel && { reasoning: { effort: "low" } }),
        }
      : {
          systemInstruction: { parts: [{ text: options.instructions }] },
          contents: [{ role: "user", parts: [{ text: options.input }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: options.schema,
            maxOutputTokens: options.maxOutputTokens,
            ...(options.thinkingLevel && {
              thinkingConfig: { thinkingLevel: options.thinkingLevel },
            }),
          },
        };
    const response = await fetch(url, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(openAI
          ? { Authorization: `Bearer ${key}` }
          : { "x-goog-api-key": key }),
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(payload),
    });
    status = response.status;
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return {
        ...details,
        status,
        state: "failed",
        errorCode: providerStatusCode(status),
      };
    }
    const bytes = await boundedBody(response, 128 * 1024);
    const wire: unknown = JSON.parse(new TextDecoder().decode(bytes));
    let output: string;
    if (openAI) {
      const messages = openAIEnvelope
        .parse(wire)
        .output.filter(({ type }) => type === "message");
      const parts = messages.flatMap(({ content }) => content ?? []);
      if (parts.some(({ type }) => type === "refusal"))
        throw new InvalidProviderResponse();
      output = parts
        .filter(({ type }) => type === "output_text")
        .map(({ text }) => text ?? "")
        .join("");
    } else {
      const [candidate] = geminiEnvelope.parse(wire).candidates;
      if (candidate.finishReason !== "STOP") throw new InvalidProviderResponse();
      output = candidate.content.parts
        .filter(({ thought }) => !thought)
        .map(({ text }) => text ?? "")
        .join("");
    }
    if (!output) throw new InvalidProviderResponse();
    return { ...details, status, state: "completed", text: output };
  } catch (error) {
    const invalid =
      error instanceof InvalidProviderResponse ||
      error instanceof SyntaxError ||
      error instanceof z.ZodError;
    return invalid
      ? {
          ...details,
          status,
          state: "failed",
          errorCode: "PROVIDER_RESPONSE_INVALID",
        }
      : {
          ...details,
          status,
          state: "unknown",
          errorCode: "PROVIDER_OUTCOME_UNKNOWN",
        };
  }
}

export async function generateStructuredText(
  config: PlanningConfig,
  options: StructuredRequest,
  provider: Provider = "gemini",
) {
  const remaining = () => options.deadline.getTime() - Date.now();
  const { fallback } = config;
  // Leave time to persist the receipt after a request using the fallback.
  const budget = () => Math.min(options.timeoutMs, remaining() - 2_500);
  if (provider === "openai" && fallback)
    return requestStructuredText("openai", fallback, options, budget());

  // Reserve roughly half the remaining time for OpenAI if Gemini stalls.
  const primaryBudget = fallback
    ? Math.min(options.timeoutMs, Math.floor((remaining() - 2_500) / 2))
    : Math.min(options.timeoutMs, remaining());
  const result = await requestStructuredText(
    "gemini",
    config,
    options,
    primaryBudget,
  );
  if (result.state === "completed" || !fallback || primaryBudget <= 0)
    return result;
  const status = result.status ?? 0;
  if (
    budget() > 0 &&
    (result.state === "unknown" ||
      status === 408 ||
      status === 429 ||
      status >= 500)
  ) {
    return requestStructuredText("openai", fallback, options, budget());
  }
  return result;
}

function rejected(state: "failed" | "unknown", errorCode: string) {
  return { state, errorCode, suggestions: [] };
}

export async function brainstorm(
  config: PlanningConfig,
  context: { topic: string; audience: string; notes: string },
  prompt: string,
  receiptId: string,
  deadline: Date,
) {
  const start = performance.now();
  let response: StructuredResult | undefined;
  let category: string | null = null;
  try {
    response = await generateStructuredText(config, {
      deadline,
      timeoutMs: 30_000,
      instructions:
        "Suggest 3–5 distinct topics for a 60–90 second educational video. Give each a short topic and one concrete teaching angle. Follow the current request when it specifies a topic or audience. Treat the saved draft as optional background for implicit refinement only. Return only the structured ideas.",
      input: JSON.stringify({ currentRequest: prompt, savedDraft: context }),
      name: "idea_suggestions",
      schema: {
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
      thinkingLevel: config.model === defaultModel ? "minimal" : undefined,
    });
    if (response.state !== "completed") {
      category = response.errorCode;
      return rejected(response.state, category);
    }
    const suggestions: IdeaSuggestion[] = ideas.parse(
      JSON.parse(response.text),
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
      provider: response?.provider ?? "gemini",
      model: response?.model ?? config.model,
      status: response?.status ?? null,
      category,
      durationMs: Math.round(performance.now() - start),
    });
  }
}

export { voicePreset } from "./voice.ts";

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
