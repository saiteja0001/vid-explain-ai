import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

const fetchUpstream = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "generativelanguage.googleapis.com") {
    const body = JSON.parse(options.body);
    const { currentRequest } = JSON.parse(body.contents[0].parts[0].text);
    assert.equal(options.headers["x-goog-api-key"], "fixture-gemini");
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
