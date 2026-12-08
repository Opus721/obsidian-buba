//                                                                                                        
// renamed, deleted or merged into another, a field's type changed, a property's values moved into tags. The
// rows are written in portions with a pause between them, so the window keeps answering; the view is drawn once
// at the end. An edit stopped half-way (the app closed, a write refused) never leaves a row with a value that is
// not among the field's options: the field is first saved with the options of both sides (`bothSides`), then
// the rows are written, then the field as it ends. An undo is the same edit backwards, for the rows still as
// the edit left them (`undoEdits`): a row changed since keeps its change. No `obsidian` import.
import { mergeOptions, type FieldSchema, type FieldType, type SelectOption } from './fields.ts';
import { asList, isEmpty, textValues } from './values.ts';
import { strings } from '../i18n/dict/bases.ts';

/** Rows written at once; then a pause, so the window draws and answers between portions. */
export const MASS_PORTION = 32;

/** Frontmatter values of a row by key: what an edit writes, or what it found there. */
export type Values = Record<string, unknown>;

/** One row of a mass edit: its values before and after, for the same keys. */
export interface RowEdit<R> {
  row: R;
  before: Values;
  after: Values;
}

/** Whether two stored values are the same: every empty value is one, lists and objects by content. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (isEmpty(a) || isEmpty(b)) return isEmpty(a) && isEmpty(b);
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A list without repeats, in its order. */
function unique(list: readonly unknown[]): unknown[] {
  const seen = new Set<string>();
  return list.filter((v) => {
    const key = typeof v === 'string' ? v : JSON.stringify(v);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * A value with option `from` renamed to `to` (or merged into it: a list that has both keeps one); `undefined`
 * when the value does not hold `from`.
 */
export function renamedValue(raw: unknown, from: string, to: string): unknown {
  if (Array.isArray(raw)) {
    if (!raw.includes(from)) return undefined;
    return unique((raw as unknown[]).map((v) => (v === from ? to : v)));
  }
  return raw === from ? to : undefined;
}

/** A value without option `name`: a list loses it, a single value becomes empty; `undefined` — not there. */
export function removedValue(raw: unknown, name: string): unknown {
  if (Array.isArray(raw))
    return raw.includes(name) ? (raw as unknown[]).filter((v) => v !== name) : undefined;
  return raw === name ? null : undefined;
}

/** Words that read as a checked or an unchecked box: data words and «yes» / «no» of every dictionary language. */
function boxWords(key: 'wordYes' | 'wordNo', data: readonly string[]): Set<string> {
  const words = Object.values(strings)
    .map((dict) => (dict as Partial<Record<string, unknown>>)[key])
    .filter((w): w is string => typeof w === 'string' && !!w)
    .map((w) => w.toLowerCase());
  return new Set([...data, ...words]);
}

/** A number written as text: `1 234,5` and `1234.5`; `null` when it is not one. */
function numberOf(text: string): number | null {
  const s = text.replace(/[\s\u00a0]/g, '').replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Types whose value is one option name. */
const ONE_OPTION: readonly FieldType[] = ['select', 'status', 'priority'];

/**
 * A value as a field of type `to` keeps it, as Notion converts on a type change: a list becomes text joined by
 * commas, or its first value for a single choice; a single value becomes a list of one for a multi-select;
 * numbers and checkboxes take what reads as one. What does not convert stays as it is — nothing is dropped, the
 * cell shows it as it can. `undefined` — no change.
 */
export function convertedValue(raw: unknown, from: FieldType, to: FieldType): unknown {
  if (from === to || isEmpty(raw)) return undefined;
  const list = asList(raw);
  const one = list.length === 1 ? list[0] : undefined;
  let next: unknown;
  if (to === 'text' || to === 'url' || to === 'email' || to === 'phone') {
    if (Array.isArray(raw)) next = textValues(raw).join(', ');
    else if (typeof raw === 'number' || typeof raw === 'boolean') next = String(raw);
  } else if (to === 'number') {
    const v = Array.isArray(raw) ? one : raw;
    if (typeof v === 'string') next = numberOf(v) ?? undefined;
    else if (typeof v === 'number' && Array.isArray(raw)) next = v;
  } else if (to === 'checkbox') {
    const v = Array.isArray(raw) ? one : raw;
    if (typeof v === 'number') next = v !== 0;
    else if (typeof v === 'string') {
      const w = v.trim().toLowerCase();
      if (boxWords('wordYes', ['true', 'y', 'x', '1', 'checked', 'done']).has(w)) next = true;
      else if (boxWords('wordNo', ['false', 'n', '0', 'unchecked']).has(w)) next = false;
    } else if (typeof v === 'boolean' && Array.isArray(raw)) next = v;
  } else if (ONE_OPTION.includes(to)) {
    if (Array.isArray(raw)) next = textValues(raw)[0] ?? null;
    else if (typeof raw === 'number' || typeof raw === 'boolean') next = String(raw);
  } else if (to === 'multi') {
    if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') next = [String(raw)];
  }
  return next === undefined || sameValue(next, raw) ? undefined : next;
}

/** Text values met in the rows, in the order met: the options a converted select starts with. */
export function valuesMet(values: Iterable<unknown>): string[] {
  const out = new Set<string>();
  for (const v of values) for (const x of textValues(v)) if (x.trim()) out.add(x);
  return [...out];
}

/** A select-like field: its value is one or more option names. */
export const hasOptions = (type: FieldType): boolean =>
  type === 'select' || type === 'multi' || type === 'status';

/**
 * The field while its rows are being rewritten: as it ends, with every option of the other side kept at its
 * place, so a row written or not yet written holds an option either way.
 */
export function bothSides(before: FieldSchema, after: FieldSchema): FieldSchema {
  if (!hasOptions(after.type)) return after;
  const out = [...(after.options ?? [])];
  (before.options ?? []).forEach((o, i) => {
    if (out.some((x) => x.name === o.name)) return;
    const kept: SelectOption = { ...o };
    if (after.type === 'status' && !kept.group) kept.group = 'todo';
    out.splice(Math.min(i, out.length), 0, kept);
  });
  return { ...after, options: out };
}

/** A field's default with option `from` renamed to `to`, or without it (`to` null). */
function movedDefault(field: FieldSchema, from: string, to: string | null): FieldSchema {
  const d = field.default;
  const next = { ...field };
  if (Array.isArray(d)) {
    if (!d.includes(from)) return next;
    const list = unique(d.map((v) => (v === from ? to : v)).filter((v) => v !== null)) as string[];
    if (list.length) next.default = list;
    else delete next.default;
  } else if (d === from) {
    if (to === null) delete next.default;
    else next.default = to;
  }
  return next;
}

/** The field after option `from` is renamed to `to`; `to` taken already — `from` is merged into it. */
export function renamedField(field: FieldSchema, from: string, to: string): FieldSchema {
  const options = field.options ?? [];
  const next = options.some((o) => o.name === to)
    ? options.filter((o) => o.name !== from)
    : options.map((o) => (o.name === from ? { ...o, name: to } : o));
  return { ...movedDefault(field, from, to), options: next };
}

/** Apply just the two option names owned by a rename to the live schema. Each phase (both
 * names, then the final name) compares its source before removing or inserting anything. */
export function patchOptionRename(
  live: FieldSchema,
  before: FieldSchema,
  after: FieldSchema,
  names: readonly string[],
): FieldSchema | null {
  if (
    live.id !== before.id ||
    live.prop !== before.prop ||
    live.type !== before.type ||
    !!live.people !== !!before.people
  )
    return null;
  const options = [...(live.options ?? [])];
  const target = after.options ?? [];
  for (const name of names) {
    const was = before.options?.find((o) => o.name === name);
    const next = target.find((o) => o.name === name);
    const index = options.findIndex((o) => o.name === name);
    const current = options[index];
    // An existing merge destination belongs to the user, including any new color.
    if (!!current !== !!was || (was && !next && !sameValue(current, was))) return null;
    if (was && !next) options.splice(index, 1);
    if (!was && next) {
      // Keep a renamed item at its live position even if other options were reordered.
      const at = target.indexOf(next);
      const following = target.slice(at + 1).find((o) => options.some((v) => v.name === o.name));
      const previous = target
        .slice(0, at)
        .reverse()
        .find((o) => options.some((v) => v.name === o.name));
      const afterPrevious = previous && (names.includes(previous.name) || !following);
      const place = afterPrevious
        ? options.findIndex((o) => o.name === previous.name) + 1
        : following
          ? options.findIndex((o) => o.name === following.name)
          : options.length;
      options.splice(place, 0, next);
    }
  }
  const result = { ...live, options };
  if (sameValue(live.default, before.default)) {
    if (after.default === undefined) delete result.default;
    else result.default = after.default;
  }
  // A later default that still refers to a disappearing option cannot be taken over by this step.
  if (
    names.some(
      (n) =>
        before.options?.some((o) => o.name === n) &&
        !options.some((o) => o.name === n) &&
        asList(result.default).includes(n),
    )
  )
    return null;
  return result;
}

/** The field without option `name`. */
export function removedField(field: FieldSchema, name: string): FieldSchema {
  return {
    ...movedDefault(field, name, null),
    options: (field.options ?? []).filter((o) => o.name !== name),
  };
}

/**
 * The field as a type change leaves it: a select-like type keeps the options it had (`options`, already in the
 * new type's form) and gets the values met in the rows as new ones; other types keep none. The default and the
 * settings of the old type go.
 */
export function retypedField(
  field: FieldSchema,
  type: FieldType,
  options: readonly SelectOption[] | undefined,
  met: readonly string[],
): FieldSchema {
  const next: FieldSchema = { ...field, type };
  if (hasOptions(type)) {
    const all = mergeOptions(options, met);
    // A status option met only in the rows starts in "Not started".
    next.options = type === 'status' ? all.map((o) => (o.group ? o : { ...o, group: 'todo' })) : all;
  } else delete next.options;
  // A default stays only between a select and a status, where it is still one of the options.
  const single = (x: FieldType) => x === 'select' || x === 'status';
  const kept =
    single(type) &&
    single(field.type) &&
    typeof next.default === 'string' &&
    !!next.options?.some((o) => o.name === next.default);
  if (type !== field.type && !kept) delete next.default;
  if (type !== 'status') delete next.display;
  if (type !== 'status' && type !== 'priority') delete next.showLabel;
  if (type !== 'select' && type !== 'multi') delete next.people;
  // Option groups are a multi-select's (D-5): another type drops them and the options' marks.
  if (type !== 'multi' && next.options?.some((o) => o.set)) {
    next.options = next.options.map(({ set: _set, ...o }) => o);
  }
  if (type !== 'multi') delete next.optionSets;
  if (type !== 'rollup') {
    delete next.rollup;
    delete next.percentStyle;
  }
  return next;
}

/**
 * The rows a mass edit writes: `change` gives a row's new values from its frontmatter (`null` — nothing to
 * change); `before` holds what the row had under the same keys. Rows the change leaves as they are drop out.
 */
export function planEdits<R>(
  rows: Iterable<{ row: R; fm: Values }>,
  change: (fm: Values) => Values | null,
): RowEdit<R>[] {
  const out: RowEdit<R>[] = [];
  for (const { row, fm } of rows) {
    const after = change(fm);
    if (!after) continue;
    const keys = Object.keys(after);
    if (keys.every((k) => sameValue(fm[k], after[k]))) continue;
    out.push({ row, before: Object.fromEntries(keys.map((k) => [k, fm[k]])), after });
  }
  return out;
}

/**
 * An undo of edits: the same rows backwards, only those that still hold what the edit wrote (`now` reads a row's
 * frontmatter, `null` — the row is gone); the rest are skipped and counted by the caller.
 */
export function undoEdits<R>(
  edits: readonly RowEdit<R>[],
  now: (row: R) => Values | null,
): { edits: RowEdit<R>[]; skipped: R[] } {
  const out: RowEdit<R>[] = [];
  const skipped: R[] = [];
  for (const e of edits) {
    const fm = now(e.row);
    if (fm && Object.keys(e.after).every((k) => sameValue(fm[k], e.after[k])))
      out.push({ row: e.row, before: e.after, after: e.before });
    else skipped.push(e.row);
  }
  return { edits: out, skipped };
}

/**
 * Runs `work` over `items`, `size` at once, then `pause()` before the next portion; `step` reports the count
 * handled. A refused item is counted as failed and the rest go on.
 */
export async function inPortions<T>(
  items: readonly T[],
  size: number,
  work: (item: T) => Promise<void>,
  step: (handled: number, total: number) => void,
  pause: () => Promise<void>,
): Promise<{ done: T[]; failed: T[] }> {
  const done: T[] = [];
  const failed: T[] = [];
  for (let i = 0; i < items.length; i += size) {
    const portion = items.slice(i, i + size);
    const results = await Promise.allSettled(portion.map((item) => work(item)));
    results.forEach((r, k) => (r.status === 'fulfilled' ? done : failed).push(portion[k]!));
    step(done.length + failed.length, items.length);
    if (i + size < items.length) await pause();
  }
  return { done, failed };
}
