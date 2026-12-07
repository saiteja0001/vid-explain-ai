import type { Plan } from "./contracts.ts";

export function phraseIndex(
  value: string,
  { phrase, occurrence }: { phrase: string; occurrence: number },
) {
  let start = 0;
  for (let found = 0; found < occurrence; found += 1) {
    const index = value.indexOf(phrase, start);
    if (index === -1) return -1;
    start = index + phrase.length;
  }
  return start - phrase.length;
}

export function countSceneWords(
  scene: Pick<Plan["scenes"][number], "narration" | "pronunciation">,
  report?: (field: string, code: string) => void,
) {
  const spans = scene.pronunciation
    .map((entry, index) => {
      const start = phraseIndex(scene.narration, entry);
      if (start < 0 || !entry.phrase.trim() || !entry.spokenAs.trim())
        report?.(`pronunciation.${index}`, "PRONUNCIATION_NOT_FOUND");
      return {
        start,
        end: start + entry.phrase.length,
        spokenAs: entry.spokenAs,
      };
    })
    .filter(({ start }) => start >= 0)
    .sort((a, b) => a.start - b.start);
  let narration = "";
  let position = 0;
  for (const { start, end, spokenAs } of spans) {
    if (start < position) {
      report?.("pronunciation", "PRONUNCIATION_OVERLAP");
      continue;
    }
    narration += scene.narration.slice(position, start) + spokenAs;
    position = end;
  }
  narration += scene.narration.slice(position);
  return narration.match(/\S+/gu)?.length ?? 0;
}
