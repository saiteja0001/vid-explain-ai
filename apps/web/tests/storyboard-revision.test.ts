import assert from "node:assert/strict";
import { test } from "node:test";
import type { Idea, Issue, Plan } from "../src/storyboards/contracts.ts";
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

function storyboardResponse(plan: Plan, finishReason = "STOP") {
  const document = {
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
  return Response.json({
    candidates: [
      {
        finishReason,
        content: { parts: [{ text: JSON.stringify(document) }] },
      },
    ],
  });
}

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
