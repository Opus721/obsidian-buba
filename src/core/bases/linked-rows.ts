// Shared layout facts for preview and complete linked-row lists. No stored links are changed.
export const LINKED_PREVIEW = 5;

/** Match task screens: proportional prefix and tabular digits, measured over the entire collection. */
export function linkedNumberWidth(numbers: readonly string[], measure: (text: string) => number): number {
  const digit = Math.max(...[...'0123456789'].map(measure));
  let width = 0;
  for (const number of numbers) {
    if (!number) continue;
    const match = /^(.*?)(\d+)$/.exec(number);
    width = Math.max(width, match ? measure(match[1]!) + digit * match[2]!.length : measure(number));
  }
  return width ? Math.min(144, Math.ceil(width) + 4) : 0;
}

/** Longest whole-chip prefix that fits before +N, up to the requested number of lines. */
export function linkedChipCount(
  widths: readonly number[],
  room: number,
  lines = 2,
  gap = 4,
  countWidth: number | ((hidden: number) => number) = 43,
  total = widths.length,
): number {
  if (!widths.length || room <= 0) return 0;
  const place = (used: number, line: number, width: number): [number, number] =>
    used && used + gap + width > room ? [width, line + 1] : [used ? used + gap + width : width, line];
  let used = 0,
    line = 1,
    kept = 0;
  for (let i = 0; i < widths.length; i++) {
    [used, line] = place(used, line, Math.min(room, widths[i]!));
    if (line > lines) break;
    const hidden = total - i - 1;
    if (!hidden) return total;
    const counter = typeof countWidth === 'number' ? countWidth : countWidth(hidden);
    if (place(used, line, counter)[1] <= lines) kept = i + 1;
  }
  return kept;
}

const READABLE_FIRST_LINK = 64;

/** Board cards measure only the prefix that could fit. The rest still count towards the complete child list. */
export function childChipPreview(
  widths: readonly number[],
  total: number,
  room: number,
  gap: number,
  countWidth: (hidden: number) => number,
): { kept: number; firstWidth: number | null } {
  if (!widths.length || room <= 0) return { kept: 0, firstWidth: null };
  const kept = linkedChipCount(widths, room, 1, gap, countWidth, total);
  if (kept && widths[0]! <= room) return { kept, firstWidth: null };
  const firstRoom = total > 1 ? room - gap - countWidth(total - 1) : room;
  return firstRoom >= READABLE_FIRST_LINK
    ? { kept: 1, firstWidth: firstRoom }
    : { kept: 0, firstWidth: null };
}

/** One line of values on a phone. Keep a readable first label next to the remaining count when no full name fits. */
export function phoneChipPreview(widths: readonly number[], room: number, gap: number, count: number) {
  const kept = linkedChipCount(widths, room, 1, gap, count);
  const firstRoom = room - gap - count;
  if (!kept && widths.length > 1 && firstRoom >= READABLE_FIRST_LINK)
    return { kept: 1, firstWidth: firstRoom };
  return { kept, firstWidth: null };
}
