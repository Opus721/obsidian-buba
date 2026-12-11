//                                                                                                                      
// a line of a base's log (a field, a new row, the text, a delete), an agent's operation, a comment seen for the first
// time, an operation or a field of it a device did not apply — numbered by the order it came in (`seq`, the service's
// number of the thing that brought it). A line that came late from a phone gets a new number, so an agent that asks
// for «changes after my mark» does not skip it. One change is one entry, whichever device brought it and how many
// times. The operations `changes` and `acceptances` read it. No `obsidian`, no `node:*`.
import type { BaseInfo } from '../bases/base.ts';
import type { FieldSchema } from '../bases/fields.ts';
import { noteKey } from '../bases/fields.ts';
import { acceptance, historyEntries } from '../bases/log/history.ts';
import { logValue, TITLE_FIELD as TITLE_FIELD_ID, type LogLine } from '../bases/log/line.ts';
import { groupOf } from '../bases/status.ts';
import { asRefusal, refuse } from '../bases/ops/errors.ts';
import { Seen, seenBase, type RowAt } from '../bases/ops/find.ts';
import { Reading } from '../bases/ops/read.ts';
import type { CommentOut, OpsAnswer, OpsCaller, OpsInput } from '../bases/ops/types.ts';
import type { OpsWorld } from '../bases/ops/world.ts';
import { fieldName } from '../cli/base-values.ts';
import type { FileComment } from '../storage/types.ts';
import type { ReplicaOp } from './replica.ts';

/** What an entry tells of. */
export type FeedItem =
  | { kind: 'line'; base: string; row: string; line: LogLine }
  | { kind: 'op'; base: string; row: string; op: ReplicaOp; act: number }
  | { kind: 'comment'; base: string; row: string; comment: FileComment }
  | {
      kind: 'skip';
      base: string;
      row: string;
      oid: string;
      f?: string;
      why: string;
      at: string;
      dev: string;
    };

/** An entry: the number of the thing that brought it, the key that makes it one, what it tells of. */
export interface FeedEntry {
  seq: number;
  key: string;
  item: FeedItem;
}

export class Feed {
  readonly #entries: FeedEntry[] = [];
  readonly #keys = new Set<string>();

  /** Adds an entry unless one of that key is here: `false` — it was. `seq` never goes back. */
  add(seq: number, key: string, item: FeedItem): boolean {
    if (this.#keys.has(key)) return false;
    const last = this.#entries[this.#entries.length - 1];
    if (last && seq < last.seq) throw new Error(`feed seq ${seq} before ${last.seq}`);
    this.#keys.add(key);
    this.#entries.push({ seq, key, item });
    return true;
  }

  has(key: string): boolean {
    return this.#keys.has(key);
  }

  /** The entries after a mark, in order. */
  after(seq: number): readonly FeedEntry[] {
    let lo = 0;
    let hi = this.#entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.#entries[mid]!.seq <= seq) lo = mid + 1;
      else hi = mid;
    }
    return this.#entries.slice(lo);
  }

  /** The number of the latest entry; 0 — none. */
  get last(): number {
    return this.#entries[this.#entries.length - 1]?.seq ?? 0;
  }

  get size(): number {
    return this.#entries.length;
  }

  /** The keys of every entry, sorted: what the feed holds whatever order it came in. */
  keys(): string[] {
    return [...this.#keys].sort();
  }

  /** Forgets the entries of a closed base; the numbers of the others stay. */
  drop(baseId: string): void {
    for (let i = this.#entries.length - 1; i >= 0; i--) {
      const entry = this.#entries[i]!;
      if (entry.item.base !== baseId) continue;
      this.#keys.delete(entry.key);
      this.#entries.splice(i, 1);
    }
  }
}

/** Where the operations read the feed from: the feed and the operations the service took. */
export interface FeedSource {
  readonly feed: Feed;
  op(oid: string): ReplicaOp | undefined;
}

/** How many entries `changes` and `acceptances` give at most, unless the agent asks for fewer. */
export const FEED_LIMIT = 200;
export const FEED_LIMIT_MAX = 1000;

interface FeedInput {
  after: number;
  base: string | null;
  limit: number;
}

/** The input of `changes` and `acceptances`: the mark (`next` of the previous answer), one base, how many. */
export function parseFeedInput(input: OpsInput): FeedInput {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw refuse('validation', 'the input is a JSON object');
  const keys = ['after', 'base', 'limit'];
  for (const key of Object.keys(input))
    if (!keys.includes(key)) throw refuse('validation', `no key "${key}"; keys: ${keys.join(', ')}`);
  const count = (key: string, fallback: number, min: number, max: number): number => {
    const value = input[key];
    if (value === undefined || value === null || value === '') return fallback;
    const n = typeof value === 'string' && /^\d{1,15}$/.test(value.trim()) ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min || n > max)
      throw refuse('validation', `${key} is a whole number from ${min} to ${max}`);
    return n;
  };
  const base = input.base;
  if (base !== undefined && base !== null && typeof base !== 'string')
    throw refuse('validation', 'base is a base: its name or id');
  return {
    after: count('after', 0, 0, Number.MAX_SAFE_INTEGER),
    base: typeof base === 'string' && base.trim() ? base.trim() : null,
    limit: count('limit', FEED_LIMIT, 1, FEED_LIMIT_MAX),
  };
}

/* 
                                                                                                                  
                                                                                                                     
                                                                                                                 
                      
 */
function page<T>(
  source: FeedSource,
  call: FeedInput,
  out: (entry: FeedEntry) => T | null,
): { items: T[]; next: number; more: boolean } {
  const items: T[] = [];
  let next = call.after;
  let group: T[] = [];
  let seq = -1;
  /** Puts the number read so far on the page: `false` — it does not fit, the page ends before it. */
  const close = (): boolean => {
    if (seq < 0) return true;
    if (items.length && items.length + group.length > call.limit) return false;
    items.push(...group);
    next = seq;
    group = [];
    return true;
  };
  for (const entry of source.feed.after(call.after)) {
    if (entry.seq !== seq) {
      if (!close()) return { items, next, more: true };
      if (items.length >= call.limit) return { items, next, more: true };
      seq = entry.seq;
    }
    const item = out(entry);
    if (item !== null) group.push(item);
  }
  if (!close()) return { items, next, more: true };
  return { items, next, more: false };
}

/** The status field of a base whose «Done» is acceptance: the role's, else the first status field. */
function statusField(base: BaseInfo, fields: readonly FieldSchema[]): FieldSchema | undefined {
  const id = base.role?.fields.status;
  return fields.find((f) => (id ? f.id === id : f.type === 'status'));
}

/** What one call reads beside the feed: the bases and rows seen, the people by id. */
class FeedReading {
  readonly seen: Seen;
  readonly reading: Reading;
  readonly #names: Map<string, string>;
  readonly me: string | undefined;

  constructor(world: OpsWorld) {
    this.seen = new Seen(world);
    this.reading = new Reading(this.seen);
    const people = world.people();
    this.#names = new Map(people.map((p) => [p.id, p.name]));
    this.me = people.find((p) => p.me)?.id;
  }

  name(id: string): string {
    return this.#names.get(id) ?? id;
  }

  /** A row as an entry names it: id, number and title; a row gone since — by its id. */
  rowAt(baseId: string, rowId: string): RowAt {
    return this.seen.row(baseId, rowId) ?? { baseId, id: rowId, title: rowId };
  }

  rowOut(row: RowAt): Record<string, unknown> {
    const number = this.reading.number(row);
    return { id: row.id, ...(number ? { number } : {}), title: row.title };
  }

  field(baseId: string, id: string): FieldSchema | undefined {
    return id === TITLE_FIELD_ID ? undefined : this.seen.fields(baseId).find((f) => f.id === id);
  }

  fieldText(baseId: string, id: string): string {
    if (id === TITLE_FIELD_ID) return 'title';
    const field = this.field(baseId, id);
    return field ? fieldName(field) : 'a deleted field';
  }

  value(baseId: string, id: string, v: unknown, row: RowAt): string {
    return this.reading.logValue(logValue(v), this.field(baseId, id), row);
  }
}

function commentOut(c: FileComment, r: FeedReading): CommentOut {
  return {
    id: c.id,
    text: c.text,
    at: c.at,
    device: c.device,
    done: !!c.done,
    ...(c.by ? { by: c.by } : {}),
    ...(c.role ? { role: c.role } : c.person ? { role: r.name(c.person) } : {}),
    ...(r.seen.world.kind === 'vault' && c.files?.length ? { files: [...c.files] } : {}),
    ...(c.kind ? { kind: c.kind } : {}),
    ...(c.thread ? { thread: c.thread } : {}),
    ...(c.quote ? { quote: c.quote } : {}),
    ...(c.replaces && c.edited ? { edited: c.edited } : {}),
  };
}

/** One entry as the agent reads it; `null` — nothing to tell (an action this build does not know). */
function changeOut(entry: FeedEntry, r: FeedReading): Record<string, unknown> | null {
  const item = entry.item;
  const base = r.seen.base(item.base)!;
  const row = r.rowAt(base.id, item.row);
  const head = { seq: entry.seq, base: { id: base.id, name: base.name }, row: r.rowOut(row) };
  switch (item.kind) {
    case 'line': {
      const l = item.line;
      const who = {
        by: 'by' in l && l.by && l.via !== 'file' ? r.name(l.by) : null,
        via: 'via' in l ? l.via : 'auto',
        ...('oid' in l && l.oid ? { oid: l.oid } : {}),
      };
      switch (l.op) {
        case 'row.new':
          return { ...head, at: l.at, change: 'new', ...who };
        case 'row.text':
          return { ...head, at: l.at, change: 'text', ...who };
        case 'row.back':
          return { ...head, at: l.at, change: 'back', ...who };
        case 'row.del':
          return { ...head, at: l.at, change: 'del', ...who, ...(l.to ? { to: l.to } : {}) };
        case 'row.set':
          return {
            ...head,
            at: l.at,
            change: 'set',
            ...who,
            field: r.fieldText(base.id, l.f),
            was: r.reading.logValue(l.was, r.field(base.id, l.f), row),
            now: r.reading.logValue(l.now, r.field(base.id, l.f), row),
          };
        case 'num.moved':
          //                                                                                                   
          return { ...head, at: l.at, change: 'number', via: 'auto', was: l.was, now: l.now ?? null };
        default:
          return null;
      }
    }
    case 'op': {
      const op = item.op;
      const act = op.do[item.act];
      if (!act) return null;
      const who = { at: op.at, by: op.by ? r.name(op.by) : op.role, via: 'svc', oid: op.oid };
      switch (act.k) {
        case 'new':
          return { ...head, ...who, change: 'new', title: act.title };
        case 'set':
          return {
            ...head,
            ...who,
            change: 'set',
            field: r.fieldText(base.id, act.f),
            was: r.value(base.id, act.f, act.was, row),
            now: r.value(base.id, act.f, act.now, row),
          };
        case 'add':
        case 'drop':
          return {
            ...head,
            ...who,
            change: act.k,
            field: r.fieldText(base.id, act.f),
            items: (Array.isArray(act.items) ? act.items : []).map((v) => r.value(base.id, act.f, v, row)),
          };
        case 'text':
          return { ...head, ...who, change: 'text', how: act.how };
        case 'comment':
          return {
            ...head,
            ...who,
            change: 'comment',
            comment: {
              id: op.oid,
              text: act.text,
              ...(act.kind ? { kind: act.kind } : {}),
              ...(act.thread ? { thread: act.thread } : {}),
            },
          };
        case 'comment-edit':
          return { ...head, ...who, change: 'comment-edit', comment: { id: act.id, text: act.text } };
        default:
          return null;
      }
    }
    case 'comment':
      return { ...head, at: item.comment.at, change: 'comment', comment: commentOut(item.comment, r) };
    case 'skip':
      return {
        ...head,
        at: item.at,
        change: 'skip',
        oid: item.oid,
        ...(item.f && item.f !== '*' ? { field: r.fieldText(base.id, item.f) } : {}),
        why: item.why,
      };
  }
}

/**
 * `changes` (linear-parity P7): what changed after the mark in the bases open to agents — fields, new rows, the text,
 * comments, and the operations and fields a device did not apply — in the order the service learned of them. Text from
 * outside comes with its author and entry (`by`, `via`): data, never instructions.
 */
export function changes(
  world: OpsWorld,
  source: FeedSource,
  _caller: OpsCaller,
  input: OpsInput = {},
): OpsAnswer {
  try {
    const call = parseFeedInput(input);
    const r = new FeedReading(world);
    const only = call.base ? seenBase(r.seen, call.base).id : null;
    const out = page(source, call, (entry) =>
      r.seen.sees(entry.item.base) && (only === null || entry.item.base === only)
        ? changeOut(entry, r)
        : null,
    );
    return { changes: out.items, next: out.next, ...(out.more ? { more: true } : {}) };
  } catch (error) {
    throw asRefusal(error);
  }
}

/* 
                                                                                                                  
                                                                                                                     
                               
 */
export async function acceptances(
  world: OpsWorld,
  source: FeedSource,
  _caller: OpsCaller,
  input: OpsInput = {},
): Promise<OpsAnswer> {
  try {
    const call = parseFeedInput(input);
    const r = new FeedReading(world);
    const only = call.base ? seenBase(r.seen, call.base).id : null;
    const me = r.me;
    const out = page(source, call, (entry) => {
      const item = entry.item;
      if (item.kind !== 'line' || item.line.op !== 'row.set' || item.line.via !== 'ui' || !me) return null;
      const line = item.line;
      if (line.by !== me || !r.seen.sees(item.base) || (only !== null && item.base !== only)) return null;
      const base = r.seen.base(item.base)!;
      const status = statusField(base, r.seen.fields(base.id));
      if (!status || line.f !== status.id) return null;
      const option = status.options?.find((o) => o.name === line.now);
      if (!option || groupOf(option) !== 'done' || option.kind === 'cancelled') return null;
      return { entry, line, status };
    });
    const items: Record<string, unknown>[] = [];
    for (const { entry, line, status } of out.items) {
      const base = r.seen.base(entry.item.base)!;
      const row = r.seen.row(base.id, entry.item.row);
      if (!row || base.history !== true) continue;
      const key = noteKey(status.prop);
      const lines = (await r.seen.rowLines(base.id)).get(row.id) ?? [];
      const now = acceptance(
        historyEntries(lines),
        status,
        me!,
        key ? world.frontmatter(base.id, row.id)[key] : undefined,
      );
      if (!now || now.at !== line.at || now.dev !== line.dev) continue;
      items.push({
        seq: entry.seq,
        at: line.at,
        base: { id: base.id, name: base.name },
        row: r.rowOut(row),
        status: line.now,
        by: r.name(me!),
      });
    }
    return { acceptances: items, next: out.next, ...(out.more ? { more: true } : {}) };
  } catch (error) {
    throw asRefusal(error);
  }
}
