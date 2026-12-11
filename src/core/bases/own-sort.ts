// The view's own sort (stage 4): Bases sorts by what is in the notes, so a rollup and the reverse side of a
// relation (not in the notes) sort as empty, a status by its option names and a priority alphabetically. When
// a view's sort names such a property, the view sorts its rows itself by the whole sort list, in the same
// order of keys: a status by its groups and options (as Notion), a priority from urgent to none (as Linear), a
// rollup by its number or date. Empty values go last either way, as in Notion. No `obsidian` import.
import { dayNumber, parseCivil } from './dates.ts';
import { isStampType, MARK_PROP, type FieldSchema } from './fields.ts';
import { parseLink } from './links.ts';
import { byGroup, parsePriority, priorityRank, statusOption } from './status.ts';
import { asList, isEmpty, textValues } from './values.ts';

export type SortKey = number | string | null;

/** Whether Bases cannot sort a property right, so a view sorted by it sorts itself. */
export function needsOwnSort(field: Pick<FieldSchema, 'type' | 'reverseOf'> & { prop?: string }): boolean {
  return (
    //                                                                      
    field.prop === MARK_PROP ||
    field.type === 'rollup' ||
    field.type === 'status' ||
    field.type === 'select' ||
    field.type === 'priority' ||
    // «Created», «Last edited» (G22): their values are worked out by the module — in this device's time, with
    // their fallbacks — and are not what the notes hold.
    isStampType(field.type) ||
    (field.type === 'relation' && !!field.reverseOf)
  );
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The key a value sorts by. `title` is the related rows' titles for relations (given by the view). */
export function sortKey(
  raw: unknown,
  field: Pick<FieldSchema, 'type' | 'options'>,
  titles?: (raw: unknown) => string[],
): SortKey {
  if (isEmpty(raw)) return field.type === 'checkbox' ? 0 : null;
  switch (field.type) {
    case 'status': {
      const ordered = byGroup(field.options);
      const o = statusOption(field.options, raw);
      return o ? ordered.indexOf(o) : `￿${textValues(raw).join(', ')}`;
    }
    case 'select': {
      const name = textValues(raw)[0] ?? '';
      const i = (field.options ?? []).findIndex((o) => o.name === name);
      return i >= 0 ? i : `￿${name}`;
    }
    case 'priority': {
      const p = parsePriority(raw);
      return p ? priorityRank(p) : null;
    }
    case 'checkbox':
      return raw === true ? 1 : 0;
    case 'number':
    case 'uid':
    case 'rollup': {
      const v = asList(raw)[0];
      if (typeof v === 'number') return v;
      if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
      const d = parseCivil(v);
      if (d) return dayNumber(d) * 1440 + (d.hour ?? 0) * 60 + (d.minute ?? 0);
      return textValues(raw).join(', ') || null;
    }
    case 'date':
    case 'created':
    case 'edited': {
      const d = parseCivil(asList(raw)[0]);
      return d ? dayNumber(d) * 1440 + (d.hour ?? 0) * 60 + (d.minute ?? 0) : null;
    }
    case 'relation': {
      const names = titles?.(raw) ?? asList(raw).map((v) => parseLink(v)?.label ?? String(v));
      return names.join(', ') || null;
    }
    default:
      return textValues(raw).join(', ') || null;
  }
}

/** Compares two keys: numbers before text, text in natural order; empty last whatever the direction. */
export function compareKeys(a: SortKey, b: SortKey, descending = false): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  let c: number;
  if (typeof a === 'number' && typeof b === 'number') c = a - b;
  else if (typeof a === 'number') c = -1;
  else if (typeof b === 'number') c = 1;
  else c = collator.compare(a, b);
  return descending ? -c : c;
}

/** Rows sorted by several keys, the first key first; equal rows keep their order (Bases' order). */
export function sortRows<T>(
  rows: readonly T[],
  keys: readonly { key: (row: T) => SortKey; descending: boolean }[],
): T[] {
  const withKeys = rows.map((row, i) => ({ row, i, k: keys.map((k) => k.key(row)) }));
  withKeys.sort((x, y) => {
    for (let j = 0; j < keys.length; j++) {
      const c = compareKeys(x.k[j]!, y.k[j]!, keys[j]!.descending);
      if (c) return c;
    }
    return x.i - y.i;
  });
  return withKeys.map((w) => w.row);
}
