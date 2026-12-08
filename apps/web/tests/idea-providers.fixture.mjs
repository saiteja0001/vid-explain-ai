import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

const fetchUpstream = globalThis.fetch;
const narration = [
  "Hold two bar magnets near each other and notice whether they pull together or push apart. The first magnet has two poles, and the second does too. When the north pole of one magnet faces the south pole of the other, the magnets attract. Turn one magnet around and feel the push.",
  "You can test the pattern with a compass. Its needle is a small magnet that turns in a magnetic field. Bring a bar magnet nearby and the needle changes direction. Move the magnet farther away to see the effect weaken. The compass lets you compare the field at several positions without touching the magnet.",
  "Here is the rule you can take away. Opposite poles attract and like poles repel. Direction matters as much as distance. Try rotating one magnet slowly before repeating the test with the poles farther apart. Predict what you will feel, then compare your prediction with what actually happens in each position.",
];

async function storyboard(body, { savedIdea, repair }) {
  assert.equal(
    body.generationConfig.responseJsonSchema.properties.scenes.items.properties
      .visual.properties.dataJson.type,
    "string",
  );
  console.info(
    repair ? "Storyboard fixture repair" : "Storyboard fixture initial",
  );
  await setTimeout(700);
  if (savedIdea.topic === "Storyboard provider limit")
    return new Response("", { status: 429 });
  if (savedIdea.topic === "Storyboard transport ambiguity")
    throw new TypeError("fixture transport failure");
  const valid = repair && savedIdea.topic !== "Invalid storyboard";
  if (repair)
    assert.ok(repair.issues.some(({ code }) => code === "CUE_NOT_FOUND"));
  const plan = {
    schemaVersion: 2,
    title: "How magnets interact",
    audience: savedIdea.audience,
    learningObjective: "Predict whether two bar magnets attract or repel.",
    language: "en",
    voicePreset: "daniel-test",
    sources: [],
    scenes: narration.map((text, index) => ({
      id: `scene-${index + 1}`,
      title: ["Magnetic poles", "Try a compass", "Predict the result"][index],
      kicker: "",
      narration: text,
      pronunciation: [],
      visual: {
        component: index ? "takeaway" : "title",
        version: 1,
        dataJson: '{"labels":["Magnetic poles"]}',
      },
      events: index
        ? []
        : [
            {
              id: "reveal",
              targetId: "label-1",
              action: "reveal",
              cue: {
                phrase: valid
                  ? "Hold two bar magnets"
                  : "Phrase absent from narration",
                occurrence: 1,
                offsetMs: 0,
              },
              durationMs: 500,
            },
          ],
      sourceIds: [],
    })),
  };
  return Response.json({
    candidates: [
      {
        finishReason: "STOP",
        content: { parts: [{ text: JSON.stringify(plan) }] },
      },
    ],
  });
}

globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "api.openai.com")
    throw new Error("Unexpected OpenAI request in the Gemini fixture.");
  if (url.hostname === "generativelanguage.googleapis.com") {
    const body = JSON.parse(options.body);
    const payload = JSON.parse(body.contents[0].parts[0].text);
    assert.equal(options.headers["x-goog-api-key"], "fixture-gemini");
    if (payload.sourceStoryboard && payload.revision) {
      const plan = payload.sourceStoryboard;
      const target = payload.revision.sceneId ?? plan.scenes[0].id;
      return Response.json({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    ...plan,
                    scenes: plan.scenes.map(({ visual, ...scene }) => ({
                      ...scene,
                      ...(scene.id === target && {
                        kicker: "Revised in fixture",
                      }),
                      visual: {
                        component: visual.component,
                        version: visual.version,
                        dataJson: JSON.stringify(visual.data),
                      },
                    })),
                  }),
                },
              ],
            },
          },
        ],
      });
    }
    if (payload.savedIdea) return storyboard(body, payload);
    const { currentRequest } = payload;
    assert.match(
      body.systemInstruction.parts[0].text,
      /Follow the current request/,
    );
    await setTimeout(950);
    if (currentRequest === "Provider limit")
      return new Response("", { status: 429 });
    if (currentRequest === "Transport ambiguity")
      throw new TypeError("fixture transport failure");
    const suggestions =
      currentRequest === "Invalid ideas"
        ? []
        : [
            "A kitchen example",
            "A classroom example",
            "An everyday analogy",
          ].map((angle, index) => ({
            topic: `${currentRequest} ${index + 1}`,
            angle,
          }));
    return Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify({ suggestions }) }] },
        },
      ],
    });
  }
  if (url.hostname === "api.elevenlabs.io") {
    assert.equal(options.headers["xi-api-key"], "fixture-elevenlabs");
    return Response.json({
      preview_url:
        "https://storage.googleapis.com/eleven-public-prod/sample.mp3",
    });
  }
  if (url.hostname === "storage.googleapis.com") {
    assert.equal(options.headers, undefined);
    const audio = new Uint8Array(16 * 417);
    for (let offset = 0; offset < audio.length; offset += 417) {
      audio.set([0xff, 0xfb, 0x90, 0x04], offset);
    }
    return new Response(audio, {
      headers: { "Content-Type": "audio/mpeg" },
    });
  }
  return fetchUpstream(input, options);
};
