import { linkLabel } from './links.ts';
import { markdownBlockAt, type MarkdownBlock } from './markdown-blocks.ts';

/** A standalone link keeps the entire native target (including the selected view) and optional alias. */
export function blockLink(line: string) {
  const match = /^(\s*)(!?)\[\[([^[\]|#\n]+)(#[^[\]|\n]*)?(?:\|([^[\]\n]*))?\]\]\s*$/.exec(line);
  if (!match) return null;
  const path = match[3]!.trim();
  if (!path) return null;
  return {
    offset: match[1]!.length,
    expanded: !!match[2],
    path,
    target: path + (match[4] ?? ''),
    alias: match[5]?.trim(),
  };
}

export function compactBaseLink(path: string, title: string, view?: string): string | null {
  if (/[[\]|\r\n]/.test(path) || (view && /[[\]|\r\n]/.test(view))) return null;
  const label = linkLabel(title);
  return `[[${path}${view ? '#' + view : ''}${label ? '|' + label : ''}]]`;
}

export function blockRemoval(text: string, block: MarkdownBlock) {
  const { from, to } = block;
  // Without a blank line the editor would combine the remaining paragraphs into one draggable block.
  if (
    block.kind !== 'blank' &&
    from > 0 &&
    to < text.length &&
    markdownBlockAt(text, from - 1)?.kind === 'paragraph' &&
    markdownBlockAt(text, to + 1)?.kind === 'paragraph'
  )
    return { from, to, insert: '' };
  if (text[to] === '\n') {
    const extra = block.kind !== 'blank' && text[from - 2] === '\n' && text[to + 1] === '\n';
    return { from, to: to + (extra ? 2 : 1), insert: '' };
  }
  if (from === to && from > 0 && markdownBlockAt(text, from - 1)) return { from: from - 1, to, insert: '' };
  return { from, to, insert: '' };
}
