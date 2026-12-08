//                                                                                                                    
// the history as a person reads it — a change seen in the file that another device's line explains is that line, the
// same change seen by two devices is one, two edits of one field that did not see each other are marked. Who accepted
// a task is read here too: only the owner, in the interface. No `obsidian` import.
import { noteKey, type FieldSchema } from '../fields.ts';
import { TITLE_KEY, type Frontmatter } from '../row.ts';
import { groupOf } from '../status.ts';
import type { OrderedLine } from './fold.ts';
import { logValue, sameLogValue, TITLE_FIELD, type LogLine, type LogValue } from './line.ts';
import { parseLink } from '../links.ts';

/**
 * Field types whose values the history keeps: what a person or an agent sets (stamps and formulas are computed; a
 * number has lines of its own, `num.assign`).
 */
const KEPT: ReadonlySet<string> = new Set([
  'text',
  'number',
  'select',
  'multi',
  'date',
  'checkbox',
  'url',
  'email',
  'phone',
  'files',
  'relation',
  'status',
  'priority',
  'tags',
  'repeat',
]);

/** Frontmatter key → field id, for the fields whose changes are history; the title under `TITLE_FIELD`. */
export function keyFields(fields: readonly FieldSchema[]): Map<string, string> {
  const out = new Map<string, string>([[TITLE_KEY, TITLE_FIELD]]);
  for (const f of fields) {
    const key = noteKey(f.prop);
    if (!key || f.archived || !KEPT.has(f.rawType ?? f.type)) continue;
    // A reverse side of a relation is written by the forward side's change, not by an edit of this row.
    if (f.reverseOf) continue;
    if (!out.has(key)) out.set(key, f.id);
  }
  return out;
}

/** The values a row holds for each field of its history (`keyFields`), empty ones left out. */
export function rowValues(fm: Frontmatter, keys: ReadonlyMap<string, string>): Record<string, LogValue> {
  const out: Record<string, LogValue> = {};
  for (const [key, field] of keys) {
    const value = logValue(fm[key]);
    if (value !== null) out[field] = value;
  }
  return out;
}

/**
 * Whether two values of a relation name the same rows in the same order, whatever their labels: a row renamed writes
 * its new title into the links to it (store `relabelLinks`), which is no change of the relation.
 */
export function sameLinks(a: LogValue, b: LogValue): boolean {
  const targets = (v: LogValue): string[] | null => {
    const list = v === null ? [] : Array.isArray(v) ? v : [v];
    const out: string[] = [];
    for (const item of list) {
      const link = parseLink(item);
      if (!link) return null;
      out.push(link.path);
    }
    return out;
  };
  const x = targets(a);
  const y = targets(b);
  return !!x && !!y && x.length === y.length && x.every((t, i) => t === y[i]);
}

/** One field's change between two readings of a row. */
export interface FieldChange {
  f: string;
  was: LogValue;
  now: LogValue;
}

/** What changed from `before` to `after` (both `rowValues`), in field order of `after` then `before`. */
export function diffValues(
  before: Readonly<Record<string, LogValue>>,
  after: Readonly<Record<string, LogValue>>,
): FieldChange[] {
  const out: FieldChange[] = [];
  for (const f of new Set([...Object.keys(after), ...Object.keys(before)])) {
    const was = before[f] ?? null;
    const now = after[f] ?? null;
    if (!sameLogValue(was, now)) out.push({ f, was, now });
  }
  return out;
}

/**
 * The changes a write makes: `changes` — the keys it writes (`undefined` removes one), `before` — the row as it was.
 * Keys that are no field of the history (service keys, the rank, the stamp, aliases) are left out.
 */
export function writeChanges(
  before: Frontmatter,
  changes: Readonly<Record<string, unknown>>,
  keys: ReadonlyMap<string, string>,
): FieldChange[] {
  const out: FieldChange[] = [];
  for (const [key, value] of Object.entries(changes)) {
    const f = keys.get(key);
    if (!f) continue;
    const was = logValue(before[key]);
    const now = logValue(value);
    if (!sameLogValue(was, now)) out.push({ f, was, now });
  }
  return out;
}

/** A line of the history as a person reads it, with what it means beside the change. */
export interface HistoryEntry {
  line: LogLine;
  /** Two edits of one field that did not see each other: this one did not see the one before it, or the reverse. */
  concurrent?: true;
  /** Seen in the file, no line of a person or an agent explains it: «changed outside Buba». */
  outside?: true;
}

const isSet = (l: LogLine): l is Extract<LogLine, { op: 'row.set' }> => l.op === 'row.set';
const authored = (l: LogLine): boolean => isSet(l) && l.via !== 'file';

/** The effect a row operation records. Keep the first copy in log order, whatever device made it. */
function operationChange(line: LogLine): string | null {
  if (!('via' in line) || !line.oid) return null;
  const key = [line.oid, line.row, line.op, line.via];
  switch (line.op) {
    case 'row.set':
      return JSON.stringify([
        ...key,
        line.f,
        line.now,
        ...('githubProof' in line ? [line.v, line.was, line.githubProof] : []),
      ]);
    case 'row.text':
      return JSON.stringify([...key, line.hash]);
    case 'row.del':
      return JSON.stringify([...key, line.to]);
    default:
      return JSON.stringify(key);
  }
}

/* 
                                                                                                               
                
  
                                                                                                                  
                                                                                                                   
                                                                                                                    
                                                                                                                 
                                                                                                                   
                                                      
 */
export function historyEntries(lines: readonly OrderedLine[]): HistoryEntry[] {
  const seen = new Set<string>();
  const all = lines
    .map(({ line }) => line)
    .filter((line) => {
      const key = operationChange(line);
      if (key === null) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const drop = new Set<number>();
  const byField = new Map<string, number[]>();
  all.forEach((l, i) => {
    if (!isSet(l)) return;
    let list = byField.get(l.f);
    if (!list) byField.set(l.f, (list = []));
    list.push(i);
  });
  const concurrent = new Set<number>();
  for (const idx of byField.values()) {
    // Seen in the file: explained by an authored neighbour of the same value, or the same as the observation before.
    for (let k = 0; k < idx.length; k++) {
      const line = all[idx[k]!] as Extract<LogLine, { op: 'row.set' }>;
      if (line.via !== 'file') continue;
      const neighbours = [k - 1, k + 1]
        .filter((j) => j >= 0 && j < idx.length)
        .map((j) => all[idx[j]!] as Extract<LogLine, { op: 'row.set' }>);
      if (neighbours.some((n) => n.via !== 'file' && sameLogValue(n.now, line.now))) drop.add(idx[k]!);
      const prev = k > 0 ? (all[idx[k - 1]!] as Extract<LogLine, { op: 'row.set' }>) : null;
      if (prev && prev.via === 'file' && sameLogValue(prev.now, line.now) && sameLogValue(prev.was, line.was))
        drop.add(idx[k]!);
    }
    // Edits that did not see each other.
    const kept = idx.filter((i) => !drop.has(i) && authored(all[i]!));
    for (let k = 1; k < kept.length; k++) {
      const a = all[kept[k - 1]!] as Extract<LogLine, { op: 'row.set' }>;
      const b = all[kept[k]!] as Extract<LogLine, { op: 'row.set' }>;
      if (a.dev !== b.dev && !sameLogValue(b.was, a.now)) {
        concurrent.add(kept[k - 1]!);
        concurrent.add(kept[k]!);
      }
    }
  }
  const out: HistoryEntry[] = [];
  all.forEach((line, i) => {
    if (drop.has(i)) return;
    const entry: HistoryEntry = { line };
    if (concurrent.has(i)) entry.concurrent = true;
    if (isSet(line) && line.via === 'file') entry.outside = true;
    out.push(entry);
  });
  return out;
}

/**
 * Whether the log says a row is deleted: a `row.del` since the row was last made or brought back, whatever other lines
 * came after it — an «outside» line of this device stamped after another device's delete, an `op.skip` (review of the
 * 1.5.0 fixes, 9). A delete brought by Sync is then not written a second time.
 */
export function deletedInLog(lines: readonly OrderedLine[]): boolean {
  let deleted = false;
  for (const { line } of lines)
    if (line.op === 'row.del') deleted = true;
    else if (line.op === 'row.new' || line.op === 'row.back') deleted = false;
  return deleted;
}

/**
 * Whether a change seen in the file is explained by a line already in the log: the latest change of that field there
 * is an authored one to the same value. Then the device that sees the file writes nothing.
 */
export function explained(lines: readonly OrderedLine[], rowId: string, change: FieldChange): boolean {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!.line;
    if (!isSet(l) || l.row !== rowId || l.f !== change.f) continue;
    return sameLogValue(l.now, change.now);
  }
  return false;
}

/* 
                                                                                                                       
                                                                                                                       
                                                                                                                   
                                                                                                                      
 */
export function acceptance(
  entries: readonly HistoryEntry[],
  status: FieldSchema,
  me: string,
  current: unknown,
): LogLine | null {
  const done = (name: unknown) => {
    const o = status.options?.find((x) => x.name === name);
    return !!o && groupOf(o) === 'done' && o.kind !== 'cancelled';
  };
  if (!done(current)) return null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const l = entries[i]!.line;
    if (!isSet(l) || l.f !== status.id) continue;
    if (!done(l.now)) return null;
    if (l.via === 'ui' && l.by === me) return l;
  }
  return null;
}

/* 
                                                                                                                       
                                                                                                                         
 */
export function shapeBroken(field: FieldSchema, value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  switch (field.type) {
    case 'number':
      return typeof value !== 'number';
    case 'checkbox':
      return typeof value !== 'boolean';
    case 'date': {
      if (typeof value !== 'string') return true;
      return !/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(
        value,
      );
    }
    default:
      return false;
  }
}

/** The latest value of a field the history holds whose shape is good, for a repair; `undefined` — none. */
export function lastGood(lines: readonly OrderedLine[], field: FieldSchema): LogValue | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!.line;
    if (l.op === 'row.repair' && l.f === field.id) return l.now;
    if (!isSet(l) || l.f !== field.id) continue;
    if (l.now !== null && typeof l.now === 'object' && !Array.isArray(l.now)) continue;
    if (!shapeBroken(field, l.now)) return l.now;
  }
  return undefined;
}
