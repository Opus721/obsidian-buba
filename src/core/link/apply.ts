//                                                                                                                 
//                                                                                                                   
//                                                                                                                  
//                                                                                                                     
//                                                                                                                      
//                                                                                                                    
//                                                                          
//
//                                                                                                                   
//                                                                                                                     
//                                                                                                                    
//                                                                                                                      
//                                                                                                                      
//                                                                                                                      
//                                                                                                              
//
//                                                                                                                     
//                                                                                                                  
//                                                                                                                  
//                                                                                                                     
//                                                                                                                     
//                                                                                                                  
//                                                                                                                  
//                                                                                                                   
//                                                                                                                      
//                           
//
//                                                                                                                    
//                                                                                                                   
//                                                                                   
import type { BaseInfo } from '../bases/base.ts';
import type { FieldSchema } from '../bases/fields.ts';
import { textHash } from '../bases/ids.ts';
import type { OrderedLine } from '../bases/log/fold.ts';
import { keyFields, rowValues, sameLinks, writeChanges } from '../bases/log/history.ts';
import {
  isLineOid,
  isLogValue,
  logValue,
  sameLogValue,
  isLogTime,
  TITLE_FIELD,
  type LogAction,
  type LogValue,
  type SkipWhy,
} from '../bases/log/line.ts';
import { sameName } from '../bases/people.ts';
import { mayGiveVerdict, newerBase, ownComment, READER } from '../bases/ops/access.ts';
import { baseRefusal } from '../bases/access.ts';
import {
  PLAN_VERSION,
  STEP_KINDS,
  type CommentEditStep,
  type CommentStep,
  type NewStep,
  type PlanStep,
} from '../bases/ops/plan.ts';
import { editText, TEXT_HOWS, TEXT_MAX } from '../bases/ops/text.ts';
import { TITLE_KEY, type Frontmatter } from '../bases/row.ts';
import { asList } from '../bases/values.ts';
import { storedValue, TITLE_FIELD as TITLE_SCHEMA, type RowsOf } from '../cli/base-values.ts';
import { oneLine } from '../cli/bases.ts';
import { COMMENT_MAX } from '../comments/comments.ts';
import { COMMENT_KINDS, type FileComment } from '../storage/types.ts';
import { itemKey, SERVICE_DEVICE, type ReplicaOp } from './replica.ts';
import {
  readOp,
  restoreLinks,
  restoreValue,
  valueTexts,
  wireForm,
  type LaterOp,
  type LinkSight,
} from './wire.ts';

/*                                                                                                      */
export const CONFIRM_AT = 2000;

/** The longest value of a field an operation writes, characters of its JSON: as long as a page. */
export const VALUE_MAX = TEXT_MAX;

/** The base the operations are applied to, as the device has it. */
export interface ApplyBase {
  info: BaseInfo;
  fields: readonly FieldSchema[];
  /** The base's log, folded (`foldLines`): every device's lines, each once. */
  lines: readonly OrderedLine[];
  /** Rows of a base by id and title: a relation's value is checked against them, as a command's is. */
  rowsOf: RowsOf;
  /** Where a link leads, as the device sent its values (`LinkSight`): `was` is compared in that form too. */
  sight?: LinkSight;
  /*                                                                                   */
  owner?: { id: string; name: string } | null;
}

/** A row as its note is now: its properties, the page text below them, its discussion. */
export interface RowNow {
  fm: Frontmatter;
  body: string;
  comments: readonly FileComment[];
  hasCommentEdit?: (oid: string) => boolean;
}

/** A comment of an agent to add: the operation's number is its repeat key (`idem`). */
export interface CommentAdd extends Omit<CommentStep, 'k'> {
  oid: string;
  at: string;
  role: string;
  by?: string;
}

/**
 * An edit of an agent's own comment. `id` — the version it replaces; a comment added by an earlier operation of the
 * same write is named by that operation's number, as the service showed it (`idem`).
 */
export interface CommentChange extends Omit<CommentEditStep, 'k'> {
  oid: string;
  role: string;
}

/** A new row: its title, its values by note key (given and defaults), its page text, its number from the service. */
export interface RowCreate {
  oid: string;
  title: string;
  values: Frontmatter;
  text: string | null;
  n?: number;
}

/**
 * A repeating task an operation put into «Done» (`PlanRepeat`): the device leaves Buba's note of it in the discussion,
 * as every place that marks one done does (`writeRepeatDone`).
 */
export interface RepeatNote {
  oid: string;
  /** The day it was done and the next due date, `YYYY-MM-DD`. */
  done: string;
  next: string;
}

/**
 * The one write of a row's note. `values` — note keys in the order written, `null` clears one; `text` — the page as it
 * becomes and as it was (a copy of it is kept first, §8.3); `repeats` — notes of repeating tasks done.
 */
export interface RowWrite {
  create?: RowCreate;
  values: Record<string, unknown>;
  text?: { body: string; before: string; preimages: { oid: string; body: string }[] };
  comments: CommentAdd[];
  edits: CommentChange[];
  repeats: RepeatNote[];
}

/** What a device tells the service of one operation: done, with the steps it did not apply (none — all applied). */
export interface Ack {
  oid: string;
  skip?: { f?: string; why: string }[];
  /** Applied before, on this device or another: only confirmed now. */
  again?: true;
}

/** What comes of the operations of one row. */
export interface RowApply {
  base: string;
  row: string;
  /** `null` — nothing to write to the note. */
  write: RowWrite | null;
  /** The lines of the log the write makes, in order, without their head (time, device): each with its `oid`. */
  lines: LogAction[];
  acks: Ack[];
  /**
   * Operations left for later, neither applied nor confirmed: of a newer shape, behind one that waits, or the device
   * lacks what they need (the base, open; the row's note) or the base is busy or of a newer build here.
   */
  wait: string[];
}

/** What comes of a set of operations: the rows, or a question to a person first. */
export type ApplyResult = { rows: RowApply[] } | { confirm: number };

// ---------- the order and the checks ----------

/** The service's time, then the number: the order every device applies a row's operations in. */
const byTime = (a: ReplicaOp, b: ReplicaOp): number =>
  a.at !== b.at ? (a.at < b.at ? -1 : 1) : a.oid < b.oid ? -1 : a.oid > b.oid ? 1 : 0;

/** Each operation once, in order. */
function ordered(ops: readonly ReplicaOp[]): ReplicaOp[] {
  const seen = new Set<string>();
  return [...ops].sort(byTime).filter((op) => !seen.has(op.oid) && !!seen.add(op.oid));
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isName = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= 200;

/** A field the operations write, by id: its note key and schema; the title under `TITLE_FIELD`. */
interface Target {
  key: string;
  field: FieldSchema;
}

/** The fields agents write: those whose changes are history (`keyFields`) — not computed, not a relation's far side. */
function targets(fields: readonly FieldSchema[]): Map<string, Target> {
  const out = new Map<string, Target>();
  for (const [key, id] of keyFields(fields)) {
    const field = id === TITLE_FIELD ? TITLE_SCHEMA : fields.find((f) => f.id === id);
    if (field) out.set(id, { key, field });
  }
  return out;
}

/** The value of a field now, as a line of the log would keep it: `rowValues` of that one field. */
const valueNow = (fm: Frontmatter, t: Target, f: string): LogValue =>
  rowValues(fm, new Map([[t.key, f]]))[f] ?? null;

/** Whether two values of a field say the same: as the log compares them, a relation by the rows it leads to. */
const same = (field: FieldSchema, a: LogValue, b: LogValue): boolean =>
  sameLogValue(a, b) || (field.type === 'relation' && sameLinks(a, b));

/** A list field: `add` and `drop` go to it. */
const isList = (field: FieldSchema): boolean =>
  (field.type === 'relation' && field.limit !== 'one') ||
  field.type === 'multi' ||
  field.type === 'tags' ||
  field.many === true;

/** Whether a list item is one value: a link, an option, a tag stand in a list of their own to be checked. */
const asItem = (field: FieldSchema, item: unknown): unknown =>
  field.type === 'relation' || field.type === 'multi' || field.type === 'tags' ? [item] : item;

/**
 * The value a field is written with: what a command stores for it (`storedValue`) — `Bug` for `bug`, a tag without
 * its `#`; an assignee of people as given. A value that does not fit stays as it is (its check refuses it first).
 */
function checked(field: FieldSchema, value: unknown, rowsOf: RowsOf): unknown {
  if (value === null || value === undefined) return null;
  if (field.type === 'select' && field.people) return value;
  if (field.many === true && Array.isArray(value)) return value.map((v) => checked(field, v, rowsOf));
  try {
    return storedValue(field, value, rowsOf);
  } catch {
    return value;
  }
}

/* 
                                                                                                                     
                                                                                                                    
                                                                                                     
 */
export function misfit(field: FieldSchema, value: unknown, rowsOf: RowsOf): SkipWhy | null {
  if (value === undefined || isRecord(value) || !isLogValue(value)) return 'value';
  if ((JSON.stringify(value) ?? '').length > VALUE_MAX) return 'too-large';
  // A field of many links or texts, set as a whole: each of them as the field takes one.
  if (field.many === true && Array.isArray(value)) {
    for (const item of value) {
      const why = misfit(field, item, rowsOf);
      if (why) return why;
    }
    return value.length ? null : 'value';
  }
  if (field.type === 'select' && field.people)
    return value === null || (typeof value === 'string' && value.trim() !== '' && oneLine(value) === value)
      ? null
      : 'value';
  let stored: unknown;
  try {
    stored = storedValue(field, value, rowsOf);
  } catch {
    return 'value';
  }
  return same(field, logValue(stored), logValue(value)) ? null : 'value';
}

/** A comment's text as the comment field takes it. */
const commentMisfit = (text: unknown): SkipWhy | null =>
  typeof text !== 'string' || !text.trim() ? 'value' : text.length > COMMENT_MAX ? 'too-large' : null;

/** Why one step cannot be applied at all, whatever the row holds; `null` — it can. */
function stepMisfit(
  op: ReplicaOp,
  step: PlanStep,
  base: ApplyBase,
  fields: Map<string, Target>,
): SkipWhy | null {
  if (!isRecord(step) || !(STEP_KINDS as readonly unknown[]).includes(step.k)) return 'invalid';
  switch (step.k) {
    case 'new':
      return newMisfit(step, base, fields);
    case 'set': {
      const t = typeof step.f === 'string' ? fields.get(step.f) : undefined;
      if (!t) return 'field';
      if (!('was' in step) || !isLogValue(step.was)) return 'invalid';
      return misfit(t.field, step.now ?? null, base.rowsOf);
    }
    case 'add':
    case 'drop': {
      const t = typeof step.f === 'string' ? fields.get(step.f) : undefined;
      if (!t || !isList(t.field)) return 'field';
      if (!Array.isArray(step.items) || !step.items.length) return 'invalid';
      for (const item of step.items) {
        if (item === null || item === '') return 'value';
        // A link taken away may lead to a row gone since: only its shape is checked.
        if (step.k === 'drop') {
          if (typeof item !== 'string') return 'value';
          continue;
        }
        const why = misfit(t.field, asItem(t.field, item), base.rowsOf);
        if (why) return why;
      }
      return null;
    }
    case 'text':
      if (!(TEXT_HOWS as readonly unknown[]).includes(step.how) || typeof step.text !== 'string')
        return 'invalid';
      if (typeof step.was !== 'string') return 'invalid';
      if (step.how === 'replace' && (typeof step.piece !== 'string' || !step.piece)) return 'invalid';
      return step.text.length > TEXT_MAX ? 'too-large' : null;
    case 'comment': {
      const why = commentMisfit(step.text);
      if (why) return why;
      if (step.kind !== undefined && !(COMMENT_KINDS as readonly unknown[]).includes(step.kind))
        return 'value';
      if (step.thread !== undefined && !isName(step.thread)) return 'invalid';
      if (step.kind === 'verdict') {
        try {
          mayGiveVerdict({ role: op.role, via: 'svc' });
        } catch {
          return 'forbidden';
        }
      }
      return null;
    }
    case 'comment-edit':
      if (!isName(step.id) || !isName(step.first)) return 'invalid';
      return commentMisfit(step.text);
  }
}

/** A new row: a title of one line, values and defaults of fields agents set, a page within the limit, no template. */
function newMisfit(step: NewStep, base: ApplyBase, fields: Map<string, Target>): SkipWhy | null {
  if (typeof step.title !== 'string' || oneLine(step.title) !== step.title) return 'value';
  if (step.title.length > VALUE_MAX) return 'too-large';
  if (!isRecord(step.values) || !isRecord(step.defaults)) return 'invalid';
  if (step.template !== undefined && step.template !== null) return 'invalid';
  if (step.text !== null && typeof step.text !== 'string') return 'invalid';
  if (typeof step.text === 'string' && step.text.length > TEXT_MAX) return 'too-large';
  if (step.n !== undefined && !(Number.isSafeInteger(step.n) && step.n > 0)) return 'invalid';
  for (const [f, value] of [...Object.entries(step.defaults), ...Object.entries(step.values)]) {
    const t = f === TITLE_FIELD ? undefined : fields.get(f);
    if (!t) return 'field';
    const why = misfit(t.field, value, base.rowsOf);
    if (why) return why;
  }
  return null;
}

/** Why the operation as a whole cannot be applied; `null` — its steps go on to the row. */
function opMisfit(
  op: Extract<ReplicaOp, { v: 1 }>,
  base: ApplyBase,
  fields: Map<string, Target>,
): SkipWhy | null {
  if (!isName(op.role) || (op.by !== undefined && !isLineOid(op.by))) return 'invalid';
  if ([READER, 'github'].includes(op.role.trim().toLocaleLowerCase())) return 'forbidden';
  //                                                                                    
  const owner = base.owner;
  if (owner && (op.by === owner.id || sameName(op.role, owner.name) || sameName(op.role, owner.id)))
    return 'forbidden';
  if (!Array.isArray(op.do) || !op.do.length) return 'invalid';
  // A new row is the operation's first step, or not there at all.
  if (op.do.some((s, i) => isRecord(s) && s.k === 'new' && i > 0)) return 'invalid';
  if (op.repeat !== undefined && !isRecord(op.repeat)) return 'invalid';
  for (const step of op.do) {
    const why = stepMisfit(op, step, base, fields);
    if (why) return why;
  }
  return null;
}

// ---------- one row ----------

/* 
                                                                                                              
                                                                                                                        
                                                                                                                     
                                                                                       
 */
interface LogIndex {
  byOid: Map<string, OrderedLine[]>;
  deleted: Set<string>;
  count: number;
}

const logIndexes = new WeakMap<readonly OrderedLine[], LogIndex>();

function logIndex(lines: readonly OrderedLine[]): LogIndex {
  let index = logIndexes.get(lines);
  // A list grows only at its end in place (a line out of order makes a new list): a shorter one is made anew.
  if (!index || index.count > lines.length) {
    index = { byOid: new Map(), deleted: new Set(), count: 0 };
    logIndexes.set(lines, index);
  }
  for (let i = index.count; i < lines.length; i++) {
    const l = lines[i]!;
    const line = l.line;
    if (line.op === 'row.del') index.deleted.add(line.row);
    else if (line.op === 'row.back' || line.op === 'row.new') index.deleted.delete(line.row);
    const oid = 'oid' in line ? line.oid : undefined;
    if (!oid) continue;
    const list = index.byOid.get(oid);
    if (list) list.push(l);
    else index.byOid.set(oid, [l]);
  }
  index.count = lines.length;
  return index;
}

/** Whether a left-for-later operation stands before `op` in its row's order: then `op` waits for it. */
const before = (later: LaterOp, op: ReplicaOp): boolean =>
  later.at === undefined || later.at < op.at || (later.at === op.at && later.oid < op.oid);
const heldByLater = (hold: LaterOp, op: ReplicaOp): boolean =>
  hold.base === undefined ||
  hold.row === undefined ||
  !isLogTime(hold.at) ||
  hold.oid === op.oid ||
  before(hold, op);

/**
 * The operations of one row of one base (each once, any order: they are put in the service's order), on the row as it
 * is now (`null` — no note of that id) → its one write, its lines, what the service is told. Applying the result and
 * calling again with the same operations gives nothing to write: each is found in the log or the discussion, as
 * `opLines` finds an operation's lines. `later` — operations of this row the exchange left for later (`LaterOp`): the
 * ones after them wait.
 */
export function applyRow(
  base: ApplyBase,
  rowId: string,
  now: RowNow | null,
  ops: readonly ReplicaOp[],
  later: readonly LaterOp[] = [],
): RowApply {
  const out: RowApply = { base: base.info.id, row: rowId, write: null, lines: [], acks: [], wait: [] };
  const orderedOps = ordered(ops);
  // Structural support and current execution support differ. Until G7 consumes the dedicated v2 preparation,
  // a v2 head holds before lock skips, log-based again and every subsequent operation of this row.
  const localLater: LaterOp[] = orderedOps.flatMap((op) => {
    const parsed = readOp(op);
    return !parsed || 'later' in parsed || parsed.v === 2
      ? [{ oid: op.oid, base: op.base, row: op.row, at: op.at, why: 'newer' as const }]
      : [];
  });
  const list = orderedOps.filter((op) => {
    if (![...later, ...localLater].some((hold) => heldByLater(hold, op))) return true;
    out.wait.push(op.oid);
    return false;
  });
  if (!list.length) return out;
  const info = base.info;
  //                                                                                                                
  // closed is dropped by the service with its operations.
  if (info.agents !== true) {
    out.wait.push(...list.map((op) => op.oid));
    return out;
  }
  const refusal = baseRefusal(info, 'row-write', newerBase(info, base.fields));
  // Being moved from the prototype, or written by a newer Buba: another time, or another device.
  if (info.migrating || refusal === 'newer-format') {
    out.wait.push(...list.map((op) => op.oid));
    return out;
  }
  // Legacy lock forbids row writes. The owner's protection of the structure leaves rows editable.
  if (refusal) {
    for (const op of list) out.acks.push({ oid: op.oid, skip: [{ why: 'locked' }] });
    return out;
  }
  const fields = targets(base.fields);
  const sight = base.sight;
  let fm: Frontmatter | null = now ? { ...now.fm } : null;
  let body = now?.body ?? '';
  const comments: FileComment[] = [...(now?.comments ?? [])];
  const write: RowWrite = { values: {}, comments: [], edits: [], repeats: [] };
  /** `<role>\n<field>`: a chain of the role's changes of the field that stopped. */
  const stopped = new Set<string>();
  const index = logIndex(base.lines);
  const byOid = index.byOid;
  // Applied before (§8.1): an operation's own lines are in the log, or its comment in the discussion. One that changed
  // nothing left none: it was judged with a later one of its row whose lines are there — a row's operations are
  // applied only in their order, never past one that waits.
  const own = (op: ReplicaOp) =>
    byOid.has(op.oid) || comments.some((c) => c.idem === op.oid) || now?.hasCommentEdit?.(op.oid);
  let applied = -1;
  list.forEach((op, i) => {
    if (own(op)) applied = i;
  });
  /** An operation of the row waits: every one after it waits too. */
  let waiting = false;

  for (const [i, op] of list.entries()) {
    if (i <= applied) {
      const skip = (byOid.get(op.oid) ?? []).flatMap(({ line }) =>
        line.op === 'op.skip' ? [{ ...(line.f ? { f: line.f } : {}), why: line.why }] : [],
      );
      out.acks.push({ oid: op.oid, again: true, ...(skip.length ? { skip } : {}) });
      continue;
    }
    // Of a newer shape, behind one left for later or one that waits: not applied, not confirmed.
    if (waiting || op.v !== PLAN_VERSION || later.some((l) => before(l, op))) {
      waiting = true;
      out.wait.push(op.oid);
      continue;
    }
    // A number no line can hold: nothing written, the service is told.
    if (!isLineOid(op.oid) || op.base !== info.id || op.row !== rowId) {
      out.acks.push({ oid: op.oid, skip: [{ why: 'invalid' }] });
      continue;
    }
    //                                                                                                                   
    if (fm === null && !(isRecord(op.do?.[0]) && op.do[0].k === 'new')) {
      if (!index.deleted.has(rowId)) {
        waiting = true;
        out.wait.push(op.oid);
        continue;
      }
      out.lines.push({ op: 'op.skip', oid: op.oid, row: rowId, why: 'gone' });
      out.acks.push({ oid: op.oid, skip: [{ why: 'gone' }] });
      continue;
    }
    const who = { ...(op.by ? { by: op.by } : {}), via: 'svc' as const, oid: op.oid };
    const role = typeof op.role === 'string' ? op.role.trim().toLocaleLowerCase() : '';
    const misfitWhy = opMisfit(op, base, fields);
    if (misfitWhy) {
      out.lines.push({ op: 'op.skip', oid: op.oid, row: rowId, why: misfitWhy });
      out.acks.push({ oid: op.oid, skip: [{ why: misfitWhy }] });
      // Its changes were not written: the role's later changes of those fields build on nothing.
      for (const step of Array.isArray(op.do) ? op.do : [])
        if (isRecord(step) && step.k === 'set' && typeof step.f === 'string')
          stopped.add(`${role}\n${step.f}`);
      continue;
    }
    const skips: { f?: string; why: string }[] = [];
    const skip = (why: SkipWhy, f?: string) => {
      skips.push({ ...(f ? { f } : {}), why });
      out.lines.push({ op: 'op.skip', oid: op.oid, row: rowId, ...(f ? { f } : {}), why });
    };
    /** The note keys this operation writes, for its lines. */
    const changes: Record<string, unknown> = {};
    const fmBefore: Frontmatter = { ...(fm ?? {}) };
    let textLine = false;
    const beforeOperation = body;
    for (const step of op.do) {
      switch (step.k) {
        case 'new': {
          // A row of this id is there: the operation is confirmed, nothing written (§8, `new`).
          if (fm !== null) break;
          const values: Frontmatter = { [TITLE_KEY]: step.title };
          for (const [f, v] of [...Object.entries(step.defaults), ...Object.entries(step.values)]) {
            const t = fields.get(f)!;
            const value = checked(t.field, v, base.rowsOf);
            if (value !== null) values[t.key] = value;
          }
          fm = { ...values };
          body = step.text ?? '';
          write.create = {
            oid: op.oid,
            title: step.title,
            values,
            text: step.text,
            ...(step.n !== undefined ? { n: step.n } : {}),
          };
          out.lines.push({ op: 'row.new', row: rowId, ...who });
          // Made with its text: the text is the role's too, its own line after the row's, as a command writes it
          //                                                                                               
          if (step.text) textLine = true;
          break;
        }
        case 'set': {
          const t = fields.get(step.f)!;
          const chain = `${role}\n${step.f}`;
          if (stopped.has(chain)) {
            skip('changed', step.f);
            break;
          }
          const held = fm![t.key];
          const value = valueNow(fm!, t, step.f);
          // The value as it went up: links bare, a long one clipped — what the agent's `was` was read from.
          const sent = sight ? logValue(wireForm(held, sight)) : value;
          const meets = (x: LogValue) => same(t.field, value, x) || same(t.field, sent, x);
          const given = sight ? restoreValue(step.now ?? null, valueTexts(held), sight) : (step.now ?? null);
          const next = checked(t.field, given, base.rowsOf);
          // Already what the agent wanted: confirmed, nothing written.
          if (same(t.field, value, logValue(next)) || same(t.field, sent, logValue(step.now ?? null))) break;
          if (!meets(step.was)) {
            stopped.add(chain);
            skip('changed', step.f);
            break;
          }
          changes[t.key] = next;
          fm = put(fm!, t.key, next);
          break;
        }
        case 'add':
        case 'drop': {
          const t = fields.get(step.f)!;
          const had = asList(fm![t.key]);
          const items = step.items.map((item) => {
            const given = sight ? restoreValue(item, valueTexts(had), sight) : item;
            const one = checked(t.field, asItem(t.field, given), base.rowsOf);
            return Array.isArray(one) && Array.isArray(asItem(t.field, given))
              ? ((one[0] as unknown) ?? given)
              : one;
          });
          let list: unknown[];
          if (step.k === 'drop') {
            const gone = new Set([...step.items, ...items].map(itemKey));
            list = had.filter((x) => !gone.has(itemKey(x)));
          } else {
            list = [...had];
            const there = new Set(had.map(itemKey));
            for (const item of items)
              if (!there.has(itemKey(item))) {
                there.add(itemKey(item));
                list.push(item);
              }
          }
          if (list.length === had.length && list.every((x, i) => x === had[i])) break;
          const next = list.length ? list : null;
          changes[t.key] = next;
          fm = put(fm!, t.key, next);
          break;
        }
        case 'text': {
          // The links of the page as the agent read them are put back as the page has them.
          const edit = sight
            ? {
                ...step,
                text: restoreLinks(step.text, [body], sight),
                ...(step.piece !== undefined ? { piece: restoreLinks(step.piece, [body], sight) } : {}),
              }
            : step;
          const edited = editText(body, edit);
          if ('miss' in edited) {
            skip(edited.miss);
            break;
          }
          if (edited.body.length > TEXT_MAX) {
            skip('too-large');
            break;
          }
          if (edited.body === body) break;
          if (!write.text) write.text = { body: edited.body, before: body, preimages: [] };
          write.text.body = body = edited.body;
          textLine = true;
          break;
        }
        case 'comment': {
          const { k: _k, ...rest } = step;
          const add: CommentAdd = {
            ...rest,
            oid: op.oid,
            at: op.at,
            role: op.role,
            ...(op.by ? { by: op.by } : {}),
          };
          write.comments.push(add);
          // As the service shows it until a device writes it: named by the operation's number.
          comments.push({
            id: op.oid,
            text: step.text,
            at: op.at,
            device: SERVICE_DEVICE,
            by: 'agent',
            role: op.role,
            ...(step.kind ? { kind: step.kind } : {}),
            ...(step.thread ? { thread: step.thread } : {}),
            idem: op.oid,
          });
          break;
        }
        case 'comment-edit': {
          const latest = comments.find(
            (c) => (c.first ?? c.id) === step.first || c.id === step.id || c.id === step.first,
          );
          if (!latest) {
            skip('gone');
            break;
          }
          try {
            ownComment({ role: op.role, via: 'svc' }, latest);
          } catch {
            skip('not-author');
            break;
          }
          if (latest.text === step.text) break;
          write.edits.push({
            id: latest.id,
            first: latest.first ?? latest.id,
            text: step.text,
            oid: op.oid,
            role: op.role,
          });
          comments[comments.indexOf(latest)] = { ...latest, text: step.text, edited: op.at };
          break;
        }
      }
    }
    // The lines of its changes, as the store writes them: one per field that changed, with the operation's number.
    if (Object.keys(changes).length && write.create?.oid !== op.oid)
      for (const ch of writeChanges(fmBefore, changes, keyFields(base.fields)))
        out.lines.push({ op: 'row.set', row: rowId, f: ch.f, was: ch.was, now: ch.now, ...who });
    if (textLine && (!write.text || beforeOperation !== body)) {
      out.lines.push({ op: 'row.text', row: rowId, hash: textHash(body), ...who });
      write.text?.preimages.push({ oid: op.oid, body: beforeOperation });
    }
    Object.assign(write.values, changes);
    // A repeating task put into «Done»: its status went back and its due date on — Buba's note of it goes too.
    if (op.repeat && Object.keys(changes).length)
      write.repeats.push({ oid: op.oid, done: String(op.repeat.done), next: String(op.repeat.next) });
    out.acks.push({ oid: op.oid, ...(skips.length ? { skip: skips } : {}) });
  }
  if (write.text && !write.text.preimages.length) delete write.text;
  // A new row's later changes go into the row it starts with: one note, written once.
  if (write.create) {
    Object.assign(write.create.values, write.values);
    for (const [key, value] of Object.entries(write.create.values))
      if (value === null) delete write.create.values[key];
    if (write.text) write.create.text = write.text.body;
    write.values = {};
    delete write.text;
  }
  const empty =
    !write.create &&
    !Object.keys(write.values).length &&
    !write.text &&
    !write.comments.length &&
    !write.edits.length &&
    !write.repeats.length;
  out.write = empty ? null : write;
  return out;
}

/** A note's properties with one key written: `null` takes it away, as a cleared cell does. */
function put(fm: Frontmatter, key: string, value: unknown): Frontmatter {
  const next = { ...fm };
  if (value === null || value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

// ---------- a set of operations ----------

/** Where the operations go: a base by id (`null` — the device has none), a row as it is now. */
export interface ApplyWorld {
  base(id: string): ApplyBase | null;
  row(baseId: string, rowId: string): RowNow | null;
}

/* 
                                                                                                                      
                                                                                                                      
                                                                                                                   
                                                                                                                      
                                           
 */
export function applyOps(
  world: ApplyWorld,
  ops: readonly ReplicaOp[],
  confirmed = false,
  later: readonly LaterOp[] = [],
): ApplyResult {
  const list = ordered(ops);
  if (list.length >= CONFIRM_AT && !confirmed) return { confirm: list.length };
  const groups = new Map<string, ReplicaOp[]>();
  for (const op of list) {
    const key = `${op.base}\n${op.row}`;
    const group = groups.get(key);
    if (group) group.push(op);
    else groups.set(key, [op]);
  }
  const bases = new Map<string, ApplyBase | null>();
  // Rows this set makes, by base: a row of the set may link to one, as a command run after the command that made it
  //                                                                                                               
  //                                                                                                              
  const made = new Map<string, { id: string; title: string }[]>();
  for (const op of list) {
    if (
      later.some(
        (hold) =>
          (hold.base === undefined || hold.base === op.base) &&
          (hold.row === undefined || hold.row === op.row) &&
          heldByLater(hold, op),
      )
    )
      continue;
    for (const step of op.do)
      if (step.k === 'new' && typeof step.title === 'string') {
        const into = made.get(op.base) ?? [];
        if (!into.some((r) => r.id === op.row)) into.push({ id: op.row, title: step.title });
        made.set(op.base, into);
      }
  }
  const baseOf = (id: string): ApplyBase | null => {
    if (bases.has(id)) return bases.get(id)!;
    const found = world.base(id);
    let out: ApplyBase | null = null;
    if (found) {
      const rows = new Map<string, ReturnType<RowsOf>>();
      const rowsOf: RowsOf = (baseId) => {
        let got = rows.get(baseId);
        if (!got) rows.set(baseId, (got = found.rowsOf(baseId)));
        const more = made.get(baseId);
        return more?.length ? [...got, ...more.filter((m) => !got.some((r) => r.id === m.id))] : got;
      };
      out = { ...found, rowsOf };
    }
    bases.set(id, out);
    return out;
  };
  const rows: RowApply[] = [];
  for (const group of groups.values()) {
    const { base: baseId, row: rowId } = group[0]!;
    const base = baseOf(baseId);
    const mine = later.filter(
      (l) => (l.row === undefined || l.row === rowId) && (l.base === undefined || l.base === baseId),
    );
    if (!base) {
      rows.push({
        base: baseId,
        row: rowId,
        write: null,
        lines: [],
        acks: [],
        wait: group.map((op) => op.oid),
      });
      continue;
    }
    rows.push(applyRow(base, rowId, world.row(baseId, rowId), group, mine));
  }
  return { rows };
}
