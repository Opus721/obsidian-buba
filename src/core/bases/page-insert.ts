//                                                                                                                  
//                                                                                                                  
//                                                                                                                  
//                                                                                                             
//                                                                                          

import { t } from '../i18n/dict/bases.ts';

export type InsertKind =
  | 'text'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullet'
  | 'number'
  | 'todo'
  | 'quote'
  | 'callout'
  | 'table'
  | 'divider'
  | 'code'
  | 'mermaid'
  | 'toc'
  | 'page'
  | 'pageLink'
  | 'base'
  | 'baseView';

export interface InsertItem {
  kind: InsertKind;
  /** Lucide icon. */
  icon: string;
  /** The Markdown a person can type instead, shown at the right as Notion shows it («#», «-», «[]»). */
  hint?: string;
  /** English words a query finds the item by, besides its label (other languages: the label's words, src/bases). */
  words: string;
  /** Where the context menu puts it: «Paragraph» — what a line becomes; «Insert» — what is put at the cursor. */
  group: 'paragraph' | 'insert';
}

/** In the order of the «/» menu: the module's own first (Notion's «Suggested»), then the text blocks. */
export const INSERT_ITEMS: readonly InsertItem[] = [
  { kind: 'page', icon: 'file-plus-2', words: 'page subpage', group: 'insert' },
  { kind: 'pageLink', icon: 'link', words: 'link existing page', group: 'insert' },
  { kind: 'base', icon: 'table-2', words: 'base database table new', group: 'insert' },
  {
    kind: 'baseView',
    icon: 'layout-list',
    words: 'view linked base database existing',
    group: 'insert',
  },
  { kind: 'text', icon: 'pilcrow', words: 'text paragraph plain', group: 'paragraph' },
  { kind: 'h1', icon: 'heading-1', hint: '#', words: 'heading title h1', group: 'paragraph' },
  { kind: 'h2', icon: 'heading-2', hint: '##', words: 'heading subtitle h2', group: 'paragraph' },
  { kind: 'h3', icon: 'heading-3', hint: '###', words: 'heading h3', group: 'paragraph' },
  {
    kind: 'bullet',
    icon: 'list',
    hint: '-',
    words: 'bulleted list bullet',
    group: 'paragraph',
  },
  {
    kind: 'number',
    icon: 'list-ordered',
    hint: '1.',
    words: 'numbered list ordered',
    group: 'paragraph',
  },
  {
    kind: 'todo',
    icon: 'list-checks',
    hint: '[]',
    words: 'todo to-do task checkbox',
    group: 'paragraph',
  },
  { kind: 'quote', icon: 'quote', hint: '>', words: 'quote blockquote', group: 'paragraph' },
  { kind: 'callout', icon: 'message-square-quote', words: 'callout note', group: 'insert' },
  { kind: 'table', icon: 'table', words: 'table grid', group: 'insert' },
  {
    kind: 'divider',
    icon: 'minus',
    hint: '---',
    words: 'divider separator line hr',
    group: 'insert',
  },
  { kind: 'code', icon: 'code', hint: '```', words: 'code block', group: 'insert' },
  { kind: 'mermaid', icon: 'workflow', words: 'mermaid diagram flowchart', group: 'insert' },
  {
    kind: 'toc',
    icon: 'list-tree',
    words: 'table of contents toc outline',
    group: 'insert',
  },
];

/** The fenced block whose content is drawn as the page's table of contents. */
export const TOC_BLOCK = 'buba-toc';

/** Longest query «/» keeps: past it the slash is taken for text. */
const QUERY_MAX = 24;

/* 
                                                                                                                  
                                                                                                                  
                                                                                                                
                                                                                                                 
                                                         
 */
export function slashAt(before: string): { from: number; query: string } | null {
  const m = /(^|\s)\/([^/]*)$/.exec(before);
  if (!m) return null;
  const query = m[2] ?? '';
  if (query.length > QUERY_MAX || /^\s|\s\s/.test(query)) return null;
  return { from: m.index + (m[1] ?? '').length, query };
}

const norm = (s: string): string => s.toLocaleLowerCase().replace(/\u0451/g, '\u0435');

/**
 * Items a query finds, in the menu's order: every word of the query starts a word of the item's label or of its
 * words. `label` gives the item's label and other words of it in the language of the interface.
 */
export function searchInsert(
  items: readonly InsertItem[],
  query: string,
  label: (kind: InsertKind) => string,
): InsertItem[] {
  const q = norm(query).trim();
  if (!q) return [...items];
  const parts = q.split(/\s+/);
  return items.filter((it) => {
    const words = norm(`${label(it.kind)} ${it.words} ${it.hint ?? ''}`).split(/[\s\-.]+/);
    return parts.every((p) => words.some((w) => w.startsWith(p)));
  });
}

/** What a line starts with for a block kind; `null` — the kind is not a line's start. */
export function blockPrefix(kind: InsertKind): string | null {
  switch (kind) {
    case 'text':
      return '';
    case 'h1':
      return '# ';
    case 'h2':
      return '## ';
    case 'h3':
      return '### ';
    case 'bullet':
      return '- ';
    case 'number':
      return '1. ';
    case 'todo':
      return '- [ ] ';
    case 'quote':
      return '> ';
    default:
      return null;
  }
}

/** A line's own start: its indent, then a heading, a quote, a list item or a task, which a new kind replaces. */
const LINE_START = /^(\s*)(?:#{1,6}\s+|>\s?|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;

/** The line with its start made `prefix`: a heading, a list or a quote becomes another; the indent stays. */
export function withPrefix(line: string, prefix: string): { line: string; cut: number; indent: number } {
  const m = LINE_START.exec(line)!;
  const indent = m[1] ?? '';
  const rest = line.slice(m[0].length);
  return { line: `${indent}${prefix}${rest}`, cut: m[0].length, indent: indent.length };
}

/** What an insert kind puts at the cursor: the text and where the cursor goes in it (an offset). */
export function insertText(kind: InsertKind, calloutTitle = ''): { text: string; cursor: number } | null {
  switch (kind) {
    case 'callout': {
      const text = `> [!note] ${calloutTitle}\n> `;
      return { text, cursor: text.length };
    }
    case 'table': {
      const text = '|  |  |\n| --- | --- |\n|  |  |';
      return { text, cursor: 2 };
    }
    case 'divider':
      return { text: '---\n', cursor: 4 };
    case 'code':
      return { text: '```\n\n```', cursor: 4 };
    case 'mermaid': {
      const start = '```mermaid\nflowchart TD\n    A["';
      const idea = t('insDiagramIdea');
      const progress = t('insDiagramInProgress');
      const done = t('insDiagramDone');
      const text = [`${start}${idea}"] --> B["${progress}"]`, `    B --> C["${done}"]`, '```', ''].join('\n');
      return { text, cursor: start.length };
    }
    case 'toc':
      return { text: `\`\`\`${TOC_BLOCK}\n\`\`\`\n`, cursor: TOC_BLOCK.length + 8 };
    default:
      return null;
  }
}

/** Replace the query and put the caret in the resulting line/block in one editor transaction. */
export function blockEdit(
  line: string,
  from: number,
  to: number,
  previous: string | null,
  kind: InsertKind,
  block = insertText(kind),
): { text: string; cursor: number } {
  const kept = line.slice(0, from) + line.slice(to);
  const prefix = blockPrefix(kind);
  if (prefix !== null) {
    const next = withPrefix(kept, prefix);
    return { text: next.line, cursor: next.indent + prefix.length + Math.max(0, from - next.cut) };
  }
  if (!block) return { text: kept, cursor: from };
  if (kind === 'page' || kind === 'pageLink' || kind === 'base' || kind === 'baseView') {
    const prefix = line.slice(0, from).trimEnd();
    const before = prefix ? prefix + '\n' : '';
    const after = line.slice(to).trimStart();
    return { text: before + block.text + after, cursor: before.length + block.cursor };
  }
  let before = kept.trim() ? kept + '\n' : '';
  // A divider under prose is a Setext heading. At the start of a note it can open YAML.
  if (kind === 'divider' && (before || previous === null || previous.trim())) before += '\n';
  return { text: before + block.text, cursor: before.length + block.cursor };
}

export interface HeadingLike {
  heading: string;
  level: number;
}

export interface OutlineItem {
  text: string;
  /** 0 for the page's highest heading level: a page of «##» and «###» starts at 0, not 1. */
  depth: number;
  /** Index among the page's headings (Obsidian's `headings` of the file cache). */
  index: number;
}

/** The headings of a page as an outline: the highest level used is depth 0; empty headings are left out. */
export function outline(headings: readonly HeadingLike[]): OutlineItem[] {
  const shown = headings
    .map((h, index) => ({ text: h.heading.trim(), level: h.level, index }))
    .filter((h) => h.text);
  if (!shown.length) return [];
  const top = Math.min(...shown.map((h) => h.level));
  return shown.map((h) => ({ text: h.text, depth: Math.min(h.level - top, 4), index: h.index }));
}

/**
 * The heading the reader is at: the last one whose top is at or above `line` (the top of the page's visible part,
 * with a little room), by the headings' positions from the top of the text; the first one when none is above.
 */
export function currentHeading(tops: readonly number[], line: number): number {
  let at = 0;
  for (let i = 0; i < tops.length; i++) if (tops[i]! <= line) at = i;
  return tops.length ? at : -1;
}
