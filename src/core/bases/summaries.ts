// The calculations under a table's columns, as Notion's «Calculate» (audit 31.10): what a column offers depends on
// what it holds — every column counts its rows, its filled and empty values, its different values and their shares;
// numbers add sum, average, median, min, max and range; dates the earliest, the latest and the span between them;
// checkboxes the checked and unchecked rows and their shares. Buba works them out from the rows' own values, a
// rollup's too (Obsidian's summaries read only what the note holds, so a rollup's column always came out empty),
// and the result is shown as the column shows its values: rubles and percent as in the cells, a date in the
// field's own look. Keys are Obsidian Bases' summary names where it has one, so a `.base` file reads the same
// there. No `obsidian` import.
import { dayNumber, parseCivil } from './dates.ts';
import { asList, isEmpty } from './values.ts';

/** What a column holds, for its calculations. */
export type SummaryKind = 'number' | 'date' | 'checkbox' | 'other';

/** Keys every column has but a checkbox (whose «empty» is «unchecked»): Notion's counts and percents. */
const COUNTS = ['Count', 'Filled', 'Empty', 'Unique', 'PercentFilled', 'PercentEmpty'] as const;

/** The calculations a column offers, in the menu's order, in sections as Notion lists them. */
export const SUMMARY_SECTIONS: Record<SummaryKind, readonly (readonly string[])[]> = {
  number: [COUNTS, ['Sum', 'Average', 'Median', 'Min', 'Max', 'Range']],
  date: [COUNTS, ['Earliest', 'Latest', 'Range']],
  checkbox: [['Count'], ['Checked', 'Unchecked', 'PercentChecked', 'PercentUnchecked']],
  other: [COUNTS],
};

/** Whether `key` is a calculation of a column of `kind`. */
export function offers(kind: SummaryKind, key: string): boolean {
  return SUMMARY_SECTIONS[kind].some((section) => section.includes(key));
}

/**
 * A calculation's result: a number shown as the column's values (`field`), a count, or a share shown in percent;
 * a stored date shown as the field shows dates; the minutes between two dates.
 */
export type SummaryResult =
  | { kind: 'number'; value: number; as: 'field' | 'count' | 'percent' }
  | { kind: 'date'; value: string }
  | { kind: 'span'; minutes: number };

const fold = (v: unknown): string =>
  typeof v === 'string' ? v.trim().toLocaleLowerCase() : JSON.stringify(v);

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

const exact = (n: number): number => Number(n.toPrecision(15));

/** Minutes from the start of the era of a stored date: a date without a time is its midnight. */
function minutesOf(v: unknown): number | null {
  const d = parseCivil(v);
  return d ? dayNumber(d) * 1440 + (d.hour ?? 0) * 60 + (d.minute ?? 0) : null;
}

/**
 * The calculation `key` over `values` — each row's value of the column, one per row (`undefined` when a row has
 * none). `null` when it has nothing to show: no rows for a share, no numbers for an average, no dates.
 */
export function summarize(key: string, values: readonly unknown[], kind: SummaryKind): SummaryResult | null {
  if (!offers(kind, key)) return null;
  const rows = values.length;
  const count = (value: number): SummaryResult => ({ kind: 'number', value, as: 'count' });
  const share = (part: number): SummaryResult | null =>
    rows ? { kind: 'number', value: part / rows, as: 'percent' } : null;
  const filled = values.filter((v) => !isEmpty(v)).length;
  const checked = values.filter((v) => v === true || v === 'true').length;
  switch (key) {
    case 'Count':
      return count(rows);
    case 'Filled':
      return count(filled);
    case 'Empty':
      return count(rows - filled);
    case 'PercentFilled':
      return share(filled);
    case 'PercentEmpty':
      return share(rows - filled);
    case 'Unique': {
      // Values of a list each count (Notion's «Count unique values» of a multi-select counts its options).
      const flat = values.flatMap((v) => asList(v)).filter((v) => !isEmpty(v));
      return count(new Set(flat.map(fold)).size);
    }
    case 'Checked':
      return count(checked);
    case 'Unchecked':
      return count(rows - checked);
    case 'PercentChecked':
      return share(checked);
    case 'PercentUnchecked':
      return share(rows - checked);
  }
  if (kind === 'date') {
    let first: { at: number; raw: string } | null = null;
    let last: { at: number; raw: string } | null = null;
    for (const v of values.flatMap((x) => asList(x))) {
      const at = minutesOf(v);
      if (at === null) continue;
      if (!first || at < first.at) first = { at, raw: String(v) };
      if (!last || at > last.at) last = { at, raw: String(v) };
    }
    if (!first || !last) return null;
    if (key === 'Earliest') return { kind: 'date', value: first.raw };
    if (key === 'Latest') return { kind: 'date', value: last.raw };
    return { kind: 'span', minutes: last.at - first.at };
  }
  const nums = values.map(num).filter((n): n is number => n !== null);
  // A sum of nothing is 0, as in Notion; the rest of nothing is nothing.
  if (!nums.length) return key === 'Sum' ? { kind: 'number', value: 0, as: 'field' } : null;
  const field = (value: number): SummaryResult => ({ kind: 'number', value: exact(value), as: 'field' });
  const sorted = [...nums].sort((a, b) => a - b);
  const sum = nums.reduce((a, b) => a + b, 0);
  switch (key) {
    case 'Sum':
      return field(sum);
    case 'Average':
      return field(sum / nums.length);
    case 'Median': {
      const mid = Math.floor(sorted.length / 2);
      return field(sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2);
    }
    case 'Min':
      return field(sorted[0]!);
    case 'Max':
      return field(sorted[sorted.length - 1]!);
    case 'Range':
      return field(sorted[sorted.length - 1]! - sorted[0]!);
  }
  return null;
}
