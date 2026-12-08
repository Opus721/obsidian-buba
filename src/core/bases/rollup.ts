//                                                                                                         
// progress of a project from its tasks, the total of a contractor's orders. The related rows come from the
// relation index (relations.ts), their values from their notes; nothing is written. As in Notion: show the
// values as they are, count rows, values, unique values; sum, average, min, max of numbers; percent checked;
// percent of rows in a status group; the earliest and the latest date. No `obsidian` import.
import { dayNumber, parseCivil } from './dates.ts';
import { noteKey, type FieldSchema, type RollupFn, type SelectOption } from './fields.ts';
import type { StatusGroup } from './status-group.ts';
import { statusOption, valueGroup } from './status.ts';
import { asList, isEmpty } from './values.ts';

export type RollupValue =
  | { kind: 'none' }
  | { kind: 'number'; value: number; percent?: boolean }
  | { kind: 'date'; value: string }
  | { kind: 'list'; values: unknown[] };

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** A comparable key of a rollup value: numbers and dates as numbers, anything else as text; `null` — empty. */
export function rollupSortKey(r: RollupValue): number | string | null {
  if (r.kind === 'number') return r.value;
  if (r.kind === 'date') {
    const d = parseCivil(r.value);
    return d ? dayNumber(d) * 1440 + (d.hour ?? 0) * 60 + (d.minute ?? 0) : null;
  }
  if (r.kind === 'list') return r.values.length ? r.values.map(String).join(', ') : null;
  return null;
}

/** The raw value a rollup gives to conditions (conditional color, our sort): a number, a date, a list. */
export function rollupRaw(r: RollupValue): unknown {
  return r.kind === 'none' ? undefined : r.kind === 'list' ? r.values : r.value;
}

const fold = (v: unknown): string =>
  typeof v === 'string' ? v.trim().toLocaleLowerCase() : JSON.stringify(v);

/**
 * Sums up `values` — the property's value in each related row, one entry per row (`undefined` when a row has
 * none). `options` are the property's options (status groups for `percentGroup`); `only` — the values taken, the
 * rest count as none (RI-10).
 */
export function computeRollup(
  fn: RollupFn,
  values: readonly unknown[],
  opts: { group?: StatusGroup; options?: readonly SelectOption[]; only?: readonly string[] } = {},
): RollupValue {
  const rows = values.length;
  const taken = opts.only?.length ? new Set(opts.only.map(fold)) : null;
  const flat = values.flatMap((v) => asList(v)).filter((v) => !isEmpty(v) && (!taken || taken.has(fold(v))));
  switch (fn) {
    case 'original':
      return flat.length ? { kind: 'list', values: flat } : { kind: 'none' };
    case 'unique': {
      //                                                                                   
      const seen = new Set<string>();
      const once = flat.filter((v) => {
        const key = fold(v);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return once.length ? { kind: 'list', values: once } : { kind: 'none' };
    }
    case 'count':
      return { kind: 'number', value: rows };
    case 'countValues':
      return { kind: 'number', value: flat.length };
    case 'countUnique':
      return {
        kind: 'number',
        value: new Set(
          flat.map((v) => (typeof v === 'string' ? v.trim().toLocaleLowerCase() : JSON.stringify(v))),
        ).size,
      };
    case 'percentChecked':
      return rows
        ? { kind: 'number', value: values.filter((v) => v === true).length / rows, percent: true }
        : { kind: 'none' };
    case 'percentGroup': {
      //                                                                                                          
      // as Notion's progress counted Done alone and Linear's leaves cancelled issues out — a project whose tasks are
      // done or cancelled is at 100 %, one whose every task is cancelled has no progress at all (G23).
      const counted = values.filter((v) => statusOption(opts.options, v)?.kind !== 'cancelled');
      if (!counted.length) return { kind: 'none' };
      const group = opts.group ?? 'done';
      const hit = counted.filter((v) => valueGroup(opts.options, v) === group).length;
      return { kind: 'number', value: hit / counted.length, percent: true };
    }
    case 'earliest':
    case 'latest': {
      let best: { key: number; raw: string } | null = null;
      for (const v of flat) {
        const d = parseCivil(v);
        if (!d) continue;
        const key = dayNumber(d) * 1440 + (d.hour ?? 0) * 60 + (d.minute ?? 0);
        if (!best || (fn === 'earliest' ? key < best.key : key > best.key)) best = { key, raw: String(v) };
      }
      return best ? { kind: 'date', value: best.raw } : { kind: 'none' };
    }
    default: {
      const nums = flat.map(num).filter((n): n is number => n !== null);
      if (!nums.length) return fn === 'sum' ? { kind: 'number', value: 0 } : { kind: 'none' };
      if (fn === 'sum')
        return { kind: 'number', value: Number(nums.reduce((a, b) => a + b, 0).toPrecision(15)) };
      if (fn === 'average')
        return {
          kind: 'number',
          value: Number((nums.reduce((a, b) => a + b, 0) / nums.length).toPrecision(15)),
        };
      return { kind: 'number', value: fn === 'min' ? Math.min(...nums) : Math.max(...nums) };
    }
  }
}

/** Whether a rollup can read a property of a related row: a note property (the title among them). */
export const readableProp = (prop: string): boolean => prop.startsWith('note.');

/** Functions that make sense for a property type, in menu order. */
export function rollupFnsFor(type: string, prop = 'note.'): RollupFn[] {
  // A computed property of another base (a Bases formula, a file property) has no value outside a view of
  //                                                              
  if (!readableProp(prop)) return ['count'];
  const counts: RollupFn[] = ['original', 'unique', 'count', 'countValues', 'countUnique'];
  switch (type) {
    case 'number':
    case 'formula':
      return [...counts, 'sum', 'average', 'min', 'max'];
    case 'checkbox':
      return [...counts, 'percentChecked'];
    case 'status':
      return [...counts, 'percentGroup'];
    case 'date':
      return [...counts, 'earliest', 'latest'];
    default:
      return counts;
  }
}

/**
 * The status field that says whether a row of a base is done: its first status field by id, as "overdue" reads it
 * (`Db.rowDone`); none — the base's rows are never done.
 */
export function doneField(fields: readonly FieldSchema[]): FieldSchema | null {
  let best: FieldSchema | null = null;
  for (const f of fields) if (f.type === 'status' && (!best || f.id < best.id)) best = f;
  return best;
}

/** Whether a row whose frontmatter is `fm` is done by `status` (a cancelled option is in «Done» too). */
export function rowIsDone(status: FieldSchema | null, fm: Readonly<Record<string, unknown>>): boolean {
  const key = status ? noteKey(status.prop) : null;
  return !!key && valueGroup(status!.options, fm[key]) === 'done';
}

/* 
                                                                                                             
                                                                                                                 
                                                 
 */
export function rollupRows<T>(
  rows: readonly T[],
  openOnly: boolean | undefined,
  done: (row: T) => boolean,
): T[] {
  return openOnly ? rows.filter((r) => !done(r)) : [...rows];
}
