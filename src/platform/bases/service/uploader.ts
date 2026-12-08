//                                                                                                  
//                                                                                                                   
// cut into bodies of at most 256 KB (`chunk.ts`). A round reads what changed and sends it:
//
// - a base goes only when it is open here: `agents: true` in its `base.json` and the person's act of opening recorded
//   for its id (`opened.ts`, the rule of the copy). A base not open sends not one byte; a base of a newer Buba is
//                                                                                                                       
//   — for a base this device sent, or one whose log says the service has it and whose record is later than that
//   `svc.on` — goes as its id, `closed` and the record's time: the service drops it; then `svc.off` is written to its
//   log. A record not read (a newer Buba's, a failed read, missing for a moment) is no word: neither sent nor closed.
//   Every entry of an open base carries the time it was opened, so the service keeps the latest word. The first answer
//   that took an open base writes `svc.on` (the service's device id) when the log does not say so yet;
// - the schema when its fingerprint changed; the parts of the log from the marks the service confirmed (each known line
//   written again with its links as they may go, an unknown one withheld; the marks count this device's bytes; a base
//                                                                                                
// - the snapshots of rows: all of a base the first time; then the rows that changed (the note, its discussion, the
//   times of its log), the rows the service asks for, «deleted» for a row sent before and gone, or asked for and not
//   here (a row deleted while Obsidian was closed: the service asks for every row it holds alive that a page of
//                                                                                                                    
//                      
// - page texts and comments apart: all the first time, then the ones the service asks for (`want`) and the new ones of
//   a row this device sent in this session — so a long page or discussion never holds a row back;
// - the people when they changed; at start and every hour the pages of row fingerprints (the service asks for the rows
//   that differ) and a probe of each part sent whole (its last line again: the service answers what it holds, and a
//   service back from a copy gets the rest);
//                                                                                                         
//   confirmations with each row's fresh snapshot in requests of their own, before the rest; each answer handed to it
//   (`take`, not awaited, with the time its request left), then what the service took of the confirmations (`sent`);
//   the service's `more` of operations starts another round at once only after an application that confirmed
//                                   
//
// Nothing is counted sent before the service's signed answer took it: an answer lost anywhere sends the same again
// (the service takes a repeat as nothing new), so after any break the service ends in the same state. What the service
// confirmed of the log is kept on the device (local storage, keyed by the pair), the rest of the memory lives for the
// session. A round yields to the interface between rows; the schedule (`UploadSchedule`) runs it at start once Sync
// settled, after this device wrote its log, every 30 s while Obsidian is on screen and on return to the screen, never
// while Sync is busy (checked before every round of a burst); a failure is tried again after 5 s, then twice as late up
// to 5 minutes.
import { hasMilestoneData } from '../../../core/bases/milestone-model.ts';
import type { BaseInfo } from '../../../core/bases/base.ts';
import type { FieldSchema } from '../../../core/bases/fields.ts';
import type { OrderedLine } from '../../../core/bases/log/fold.ts';
import { parseLog, type LogAction } from '../../../core/bases/log/line.ts';
import { utf8Length } from '../../../core/bases/log/parts.ts';
import {
  packSync,
  marksFromAnswer,
  type LocalPart,
  type SendMarks,
  type SyncBaseInput,
} from '../../../core/link/chunk.ts';
import {
  commentPrint,
  partKey,
  PRINT_PAGE,
  readSyncAnswer,
  stableJson,
  wireSchema,
  WIRE_MAX,
  type LaterOp,
  type LinkSight,
  type SyncAnswer,
  type SyncRequest,
  type WireAck,
  type WirePartRef,
  type WirePerson,
  type WirePrints,
  type WireRow,
  type WireRowComment,
  type WireText,
  type ImageApplication,
  wireComments,
} from '../../../core/link/wire.ts';
import { textHash } from '../../../core/bases/ids.ts';
import { heldConfirmation, heldFor, historyHolds, type HeldBarrier } from '../../../core/link/held.ts';
import { InlineUriProjectionHold } from '../../../core/link/inline-uri-projection.ts';
import type { CallOptions, CallResult } from './client.ts';
import { retryDelay } from './client.ts';
import {
  goneRow,
  numberField,
  rowTimes,
  snapshotOf,
  valueKeys,
  type RowRead,
  type RowSnapshot,
} from './snapshot.ts';
import type { OpenRead } from './opened.ts';
import type { LocalStore, PairStore, PairState } from './state.ts';
import { readFeaturePolicy } from '../../../core/link/features.ts';
import type { DeviceFeatureSession } from './feature-session.ts';
import { captureDeviceDelivery, type DeviceDelivery } from './operation-delivery.ts';
import { evaluateGithubConfig } from '../../../core/bases/github-config.ts';
import type { KnownStatusAnchor, StatusAnchor } from '../../../core/link/status-anchor.ts';

/** The exchange's path under the service's space. */
export const SYNC_PATH = '/v1/device/sync';
/** A round while Obsidian is open and on screen. */
export const TICK_MS = 30_000;
/** The pages of row fingerprints and the probe of the log: at start and then this often. */
export const PRINTS_MS = 60 * 60_000;
/** A round waits this long while Sync is busy, and after a poke (its log written, back on screen). */
export const QUIET_RETRY_MS = 5_000;
export const POKE_MS = 1_000;
/** Rounds one after another while the service asks for more; then the next tick. */
export const BURST_MAX = 8;
export const ROUND_REQUESTS_MAX = 8;
export const UPLOAD_HOUR_MS = 60 * 60_000;
export const UPLOAD_HOUR_BYTES = 32 * 1024 * 1024;
export const UPLOAD_HOUR_REQUESTS = 240;
const UPLOAD_USAGE_KEY = 'buba-agents-upload-usage';
const EPOCH_CHANGE_MS = UPLOAD_HOUR_MS;
const WANTS_PER_BASE_MAX = 4096;
type Charge = { origin: string; at: number; bytes: number };
/** Rows read between two yields to the interface. */
const YIELD_ROWS = 200;
/** Local storage key of what the service confirmed. */
export const UPLOAD_STATE_KEY = 'buba-agents-upload';

/** A part of a base's log on disk: its name's three parts and its size in bytes. */
export interface PartOnDisk {
  ref: WirePartRef;
  size: number;
}

/** What a round reads: the vault (`vaultUploadSource`), or a vault in memory in tests. */
export interface UploadSource {
  /** Refresh device-local format evidence before planning and immediately before sending. */
  ready?(): Promise<void>;
  /** Last synchronous gate at the actual transport call, after signing/preparation awaits. */
  canCommit?(): boolean;
  /** Current durable observation only; absent/unknown explicitly clears earlier known eligibility. */
  statusAnchor?(base: string, row: string): { anchor: KnownStatusAnchor | null; current(): boolean };
  prepareObservations?(open: ReadonlySet<string>): Promise<void>;
  /** This device's id in the logs. */
  readonly device: string;
  bases(): readonly BaseInfo[];
  /** A base of a newer Buba: read-only here, neither sent nor closed. */
  newer(baseId: string): boolean;
  /**
   * The records of the switch (`opened.ts`, `readOpenWords`): base id → opened or closed by a person and when;
   * `unknown` — a record not read. A base without a record is not there.
   */
  opened(): Promise<ReadonlyMap<string, OpenRead>>;
  policy(baseId: string): Promise<Record<string, unknown> | null>;
  /** `base.json` and the field files as objects; `null` — not there. */
  schema(
    baseId: string,
  ): Promise<{ base: Record<string, unknown>; fields: Record<string, unknown>[] } | null>;
  parts(baseId: string): Promise<PartOnDisk[]>;
  partText(baseId: string, ref: WirePartRef): Promise<string>;
  /** The base's log, in order. The same array while nothing changed (a new one — the times are counted again). */
  lines(baseId: string): Promise<readonly OrderedLine[]>;
  fields(baseId: string): readonly FieldSchema[];
  rows(baseId: string): readonly string[];
  /** Changes whenever the row's note or its discussion changes; cheap (no read). */
  rowStamp(baseId: string, rowId: string): string;
  readRow(baseId: string, rowId: string): Promise<RowRead | null>;
  /** Fresh check just before publishing an authoritative row, fingerprint or acknowledgement. */
  checkRowFormat?(baseId: string, rowId: string): Promise<void>;
  people(): readonly WirePerson[];
  sight(open: ReadonlySet<string>): LinkSight;
  /** Monotonic generation of link resolution/open policy; production source increments it on vault/cache events. */
  sightGeneration(): number;
  /** Monotonic invalidation for every device's raw log parts, separate from link resolution. */
  historyGeneration(): number;
  /** Adds a line to the base's log (`svc.on`, `svc.off`). */
  addLine(baseId: string, action: LogAction): void;
}

/** What goes back of the operations applied: each row's confirmations with its fresh snapshot, by base. */
export interface ExchangeReports {
  acks: readonly WireAck[];
  /** Native completion waits until the service has durably received its original history bytes. Local-only. */
  nativeAcks?: readonly string[];
  bases: readonly {
    base: string;
    rows: readonly WireRow[];
    texts: readonly WireText[];
    comments: readonly WireRowComment[];
  }[];
}

/*                                                                                               */
export interface ExchangeHooks {
  /*                                                                                                                  */
  wantsOps(): boolean;
  /**
   * Confirmations to send now with the fresh snapshots of their rows. Asked once per round and packed before the
   * rest, so a row's confirmation and its snapshot reach the service together.
   */
  reportInput(): ExchangeReports;
  prepareReports?(oids?: readonly string[]): Promise<void>;
  reportCurrent?(oid: string): boolean;
  imageApplications?(): readonly ImageApplication[];
  /* 
                                                                                                                    
                                                                                                                     
   */
  take(
    answer: SyncAnswer,
    later: readonly LaterOp[],
    sent: number,
    delivery?: DeviceDelivery | null,
  ): Promise<void>;
  /** The confirmations the service took (`answer.acked`). */
  sent(acked: readonly string[], applications?: readonly ImageApplication[]): void | Promise<void>;
  /* 
                                                                                                                    
                                                                                                                     
                                                            
   */
  follow?(): boolean;
}

/*                                                                    */
export interface SyncCaller {
  call(path: string, body: string, method?: 'POST', options?: CallOptions): Promise<CallResult>;
}

/** What a round came to. `more` — the service asked for more or has more operations: another round at once. */
export type RoundOutcome = {
  pendingCloses?: readonly string[];
  uploadLimited?: boolean;
} & (
  | { kind: 'ok'; more: boolean; requests: number; bytes: number }
  | { kind: 'idle' }
  | { kind: 'off' }
  | { kind: 'fail'; error: string; why?: string; requests: number; bytes: number }
);

/** What the device keeps between sessions: what the service of this pair confirmed. */
interface Kept {
  v: 1;
  pair: string;
  /** Bases whose first sending the service took whole. */
  sent: string[];
  /** Bases the service dropped on this device's word, until they open again. */
  dropped: string[];
  marks: SendMarks;
  /** Explicit confirmation of this exact local action, in the current epoch. */
  confirmedCloses?: Record<string, string | null>;
  /** Only receipts verified by this build for a request sent in this epoch are reusable. */
  closesEpoch?: string;
  epochChangedAt?: number;
  seq?: number;
  /*                                                                                                 */
  epoch?: string;
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

function readKept(value: unknown, pair: string): Kept {
  const empty: Kept = { v: 1, pair, sent: [], dropped: [], marks: {} };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return empty;
  const k = value as Record<string, unknown>;
  if (k.v !== 1 || k.pair !== pair || !isStrings(k.sent) || !isStrings(k.dropped)) return empty;
  const marks: SendMarks = {};
  if (typeof k.marks === 'object' && k.marks !== null && !Array.isArray(k.marks))
    for (const [base, parts] of Object.entries(k.marks as Record<string, unknown>)) {
      if (typeof parts !== 'object' || parts === null || Array.isArray(parts)) continue;
      const into: Record<string, number> = {};
      for (const [part, size] of Object.entries(parts as Record<string, unknown>))
        if (typeof size === 'number' && Number.isSafeInteger(size) && size >= 0) into[part] = size;
      marks[base] = into;
    }
  const epoch = typeof k.epoch === 'string' ? { epoch: k.epoch } : {};
  const closes = k.confirmedCloses;
  const confirmedCloses =
    typeof k.epoch === 'string' &&
    k.closesEpoch === k.epoch &&
    closes &&
    typeof closes === 'object' &&
    !Array.isArray(closes)
      ? Object.fromEntries(Object.entries(closes).filter(([, at]) => typeof at === 'string' || at === null))
      : undefined;
  const counter = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  return {
    ...k,
    v: 1,
    pair,
    sent: [...k.sent],
    dropped: [...k.dropped],
    marks,
    ...epoch,
    confirmedCloses,
    epochChangedAt: counter(k.epochChangedAt) ? k.epochChangedAt : undefined,
    seq: counter(k.seq) ? k.seq : undefined,
  };
}

/** A row as this session last read it, and what the service was told of it. */
interface RowMemo {
  stamp: string;
  timesKey: string;
  print: string;
  text: string;
  talk: string[];
  /** The fingerprint the service took for the row (a snapshot or a page of fingerprints); none — not yet. */
  known?: string;
  /** The text's fingerprint and the comments of the last snapshot the service took this session. */
  sentText?: string;
  sentTalk?: Set<string>;
  /** Sent as deleted. */
  gone?: boolean;
}

/** One open base in this session. */
interface BaseMemo {
  rows: Map<string, RowMemo>;
  /** Page text and comment fingerprints → their row: what the service asks for by fingerprint. */
  textOf: Map<string, string>;
  commentOf: Map<string, string>;
  schemaHash?: string;
  /* 
                                                                                                                     
                                                                                                             
   */
  linesRef?: readonly OrderedLine[];
  linesLength?: number;
  times: Map<string, Record<string, string>>;
  keysKey?: string;
  printsAt?: number;
  sentPages?: Set<string>;
  sentProbes?: Set<string>;
  svcChecked?: boolean;
  want: { rows: Set<string>; texts: Set<string>; comments: Set<string>; schema: boolean };
}

const newBaseMemo = (): BaseMemo => ({
  rows: new Map(),
  textOf: new Map(),
  commentOf: new Map(),
  times: new Map(),
  want: { rows: new Set(), texts: new Set(), comments: new Set(), schema: false },
});

/** Whether a base's log says the service has it: its last `svc.*` line is `svc.on`. */
export function svcOnInLog(lines: readonly OrderedLine[]): boolean {
  return svcOnAt(lines) !== null;
}

/** The time of the `svc.on` the base's log ends with (no `svc.off` after it); `null` — the log says the service has not. */
export function svcOnAt(lines: readonly OrderedLine[]): string | null {
  let at: string | null = null;
  for (const { line } of lines)
    if (line.op === 'svc.on') at = line.at;
    else if (line.op === 'svc.off') at = null;
  return at;
}

/** Pages of fingerprints from (row, fingerprint) pairs: `printPages` of `wire.ts`, from fingerprints kept. */
export function printPagesOf(
  prints: readonly (readonly [string, string])[],
  size = PRINT_PAGE,
): WirePrints[] {
  const sorted = [...prints].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (sorted.length === 0) return [{ from: '', to: null, rows: [] }];
  const pages: WirePrints[] = [];
  for (let i = 0; i < sorted.length; i += size) {
    const next = sorted[i + size];
    pages.push({
      from: i === 0 ? '' : sorted[i]![0],
      to: next ? next[0] : null,
      rows: sorted.slice(i, i + size).map(([r, p]) => [r, p]),
    });
  }
  return pages;
}

/** The byte where a part's last whole line starts: what a probe sends again. */
function lastLineStart(text: string): number {
  const end = text.endsWith('\n') ? text.length - 1 : text.length;
  const start = text.lastIndexOf('\n', end - 1) + 1;
  return utf8Length(text.slice(0, start));
}

export interface UploaderOptions {
  source: UploadSource;
  client: SyncCaller;
  pairs: PairStore;
  local: LocalStore;
  hooks?: ExchangeHooks;
  features?: DeviceFeatureSession;
  /** The device's clock, ms. */
  now?: () => number;
  /** A pause that lets the interface draw; tests pass none. */
  yieldNow?: () => Promise<void>;
  /** The largest body (tests make it small). */
  limit?: number;
}

/** One device's sending to the service it is paired with. */
export class Uploader {
  readonly #src: UploadSource;
  readonly #client: SyncCaller;
  readonly #pairs: PairStore;
  readonly #local: LocalStore;
  readonly #now: () => number;
  readonly #yield: () => Promise<void>;
  readonly #limit: number;
  readonly #features: DeviceFeatureSession | undefined;
  #hooks: ExchangeHooks | null;
  #pair: string | null = null;
  #bases = new Map<string, BaseMemo>();
  readonly #confirmedComments = new Map<string, Set<string>>();
  #commentScope: string | null = null;
  #people: string | null = null;
  #open = new Set<string>();
  #lastAt = 0;
  #closeCursor: string | undefined;
  /** Successful protocol contact for the current exact pair/offer. It never establishes feature permission. */
  #featureExchange: string | null = null;
  /** Parts already said to fall inside a line here: said once. */
  readonly #told = new Set<string>();

  constructor(options: UploaderOptions) {
    this.#src = options.source;
    this.#client = options.client;
    this.#pairs = options.pairs;
    this.#local = options.local;
    this.#hooks = options.hooks ?? null;
    this.#now = options.now ?? (() => Date.now());
    this.#yield = options.yieldNow ?? (async () => {});
    this.#limit = options.limit ?? WIRE_MAX;
    this.#features = options.features;
  }

  /*                               */
  setHooks(hooks: ExchangeHooks): void {
    this.#hooks = hooks;
  }

  #exchangeKey(state: PairState): string | null {
    return this.#features
      ? stableJson([
          state.origin,
          state.space,
          state.pair,
          state.device,
          state.serviceKey,
          this.#features.offerRevision(),
        ])
      : null;
  }

  /** The bases sent in the last round: open to agents here (`VaultRows.snapshot` takes them). */
  openBases(): ReadonlySet<string> {
    return this.#open;
  }

  #kept(pair: string): Kept {
    const kept = readKept(this.#local.load(UPLOAD_STATE_KEY), pair);
    const state = this.#pairs.get();
    const scope = stableJson(
      state ? [state.origin, state.space, state.pair, state.device, state.serviceKey] : null,
    );
    if (scope !== this.#commentScope) {
      this.#commentScope = scope;
      this.#confirmedComments.clear();
    }
    // Another pair is another service: the session's memory of what it took goes too.
    if (this.#pair !== pair) {
      this.#pair = pair;
      this.#bases = new Map();
      this.#confirmedComments.clear();
      this.#people = null;
      this.#closeCursor = undefined;
    }
    return kept;
  }

  #save(kept: Kept): void {
    this.#local.save(UPLOAD_STATE_KEY, kept);
  }

  #canExportMilestone(baseId: string): boolean {
    const base = this.#src.bases().find((base) => base.id === baseId);
    return (
      !hasMilestoneData(base, this.#src.fields(baseId)) ||
      (this.#features?.current()?.capabilities as readonly string[] | undefined)?.includes(
        'milestones-v1',
      ) === true
    );
  }
  #memo(baseId: string): BaseMemo {
    let memo = this.#bases.get(baseId);
    if (!memo) this.#bases.set(baseId, (memo = newBaseMemo()));
    return memo;
  }

  async #nativeHistorySent(ack: WireAck, marks: SendMarks, application?: ImageApplication): Promise<boolean> {
    let found = false;
    try {
      if (application?.journal.kind === 'comment') {
        const journal = application.journal;
        const row = await this.#src.readRow(ack.base, ack.row);
        const comment =
          row &&
          wireComments(ack.row, row.comments, this.#src.sight(this.#open)).find(
            (item) =>
              item.comment.id === journal.id && (item.comment.first ?? item.comment.id) === journal.first,
          );
        if (!comment) return false;
        const print = commentPrint(comment.comment);
        if (this.#confirmedComments.get(ack.base)?.has(print)) return true;
        this.#memo(ack.base).want.comments.add(print);
        return false;
      }
      for (const part of await this.#src.parts(ack.base)) {
        const text = await this.#src.partText(ack.base, part.ref);
        let offset = 0;
        for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
          offset += utf8Length(line);
          let raw: unknown;
          try {
            raw = JSON.parse(line);
          } catch {
            continue;
          }
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
          const row = raw as Record<string, unknown>;
          if (row.oid !== ack.oid) continue;
          found = true;
          if (row.row !== ack.row || offset > (marks[ack.base]?.[partKey(part.ref)] ?? 0)) return false;
        }
      }
    } catch {
      return false;
    }
    return found;
  }

  /** One round: what changed goes, the answers come back. Never throws for the network: a failure is its outcome. */
  async round(): Promise<RoundOutcome> {
    const state = this.#pairs.get();
    if (!state?.on) return { kind: 'off', pendingCloses: [], uploadLimited: false };
    const kept = this.#kept(state.pair);
    const src = this.#src;
    await src.ready?.();
    if (state.device !== src.device) return { kind: 'fail', error: 'identity', requests: 0, bytes: 0 };
    let epochAtRead = kept.epoch;
    let lostEpoch = false;
    const save = () => {
      // A newer observed epoch/pair written while an await was pending cannot be overwritten by this round.
      if (
        this.#pairs.get()?.pair !== state.pair ||
        readKept(this.#local.load(UPLOAD_STATE_KEY), state.pair).epoch !== epochAtRead
      )
        lostEpoch = true;
      if (lostEpoch) return;
      this.#save(kept);
      epochAtRead = kept.epoch;
    };
    let words: ReadonlyMap<string, OpenRead>;
    try {
      words = await src.opened();
    } catch (error) {
      // No record read, no word at all: nothing is sent and nothing closed this round.
      console.error('Buba: the records of «Open to agents» were not read', error);
      return { kind: 'fail', error: 'records', requests: 0, bytes: 0 };
    }
    const said = (id: string): { on: boolean; at: string | null } | null => {
      const word = words.get(id);
      return word === undefined || word === 'unknown' ? null : word;
    };
    const all = src.bases();
    const present = new Set(all.map((b) => b.id));
    const held = new Set(all.filter((b) => src.newer(b.id)).map((b) => b.id));
    const open = all.filter(
      (b) =>
        b.agents === true && said(b.id)?.on === true && !held.has(b.id) && this.#canExportMilestone(b.id),
    );
    const openIds = new Set(open.map((b) => b.id));
    this.#open = openIds;
    await src.prepareObservations?.(openIds);
    for (const id of [...this.#bases.keys()])
      if (!openIds.has(id)) {
        this.#bases.delete(id);
        this.#confirmedComments.delete(id);
      }
    kept.dropped = kept.dropped.filter((id) => !openIds.has(id));
    for (const [id, word] of words) if (word !== 'unknown' && word.on) delete kept.confirmedCloses?.[id];

    // A local off word is authoritative only at its own version. A newer server open can never
    // authorize bumping it. Legacy ID-only drops must be checked again against the service.
    const closeCandidates = new Map<string, string | null>();
    const closing = new Map<string, string | null>();
    for (const [id] of words) {
      const word = said(id);
      if (!word || word.on || held.has(id)) continue;
      if (
        kept.epoch &&
        kept.closesEpoch === kept.epoch &&
        kept.confirmedCloses &&
        Object.hasOwn(kept.confirmedCloses, id) &&
        kept.confirmedCloses[id] === word.at
      ) {
        closeCandidates.set(id, word.at);
        continue;
      }
      if (
        kept.sent.includes(id) ||
        kept.dropped.includes(id) ||
        Object.hasOwn(kept.marks, id) ||
        (present.has(id) &&
          word.at !== null &&
          (await src.lines(id)).some(({ line }) => line.op === 'svc.on' && line.svc === state.svc))
      ) {
        closeCandidates.set(id, word.at);
        closing.set(id, word.at);
      }
    }
    const forgetCloses = () => {
      kept.confirmedCloses = {};
      delete kept.closesEpoch;
      for (const [id, word] of closeCandidates) closing.set(id, word);
    };
    // Reads after the round's last await: another action can replace a close while its log is read,
    // or while an earlier base of the same response is being handled. Never publish that new action as done.
    const pending = async () => {
      try {
        const latest = await src.opened();
        if (readKept(this.#local.load(UPLOAD_STATE_KEY), state.pair).epoch !== kept.epoch) lostEpoch = true;
        const ids = new Set([
          ...closeCandidates.keys(),
          ...closing.keys(),
          ...kept.sent,
          ...kept.dropped,
          ...Object.keys(kept.marks),
        ]);
        for (const id of ids) {
          const word = latest.get(id);
          if (!word || word === 'unknown') continue;
          if (word.on) closing.delete(id);
          else if (
            !lostEpoch &&
            kept.epoch &&
            kept.closesEpoch === kept.epoch &&
            Object.hasOwn(kept.confirmedCloses ?? {}, id) &&
            kept.confirmedCloses![id] === word.at
          )
            closing.delete(id);
          else closing.set(id, word.at);
        }
      } catch {
        // Unreadable current words cannot certify the previous snapshot either.
        for (const [id, at] of closeCandidates) closing.set(id, at);
      }
      return { pendingCloses: [...closing.keys()] };
    };
    const seen =
      kept.epoch !== undefined && kept.seq !== undefined
        ? { seen: { epoch: kept.epoch, seq: kept.seq } }
        : {};
    const protocol = {
      partialHave: true as const,
      ...seen,
      ...(this.#features ? { capabilities: this.#features.offer() } : {}),
    };
    await this.#hooks?.prepareReports?.();
    const pendingReports = this.#hooks?.reportInput() ?? { acks: [], bases: [] };
    const imageApplications = [...(this.#hooks?.imageApplications?.() ?? [])];
    const reportedIds = new Set(pendingReports.acks.map((ack) => ack.oid));
    const pendingAcks: readonly WireAck[] = [
      ...pendingReports.acks,
      ...imageApplications
        .filter((application) => !reportedIds.has(application.oid))
        .map((application) => ({
          oid: application.oid,
          base: application.base,
          row: application.row,
          at: new Date(this.#now()).toISOString(),
        })),
    ];
    const native = new Set([
        ...(pendingReports.nativeAcks ?? []),
        ...imageApplications.map((application) => application.oid),
      ]),
      waitingNative = new Set<string>();
    for (const ack of pendingAcks)
      if (
        native.has(ack.oid) &&
        !(await this.#nativeHistorySent(
          ack,
          kept.marks,
          imageApplications.find((application) => application.oid === ack.oid),
        ))
      )
        waitingNative.add(ack.oid);
    const eligible = pendingAcks.filter((ack) => !waitingNative.has(ack.oid));
    const eligibleRows = new Set(eligible.map((ack) => `${ack.base}\n${ack.row}`));
    const reports = {
      acks: eligible,
      bases: pendingReports.bases
        .map((base) => ({
          ...base,
          rows: base.rows.filter((row) => eligibleRows.has(`${base.base}\n${row.row}`)),
          comments: base.comments.filter((comment) => eligibleRows.has(`${base.base}\n${comment.row}`)),
          texts: eligible.some((ack) => ack.base === base.base) ? base.texts : [],
        }))
        .filter((base) => base.rows.length || base.comments.length || base.texts.length),
    };
    const exchangeKey = this.#exchangeKey(state);
    const negotiate = exchangeKey !== null && this.#featureExchange !== exchangeKey;
    if (!open.length && !closing.size && !reports.acks.length && !negotiate) {
      save();
      return { kind: 'idle', ...(await pending()), uploadLimited: false };
    }
    // The time of what is read now: never before the last round's, so a clock set back does not make a newer snapshot
    // of a row look older than the one the service holds.
    const now = Math.max(this.#now(), this.#lastAt);
    this.#lastAt = now;
    const at = new Date(now).toISOString();
    const sight = src.sight(openIds);
    const sightGeneration = src.sightGeneration();
    const sightCurrent = () =>
      Number.isSafeInteger(sightGeneration) &&
      sightGeneration >= 0 &&
      src.sightGeneration() === sightGeneration;

    const firsts = new Set(open.filter((b) => !kept.sent.includes(b.id)).map((b) => b.id));
    //                                                                                                     
    const openedAt = (id: string): { switchAt?: string } => {
      const word = said(id)?.at;
      return word ? { switchAt: word } : {};
    };
    const built = new Map<string, Map<string, { print: string; text: string; talk: string[] }>>();
    const marks: SendMarks = {};
    for (const [base, parts] of Object.entries(kept.marks)) marks[base] = { ...parts };
    const inputs: SyncBaseInput[] = [];
    const projectionBarriers: HeldBarrier[] = [];
    const configDigests = new Map<string, string | null>();
    for (const info of open) {
      const fresh = new Set(reports.bases.find((b) => b.base === info.id)?.rows.map((r) => r.row) ?? []);
      const input = await this.#baseInput(
        info.id,
        firsts.has(info.id),
        at,
        now,
        sight,
        kept,
        marks,
        built,
        fresh,
        configDigests,
        projectionBarriers,
      );
      if (input)
        inputs.push({
          ...input,
          ...openedAt(info.id),
          ...(input.open && input.policy ? { switchAt: input.policy.at as string } : {}),
        });
    }
    const policyHeaders = new Map(
      inputs.flatMap((input) =>
        input.open && input.policy
          ? [
              [
                input.base,
                {
                  policy: input.policy,
                  switchAt: input.policy.at as string,
                },
              ] as const,
            ]
          : [],
      ),
    );
    const closeOrder = [...closing];
    const resume = closeOrder.findIndex(([base]) => base === this.#closeCursor);
    if (resume >= 0) closeOrder.push(...closeOrder.splice(0, resume + 1));
    const closeRequests = closing.size
      ? packSync(
          {
            dev: src.device,
            at,
            sight,
            ...protocol,
            bases: closeOrder.map(([base, word]) => ({
              base,
              open: false,
              ...(word ? { switchAt: word } : {}),
            })),
          },
          marks,
          this.#limit,
        ).requests
      : [];
    const people = open.length ? [...src.people()] : [];
    const peopleHash = textHash(stableJson(people));
    const sendPeople = open.length > 0 && this.#people !== peopleHash;

    // Publish native history/postimages before asking for the next row head. A local durable proof is not yet
    // a server durable proof, and an early ACK echo must not discard the local completion ticket.
    const take = open.length && this.#hooks?.wantsOps() && !waitingNative.size ? { take: true as const } : {};
    const barriers: HeldBarrier[] = [
      ...projectionBarriers,
      ...inputs.flatMap((base) =>
        base.open ? historyHolds(base.base, base.history ?? base.parts ?? [], sight) : [],
      ),
    ];
    for (const base of new Set(reports.acks.map((ack) => ack.base))) {
      if (inputs.some((input) => input.base === base)) continue;
      try {
        const history: LocalPart[] = [];
        for (const part of await src.parts(base))
          history.push({ ref: part.ref, text: await src.partText(base, part.ref) });
        barriers.push(...historyHolds(base, history, sight));
      } catch {
        barriers.push({ base });
      }
    }
    //                                                                                                                 
    // so the rest never comes between. A snapshot of a base no longer open stays here; its confirmation goes.
    const reported = reports.acks.length
      ? packSync(
          {
            dev: src.device,
            at,
            sight,
            barriers,
            ...protocol,
            ...take,
            imageApplications,
            acks: [...reports.acks],
            bases: reports.bases
              .filter((b) => openIds.has(b.base))
              .filter((b) => !this.#features || inputs.some((input) => input.open && input.base === b.base))
              .map((b) => ({
                base: b.base,
                open: true as const,
                ...openedAt(b.base),
                ...(policyHeaders.get(b.base) ?? {}),
                rows: [...b.rows],
                texts: [...b.texts],
                comments: [...b.comments],
              })),
          },
          marks,
          this.#limit,
        )
      : null;
    const packed = packSync(
      {
        dev: src.device,
        at,
        sight,
        barriers,
        ...protocol,
        ...take,
        imageApplications,
        ...(sendPeople ? { people } : {}),
        bases: inputs,
      },
      marks,
      this.#limit,
    );
    if (reported) packed.oversize.push(...reported.oversize);
    const normal = closeRequests.length && !open.length && !reports.acks.length ? [] : packed.requests;
    const reportsQueue = reported?.requests ?? [];
    // The security control goes first; reporting and ordinary sends both progress under the request cap.
    const queue: SyncRequest[] = [];
    for (let i = 0; i < Math.max(closeRequests.length, normal.length, reportsQueue.length); i++) {
      if (closeRequests[i]) queue.push(closeRequests[i]!);
      if (reportsQueue[i]) queue.push(reportsQueue[i]!);
      if (normal[i]) queue.push(normal[i]!);
    }
    for (const m of packed.mismatch) {
      const key = `${m.base}/${m.part}`;
      if (this.#told.has(key)) continue;
      this.#told.add(key);
      console.warn(`Buba: the service holds another copy of the log part ${m.part}; it is not sent`);
    }
    for (const o of packed.oversize) {
      if (o.what === 'row' && o.base) {
        // A row that fits no request even clipped: said once, not read again until it changes.
        const memo = this.#bases.get(o.base)?.rows.get(o.id);
        if (memo) memo.known = memo.print;
      }
      console.warn(`Buba: a ${o.what} is too large for the agents' service and stays on the device`);
    }

    let more = false;
    let bytes = 0;
    let requests = 0;
    const textRows = new Map<string, Map<string, Set<string>>>();
    const addText = (base: string, hash: string, row: string) => {
      let hashes = textRows.get(base);
      if (!hashes) textRows.set(base, (hashes = new Map<string, Set<string>>()));
      let rows = hashes.get(hash);
      if (!rows) hashes.set(hash, (rows = new Set()));
      rows.add(row);
    };
    for (const [base, rows] of built) for (const [row, value] of rows) addText(base, value.text, row);
    for (const entry of reports.bases)
      for (const row of entry.rows) addText(entry.base, row.text.hash, row.row);
    let uploadLimited = false;
    let epochDeferred = false;
    let sightDeferred = false;
    let historyDeferred = false;
    for (const request of queue) {
      const projectionCurrent = () =>
        (request.bases.every((base) => 'closed' in base) &&
          !request.acks?.length &&
          !request.imageApplications?.length &&
          !request.people) ||
        (sightCurrent() &&
          request.bases.every(
            (base) =>
              'closed' in base ||
              (base.rows ?? []).every((row) => {
                if (!row.statusAnchor) return true;
                const current = src.statusAnchor?.(base.base, row.row);
                return (
                  !!current &&
                  current.current() &&
                  stableJson(current.anchor) === stableJson(row.statusAnchor)
                );
              }),
          ));
      if (requests >= ROUND_REQUESTS_MAX) {
        more = true;
        break;
      }
      if (request.bases.some((entry) => 'closed' in entry)) {
        const current = await src.opened();
        request.bases = request.bases.filter((entry) => {
          if (!('closed' in entry)) return true;
          const word = current.get(entry.base);
          if (word && word !== 'unknown' && !word.on) {
            if (word.at === (entry.switchAt ?? null)) return true;
            closing.set(entry.base, word.at);
          } else closing.delete(entry.base);
          return false;
        });
        if (!request.bases.length) continue;
      }
      const candidates = new Map<string, Set<string>>();
      const add = (base: string, row: string) => {
        let rows = candidates.get(base);
        if (!rows) candidates.set(base, (rows = new Set()));
        rows.add(row);
      };
      for (const ack of request.acks ?? []) add(ack.base, ack.row);
      for (const application of request.imageApplications ?? []) add(application.base, application.row);
      for (const entry of request.bases) {
        if ('closed' in entry) continue;
        for (const row of entry.rows ?? []) add(entry.base, row.row);
        for (const chunk of entry.log ?? [])
          for (const line of parseLog(chunk.text).lines) if ('row' in line) add(entry.base, line.row);
        for (const text of entry.texts ?? []) {
          const rows = textRows.get(entry.base)?.get(text.hash);
          for (const row of rows ?? []) add(entry.base, row);
          const known = this.#bases.get(entry.base)?.textOf.get(text.hash);
          if (known) add(entry.base, known);
        }
        for (const row of entry.comments ?? []) add(entry.base, row.row);
        for (const page of entry.prints ?? []) for (const [row] of page.rows) add(entry.base, row);
      }
      const check = src.checkRowFormat?.bind(src);
      let historyReady = false;
      let historyAt = src.historyGeneration();
      const historyCurrent = () =>
        projectionCurrent() &&
        ((request.bases.every((base) => 'closed' in base) &&
          !request.acks?.length &&
          !request.imageApplications?.length &&
          !request.people) ||
          (historyReady &&
            Number.isSafeInteger(historyAt) &&
            historyAt >= 0 &&
            src.historyGeneration() === historyAt));
      const recheck = async () => {
        await src.ready?.();
        const nativeIds = [...(request.acks ?? []), ...(request.imageApplications ?? [])].map(
          (item) => item.oid,
        );
        if (nativeIds.length) await this.#hooks?.prepareReports?.([...new Set(nativeIds)]);
        if (check)
          await Promise.all(
            [...candidates].map(async ([base, rows]) => {
              const ids = [...rows];
              for (let i = 0; i < ids.length && !src.newer(base); i += 16)
                await Promise.all(ids.slice(i, i + 16).map((row) => check(base, row)));
            }),
          );
        const generation = src.historyGeneration();
        const fresh: HeldBarrier[] = [];
        let policyReady = true;
        for (const base of request.bases)
          if (!('closed' in base) && base.policy) {
            const raw = await src.policy(base.base);
            if (stableJson(raw) !== stableJson(base.policy) || raw?.on !== true || raw.at !== base.switchAt)
              policyReady = false;
          }
        const ids = new Set([
          ...(request.acks?.map((ack) => ack.base) ?? []),
          ...request.bases.filter((base) => !('closed' in base)).map((base) => base.base),
        ]);
        for (const base of ids) {
          try {
            const parts: LocalPart[] = [];
            for (const part of await src.parts(base))
              parts.push({ ref: part.ref, text: await src.partText(base, part.ref) });
            fresh.push(...historyHolds(base, parts, sight));
          } catch {
            fresh.push({ base });
          }
        }
        barriers.push(...fresh);
        historyReady =
          policyReady &&
          !request.acks?.some((ack) => heldFor(fresh, ack.base, ack.row, ack.oid)) &&
          !request.bases.some(
            (base) =>
              !('closed' in base) &&
              (base.rows?.some((row) => heldFor(fresh, base.base, row.row)) ||
                base.comments?.some((comment) => heldFor(fresh, base.base, comment.row)) ||
                ((base.texts?.length || base.prints?.length) && heldFor(fresh, base.base)) ||
                base.log?.some((part) =>
                  part.text.split('\n').some((line) => heldConfirmation(line, base.base, fresh)),
                )),
          );
        historyAt = generation;
      };
      await recheck();
      if (!projectionCurrent()) {
        this.#features?.invalidate();
        sightDeferred = true;
        break;
      }
      if (!historyCurrent()) {
        this.#features?.invalidate();
        historyDeferred = true;
        break;
      }
      const hadBases = request.bases.length;
      const hadAcks = request.acks?.length ?? 0;
      request.bases = request.bases.filter(
        (entry) => !src.newer(entry.base) && ('closed' in entry || this.#canExportMilestone(entry.base)),
      );
      if (request.acks)
        request.acks = request.acks.filter(
          (entry) => !src.newer(entry.base) && this.#canExportMilestone(entry.base),
        );
      if ((hadBases || hadAcks) && !request.bases.length && !request.acks?.length && !request.people)
        continue;
      const body = JSON.stringify(request);
      const sentAt = this.#now();
      const size = utf8Length(body);
      if (!this.#charge(state.origin, sentAt, size)) {
        uploadLimited = true;
        break;
      }
      for (const entry of request.bases) {
        if ('closed' in entry) this.#closeCursor = entry.base;
      }
      const allowed = () =>
        historyCurrent() &&
        (request.acks ?? []).every((ack) => this.#hooks?.reportCurrent?.(ack.oid) ?? true) &&
        (request.imageApplications ?? []).every(
          (application) =>
            this.#hooks
              ?.imageApplications?.()
              .some((current) => stableJson(current) === stableJson(application)) === true,
        ) &&
        (src.canCommit?.() ?? true) &&
        !request.bases.some(
          (entry) => src.newer(entry.base) || (!('closed' in entry) && !this.#canExportMilestone(entry.base)),
        ) &&
        !request.imageApplications?.some((application) => src.newer(application.base)) &&
        !request.acks?.some((entry) => src.newer(entry.base));
      const result = await this.#client.call(SYNC_PATH, body, 'POST', {
        retries: 0,
        prepare: recheck,
        canSend: allowed,
      });
      if (!result.ok && result.error === 'withheld') {
        if (!historyCurrent()) {
          this.#features?.invalidate();
          historyDeferred = true;
          break;
        }
        if (!projectionCurrent()) {
          this.#features?.invalidate();
          sightDeferred = true;
          break;
        }
        more ||=
          request.bases.some((entry) => !src.newer(entry.base)) ||
          !!request.acks?.some((entry) => !src.newer(entry.base)) ||
          !!request.people;
        continue;
      }
      requests++;
      bytes += size;
      if (!projectionCurrent()) {
        this.#features?.invalidate();
        sightDeferred = true;
        break;
      }
      if (!historyCurrent()) {
        this.#features?.invalidate();
        historyDeferred = true;
        break;
      }
      if (!result.ok) {
        this.#featureExchange = null;
        this.#features?.connectionFailed();
        save();
        const why = result.refusal?.why;
        return {
          kind: 'fail',
          error: result.refusal?.error ?? result.error,
          ...(why ? { why } : {}),
          requests,
          bytes,
          ...(await pending()),
        };
      }
      const read =
        result.body.byteLength > WIRE_MAX
          ? { ok: false as const, error: 'too-large' }
          : readSyncAnswer(result.json);
      if (!read.ok) {
        this.#featureExchange = null;
        this.#features?.connectionFailed();
        save();
        return { kind: 'fail', error: `answer-${read.error}`, requests, bytes, ...(await pending()) };
      }
      const { answer } = read;
      const requested = new Map<string, Set<string>>();
      for (const entry of request.bases) {
        if (!('closed' in entry)) requested.set(entry.base, new Set((entry.log ?? []).map(partKey)));
      }
      answer.have = answer.have.filter((entry) => requested.has(entry.base));
      for (const entry of answer.have)
        if (entry.partial)
          entry.parts = entry.parts.filter((part) => requested.get(entry.base)!.has(partKey(part)));
      // A signed server answer can remember a later historical size. It cannot advance a currently held boundary.
      for (const entry of answer.have)
        for (const part of entry.parts) {
          const caps = [
            ...barriers
              .filter(
                (hold) =>
                  hold.base === entry.base && hold.part === partKey(part) && hold.offset !== undefined,
              )
              .map((hold) => hold.offset!),
            ...packed.held
              .filter((hold) => hold.base === entry.base && hold.part === partKey(part))
              .map((hold) => hold.at),
          ];
          if (caps.length) part.size = Math.min(part.size, ...caps);
        }
      const epoch = answer.epoch;
      const anew = epoch !== undefined && kept.epoch !== undefined && epoch !== kept.epoch;
      if (anew) this.#features?.invalidateEpoch();
      // A close receipt belongs to the epoch this request was sent in. A restored service must first
      // be learned, then receive the exact action again. Legacy answers remain readable, but pending.
      const closeEpoch = epoch !== undefined && request.seen?.epoch === epoch;
      if (epoch === undefined || (kept.epoch !== undefined && epoch !== kept.epoch)) forgetCloses();
      if (anew && kept.epochChangedAt !== undefined && now - kept.epochChangedAt < EPOCH_CHANGE_MS) {
        epochDeferred = true;
        break;
      }
      const had = kept.marks;
      if (anew) {
        this.#confirmedComments.clear();
        kept.epochChangedAt = now;
        forgetCloses();
        kept.seq = undefined;
        this.#people = null;
        for (const id of openIds) {
          const memo = this.#memo(id);
          memo.printsAt = undefined;
          memo.sentPages = undefined;
          memo.sentProbes = undefined;
          memo.schemaHash = undefined;
          memo.svcChecked = false;
        }
        more = true;
      }
      if (epoch !== undefined) kept.epoch = epoch;
      const acceptedFeatures = this.#features?.acceptVerified(
        answer,
        request.bases.flatMap((base) =>
          !('closed' in base) && base.policy
            ? [{ base: base.base, policy: base.policy, digest: configDigests.get(base.base) ?? null }]
            : [],
        ),
        state,
        protocol.capabilities ?? [],
      );
      if (acceptedFeatures) {
        const live = this.#pairs.get();
        if (
          live?.on &&
          stableJson([live.origin, live.space, live.pair, live.device, live.serviceKey]) ===
            stableJson([state.origin, state.space, state.pair, state.device, state.serviceKey])
        )
          this.#featureExchange = this.#exchangeKey(live);
        // The round captured no protected data before negotiation. A fresh ordinary round may now publish it.
        if (
          all.some(
            (base) =>
              base.agents === true &&
              said(base.id)?.on === true &&
              !held.has(base.id) &&
              !openIds.has(base.id) &&
              this.#canExportMilestone(base.id),
          )
        )
          more = true;
      }
      if (answer.seq !== undefined && epoch !== undefined) kept.seq = Math.max(kept.seq ?? 0, answer.seq);
      kept.marks = marksFromAnswer(anew ? {} : kept.marks, answer);
      if (!anew && this.#behind(had, kept.marks)) more = true;
      if (request.bases.some((entry) => 'closed' in entry)) {
        for (const entry of request.bases) {
          if (!('closed' in entry) || src.newer(entry.base)) continue;
          const word = (await src.opened()).get(entry.base);
          const confirmed = answer.closes?.find(
            (close) => close.base === entry.base && close.accepted && !close.current.on,
          );
          if (!word || word === 'unknown' || word.on) {
            closing.delete(entry.base);
            continue;
          }
          if (word.at !== (entry.switchAt ?? null)) {
            closing.set(entry.base, word.at);
            continue;
          }
          if (!closeEpoch || !entry.switchAt || !confirmed || confirmed.current.at !== entry.switchAt)
            continue;
          const stillExact = async (commit?: () => void) => {
            const latest = (await src.opened()).get(entry.base);
            if (readKept(this.#local.load(UPLOAD_STATE_KEY), state.pair).epoch !== epoch) lostEpoch = true;
            const exact =
              !!latest &&
              latest !== 'unknown' &&
              !latest.on &&
              latest.at === entry.switchAt &&
              !lostEpoch &&
              kept.epoch === epoch &&
              this.#pairs.get()?.pair === state.pair &&
              !src.newer(entry.base);
            if (exact) commit?.();
            return exact;
          };
          if (present.has(entry.base) && !(await this.#svcLine(entry.base, false, undefined, stillExact)))
            continue;
          await stillExact(() => {
            (kept.confirmedCloses ??= Object.create(null) as Record<string, string | null>)[entry.base] =
              word.at;
            kept.closesEpoch = epoch;
            kept.sent = kept.sent.filter((id) => id !== entry.base);
            if (!kept.dropped.includes(entry.base)) kept.dropped.push(entry.base);
            delete kept.marks[entry.base];
            closing.delete(entry.base);
            this.#bases.delete(entry.base);
          });
        }
      }
      if (lostEpoch) {
        epochDeferred = true;
        break;
      }
      this.#took(request, answer, kept, state.svc, built);
      if (sendPeople && request.people) this.#people = peopleHash;
      this.#wanted(answer, openIds);
      save();
      if (this.#hooks) {
        this.#hooks
          .take(
            answer,
            read.later,
            sentAt,
            this.#features ? captureDeviceDelivery(answer, this.#features) : null,
          )
          .catch((error: unknown) => console.error('Buba: the agents’ operations not applied', error));
        const acknowledged = new Set(
          [...(request.acks ?? []), ...(request.imageApplications ?? [])].map((item) => item.oid),
        );
        await this.#hooks.sent(
          answer.acked.filter((oid) => acknowledged.has(oid)),
          request.imageApplications ?? [],
        );
      }
      if (answer.more && (this.#hooks?.follow?.() ?? true)) more = true;
      if (anew) break;
    }
    // What the service asked for and did not get yet: another round at once.
    for (const [base, memo] of this.#bases)
      if (
        !src.newer(base) &&
        ([...memo.want.rows].some((row) => !heldFor(barriers, base, row)) ||
          (!heldFor(barriers, base) && (memo.want.texts.size || memo.want.comments.size)) ||
          memo.want.schema)
      )
        more = true;
    for (const id of firsts) {
      const memo = this.#bases.get(id);
      // The first sending is whole when every row the service took: then it is a base the service has.
      if (
        memo &&
        Object.hasOwn(kept.marks, id) &&
        [...memo.rows.values()].every((r) => r.known !== undefined) &&
        !kept.sent.includes(id)
      ) {
        kept.sent.push(id);
        // The service took every row just now: its fingerprints are due an hour from here, not in the next round.
        memo.printsAt ??= now;
      }
    }
    save();
    const closeStatus = await pending();
    return {
      kind: 'ok',
      more: more && !uploadLimited && !epochDeferred && !lostEpoch && !sightDeferred && !historyDeferred,
      requests,
      bytes,
      ...closeStatus,
      uploadLimited: uploadLimited || epochDeferred || lostEpoch,
    };
  }

  #charge(origin: string, now: number, bytes: number): boolean {
    const stored = this.#local.load(UPLOAD_USAGE_KEY);
    const recent = (Array.isArray(stored) ? (stored as Charge[]) : []).filter(
      (charge) =>
        charge &&
        typeof charge.origin === 'string' &&
        Number.isFinite(charge.at) &&
        Number.isSafeInteger(charge.bytes) &&
        charge.bytes >= 0 &&
        charge.at > now - UPLOAD_HOUR_MS,
    );
    const charges = recent.filter((charge) => charge.origin === origin);
    // LinkClient may repeat once to correct a signed clock refusal, even with retries disabled.
    const chargedBytes = bytes * 2;
    if (
      (charges.length + 1) * 2 > UPLOAD_HOUR_REQUESTS ||
      charges.reduce((total, charge) => total + charge.bytes, chargedBytes) > UPLOAD_HOUR_BYTES
    )
      return false;
    this.#local.save(UPLOAD_USAGE_KEY, [...recent, { origin, at: now, bytes: chargedBytes }]);
    return true;
  }

  /** Whether the service went back on a base's log; the fingerprints of each such base are due at once. */
  #behind(had: SendMarks, now: SendMarks): boolean {
    let behind = false;
    for (const [baseId, parts] of Object.entries(had)) {
      const held = now[baseId];
      if (held === parts) continue;
      if (!Object.entries(parts).some(([key, size]) => (held?.[key] ?? 0) < size)) continue;
      const memo = this.#bases.get(baseId);
      if (memo) {
        memo.printsAt = undefined;
        memo.sentPages = undefined;
        memo.sentProbes = undefined;
        behind = true;
      }
    }
    return behind;
  }

  /** What of one open base goes in this round. */
  async #baseInput(
    baseId: string,
    first: boolean,
    at: string,
    now: number,
    sight: LinkSight,
    kept: Kept,
    marks: SendMarks,
    built: Map<string, Map<string, { print: string; text: string; talk: string[] }>>,
    fresh: ReadonlySet<string>,
    configDigests: Map<string, string | null>,
    projectionBarriers: HeldBarrier[],
  ): Promise<SyncBaseInput | null> {
    const src = this.#src;
    const memo = this.#memo(baseId);
    const raw = await src.schema(baseId);
    const schema = raw && wireSchema(raw.base, raw.fields);
    // The file itself is not open (Sync brought another `base.json` meanwhile): nothing of it goes this round.
    if (!schema) return null;
    const input: SyncBaseInput & { open: true } = { base: baseId, open: true };
    if (this.#features) {
      const rawPolicy = await src.policy(baseId);
      if (!rawPolicy || rawPolicy.base !== baseId || rawPolicy.on !== true) return null;
      const policy = readFeaturePolicy(rawPolicy);
      if (policy) input.policy = policy;
      const configuration = await evaluateGithubConfig(raw.base, raw.fields);
      configDigests.set(baseId, configuration.kind === 'known' ? configuration.digest : null);
    }
    if (memo.schemaHash !== schema.hash || memo.want.schema) input.schema = schema;

    const printsDue = !first && (memo.printsAt === undefined || now - memo.printsAt >= PRINTS_MS);
    const parts: LocalPart[] = [];
    const history: LocalPart[] = [];
    for (const part of await src.parts(baseId)) {
      const text = await src.partText(baseId, part.ref);
      history.push({ ref: part.ref, text });
      const key = partKey(part.ref);
      const mark = kept.marks[baseId]?.[key] ?? 0;
      if (part.size > mark) parts.push({ ref: part.ref, text });
      else if (printsDue && mark > 0 && part.size === mark && !memo.sentProbes?.has(key)) {
        // The probe: the last line again, so the answer says what the service holds of the part.
        if (utf8Length(text) !== mark) continue;
        parts.push({ ref: part.ref, text });
        (marks[baseId] ??= {})[key] = lastLineStart(text);
      }
    }
    if (parts.length) input.parts = parts;
    input.history = history;

    const fields = src.fields(baseId);
    // Only a current durable observer can publish an anchor; absence is explicit unknown.
    const hasStatus = this.#features && fields.some((field) => field.type === 'status');
    const keys = valueKeys(fields);
    const keysKey = stableJson([...keys]);
    if (memo.keysKey !== keysKey) {
      // Other fields: every row is read again.
      memo.keysKey = keysKey;
      for (const row of memo.rows.values()) row.stamp = '';
    }
    const lines = await src.lines(baseId);
    if (memo.linesRef !== lines || memo.linesLength !== lines.length) {
      memo.linesRef = lines;
      memo.linesLength = lines.length;
      memo.times = rowTimes(lines, numberField(fields));
    }

    const rows: WireRow[] = [];
    const texts: WireText[] = [];
    const comments: WireRowComment[] = [];
    const textsIn = new Set<string>();
    const mine = new Map<string, { print: string; text: string; talk: string[] }>();
    built.set(baseId, mine);
    const snapshot = (read: RowRead, times: Readonly<Record<string, string>>, anchor?: StatusAnchor) => {
      try {
        return snapshotOf(read, keys, times, at, sight, anchor);
      } catch (error) {
        if (!(error instanceof InlineUriProjectionHold)) throw error;
        projectionBarriers.push({ base: baseId, row: read.row, reason: 'inline-uri-projection' });
        const key = `${baseId}/${read.row}/inline-uri-projection`;
        if (!this.#told.has(key)) {
          this.#told.add(key);
          console.warn(`Buba: a row stays on the device: ${error.message}`);
        }
        return null;
      }
    };
    const take = (snap: RowSnapshot, row: RowMemo | undefined, wantAll: boolean) => {
      rows.push(snap.row);
      const t = snap.row.text.hash;
      if (snap.text && !textsIn.has(t) && (wantAll || (row?.sentText !== undefined && row.sentText !== t))) {
        textsIn.add(t);
        texts.push(snap.text);
      }
      for (const c of snap.comments) {
        const print = commentPrint(c.comment);
        if (wantAll || (row?.sentTalk !== undefined && !row.sentTalk.has(print))) comments.push(c);
      }
    };

    const ids = src.rows(baseId);
    const here = new Set(ids);
    let count = 0;
    for (const id of ids) {
      if (++count % YIELD_ROWS === 0) await this.#yield();
      const observed = hasStatus ? src.statusAnchor?.(baseId, id) : undefined;
      const statusAnchor = hasStatus ? (observed?.current() ? observed.anchor : null) : undefined;
      const stamp =
        src.rowStamp(baseId, id) + (src.statusAnchor && hasStatus ? stableJson(statusAnchor) : '');
      const times = memo.times.get(id) ?? {};
      const timesKey = stableJson(times);
      let row = memo.rows.get(id);
      let snap: RowSnapshot | null = null;
      const wanted = memo.want.rows.has(id);
      if (!row || row.stamp !== stamp || row.timesKey !== timesKey || row.gone) {
        const read = await src.readRow(baseId, id);
        if (!read) continue;
        snap = snapshot(read, times, statusAnchor);
        if (!snap) continue;
        row = this.#remember(memo, id, row, stamp, timesKey, snap);
      }
      // Unknown to the service: the whole first time, or a row new since the pages of fingerprints went (until they went,
      // they tell the service about it). Known: when it differs.
      //                                                                                   
      if (fresh.has(id) && !wanted) continue;
      const told = first || memo.printsAt !== undefined;
      const send = wanted || (row.known === undefined ? told : row.known !== row.print);
      if (!send) continue;
      if (!snap) {
        const read = await src.readRow(baseId, id);
        if (!read) continue;
        snap = snapshot(read, times, statusAnchor);
        if (!snap) continue;
        row = this.#remember(memo, id, row, stamp, timesKey, snap);
      }
      mine.set(id, { print: row.print, text: row.text, talk: row.talk });
      // A row new to the service goes with its page and its discussion; one it knows — with what changed of them.
      take(snap, row, row.known === undefined && row.sentText === undefined);
    }
    // A row sent before and gone from the base: «deleted», once.
    for (const [id, row] of memo.rows) {
      if (here.has(id)) continue;
      if (row.known === undefined) {
        memo.rows.delete(id);
        continue;
      }
      if (row.gone) continue;
      const gone = goneRow(id, at, memo.times.get(id));
      rows.push(gone);
      mine.set(id, { print: 'gone', text: gone.text.hash, talk: [] });
    }
    // Asked for and not here — gone before this session knew it (a restart): «deleted», so the service stops holding it.
    for (const id of memo.want.rows) {
      if (here.has(id) || mine.has(id)) continue;
      const gone = goneRow(id, at, memo.times.get(id));
      rows.push(gone);
      mine.set(id, { print: 'gone', text: gone.text.hash, talk: [] });
    }

    // Texts and comments the service asked for by fingerprint.
    for (const hash of memo.want.texts) {
      if (textsIn.has(hash)) continue;
      const id = memo.textOf.get(hash);
      const read = id && here.has(id) ? await src.readRow(baseId, id) : null;
      const snap = read && snapshot(read, memo.times.get(read.row) ?? {});
      if (read && !snap) continue;
      if (snap?.text && snap.text.hash === hash) {
        textsIn.add(hash);
        texts.push(snap.text);
      } else memo.want.texts.delete(hash);
    }
    const commentsIn = new Set(comments.map((c) => commentPrint(c.comment)));
    for (const print of memo.want.comments) {
      if (commentsIn.has(print)) continue;
      const id = memo.commentOf.get(print);
      const read = id && here.has(id) ? await src.readRow(baseId, id) : null;
      const snap = read && snapshot(read, memo.times.get(read.row) ?? {});
      if (read && !snap) continue;
      const c = snap?.comments.find((x) => commentPrint(x.comment) === print);
      if (c) {
        commentsIn.add(print);
        comments.push(c);
      } else memo.want.comments.delete(print);
    }

    if (rows.length) input.rows = rows;
    if (texts.length) input.texts = texts;
    if (comments.length) input.comments = comments;
    if (printsDue) {
      const prints: [string, string][] = [];
      for (const [id, row] of memo.rows) if (!row.gone && here.has(id)) prints.push([id, row.print]);
      input.prints = printPagesOf(prints).filter((page) => !memo.sentPages?.has(stableJson(page)));
      if (!input.prints.length) {
        memo.printsAt = now;
        memo.sentPages = undefined;
        memo.sentProbes = undefined;
      }
    }
    return input;
  }

  #remember(
    memo: BaseMemo,
    id: string,
    had: RowMemo | undefined,
    stamp: string,
    timesKey: string,
    snap: RowSnapshot,
  ): RowMemo {
    const print = rowPrintOf(snap.row);
    const talk = snap.row.talk.map(([, p]) => p);
    const row: RowMemo = { ...had, stamp, timesKey, print, text: snap.row.text.hash, talk, gone: false };
    memo.rows.set(id, row);
    memo.textOf.set(row.text, id);
    for (const p of talk) memo.commentOf.set(p, id);
    return row;
  }

  /** What the service took of a request: it counts as sent. */
  #took(
    request: SyncRequest,
    answer: SyncAnswer,
    kept: Kept,
    svc: string,
    built: Map<string, Map<string, { print: string; text: string; talk: string[] }>>,
  ): void {
    const accepted = new Set(answer.have.map((entry) => entry.base));
    for (const entry of request.bases) {
      if ('closed' in entry || !accepted.has(entry.base)) continue;
      // Keep evidence of a partial first upload too, even before all its rows arrived.
      if (
        !kept.sent.includes(entry.base) &&
        !kept.dropped.includes(entry.base) &&
        !Object.hasOwn(kept.marks, entry.base)
      )
        kept.marks[entry.base] = {};
      const memo = this.#bases.get(entry.base);
      if (!memo) continue;
      if (!memo.svcChecked) {
        memo.svcChecked = true;
        void this.#svcLine(entry.base, true, svc);
      }
      if (entry.schema) {
        memo.schemaHash = entry.schema.hash;
        memo.want.schema = false;
      }
      for (const text of entry.texts ?? []) memo.want.texts.delete(text.hash);
      for (const c of entry.comments ?? []) {
        const print = commentPrint(c.comment);
        memo.want.comments.delete(print);
        let confirmed = this.#confirmedComments.get(entry.base);
        if (!confirmed) this.#confirmedComments.set(entry.base, (confirmed = new Set()));
        if (confirmed.size >= WANTS_PER_BASE_MAX && !confirmed.has(print))
          confirmed.delete(confirmed.values().next().value!);
        confirmed.add(print);
      }
      const mine = built.get(entry.base);
      for (const row of entry.rows ?? []) {
        memo.want.rows.delete(row.row);
        const memoRow = memo.rows.get(row.row);
        const made = mine?.get(row.row);
        if (!memoRow) continue;
        if (!made) {
          //                                                                                                          
          //                                                                
          if (!row.deleted) memoRow.known = rowPrintOf(row);
          continue;
        }
        if (row.deleted && made.print === 'gone') {
          // Back from «Undo», it differs from what the service has and goes again.
          memoRow.gone = true;
          memoRow.known = 'gone';
          continue;
        }
        memoRow.known = made.print;
        memoRow.sentText = made.text;
        memoRow.sentTalk = new Set(made.talk);
      }
      if (entry.log?.length && memo.printsAt === undefined)
        for (const part of entry.log) (memo.sentProbes ??= new Set()).add(partKey(part));
      for (const page of entry.prints ?? []) (memo.sentPages ??= new Set()).add(stableJson(page));
      for (const page of entry.prints ?? [])
        for (const [id, print] of page.rows) {
          const memoRow = memo.rows.get(id);
          if (memoRow && memoRow.known === undefined) memoRow.known = print;
        }
    }
  }

  /** `svc.on` when the log does not say the service has the base yet; `svc.off` when it says so. */
  async #svcLine(
    baseId: string,
    on: boolean,
    svc?: string,
    writeIf?: (write: () => void) => Promise<boolean>,
  ): Promise<boolean> {
    try {
      const says = svcOnInLog(await this.#src.lines(baseId));
      const write = () => {
        if (on && !says && svc) this.#src.addLine(baseId, { op: 'svc.on', svc });
        if (!on && says) this.#src.addLine(baseId, { op: 'svc.off' });
      };
      // The guarded append runs immediately beside the fresh word/epoch check, with no await between.
      if (writeIf) return await writeIf(write);
      if (this.#src.newer(baseId)) return false;
      write();
      return true;
    } catch (error) {
      console.error('Buba: the line of the agents’ service was not written', error);
      return false;
    }
  }

  /** The service's requests for the next round. */
  #wanted(answer: SyncAnswer, open: ReadonlySet<string>): void {
    for (const w of answer.want) {
      if (!open.has(w.base) || this.#src.newer(w.base)) continue;
      const memo = this.#memo(w.base);
      for (const id of w.rows ?? []) {
        if (memo.want.rows.size >= WANTS_PER_BASE_MAX) break;
        memo.want.rows.add(id);
      }
      for (const hash of w.texts ?? []) {
        if (memo.want.texts.size >= WANTS_PER_BASE_MAX) break;
        if (memo.textOf.has(hash)) memo.want.texts.add(hash);
      }
      for (const print of w.comments ?? []) {
        if (memo.want.comments.size >= WANTS_PER_BASE_MAX) break;
        if (memo.commentOf.has(print)) memo.want.comments.add(print);
      }
      if (w.schema) memo.want.schema = true;
    }
  }
}

/** A row's fingerprint: of everything in its snapshot but its time (`rowPrint` of `wire.ts`). */
function rowPrintOf(row: WireRow): string {
  const { at: _at, ...rest } = row;
  return textHash(stableJson(rest));
}

// ---------- when to go to the network ----------

export interface ScheduleTimers {
  set(run: () => void, ms: number): number;
  clear(id: number): void;
}

export interface ScheduleOptions {
  run: () => Promise<RoundOutcome>;
  /** Sync is not busy now (`syncBusy`): a round waits for it. */
  quiet: () => boolean;
  /** Obsidian is on screen: the 30 s tick runs only then. */
  visible: () => boolean;
  timers?: ScheduleTimers;
}

/* 
                                                                                                                    
                                                                                                                     
                                                                                                         
 */
export class UploadSchedule {
  readonly #run: () => Promise<RoundOutcome>;
  readonly #quiet: () => boolean;
  readonly #visible: () => boolean;
  readonly #timers: ScheduleTimers;
  #timer: number | null = null;
  #running = false;
  #again = false;
  #failures = 0;
  #started = false;
  #stopped = false;
  #limited = false;

  constructor(options: ScheduleOptions) {
    this.#run = options.run;
    this.#quiet = options.quiet;
    this.#visible = options.visible;
    this.#timers = options.timers ?? {
      set: (run, ms) => window.setTimeout(run, ms),
      clear: (id) => window.clearTimeout(id),
    };
  }

  get started(): boolean {
    return this.#started && !this.#stopped;
  }

  /** The first round, now. Again after `stop` too. */
  start(): void {
    this.#stopped = false;
    if (this.#started) return;
    this.#started = true;
    this.#at(0);
  }

  /** Something to send soon (the log written, back on screen); before `start` nothing. */
  poke(): void {
    if (!this.started) return;
    if (this.#running) {
      this.#again = true;
      return;
    }
    // A failure's wait is not cut short by a poke.
    if (this.#failures > 0 || (this.#limited && this.#timer !== null)) return;
    this.#at(POKE_MS);
  }

  stop(): void {
    this.#stopped = true;
    this.#started = false;
    if (this.#timer !== null) this.#timers.clear(this.#timer);
    this.#timer = null;
  }

  #at(ms: number): void {
    if (this.#stopped) return;
    if (this.#timer !== null) this.#timers.clear(this.#timer);
    this.#timer = this.#timers.set(() => {
      this.#timer = null;
      void this.#go();
    }, ms);
  }

  async #go(): Promise<void> {
    if (this.#stopped) return;
    if (this.#running) {
      this.#again = true;
      return;
    }
    if (!this.#quiet()) {
      this.#at(QUIET_RETRY_MS);
      return;
    }
    this.#running = true;
    let next: number | null = TICK_MS;
    let quietWait = false;
    this.#limited = false;
    try {
      for (let i = 0; i < BURST_MAX && !this.#stopped; i++) {
        //                                                                                                             
        if (i > 0 && !this.#quiet()) {
          quietWait = true;
          break;
        }
        const out = await this.#run();
        if (out.kind === 'fail') {
          next = retryDelay(this.#failures++);
          break;
        }
        this.#failures = 0;
        this.#limited = out.uploadLimited === true;
        if (out.kind !== 'ok' || !out.more) break;
      }
    } catch (error) {
      console.error('Buba: sending to the agents’ service failed', error);
      next = retryDelay(this.#failures++);
    } finally {
      this.#running = false;
    }
    if (this.#stopped) return;
    if (quietWait) {
      this.#again = false;
      this.#at(QUIET_RETRY_MS);
      return;
    }
    if (this.#again && this.#failures === 0 && !this.#limited) {
      this.#again = false;
      this.#at(POKE_MS);
      return;
    }
    this.#again = false;
    // Off screen nothing ticks: the return to the screen pokes. A failure is tried again all the same.
    if (this.#failures > 0 || this.#visible()) this.#at(next);
  }
}
