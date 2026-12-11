// «Rows from CSV», as Notion's «Merge with CSV»: a table saved from Excel, Google Sheets or Numbers becomes rows of a
// base. Columns go to the fields of the same name, a column with no field becomes a text field, the title is the
// column named as the title field or else the first one. Values are read as the field reads what a person types:
// numbers in the Buba language, options by name (a new one is added, as Notion adds it), several options and
// lists of relations split at commas, single relations match a whole title, dates as ISO or day.month.year.
// No `obsidian` import.
import type { FieldType, NumberFormat, SelectOption } from './fields.ts';
import { strings } from '../i18n/dict/bases.ts';
import { strings as keysWords } from '../i18n/dict/bases-keys.ts';
import { readDate, writeDate } from './date-value.ts';
import { parsePriority } from './status.ts';
import { readNumber } from './values.ts';

/*                                                                                                            */
export const CSV_ROWS_MAX = 10_000;

/* 
                                                                                                                     
                                                                                                                        
                                                                        
 */
export function csvText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  //                                                                                                             
  //                                                                                                        
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  const broken = utf8.split('\uFFFD').length - 1;
  if (!broken) return utf8;
  let wide = 0;
  for (const ch of utf8) if (ch.codePointAt(0)! > 0x7f) wide++;
  return broken <= 2 || broken * 100 <= wide ? utf8 : new TextDecoder('windows-1251').decode(bytes);
}

/** The cells of a CSV text by rows; the separator is the one the first line uses most: comma, semicolon or tab. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const sep = separatorOf(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  // A blank line (Excel ends a file with one) is no row.
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

/** The separator of the header line, outside quotes: the most frequent of `,` `;` and tab; a comma when none. */
function separatorOf(src: string): string {
  const counts = new Map<string, number>([
    [',', 0],
    [';', 0],
    ['\t', 0],
  ]);
  let quoted = false;
  for (const c of src) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && counts.has(c)) counts.set(c, counts.get(c)! + 1);
  }
  let best = ',';
  for (const [c, n] of counts) if (n > counts.get(best)!) best = c;
  return best;
}

/** A field of the base as the import sees it. */
export interface ImportField {
  /** The frontmatter key the value goes to. */
  key: string;
  /** The name shown in the view: a column of this name goes here. */
  name: string;
  type: FieldType;
  options?: readonly SelectOption[];
  format?: NumberFormat;
  /** A relation that holds one link. */
  limit?: 'one';
  /** A value no row stores (the other side of a two-way relation): its column is left out. */
  computed?: boolean;
  /** A select of people: a new name becomes a person of the vault, not an option of the field. */
  people?: boolean;
}

/** What becomes of a CSV table: rows to make, fields and options to add, cells that fit no field. */
export interface CsvPlan {
  rows: { title: string; values: Record<string, unknown> }[];
  /** Columns with no field of their name: text fields to add, under these names. */
  newFields: string[];
  /** Options a select or multi-select gets for values it does not have yet, by key. */
  newOptions: Map<string, string[]>;
  /** Cells left out: a word in a number field, an unknown status, a row a relation does not find. */
  skipped: number;
  /** Date ranges among the skipped cells. Import leaves both ends out. */
  skippedDateRanges: number;
  /** Columns left out: fields a CSV cannot fill (files, rollups, formulas, repeats), a second column of a name. */
  ignored: string[];
}

const TYPES_LEFT_OUT: readonly FieldType[] = ['files', 'rollup', 'formula', 'file', 'title', 'repeat'];

/** The separator Buba and Notion use for the two dates of a range. */
export const DATE_RANGE_SEPARATOR = /\s*(?:→|->)\s*/;

/** The link to a row by title, or null if it cannot be resolved as requested. */
export type ImportLink = (key: string, title: string, requireUnique?: boolean) => string | null;

const fold = (s: string): string => s.trim().toLocaleLowerCase();

/*                                                                                                 */
const dictWords = (key: 'wordYes' | 'wordTrue'): string[] =>
  Object.values(strings)
    .map((dict) => (dict as Partial<Record<string, unknown>>)[key])
    .filter((w): w is string => typeof w === 'string' && !!w)
    .map(fold);

/** Whether a cell's text is a ticked box: «yes», «true», «1», «✓» and the words of each dictionary language. */
export function isYes(text: string): boolean {
  return YES.has(fold(text));
}

const YES = new Set([
  'yes',
  'true',
  'y',
  '1',
  'x',
  '✓',
  '✔',
  'checked',
  'done',
  ...dictWords('wordYes'),
  ...dictWords('wordTrue'),
]);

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
    ...Object.values(strings).map((d) => (d as Partial<Record<string, unknown>>).wordNo),
    ...Object.values(keysWords).map((d) => (d as Partial<Record<string, unknown>>).wordFalse),
  ]
    .filter((w): w is string => typeof w === 'string' && !!w)
    .map(fold),
);

/**
 * The plan of an import of `table` (its first row are the column names) into a base of `fields`. `titleName` —
 * the name of the title field; `link` — the link to the row a relation names by its title, or `null`.
 */
export function csvPlan(
  table: readonly (readonly string[])[],
  fields: readonly ImportField[],
  titleName: string,
  link: ImportLink,
  language?: string,
  requireExistingOptions = false,
): CsvPlan {
  const plan: CsvPlan = {
    rows: [],
    newFields: [],
    newOptions: new Map(),
    skipped: 0,
    skippedDateRanges: 0,
    ignored: [],
  };
  const [header = [], ...records] = table;
  const names = header.map((h) => h.trim());
  let titleAt = names.findIndex((n) => fold(n) === fold(titleName));
  if (titleAt < 0) titleAt = 0;
  const byName = new Map(fields.map((f) => [fold(f.name), f]));
  const taken = new Set<string>();
  const columns: (ImportField | null)[] = names.map((n, i) => {
    if (i === titleAt || !n) return null;
    //                                                                                                                 
    if (taken.has(fold(n))) {
      plan.ignored.push(n);
      return null;
    }
    taken.add(fold(n));
    const f = byName.get(fold(n));
    if (f && (f.computed || TYPES_LEFT_OUT.includes(f.type))) {
      plan.ignored.push(n);
      return null;
    }
    if (f) return f;
    plan.newFields.push(n);
    const made: ImportField = { key: n, name: n, type: 'text' };
    byName.set(fold(n), made);
    return made;
  });
  const optionsOf = (f: ImportField): string[] => [
    ...(f.options ?? []).map((o) => o.name),
    ...(plan.newOptions.get(f.key) ?? []),
  ];
  const option = (f: ImportField, text: string, add: boolean): string | null => {
    const known = optionsOf(f).find((o) => fold(o) === fold(text));
    if (known) return known;
    if (!add && !requireExistingOptions) return null;
    plan.newOptions.set(f.key, [...(plan.newOptions.get(f.key) ?? []), text]);
    return text;
  };
  for (const record of records) {
    const values: Record<string, unknown> = {};
    columns.forEach((f, i) => {
      const text = (record[i] ?? '').trim();
      if (!f || !text) return;
      const value = cellValue(f, text, option, link, language, () => plan.skipped++);
      if (value === undefined) {
        plan.skipped++;
        if (f.type === 'date' && isDateRange(text)) plan.skippedDateRanges++;
      } else values[f.key] = value;
    });
    plan.rows.push({ title: (record[titleAt] ?? '').trim(), values });
  }
  return plan;
}

/** The value of one cell in its field; `undefined` — it does not fit. */
export function cellValue(
  f: ImportField,
  text: string,
  option: (f: ImportField, text: string, add: boolean) => string | null,
  link: ImportLink,
  language?: string,
  /** A part of a list cell that was left out while the rest went in (a row a relation does not find). */
  missed: () => void = () => {},
): unknown {
  const parts = () =>
    text
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  switch (f.type) {
    case 'number': {
      const n = readNumber(text, f.format, language);
      return typeof n === 'number' ? n : undefined;
    }
    case 'checkbox':
      return isYes(text) ? true : NO.has(fold(text)) ? false : undefined;
    case 'select':
      return option(f, text, true) ?? undefined;
    case 'status':
      return option(f, text, false) ?? undefined;
    case 'multi':
    case 'tags': {
      // A part with no option and none to add (a name not among the vault's people) is left out and counted.
      const found = parts().map((p) => (f.type === 'tags' ? p.replace(/^#/, '') : option(f, p, true)));
      const list = found.filter((v): v is string => v !== null);
      if (!list.length) return undefined;
      for (let i = list.length; i < found.length; i++) missed();
      return list;
    }
    case 'priority':
      return parsePriority(text) ?? undefined;
    case 'date':
      return dateOf(text) ?? undefined;
    // «Created», «Last edited» (G22): set by the module only — no text becomes one.
    case 'created':
    case 'edited':
      return undefined;
    case 'relation': {
      // A comma can be part of a single row's title. Never guess a partial match or pick one of several namesakes.
      if (f.limit === 'one') return link(f.key, text, true) ?? undefined;
      const found = parts().map((p) => link(f.key, p, true));
      const links = found.filter((l): l is string => l !== null);
      if (!links.length) return undefined;
      for (let i = links.length; i < found.length; i++) missed();
      return links;
    }
    default:
      return text;
  }
}

// English month names are common in exports regardless of the display language.
const englishMonths = new Map<string, number>();
for (const width of ['short', 'long'] as const) {
  const formatter = new Intl.DateTimeFormat('en-US', { month: width, timeZone: 'UTC' });
  for (let month = 1; month <= 12; month++)
    englishMonths.set(fold(formatter.format(Date.UTC(2000, month - 1, 1))), month);
}

/**
 * A date as a base stores it (`2026-10-27`, `2026-10-27T14:05`) from what a table holds: ISO with `-` or `/`, or
 * day.month.year as Russian Excel writes it, with an optional time. ISO seconds, fractions and zone are validated;
 * an explicit offset identifies an instant, stored at local civil minute precision like a date edited in the UI.
 */
export function dateOf(text: string): string | null {
  const iso = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[T ](.+))?$/.exec(text);
  const dmy = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?:,?[ \t]+(.+))?$/.exec(text);
  if (!iso && !dmy) {
    const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    if (slash) {
      const a = +slash[1]!,
        b = +slash[2]!;
      if (a !== b && a <= 12 && b <= 12) return null;
      return dateOf(`${slash[3]}-${Math.min(a, b)}-${Math.max(a, b)}`);
    }
    const dayFirst = /^(\d{1,2}) ([a-z]+) (\d{4})$/i.exec(text);
    const monthFirst = /^([a-z]+) (\d{1,2}),? (\d{4})$/i.exec(text);
    const match = dayFirst ?? monthFirst;
    if (!match) return null;
    const month = englishMonths.get(fold(match[dayFirst ? 2 : 1]!));
    return month ? dateOf(`${match[3]}-${month}-${match[dayFirst ? 1 : 2]}`) : null;
  }
  const [y, m, d, time] = iso
    ? [iso[1], iso[3], iso[4], iso[5]]
    : [dmy![3]!.padStart(4, '20'), dmy![2], dmy![1], dmy![4]];
  if (!y || !m || !d) return null;
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  const date = new Date(0);
  // Unlike Date.UTC, setUTCFullYear treats 00–99 as the given years.
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    return null;
  const pad = (n: string | number) => String(n).padStart(2, '0');
  const ymd = `${y}-${pad(month)}-${pad(day)}`;
  if (time === undefined) return ymd;
  const clock = iso
    ? /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):?(\d{2}))?$/.exec(time)
    : /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!clock) return null;
  const [, h, min, second = '0', zoneHour = '0', zoneMinute = '0'] = clock;
  if (!h || !min || +h > 23 || +min > 59 || +second > 59 || +zoneHour > 23 || +zoneMinute > 59) return null;
  const local = `${ymd}T${pad(h)}:${min}`;
  const zone = iso && /(?:Z|[+-]\d{2}:?\d{2})$/.exec(time);
  return zone ? writeDate(readDate(local + zone[0])!) : local;
}

function isDateRange(text: string): boolean {
  const [start, end, extra] = text.split(DATE_RANGE_SEPARATOR, 3);
  return !!start && !!end && extra === undefined && dateOf(start) !== null && dateOf(end) !== null;
}
