// Native Obsidian metadata is parser input, never permission. The normal metadata observer supplies the exact
// file/data/cache triple of its changed event; getFileCache alone has no public source revision/hash.
import type { CachedMetadata, TFile } from 'obsidian';
import { parseLink, rewriteMdLinks } from '../../../../core/bases/links.ts';

export interface MediaInlineSnapshot {
  path: string;
  raw: string;
  cache: CachedMetadata;
}
export interface MediaInlineCache {
  read(file: TFile): MediaInlineSnapshot | null;
}
const target = (raw: string): string | null => {
  try {
    const value = decodeURIComponent(raw.split('#')[0]!);
    return value &&
      !/^[a-z][a-z0-9+.-]*:/i.test(value) &&
      !value.startsWith('//') &&
      /\.(png|apng|jpe?g|jpe|gif|webp|svg|bmp|avif|heic|heif|tiff?|ico)$/i.test(value)
      ? value
      : null;
  } catch {
    return null;
  }
};
function exactTarget(original: string): string | null {
  if (/^!\[\[[^[\]\r\n]+\]\]$/.test(original)) {
    const parsed = parseLink(original);
    return parsed ? target(parsed.path) : null;
  }
  if (!original.startsWith('![')) return null;
  const found: string[] = [];
  rewriteMdLinks(original, (path) => {
    found.push(path);
    return null;
  });
  return found.length === 1 ? target(found[0]!) : null;
}
/** Exact source range and target are rechecked against current original bytes, not another note's metadata. */
export function nativeInlineImageTargets(
  path: string,
  raw: string,
  body: string,
  snapshot: MediaInlineSnapshot | null,
): string[] {
  if (!snapshot || snapshot.path !== path || snapshot.raw !== raw || !raw.endsWith(body)) return [];
  const begin = raw.length - body.length,
    out: string[] = [];
  const sections = (snapshot.cache.sections ?? []).filter((section) =>
    /^(code|html|yaml)$/.test(section.type),
  );
  const html: [number, number][] = [],
    stack: { name: string; start: number }[] = [];
  for (const token of raw.matchAll(/<!--[\s\S]*?(?:-->|$)|<\/?[a-z][a-z0-9:-]*(?=[\s/>])[^>]*>/gi)) {
    const start = token.index,
      end = start + token[0].length;
    if (
      start < begin ||
      sections.some((section) => section.position.start.offset <= start && section.position.end.offset >= end)
    )
      continue;
    if (token[0].startsWith('<!--')) {
      html.push([start, end]);
      continue;
    }
    const read = /^<(\/?)([a-z][a-z0-9:-]*)/i.exec(token[0])!,
      name = read[2]!.toLowerCase();
    if (read[1]) {
      const at = stack.findLastIndex((item) => item.name === name);
      if (at >= 0) {
        const opening = stack[at]!;
        stack.splice(at);
        html.push([opening.start, end]);
      }
    } else if (
      !/\/\s*>$/.test(token[0]) &&
      !/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(name)
    )
      stack.push({ name, start });
  }
  for (const opening of stack) html.push([opening.start, raw.length]);
  const range = (position: { start: { offset: number }; end: { offset: number } }) => {
    const a = position?.start?.offset,
      b = position?.end?.offset;
    return Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= begin && b > a && b <= raw.length
      ? ([a, b] as const)
      : null;
  };
  for (const embed of snapshot.cache.embeds ?? []) {
    const bounds = range(embed.position);
    if (!bounds || raw.slice(...bounds) !== embed.original) continue;
    if (
      sections.some(
        (section) =>
          /^(code|html|yaml)$/.test(section.type) &&
          section.position.start.offset <= bounds[0] &&
          section.position.end.offset >= bounds[1],
      )
    )
      continue;
    if (html.some(([start, end]) => start <= bounds[0] && end >= bounds[1])) continue;
    const expected = target(embed.link);
    let actual = exactTarget(embed.original);
    if (!actual && /^!\[[^\]\r\n]*\](?:\[[^\]\r\n]*\])?$/.test(embed.original)) {
      const reference = /^!\[([^\]]*)\](?:\[([^\]]*)\])?$/.exec(embed.original)!;
      const label = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
      const id = label(reference[2] || reference[1]!);
      for (const definition of snapshot.cache.referenceLinks ?? []) {
        const bounds = range(definition.position);
        if (!bounds || label(definition.id) !== id) continue;
        const text = raw.slice(...bounds);
        const read = /^\s*\[([^\]\r\n]+)\]:\s*(<[^>\r\n]+>|[^\s]+)(?:\s+["'(].*)?$/.exec(text);
        if (!read || label(read[1]!) !== id) continue;
        const path = read[2]!.startsWith('<') ? read[2]!.slice(1, -1) : read[2]!;
        if (target(path) === target(definition.link)) actual = target(path);
      }
    }
    if (expected && expected === actual) out.push(expected);
  }
  return out;
}
