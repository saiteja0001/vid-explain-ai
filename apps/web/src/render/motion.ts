export function revealOpacity(
  frame: number,
  { start, end }: { start: number; end: number },
) {
  return Math.max(0, Math.min(1, (frame - start + 1) / (end - start)));
}
