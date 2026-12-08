//                                                                                                            
// groups — "Not started", "In progress", "Done" — so "not done" is a filter by group, not by every option; each
// option is drawn as a Linear circle: dotted (backlog), empty (to do), half full (in progress), full with a
// check (done), a cross (cancelled). The stored value is the option name, as a select stores it. Priority has
// five fixed values stored as `urgent`, `high`, `medium`, `low` (none — no value), drawn as Linear's bars.
// No `obsidian` import.
import { strings, t } from '../i18n/dict/bases.ts';
import { optionColorCss } from './colors.ts';
import type { FieldSchema, SelectOption } from './fields.ts';
import { STATUS_GROUPS, type StatusGroup, type StatusKind } from './status-group.ts';
import { asList } from './values.ts';

export { STATUS_GROUPS, isStatusGroup, type StatusGroup, type StatusKind } from './status-group.ts';

/** How a status option is drawn. */
export type StatusLook = 'inbox' | 'backlog' | 'todo' | 'progress' | 'done' | 'cancelled';

/** A row of a status field's settings: a group's head or an option, in the order shown. */
export type StatusItem = { head: StatusGroup } | { name: string };

/* 
                                                                                                                  
                                                                                                                   
                                                                                                             
 */
export function regroupStatus(
  options: readonly SelectOption[],
  items: readonly StatusItem[],
): SelectOption[] {
  const out: SelectOption[] = [];
  let group: StatusGroup = STATUS_GROUPS[0];
  for (const item of items) {
    if ('head' in item) {
      group = item.head;
      continue;
    }
    const o = options.find((x) => x.name === item.name);
    if (!o || out.includes(o)) continue;
    if (groupOf(o) === group) {
      out.push(o);
      continue;
    }
    const next: SelectOption = { ...o, group };
    const keeps =
      ((next.kind === 'backlog' || next.kind === 'inbox') && group === 'todo') ||
      (next.kind === 'cancelled' && group === 'done');
    if (!keeps) delete next.kind;
    out.push(next);
  }
  for (const o of options) if (!out.some((x) => x.name === o.name)) out.push(o);
  return out;
}

export function groupOf(option: SelectOption | undefined): StatusGroup {
  return option?.group ?? 'todo';
}

export function statusLook(option: SelectOption | undefined): StatusLook {
  const group = groupOf(option);
  if (group === 'progress') return 'progress';
  if (group === 'done') return option?.kind === 'cancelled' ? 'cancelled' : 'done';
  //                                                                                          
  if (option?.kind === 'inbox') return 'inbox';
  return option?.kind === 'backlog' ? 'backlog' : 'todo';
}

/** Label of a status group in the current language. */
export function groupLabel(group: StatusGroup): string {
  return group === 'done'
    ? t('statusGroupDone')
    : group === 'progress'
      ? t('statusGroupProgress')
      : t('statusGroupTodo');
}

const fold = (s: string) => s.trim().toLocaleLowerCase();

/** The option a stored value names (a one-item list too), matched without regard to case. */
export function statusOption(
  options: readonly SelectOption[] | undefined,
  raw: unknown,
): SelectOption | undefined {
  const v = asList(raw)[0];
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const want = fold(v);
  return options?.find((o) => fold(o.name) === want);
}

/** The group of a stored value; `null` for no value or a value that is not an option. */
export function valueGroup(options: readonly SelectOption[] | undefined, raw: unknown): StatusGroup | null {
  const o = statusOption(options, raw);
  return o ? groupOf(o) : null;
}

/** Words of every dictionary language for a meaning key: data has no language. */
function meaning(
  key:
    | 'meaningDone'
    | 'meaningProgress'
    | 'meaningCancelled'
    | 'meaningWaiting'
    | 'meaningTodo'
    | 'meaningBacklog',
): RegExp | null {
  const words = Object.values(strings)
    .map((dict) => (dict as Partial<Record<string, unknown>>)[key])
    .filter((w): w is string => typeof w === 'string' && !!w);
  return words.length ? new RegExp(words.join('|'), 'i') : null;
}

/**
 * The group a status option belongs to by the meaning of its name, as Notion sorts imported statuses; `null`
 * when the name says nothing (then a person decides).
 */
export function guessGroup(name: string): { group: StatusGroup; kind?: StatusKind } | null {
  if (meaning('meaningCancelled')?.test(name)) return { group: 'done', kind: 'cancelled' };
  if (meaning('meaningDone')?.test(name)) return { group: 'done' };
  if (meaning('meaningBacklog')?.test(name)) return { group: 'todo', kind: 'backlog' };
  if (meaning('meaningTodo')?.test(name)) return { group: 'todo' };
  if (meaning('meaningProgress')?.test(name) || meaning('meaningWaiting')?.test(name))
    return { group: 'progress' };
  return null;
}

/**
 * Status options from a select's options, only when every option clearly belongs to a group and there is
 * something done and something not done; `null` otherwise — then the field stays a select (stage 4: migrate
 * status-like selects only when the data clearly matches).
 */
export function statusFromSelect(options: readonly SelectOption[] | undefined): SelectOption[] | null {
  if (!options?.length || options.length < 2) return null;
  const out: SelectOption[] = [];
  for (const o of options) {
    const g = guessGroup(o.name);
    if (!g) return null;
    out.push({ name: o.name, color: o.color, group: g.group, ...(g.kind ? { kind: g.kind } : {}) });
  }
  if (!out.some((o) => o.group === 'done') || !out.some((o) => o.group !== 'done')) return null;
  return out;
}

/** Options of a new status field, in the current language: one per group, as Notion starts one. */
export function defaultStatusOptions(): SelectOption[] {
  return [
    { name: t('statusNotStarted'), color: 'gray', group: 'todo' },
    { name: t('statusInProgress'), color: 'blue', group: 'progress' },
    { name: t('statusDone'), color: 'green', group: 'done' },
  ];
}

/** Options of a field turned into a status: guessed groups where the name says, else "Not started". */
export function toStatusOptions(options: readonly SelectOption[] | undefined): SelectOption[] {
  if (!options?.length) return defaultStatusOptions();
  return options.map((o) => {
    if (o.group) return { ...o };
    const g = guessGroup(o.name);
    return { name: o.name, color: o.color, group: g?.group ?? 'todo', ...(g?.kind ? { kind: g.kind } : {}) };
  });
}

/** Options in group order (Not started, In progress, Done), each group keeping its own order. */
export function byGroup(options: readonly SelectOption[] | undefined): SelectOption[] {
  const list = options ?? [];
  return STATUS_GROUPS.flatMap((g) => list.filter((o) => groupOf(o) === g));
}

/** The default value of a status for a new row: the field's default, else the first "Not started" option. */
export function statusDefault(field: Pick<FieldSchema, 'options' | 'default'>): string | null {
  const opts = field.options ?? [];
  const def = field.default;
  if (typeof def === 'string' && opts.some((o) => o.name === def)) return def;
  return opts.find((o) => groupOf(o) === 'todo')?.name ?? null;
}

/**
 * The value a status shown as a checkbox gets on a click: checked — the first "Done" option that is not a
 * cancellation; unchecked — the default (when it is not done), else the first "Not started" option.
 */
export function toggledStatus(field: Pick<FieldSchema, 'options' | 'default'>, raw: unknown): string | null {
  const opts = field.options ?? [];
  if (valueGroup(opts, raw) === 'done') {
    const def = statusDefault(field);
    const back =
      def && valueGroup(opts, def) !== 'done' ? def : opts.find((o) => groupOf(o) !== 'done')?.name;
    return back ?? null;
  }
  return (
    (
      opts.find((o) => groupOf(o) === 'done' && o.kind !== 'cancelled') ??
      opts.find((o) => groupOf(o) === 'done')
    )?.name ?? null
  );
}

// ---------- priority ----------

export const PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

/**
 * A stored priority: our keys, and what came from elsewhere — Notion's p0–p5 (spec decision 6: p0 urgent,
 * p2 high, p3 medium, p5 low), U/H/M/L of the "Buba" base, the English and Russian labels. `null` — none.
 */
export function parsePriority(raw: unknown): Priority | null {
  const v = asList(raw)[0];
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = fold(String(v));
  if (!s) return null;
  if ((PRIORITIES as readonly string[]).includes(s)) return s as Priority;
  const p = /^p([0-5])$/.exec(s);
  if (p) return (['urgent', 'high', 'high', 'medium', 'low', 'low'] as const)[Number(p[1])]!;
  const letter: Record<string, Priority> = { u: 'urgent', h: 'high', m: 'medium', l: 'low' };
  if (letter[s]) return letter[s];
  for (const dict of Object.values(strings)) {
    const d = dict as Partial<Record<string, unknown>>;
    for (const key of PRIORITIES) {
      const label = d[`priority${key[0]!.toUpperCase()}${key.slice(1)}`];
      if (typeof label === 'string' && fold(label) === s) return key;
    }
  }
  return null;
}

export function priorityLabel(p: Priority | null): string {
  switch (p) {
    case 'urgent':
      return t('priorityUrgent');
    case 'high':
      return t('priorityHigh');
    case 'medium':
      return t('priorityMedium');
    case 'low':
      return t('priorityLow');
    default:
      return t('priorityNone');
  }
}

/** Sort rank of a priority: urgent first, none last. */
export function priorityRank(p: Priority | null): number {
  return p ? PRIORITIES.indexOf(p) : PRIORITIES.length;
}

/* 
                                                                                                                
                                                                              
 */
export const PRIORITY_COLORS: Readonly<Record<Priority, string>> = {
  urgent: 'orange',
  high: 'red',
  medium: 'yellow',
  low: 'gray',
};

/**
 * CSS color of a priority's mark (RI-6): urgent Buba's orange; high and medium the red and yellow of the color
 * window's theme row — Obsidian's `--color-red` and `--color-yellow`, a true red and yellow in either theme —
 * since the bright Buba row has no plain red or yellow (its "red" is a rose, its "yellow" a lime); low `null`,
 * the theme's grey.
 */
export function priorityColorCss(p: Priority): string | null {
  if (p === 'high' || p === 'medium') return `var(--color-${PRIORITY_COLORS[p]})`;
  return optionColorCss(PRIORITY_COLORS[p]);
}

/** Filled bars of Linear's priority icon (of three); urgent is its own "!" mark. */
export function priorityBars(p: Priority | null): number {
  return p === 'high' ? 3 : p === 'medium' ? 2 : p === 'low' ? 1 : 0;
}
