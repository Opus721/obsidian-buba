import { markdownBlockAt } from './markdown-blocks.ts';
import { blockLink } from './page-block.ts';
import { pageIdOf } from './pages.ts';
import { locate } from './paths.ts';
import { isId } from './ids.ts';
import { isHerePath } from './embed-here.ts';

// A native, readable alias distinguishes an explicit reference even if the target is later reparented.
export const referenceMark = '↗ ';

export function sectionTarget(path: string): string | null {
  const location = locate(path);
  if (location?.kind === 'base' || (location?.kind === 'tab' && isHerePath(path))) return location.baseId;
  return pageIdOf(path) ?? (isId(path) ? path : null);
}

export function placements(text: string, resolve: (path: string) => string | null = sectionTarget) {
  const found = new Map<string, { from: number; end: number; line: string; nested: boolean }>();
  for (const match of text.matchAll(/^[ \t]*!?\[\[[^\r\n]+\]\][ \t]*\r?$/gm)) {
    const raw = match[0];
    const link = blockLink(raw);
    if (!link || link.alias?.startsWith(referenceMark)) continue;
    const id = resolve(link.path);
    if (!id || (link.path !== link.target && !link.path.endsWith('.base')) || found.has(id)) continue;
    const from = match.index;
    const block = markdownBlockAt(text, from);
    if (block?.kind !== 'embed' || block.from !== from) continue;
    const after = block.to + (/^\r?\n/.exec(text.slice(block.to))?.[0].length ?? 0);
    const between =
      from > 0 &&
      after < text.length &&
      markdownBlockAt(text, from - (text[from - 2] === '\r' ? 2 : 1))?.kind === 'paragraph' &&
      markdownBlockAt(text, after)?.kind === 'paragraph';
    found.set(id, {
      from,
      nested: block.parentFrom !== undefined,
      end: between ? block.to : after,
      line: text.slice(from, block.to).trim(),
    });
  }
  return found;
}

export function appendBlocks(text: string, lines: string[]) {
  if (!lines.length) return text;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return text + (text && !text.endsWith('\n') ? eol : '') + lines.join(eol) + eol;
}
