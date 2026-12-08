// Ctrl+C and Ctrl+V of a table view's cells (G20), as Notion's and a spreadsheet's: cells go out as text with tabs
// between columns and line breaks between rows (TSV, what Excel, Google Sheets and Numbers copy and take), and
//                                                                                                             
// same rules as «Rows from CSV» (`cellValue`) — numbers, checkboxes, options, dates, relations by a row's title —,
// its control characters are cut out, and a text past the limits is refused whole, never cut. No `obsidian`.
import { cellValue, DATE_RANGE_SEPARATOR, isYes, type ImportField, type ImportLink } from './csv-import.ts';
import type { Cell, Rect } from './cell-nav.ts';
import { safeCell } from './export-cells.ts';
import { strings as basesWords } from '../i18n/dict/bases.ts';
import { strings as keysWords } from '../i18n/dict/bases-keys.ts';

/** At most this many rows are pasted at once: a bigger text is refused with its numbers. */
export const PASTE_ROWS_MAX = 500;
/** At most this many characters in one pasted value. */
export const PASTE_CHARS_MAX = 10_000;
/** At most this many rows are copied at once: 50 000 rows would make a text of tens of megabytes. */
export const COPY_ROWS_MAX = 10_000;

/**
 * The cells of a TSV text by rows: columns at tabs, rows at line breaks; a cell that starts with `"` is quoted as
 * Excel quotes it (`""` is a quote inside), so a value with a tab or a line break comes whole. The line break that
 * ends the text (every spreadsheet adds one) makes no row.
 */
export function parseTsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let wasQuoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '' && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
    } else if (c === '\t') {
      row.push(cell);
      cell = '';
      wasQuoted = false;
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      wasQuoted = false;
    } else cell += c;
  }
  if (cell !== '' || row.length || wasQuoted) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Control characters of a value cut out; a tab inside a quoted cell becomes a space, a line break stays. */
export function cleanText(text: string): string {
  let out = '';
  for (const ch of text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ')) {
    const code = ch.charCodeAt(0);
    // C0 but the line break, DEL and C1: a pasted text never writes them into a note.
    if ((code < 0x20 && ch !== '\n') || (code >= 0x7f && code <= 0x9f)) continue;
    out += ch;
  }
  return out;
}

/** Why a pasted text is refused whole; `null` — it is taken. */
export type PasteRefusal =
  { kind: 'rows'; count: number; max: number } | { kind: 'chars'; count: number; max: number };

export function pasteRefusal(table: readonly (readonly string[])[]): PasteRefusal | null {
  if (table.length > PASTE_ROWS_MAX) return { kind: 'rows', count: table.length, max: PASTE_ROWS_MAX };
  let longest = 0;
  for (const r of table) for (const v of r) longest = Math.max(longest, v.length);
  return longest > PASTE_CHARS_MAX ? { kind: 'chars', count: longest, max: PASTE_CHARS_MAX } : null;
}

/**
 * A column a paste can write: its field, and for a date that has an end (core/bases/date-value.ts) the note key of
 * the end; `null` — a column it cannot (computed, files, a title, a repeat).
 */
export type PasteColumn = (ImportField & { end?: string }) | null;

/** One value a paste writes: the row and column by place, and the value (`EMPTY` — the cell is cleared). */
export interface PasteWrite {
  row: number;
  col: number;
  value: unknown;
  /** A date with an end: the end's value too (`null` — a date pasted alone has none). */
  end?: unknown;
}

export interface PastePlan {
  writes: PasteWrite[];
  /** Options a select or multi-select gets for values it does not have yet, by key (never a people field). */
  newOptions: Map<string, string[]>;
  /** Cells of columns a paste cannot write (computed, files, the title). */
  readOnly: number;
  /** Values that fit no field: a word in a number, an unknown status, a title no row of a relation has. */
  notFit: number;
  /** Cells past the last row or column of the view: a paste makes no rows and no columns. */
  cut: number;
}

const fold = (s: string): string => s.trim().toLocaleLowerCase();

/** An unticked box as a table writes it, in every dictionary language; a word neither yes nor no does not fit. */
const NO = new Set(
  [
    'no',
    'false',
    'n',
    '0',
    '-',
    '✗',
    '✕',
    'unchecked',
    ...Object.values(basesWords).map((d) => (d as Partial<Record<string, unknown>>).wordNo),
    ...Object.values(keysWords).map((d) => (d as Partial<Record<string, unknown>>).wordFalse),
  ]
    .filter((w): w is string => typeof w === 'string' && !!w)
    .map(fold),
);

/** What an emptied cell holds: an unticked box, an empty list, or nothing. */
export function emptyValue(f: Pick<ImportField, 'type' | 'limit'>): unknown {
  if (f.type === 'checkbox') return false;
  if (f.type === 'multi' || f.type === 'tags') return [];
  if (f.type === 'relation') return f.limit === 'one' ? null : [];
  return null;
}

/**
 * What a paste of `table` writes into a view of `rows` rows and `columns` from `start`. One value pasted over a
 * rectangle of several cells (`fill`) goes into each of them, as in Notion. An empty pasted cell clears its cell.
 * `link` — the link to a row a relation names by its title.
 */
export function pastePlan(
  table: readonly (readonly string[])[],
  start: Cell,
  rows: number,
  columns: readonly PasteColumn[],
  link: ImportLink,
  fill: Rect | null = null,
  language?: string,
): PastePlan {
  const plan: PastePlan = { writes: [], newOptions: new Map(), readOnly: 0, notFit: 0, cut: 0 };
  const optionsOf = (f: ImportField): string[] => [
    ...(f.options ?? []).map((o) => o.name),
    ...(plan.newOptions.get(f.key) ?? []),
  ];
  const option = (f: ImportField, text: string, add: boolean): string | null => {
    const known = optionsOf(f).find((o) => fold(o) === fold(text));
    if (known) return known;
    // A name pasted is no new person, as in Notion (G02): only the vault's people go into a people column.
    if (!add || f.people) return null;
    plan.newOptions.set(f.key, [...(plan.newOptions.get(f.key) ?? []), text]);
    return text;
  };
  const one = table.length === 1 && table[0]!.length === 1;
  const put = (row: number, col: number, raw: string) => {
    if (row >= rows || col >= columns.length) {
      plan.cut++;
      return;
    }
    const f = columns[col];
    if (!f) {
      plan.readOnly++;
      return;
    }
    const text = cleanText(raw).trim();
    const end = f.type === 'date' && f.end ? { end: null as unknown } : {};
    if (!text) {
      plan.writes.push({ row, col, value: emptyValue(f), ...end });
      return;
    }
    if (f.type === 'checkbox') {
      if (isYes(text)) plan.writes.push({ row, col, value: true });
      else if (NO.has(fold(text))) plan.writes.push({ row, col, value: false });
      else plan.notFit++;
      return;
    }
    if (f.type === 'date') {
      // A date with its end: both ends where the field has one, else the start alone.
      const [from, to] = text.split(DATE_RANGE_SEPARATOR);
      const start = cellValue(f, from ?? '', option, link, language);
      const last = to === undefined ? null : cellValue(f, to, option, link, language);
      if (start === undefined || last === undefined) plan.notFit++;
      else plan.writes.push({ row, col, value: start, ...(f.end ? { end: last } : {}) });
      return;
    }
    const value = cellValue(f, text, option, link, language, () => plan.notFit++);
    if (value === undefined) plan.notFit++;
    else plan.writes.push({ row, col, value });
  };
  if (one && fill && (fill.bottom > fill.top || fill.right > fill.left)) {
    const v = table[0]![0]!;
    for (let r = fill.top; r <= fill.bottom; r++) for (let c = fill.left; c <= fill.right; c++) put(r, c, v);
    return plan;
  }
  table.forEach((cells, i) => cells.forEach((v, j) => put(start.row + i, start.col + j, v)));
  return plan;
}

/** A cell as a TSV text holds it: quoted when it has a tab, a line break or a quote; a formula start defused. */
function tsvCell(text: string): string {
  const v = safeCell(text);
  return /[\t\r\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Cells by rows as a TSV text, as a spreadsheet takes it from the clipboard. */
export function tsvText(cells: readonly (readonly string[])[]): string {
  return cells.map((r) => r.map(tsvCell).join('\t')).join('\n');
}
