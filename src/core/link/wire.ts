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
import { readMilestoneEvidence, type MilestoneRowEvidence } from './milestone-wire.ts';
import { isDeviceId, type FileComment } from '../storage/types.ts';
import { textHash } from '../bases/ids.ts';
import { rewriteLinks } from '../bases/links.ts';
import {
  checkTruncatedInlineUriQuote,
  hasInlineUriCandidate,
  projectInlineUris,
} from './inline-uri-projection.ts';
import {
  isLogTime,
  isLogValue,
  logLineText,
  parseLogLine,
  TITLE_FIELD,
  type LogValue,
} from '../bases/log/line.ts';
import { PART_LAST, utf8Length } from '../bases/log/parts.ts';
import { QUOTE_MAX } from '../storage/journal.ts';
import { PLAN_VERSION, type PlanRepeat, type PlanStep } from '../bases/ops/plan.ts';
import { TEXT_HOWS, TEXT_MAX, type TextHow } from '../bases/ops/text.ts';
import { stableJson, exactCanonicalJson } from './canonical.ts';
import { commentSourceForRead } from '../storage/comment-source.ts';
import type { LinearCommentSource } from '../storage/comment-source.ts';
import { readOpV2, type WireOpV2 } from './op-v2.ts';
import {
  readConfigAck,
  readFeaturePolicyAck,
  FEATURE_POLICY_ACKS_MAX,
  type ConfigAck,
  type FeaturePolicyAck,
} from './features.ts';
import { parseStatusAnchor, type StatusAnchor } from './status-anchor.ts';
import { readOpContext, opContextPairs, type OpContext } from './op-context.ts';
import { WIRE_MAX, TEXT_WIRE_MAX } from './wire-limits.ts';
import { isWireId, WIRE_ID_MAX } from './wire-id.ts';
import { readImageApplications, type ImageApplication } from './image-application.ts';
import { readMediaBindings, type MediaRebindWitness } from './media-rebind.ts';
import { readMediaLimits, type MediaLimits } from './media-limits.ts';
export type { MediaLimits } from './media-limits.ts';
export type { MediaRebindWitness } from './media-rebind.ts';
export type { ImageApplication } from './image-application.ts';
export type { OpContext } from './op-context.ts';
export type { WireOpV2 } from './op-v2.ts';
export { stableJson } from './canonical.ts';

/** The version of the body. A new meaning gets a new number, never a new meaning of this one. */
export const WIRE_VERSION = 1;
export { WIRE_MAX } from './wire-limits.ts';
/** Leave room for wants and operations even when a request is mostly identifiers. */
export const SYNC_RECEIPT_BUDGET = 96 * 1024;
export const SYNC_OPS_MAX = 2048;
/** The largest page text that goes up, bytes; a longer one stays on the device and the agent sees its length. */
export { TEXT_WIRE_MAX } from './wire-limits.ts';
/** The longest value of a snapshot kept whole, characters of its JSON; a longer one goes clipped, as the log clips. */
export const VALUE_WIRE_MAX = 16 * 1024;
/** Rows in one page of fingerprints. */
export const PRINT_PAGE = 1000;
/** How long the service lends operations to one device; each request of that device extends it. */
export const LEASE_MS = 2 * 60_000;

/** Longest id of a base, a row, a field, a person, an operation. */
const ID_MAX = WIRE_ID_MAX;
/** Longest word: a role, a reason, a kind of comment. */
const WORD_MAX = 64;
/** Longest name of a person, of a row. */
const NAME_MAX = 1000;
/** Longest text of a comment an operation writes. */
const COMMENT_MAX = 64 * 1024;
/** Most steps of one operation, items of one list step. */
const STEPS_MAX = 1000;

// --- Shapes -----------------------------------------------------------------------------------------------------

/** A value of a snapshot: what the log keeps, a clipped form included. */
export type WireValue = LogValue;

/** A part of a base's log, by its name's three parts: `<dev>-<month>-<NNN>.jsonl` on the device. */
export interface WirePartRef {
  dev: string;
  /** `YYYY-MM`. */
  month: string;
  n: number;
}

/**
 * The whole lines of a part between the device's bytes `at` and `to` (UTF-8, as on its disk), each known line written
 * again as it may go (`wireLogLine`); a line this build does not know is withheld, its bytes counted. `text` — the
 * lines as they go, each ending with a newline; empty when every line of the span was withheld.
 */
export interface WirePartChunk extends WirePartRef {
  at: number;
  to: number;
  text: string;
}

/** How many of the device's bytes of a part the service holds. */
export interface WirePartSize extends WirePartRef {
  size: number;
}

/**
 * A base's schema as the device's files hold it: `base.json` and the field files as objects, keys a newer build added
 * included. `hash` — the fingerprint of the two (`schemaHash`): the device sends the schema when it changed.
 */
export interface WireSchema {
  hash: string;
  base: Record<string, unknown>;
  fields: Record<string, unknown>[];
}

/**
 * A comment of a row's discussion as its journal folds it, in the words of `FileComment` (one shape on both ends);
 * attached files, reactions and the owner's words stay on the device.
 */
export interface WireComment {
  id: string;
  at: string;
  device: string;
  text: string;
  source?: LinearCommentSource;
  provenanceUnknown?: true;
  /** `agent` — written by an agent. */
  by?: string;
  role?: string;
  person?: string;
  kind?: string;
  verdict?: string;
  thread?: string;
  /*                                                                                                                 */
  quote?: string;
  done?: true;
  /** The comment this one is the edited text of. */
  replaces?: string;
  edited?: string;
  /** The key that made it (a repeated create answers the comment already there). */
  idem?: string;
  /** The id of its first version, when it was edited: its lasting number. */
  first?: string;
}

/*                                                                                                                     */
export interface WireRowComment {
  row: string;
  comment: WireComment;
}

/* 
                                                                                                           
                                                                                                                   
                                                                                                                      
                                                                                                                  
                                                                                                                   
                                                                                                                 
 */
export interface WireRow {
  row: string;
  at: string;
  values: Record<string, WireValue>;
  times: Record<string, string>;
  text: { hash: string; length: number };
  talk: [id: string, print: string][];
  deleted?: true;
  /** Missing/null is unknown; never substitute an older known eligibility. */
  statusAnchor?: StatusAnchor;
  /** Bounded fresh format-guard evidence. Absence/null never grants v2 authority. */
  formatHeld?: boolean | null;
  /** Literal FM=4 observed in this same protected row frame; never inferred from formatHeld. */
  rowFormat?: 4;
  /** Actual tagged-row evidence. Absence/null is unknown, never inferred from ordinary values. */
  milestone?: MilestoneRowEvidence | null;
}

/** A page text by its fingerprint: `hash` is of the text in the file, `body` the text as it goes (`bareLinks`). */
export interface WireText {
  hash: string;
  body: string;
}

/** Fingerprints of the rows whose ids are in `[from, to)` (`to: null` — to the end), as the device has them. */
export interface WirePrints {
  from: string;
  to: string | null;
  rows: [row: string, hash: string][];
}

export interface WireOpenBase {
  base: string;
  /* 
                                                                                                                     
                                                                                                                       
                                                                                                  
   */
  switchAt?: string;
  schema?: WireSchema;
  /** Complete control record already approved for the wire, not arbitrary vault metadata. */
  policy?: Record<string, unknown>;
  log?: WirePartChunk[];
  rows?: WireRow[];
  texts?: WireText[];
  comments?: WireRowComment[];
  prints?: WirePrints[];
}

/** A base closed to agents again: the service drops what it holds of it. Nothing else of the base goes. */
export interface WireClosedBase {
  base: string;
  closed: true;
  /** The time of the record that closed it (`on: false`, or the open record the log's `svc.on` is older than). */
  switchAt?: string;
}

export type WireBase = WireOpenBase | WireClosedBase;

/** A person of the vault: id, name, kind; `me` — the vault's owner, whom no agent writes as. */
export interface WirePerson {
  id: string;
  name: string;
  kind: string;
  me?: true;
}

/*                                                                                                               */
export interface WireSkip {
  f?: string;
  why: string;
}

/**
 * What came of an operation the device took, the one shape of a confirmation (`AckSent` of the replica is it): `at` —
 * when the device applied it; `skip` — the steps it did not apply, by field (`f`; none — the whole operation), with
 * the reason the log's `op.skip` gives; `again` — it was in the log already, nothing written again.
 */
export interface WireAck {
  oid: string;
  base: string;
  row: string;
  at: string;
  skip?: WireSkip[];
  again?: true;
}

/** The body of `device/sync`. */
export interface SyncRequest {
  v: 1;
  /** The device's id in the logs: the tie-break of snapshots of one time. */
  dev: string;
  /** The device's clock when it read what it sends: the time of its schemas and its people. */
  at: string;
  bases: WireBase[];
  people?: WirePerson[];
  capabilities?: string[];
  acks?: WireAck[];
  /** Exact path-free application attestations; a generic ACK never substitutes for them. */
  imageApplications?: ImageApplication[];
  /** At most one fresh existing local relation for explicit restore rebind; no paths/bytes. */
  mediaBindings?: MediaRebindWitness[];
  /*                                                                                                            */
  take?: true;
  partialHave?: true;
  /** Highest arrival number this device has verified in this epoch. Diagnostic only. */
  seen?: { epoch: string; seq: number };
}

/* 
                                                                                                                     
                                                                                                                    
                                                                                                     
 */
export interface WireOpV1 {
  v: typeof PLAN_VERSION;
  oid: string;
  /** The service's time of the operation. */
  at: string;
  role: string;
  /** The person id of the role. */
  by?: string;
  base: string;
  row: string;
  do: PlanStep[];
  repeat?: PlanRepeat;
}

export type WireOp = WireOpV1 | WireOpV2;

/** What the service asks again of a base: fresh snapshots of rows, texts and comments by fingerprint, the schema. */
export interface WireWant {
  base: string;
  rows?: string[];
  texts?: string[];
  comments?: string[];
  schema?: true;
}

export interface WireClose {
  base: string;
  accepted: boolean;
  current: { on: boolean; at?: string };
}

/** The answer to `device/sync`. */
export interface SyncAnswer {
  v: 1;
  /** The service's time. */
  at: string;
  /** The device's offsets of the parts the service holds, by base: the device sends each part on from there. */
  have: { base: string; parts: WirePartSize[]; partial?: true }[];
  /** The outcome for each requested close. No entry means no confirmation. */
  closes?: WireClose[];
  seq?: number;
  want: WireWant[];
  /** Operations lent to this device until `lease`; none when another device holds the lease. */
  ops: WireOp[];
  lease?: string;
  /* 
                                                                                                                     
                                                                                                                     
   */
  leaseMs?: number;
  /* 
                                                                                                                 
                                                                                                      
   */
  more?: true;
  /** The operations whose confirmations the service took. */
  acked: string[];
  capabilities?: string[];
  configAck?: ConfigAck[];
  /** Configuration readiness only; does not acknowledge an image grant or revocation. */
  policyAck?: FeaturePolicyAck[];
  /** Configured relay limits only, under this signed paired exchange; never image consent. */
  mediaLimits?: MediaLimits;
  /** Bounded origin records for exactly the delivered v2 operations, under the signed outer reply. */
  opContexts?: OpContext[];
  /* 
                                                                                                                 
                                                                                                               
                                                                          
   */
  epoch?: string;
}

// --- Checks of shape --------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

export { isWireId } from './wire-id.ts';

const isWord = (v: unknown): v is string =>
  typeof v === 'string' && v !== '' && v.length <= WORD_MAX && !hasControl(v);
/** One line of text: a title, a name. What goes up is bounded by the body's size; what comes down by `NAME_MAX`. */
const isLine = (v: unknown): v is string => typeof v === 'string' && !/[\r\n]/.test(v);
const isName = (v: unknown): v is string => isLine(v) && v.length <= NAME_MAX;
/**
 * A time a device's journal holds: ISO 8601, a real date. Looser than the log's `isLogTime`: a comment of an older
 * build may be written without milliseconds, and one such comment must not stop a device's whole exchange.
 */
const isIsoTime = (v: unknown): v is string =>
  typeof v === 'string' &&
  v.length <= 40 &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) &&
  !Number.isNaN(Date.parse(v));
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(v);
const isHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-z]{1,32}$/.test(v);
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** A clipped value: what the log and a snapshot keep of a long one. */
const isClipped = (v: unknown): boolean => isObj(v) && isLogValue(v);

/** A value an operation writes: plain JSON a frontmatter key takes, never a clipped form. */
function isPlainValue(v: unknown): v is WireValue {
  return isLogValue(v) && !isObj(v);
}

function isPartRef(r: Obj): boolean {
  return isDeviceId(r.dev) && isMonth(r.month) && isCount(r.n) && r.n >= 1 && r.n <= PART_LAST;
}

/** An array of `read` results; `null` when it is not an array or any item is of the wrong shape. */
function list<T>(v: unknown, read: (item: unknown) => T | null, max = Infinity): T[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const out: T[] = [];
  for (const item of v) {
    const got = read(item);
    if (got === null) return null;
    out.push(got);
  }
  return out;
}

/** An optional key: absent is `{}`, present and right is `{ [key]: value }`, wrong is `null`. */
function opt<K extends string, T>(raw: Obj, key: K, read: (v: unknown) => T | null): { [P in K]?: T } | null {
  if (raw[key] === undefined) return {};
  const got = read(raw[key]);
  return got === null ? null : ({ [key]: got } as { [P in K]?: T });
}

const asWord = (v: unknown): string | null => (isWord(v) ? v : null);
const asId = (v: unknown): string | null => (isWireId(v) ? v : null);
const asTime = (v: unknown): string | null => (isLogTime(v) ? v : null);
const asTrue = (v: unknown): true | null => (v === true ? true : null);
/** A duration of at most a day, ms. */
const asDuration = (v: unknown): number | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 86_400_000 ? v : null;
const asCount = (v: unknown): number | null => (isCount(v) ? v : null);
const readSeen = (v: unknown): SyncRequest['seen'] | null =>
  isObj(v) && isWireId(v.epoch) && isCount(v.seq) ? { epoch: v.epoch, seq: v.seq } : null;

const asHash = (v: unknown): string | null => (isHash(v) ? v : null);

function readPartChunk(v: unknown): WirePartChunk | null {
  if (!isObj(v) || !isPartRef(v) || !isCount(v.at) || !isCount(v.to) || typeof v.text !== 'string')
    return null;
  // At least one line's bytes; whole lines only — a text that does not end with a newline is a cut line. An empty
  // text is a span of lines the device withheld (of a newer build).
  if (v.to <= v.at || (v.text !== '' && !v.text.endsWith('\n'))) return null;
  return {
    dev: v.dev as string,
    month: v.month as string,
    n: v.n as number,
    at: v.at,
    to: v.to,
    text: v.text,
  };
}

function readPartSize(v: unknown): WirePartSize | null {
  if (!isObj(v) || !isPartRef(v) || !isCount(v.size)) return null;
  return { dev: v.dev as string, month: v.month as string, n: v.n as number, size: v.size };
}

/** `base.json` of a base open to agents: its own id, `agents: true`; no path of a prototype folder. */
function readSchema(v: unknown, base: string): WireSchema | null {
  if (!isObj(v) || !isHash(v.hash) || !isObj(v.base) || v.base.id !== base || v.base.agents !== true)
    return null;
  if ('migratedFrom' in v.base) return null;
  const fields = list(v.fields, (f) => (isObj(f) && isWireId(f.id) ? f : null), 10_000);
  if (!fields) return null;
  return { hash: v.hash, base: v.base, fields };
}

/** The keys of a comment that go, in the order they are written. */
const COMMENT_KEYS = [
  'id',
  'at',
  'device',
  'text',
  'source',
  'provenanceUnknown',
  'by',
  'role',
  'person',
  'kind',
  'verdict',
  'thread',
  'quote',
  'done',
  'replaces',
  'edited',
  'idem',
  'first',
] as const;

function readComment(v: unknown): WireComment | null {
  if (!isObj(v) || !isWireId(v.id) || !isIsoTime(v.at) || !isWireId(v.device) || typeof v.text !== 'string')
    return null;
  const parts = [
    opt(v, 'by', asWord),
    opt(v, 'role', asWord),
    opt(v, 'person', asId),
    opt(v, 'kind', asWord),
    opt(v, 'verdict', asWord),
    opt(v, 'thread', asId),
    opt(v, 'quote', (q) => (typeof q === 'string' ? q : null)),
    opt(v, 'done', asTrue),
    opt(v, 'replaces', asId),
    opt(v, 'edited', (t) => (isIsoTime(t) ? t : null)),
    opt(v, 'idem', asId),
    opt(v, 'first', asId),
    opt(v, 'provenanceUnknown', asTrue),
    opt(v, 'source', (raw) => {
      const source = commentSourceForRead(raw);
      return source && stableJson(source) === stableJson(raw) ? source : null;
    }),
  ];
  if (parts.some((p) => p === null)) return null;
  return Object.assign({ id: v.id, at: v.at, device: v.device, text: v.text }, ...parts) as WireComment;
}

function readRowComment(v: unknown): WireRowComment | null {
  if (!isObj(v) || !isWireId(v.row)) return null;
  const comment = readComment(v.comment);
  return comment && { row: v.row, comment };
}

function readValues(v: unknown, plain: boolean): Record<string, WireValue> | null {
  if (!isObj(v)) return null;
  const out: Record<string, WireValue> = {};
  for (const [key, value] of Object.entries(v)) {
    if (!isWireId(key) || !isLogValue(value) || (plain && !isPlainValue(value))) return null;
    out[key] = value;
  }
  return out;
}

function readRow(v: unknown): WireRow | null {
  if (!isObj(v) || !isWireId(v.row) || !isLogTime(v.at)) return null;
  const values = readValues(v.values, false);
  if (!values || !isObj(v.times)) return null;
  if (values[TITLE_FIELD] !== undefined && !isLine(values[TITLE_FIELD])) return null;
  const times: Record<string, string> = {};
  for (const [key, time] of Object.entries(v.times)) {
    if (!isWireId(key) || !isLogTime(time)) return null;
    times[key] = time;
  }
  if (!isObj(v.text) || !isHash(v.text.hash) || !isCount(v.text.length)) return null;
  const talk = list(
    v.talk,
    (t) => (Array.isArray(t) && t.length === 2 && isWireId(t[0]) && isHash(t[1]) ? [t[0], t[1]] : null),
    100_000,
  );
  if (!talk) return null;
  if (v.deleted !== undefined && v.deleted !== true) return null;
  return {
    row: v.row,
    at: v.at,
    values,
    times,
    text: { hash: v.text.hash, length: v.text.length },
    talk: talk as [string, string][],
    ...(v.deleted ? { deleted: true as const } : {}),
    ...(Object.hasOwn(v, 'milestone') ? { milestone: readMilestoneEvidence(v.milestone, v.row) } : {}),
    ...(Object.hasOwn(v, 'statusAnchor') ? { statusAnchor: parseStatusAnchor(v.statusAnchor) } : {}),
    ...(Object.hasOwn(v, 'formatHeld')
      ? { formatHeld: typeof v.formatHeld === 'boolean' ? v.formatHeld : null }
      : {}),
    ...(v.rowFormat === 4 ? { rowFormat: 4 as const } : {}),
  };
}

function readText(v: unknown): WireText | null {
  if (!isObj(v) || !isHash(v.hash) || typeof v.body !== 'string') return null;
  if (utf8Length(v.body) > TEXT_WIRE_MAX) return null;
  return { hash: v.hash, body: v.body };
}

function readPrints(v: unknown): WirePrints | null {
  if (!isObj(v) || typeof v.from !== 'string' || v.from.length > ID_MAX) return null;
  if (v.to !== null && !isWireId(v.to)) return null;
  const rows = list(
    v.rows,
    (r) => (Array.isArray(r) && r.length === 2 && isWireId(r[0]) && isHash(r[1]) ? [r[0], r[1]] : null),
    PRINT_PAGE,
  );
  if (!rows) return null;
  return { from: v.from, to: v.to, rows: rows as [string, string][] };
}

function readBase(v: unknown): WireBase | null {
  if (!isObj(v) || !isWireId(v.base)) return null;
  const base = v.base;
  if (v.closed !== undefined) {
    // A closed base carries nothing but its id: no schema, no rows, no names.
    if (v.closed !== true) return null;
    for (const key of ['schema', 'log', 'rows', 'texts', 'comments', 'prints', 'policy'])
      if (key in v) return null;
    const switched = opt(v, 'switchAt', asTime);
    return switched && { base, closed: true, ...switched };
  }
  const parts = [
    opt(v, 'switchAt', asTime),
    opt(v, 'schema', (s) => readSchema(s, base)),
    opt(v, 'policy', (p) => (isObj(p) ? structuredClone(p) : null)),
    opt(v, 'log', (l) => list(l, readPartChunk)),
    opt(v, 'rows', (r) => list(r, readRow)),
    opt(v, 'texts', (t) => list(t, readText)),
    opt(v, 'comments', (c) => list(c, readRowComment)),
    opt(v, 'prints', (p) => list(p, readPrints)),
  ];
  if (parts.some((p) => p === null)) return null;
  return Object.assign({ base }, ...parts) as WireOpenBase;
}

function readPerson(v: unknown): WirePerson | null {
  if (!isObj(v) || !isWireId(v.id) || !isLine(v.name) || v.name === '' || !isWord(v.kind)) return null;
  if (v.me !== undefined && v.me !== true) return null;
  return { id: v.id, name: v.name, kind: v.kind, ...(v.me ? { me: true as const } : {}) };
}

function readSkip(v: unknown): WireSkip | null {
  if (!isObj(v) || !isWord(v.why)) return null;
  if (v.f !== undefined && !isWireId(v.f)) return null;
  return { ...(v.f === undefined ? {} : { f: v.f }), why: v.why };
}

function readAck(v: unknown): WireAck | null {
  if (!isObj(v) || !isWireId(v.oid) || !isWireId(v.base) || !isWireId(v.row) || !isLogTime(v.at)) return null;
  const skip = opt(v, 'skip', (s) => list(s, readSkip));
  const again = opt(v, 'again', asTrue);
  if (!skip || !again) return null;
  return { oid: v.oid, base: v.base, row: v.row, at: v.at, ...skip, ...again };
}

/** The body is not the expected JSON: `too-large`, not JSON, a version this build does not know, a wrong shape. */
export type WireError = 'too-large' | 'json' | 'version' | 'shape';

export type RequestRead = { ok: true; request: SyncRequest } | { ok: false; error: WireError };

/** The version of a body: `version` when it is a number this build does not know, `shape` when there is none. */
function version(v: Obj): WireError | null {
  if (typeof v.v !== 'number' || !Number.isInteger(v.v) || v.v < 1) return 'shape';
  return v.v === WIRE_VERSION ? null : 'version';
}

/** A request as the service receives it, keys this build does not know skipped. */
export function readSyncRequest(value: unknown): RequestRead {
  if (!isObj(value)) return { ok: false, error: 'shape' };
  const bad = version(value);
  if (bad) return { ok: false, error: bad };
  if (!isDeviceId(value.dev) || !isLogTime(value.at)) return { ok: false, error: 'shape' };
  const bases = list(value.bases, readBase);
  if (!bases) return { ok: false, error: 'shape' };
  const ids = new Set(bases.map((b) => b.base));
  if (ids.size !== bases.length) return { ok: false, error: 'shape' };
  const parts = [
    opt(value, 'people', (p) => list(p, readPerson)),
    opt(value, 'acks', (a) => list(a, readAck)),
    opt(value, 'imageApplications', readImageApplications),
    opt(value, 'mediaBindings', readMediaBindings),
    opt(value, 'take', asTrue),
    opt(value, 'partialHave', asTrue),
    opt(value, 'seen', readSeen),
    opt(value, 'capabilities', (caps) => list(caps, asWord, 64)),
  ];
  if (parts.some((p) => p === null)) return { ok: false, error: 'shape' };
  return {
    ok: true,
    request: Object.assign({ v: 1 as const, dev: value.dev, at: value.at, bases }, ...parts) as SyncRequest,
  };
}

/** A list of plain values by field id, each a field's id. */
const readPlainValues = (v: unknown) => readValues(v, true);

/** One step of an operation: the step, `unknown` — a kind this build does not know, `null` — of the wrong shape. */
export function readStep(v: unknown): PlanStep | 'unknown' | null {
  if (!isObj(v) || typeof v.k !== 'string') return null;
  switch (v.k) {
    case 'new': {
      if (!isName(v.title)) return null;
      const values = readPlainValues(v.values);
      const defaults = readPlainValues(v.defaults);
      if (!values || !defaults) return null;
      if (v.text !== null && !isText(v.text, TEXT_MAX)) return null;
      //                                                           
      if (v.template !== undefined && v.template !== null) return null;
      if (v.n !== undefined && !(isCount(v.n) && v.n > 0)) return null;
      return {
        k: 'new',
        title: v.title,
        values,
        defaults,
        text: v.text,
        ...(v.n === undefined ? {} : { n: v.n }),
      };
    }
    case 'set':
      //                                                                                                    
      if (!isWireId(v.f) || !('was' in v) || !('now' in v) || !isLogValue(v.was) || !isPlainValue(v.now))
        return null;
      return { k: 'set', f: v.f, was: v.was, now: v.now };
    case 'add':
    case 'drop': {
      if (!isWireId(v.f) || v.f === TITLE_FIELD) return null;
      const items = list(v.items, (x) => (typeof x === 'string' && x !== '' ? x : null), STEPS_MAX);
      if (!items || items.length === 0) return null;
      return { k: v.k, f: v.f, items };
    }
    case 'text': {
      if (!(TEXT_HOWS as readonly unknown[]).includes(v.how) || !isText(v.text, TEXT_MAX)) return null;
      const how = v.how as TextHow;
      // `was` — the fingerprint of the text the step was planned on: the whole text only over the text read.
      if (!isHash(v.was)) return null;
      if (v.piece !== undefined && !(isText(v.piece, TEXT_MAX) && v.piece !== '')) return null;
      if ((how === 'replace') !== (v.piece !== undefined)) return null;
      return {
        k: 'text',
        how,
        text: v.text,
        ...(v.piece === undefined ? {} : { piece: v.piece }),
        was: v.was,
      };
    }
    case 'comment': {
      if (!isText(v.text, COMMENT_MAX) || v.text === '') return null;
      const parts = [opt(v, 'thread', asId), opt(v, 'kind', asWord)];
      if (parts.some((p) => p === null)) return null;
      return Object.assign({ k: 'comment' as const, text: v.text }, ...parts) as PlanStep;
    }
    case 'comment-edit':
      if (!isWireId(v.id) || !isWireId(v.first) || !isText(v.text, COMMENT_MAX) || v.text === '') return null;
      return { k: 'comment-edit', id: v.id, first: v.first, text: v.text };
    default:
      return 'unknown';
  }
}

/**
 * An operation left for later: of a newer version, with a step this build does not know, of the wrong shape. Neither
 * applied nor confirmed; its base, row and time when they read, so the operations of its row after it wait too (a
 * row's operations are applied only in their order, `apply.ts`).
 */
export interface LaterOp {
  oid: string;
  base?: string;
  row?: string;
  at?: string;
  why: 'newer' | 'shape';
}

function laterOf(v: Obj, why: LaterOp['why']): LaterOp {
  return {
    oid: v.oid as string,
    ...(isWireId(v.base) ? { base: v.base } : {}),
    ...(isWireId(v.row) ? { row: v.row } : {}),
    ...(isLogTime(v.at) ? { at: v.at } : {}),
    why,
  };
}

function readRepeat(v: unknown): PlanRepeat | null {
  return isObj(v) && isDay(v.done) && isDay(v.next) ? { done: v.done, next: v.next } : null;
}

/**
 * One operation: the operation, `later` — of a newer version, with a step this build does not know or of the wrong
 * shape (left for later: not applied, not confirmed), or `null` — not an operation at all (no number to name it by).
 */
export function readOp(v: unknown): WireOp | { later: LaterOp } | null {
  if (!isObj(v) || !isWireId(v.oid)) return null;
  if (typeof v.v !== 'number' || !Number.isInteger(v.v) || v.v < 1) return { later: laterOf(v, 'shape') };
  if (v.v === 2) {
    const op = readOpV2(v, readStep);
    return op === 'unknown' ? { later: laterOf(v, 'newer') } : (op ?? { later: laterOf(v, 'shape') });
  }
  if (v.v !== PLAN_VERSION) return { later: laterOf(v, 'newer') };
  if (Object.hasOwn(v, 'source') || Object.hasOwn(v, 'githubProof')) return { later: laterOf(v, 'newer') };
  const bad = { later: laterOf(v, 'shape') };
  if (!isLogTime(v.at) || !isWord(v.role) || !isWireId(v.base) || !isWireId(v.row)) return bad;
  if (v.by !== undefined && !isWireId(v.by)) return bad;
  if (!Array.isArray(v.do) || v.do.length === 0 || v.do.length > STEPS_MAX) return bad;
  const steps: PlanStep[] = [];
  let unknown = false;
  for (const raw of v.do) {
    const step = readStep(raw);
    if (step === null) return bad;
    if (step === 'unknown') unknown = true;
    else steps.push(step);
  }
  if (unknown) return { later: laterOf(v, 'newer') };
  const repeat = opt(v, 'repeat', readRepeat);
  if (!repeat) return bad;
  return {
    v: PLAN_VERSION,
    oid: v.oid,
    at: v.at,
    role: v.role,
    ...(v.by === undefined ? {} : { by: v.by }),
    base: v.base,
    row: v.row,
    do: steps,
    ...repeat,
  };
}

function readWant(v: unknown): WireWant | null {
  if (!isObj(v) || !isWireId(v.base)) return null;
  const parts = [
    opt(v, 'rows', (r) => list(r, asId)),
    opt(v, 'texts', (t) => list(t, asHash)),
    opt(v, 'comments', (c) => list(c, asHash)),
    opt(v, 'schema', asTrue),
  ];
  if (parts.some((p) => p === null)) return null;
  return Object.assign({ base: v.base }, ...parts) as WireWant;
}

function readHave(v: unknown): SyncAnswer['have'][number] | null {
  if (!isObj(v) || !isWireId(v.base)) return null;
  const parts = list(v.parts, readPartSize);
  const partial = opt(v, 'partial', asTrue);
  return parts && partial && { base: v.base, parts, ...partial };
}

function readClose(v: unknown): WireClose | null {
  if (!isObj(v) || !isWireId(v.base) || typeof v.accepted !== 'boolean' || !isObj(v.current)) return null;
  const { on } = v.current;
  const time = opt(v.current, 'at', asTime);
  if (typeof on !== 'boolean' || !time || v.accepted === on) return null;
  return { base: v.base, accepted: v.accepted, current: { on, ...time } };
}

export type AnswerRead =
  | {
      ok: true;
      answer: SyncAnswer;
      /** Operations this build leaves for later: not applied, not confirmed. */
      later: LaterOp[];
    }
  | { ok: false; error: WireError };

/* 
                                                                                                                    
                                                                                                                   
                                                                                                    
 */
export function readSyncAnswer(value: unknown): AnswerRead {
  if (!isObj(value)) return { ok: false, error: 'shape' };
  const bad = version(value);
  if (bad) return { ok: false, error: bad };
  if (!isLogTime(value.at)) return { ok: false, error: 'shape' };
  const have = list(value.have, readHave);
  const want = list(value.want, readWant);
  const acked = list(value.acked, asId);
  const closes = opt(value, 'closes', (v) => list(v, readClose));
  const seq = opt(value, 'seq', asCount);
  const capabilities = opt(value, 'capabilities', (caps) => list(caps, asWord, 64));
  const configAck = opt(value, 'configAck', (acks) => list(acks, readConfigAck));
  const mediaLimits = opt(value, 'mediaLimits', readMediaLimits);
  const policyAck = opt(value, 'policyAck', (acks) =>
    list(acks, readFeaturePolicyAck, FEATURE_POLICY_ACKS_MAX),
  );
  if (
    !have ||
    !want ||
    !acked ||
    !closes ||
    !seq ||
    !capabilities ||
    !configAck ||
    !mediaLimits ||
    !policyAck ||
    !Array.isArray(value.ops)
  )
    return { ok: false, error: 'shape' };
  if (value.ops.length > SYNC_OPS_MAX) return { ok: false, error: 'too-large' };
  if (
    new Set(have.map((base) => base.base)).size !== have.length ||
    (closes.closes && new Set(closes.closes.map((close) => close.base)).size !== closes.closes.length)
  )
    return { ok: false, error: 'shape' };
  if (
    policyAck.policyAck &&
    new Set(policyAck.policyAck.map((ack) => ack.base)).size !== policyAck.policyAck.length
  )
    return { ok: false, error: 'shape' };
  const ops: WireOp[] = [];
  const later: LaterOp[] = [];
  const seen = new Map<string, { text: string | null }>();
  for (const raw of value.ops) {
    const protectedOp =
      isObj(raw) &&
      ((raw.v !== undefined && raw.v !== 1) ||
        Object.hasOwn(raw, 'source') ||
        Object.hasOwn(raw, 'githubProof'));
    const op = readOp(raw);
    if (op === null) {
      if (protectedOp) return { ok: false, error: 'shape' };
      continue;
    }
    if (
      protectedOp &&
      'later' in op &&
      (!isWireId(op.later.base) || !isWireId(op.later.row) || !isLogTime(op.later.at))
    )
      return { ok: false, error: 'shape' };
    const oid = 'later' in op ? op.later.oid : op.oid;
    const text = exactCanonicalJson(raw, WIRE_MAX);
    const prior = seen.get(oid);
    if (prior) {
      if (text === null || prior.text === null || text !== prior.text) return { ok: false, error: 'shape' };
      continue;
    }
    seen.set(oid, { text });
    if ('later' in op) later.push(op.later);
    else ops.push(op);
  }
  // A missing or unreadable new envelope holds v2 only. It cannot reinterpret it as v1 or affect old v1 payloads.
  const contexts = new Map<string, OpContext | null>();
  const rawContexts =
    Array.isArray(value.opContexts) && value.opContexts.length <= SYNC_OPS_MAX ? value.opContexts : [];
  let unknownContexts =
    Object.hasOwn(value, 'opContexts') &&
    (!Array.isArray(value.opContexts) || value.opContexts.length > SYNC_OPS_MAX);
  for (const raw of rawContexts) {
    const context = readOpContext(raw);
    const oid = isObj(raw) && isWireId(raw.oid) ? raw.oid : null;
    if (!oid) {
      unknownContexts = true;
      continue;
    }
    if (contexts.has(oid)) {
      const old = contexts.get(oid);
      if (!context || !old || stableJson(context) !== stableJson(old)) contexts.set(oid, null);
    } else contexts.set(oid, context);
  }
  const opContexts: OpContext[] = [];
  for (let index = ops.length - 1; index >= 0; index--) {
    const op = ops[index]!;
    if (op.v !== 2) continue;
    const context = contexts.get(op.oid);
    // Full operationHash verification is async in verifyOpContext/authorizeOpV2 before any executable permit.
    if (
      unknownContexts ||
      !context ||
      !opContextPairs(context, op) ||
      !isWireId(value.epoch) ||
      context.epoch !== value.epoch
    ) {
      later.push(laterOf(op as unknown as Obj, 'shape'));
      ops.splice(index, 1);
    } else opContexts.unshift(context);
  }
  const lease = opt(value, 'lease', asTime);
  const leaseMs = opt(value, 'leaseMs', asDuration);
  const more = opt(value, 'more', asTrue);
  const epoch = opt(value, 'epoch', asId);
  if (!lease || !leaseMs || !more || !epoch) return { ok: false, error: 'shape' };
  return {
    ok: true,
    answer: {
      v: 1,
      at: value.at,
      have,
      want,
      ops,
      ...lease,
      ...leaseMs,
      ...more,
      acked,
      ...epoch,
      ...closes,
      ...seq,
      ...capabilities,
      ...configAck,
      ...policyAck,
      ...mediaLimits,
      ...(Object.hasOwn(value, 'opContexts') ? { opContexts } : {}),
    },
    later,
  };
}

/** A body as it came: the size first, then JSON, then the shape. */
function readBody<T>(
  body: string | Uint8Array,
  read: (v: unknown) => T,
): T | { ok: false; error: WireError } {
  const size = typeof body === 'string' ? utf8Length(body) : body.byteLength;
  if (size > WIRE_MAX) return { ok: false, error: 'too-large' };
  let json: unknown;
  try {
    json = JSON.parse(
      typeof body === 'string' ? body : new TextDecoder('utf-8', { fatal: true }).decode(body),
    );
  } catch {
    return { ok: false, error: 'json' };
  }
  return read(json);
}

export const readSyncRequestBody = (body: string | Uint8Array): RequestRead =>
  readBody(body, readSyncRequest);
export const readSyncAnswerBody = (body: string | Uint8Array): AnswerRead => readBody(body, readSyncAnswer);

// --- Making what goes up ----------------------------------------------------------------------------------------

/** Keys of `base.json` that hold a path on the device: they do not go. */
const BASE_PATH_KEYS = ['migratedFrom'];

/**
 * The schema of a base as it goes, or `null` when the base is not open to agents (`agents: true` in `base.json`):
 * then nothing of it goes but its id.
 */
export function wireSchema(
  baseJson: Record<string, unknown>,
  fields: Record<string, unknown>[],
): WireSchema | null {
  if (baseJson.agents !== true || !isWireId(baseJson.id)) return null;
  const base = { ...baseJson };
  for (const key of BASE_PATH_KEYS) delete base[key];
  const sorted = [...fields].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return { hash: textHash(stableJson({ base, fields: sorted })), base, fields: sorted };
}

/**
 * Where a link of a value or a text leads: a row of an open base (kept as written), a row of a closed base (goes bare,
 * `[[<rowId>]]`: its title does not leave the device), anything else — a file, a note (goes by its name only).
 */
export type LinkSight = (path: string) => 'open' | 'closed' | 'other';

/** The last part of a path, without `.md`: what a link to a file or a note keeps. */
function baseName(path: string): string {
  const name = path.split(/[\\/]/).pop() || path;
  return name.replace(/\.md$/i, '');
}

/** A Markdown link or embed `[text](target "title")`, as Obsidian reads one (`links.ts`). */
const MD_LINK = /(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^)\s]+)(\s+"[^"\n]*")?\)/g;

function mdTarget(raw: string): string {
  const bare = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw;
  try {
    return decodeURI(bare);
  } catch {
    return bare;
  }
}

/* 
                                                                                                                     
                                                                                                                      
                                                                                                                   
                                                                                  
 */
export function bareLinks(text: string, sight: LinkSight): string {
  let out = projectInlineUris(text);
  if (out.includes('[[')) {
    out = rewriteLinks(out, (path, _label) => {
      const seen = sight(path);
      if (seen === 'open') return null;
      if (seen === 'closed') return [path, null];
      return [baseName(path), null];
    });
  }
  if (out.includes('](')) {
    out = out.replace(MD_LINK, (whole, bang: string, label: string, raw: string, title?: string) => {
      const target = mdTarget(raw);
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return whole;
      const hash = target.indexOf('#');
      const path = hash < 0 ? target : target.slice(0, hash);
      if (!path) return whole;
      const sub = hash < 0 ? '' : target.slice(hash);
      const file = path.split(/[\\/]/).pop() || path;
      const closed = sight(baseName(path)) === 'closed';
      const next = `${file}${sub}`.replace(/[ ()<>]/g, (c) => encodeURIComponent(c));
      return `${bang}[${closed ? '' : label}](${next}${closed ? '' : (title ?? '')})`;
    });
  }
  return out;
}

/** A value with every text in it as it may go (`bareLinks`), not clipped. A clipped value stays as it is. */
export function wireForm(value: unknown, sight: LinkSight): unknown {
  const walk = (v: unknown): unknown =>
    typeof v === 'string' ? bareLinks(v, sight) : Array.isArray(v) ? v.map(walk) : v;
  return isClipped(value) ? value : walk(value);
}

/* 
                                                                                                                   
                                                                                    
 */
export function wireValue(value: unknown, sight: LinkSight): WireValue {
  if (isClipped(value)) return value as WireValue;
  const seen = wireForm(value, sight);
  if (seen === undefined || seen === null || seen === '') return null;
  if (Array.isArray(seen) && seen.length === 0) return null;
  if (typeof seen === 'number' && !Number.isFinite(seen)) return String(seen);
  const text = typeof seen === 'string' ? seen : (JSON.stringify(seen) ?? '');
  if (isPlainValue(seen) && text.length <= VALUE_WIRE_MAX) return seen;
  return { cut: text.slice(0, 200), len: text.length, hash: textHash(text) };
}

/** A wiki link or embed, as `links.ts` reads them. */
const WIKI_LINK = /!?\[\[[^\]|#]+(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

/** Every wiki and Markdown link of a text, as written. */
function linksIn(text: string): string[] {
  const out: string[] = [];
  if (text.includes('[[')) for (const m of text.matchAll(WIKI_LINK)) out.push(m[0]);
  if (text.includes('](')) for (const m of text.matchAll(MD_LINK)) out.push(m[0]);
  return out;
}

/* 
                                                                                                                    
                                                                                                                    
                                                                                                                     
                                                                                                                
 */
export function restoreLinks(text: string, originals: readonly string[], sight: LinkSight): string {
  if (!text.includes('[[') && !text.includes('](')) return text;
  const back = new Map<string, string | null>();
  for (const original of originals)
    for (const link of linksIn(original)) {
      const form = bareLinks(link, sight);
      if (form === link) continue;
      const had = back.get(form);
      back.set(form, had === undefined || had === link ? link : null);
    }
  if (!back.size) return text;
  const put = (m: string) => back.get(m) ?? m;
  return text.replace(WIKI_LINK, put).replace(MD_LINK, put);
}

/** The texts of a value: what `restoreLinks` takes its links from. */
export function valueTexts(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return Array.isArray(value) ? value.flatMap(valueTexts) : [];
}

/** A value an agent sent with its links put back (`restoreLinks`) from the device's own values. */
export function restoreValue(value: unknown, originals: readonly string[], sight: LinkSight): unknown {
  if (typeof value === 'string') return restoreLinks(value, originals, sight);
  return Array.isArray(value) ? value.map((v) => restoreValue(v, originals, sight)) : value;
}

/** A clipped start of a value as it may go: its links bare, a link cut at its end left out. */
function wireCut(cut: string, sight: LinkSight): string {
  const bare = bareLinks(cut, sight);
  const open = bare.lastIndexOf('[[');
  return open > bare.lastIndexOf(']]') ? bare.slice(0, open) : bare;
}

/** A value of a log line as it may go: links bare, a clipped one's start too (its hash stays the device's). */
function wireLineValue(value: LogValue, sight: LinkSight): LogValue {
  if (isClipped(value)) {
    const c = value as { cut: string; len: number; hash: string };
    return { cut: wireCut(c.cut, sight), len: c.len, hash: c.hash };
  }
  return wireForm(value, sight) as LogValue;
}

/* 
                                                                                                                      
                                                                                                                  
                                                                                                                 
 */
export type WireLogLineProjection =
  | { kind: 'line'; text: string }
  /** Legacy v1 unknown/broken lines retain the previous byte accounting contract. */
  | { kind: 'skipped'; reason: 'unknown' | 'broken' }
  /** A signed or future line must never be acknowledged as an empty skipped line. */
  | { kind: 'held'; reason: 'unknown' | 'broken' | 'signed-projection' };

/** Explicit hold port for chunk callers; no signed value is redacted under its original signature. */
export function wireLogLineProjection(text: string, sight: LinkSight): WireLogLineProjection {
  const rawText = text.replace(/\r?\n$/, '');
  const parsed = parseLogLine(rawText);
  if (parsed.kind !== 'line') {
    let protectedLine = false;
    try {
      const raw: unknown = JSON.parse(rawText);
      protectedLine = isObj(raw) && (raw.v !== 1 || Object.hasOwn(raw, 'githubProof'));
    } catch {
      // Malformed legacy JSON keeps its former behavior. No supported proof line is written malformed.
    }
    return { kind: protectedLine ? 'held' : 'skipped', reason: parsed.kind };
  }
  const line = parsed.line;
  if (line.op === 'row.set') {
    if ('githubProof' in line) {
      for (const value of [line.was, line.now]) {
        const exact = stableJson(value);
        if (
          [wireForm(value, sight), wireValue(value, sight), wireLineValue(value, sight)].some(
            (projected) => stableJson(projected) !== exact,
          )
        )
          return { kind: 'held', reason: 'signed-projection' };
      }
      return { kind: 'line', text: logLineText(line) };
    }
    // Imported provenance is kept locally. Only the documented source keys cross the wire.
    const source = line.source;
    const provenance = source
      ? {
          source: {
            kind: source.kind,
            id: source.id,
            workspace: source.workspace,
            originalAt: source.originalAt,
            ...(source.actorId === undefined ? {} : { actorId: source.actorId }),
            sourceHash: source.sourceHash,
          },
        }
      : {};
    return {
      kind: 'line',
      text: logLineText({
        ...line,
        ...provenance,
        was: wireLineValue(line.was, sight),
        now: wireLineValue(line.now, sight),
      }),
    };
  }
  if (line.op === 'row.repair')
    return {
      kind: 'line',
      text: logLineText({
        ...line,
        bad: wireLineValue(line.bad, sight),
        now: wireLineValue(line.now, sight),
      }),
    };
  return { kind: 'line', text: logLineText(line) };
}

/** Compatibility wrapper for readers; senders must use the explicit hold port above. */
export function wireLogLine(text: string, sight: LinkSight): string | null {
  const projected = wireLogLineProjection(text, sight);
  return projected.kind === 'line' ? projected.text : null;
}

/** What a device knows of a row, to make its snapshot. */
export interface RowSnapshotInput {
  row: string;
  /** When the snapshot is taken. */
  at: string;
  title: string;
  /** Values by field id, as the note holds them (the number under its field). */
  values: Record<string, unknown>;
  /** By field id (`TITLE_FIELD` for the title, `@text`, `@comments`, `@deleted`): the time of the last line about it. */
  times: Record<string, string>;
  /** The page text in the file. */
  body: string;
  comments: readonly FileComment[];
  /** The row's stamps, when the note has them. */
  created?: string;
  edited?: string;
  deleted?: boolean;
}

/** A comment as it goes: its links as they may go, the files and the rest of the device's own left out. */
export function wireComment(c: FileComment, sight: LinkSight): WireComment {
  const out: Record<string, unknown> = {};
  const provenance = c.source === undefined ? undefined : commentSourceForRead(c.source);
  if (c.source !== undefined && !provenance) throw new RangeError('Unreadable historical comment source');
  for (const key of COMMENT_KEYS) {
    const value = (c as unknown as Record<string, unknown>)[key];
    if (value === undefined || value === null || value === false) continue;
    if (key === 'quote' && typeof value === 'string' && value.length === QUOTE_MAX)
      checkTruncatedInlineUriQuote(value);
    if (key === 'source') {
      const source = provenance!;
      for (const person of [source.author, source.onBehalfOf])
        if (person) person.name = wireForm(person.name, sight) as string;
      out.source = source;
      continue;
    }
    if (key === 'quote' && c.source && typeof value === 'string') {
      out.quote = (wireForm(value, sight) as string).slice(0, QUOTE_MAX);
      continue;
    }
    out[key] =
      key === 'text' || key === 'quote'
        ? bareLinks(typeof value === 'string' ? value : JSON.stringify(value), sight)
        : value;
  }
  return out as unknown as WireComment;
}

/** A comment's fingerprint: of what goes of it. The service asks for a comment by it. */
export const commentPrint = (c: WireComment): string => textHash(stableJson(c));

/** A row's comments as they go apart from its snapshot. */
export function wireComments(
  row: string,
  comments: readonly FileComment[],
  sight: LinkSight,
): WireRowComment[] {
  return comments.map((c) => ({ row, comment: wireComment(c, sight) }));
}

/** A row's snapshot as it goes. The text's fingerprint is of the text in the file, as the log's `row.text` keeps it. */
export function wireRow(input: RowSnapshotInput, sight: LinkSight): WireRow {
  const all: Record<string, unknown> = {
    ...input.values,
    [TITLE_FIELD]: input.title.replace(/[\r\n]+/g, ' '),
  };
  if (input.created) all['@created'] = input.created;
  if (input.edited) all['@edited'] = input.edited;
  const values: Record<string, WireValue> = {};
  for (const key of Object.keys(all).sort()) {
    const value = wireValue(all[key], sight);
    if (value !== null) values[key] = value;
  }
  const times: Record<string, string> = {};
  for (const key of Object.keys(input.times).sort()) times[key] = input.times[key]!;
  return {
    row: input.row,
    at: input.at,
    values,
    times,
    text: { hash: textHash(input.body), length: input.body.length },
    talk: input.comments.map((c) => [c.id, commentPrint(wireComment(c, sight))]),
    ...(input.deleted ? { deleted: true as const } : {}),
  };
}

/** A page text as it goes, or `null` when it is longer than `TEXT_WIRE_MAX` (it stays; the agent sees its length). */
export function wireText(body: string, sight: LinkSight): WireText | null {
  // Keep the existing too-long-text/length-only path before allocating Markdown source maps for inline bytes.
  if (hasInlineUriCandidate(body) && (body.length > TEXT_WIRE_MAX || utf8Length(body) > TEXT_WIRE_MAX))
    return null;
  const sent = bareLinks(body, sight);
  if (utf8Length(sent) > TEXT_WIRE_MAX) return null;
  return { hash: textHash(body), body: sent };
}

/** A row's fingerprint: of everything in its snapshot but the time the snapshot was taken. */
export function rowPrint(row: WireRow): string {
  const { at: _at, ...rest } = row;
  return textHash(stableJson(rest));
}

/** Fingerprints of all rows of a base, in pages of `PRINT_PAGE` rows by id. */
export function printPages(rows: readonly WireRow[], size = PRINT_PAGE): WirePrints[] {
  const sorted = rows.map((r): [string, string] => [r.row, rowPrint(r)]).sort(([a], [b]) => (a < b ? -1 : 1));
  if (sorted.length === 0) return [{ from: '', to: null, rows: [] }];
  const pages: WirePrints[] = [];
  for (let i = 0; i < sorted.length; i += size) {
    const next = sorted[i + size];
    pages.push({
      from: i === 0 ? '' : sorted[i]![0],
      to: next ? next[0] : null,
      rows: sorted.slice(i, i + size),
    });
  }
  return pages;
}

// --- Parts of a log on both ends --------------------------------------------------------------------------------

/** The key of a part: its file name without `.jsonl` (`<dev>-<YYYY-MM>-<NNN>`). Never a path. */
export function partKey(ref: WirePartRef): string {
  return `${ref.dev}-${ref.month}-${String(ref.n).padStart(3, '0')}`;
}

/** What the service holds of a part: the lines as they came, and how many of the device's bytes they are. */
export interface HeldPart {
  text: string;
  size: number;
}

export type PartTake =
  /** The lines after what the service holds: the part is now this. */
  | { kind: 'append'; part: HeldPart }
  /** Every line was there already. */
  | { kind: 'repeat' }
  /** The chunk starts after the end of what the service holds: it asks for the lines between. */
  | { kind: 'gap' }
  /** The chunk starts inside what the service holds and goes past it: nothing is taken, the device sends on from `have`. */
  | { kind: 'overlap' };

/**
 * What the service does with a chunk of a part it holds `held` of: appends only at its end, a repeat is harmless, a
 * hole is asked for. The offsets are the device's bytes (the lines go written again, decision (a)): a chunk that does
 * not start where the service's copy ends is never cut — the device sends again from the offset the answer gives.
 */
export function takePart(held: HeldPart, chunk: { at: number; to: number; text: string }): PartTake {
  if (chunk.at > held.size) return { kind: 'gap' };
  if (chunk.to <= held.size) return { kind: 'repeat' };
  if (chunk.at < held.size) return { kind: 'overlap' };
  return { kind: 'append', part: { text: held.text + chunk.text, size: chunk.to } };
}
