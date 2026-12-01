import "server-only";
import { z } from "zod";
import {
  boundedBody,
  geminiEnvelope,
  InvalidProviderResponse,
  providerStatusCode,
  readGeminiConfig,
} from "../projects/providers.ts";
import {
  type Idea,
  type Issue,
  type Plan,
  validatePlan,
  wirePlanSchema,
} from "./contracts.ts";

export const promptVersion = "storyboard-v1";
const defaultModel = "gemini-3.8-flash";
export function storyboardConfig() {
  return readGeminiConfig(
    process.env.GEMINI_STORYBOARD_MODEL?.trim() || defaultModel,
  );
}

type Outcome =
  | { state: "completed"; plan: Plan; wordCount: number }
  | { state: "failed" | "unknown"; errorCode: string; issues?: Issue[] };

export const planRequirements = [
  "Return the provided JSON structure. Use English and the saved voice preset.",
  "Use 3–10 scenes. Aim for 175–200 narrated words total; the accepted range is 150–225, counting spoken pronunciation substitutions. Keep scene title ≤65, kicker ≤35, narration 20–1400, plan title ≤100, audience ≤200, learning objective ≤500 characters.",
  "Use only these version-1 components. Encode the component data object as a JSON string in dataJson.",
  'title or takeaway: {"labels":["short label"]}, 1–4 labels of ≤30 characters. Targets label-1 through label-4; reveal or emphasize.',
  'flow: {"steps":[{"id":"input","label":"Input"},{"id":"output","label":"Output"}],"edges":[{"id":"process","from":"input","to":"output"}]}. 2–4 steps with labels ≤30 and 1–6 directed edges. Reveal/emphasize step or edge IDs; connect only edge IDs.',
  'comparison: {"left":{"heading":"Left","points":["Point"]},"right":{"heading":"Right","points":["Point"]}}. Headings ≤18; 1–3 points per side, ≤26 characters each. Targets left and right; reveal, emphasize, or compare.',
  "Use unique stable lowercase IDs matching ^[a-z][a-z0-9-]{0,49}$. Include thoughtful motion cues using exact case-sensitive narration substrings, occurrence 1–20, offsetMs -500..500 and durationMs 0..3000. Use at most 20 events and 20 nonoverlapping pronunciation substitutions per scene.",
  "Use at most 20 sources and 20000 total source characters. provided_notes must quote exact substrings of the supplied notes; use illustrative for examples and only refer to declared source IDs. Avoid claiming facts from invented sources.",
].join("\n");

const providerKeys = new Set([
  "type",
  "enum",
  "properties",
  "items",
  "required",
]);
function wireSchema(
  schema: z.core.JSONSchema.JSONSchema | boolean,
): Record<string, unknown> {
  if (typeof schema === "boolean")
    throw new Error("Unsupported storyboard wire schema.");
  return Object.fromEntries([
    ...Object.entries(schema).filter(([key]) => providerKeys.has(key)),
    ...(schema.properties
      ? [
          [
            "properties",
            Object.fromEntries(
              Object.entries(schema.properties).map(([key, value]) => [
                key,
                wireSchema(value),
              ]),
            ),
          ],
        ]
      : []),
    ...(schema.items && !Array.isArray(schema.items)
      ? [["items", wireSchema(schema.items)]]
      : []),
    ...(schema.const !== undefined ? [["enum", [schema.const]]] : []),
  ]);
}
const responseSchema = wireSchema(z.toJSONSchema(wirePlanSchema));

function decode(text: string, idea: Idea): ReturnType<typeof validatePlan> {
  try {
    const wire = wirePlanSchema.safeParse(JSON.parse(text));
    if (!wire.success)
      return {
        issues: wire.error.issues.slice(0, 30).map(({ path, code }) => ({
          path: path.join("."),
          code: `SHAPE_${code.toUpperCase()}`,
        })),
      };
    const scenes = wire.data.scenes.map((entry) => {
      const { dataJson, ...visual } = entry.visual;
      return {
        ...entry,
        visual: { ...visual, data: JSON.parse(dataJson) as unknown },
      };
    });
    return validatePlan({ ...wire.data, scenes }, idea);
  } catch {
    return { issues: [{ path: "scenes", code: "INVALID_JSON" }] };
  }
}

export function generateStoryboard(
  config: { model: string; key: string },
  idea: Idea,
  deadline: Date,
): Promise<Outcome> {
  return runStoryboardPlanner(config, idea, {
    deadline,
    instructions: `Plan an accurate 60–90 second educational explainer for the saved idea. ${planRequirements}`,
    input: {},
  });
}

export async function runStoryboardPlanner(
  config: { model: string; key: string },
  idea: Idea,
  options: {
    deadline: Date;
    instructions: string;
    input: Record<string, unknown>;
    validateCandidate?: (plan: Plan) => Issue[];
  },
): Promise<Outcome> {
  let repair: { previous: string; issues: Issue[] } | undefined;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remaining = options.deadline.getTime() - Date.now();
    if (remaining <= 0)
      return { state: "unknown", errorCode: "PROVIDER_OUTCOME_UNKNOWN" };
    let completed: string;
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent`,
        {
          method: "POST",
          cache: "no-store",
          redirect: "error",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": config.key,
          },
          signal: AbortSignal.timeout(Math.min(30_000, remaining)),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: options.instructions }] },
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: JSON.stringify({
                      savedIdea: idea,
                      ...options.input,
                      repair,
                    }),
                  },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: "application/json",
              responseJsonSchema: responseSchema,
              maxOutputTokens: 8_192,
              ...(config.model === defaultModel && {
                thinkingConfig: { thinkingLevel: "low" },
              }),
            },
          }),
        },
      );
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        return {
          state: "failed",
          errorCode: providerStatusCode(response.status),
        };
      }
      const bytes = await boundedBody(response, 128 * 1024);
      const {
        candidates: [candidate],
      } = geminiEnvelope.parse(JSON.parse(new TextDecoder().decode(bytes)));
      if (candidate.finishReason !== "STOP")
        return { state: "failed", errorCode: "PROVIDER_RESPONSE_INVALID" };
      completed = candidate.content.parts
        .filter(({ thought }) => !thought)
        .map(({ text }) => text ?? "")
        .join("");
    } catch (error) {
      if (
        error instanceof InvalidProviderResponse ||
        error instanceof SyntaxError ||
        error instanceof z.ZodError
      )
        return { state: "failed", errorCode: "PROVIDER_RESPONSE_INVALID" };
      return { state: "unknown", errorCode: "PROVIDER_OUTCOME_UNKNOWN" };
    }
    const checked = decode(completed, idea);
    const issues = [...checked.issues];
    if (checked.plan && checked.wordCount) {
      issues.push(...(options.validateCandidate?.(checked.plan) ?? []));
      if (!issues.length) {
        return {
          state: "completed",
          plan: checked.plan,
          wordCount: checked.wordCount,
        };
      }
    }
    repair = { previous: completed, issues: issues.slice(0, 30) };
  }
  return {
    state: "failed",
    errorCode: "STORYBOARD_INVALID",
    issues: repair?.issues,
  };
}
