import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import {
  makeCancelSignal,
  renderMedia,
  selectComposition,
} from "@remotion/renderer";
import { FilePathSource, Input, MP4 } from "mediabunny";
import { renderSettings } from "../src/render/config.ts";
import type { TimedScene } from "../src/render/timing.ts";

const dir = process.argv[2];
const browserExecutable = process.argv[3];
if (!dir) throw new Error("A private render directory is required.");
const { cancel, cancelSignal } = makeCancelSignal();
let stopped = false;
process.stdin.once("end", () => {
  stopped = true;
  cancel();
});
process.stdin.resume();

const scenes = JSON.parse(
  await readFile(join(dir, "timeline.json"), "utf8"),
) as TimedScene[];
const inputProps = { scenes };
const serveUrl = await bundle({
  entryPoint: fileURLToPath(
    new URL("../src/render/composition.tsx", import.meta.url),
  ),
  publicDir: join(dir, "audio"),
  outDir: join(dir, "bundle"),
  enableCaching: false,
});
if (stopped) process.exit(1);
const options = {
  serveUrl,
  browserExecutable: browserExecutable || null,
  inputProps,
  logLevel: "error" as const,
};
const composition = await selectComposition({ id: "Explainer", ...options });
if (stopped) process.exit(1);
const outputLocation = join(dir, "output.mp4");
await renderMedia({
  ...options,
  composition,
  outputLocation,
  cancelSignal,
  codec: "h264",
  audioCodec: "aac",
  pixelFormat: "yuv420p",
  x264Preset: "veryfast",
  concurrency: 2,
});
using media = new Input({
  formats: [MP4],
  source: new FilePathSource(outputLocation),
});
const video = await media.getPrimaryVideoTrack();
const audio = await media.getPrimaryAudioTrack();
const durationSeconds = video && (await video.computeDuration());
const audioDuration = audio && (await audio.computeDuration());
if (
  !video ||
  !audio ||
  !durationSeconds ||
  !audioDuration ||
  (await video.getCodec()) !== "avc" ||
  (await audio.getCodec()) !== "aac" ||
  (await video.getDisplayWidth()) !== renderSettings.width ||
  (await video.getDisplayHeight()) !== renderSettings.height ||
  Math.abs(durationSeconds - audioDuration) > 0.1
)
  throw new Error("The final MP4 failed media validation.");
await writeFile(join(dir, "result.json"), JSON.stringify({ durationSeconds }));
process.stdin.destroy();
