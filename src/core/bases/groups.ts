//                                                                                                                
//                                                                                                              
//                                                                                                         
//                                                                                                                 
//                                                                                                                
//                                                                                                    
//                                                   
import { t } from '../i18n/dict/bases.ts';
import type { FieldSchema, FieldType, SelectOption } from './fields.ts';
import { parseLink } from './links.ts';
import { byGroup, groupOf, parsePriority, PRIORITIES, STATUS_GROUPS, statusOption } from './status.ts';
import { weekFirstDay } from './calendar.ts';
import { asList, textValues } from './values.ts';
import { dayNumber, parseCivil, type CivilDate } from './dates.ts';
import { addDays, civilText, fromDayNumber } from './days.ts';
import { tagList } from './tags.ts';

/** Group key of rows without a value. */
export const NO_VALUE = '';

/** One group key of a stored value and the stored item it came from (written back when a card moves there). */
export interface KeyedValue {
  key: string;
  value: unknown;
}

/** Date part `YYYY-MM-DD` of a stored date or date-time. */
function dayOf(value: unknown): string {
  const text =
    typeof value === 'string' ? value : value instanceof Date ? value.toISOString() : String(value);
  return /^\d{4}-\d{2}-\d{2}/.exec(text)?.[0] ?? text;
}

/**
 * The note a link path leads to, as one key for every way of writing the link (`[[id|Title]]`, a full path,
 * `[[id]]`); `null` when it leads nowhere. Given by the view (the metadata cache); without it, the path itself.
 */
export type LinkKey = (path: string) => string | null;

/**
 * Group keys of a stored value: one for a single value, one per item for multi-select and relations, `NO_VALUE`
 * for nothing. A checkbox is always checked (`true`) or not (`false`). A relation is grouped by the note its link
 * leads to, not by how the link is written (review 2A, N10).
 */
export function valueKeys(raw: unknown, type: FieldType, linkKey?: LinkKey): KeyedValue[] {
  if (type === 'checkbox') return [{ key: raw === true ? 'true' : 'false', value: raw === true }];
  if (type === 'relation') {
    const out: KeyedValue[] = [];
    for (const v of asList(raw)) {
      const path = parseLink(v)?.path ?? (typeof v === 'string' ? v : '');
      const key = path ? (linkKey?.(path) ?? path) : '';
      if (key && !out.some((o) => o.key === key)) out.push({ key, value: v });
    }
    return out.length ? out : [{ key: NO_VALUE, value: null }];
  }
  if (type === 'multi' || type === 'tags') {
    const out: KeyedValue[] = [];
    for (const v of type === 'tags' ? tagList(raw) : textValues(raw))
      if (v && !out.some((o) => o.key === v)) out.push({ key: v, value: v });
    return out.length ? out : [{ key: NO_VALUE, value: null }];
  }
  const list = asList(raw);
  if (!list.length) return [{ key: NO_VALUE, value: null }];
  // Priorities from elsewhere ("P2", "High") in the group of their level.
  if (type === 'priority') {
    const p = parsePriority(raw);
    return p ? [{ key: p, value: p }] : [{ key: NO_VALUE, value: null }];
  }
  if (type === 'date' || type === 'created' || type === 'edited')
    return [{ key: dayOf(list[0]), value: list[0] }];
  if (type === 'number' && typeof list[0] === 'number') return [{ key: String(list[0]), value: list[0] }];
  const text = textValues(raw).join(', ');
  return text ? [{ key: text, value: list.length > 1 ? text : list[0] }] : [{ key: NO_VALUE, value: null }];
}

export interface RowGroup<T> {
  key: string;
  items: T[];
  /** A stored item of this group's value: what a row moved into the group gets. */
  sample: unknown;
}

/** Rows grouped by keys, in the order the keys were first met; a row with several keys is in each group. */
export function groupRows<T>(rows: readonly T[], keysOf: (row: T) => KeyedValue[]): Map<string, RowGroup<T>> {
  const out = new Map<string, RowGroup<T>>();
  for (const row of rows) {
    for (const { key, value } of keysOf(row)) {
      let g = out.get(key);
      if (!g) out.set(key, (g = { key, items: [], sample: value }));
      g.items.push(row);
    }
  }
  return out;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Default order of the groups of a property: the options in their order for select fields, unchecked then
 * checked for a checkbox, else the keys sorted as text (numbers by value, dates by day); no value last, as Linear
 * and Notion's lists put «No value» (review 6, T7). `descending` reverses all but the no-value group.
 */
export function defaultGroupOrder(
  type: FieldType,
  options: readonly SelectOption[] | undefined,
  seen: Iterable<string>,
  descending = false,
): string[] {
  const keys = new Set(seen);
  let rest: string[];
  if (type === 'checkbox') rest = ['false', 'true'];
  else if (type === 'select' || type === 'multi' || type === 'status') {
    // A status in the order of its groups: not started, in progress, done (as Linear's board).
    const names = (type === 'status' ? byGroup(options) : (options ?? [])).map((o) => o.name);
    rest = [...names, ...[...keys].filter((k) => k !== NO_VALUE && !names.includes(k))];
  } else if (type === 'priority') rest = [...PRIORITIES];
  else if (type === 'number')
    rest = [...keys].filter((k) => k !== NO_VALUE).sort((a, b) => Number(a) - Number(b));
  else rest = [...keys].filter((k) => k !== NO_VALUE).sort(collator.compare);
  if (descending) rest.reverse();
  return keys.has(NO_VALUE) ? [...rest, NO_VALUE] : rest;
}

/** How a date groups, as Notion's «Date by»: one group per day (the default), week, month, year, or by when. */
export const DATE_GROUPINGS = ['day', 'week', 'month', 'year', 'relative'] as const;
export type DateGrouping = (typeof DATE_GROUPINGS)[number];

export interface GroupPrefs {
  /**
   * A date property by week, month or year, or by when, as TickTick and Notion's "Relative" (stage 6): Overdue,
   * Today, Tomorrow, Next 7 days, Later, No date. None — one group per day.
   */
  dates?: Exclude<DateGrouping, 'day'>;
  /** A status by its group (Not started, In progress, Done), a text by its first letter; none — by the value. */
  by?: 'group' | 'letter';
  /** Groups by the value backwards (a sub-group; the view's own group keeps its direction in Bases' `groupBy`). */
  desc?: boolean;
  /** Own order of groups (dragged by hand); empty — by the value. Keys not in it follow in the default order. */
  order: string[];
  hidden: string[];
  /** Read from views written before B6 only: folded into the head of `order`, never written again. */
  pinned: string[];
  collapsed: string[];
  hideEmpty: boolean;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

export function parseGroupPrefs(raw: unknown): GroupPrefs {
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const pinned = strings(data.pinned);
  const order = strings(data.order);
  const dates = data.dates;
  return {
    // A pinned group (before B6) stays where it stood: first, in the own order.
    order: pinned.length ? [...pinned, ...order.filter((k) => !pinned.includes(k))] : order,
    hidden: strings(data.hidden),
    pinned: [],
    collapsed: strings(data.collapsed),
    hideEmpty: data.hideEmpty === true,
    ...(dates === 'relative' || dates === 'week' || dates === 'month' || dates === 'year' ? { dates } : {}),
    ...(data.by === 'group' || data.by === 'letter' ? { by: data.by } : {}),
    ...(data.desc === true ? { desc: true } : {}),
  };
}

/** Prefs as written to the view: empty lists and defaults left out; `null` when everything is default. */
export function groupPrefsData(prefs: GroupPrefs): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const key of ['order', 'hidden', 'collapsed'] as const)
    if (prefs[key].length) out[key] = [...prefs[key]];
  if (prefs.hideEmpty) out.hideEmpty = true;
  if (prefs.dates) out.dates = prefs.dates;
  if (prefs.by) out.by = prefs.by;
  if (prefs.desc) out.desc = true;
  return Object.keys(out).length ? out : null;
}

/** Prefs with `key` added to or removed from one of the lists. */
export function toggleGroup(prefs: GroupPrefs, list: 'hidden' | 'collapsed', key: string): GroupPrefs {
  const has = prefs[list].includes(key);
  return { ...prefs, [list]: has ? prefs[list].filter((k) => k !== key) : [...prefs[list], key] };
}

/**
 * Most groups a board draws as columns (and as swimlanes), as Notion caps them: a property with thousands of
 * values (a price, a date) would otherwise build thousands of columns. The rest are gathered into one group.
 */
export const BOARD_GROUPS_MAX = 100;

/** Key of the group that gathers the groups past the cap ("Others (N)"); never a stored value. */
export const OTHER_GROUP = '\u0002other';

/** The first `max` groups as they are, and the rest to be gathered into one. */
export function capGroups<T>(groups: readonly T[], max = BOARD_GROUPS_MAX): { shown: T[]; rest: T[] } {
  return groups.length > max
    ? { shown: groups.slice(0, max), rest: groups.slice(max) }
    : { shown: [...groups], rest: [] };
}

export interface ArrangedGroups {
  /** Every key in its final order: for the groups menu. */
  ordered: string[];
  /** Keys drawn in the view. */
  shown: string[];
}

/**
 * Final order and visibility of groups: the own order, then the default; hidden groups and, with "hide empty
 * groups", groups without rows are not drawn — the order stays as it was (B6).
 */
export function arrangeGroups(
  defaults: readonly string[],
  count: (key: string) => number,
  prefs: GroupPrefs,
): ArrangedGroups {
  const all = [...new Set(defaults)];
  // Positions by maps: a property with thousands of values (a price) is arranged in linear time.
  const order = new Map(prefs.order.map((k, i) => [k, i]));
  const hidden = new Set(prefs.hidden);
  const rank = (k: string, i: number): number => order.get(k) ?? prefs.order.length + i;
  const ordered = all
    .map((k, i) => ({ k, i, r: rank(k, i) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.k);
  const shown = ordered.filter((k) => !hidden.has(k) && !(prefs.hideEmpty && count(k) === 0));
  return { ordered, shown };
}

/**
 * The prefs a view draws its groups by while the toolbar's search narrows its rows: the groups the search left
 * empty are not drawn, as in Notion — a search that found nothing showed every group with «Sum 0» (G02 review UI9).
 */
export function prefsWhileSearching(prefs: GroupPrefs, searching: boolean): GroupPrefs {
  return searching && !prefs.hideEmpty ? { ...prefs, hideEmpty: true } : prefs;
}

/** Prefs with every group of `keys` hidden («Hide all»), or none («Show all»). */
export function hideAllGroups(prefs: GroupPrefs, keys: readonly string[], hide: boolean): GroupPrefs {
  return { ...prefs, hidden: hide ? [...new Set([...prefs.hidden, ...keys])] : [] };
}

// ---------- per-type grouping (B6) ----------

/**
 * Group key of a date by week, month or year: the first day of its week (`2026-10-26`, the week starting on the
 * language's first weekday), the month `2026-10`, the year `2026`; `NO_VALUE` for no date.
 */
export function datePeriodKey(raw: unknown, unit: 'week' | 'month' | 'year', start: 0 | 1): string {
  const d = parseCivil(asList(raw)[0]);
  if (!d) return NO_VALUE;
  if (unit === 'week') return civilText(fromDayNumber(weekFirstDay(d, start)));
  const month = `${d.year}-${String(d.month).padStart(2, '0')}`;
  return unit === 'month' ? month : String(d.year);
}

/** The first day of a week, month or year group: what a row made or moved there gets. */
export function datePeriodStart(key: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  if (/^\d{4}-\d{2}$/.test(key)) return `${key}-01`;
  if (/^\d{4}$/.test(key)) return `${key}-01-01`;
  return null;
}

export function datePeriodLabel(key: string, unit: string | undefined, year: number, lang: string): string {
  const start = datePeriodStart(key);
  const d = start ? parseCivil(start) : null;
  if (!d || !unit) return key;
  const at = new Date(Date.UTC(d.year, d.month - 1, d.day));
  if (unit === 'year') return String(d.year);
  if (unit === 'month') {
    const month = new Intl.DateTimeFormat(lang, { month: 'long', timeZone: 'UTC' }).format(at);
    return t('monthTitle', {
      month: month.charAt(0).toLocaleUpperCase(lang) + month.slice(1),
      year: String(d.year),
    });
  }
  const sameYear = d.year === year;
  const day = new Intl.DateTimeFormat(lang, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(at);
  return t('groupWeekOf', { date: day });
}

/** Label of a group of dates by when (stage 6). */
export function dateBucketLabel(key: string): string {
  switch (key) {
    case 'overdue':
      return t('dateOverdue');
    case 'today':
      return t('dateToday');
    case 'tomorrow':
      return t('dateTomorrow');
    case 'week':
      return t('dateNext7');
    case 'later':
      return t('dateLater');
    default:
      return t('dateNone');
  }
}

/** Group key of a text by its first letter, as Notion: upper case; a text starting with no letter or digit — `#`. */
export function letterKey(raw: unknown): string {
  const text = textValues(raw).join(', ').trim();
  if (!text) return NO_VALUE;
  const first = [...text][0]!;
  return /[\p{L}\p{N}]/u.test(first) ? first.toLocaleUpperCase() : '#';
}

/** Group key of a status by its group: `todo`, `progress`, `done`; no status — `NO_VALUE`. */
export function statusGroupKey(raw: unknown, options: readonly SelectOption[] | undefined): string {
  if (!asList(raw).length) return NO_VALUE;
  const o = statusOption(options, raw);
  return o ? groupOf(o) : NO_VALUE;
}

/** The status a row moved into a status group gets: the group's first option (as Notion). */
export function statusGroupSample(
  group: string,
  options: readonly SelectOption[] | undefined,
): string | null {
  return byGroup(options).find((o) => groupOf(o) === group)?.name ?? null;
}

/** Default order of status groups: not started, in progress, done (each, even empty, as options are); no status last. */
export function statusGroupOrder(seen: Iterable<string>, descending = false): string[] {
  const keys = new Set(seen);
  const rest: string[] = [...STATUS_GROUPS];
  if (descending) rest.reverse();
  return keys.has(NO_VALUE) ? [...rest, NO_VALUE] : rest;
}

/**
 * The stored value after a row moves from group `from` to group `to` of a property: a single value becomes the
 * target's (`sample` — the stored item of that group), a list loses the source item and gains the target's.
 * `null` removes the value.
 */
export function movedValue(
  raw: unknown,
  type: FieldType,
  from: string,
  to: string,
  sample: unknown,
  linkKey?: LinkKey,
): unknown {
  if (type === 'checkbox') return to === 'true';
  if (type === 'multi' || type === 'tags' || type === 'relation') {
    const kept = asList(raw).filter((v) => {
      const keys = valueKeys(v, type, linkKey);
      return !(from !== NO_VALUE && keys.some((k) => k.key === from));
    });
    if (to !== NO_VALUE && !kept.some((v) => valueKeys(v, type, linkKey).some((k) => k.key === to)))
      kept.push(sample ?? to);
    if (type === 'relation') return kept.length > 1 ? kept : (kept[0] ?? null);
    return kept.length ? kept : null;
  }
  if (to === NO_VALUE) return null;
  if (sample !== undefined && sample !== null) return sample;
  if (type === 'number') return Number(to);
  return to;
}

// ---------- dates by when (stage 6) ----------

/** Groups of a date grouped by when, in their order; rows without a date come last. */
export const DATE_BUCKETS = ['overdue', 'today', 'tomorrow', 'week', 'later', NO_VALUE] as const;
export type DateBucket = (typeof DATE_BUCKETS)[number];

/** When a stored date is, from `today`: before it, today, tomorrow, within 7 days, later; no date — `NO_VALUE`. */
export function dateBucket(raw: unknown, today: CivilDate): DateBucket {
  const d = parseCivil(asList(raw)[0]);
  if (!d) return NO_VALUE;
  const diff = dayNumber(d) - dayNumber(today);
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff <= 7) return 'week';
  return 'later';
}

/** A range follows its start, like grouping. Read status only when a day could be highlighted. */
export function dateHighlight(
  field: Pick<FieldSchema, 'type' | 'highlightNearDates'>,
  raw: unknown,
  today: CivilDate,
  isDone: () => boolean | null,
): 'overdue' | 'today' | 'tomorrow' | null {
  if (field.type !== 'date') return null;
  const bucket = dateBucket(raw, today);
  if (
    bucket !== 'overdue' &&
    (field.highlightNearDates === false || (bucket !== 'today' && bucket !== 'tomorrow'))
  )
    return null;
  return isDone() ? null : bucket;
}

/* 
                                                                                                                
                                                                    
 */
export function bucketDate(bucket: string, today: CivilDate): string | null {
  const shift: Record<string, number> = { overdue: -1, today: 0, tomorrow: 1, week: 2, later: 8 };
  return bucket in shift ? civilText(addDays(today, shift[bucket]!)) : null;
}

// ---------- the board's columns are the view's grouping (B8) ----------

/**
 * A board view written before B8 kept its columns in `boardBy` and its swimlanes in `groupBy`. Now the columns are
 * the view's grouping and the swimlanes its sub-grouping, as in Notion: `groupBy` takes the columns' property and
 * `subGroupBy` the old lanes' one (a sub-grouping already set stays when there were no lanes). `null` — nothing to
 * move. Nothing is lost: every property named before is named after.
 */
export function boardFromBoardBy(view: {
  boardBy?: unknown;
  groupBy?: unknown;
  subGroupBy?: unknown;
}): { groupBy: string; subGroupBy: string | null } | null {
  const columns = typeof view.boardBy === 'string' && view.boardBy ? view.boardBy : null;
  if (!columns) return null;
  const g =
    view.groupBy && typeof view.groupBy === 'object'
      ? (view.groupBy as { property?: unknown }).property
      : null;
  const lanes = typeof g === 'string' && g ? g : null;
  const sub = typeof view.subGroupBy === 'string' && view.subGroupBy ? view.subGroupBy : null;
  const bare = (p: string) => p.replace(/^note\./, '');
  return {
    groupBy: columns,
    subGroupBy:
      lanes && bare(lanes) !== bare(columns) ? lanes : sub && bare(sub) !== bare(columns) ? sub : null,
  };
}
