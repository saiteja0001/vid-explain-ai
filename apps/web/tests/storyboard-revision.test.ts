import assert from "node:assert/strict";
import { test } from "node:test";
import { brainstorm, readGeminiConfig } from "../src/projects/providers.ts";
import type { Idea, Issue, Plan } from "../src/storyboards/contracts.ts";
import { generateStoryboard } from "../src/storyboards/planner.ts";
import { reviseStoryboard } from "../src/storyboards/revision.ts";

const idea: Idea = {
  topic: "How magnets interact",
  audience: "Middle school students",
  notes: "Opposite poles attract.",
  voicePreset: "daniel-test",
};
const config = { model: "gemini-fixture", key: "fixture-key" };
const narration =
  "Hold two bar magnets near each other and notice whether they pull together or push apart. The first magnet has two poles, and the second does too. When the north pole of one magnet faces the south pole of the other, the magnets attract. Turn one magnet around and feel the push.";
const source: Plan = {
  schemaVersion: 2,
  title: idea.topic,
  audience: idea.audience,
  learningObjective: "Predict whether two magnets attract or repel.",
  language: "en",
  voicePreset: "daniel-test",
  sources: [{ id: "notes", kind: "provided_notes", text: idea.notes }],
  scenes: ["intro", "example", "recap"].map((id) => ({
    id,
    title: id,
    kicker: "",
    narration,
    pronunciation: [],
    visual: { component: "title", version: 1, data: { labels: ["Magnets"] } },
    events: [
      {
        id: "reveal",
        targetId: "label-1",
        action: "reveal",
        cue: { phrase: "Hold two bar magnets", occurrence: 1, offsetMs: 0 },
        durationMs: 500,
      },
    ],
    sourceIds: ["notes"],
  })),
};

function wirePlan(plan: Plan) {
  return {
    ...plan,
    scenes: plan.scenes.map(({ visual, ...scene }) => ({
      ...scene,
      visual: {
        component: visual.component,
        version: visual.version,
        dataJson: JSON.stringify(visual.data),
      },
    })),
  };
}

function storyboardResponse(plan: Plan, finishReason = "STOP") {
  return Response.json({
    candidates: [
      {
        finishReason,
        content: { parts: [{ text: JSON.stringify(wirePlan(plan)) }] },
      },
    ],
  });
}

function openAIResponse(document: unknown) {
  return Response.json({
    status: "completed",
    output: [
      { type: "reasoning" },
      {
        type: "message",
        content: [{ type: "output_text", text: JSON.stringify(document) }],
      },
    ],
  });
}

const fallback = { model: "gpt-6-luna", key: "openai-fixture-key" };

test("resolves a queued fallback model independently of the current default", (t) => {
  t.mock.property(process, "env", {
    ...process.env,
    GEMINI_API_KEY: config.key,
    OPENAI_API_KEY: fallback.key,
    OPENAI_FALLBACK_MODEL: "new-default",
  });

  assert.equal(readGeminiConfig(config.model).fallback?.model, "new-default");
  assert.deepEqual(readGeminiConfig(config.model, fallback.model).fallback, fallback);
  assert.equal(readGeminiConfig(config.model, null).fallback, undefined);
});

test("falls back after Gemini quota exhaustion and repairs on OpenAI", async (t) => {
  const incomplete = structuredClone(source);
  incomplete.scenes[0].narration = "Turn one magnet and watch what happens.";
  const send = t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init: RequestInit) => {
      const url = new URL(String(input));
      const headers = new Headers(init.headers);
      if (send.mock.callCount() === 0) {
        assert.equal(url.hostname, "generativelanguage.googleapis.com");
        assert.equal(headers.get("x-goog-api-key"), config.key);
        assert.equal(headers.has("Authorization"), false);
        return new Response(null, { status: 429 });
      }
      assert.equal(url.href, "https://api.openai.com/v1/responses");
      assert.equal(headers.get("Authorization"), `Bearer ${fallback.key}`);
      assert.equal(headers.has("x-goog-api-key"), false);
      const request = JSON.parse(String(init.body));
      assert.equal(request.store, false);
      assert.equal(request.text.format.strict, true);
      assert.equal(request.text.format.schema.additionalProperties, false);
      assert.equal(
        request.text.format.schema.properties.scenes.items.additionalProperties,
        false,
      );
      if (send.mock.callCount() === 1) return openAIResponse(wirePlan(incomplete));
      const { repair } = JSON.parse(request.input);
      assert.ok(repair.issues.some(({ code }: Issue) => code === "NARRATION_WORD_COUNT"));
      return openAIResponse(wirePlan(source));
    },
  );
  const result = await generateStoryboard(
    { ...config, fallback },
    idea,
    new Date(Date.now() + 75_000),
  );
  assert.equal(send.mock.callCount(), 3);
  assert.equal(result.state, "completed");
  assert.equal(result.provider, "openai");
  assert.equal(result.model, fallback.model);
  assert.deepEqual(result.plan, source);
});

test("keeps Gemini for successful responses and reports authorization errors", async (t) => {
  let authorized = true;
  const send = t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL) => {
      assert.equal(new URL(String(input)).hostname, "generativelanguage.googleapis.com");
      return authorized ? storyboardResponse(source) : new Response(null, { status: 403 });
    },
  );
  const deadline = new Date(Date.now() + 75_000);
  const result = await generateStoryboard({ ...config, fallback }, idea, deadline);
  assert.equal(result.state, "completed");
  assert.equal(result.provider, "gemini");
  authorized = false;
  assert.deepEqual(
    await generateStoryboard({ ...config, fallback }, idea, deadline),
    { state: "failed", errorCode: "PROVIDER_AUTHORIZATION" },
  );
  assert.equal(send.mock.callCount(), 2);
});

test("falls back after a Gemini timeout for idea suggestions", async (t) => {
  const suggestions = ["Poles", "Fields", "Compasses"].map((topic) => ({
    topic,
    angle: `Explain ${topic.toLowerCase()} with a demonstration.`,
  }));
  const send = t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL) => {
      if (new URL(String(input)).hostname === "generativelanguage.googleapis.com")
        throw new DOMException("Timed out", "TimeoutError");
      return openAIResponse({ suggestions });
    },
  );
  const result = await brainstorm(
    { ...config, fallback },
    idea,
    "Give me ideas about magnets",
    "receipt-fixture",
    new Date(Date.now() + 75_000),
  );
  assert.equal(send.mock.callCount(), 2);
  assert.deepEqual(result, { state: "completed", suggestions, errorCode: null });
});

test("generates a complete storyboard from a topic with no notes", async (t) => {
  const topicOnly = { ...idea, notes: "", audience: "" };
  const expected = {
    ...source,
    audience: "",
    sources: [],
    scenes: source.scenes.map((scene) => ({ ...scene, sourceIds: [] })),
  };
  const send = t.mock.method(
    globalThis,
    "fetch",
    async (_input: RequestInfo | URL, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      assert.match(
        request.systemInstruction.parts[0].text,
        /When notes are blank, write a complete narration/,
      );
      assert.deepEqual(JSON.parse(request.contents[0].parts[0].text), {
        savedIdea: topicOnly,
      });
      assert.deepEqual(request.generationConfig.thinkingConfig, {
        thinkingLevel: "minimal",
      });
      return storyboardResponse(expected);
    },
  );
  const outcome = await generateStoryboard(
    { ...config, model: "gemini-3.6-flash" },
    topicOnly,
    new Date(Date.now() + 75_000),
  );
  assert.equal(outcome.state, "completed");
  if (outcome.state === "completed") assert.deepEqual(outcome.plan, expected);
  assert.equal(send.mock.callCount(), 1);
});

test("repairs topic-only drafts with measured words and exact phrase diagnostics", async (t) => {
  const topicOnly = { ...idea, notes: "", audience: "" };
  const expected = {
    ...source,
    audience: "",
    sources: [],
    scenes: source.scenes.map((scene) => ({ ...scene, sourceIds: [] })),
  };
  const short = structuredClone(expected);
  short.scenes[0].narration = "Turn one magnet and watch what happens.";
  short.scenes[0].pronunciation = [
    { phrase: "magnet", occurrence: 1, spokenAs: "bar magnet" },
    { phrase: "MAGNET", occurrence: 1, spokenAs: "magnet" },
  ];
  const timeouts: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    timeouts.push(ms);
    return new AbortController().signal;
  });
  let calls = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (_input: RequestInfo | URL, init: RequestInit) => {
      calls += 1;
      if (calls === 1) return storyboardResponse(short);
      const request = JSON.parse(String(init.body));
      assert.match(
        request.systemInstruction.parts[0].text,
        /recopy affected cue and pronunciation phrases from the final narration/,
      );
      const { repair } = JSON.parse(request.contents[0].parts[0].text);
      const wordsPerFullScene = narration.split(" ").length;
      assert.deepEqual(repair.narrationWords, {
        total: 8 + 2 * wordsPerFullScene,
        byScene: [8, wordsPerFullScene, wordsPerFullScene],
      });
      assert.deepEqual(repair.issues, [
        { path: "scenes.0.events.0", code: "CUE_NOT_FOUND" },
        {
          path: "scenes.0.pronunciation.1",
          code: "PRONUNCIATION_NOT_FOUND",
        },
        { path: "scenes", code: "NARRATION_WORD_COUNT" },
      ]);
      return storyboardResponse(expected);
    },
  );
  const outcome = await generateStoryboard(
    config,
    topicOnly,
    new Date(Date.now() + 75_000),
  );
  assert.equal(outcome.state, "completed");
  if (outcome.state === "completed") assert.deepEqual(outcome.plan, expected);
  assert.equal(calls, 2);
  assert.deepEqual(timeouts, [40_000, 30_000]);
});

function revise(
  instruction: string,
  options: Partial<Parameters<typeof reviseStoryboard>[1]> = {},
) {
  return reviseStoryboard(config, {
    source,
    idea,
    sourceFresh: true,
    request: { instruction },
    deadline: new Date(Date.now() + 75_000),
    ...options,
  });
}

test("revises one scene and repairs out-of-scope output once", async (t) => {
  const expected = structuredClone(source);
  expected.scenes[1].visual.data = { labels: ["Observe the poles"] };
  const outOfScope = structuredClone(expected);
  outOfScope.learningObjective = "An unrelated edit.";
  outOfScope.scenes[2].title = "Also changed";
  let calls = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (_input: RequestInfo | URL, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const payload: {
        sourceStoryboard: Plan;
        revision: { sceneId: string; instruction: string };
        repair?: { issues: Issue[] };
      } = JSON.parse(body.contents[0].parts[0].text);
      assert.deepEqual(payload.sourceStoryboard, source);
      assert.deepEqual(payload.revision, {
        sceneId: "example",
        instruction: "Clarify the label.",
      });
      calls += 1;
      if (calls === 1) return storyboardResponse(outOfScope);
      assert.deepEqual(payload.repair?.issues, [
        { path: "learningObjective", code: "REVISION_OUTSIDE_SCOPE" },
        { path: "scenes.2", code: "REVISION_OUTSIDE_SCOPE" },
      ]);
      return storyboardResponse(expected);
    },
  );
  const result = await revise("Clarify the label.", {
    request: { instruction: "  Clarify the label.  ", sceneId: "example" },
  });
  assert.equal(result.state, "completed");
  if (result.state !== "completed") return;
  assert.deepEqual(result.plan, expected);
  assert.deepEqual(result.changedSceneIds, ["example"]);
  assert.deepEqual(result.changedMetadataFields, []);
  assert.equal(result.estimatedDurationSeconds, (result.wordCount * 60) / 150);
  assert.equal(result.requiresApproval, true);
  assert.equal(calls, 2);
});

test("computes global metadata and scene changes while preserving the source", async (t) => {
  const edited = structuredClone(source);
  edited.title = "A guide to magnets";
  edited.scenes[0].title = "Getting started";
  const baseline = structuredClone(source);
  t.mock.method(globalThis, "fetch", async () => storyboardResponse(edited));
  const result = await revise("Use a clearer title and introduction.");
  assert.equal(result.state, "completed");
  if (result.state !== "completed") return;
  assert.deepEqual(result.changedSceneIds, ["intro"]);
  assert.deepEqual(result.changedMetadataFields, ["title"]);
  assert.deepEqual(source, baseline);
  assert.equal(result.plannerConfig.promptVersion, "storyboard-revision-v1");
});

test("rejects stale, invalid, and unknown-scene inputs before calling Gemini", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    storyboardResponse(source),
  );
  const badSource = structuredClone(source);
  badSource.scenes[0].narration = "";
  const rejected = async (pending: ReturnType<typeof revise>, code: string) => {
    const result = await pending;
    if (result.state !== "failed")
      assert.fail("The engine accepted an invalid revision.");
    assert.equal(result.errorCode, code);
  };
  await rejected(
    revise("Edit the scene.", { sourceFresh: false }),
    "SOURCE_CHANGED",
  );
  await rejected(revise(" "), "INVALID_REVISION");
  await rejected(revise("x".repeat(4_001)), "INVALID_REVISION");
  await rejected(
    revise("Edit the scene.", { source: badSource }),
    "INVALID_STORYBOARD_SOURCE",
  );
  await rejected(
    revise("Edit the scene.", {
      request: { instruction: "Edit the scene.", sceneId: "missing" },
    }),
    "INVALID_SCENE",
  );
  assert.equal(fetch.mock.callCount(), 0);
});

test("rejects a reordered plan or changed audience after the single repair", async (t) => {
  const edited = structuredClone(source);
  edited.audience = "A different audience";
  edited.scenes.reverse();
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    storyboardResponse(edited),
  );
  const result = await revise("Improve the examples.");
  assert.deepEqual(result, {
    state: "failed",
    errorCode: "STORYBOARD_INVALID",
    issues: [
      { path: "scenes", code: "REVISION_SCENE_SEQUENCE" },
      { path: "audience", code: "REVISION_PINNED_METADATA" },
    ],
  });
  assert.equal(fetch.mock.callCount(), 2);
});

test("stops on transport ambiguity, a provider limit, or truncated output", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fixture network error");
  });
  assert.deepEqual(await revise("Edit the example."), {
    state: "unknown",
    errorCode: "PROVIDER_OUTCOME_UNKNOWN",
  });
  fetch.mock.mockImplementation(
    async () => new Response(null, { status: 429 }),
  );
  assert.deepEqual(await revise("Edit the example."), {
    state: "failed",
    errorCode: "PROVIDER_LIMIT",
  });
  fetch.mock.mockImplementation(async () =>
    storyboardResponse(source, "MAX_TOKENS"),
  );
  assert.deepEqual(await revise("Edit the example."), {
    state: "failed",
    errorCode: "PROVIDER_RESPONSE_INVALID",
  });
  assert.equal(fetch.mock.callCount(), 3);
});
