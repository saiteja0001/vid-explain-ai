export function fitCaption(
  text: string,
  measure: (value: string, size: number) => number,
  width: number,
) {
  const tokens = text.match(/\S+\s*/gu) ?? [];
  for (let size = 40; size >= 24; size -= 2) {
    const lines: string[] = [];
    let current = "";
    for (const token of tokens) {
      if (current && measure(current + token.trimEnd(), size) > width) {
        lines.push(current);
        current = token;
      } else current += token;
    }
    if (current) lines.push(current);
    if (
      lines.length <= 2 &&
      lines.every((line) => measure(line.trimEnd(), size) <= width)
    )
      return { lines, size };
  }
  throw new Error("Caption does not fit the video safe area.");
}
