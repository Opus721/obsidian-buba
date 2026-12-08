//                                                                                                                 
// parts of its log, snapshots of its rows, page texts and comments, the people, confirmations of operations — with the
// agents' operations not yet confirmed laid over it, so an agent sees its own change at once. The order things came in,
// and how many times each came, changes nothing in the state: a value of a field is taken from the snapshot whose time
// of that field is the latest — of two such, the one whose value is the `now` of the last line of the log about the
// field (its note caught up with the line), then the snapshot's time, then the device — the log is a set of lines, a
// confirmation is a fact that only accumulates. The only time of arrival this module knows is `seq`, the number the
// service gives each thing it received, in order: it numbers the feed of changes (`feed.ts`), so a line that came late
// from a phone gets a new number and an agent's mark does not skip it.
//
// No disk, no clock, no `obsidian`, no `node:*`: the service runs it, and the plugin could. Lines of the log this build
// does not know are kept in the part's text as they came and change nothing.
//
//                                                                                                                   
// snapshot is a `WireRow` with its base, a confirmation a `WireAck`, an agent's operation (`ReplicaOp`) the `WireOp` —
// its steps the steps of the operation's plan (`ops/plan.ts`); `arrive.ts` turns a request into these. A change of the
//                                                                                                             
//                                                                                                                 
//
//                                                                                                                     
// its own rows, not the whole state.
import type { BaseInfo } from '../bases/base.ts';
import { noteKey, type FieldSchema } from '../bases/fields.ts';
import { textHash } from '../bases/ids.ts';
import { MILESTONE_FIELD_FORMAT, MILESTONE_STATE_PART } from '../bases/milestone-schema.ts';
import { readMilestoneState, resolveMilestoneState, type MilestoneState } from '../bases/milestone-state.ts';
import { readMilestoneEvidence, type MilestoneRowEvidence } from './milestone-wire.ts';
import { compareLines, type OrderedLine } from '../bases/log/fold.ts';
import {
  isLogTime,
  logValue,
  parseLogLine,
  sameLogValue,
  TITLE_FIELD,
  type LogLine,
  type LogValue,
} from '../bases/log/line.ts';
import { LogLines } from '../bases/log/ordered.ts';
import { parseLink } from '../bases/links.ts';
import type { Person } from '../bases/people.ts';
import { CREATED_KEY, EDITED_KEY, ID_KEY, TITLE_KEY, type Frontmatter } from '../bases/row.ts';
import { asList } from '../bases/values.ts';
import { PLAN_VERSION, STEP_KINDS, type PlanStep, type TextStep } from '../bases/ops/plan.ts';
import { editText } from '../bases/ops/text.ts';
import type { WorldText } from '../bases/ops/world.ts';
import type { FileComment } from '../storage/types.ts';
import { Feed } from './feed.ts';
import { historicalComment } from '../storage/comment-source.ts';
import { exactCanonicalJson } from './canonical.ts';
import { OP_BYTES_MAX } from '../bases/ops/plan.ts';
import {
  commentPrint,
  readOp,
  isWireId,
  type LaterOp,
  type WireAck,
  type WireComment,
  type WireOp,
  type WireRow,
} from './wire.ts';
import { projectAuthorizedV2, type AuthorizedV2, type V2Current, type WireOpV2 } from './op-v2.ts';

// ---------- what devices send ----------

/** Parts of a row snapshot besides its fields: the title (the log's own id for it), the two stamps. */
export const PART_TITLE = TITLE_FIELD;
export const PART_CREATED = '@created';
export const PART_EDITED = '@edited';
/** The page text, the discussion, the mark «deleted»: parts with a time of their own, as a field has. */
export const PART_TEXT = '@text';
export const PART_TALK = '@comments';
export const PART_GONE = '@deleted';

/** The schema of a base as a device read it: `base.json` and its fields; `at` — when (the device's hybrid clock). */
export interface SchemaSent {
  k: 'schema';
  base: string;
  at: string;
  info: BaseInfo;
  fields: FieldSchema[];
  /** Server-side copy of the ORIGINAL ALREADY-PERMITTED wire schema, before lossy parsing. Never uploaded twice. */
  rawWireSchema?: { base: Record<string, unknown>; fields: Record<string, unknown>[] };
}

/**
 * Lines of a part of the base's log (`<device>-<YYYY-MM>-<NNN>.jsonl`) between the device's bytes `from` and `to`, whole
 * lines as the device sent them (`WirePartChunk`). The service keeps the part as it came: a line it does not know is
 * kept and skipped.
 */
export interface LogSent {
  k: 'log';
  base: string;
  part: string;
  from: number;
  to: number;
  text: string;
}

/** A row as a device read it at `at`: its snapshot as it went (`WireRow`), in its base. */
export interface SnapshotSent extends WireRow {
  k: 'snapshot';
  base: string;
}

/** A page's body by its fingerprint, sent when the service does not have it. */
export interface TextSent {
  k: 'text';
  base: string;
  hash: string;
  body: string;
}

/** A comment of a row's discussion as it went (`WireRowComment`): snapshots name it by its fingerprint. */
export interface CommentSent {
  k: 'comment';
  base: string;
  row: string;
  comment: WireComment;
}

/** The vault's people as a device read them at `at`. */
export interface PeopleSent {
  k: 'people';
  at: string;
  list: Person[];
}

/*                                                                                               */
export interface AckSent extends WireAck {
  k: 'ack';
}

/** An agent's operation the service took (made by the service itself, before any device can apply it). */
export interface OpSent {
  k: 'op';
  op: ReplicaOp;
}

export type Sent =
  SchemaSent | LogSent | SnapshotSent | TextSent | CommentSent | PeopleSent | AckSent | OpSent;

/** One thing the service received: its number in the order of arrival, the device it came from (the service's own id for an operation). */
export interface Arrival {
  seq: number;
  dev: string;
  item: Sent;
}

// ---------- an agent's operation ----------

/*                                                                                                 */
export type ReplicaOp = WireOp;

/** The device id a pending comment of the service carries until a device writes it. */
export const SERVICE_DEVICE = 'service';

// ---------- helpers ----------

/** JSON with keys in order: two equal things are one text whatever order their keys came in. */
export function stableText(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableText).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableText(obj[k])}`).join(',')}}`;
}

/** Compares tuples of texts, the first that differs decides. */
function compareTuples(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
}

const isText = (v: unknown, max = 200): v is string => typeof v === 'string' && v !== '' && v.length <= max;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/**
 * What a list item is, to find it in a list: a link by where it leads, anything else by its JSON. The state lays
 * `add` and `drop` with it and the device applies them with it (`apply.ts`).
 */
export const itemKey = (v: unknown): string => {
  const link = parseLink(v);
  return link ? `link:${link.path}` : stableText(v);
};

/** The key an action is skipped by: its field; the text and a new row — the whole operation. */
export function actionKey(act: PlanStep): string {
  switch (act.k) {
    case 'set':
    case 'add':
    case 'drop':
      return act.f;
    default:
      return '*';
  }
}

// ---------- the state ----------

/**
 * A part of a log as it came: its lines so far, how many of the device's bytes they are, how far the text is read,
 * pieces that came after a hole (by the device's offset they start at).
 */
interface Part {
  text: string;
  bytes: number;
  /** The text after the last whole line, not read yet: the next piece ends it. */
  rest: string;
  pending: Map<number, { to: number; text: string }>;
}

/** A snapshot with its text in `stableText`, which orders equal times. */
interface HeldSnapshot {
  dev: string;
  item: SnapshotSent;
  text: string;
}

interface Held<T> {
  dev: string;
  item: T;
  text: string;
}

export interface RowFormatEvidence {
  dev: string;
  at: string;
  formatHeld: boolean | null;
}

interface MilestoneFrame {
  dev: string;
  at: string;
  evidence: MilestoneRowEvidence;
  /** Only actual fields matching the literal owner; no historical ordinary values, body or discussion. */
  ownerTimes: Record<string, string>;
  deletedAt: string;
}

interface LiteralFieldFact {
  tick: string;
  at: string;
  value: LogValue;
  conflict: boolean;
}
// The existing wire schema admits 10,000 fields, plus title/created/edited/deleted row parts.
const LITERAL_FIELD_FACTS_MAX = 10_004;
const literalField = (field: FieldSchema): boolean =>
  !field.archived &&
  !field.rawType &&
  !Object.hasOwn(field, 'unreadVersion') &&
  !Object.hasOwn(field, 'unreadMilestone') &&
  (field.version ?? 1) <= MILESTONE_FIELD_FORMAT;

function milestoneOwnerId(raw: unknown): string | null {
  const values = asList(raw);
  if (values.length !== 1 || typeof values[0] !== 'string' || !/^\[\[[^\]\r\n]+\]\]$/.test(values[0]))
    return null;
  return parseLink(values[0])?.path ?? null;
}

interface BaseData {
  formatEvidence: Map<string, Map<string, RowFormatEvidence>>;
  literalFormatRows: Set<string>;
  literalHistoryHolds: Set<string>;
  /** One maximum part tick per current schema field and peer, only after protected4 was verified. */
  literalFieldFacts: Map<string, Map<string, Map<string, LiteralFieldFact>>>;
  literalAmbiguities: Map<string, Map<string, { at: string; control: boolean; fields: Set<string> }>>;
  milestoneRows: Set<string>;
  milestoneAmbiguities: Map<string, Map<string, string>>;
  milestoneArchives: Map<string, Set<string>>;
  milestoneSnapshots: Map<string, Map<string, MilestoneFrame>>;
  milestoneBodies: Map<string, Map<string, string>>;
  milestoneHistoryHolds: Set<string>;
  milestoneInitials: Map<string, Map<string, MilestoneRowEvidence>>;
  milestoneConflicts: Set<string>;
  formatKnown: Map<string, RowFormatEvidence>;
  formatHolds: Map<string, RowFormatEvidence>;
  schema: Held<SchemaSent> | null;
  parts: Map<string, Part>;
  lines: LogLines;
  /** Lines of a newer build, and lines of the wrong shape: kept in the parts' text, counted, skipped. */
  unknown: number;
  broken: number;
  /** Row id → device → the latest snapshot of that device. */
  rows: Map<string, Map<string, HeldSnapshot>>;
  /*                                                                                                      */
  texts: Map<string, string>;
  comments: Map<string, FileComment>;
  commentRows: Map<string, Set<string>>;
  /** `<row>\n<field>` → the last line of the log that set it: the tie-break of two snapshots of one field time. */
  lastSet: Map<string, OrderedLine>;
  /* 
                                                                                                                   
                                                                                                              
   */
  lastGone: Map<string, OrderedLine>;
  /** Rows the service's operations name. */
  opRows: Set<string>;
  /** Operations its lines and confirmations named: their marks and skips go with the base. */
  oids: Set<string>;
  /*                                                                      */
  views: Map<string, RowView | null>;
}

/** A row as the state gives it: its values as its note would hold them, the page, the discussion. */
export interface RowView {
  id: string;
  title: string;
  fm: Frontmatter;
  deleted: boolean;
  text: WorldText;
  comments: FileComment[];
  /** The operations laid over the row (not confirmed yet), by number. */
  pending: string[];
}

const validTime = (t: unknown): string => (isLogTime(t) ? t : '');

/** Which of two snapshots is later by the snapshot's own time, the device, the text. */
const laterSnapshot = (a: HeldSnapshot, b: HeldSnapshot): boolean =>
  compareTuples([a.item.at, a.dev, a.text], [b.item.at, b.dev, b.text]) > 0;

/* 
                                                                                                                       
                                                                                                                    
                                                                   
 */
function pick(
  snaps: ReadonlyMap<string, HeldSnapshot>,
  part: string,
  line?: OrderedLine,
): HeldSnapshot | null {
  let best: HeldSnapshot | null = null;
  let bestTime = '';
  let bestMeets = false;
  const meets = (s: HeldSnapshot): boolean => {
    if (!line || line.line.op !== 'row.set') return false;
    return sameLogValue(logValue(s.item.values[part]), line.line.now);
  };
  for (const s of snaps.values()) {
    const time = validTime(s.item.times[part]);
    if (!best || time > bestTime) {
      best = s;
      bestTime = time;
      bestMeets = meets(s);
      continue;
    }
    if (time < bestTime) continue;
    const m = meets(s);
    if ((m && !bestMeets) || (m === bestMeets && laterSnapshot(s, best))) {
      best = s;
      bestMeets = m;
    }
  }
  return best;
}

/** The later of two held things by their time, device and text: the order they came in does not matter. */
function laterHeld<T extends { at: string }>(a: Held<T> | null, b: Held<T>): Held<T> {
  if (!a) return b;
  return compareTuples([b.item.at, b.dev, b.text], [a.item.at, a.dev, a.text]) > 0 ? b : a;
}

export interface ReplicaV2Ports {
  /** Fresh current authorization; absence holds the whole operation and every successor of its row. */
  authorization?(op: WireOpV2): { permit: AuthorizedV2; current: V2Current } | null;
  /** G7 durable completion proof, not a generic oid/log match. */
  completed?(op: WireOpV2): boolean;
}

export class Replica {
  #v2: ReplicaV2Ports;
  readonly #heldOps = new Map<string, { raw: unknown; later: LaterOp }>();
  #replayFault = false;
  readonly #opIdentities = new Map<string, { text: string | null }>();
  constructor(v2: ReplicaV2Ports = {}) {
    this.#v2 = v2;
  }
  /** Authorization/completion caches are device/service-local, reconstructed after replay, never persisted grants. */
  setV2Ports(ports: ReplicaV2Ports): void {
    this.#v2 = ports;
    this.invalidateV2();
  }
  invalidateV2(): void {
    for (const base of this.#bases.values()) base.views.clear();
    this.#index.clear();
    this.#waiting = null;
  }
  /** Persisted malformed scope/order forbids serving/enqueueing until its record is repaired. */
  get operationReplayFault(): boolean {
    return this.#replayFault;
  }
  heldOperations(): readonly unknown[] {
    return structuredClone([...this.#heldOps.values()].map((entry) => entry.raw));
  }
  operationBarrier(base: string, row: string, at: string, oid: string): boolean {
    return (
      this.#replayFault ||
      [...this.#heldOps.values()].some(
        ({ later }) =>
          later.base === base &&
          later.row === row &&
          (!later.at || later.at < at || (later.at === at && later.oid <= oid)),
      )
    );
  }

  readonly feed = new Feed();
  readonly #bases = new Map<string, BaseData>();
  #people: Held<PeopleSent> | null = null;
  /** Operations by number, in the order the service took them. */
  readonly #ops = new Map<string, ReplicaOp>();
  /** `<base>\n<row>` → numbers of its operations. */
  readonly #rowOps = new Map<string, string[]>();
  /** Operation → device → the latest time it said it applied it (a confirmation, a line with its number). */
  readonly #marks = new Map<string, Map<string, string>>();
  /** Operation → skipped action keys (`actionKey`, `*` — all) → why. */
  readonly #skips = new Map<string, Map<string, string>>();
  /** Row id → its base, worked out when asked and forgotten when something about the row arrives. */
  readonly #index = new Map<string, string | null>();
  #last = 0;
  /* 
                                                                                                                  
                                                                                                                       
   */
  #waiting: ReplicaOp[] | null = null;
  /** Things refused for their shape: counted, nothing of them kept. */
  refused = 0;

  /** The number of the last thing received. */
  get last(): number {
    return this.#last;
  }

  #base(id: string): BaseData {
    let data = this.#bases.get(id);
    if (!data)
      this.#bases.set(
        id,
        (data = {
          schema: null,
          formatEvidence: new Map(),
          literalFormatRows: new Set(),
          literalHistoryHolds: new Set(),
          literalFieldFacts: new Map(),
          literalAmbiguities: new Map(),
          milestoneRows: new Set(),
          milestoneAmbiguities: new Map(),
          milestoneArchives: new Map(),
          milestoneSnapshots: new Map(),
          milestoneBodies: new Map(),
          milestoneHistoryHolds: new Set(),
          milestoneInitials: new Map(),
          milestoneConflicts: new Set(),
          formatKnown: new Map(),
          formatHolds: new Map(),
          parts: new Map(),
          lines: new LogLines(),
          unknown: 0,
          broken: 0,
          rows: new Map(),
          texts: new Map(),
          comments: new Map(),
          commentRows: new Map(),
          lastSet: new Map(),
          lastGone: new Map(),
          opRows: new Set(),
          oids: new Set(),
          views: new Map(),
        }),
      );
    return data;
  }

  /** Something about a row arrived: its view is made again when read. */
  #touch(baseId: string, rowId: string): void {
    this.#bases.get(baseId)?.views.delete(rowId);
    this.#index.delete(rowId);
  }

  /** Something about the whole base arrived (its schema, a page text): every view of it is made again. */
  #touchBase(baseId: string): void {
    const data = this.#bases.get(baseId);
    if (data) data.views = new Map();
    this.#index.clear();
  }

  /** Something about an operation arrived: the row it lies over. */
  #touchOp(oid: string): void {
    const op = this.#ops.get(oid);
    if (op) this.#touch(op.base, op.row);
  }

  /**
   * Takes one thing that arrived. `seq` grows with every call: the service numbers what it receives in order. A
   * repeat of a thing already here changes nothing but, maybe, nothing at all.
   */
  receive(arrival: Arrival): void {
    const { seq, dev, item } = arrival;
    if (!Number.isSafeInteger(seq) || seq <= this.#last) throw new Error(`seq ${seq} after ${this.#last}`);
    this.#last = seq;
    if (!isRecord(item) || !isText(dev)) {
      this.refused++;
      return;
    }
    switch (item.k) {
      case 'schema':
        return this.#schema(dev, item);
      case 'log':
        return this.#log(seq, item);
      case 'snapshot':
        return this.#snapshot(dev, item);
      case 'text':
        return this.#text(item);
      case 'comment':
        return this.#comment(seq, item);
      case 'people':
        return this.#peopleSent(dev, item);
      case 'ack':
        return this.#ack(seq, dev, item);
      case 'op':
        return this.#op(seq, item.op);
      default:
        this.refused++;
    }
  }

  #schema(dev: string, item: SchemaSent): void {
    if (!isText(item.base) || !isLogTime(item.at) || !isRecord(item.info) || !Array.isArray(item.fields)) {
      this.refused++;
      return;
    }
    if (item.info.id !== item.base) {
      this.refused++;
      return;
    }
    const data = this.#base(item.base);
    data.schema = laterHeld(data.schema, { dev, item, text: stableText(item) });
    // Schema and row packets can arrive in either order. Hydrate only currently accepted protected frames;
    // a discarded/held/unknown predecessor is not revived, and no new physical observation is fabricated.
    for (const row of data.rows.keys())
      for (const frame of this.#milestoneFrames(data, row, true))
        if (frame.snapshot?.item.rowFormat === 4 && frame.snapshot.item.formatHeld === false)
          this.#rememberLiteralFields(data, frame.dev, frame.snapshot.item);
    this.#touchBase(item.base);
  }

  #log(seq: number, item: LogSent): void {
    if (
      !isText(item.base) ||
      !isText(item.part) ||
      typeof item.text !== 'string' ||
      !isCount(item.from) ||
      !isCount(item.to) ||
      item.to <= item.from
    ) {
      this.refused++;
      return;
    }
    const data = this.#base(item.base);
    let part = data.parts.get(item.part);
    if (!part) data.parts.set(item.part, (part = { text: '', bytes: 0, rest: '', pending: new Map() }));
    const had = part.pending.get(item.from);
    // A part has one writer and only grows: two pieces from one place are one, the longer kept.
    if (
      had === undefined ||
      item.to > had.to ||
      (item.to === had.to && compareTuples([item.text], [had.text]) > 0)
    )
      part.pending.set(item.from, { to: item.to, text: item.text });
    // Join every piece that now meets the end; a piece after a hole waits for it. The offsets are the device's: a piece
    // from inside what is held is never cut — the device sends again from the end.
    let added = '';
    for (let joined = true; joined;) {
      joined = false;
      for (const [from, piece] of part.pending) {
        if (from > part.bytes) continue;
        part.pending.delete(from);
        joined = true;
        if (from < part.bytes) continue;
        part.text += piece.text;
        added += piece.text;
        part.bytes = piece.to;
      }
    }
    // Whole lines only: the last one may not have come to its end yet. Only the new text is searched and cut, never
    //                                                                                                           
    //                                                           
    const fresh = part.rest + added;
    const end = fresh.lastIndexOf('\n');
    if (end < 0) {
      part.rest = fresh;
      return;
    }
    const lines: LogLine[] = [];
    for (const text of fresh.slice(0, end).split('\n')) {
      if (!text.trim()) continue;
      const parsed = parseLogLine(text);
      if (parsed.kind === 'line') lines.push(parsed.line);
      else {
        data[parsed.kind]++;
        // Future/broken protected history is a scoped denial, never an old-state grant. Read only the
        // routing keys; do not interpret unknown versions as an ordinary known event.
        try {
          const raw: unknown = JSON.parse(text);
          if (isRecord(raw) && isText(raw.row)) data.literalHistoryHolds.add(raw.row);
          if (isRecord(raw) && isText(raw.row) && raw.f === MILESTONE_STATE_PART) {
            data.milestoneRows.add(raw.row);
            data.milestoneHistoryHolds.add(raw.row);
            this.#touch(item.base, raw.row);
          }
        } catch {
          // No trustworthy routing keys in malformed JSON.
        }
      }
    }
    part.rest = fresh.slice(end + 1);
    this.#lines(seq, item.base, data, data.lines.add(lines));
  }

  /** New lines of a base's log: what they confirm, the last value of each field, the feed. */
  #lines(seq: number, base: string, data: BaseData, fresh: readonly OrderedLine[]): void {
    for (const ordered of fresh) {
      const { line, text } = ordered;
      if ('row' in line && typeof line.row === 'string') this.#touch(base, line.row);
      if (line.op === 'row.set') {
        const key = `${line.row}\n${line.f}`;
        const had = data.lastSet.get(key);
        if (!had || compareLines(had, ordered) < 0) data.lastSet.set(key, ordered);
      }
      if (line.op === 'row.del' || line.op === 'row.back') {
        const had = data.lastGone.get(line.row);
        if (!had || compareLines(had, ordered) < 0) data.lastGone.set(line.row, ordered);
      }
      if (line.op === 'op.skip') {
        data.oids.add(line.oid);
        this.#skip(line.oid, line.f ?? '*', line.why);
        this.#mark(line.oid, line.dev, line.at);
        this.feed.add(seq, `skip:${line.oid}:${line.f ?? '*'}`, {
          kind: 'skip',
          base,
          row: line.row,
          oid: line.oid,
          ...(line.f ? { f: line.f } : {}),
          why: line.why,
          at: line.at,
          dev: line.dev,
        });
        continue;
      }
      const oid = 'oid' in line ? line.oid : undefined;
      if (oid) {
        data.oids.add(oid);
        this.#mark(oid, line.dev, line.at);
      }
      //                                                                                                           
      const moved = line.op === 'num.moved';
      if (!('row' in line) || (!line.op.startsWith('row.') && !moved) || line.op === 'row.repair') continue;
      // A change an operation of the service made is in the feed already, under the operation.
      if (oid && this.#ops.has(oid)) continue;
      //                                                                                                            
      this.feed.add(seq, `line:${textHash(text)}`, { kind: 'line', base, row: line.row, line });
    }
  }

  #mark(oid: string, dev: string, at: string): void {
    if (this.#waiting && this.#ops.has(oid) && !this.confirmed(oid)) this.#waiting = null;
    let marks = this.#marks.get(oid);
    if (!marks) this.#marks.set(oid, (marks = new Map<string, string>()));
    const had = marks.get(dev);
    if (had === undefined || at > had) marks.set(dev, at);
    this.#touchOp(oid);
  }

  #skip(oid: string, key: string, why: string): void {
    if (this.#waiting && this.#ops.has(oid) && !this.confirmed(oid)) this.#waiting = null;
    let skips = this.#skips.get(oid);
    if (!skips) this.#skips.set(oid, (skips = new Map<string, string>()));
    const had = skips.get(key);
    // Two devices may give two reasons: the first in order of text, whatever came first.
    if (had === undefined || why < had) skips.set(key, why);
    this.#touchOp(oid);
  }

  #rememberLiteralFields(data: BaseData, dev: string, item: SnapshotSent): void {
    if (
      data.literalHistoryHolds.has(item.row) ||
      !((item.rowFormat === 4 && item.formatHeld === false) || data.literalFieldFacts.has(item.row))
    )
      return;
    // Before the schema arrives these are denial facts only, not authorization. Retain compact part maxima
    // rather than losing them with an older whole-frame observation; schema hydration narrows them to its fields.
    const fields = data.schema
      ? new Set(data.schema.item.fields.filter(literalField).map((field) => field.id))
      : new Set(
          [...Object.keys(item.values), ...Object.keys(item.times)].filter(
            (field) => field !== PART_TEXT && field !== PART_TALK,
          ),
        );
    if (!data.schema)
      for (const peer of data.literalFieldFacts.get(item.row)?.values() ?? [])
        for (const field of peer.keys()) fields.add(field);
    fields.add(TITLE_FIELD);
    fields.add(PART_GONE);
    if (fields.size > LITERAL_FIELD_FACTS_MAX) {
      data.literalHistoryHolds.add(item.row);
      return;
    }
    let peers = data.literalFieldFacts.get(item.row);
    const initialize = !peers;
    if (!peers)
      data.literalFieldFacts.set(item.row, (peers = new Map<string, Map<string, LiteralFieldFact>>()));
    const observations = peers;
    const remember = (peer: string, snapshot: SnapshotSent) => {
      let facts = observations.get(peer);
      if (!facts) observations.set(peer, (facts = new Map<string, LiteralFieldFact>()));
      for (const field of facts.keys()) if (!fields.has(field)) facts.delete(field);
      for (const field of fields) {
        const tick = validTime(snapshot.times[field]);
        const value = field === PART_GONE ? !!snapshot.deleted : (snapshot.values[field] ?? null);
        const before = facts.get(field);
        const conflict = !!before && before.at === snapshot.at && !sameLogValue(before.value, value);
        if (
          !before ||
          compareTuples(
            [tick, snapshot.at, stableText(value)],
            [before.tick, before.at, stableText(before.value)],
          ) > 0
        )
          facts.set(field, {
            tick,
            at: snapshot.at,
            value: structuredClone(value),
            conflict: conflict || (!!before?.conflict && before.at === snapshot.at),
          });
        else if (conflict) before.conflict = true;
      }
    };
    if (initialize)
      for (const frame of this.#milestoneFrames(data, item.row, true))
        if (frame.snapshot) remember(frame.dev, frame.snapshot.item);
    remember(dev, item);
  }

  #snapshot(dev: string, item: SnapshotSent): void {
    if (
      !isText(item.base) ||
      !isText(item.row) ||
      !isLogTime(item.at) ||
      !isRecord(item.values) ||
      !isRecord(item.times) ||
      !isRecord(item.text) ||
      typeof item.text.hash !== 'string' ||
      typeof item.text.length !== 'number' ||
      !Array.isArray(item.talk)
    ) {
      this.refused++;
      return;
    }
    const data = this.#base(item.base);
    if (Object.hasOwn(item, 'rowFormat')) data.literalFormatRows.add(item.row);
    if (Object.hasOwn(item, 'milestone')) data.milestoneRows.add(item.row);
    const parsedMilestone = readMilestoneEvidence(item.milestone, item.row);
    if (item.formatHeld === false && parsedMilestone?.archived) {
      let archives = data.milestoneArchives.get(item.row);
      if (!archives) data.milestoneArchives.set(item.row, (archives = new Set()));
      archives.add(parsedMilestone.revision);
    }
    if (data.milestoneRows.has(item.row) || data.literalFormatRows.has(item.row)) {
      const previous = data.rows.get(item.row)?.get(dev);
      if (previous && item.at === previous.item.at && stableText(item) !== previous.text) {
        let peers = data.milestoneAmbiguities.get(item.row);
        if (!peers) data.milestoneAmbiguities.set(item.row, (peers = new Map<string, string>()));
        if (!peers.get(dev) || peers.get(dev)! < item.at) peers.set(dev, item.at);
        if (data.literalFormatRows.has(item.row)) {
          let conflicts = data.literalAmbiguities.get(item.row);
          if (!conflicts)
            data.literalAmbiguities.set(
              item.row,
              (conflicts = new Map<string, { at: string; control: boolean; fields: Set<string> }>()),
            );
          let conflict = conflicts.get(dev);
          if (!conflict || conflict.at < item.at) {
            conflict = { at: item.at, control: false, fields: new Set<string>() };
            conflicts.set(dev, conflict);
          }
          if (conflict.at === item.at) {
            conflict.control ||=
              previous.item.rowFormat !== item.rowFormat ||
              previous.item.formatHeld !== item.formatHeld ||
              !!previous.item.deleted !== !!item.deleted;
            const fields = new Set([
              ...Object.keys(previous.item.values),
              ...Object.keys(item.values),
              ...Object.keys(previous.item.times),
              ...Object.keys(item.times),
            ]);
            for (const field of fields)
              if (
                field !== PART_TEXT &&
                field !== PART_TALK &&
                (validTime(previous.item.times[field]) !== validTime(item.times[field]) ||
                  !sameLogValue(previous.item.values[field] ?? null, item.values[field] ?? null))
              )
                conflict.fields.add(field);
            if (conflict.fields.size > LITERAL_FIELD_FACTS_MAX) {
              data.literalHistoryHolds.add(item.row);
              conflict.fields.clear();
            }
          }
        }
      }
    }
    let evidence = data.formatEvidence.get(item.row);
    if (!evidence) data.formatEvidence.set(item.row, (evidence = new Map<string, RowFormatEvidence>()));
    const candidate: RowFormatEvidence = {
      dev,
      at: item.at,
      formatHeld: typeof item.formatHeld === 'boolean' ? item.formatHeld : null,
    };
    // Unknown observations do not refute a known hold. Keep the latest explicit decision separately,
    // with denial winning equal times, so arbitrary replay order gives the same result.
    const scope = JSON.stringify([item.row, dev]);
    const known = data.formatKnown.get(scope);
    if (
      candidate.formatHeld !== null &&
      (!known ||
        candidate.at > known.at ||
        (candidate.at === known.at && candidate.formatHeld === true && known.formatHeld === false))
    ) {
      data.formatKnown.set(scope, candidate);
      if (candidate.formatHeld) data.formatHolds.set(scope, candidate);
      else data.formatHolds.delete(scope);
    }
    const previous = evidence.get(dev);
    const severity = (value: boolean | null) => (value === true ? 2 : value === null ? 1 : 0);
    if (
      !previous ||
      candidate.at > previous.at ||
      (candidate.at === previous.at && severity(candidate.formatHeld) > severity(previous.formatHeld))
    )
      evidence.set(dev, candidate);
    // Explicit held/unknown evidence is control only; never erase prior authoritative values/comments with it.
    if (Object.hasOwn(item, 'formatHeld') && item.formatHeld !== false) {
      this.#touch(item.base, item.row);
      return;
    }
    let snaps = data.rows.get(item.row);
    if (!snaps) data.rows.set(item.row, (snaps = new Map<string, HeldSnapshot>()));
    const held: HeldSnapshot = { dev, item, text: stableText(item) };
    this.#rememberLiteralFields(data, dev, item);
    if (parsedMilestone && item.formatHeld === false && !item.deleted) {
      if (parsedMilestone.initial) {
        let initials = data.milestoneInitials.get(item.row);
        if (!initials)
          data.milestoneInitials.set(item.row, (initials = new Map<string, MilestoneRowEvidence>()));
        const previous = initials.get(parsedMilestone.revision);
        if (!previous || stableText(parsedMilestone) < stableText(previous))
          initials.set(parsedMilestone.revision, parsedMilestone);
      }
      let revisions = data.milestoneSnapshots.get(item.row);
      if (!revisions) data.milestoneSnapshots.set(item.row, (revisions = new Map<string, MilestoneFrame>()));
      let bodies = data.milestoneBodies.get(item.row);
      if (!bodies) data.milestoneBodies.set(item.row, (bodies = new Map<string, string>()));
      const body = stableText([parsedMilestone.owner, parsedMilestone.archived]);
      const previousBody = bodies.get(parsedMilestone.revision);
      if (previousBody !== undefined && previousBody !== body) data.milestoneConflicts.add(item.row);
      if (previousBody === undefined || body < previousBody) bodies.set(parsedMilestone.revision, body);
      const ownerTimes: Record<string, string> = {};
      for (const [field, value] of Object.entries(item.values))
        if (milestoneOwnerId(value) === parsedMilestone.owner.rowId)
          ownerTimes[field] = validTime(item.times[field]);
      const frame: MilestoneFrame = {
        dev,
        at: item.at,
        evidence: parsedMilestone,
        ownerTimes,
        deletedAt: validTime(item.times[PART_GONE]),
      };
      const key = stableText([dev, parsedMilestone.revision]);
      const previous = revisions.get(key);
      if (!previous || compareTuples([frame.at, stableText(frame)], [previous.at, stableText(previous)]) > 0)
        revisions.set(key, frame);
    }
    const had = snaps.get(dev);
    if (!had || compareTuples([item.at, held.text], [had.item.at, had.text]) > 0) snaps.set(dev, held);
    this.#touch(item.base, item.row);
  }

  #text(item: TextSent): void {
    // `hash` is of the text in the device's file and `body` the text as it went, its links bare (`wireText`): the two
    // differ whenever a link was rewritten, so the body cannot be checked against the fingerprint here.
    if (
      !isText(item.base) ||
      typeof item.body !== 'string' ||
      typeof item.hash !== 'string' ||
      !/^[0-9a-z]{1,32}$/.test(item.hash)
    ) {
      this.refused++;
      return;
    }
    const data = this.#base(item.base);
    if (data.texts.has(item.hash)) return;
    data.texts.set(item.hash, item.body);
    this.#touchBase(item.base);
  }

  /** A comment by its fingerprint; seen for the first time, it is news, whichever device brought it. */
  #comment(seq: number, item: CommentSent): void {
    const comment = item.comment;
    if (!isText(item.base) || !isText(item.row) || !isRecord(comment) || !isText(comment.id)) {
      this.refused++;
      return;
    }
    const data = this.#base(item.base);
    const print = commentPrint(comment);
    if (!data.comments.has(print)) data.comments.set(print, comment as FileComment);
    let rowPrints = data.commentRows.get(item.row);
    if (!rowPrints) data.commentRows.set(item.row, (rowPrints = new Set()));
    rowPrints.add(print);
    this.#touch(item.base, item.row);
    const own = comment.idem ? this.#commentAction(comment.idem) : -1;
    const key = own >= 0 ? `op:${comment.idem}:${own}` : `comment:${item.base}:${comment.id}`;
    this.feed.add(seq, key, {
      kind: 'comment',
      base: item.base,
      row: item.row,
      comment: comment as FileComment,
    });
  }

  /** The place of the comment in the operation `oid` the service took; -1 — none. */
  #commentAction(oid: string): number {
    const op = this.#ops.get(oid);
    return op ? op.do.findIndex((a) => a.k === 'comment') : -1;
  }

  #peopleSent(dev: string, item: PeopleSent): void {
    if (!isLogTime(item.at) || !Array.isArray(item.list)) {
      this.refused++;
      return;
    }
    this.#people = laterHeld(this.#people, { dev, item, text: stableText(item) });
  }

  #ack(seq: number, dev: string, item: AckSent): void {
    if (!isText(item.oid) || !isText(item.base) || !isText(item.row) || !isLogTime(item.at)) {
      this.refused++;
      return;
    }
    this.#base(item.base).oids.add(item.oid);
    this.#mark(item.oid, dev, item.at);
    this.#touch(item.base, item.row);
    for (const skip of Array.isArray(item.skip) ? item.skip : []) {
      if (!isRecord(skip) || !isText(skip.why)) continue;
      const f = isText(skip.f) ? skip.f : undefined;
      this.#skip(item.oid, f ?? '*', skip.why);
      this.feed.add(seq, `skip:${item.oid}:${f ?? '*'}`, {
        kind: 'skip',
        base: item.base,
        row: item.row,
        oid: item.oid,
        ...(f ? { f } : {}),
        why: skip.why,
        at: item.at,
        dev,
      });
    }
  }

  #op(seq: number, raw: ReplicaOp): void {
    const parsed = readOp(raw);
    if (isRecord(raw) && isWireId(raw.oid)) {
      const identity = {
        text: exactCanonicalJson(raw, OP_BYTES_MAX),
      };
      const prior = this.#opIdentities.get(raw.oid);
      if (prior && (prior.text === null || identity.text === null || prior.text !== identity.text)) {
        this.#replayFault = true;
        this.invalidateV2();
        this.refused++;
        return;
      }
      if (!prior) this.#opIdentities.set(raw.oid, identity);
    }
    if (!parsed || 'later' in parsed) {
      const later = parsed && 'later' in parsed ? parsed.later : null;
      if (!later || !isWireId(later.base) || !isWireId(later.row) || !isLogTime(later.at)) {
        this.#replayFault = true;
      } else {
        const prior = this.#heldOps.get(later.oid);
        if (prior && stableText(prior.raw) !== stableText(raw)) this.#replayFault = true;
        else this.#heldOps.set(later.oid, { raw: structuredClone(raw), later });
        this.#touch(later.base, later.row);
      }
      this.#waiting = null;
      this.refused++;
      return;
    }
    const op = parsed;
    const existing = this.#ops.get(op.oid);
    if (existing) {
      if ((op.v === 2 || existing.v === 2) && stableText(existing) !== stableText(op)) {
        this.#heldOps.set(op.oid, {
          raw: structuredClone(raw),
          later: { oid: op.oid, base: op.base, row: op.row, at: op.at, why: 'shape' },
        });
        this.#replayFault = true;
        this.invalidateV2();
      }
      return;
    }
    this.#ops.set(op.oid, op);
    if (op.v === 2) this.#waiting = null;
    if (this.#waiting && !this.confirmed(op.oid)) {
      const last = this.#waiting[this.#waiting.length - 1];
      if (!last || compareTuples([last.at, last.oid], [op.at, op.oid]) < 0) this.#waiting.push(op);
      else this.#waiting = null;
    }
    const key = `${op.base}\n${op.row}`;
    this.#rowOps.set(key, [...(this.#rowOps.get(key) ?? []), op.oid]);
    this.#base(op.base).opRows.add(op.row);
    this.#touch(op.base, op.row);
    op.do.forEach((act, i) => {
      if (!isRecord(act) || (op.v === 1 && !(STEP_KINDS as readonly string[]).includes(act.k))) return;
      this.feed.add(seq, `op:${op.oid}:${i}`, { kind: 'op', base: op.base, row: op.row, op, act: i });
    });
  }

  /* 
                                                                                                                    
                                                                                                                    
               
   */
  drop(baseId: string): void {
    const data = this.#bases.get(baseId);
    this.#bases.delete(baseId);
    for (const [oid, held] of this.#heldOps) if (held.later.base === baseId) this.#heldOps.delete(oid);
    const oids = new Set(data?.oids ?? []);
    for (const [key, list] of this.#rowOps)
      if (key.startsWith(`${baseId}\n`)) {
        for (const oid of list) {
          this.#ops.delete(oid);
          oids.add(oid);
        }
        this.#rowOps.delete(key);
      }
    for (const oid of oids) {
      this.#marks.delete(oid);
      this.#skips.delete(oid);
      this.#opIdentities.delete(oid);
    }
    this.feed.drop(baseId);
    this.#index.clear();
    this.#waiting = null;
  }

  // ---------- reading ----------

  /** The bases whose schema came, by id. */
  bases(): BaseInfo[] {
    return [...this.#bases.entries()]
      .filter(([, d]) => d.schema)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, d]) => d.schema!.item.info);
  }

  /** One received base schema, without sorting or enumerating unrelated bases. */
  baseInfo(baseId: string): BaseInfo | null {
    return this.#bases.get(baseId)?.schema?.item.info ?? null;
  }

  fields(baseId: string): readonly FieldSchema[] {
    return this.#bases.get(baseId)?.schema?.item.fields ?? [];
  }

  /** Original received wire evidence only; absence must never fall back to reserialized UI schemas. */
  originalWireSchema(baseId: string): NonNullable<SchemaSent['rawWireSchema']> | null {
    const original = this.#bases.get(baseId)?.schema?.item.rawWireSchema;
    return original ? structuredClone(original) : null;
  }
  schemaEvidence(baseId: string): SchemaSent | null {
    const schema = this.#bases.get(baseId)?.schema?.item;
    return schema ? structuredClone(schema) : null;
  }
  /** Exactly the native field selector, including lastSet tie breaking and explicit unknown anchor. */
  statusSnapshot(baseId: string, rowId: string, fieldId: string): SnapshotSent | null {
    const data = this.#bases.get(baseId),
      snaps = data?.rows.get(rowId);
    if (!data || !snaps) return null;
    const selected = pick(snaps, fieldId, data.lastSet.get(`${rowId}\n${fieldId}`));
    return selected ? structuredClone(selected.item) : null;
  }

  /** Read-only raw provenance for the journal-only GitHub witness; never an optimistic row projection. */
  statusSnapshotEvidence(baseId: string, rowId: string, fieldId: string) {
    const data = this.#bases.get(baseId),
      snaps = data?.rows.get(rowId);
    if (!data || !snaps) return null;
    const selected = pick(snaps, fieldId, data.lastSet.get(`${rowId}\n${fieldId}`));
    if (!selected) return null;
    return structuredClone({
      complete: ![...data.parts.values()].some((part) => part.rest || part.pending.size),
      selected: { dev: selected.dev, snapshot: selected.item },
      peers: [...snaps.values()].map((held) => ({ dev: held.dev, snapshot: held.item })),
    });
  }

  /** Actual latest held snapshots are reused; ordinary rows gain no duplicated value/time payload. */
  #milestoneFrames(
    data: BaseData,
    rowId: string,
    authFieldsOnly = false,
  ): { dev: string; at: string; snapshot: HeldSnapshot | null }[] {
    const snapshots = data.rows.get(rowId);
    const controls = data.formatEvidence.get(rowId);
    const peers = new Set([...(snapshots?.keys() ?? []), ...(controls?.keys() ?? [])]);
    return [...peers].map((dev) => {
      const snapshot = snapshots?.get(dev),
        control = controls?.get(dev);
      const at =
        control && (!snapshot || control.at >= snapshot.item.at) ? control.at : (snapshot?.item.at ?? '');
      const held =
        !snapshot ||
        (control && control.at >= snapshot.item.at && control.formatHeld !== false) ||
        (!authFieldsOnly && data.milestoneAmbiguities.get(rowId)?.get(dev) === at)
          ? null
          : snapshot;
      return { dev, at, snapshot: held };
    });
  }
  /** Known committed ownership/lifecycle facts must be covered by this exact proof source, not a later wall clock. */
  milestoneEvidence(baseId: string, rowId: string): MilestoneRowEvidence | null {
    const data = this.#bases.get(baseId),
      snapshots = data?.rows.get(rowId);
    if (
      !data ||
      !data.milestoneRows.has(rowId) ||
      data.milestoneConflicts.has(rowId) ||
      data.milestoneHistoryHolds.has(rowId) ||
      data.formatHolds.size ||
      !snapshots ||
      goneOf(pick(snapshots, PART_GONE), data.lastGone.get(rowId))
    )
      return null;
    const frames = this.#milestoneFrames(data, rowId);
    const latest = frames.reduce((at, frame) => (frame.at > at ? frame.at : at), '');
    // Explicit newest unknown/held observations retain their barrier. A known old revision, however,
    // cannot replace a proven causal descendant just by acquiring a later wall clock.
    for (const frame of frames.filter((frame) => frame.at === latest))
      if (!frame.snapshot || !readMilestoneEvidence(frame.snapshot.item.milestone, rowId)) return null;
    const observed = [...(data.milestoneSnapshots.get(rowId)?.values() ?? [])];
    const catalog = data.schema?.item.info.milestoneCatalog;
    const ownerField = catalog?.ownerField;
    if (!catalog || !ownerField) return null;
    const changes = data.lines
      .row(rowId)
      .filter(({ line }) => (line.op === 'row.set' || line.op === 'row.repair') && line.f === ownerField);
    const ownerChange = changes.at(-1)?.line;
    const gone = data.lastGone.get(rowId)?.line;
    const stateChanges = data.lines
      .row(rowId)
      .filter(
        ({ line }) => (line.op === 'row.set' || line.op === 'row.repair') && line.f === MILESTONE_STATE_PART,
      );
    const records: MilestoneState[] = [];
    for (const { line } of stateChanges) {
      if (line.op !== 'row.set' && line.op !== 'row.repair') return null;
      const was = readMilestoneState(line.op === 'row.set' ? line.was : line.bad);
      const now = readMilestoneState(line.now);
      if (!was || !now) return null;
      if (
        now.revision === was.revision
          ? !sameLogValue(line.op === 'row.set' ? line.was : line.bad, line.now)
          : !now.parents.includes(was.revision)
      )
        return null;
      records.push(was, now);
    }
    if ([...data.parts.values()].some((part) => part.rest || part.pending.size)) return null;
    const selectedOwner = milestoneOwnerId(
      pick(snapshots, ownerField, data.lastSet.get(`${rowId}\n${ownerField}`))?.item.values[ownerField],
    );
    if (!selectedOwner) return null;
    if (ownerChange && milestoneOwnerId('now' in ownerChange ? ownerChange.now : undefined) !== selectedOwner)
      return null;
    const anchors: MilestoneState[] = [];
    for (const initial of data.milestoneInitials.get(rowId)?.values() ?? [])
      if (initial.owner.rowId === selectedOwner && initial.owner.baseId === catalog.projectsBase)
        anchors.push({ archived: initial.archived, revision: initial.revision, parents: [] });
    if (!records.length && !anchors.length) return null;
    const frontier = [...(data.milestoneArchives.get(rowId) ?? [])];
    const revisions = new Set([
      ...records.map((state) => state.revision),
      ...anchors.map((state) => state.revision),
      ...frontier,
    ]);
    const parents = new Set([...records, ...anchors].flatMap((state) => state.parents));
    const heads = [...revisions].filter((revision) => !parents.has(revision));
    if (heads.length !== 1) return null;
    const scoped = observed.filter(
      (frame) =>
        frame.evidence.owner.rowId === selectedOwner && frame.evidence.owner.baseId === catalog.projectsBase,
    );
    // An unlinked physical revision is new evidence, not an ancestor to silently skip. Wait for its log.
    if (scoped.some((frame) => !revisions.has(frame.evidence.revision))) return null;
    const candidates = scoped.filter((frame) => frame.evidence.revision === heads[0]);
    const newest = candidates.reduce((at, frame) => (frame.at > at ? frame.at : at), '');
    const current = candidates.filter((frame) => frame.at === newest);
    const first = current[0];
    if (!first) return null;
    const resolved = resolveMilestoneState({ records, anchors, frontier, snapshot: first.evidence });
    if (resolved.kind !== 'known') return null;
    for (const frame of current) {
      if (stableText(frame.evidence) !== stableText(first.evidence)) return null;
      if (!Object.hasOwn(frame.ownerTimes, ownerField)) return null;
      if (gone && frame.deletedAt < gone.at) return null;
      if (ownerChange && frame.ownerTimes[ownerField]! < ownerChange.at) return null;
    }
    return structuredClone(first.evidence);
  }
  /**
   * One actual current frame of the operation's authorization fields, with literal format 4. The authenticated
   * consumer supplies every do/before/after field plus Project/Milestone and still binds scope. Omission checks
   * all known schema fields. Body/discussion are independent v1 parts, not assignment authorization.
   * No format flag or field value is borrowed from a different peer or a pending overlay.
   */
  rowFormatSnapshot(
    baseId: string,
    rowId: string,
    fields?: readonly string[],
  ): { rowFormat: 4; at: string; dev: string; snapshot: SnapshotSent } | null {
    const data = this.#bases.get(baseId);
    const snapshots = data?.rows.get(rowId);
    const facts = data?.literalFieldFacts.get(rowId);
    if (
      !data?.schema ||
      !snapshots ||
      !facts ||
      data.formatHolds.size ||
      data.literalHistoryHolds.has(rowId) ||
      goneOf(pick(snapshots, PART_GONE), data.lastGone.get(rowId)) ||
      [...data.parts.values()].some((part) => part.rest || part.pending.size)
    )
      return null;
    const frames = this.#milestoneFrames(data, rowId, true);
    const latest = frames.reduce((at, frame) => (frame.at > at ? frame.at : at), '');
    const current = frames
      .filter((frame) => frame.at === latest)
      .sort((a, b) => (a.dev < b.dev ? -1 : a.dev > b.dev ? 1 : 0));
    const first = current[0];
    if (!first?.snapshot) return null;
    const original = first.snapshot.item;
    if (original.rowFormat !== 4 || original.formatHeld !== false || original.deleted) return null;
    const changes = new Map<string, OrderedLine>();
    for (const ordered of data.lines.row(rowId))
      if (ordered.line.op === 'row.set' || ordered.line.op === 'row.repair')
        changes.set(ordered.line.f, ordered);
    const gone = data.lastGone.get(rowId)?.line;
    const known = new Set(data.schema.item.fields.filter(literalField).map((field) => field.id));
    known.add(TITLE_FIELD);
    const scope = fields ?? [...known];
    if (!scope.length || scope.some((field) => !known.has(field))) return null;
    const parts = new Set(scope);
    parts.add(PART_GONE);
    const valueOf = (item: SnapshotSent, part: string): LogValue =>
      part === PART_GONE ? !!item.deleted : (item.values[part] ?? null);
    const authorizationText = (item: SnapshotSent) =>
      stableText([
        item.base,
        item.row,
        item.rowFormat,
        item.formatHeld,
        !!item.deleted,
        [...parts].sort().map((part) => [part, validTime(item.times[part]), valueOf(item, part)]),
      ]);
    const text = authorizationText(original);
    for (const frame of current) {
      const item = frame.snapshot?.item;
      if (!item || authorizationText(item) !== text) return null;
      const ambiguity = data.literalAmbiguities.get(rowId)?.get(frame.dev);
      if (
        ambiguity?.at === frame.at &&
        (ambiguity.control || [...ambiguity.fields].some((field) => parts.has(field)))
      )
        return null;
      if (gone && validTime(item.times[PART_GONE]) < gone.at) return null;
      for (const part of parts) {
        let tick = '';
        for (const peer of facts.values()) {
          const fact = peer.get(part);
          if (fact && fact.tick > tick) tick = fact.tick;
        }
        const value = valueOf(item, part);
        if (validTime(item.times[part]) < tick) return null;
        const change = changes.get(part)?.line;
        const explained =
          change &&
          (change.op === 'row.set' || change.op === 'row.repair') &&
          change.at === tick &&
          sameLogValue(change.now, value);
        const restored = part === PART_GONE && gone?.op === 'row.back' && gone.at === tick && value === false;
        if (!explained && !restored)
          for (const peer of facts.values()) {
            const fact = peer.get(part);
            if (fact?.conflict) return null;
            if (fact?.tick === tick && !sameLogValue(value, fact.value)) return null;
          }
      }
      for (const [field, { line }] of changes) {
        if (!parts.has(field)) continue;
        if (line.op !== 'row.set' && line.op !== 'row.repair') return null;
        if (validTime(item.times[field]) < line.at || !sameLogValue(item.values[field] ?? null, line.now))
          return null;
      }
    }
    return { rowFormat: 4, at: first.at, dev: first.dev, snapshot: structuredClone(original) };
  }

  /** Current bounded peer evidence; known holds dominate, and an old/missing summary never defaults to false. */
  rowFormatEvidence(baseId: string, rowId: string): RowFormatEvidence | null {
    const data = this.#bases.get(baseId);
    const held = data?.formatHolds.values().next().value;
    if (held) return structuredClone(held);
    const candidates = [...(data?.formatEvidence.get(rowId)?.values() ?? [])];
    if (!candidates.length) return null;
    candidates.sort((a, b) =>
      a.at === b.at
        ? a.formatHeld === null && b.formatHeld === false
          ? -1
          : b.formatHeld === null && a.formatHeld === false
            ? 1
            : a.dev < b.dev
              ? -1
              : 1
        : a.at > b.at
          ? -1
          : 1,
    );
    return structuredClone(candidates[0]!);
  }

  /** Every line of a base's log, each once, in the log's order. */
  lines(baseId: string): readonly OrderedLine[] {
    return this.#bases.get(baseId)?.lines.all() ?? [];
  }

  /** The lines of a base's log about one row, in the log's order. */
  rowLines(baseId: string, rowId: string): readonly OrderedLine[] {
    return this.#bases.get(baseId)?.lines.row(rowId) ?? [];
  }

  /** The lines of a base's log about numbers (`isNumberLine`), in the log's order: what the numbers fold from. */
  numberLines(baseId: string): readonly OrderedLine[] {
    return this.#bases.get(baseId)?.lines.numbers() ?? [];
  }

  /** The text of a part of a base's log as it came, lines this build does not know included. */
  partText(baseId: string, part: string): string | null {
    return this.#bases.get(baseId)?.parts.get(part)?.text ?? null;
  }

  /** The keys of the parts of a base's log the service holds anything of, sorted. */
  partKeys(baseId: string): string[] {
    return [...(this.#bases.get(baseId)?.parts.keys() ?? [])].sort();
  }

  /** How many of the device's bytes of a part the service holds: the `have` of its answer. */
  partSize(baseId: string, part: string): number {
    return this.#bases.get(baseId)?.parts.get(part)?.bytes ?? 0;
  }

  /** How many lines of a base's log were skipped: of a newer build, of the wrong shape. */
  skipped(baseId: string): { unknown: number; broken: number } {
    const data = this.#bases.get(baseId);
    return { unknown: data?.unknown ?? 0, broken: data?.broken ?? 0 };
  }

  people(): readonly Person[] {
    return this.#people?.item.list ?? [];
  }

  /** The body of a page of a base by its fingerprint, when a device sent it. */
  body(baseId: string, hash: string): string | null {
    return this.#bases.get(baseId)?.texts.get(hash) ?? null;
  }

  /** Whether the service holds a comment of a base by its fingerprint: what it asks a device for (`want.comments`). */
  hasComment(baseId: string, print: string): boolean {
    return this.#bases.get(baseId)?.comments.has(print) ?? false;
  }

  /** Actual received historical bodies for this exact row; no optimistic operation projection. */
  receivedComments(baseId: string, rowId: string): readonly FileComment[] {
    const data = this.#bases.get(baseId);
    return [...(data?.commentRows.get(rowId) ?? [])].flatMap((print) => {
      const comment = data?.comments.get(print);
      return comment ? [structuredClone(comment)] : [];
    });
  }

  /** An operation the service took. */
  op(oid: string): ReplicaOp | undefined {
    return this.#ops.get(oid);
  }

  /** Whether a device confirmed the operation: a confirmation or a line of the log names it. */
  confirmed(oid: string): boolean {
    const op = this.#ops.get(oid);
    if (
      this.#heldOps.has(oid) ||
      this.#replayFault ||
      (op && this.operationBarrier(op.base, op.row, op.at, op.oid))
    )
      return false;
    if (op) {
      const predecessors = (this.#rowOps.get(`${op.base}\n${op.row}`) ?? []).map((id) => this.#ops.get(id)!);
      if (
        predecessors.some(
          (prior) =>
            prior.v === 2 &&
            compareTuples([prior.at, prior.oid], [op.at, op.oid]) <= 0 &&
            this.#v2.completed?.(prior) !== true,
        )
      )
        return false;
    }
    if (op?.v === 2) return this.#v2.completed?.(op) === true;
    return this.#marks.has(oid) || this.#skips.has(oid);
  }

  /**
   * Operations no device confirmed yet — neither a confirmation nor a line of the log names them — in the order of
   * their time: what a device takes to apply.
   */
  unconfirmed(): ReplicaOp[] {
    this.#waiting ??= [...this.#ops.values()]
      .filter((op) => !this.confirmed(op.oid) && !this.operationBarrier(op.base, op.row, op.at, op.oid))
      .sort((a, b) => compareTuples([a.at, a.oid], [b.at, b.oid]));
    return [...this.#waiting];
  }

  /** How many operations no device confirmed yet. */
  unconfirmedCount(): number {
    return (this.#waiting ?? this.unconfirmed()).length;
  }

  /** Rows of a base: every row a snapshot or a pending operation gives, deleted ones left out, by id. */
  rowIds(baseId: string): string[] {
    const data = this.#bases.get(baseId);
    if (!data) return [];
    const ids = new Set(data.rows.keys());
    for (const id of data.opRows) ids.add(id);
    return [...ids].filter((id) => this.row(baseId, id)?.deleted === false).sort();
  }

  /** The base a row of that id is in, among the rows there are; `null` — none. */
  rowBase(rowId: string): string | null {
    const known = this.#index.get(rowId);
    if (known !== undefined) return known;
    let found: string | null = null;
    for (const id of [...this.#bases.keys()].sort()) {
      const view = this.row(id, rowId);
      if (view && !view.deleted) {
        found = id;
        break;
      }
    }
    this.#index.set(rowId, found);
    return found;
  }

  /** A row: the snapshots merged part by part, the pending operations over them; `null` — no such row. */
  row(baseId: string, rowId: string): RowView | null {
    const data = this.#bases.get(baseId);
    if (!data || (!data.rows.has(rowId) && !data.opRows.has(rowId))) return null;
    const versioned = (this.#rowOps.get(`${baseId}\n${rowId}`) ?? []).some(
      (oid) => this.#ops.get(oid)?.v === 2,
    );
    const had = data.views.get(rowId);
    if (had !== undefined && !versioned && !this.#replayFault) return had;
    const view = this.#view(data, baseId, rowId);
    data.views.set(rowId, view);
    return view;
  }

  #view(data: BaseData, baseId: string, rowId: string): RowView | null {
    const snaps: ReadonlyMap<string, HeldSnapshot> = data.rows.get(rowId) ?? new Map();
    const ops = (this.#rowOps.get(`${baseId}\n${rowId}`) ?? [])
      .map((oid) => this.#ops.get(oid)!)
      .sort((a, b) => compareTuples([a.at, a.oid], [b.at, b.oid]));
    if (!snaps.size && !ops.length) return null;
    const fields = data.schema?.item.fields ?? [];
    let fm: Frontmatter = { [ID_KEY]: rowId };
    const put = (part: string, value: unknown) => {
      const key =
        part === PART_TITLE
          ? TITLE_KEY
          : part === PART_CREATED
            ? CREATED_KEY
            : part === PART_EDITED
              ? EDITED_KEY
              : fieldKey(fields, part);
      if (!key) return;
      if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length))
        delete fm[key];
      else fm[key] = value;
    };
    const parts = new Set<string>();
    for (const s of snaps.values()) for (const p of Object.keys(s.item.values)) parts.add(p);
    for (const part of [...parts].sort()) {
      const best = pick(snaps, part, data.lastSet.get(`${rowId}\n${part}`));
      if (best) put(part, best.item.values[part]);
    }
    const gone = pick(snaps, PART_GONE);
    const deleted = goneOf(gone, data.lastGone.get(rowId));
    const talk = pick(snaps, PART_TALK);
    const page = pick(snaps, PART_TEXT);
    let comments: FileComment[] = [];
    if (talk)
      for (const entry of talk.item.talk) {
        const c = Array.isArray(entry) ? data.comments.get(String(entry[1])) : undefined;
        if (c) comments.push(c);
      }
    const own = comments;
    let text: WorldText = page
      ? {
          body: data.texts.get(page.item.text.hash) ?? null,
          hash: page.item.text.hash,
          length: page.item.text.length,
        }
      : { body: '', hash: textHash(''), length: 0 };
    let made = false;
    const pending: string[] = [];
    for (const op of ops) {
      if (this.operationBarrier(baseId, rowId, op.at, op.oid)) break;
      if (op.v === 2) {
        if (this.#v2.completed?.(op) === true) continue;
        const authorization = this.#v2.authorization?.(op);
        if (!authorization || stableText(authorization.current.row.fm) !== stableText(fm)) break;
        const projection = projectAuthorizedV2(authorization.permit, op, authorization.current, {
          fm,
          comments,
          deleted,
        });
        if (!projection) break;
        fm = projection.fm;
        comments = projection.comments;
        pending.push(op.oid);
        continue;
      }
      let laid = false;
      op.do.forEach((act) => {
        if (!isRecord(act) || this.#done(op, act, snaps, own)) return;
        laid = true;
        switch (act.k) {
          case 'new': {
            made = true;
            put(PART_TITLE, act.title);
            for (const [f, v] of Object.entries(isRecord(act.defaults) ? act.defaults : {})) put(f, v);
            for (const [f, v] of Object.entries(isRecord(act.values) ? act.values : {})) put(f, v);
            const uid = fields.find((f) => f.type === 'uid');
            if (uid && typeof act.n === 'number') put(uid.id, act.n);
            if (typeof act.text === 'string') text = bodyText(act.text);
            return;
          }
          case 'set':
            return put(act.f, act.now);
          case 'add':
          case 'drop': {
            const k = act.f === PART_TITLE ? TITLE_KEY : fieldKey(fields, act.f);
            if (!k) return;
            const items = Array.isArray(act.items) ? act.items : [];
            const list = asList(fm[k]);
            if (act.k === 'drop') {
              const gone = new Set(items.map(itemKey));
              return put(
                act.f,
                list.filter((x) => !gone.has(itemKey(x))),
              );
            }
            const next = [...list];
            const there = new Set(list.map(itemKey));
            for (const v of items)
              if (!there.has(itemKey(v))) {
                there.add(itemKey(v));
                next.push(v);
              }
            return put(act.f, next);
          }
          case 'text':
            text = laidText(text, act);
            return;
          case 'comment':
            comments = [
              ...comments,
              {
                id: op.oid,
                text: act.text,
                at: op.at,
                device: SERVICE_DEVICE,
                by: 'agent',
                role: op.role,
                ...(op.by ? { person: op.by } : {}),
                ...(act.thread ? { thread: act.thread } : {}),
                ...(act.kind ? { kind: act.kind } : {}),
                idem: op.oid,
              },
            ];
            return;
          case 'comment-edit':
            comments = comments.map((c) =>
              !historicalComment(c) && (c.id === act.id || c.first === act.id)
                ? { ...c, text: act.text, edited: op.at }
                : c,
            );
            return;
        }
      });
      if (laid) pending.push(op.oid);
    }
    if (!snaps.size && !made) return null;
    const title = typeof fm[TITLE_KEY] === 'string' ? fm[TITLE_KEY] : '';
    return {
      id: rowId,
      title,
      fm,
      deleted,
      text,
      comments,
      pending,
    };
  }

  /* 
                                                                                                                       
                                                                                                                     
                                                                                    
   */
  #done(
    op: ReplicaOp,
    act: PlanStep,
    snaps: ReadonlyMap<string, HeldSnapshot>,
    comments: readonly FileComment[],
  ): boolean {
    if (this.#marks.has(op.oid)) return true;
    const skips = this.#skips.get(op.oid);
    if (skips && (skips.has('*') || skips.has(actionKey(act)))) return true;
    if (act.k === 'new' && snaps.size) return true;
    if (act.k === 'comment' && comments.some((c) => c.idem === op.oid)) return true;
    return false;
  }

  /**
   * The whole state in one text, the feed's numbers left out: two replicas that received the same things in any
   * order and any number of times give the same text.
   */
  digest(): string {
    const bases = [...this.#bases.keys()].sort().map((id) => {
      const data = this.#bases.get(id)!;
      return {
        id,
        schema: data.schema?.item ?? null,
        parts: [...data.parts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, d]) => [p, d.text]),
        lines: data.lines.all().map((l) => l.text),
        skipped: this.skipped(id),
        formatKnown: [...data.formatKnown].sort(([a], [b]) => (a < b ? -1 : 1)),
        formatEvidence: [...data.formatEvidence]
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([row, peers]) => [row, [...peers.values()].sort((a, b) => (a.dev < b.dev ? -1 : 1))]),
        ...(data.literalFormatRows.size
          ? {
              literalRowFormats: [...data.literalFormatRows].sort().map((row) => [
                row,
                data.literalHistoryHolds.has(row),
                [...(data.literalAmbiguities.get(row) ?? [])]
                  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                  .map(([dev, ambiguity]) => [
                    dev,
                    ambiguity.at,
                    ambiguity.control,
                    [...ambiguity.fields].sort(),
                  ]),
                [...(data.literalFieldFacts.get(row) ?? [])]
                  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                  .map(([dev, fields]) => [
                    dev,
                    [...fields].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
                  ]),
                [...data.parts.entries()]
                  .filter(([, part]) => part.rest || part.pending.size)
                  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                  .map(([name, part]) => [name, part.rest, [...part.pending].sort(([a], [b]) => a - b)]),
                this.#milestoneFrames(data, row, true)
                  .sort((a, b) => (a.dev < b.dev ? -1 : a.dev > b.dev ? 1 : 0))
                  .map((frame) => ({
                    dev: frame.dev,
                    at: frame.at,
                    rowFormat: frame.snapshot?.item.rowFormat ?? null,
                    formatHeld: frame.snapshot?.item.formatHeld ?? null,
                    values: frame.snapshot?.item.values ?? null,
                    times: frame.snapshot?.item.times ?? null,
                    deleted: frame.snapshot?.item.deleted ?? false,
                  })),
              ]),
            }
          : {}),
        ...(data.milestoneRows.size
          ? {
              milestones: [...data.milestoneRows].sort().map((row) => {
                const owner = data.schema?.item.info.milestoneCatalog?.ownerField;
                return [
                  row,
                  [...(data.milestoneArchives.get(row) ?? [])].sort(),
                  data.milestoneConflicts.has(row),
                  data.milestoneHistoryHolds.has(row),
                  [...(data.milestoneInitials.get(row)?.values() ?? [])].sort((a, b) =>
                    a.revision < b.revision ? -1 : a.revision > b.revision ? 1 : 0,
                  ),
                  [...data.parts.entries()]
                    .filter(([, part]) => part.rest || part.pending.size)
                    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                    .map(([name, part]) => [name, part.rest, [...part.pending].sort(([a], [b]) => a - b)]),
                  [...(data.milestoneSnapshots.get(row)?.values() ?? [])]
                    .sort((a, b) => compareTuples([a.dev, a.evidence.revision], [b.dev, b.evidence.revision]))
                    .map((frame) => frame),
                  this.#milestoneFrames(data, row)
                    .sort((a, b) => (a.dev < b.dev ? -1 : a.dev > b.dev ? 1 : 0))
                    .map((frame) => ({
                      dev: frame.dev,
                      at: frame.at,
                      evidence: readMilestoneEvidence(frame.snapshot?.item.milestone, row),
                      ...(owner && frame.snapshot
                        ? {
                            owner: frame.snapshot.item.values[owner] ?? null,
                            ownerAt: frame.snapshot.item.times[owner] ?? null,
                          }
                        : {}),
                      deletedAt: frame.snapshot?.item.times[PART_GONE] ?? null,
                      milestoneAt: frame.snapshot?.item.times[MILESTONE_STATE_PART] ?? null,
                    })),
                ];
              }),
            }
          : {}),
        texts: [...data.texts.keys()].sort(),
        comments: [...data.comments.keys()].sort(),
        rows: [...new Set([...data.rows.keys(), ...this.rowIds(id)])].sort().map((r) => this.row(id, r)),
      };
    });
    const ops = [...this.#ops.keys()].sort().map((oid) => ({
      oid,
      marks: [...(this.#marks.get(oid) ?? [])].sort(),
      skips: [...(this.#skips.get(oid) ?? [])].sort(),
    }));
    const marks = [...this.#marks.keys()].sort();
    const held = [...this.#heldOps.values()]
      .sort((a, b) => (a.later.oid < b.later.oid ? -1 : 1))
      .map((entry) => entry.raw);
    return stableText({
      bases,
      people: this.people(),
      ops,
      marks,
      feed: this.feed.keys(),
      ...(held.length ? { held } : {}),
      ...(this.#replayFault ? { operationReplayFault: true } : {}),
    });
  }
}

/**
 * Whether a row is deleted: the last line of the log that deleted it or brought it back says so, unless a snapshot
 * knows a later time of «deleted» (a note gone with no line: removed past Buba); without such a line — the snapshot.
 */
function goneOf(snap: HeldSnapshot | null, line: OrderedLine | undefined): boolean {
  if (line && (!snap || line.line.at >= validTime(snap.item.times[PART_GONE])))
    return line.line.op === 'row.del';
  return !!snap?.item.deleted;
}

/** The note's key of a field id, in the base's schema; `null` — no such field, or none kept in the note. */
function fieldKey(fields: readonly FieldSchema[], id: string): string | null {
  const field = fields.find((f) => f.id === id);
  return field ? noteKey(field.prop) : null;
}

function bodyText(body: string): WorldText {
  return { body, hash: textHash(body), length: body.length };
}

/**
 * A pending change of the page laid over it, by `editText` — what the device will write, so the fingerprint the agent
 * reads next is the one the device's text will have. A change the device would not make (the text changed, the piece is
 * not there once) is not laid. A page whose body the service does not have takes only a whole text.
 */
function laidText(text: WorldText, act: TextStep): WorldText {
  if (typeof act.text !== 'string') return text;
  if (text.body === null) {
    if (act.how !== 'whole') return text;
    const whole = editText('', { ...act, was: textHash('') });
    return 'body' in whole ? bodyText(whole.body) : text;
  }
  const out = editText(text.body, act);
  return 'body' in out ? bodyText(out.body) : text;
}
