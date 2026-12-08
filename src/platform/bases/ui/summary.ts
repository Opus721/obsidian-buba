// The calculation under a table's column (core/bases/summaries.ts): what a column offers, the name of each
// calculation and its result as the column shows its values — «324 554 ₽» under rubles, a date in the field's look.
import type { Menu, TFile } from 'obsidian';
import { noteKey, type FieldSchema, type NumberFormat } from '../../../core/bases/fields.ts';
import { summarize, SUMMARY_SECTIONS, type SummaryKind } from '../../../core/bases/summaries.ts';
import { formatNumber } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { showDate } from './cells.ts';
import type { Db } from './db.ts';

/**
 * What a column holds, for its calculations; `null` — not a note property (a formula, a file property), whose
 * calculations stay Obsidian's own.
 */
export function summaryKind(db: Db, prop: string): SummaryKind | null {
  if (noteKey(prop) === null) return null;
  const s = db.schema(prop);
  switch (s.type) {
    case 'number':
      return 'number';
    case 'date':
    case 'created':
    case 'edited':
      return 'date';
    case 'checkbox':
      return 'checkbox';
    case 'rollup': {
      const fn = s.rollup?.fn;
      if (fn === 'earliest' || fn === 'latest') return 'date';
      return !fn || fn === 'original' || fn === 'unique' ? 'other' : 'number';
    }
    default:
      return 'other';
  }
}

const LABELS: Record<string, () => string> = {
  Count: () => t('rollupCount'),
  Filled: () => t('summaryFilled'),
  Empty: () => t('summaryEmpty'),
  Unique: () => t('summaryUnique'),
  PercentFilled: () => t('summaryPercentFilled'),
  PercentEmpty: () => t('summaryPercentEmpty'),
  Sum: () => t('summarySum'),
  Average: () => t('summaryAverage'),
  Median: () => t('summaryMedian'),
  Min: () => t('summaryMin'),
  Max: () => t('summaryMax'),
  Range: () => t('summaryRange'),
  Earliest: () => t('rollupEarliest'),
  Latest: () => t('rollupLatest'),
  Checked: () => t('summaryChecked'),
  Unchecked: () => t('summaryUnchecked'),
  PercentChecked: () => t('rollupPercentChecked'),
  PercentUnchecked: () => t('summaryPercentUnchecked'),
};

/** The name of a calculation; the range of dates is «Date range». */
export function summaryLabel(kind: SummaryKind, key: string): string {
  if (kind === 'date' && key === 'Range') return t('summaryDateRange');
  return LABELS[key]?.() ?? key;
}

/** «None», then the column's calculations in Notion's sections; the current one checked. */
export function fillSummaryMenu(
  m: Menu,
  kind: SummaryKind,
  current: string | null,
  set: (key: string | null) => void,
): void {
  m.addItem((it) =>
    it
      .setTitle(t('summaryNone'))
      .setChecked(!current)
      .onClick(() => set(null)),
  );
  for (const section of SUMMARY_SECTIONS[kind]) {
    m.addSeparator();
    for (const key of section)
      m.addItem((it) =>
        it
          .setTitle(summaryLabel(kind, key))
          .setChecked(current === key)
          .onClick(() => set(key)),
      );
  }
}

/** How a column's numbers look: its format; a rollup's — its target's, percent for a share, plain for a count. */
function numberFormatOf(db: Db, s: FieldSchema): NumberFormat {
  if (s.type === 'number') return s.format ?? 'plain';
  if (s.type !== 'rollup') return 'plain';
  const fn = s.rollup?.fn;
  if (fn === 'percentChecked' || fn === 'percentGroup') return 'percent';
  const target = db.rollupTarget(s);
  return fn && !fn.startsWith('count') && target?.type === 'number' ? (target.format ?? 'plain') : 'plain';
}

/** Digits after the point a column's results show: its own, or those of the number field its rollup reads. */
function decimalsOf(db: Db, s: FieldSchema): number | undefined {
  if (s.type !== 'rollup') return s.decimals;
  const fn = s.rollup?.fn;
  const target = db.rollupTarget(s);
  return fn && !fn.startsWith('count') && target?.type === 'number' ? target.decimals : undefined;
}

/** The result of calculation `key` of column `prop` over `files`, as the column shows its values; `''` — none. */
export function summaryText(db: Db, prop: string, kind: SummaryKind, key: string, files: TFile[]): string {
  const r = summarize(key, db.rawOfRows(files, prop), kind);
  if (!r) return '';
  const s = db.schema(prop);
  if (r.kind === 'date') {
    const look = s.type === 'rollup' ? db.rollupTarget(s) : s;
    return showDate(look ?? { id: '', prop: '', type: 'date' }, r.value);
  }
  if (r.kind === 'span') {
    // Under a day — hours; else whole days, as a date column counts.
    return r.minutes < 1440 && r.minutes % 1440
      ? t('summaryHours', { count: Math.round(r.minutes / 60) })
      : t('summaryDays', { count: Math.round(r.minutes / 1440) });
  }
  if (r.as === 'count') return formatNumber(r.value);
  // A share, an average and a median to two decimals of what is shown: «66,67 %», «2,33». A percent is kept as a
  // share, so two decimals of the percent are four of the share.
  if (r.as === 'percent') return formatNumber(Math.round(r.value * 10_000) / 10_000, 'percent');
  const format = numberFormatOf(db, s);
  //                                                                                                       
  const decimals = decimalsOf(db, s);
  if (decimals !== undefined) return formatNumber(r.value, format, undefined, decimals);
  const scale = format === 'percent' ? 10_000 : 100;
  const value = key === 'Average' || key === 'Median' ? Math.round(r.value * scale) / scale : r.value;
  return formatNumber(value, format);
}
