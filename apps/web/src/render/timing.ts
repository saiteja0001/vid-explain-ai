import { BufferSource, Input, MP3 } from "mediabunny";
import { z } from "zod";
import type { Plan } from "../storyboards/contracts.ts";
import { phraseIndex } from "../storyboards/narration.ts";

type Scene = Plan["scenes"][number];
const times = z.array(z.number().finite().min(0).max(90)).min(1).max(8_000);
export const speechSchema = z.object({
  audio_base64: z
    .string()
    .min(4)
    .max(6 * 1024 * 1024),
  alignment: z.object({
    characters: z.array(z.string().min(1).max(8)).min(1).max(8_000),
    character_start_times_seconds: times,
    character_end_times_seconds: times,
  }),
});
export type Speech = z.infer<typeof speechSchema>;
export type Caption = {
  start: number;
  end: number;
  text: string;
  sourceStart: number;
  sourceEnd: number;
};
export type TimedScene = {
  id: string;
  title: string;
  kicker: string;
  visual: Scene["visual"];
  frames: number;
  audio: string;
  captions: Caption[];
  events: (Pick<Scene["events"][number], "targetId" | "action"> & {
    start: number;
    end: number;
  })[];
};

export function spokenNarration(scene: Scene) {
  const replacements = scene.pronunciation
    .map((item) => ({
      start: phraseIndex(scene.narration, item),
      length: item.phrase.length,
      spokenAs: item.spokenAs,
    }))
    .sort((a, b) => a.start - b.start);
  let text = "";
  let index = 0;
  const spans: { start: number; end: number }[] = [];
  for (const item of replacements) {
    if (item.start < index) throw new Error("Pronunciation spans overlap.");
    while (index < item.start) {
      spans.push({ start: text.length, end: text.length + 1 });
      text += scene.narration[index++];
    }
    const range = {
      start: text.length,
      end: text.length + item.spokenAs.length,
    };
    text += item.spokenAs;
    for (let count = 0; count < item.length; count++) spans.push(range);
    index += item.length;
  }
  while (index < scene.narration.length) {
    spans.push({ start: text.length, end: text.length + 1 });
    text += scene.narration[index++];
  }
  return { text, spans };
}

export async function compileSpeech(
  scene: Scene,
  speech: Speech,
  fps: number,
  audio: string,
) {
  const { text, spans } = spokenNarration(scene);
  const {
    characters,
    character_start_times_seconds: starts,
    character_end_times_seconds: ends,
  } = speech.alignment;
  if (
    characters.join("") !== text ||
    characters.length !== starts.length ||
    starts.length !== ends.length
  )
    throw new Error("Speech alignment does not match the narration.");
  const bytes = Buffer.from(speech.audio_base64, "base64");
  if (bytes.toString("base64") !== speech.audio_base64)
    throw new Error("The speech audio is malformed.");
  using media = new Input({ formats: [MP3], source: new BufferSource(bytes) });
  const track = await media.getPrimaryAudioTrack();
  const duration = track && (await track.computeDuration());
  if (!duration || !Number.isFinite(duration) || duration > 90)
    throw new Error("Speech audio has an invalid duration.");
  const timing: { start: number; end: number }[] = [];
  for (const [index, character] of characters.entries()) {
    if (
      starts[index] > ends[index] ||
      ends[index] > duration + 0.12 ||
      (index &&
        (starts[index] < starts[index - 1] || ends[index] < ends[index - 1]))
    )
      throw new Error("Speech alignment has invalid timestamps.");
    for (let offset = 0; offset < character.length; offset++)
      timing.push({
        start: starts[index],
        end: Math.min(duration, ends[index]),
      });
  }
  const frames = Math.ceil(duration * fps);
  const words = [...scene.narration.matchAll(/\S+/gu)];
  const offsets = new Map<number, number>();
  let unit = 0;
  let point = 0;
  for (const character of scene.narration) {
    offsets.set(unit, point++);
    unit += character.length;
  }
  offsets.set(unit, point);
  const captions: Caption[] = [];
  for (let index = 0; index < words.length; index += 5) {
    const group = words.slice(index, index + 5);
    const first = group[0];
    const last = group[group.length - 1];
    const start = Math.floor(timing[spans[first.index].start].start * fps);
    const end = Math.min(
      frames,
      Math.ceil(
        timing[spans[last.index + last[0].length - 1].end - 1].end * fps,
      ),
    );
    const caption = {
      start,
      end,
      text: group.map((word) => word[0]).join(" "),
      sourceStart: offsets.get(first.index) ?? 0,
      sourceEnd: offsets.get(last.index + last[0].length) ?? point,
    };
    const previous = captions.at(-1);
    if (previous && start <= previous.start) {
      previous.end = Math.max(previous.end, end);
      previous.text += ` ${caption.text}`;
      previous.sourceEnd = caption.sourceEnd;
    } else if (end > start) {
      if (previous) previous.end = Math.min(previous.end, start);
      captions.push(caption);
    } else {
      throw new Error("A caption span has no measurable audio.");
    }
  }
  const events = scene.events.map(({ targetId, action, cue, durationMs }) => {
    const index = phraseIndex(scene.narration, cue);
    const start = Math.round(
      (timing[spans[index].start].start + cue.offsetMs / 1_000) * fps,
    );
    const end = start + Math.max(1, Math.ceil((durationMs * fps) / 1_000));
    if (start < 0 || end > frames)
      throw new Error("An animation cue falls outside the scene.");
    return { targetId, action, start, end };
  });
  const timed: TimedScene = {
    id: scene.id,
    title: scene.title,
    kicker: scene.kicker,
    visual: scene.visual,
    frames,
    audio,
    captions,
    events,
  };
  return { timed, bytes };
}

function vttTime(frames: number, fps: number) {
  const ms = Math.round((frames * 1_000) / fps);
  return new Date(ms).toISOString().slice(11, 23);
}

export function captionsFile(scenes: TimedScene[], fps: number) {
  let cursor = 0;
  const blocks = scenes.flatMap((scene) => {
    const offset = cursor;
    cursor += scene.frames;
    return scene.captions.map(
      ({ start, end, text }) =>
        `${vttTime(offset + start, fps)} --> ${vttTime(offset + end, fps)}\n${text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}`,
    );
  });
  return Buffer.from(`WEBVTT\n\n${blocks.join("\n\n")}\n`, "utf8");
}
