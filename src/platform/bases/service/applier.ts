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
//                                                                                           
//
//                                                                                                               
//                                                                                                                
//                                                                                                                  
//                                                                           
import { Notice, parseYaml, type App, type EventRef, type TFile } from 'obsidian';
import type { FieldSchema } from '../../../core/bases/fields.ts';
import { noteKey } from '../../../core/bases/fields.ts';
import { textHash } from '../../../core/bases/ids.ts';
import { TITLE_FIELD, type LogAction } from '../../../core/bases/log/line.ts';
import { splitNote } from '../../../core/bases/page-text.ts';
import { locateIn, rowPath } from '../../../core/bases/paths.ts';
import { personId } from '../../../core/bases/people.ts';
import {
  applyTitle,
  CREATED_BY_KEY,
  CREATED_KEY,
  EDITED_KEY,
  TITLE_KEY,
  type Frontmatter,
} from '../../../core/bases/row.ts';
import { parseCivil } from '../../../core/bases/dates.ts';
import { t } from '../../../core/i18n/dict/bases-apply.ts';
import {
  applyOps,
  CONFIRM_AT,
  type ApplyBase,
  type ApplyWorld,
  type RowApply,
  type RowNow,
} from '../../../core/link/apply.ts';
import { rowAcks } from '../../../core/link/arrive.ts';
import { heldFor, historyHolds, type HeldBarrier } from '../../../core/link/held.ts';
import type { ReplicaOp } from '../../../core/link/replica.ts';
import type { GitHubOpV2, ImageOpV2, MilestoneOpV2 } from '../../../core/link/op-v2.ts';
import type { DeviceMilestones } from './milestone-device.ts';
import {
  wireComments,
  wireRow,
  wireText,
  stableJson,
  type LaterOp,
  type LinkSight,
  type SyncAnswer,
  type WireAck,
  type WireRow,
  type WireRowComment,
  type WireText,
} from '../../../core/link/wire.ts';
import type { BubaStorage, CommentEdit, FileComment } from '../../../core/storage/types.ts';
import { ChoiceModal } from '../ui/confirm.ts';
import { lostEmbeds, readNew, withEmbeds } from '../ops-run.ts';
import { AGENT_TEXT_KIND, type AgentTextBefore } from '../../../core/bases/agent-backup.ts';
import { sha256Hex } from '../../../core/link/sign.ts';
import { repeatDoneNote } from '../repeat-done.ts';
import { afterOtherDevices, syncBusy } from '../start-wait.ts';
import type { Author } from '../row-history.ts';
import { WriteRefused, type BasesStore } from '../store.ts';
import { RowFormatLatches } from '../row-format.ts';
import type { DeviceDelivery } from './operation-delivery.ts';
import type { AppliedDeviceStatus, DeviceGitHubStatus } from './github-status-device.ts';
import type { NativeDeviceImages } from './media-device.ts';
import type { ImageApplication } from '../../../core/link/image-application.ts';

/*                                                          */
export const BATCH_ROWS = 25;
/** The breath between two batches, ms: the interface stays alive. */
export const BATCH_PAUSE_MS = 50;
/** Applying stops this long before the lease ends: the rest is lent again, never applied by two devices at once. */
export const LEASE_MARGIN_MS = 20_000;
/** After a person said «no» to a large set, how long nothing is taken. */
export const DECLINE_PAUSE_MS = 60 * 60_000;
/** The time the operations applied are counted over for a person's yes (`CONFIRM_AT`), and how long a yes holds. */
export const CONFIRM_WINDOW_MS = 60 * 60_000;
/** After a run that confirmed nothing, nothing is taken for this long; twice as long each time, up to `IDLE_MAX_MS`. */
export const IDLE_FIRST_MS = 5_000;
export const IDLE_MAX_MS = 5 * 60_000;
/** The kind of the copy before page texts change: the commands' (`ops-run.ts`), counted with them. */
export const TEXT_COPY_KIND = AGENT_TEXT_KIND;

type Journal = BubaStorage & Partial<CommentEdit>;

/** What a row's fresh snapshot sends: the snapshot, its page text when it changed, its new comments. */
export interface RowSnapshot {
  row: WireRow;
  texts: WireText[];
  comments: WireRowComment[];
}

/* 
                                                                                                                        
                                                                                                                        
                                                                                                          
 */
export type RowSnapshotter = (
  baseId: string,
  rowId: string,
  sight: LinkSight,
  fresh: { text: boolean; comments: ReadonlySet<string> },
) => Promise<RowSnapshot | null>;

/** A notice of how far a long application is. */
export interface ApplyProgress {
  show(done: number, total: number): void;
  end(): void;
}

/* 
                                                                                                                     
                                                                         
 */
export interface ApplyReport {
  base: string;
  row: string;
  acks: WireAck[];
  snapshot: WireRow | null;
  texts: WireText[];
  comments: WireRowComment[];
}

export interface ApplierDeps {
  app: App;
  store: BasesStore;
  /** The comments' journal at call time: it opens in `onload` and may fail to open. */
  comments: () => Journal | undefined;
  /** The link's switch: off, nothing is taken and an application stops before its next batch. */
  on: () => boolean;
  /*                                                                                                         */
  synced: () => boolean;
  /** The service's device id in the logs (`PairState.svc`): the reserve of numbers it draws from. */
  svc: () => string | null;
  /* 
                                                                                                                     
                                                     
   */
  open?: (baseId: string) => boolean;
  /** Where a link leads, as values and texts went up (`LinkSight`); by default `vaultSight`. */
  sight?: () => LinkSight;
  sightGeneration?: () => number;
  historyGeneration?: () => number;
  snapshot?: RowSnapshotter;
  /** A person's yes before more than `CONFIRM_AT` operations within an hour (the count given); by default Obsidian's dialog. */
  confirm?: (count: number) => Promise<boolean>;
  progress?: () => ApplyProgress;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
  nativeStatus?: () => DeviceGitHubStatus | null;
  nativeImages?: () => NativeDeviceImages | null;
  nativeMilestones?: () => DeviceMilestones | null;
}
type HistoryRead = { barriers: HeldBarrier[]; current: () => boolean };

/** Operations lent by one answer: until `deadline` on this device's clock. */
interface Job {
  ops: readonly ReplicaOp[];
  later: readonly LaterOp[];
  deadline: number;
  delivery: DeviceDelivery | null;
}

/**
 * How long an answer lends its operations, ms: `leaseMs`, or — a service of before — the time `lease` ends counted
 * from the answer's `at`. `NaN` — no lease, nothing is lent.
 */
export function leaseMs(answer: Pick<SyncAnswer, 'at' | 'lease' | 'leaseMs'>): number {
  if (answer.lease === undefined) return Number.NaN;
  if (answer.leaseMs !== undefined) return answer.leaseMs;
  return Date.parse(answer.lease) - Date.parse(answer.at);
}

/**
 * The properties of a note's text as Obsidian reads them (`parseYaml` of its block, as the metadata cache does), and
 * the block's text; `null` — a block that does not read now (Sync midway, a damaged line).
 */
export function noteProperties(text: string): { fm: Frontmatter; front: string } | null {
  const front = splitNote(text).front;
  if (!front) return { fm: {}, front };
  const yaml = front.replace(/^---[ \t]*\r?\n/, '').replace(/(?:^|\r?\n)---[ \t]*(?:\r?\n)?$/, '');
  let fm: unknown;
  try {
    fm = yaml.trim() ? parseYaml(yaml) : null;
  } catch {
    return null;
  }
  if (fm === null || fm === undefined) return { fm: {}, front };
  if (typeof fm !== 'object' || Array.isArray(fm)) return null;
  return { fm: fm as Frontmatter, front };
}

/** Whether two values of a property say the same: an empty one as none, as the store writes them. */
const sameProp = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Whether the properties in a write are still the ones judged: every key of either, the same. */
export function sameProperties(judged: Readonly<Frontmatter>, now: Readonly<Frontmatter>): boolean {
  for (const key of new Set([...Object.keys(judged), ...Object.keys(now)]))
    if (!sameProp(judged[key], now[key])) return false;
  return true;
}

const rowKey = (base: string, row: string): string => `${base}\n${row}`;

/** Each operation once, in the service's order (as `applyOps` puts them). */
function ordered(ops: readonly ReplicaOp[]): ReplicaOp[] {
  const seen = new Set<string>();
  return [...ops]
    .sort((a, b) => (a.at !== b.at ? (a.at < b.at ? -1 : 1) : a.oid < b.oid ? -1 : a.oid > b.oid ? 1 : 0))
    .filter((op) => !seen.has(op.oid) && !!seen.add(op.oid));
}

export class Applier {
  readonly #deps: ApplierDeps;
  readonly #now: () => number;
  readonly #pause: (ms: number) => Promise<void>;
  /** By row: what goes back and is not yet taken by the service. */
  readonly #reports = new Map<string, ApplyReport>();
  readonly #nativeReports = new Map<
    string,
    { applied: AppliedDeviceStatus; guard: { current(): boolean } | null; image: boolean }
  >();
  /*                                                                                                              */
  readonly #applied: { at: number; n: number }[] = [];
  /** When a person last said yes to more than `CONFIRM_AT`: it holds for `CONFIRM_WINDOW_MS`. */
  #yesAt: number | null = null;
  #asking = false;
  #declinedAt: number | null = null;
  /*                                                                                                             */
  #idleMs = 0;
  #idleUntil = 0;
  /** The operations of the last run that confirmed nothing: lent again, the same ones do not end the pause. */
  #idleOps = new Set<string>();
  /** Whether the last run finished confirmed something. */
  #progressed = false;
  /** The next answer to apply while one is applied; the newest replaces an older one (its lease is the fresher). */
  #next: Job | null = null;
  #running: Promise<void> | null = null;
  #stopped = false;
  /** Operations making a row whose number from the service is not given here: the number the agent was told. */
  readonly #told = new Map<string, number>();

  constructor(deps: ApplierDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => Date.now());
    this.#pause = deps.pause ?? ((ms) => new Promise((done) => window.setTimeout(done, ms)));
  }

  /** Whether the exchange asks for operations now (`take: true`). */
  wantsOps(): boolean {
    if (this.#stopped || !this.#deps.on() || !this.#deps.synced() || this.#asking) return false;
    const now = this.#now();
    if (now < this.#idleUntil) return false;
    return this.#declinedAt === null || now - this.#declinedAt >= DECLINE_PAUSE_MS;
  }

  /** Whether an application runs now. */
  get busy(): boolean {
    return this.#running !== null;
  }

  /* 
                                                                                                                   
                                                                                                                    
                                
   */
  follow(): boolean {
    return !this.busy && this.#progressed && this.wantsOps();
  }

  /** The operations applied in the last `CONFIRM_WINDOW_MS`. */
  #recent(now: number): number {
    while (this.#applied.length && now - this.#applied[0]!.at >= CONFIRM_WINDOW_MS) this.#applied.shift();
    return this.#applied.reduce((sum, x) => sum + x.n, 0);
  }

  /** No more taking; an application running stops before its next batch. */
  stop(): void {
    this.#stopped = true;
    this.#next = null;
  }

  /* 
                                                                                                                    
                                                                                                                 
                                                                                                                     
        
   */
  take(
    answer: Pick<SyncAnswer, 'at' | 'ops' | 'lease' | 'leaseMs' | 'more'>,
    later: readonly LaterOp[] = [],
    sent: number = this.#now(),
    delivery: DeviceDelivery | null = null,
  ): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    const lent = leaseMs(answer);
    // No lease — another device holds it, or nothing is lent: nothing here is applied.
    const ops = Number.isFinite(lent) && lent > 0 ? answer.ops : [];
    //                                                                                                           
    if (ops.some((op) => !this.#idleOps.has(op.oid))) {
      this.#idleMs = 0;
      this.#idleUntil = 0;
    }
    this.#next = {
      ops,
      later,
      delivery,
      deadline: Math.min(sent, this.#now()) + (Number.isFinite(lent) ? lent : 0) - LEASE_MARGIN_MS,
    };
    this.#running ??= this.#drain().finally(async () => {
      this.#running = null;
      // A signed intake can complete a recovered proof without lending it again. Rebuild only the ordinary
      // completion report after this batch has settled; the normal upload hook then schedules its accepted ACK.
      await this.#recoverGitHubReports();
    });
    return this.#running;
  }

  async #drain(): Promise<void> {
    while (this.#next && !this.#stopped) {
      const job = this.#next;
      this.#next = null;
      try {
        await this.#apply(job);
      } catch (error) {
        console.error('Buba: the agents’ operations not applied', error);
      }
    }
  }

  /*                                                                                         */
  #ran(ops: readonly ReplicaOp[], confirmed: number): void {
    this.#progressed = confirmed > 0;
    if (confirmed > 0) {
      this.#idleMs = 0;
      this.#idleUntil = 0;
      this.#idleOps = new Set();
      return;
    }
    this.#idleMs = this.#idleMs ? Math.min(this.#idleMs * 2, IDLE_MAX_MS) : IDLE_FIRST_MS;
    this.#idleUntil = this.#now() + this.#idleMs;
    this.#idleOps = new Set(ops.map((op) => op.oid));
  }

  /** What goes back now: each row's confirmations with its fresh snapshot. */
  reports(): ApplyReport[] {
    return [...this.#reports.values()].map((r) => ({
      ...r,
      acks: [...r.acks],
      texts: [...r.texts],
      comments: [...r.comments],
    }));
  }

  /** The confirmations of what goes back, the way the exchange packs them: acks first, the snapshots by base. */
  reportInput(): {
    acks: WireAck[];
    nativeAcks?: string[];
    bases: { base: string; rows: WireRow[]; texts: WireText[]; comments: WireRowComment[] }[];
  } {
    const acks: WireAck[] = [];
    const bases = new Map<
      string,
      { base: string; rows: WireRow[]; texts: WireText[]; comments: WireRowComment[] }
    >();
    for (const r of this.#reports.values()) {
      if (r.acks.some((ack) => !this.reportCurrent(ack.oid))) continue;
      acks.push(...r.acks);
      let b = bases.get(r.base);
      if (!b) bases.set(r.base, (b = { base: r.base, rows: [], texts: [], comments: [] }));
      if (r.snapshot) b.rows.push(r.snapshot);
      b.texts.push(...r.texts);
      b.comments.push(...r.comments);
    }
    const nativeAcks = acks.filter((ack) => this.#nativeReports.has(ack.oid)).map((ack) => ack.oid);
    return { acks, ...(nativeAcks.length ? { nativeAcks } : {}), bases: [...bases.values()] };
  }

  async prepareReports(oids?: readonly string[]): Promise<void> {
    for (const [oid, entry] of this.#nativeReports) {
      if (oids && !oids.includes(oid)) continue;
      if (entry.image) continue; // The native media facade owns fresh warm/cold byte and journal verification.
      entry.guard = await entry.applied.complete().catch(() => null);
    }
    if (!oids) await this.#recoverGitHubReports();
  }
  /** Rebuild a normal terminal report from complete own durable evidence, without lending an operation to write. */
  async #recoverGitHubReports(): Promise<void> {
    const native = this.#deps.nativeStatus?.();
    const current = () =>
      !this.#stopped &&
      !this.busy &&
      this.#deps.on() &&
      this.#deps.synced() &&
      RowFormatLatches.of(this.#deps.app).beforeCommit();
    if (!native || !current()) return;
    const completions = await native.recoveredCompletions(
      current,
      new Set([...this.#nativeReports].filter(([, entry]) => entry.guard?.current()).map(([oid]) => oid)),
    );
    for (const { op, applied } of completions) {
      if (!current()) return;
      const sight = (
        this.#deps.sight ?? (() => vaultSight(this.#deps.app, this.#deps.store, this.#deps.open))
      )();
      const generation = this.#deps.sightGeneration?.();
      const snap = await (this.#deps.snapshot ?? rowSnapshotter(this.#deps))(op.base, op.row, sight, {
        text: false,
        comments: new Set(),
      }).catch(() => null);
      if (!snap || snap.row.formatHeld !== false || !current()) continue;
      snap.row.statusAnchor = native.currentAnchor(op.base, op.row);
      if (!snap.row.statusAnchor) continue;
      const held = await this.#historyHolds(op.base, sight);
      const completion = await applied.complete().catch(() => null);
      if (
        !completion ||
        !completion.current() ||
        !current() ||
        !held.current() ||
        heldFor(held.barriers, op.base, op.row) ||
        this.#deps.sightGeneration?.() !== generation
      )
        continue;
      this.#nativeReports.set(op.oid, { applied, guard: completion, image: false });
      this.#report(
        op.base,
        op.row,
        [{ oid: op.oid, base: op.base, row: op.row, at: new Date(this.#now()).toISOString(), again: true }],
        snap,
      );
    }
  }
  reportCurrent(oid: string): boolean {
    const native = this.#nativeReports.get(oid);
    if (native?.image)
      return (
        this.#deps
          .nativeImages?.()
          ?.pendingApplications()
          .some((application) => application.oid === oid) === true
      );
    return !native || native.guard?.current() === true;
  }

  /** The service took the confirmations of these operations (`answer.acked`): their reports go. */
  sent(acked: readonly string[]): void {
    const taken = new Set(acked);
    for (const oid of acked) this.#nativeReports.delete(oid);
    for (const [key, r] of this.#reports) {
      r.acks = r.acks.filter((a) => !taken.has(a.oid));
      if (!r.acks.length) this.#reports.delete(key);
    }
  }

  /** The operations whose confirmations wait to go: lent again, they are not judged again. */
  #confirmed(): Set<string> {
    const out = new Set<string>();
    for (const r of this.#reports.values())
      for (const a of r.acks) if (this.reportCurrent(a.oid)) out.add(a.oid);
    return out;
  }

  #live(job: Job): boolean {
    return !this.#stopped && this.#deps.on() && this.#deps.synced() && this.#now() < job.deadline;
  }

  async #apply(job: Job): Promise<void> {
    await RowFormatLatches.of(this.#deps.app).commitReady();
    // A pause of runs that confirmed nothing holds operations already lent too; new ones ended it in `take`.
    if (!this.#live(job) || !this.wantsOps()) return;
    const done = this.#confirmed();
    const ops = ordered(job.ops).filter((op) => !done.has(op.oid));
    if (!ops.length) {
      this.#progressed = false;
      return;
    }
    //                                                                                                                
    // nothing of this answer is written meanwhile. A service decides what `more` says, so it counts for nothing here.
    const now = this.#now();
    const yes = this.#yesAt !== null && now - this.#yesAt < CONFIRM_WINDOW_MS;
    const count = this.#recent(now) + ops.length;
    if (count > CONFIRM_AT && !yes) {
      if (this.#asking) return;
      this.#asking = true;
      let said = false;
      try {
        said = await (this.#deps.confirm ?? confirmMany(this.#deps.app))(count);
      } finally {
        this.#asking = false;
      }
      if (!said) {
        this.#declinedAt = this.#now();
        return;
      }
      this.#yesAt = this.#now();
      this.#declinedAt = null;
      if (!this.#live(job)) return;
    }
    const groups = new Map<string, ReplicaOp[]>();
    for (const op of ops) {
      const key = rowKey(op.base, op.row);
      const group = groups.get(key);
      if (group) group.push(op);
      else groups.set(key, [op]);
    }
    const rows = [...groups.values()];
    const progress = rows.length > BATCH_ROWS ? (this.#deps.progress ?? noticeProgress)() : null;
    let confirmed = 0;
    let cut = false;
    try {
      for (let i = 0; i < rows.length; i += BATCH_ROWS) {
        if (i > 0) {
          await this.#pause(BATCH_PAUSE_MS);
          if (!this.#live(job)) {
            cut = true;
            break;
          }
        }
        const made = await this.#batch(rows.slice(i, i + BATCH_ROWS), job);
        confirmed += made.confirmed;
        if (made.applied) this.#applied.push({ at: this.#now(), n: made.applied });
        progress?.show(Math.min(i + BATCH_ROWS, rows.length), rows.length);
      }
    } finally {
      progress?.end();
    }
    // A run cut short (the lease, the switch) with nothing confirmed is no sign that nothing can be: no pause.
    if (!cut || confirmed > 0) this.#ran(ops, confirmed);
  }

  /** The base as the rule takes it; `null` — this device has none to write (its operations wait). */
  async #base(baseId: string, sight: LinkSight): Promise<ApplyBase | null> {
    const { store } = this.#deps;
    const info = store.base(baseId);
    if (!info || !store.history || store.newer(baseId)) return null;
    const open = this.#deps.open ? this.#deps.open(baseId) : info.agents === true;
    const me = store.people?.me();
    return {
      // Not opened by a person here: as if closed — its operations wait (the rule).
      info: open ? info : { ...info, agents: undefined },
      fields: store.fields(baseId),
      //                                                                                                 
      lines: await store.history.logs.read(baseId),
      rowsOf: (id) => store.rows(id).map((f) => ({ id: f.basename, title: store.title(f) })),
      sight,
      owner: me ? { id: me.id, name: me.name } : null,
    };
  }

  async #historyHolds(base: string, sight: LinkSight): Promise<HistoryRead> {
    try {
      const logs = this.#deps.store.history?.logs;
      if (!logs) return { barriers: [{ base }], current: () => false };
      await logs.flush(base);
      const generation = this.#deps.historyGeneration?.();
      const barriers = historyHolds(base, await logs.rawHistory(base), sight);
      return { barriers, current: () => this.#deps.historyGeneration?.() === generation };
    } catch {
      return { barriers: [{ base }], current: () => false };
    }
  }

  /**
   * One batch of rows: judged, written, reported. `confirmed` — operations that went to the reports; `applied` — of
   * them, the ones judged here for the first time (not a repeat found in the log), counted for a person's yes.
   */
  async #batch(groups: readonly ReplicaOp[][], job: Job): Promise<{ confirmed: number; applied: number }> {
    const { app, store } = this.#deps;
    const sight = (this.#deps.sight ?? (() => vaultSight(app, store, this.#deps.open)))();
    const generation = this.#deps.sightGeneration?.();
    const current = () => this.#deps.sightGeneration?.() === generation;
    const journal = this.#deps.comments();
    const bases = new Map<string, ApplyBase | null>();
    const notes = new Map<string, Judged | null>();
    const files = new Map<string, TFile | null>();
    const later: LaterOp[] = [...job.later];
    const ops: ReplicaOp[] = [];
    const holds = new Map<string, HistoryRead>();
    let nativeConfirmed = 0;
    let nativeApplied = 0;
    for (const group of groups) {
      const { base: baseId, row: rowId } = group[0]!;
      if (!holds.has(baseId)) holds.set(baseId, await this.#historyHolds(baseId, sight));
      const held = holds.get(baseId)!;
      if (!held.current() || heldFor(held.barriers, baseId, rowId)) continue;
      if (group[0]!.v === 2) {
        // The native head owns this row's order. An unfinished native operation cannot fall through to v1/replay.
        if (!job.later.some((op) => op.base === baseId && (!op.row || op.row === rowId))) {
          const made = await this.#nativeOperation(
            group[0]!,
            job,
            sight,
            current,
            () => held.current() && !heldFor(held.barriers, baseId, rowId),
          );
          if (made) nativeConfirmed++;
          if (made === 'written') nativeApplied++;
        }
        continue;
      }
      if (!bases.has(baseId)) bases.set(baseId, await this.#base(baseId, sight));
      const file = app.vault.getFileByPath(rowPath(baseId, rowId, store.root));
      const note = file ? await this.#note(file, journal) : null;
      if (store.newer(baseId)) {
        bases.set(baseId, null);
        continue;
      }
      // A note whose properties do not read now (Sync midway): its operations wait, not one is judged on nothing.
      if (note === 'unread') continue;
      files.set(rowKey(baseId, rowId), file);
      notes.set(rowKey(baseId, rowId), note);
      for (const op of group) {
        const checked = await this.#numbered(op, !!file);
        if (checked === 'wait')
          later.push({ oid: op.oid, base: op.base, row: op.row, at: op.at, why: 'newer' });
        else ops.push(this.#signed(checked));
      }
    }
    const world: ApplyWorld = {
      base: (id) => bases.get(id) ?? null,
      row: (baseId, rowId) => notes.get(rowKey(baseId, rowId))?.now ?? null,
    };
    const result = applyOps(world, ops, true, later);
    if (!('rows' in result)) return { confirmed: nativeConfirmed, applied: nativeApplied };
    const written = result.rows.filter((r) => r.write || r.lines.length);
    //                                                                                                  
    const copies: AgentTextBefore[] = [];
    const bodies = new Map<RowApply, string>();
    for (const r of written) {
      const key = rowKey(r.base, r.row);
      const file = files.get(key);
      const note = notes.get(key);
      const edit = r.write?.text;
      if (!file || !note || !edit) continue;
      const body = withEmbeds(edit.body, lostEmbeds(app, file, edit.before, edit.body));
      bodies.set(r, body);
      const guard = body === edit.before ? undefined : await sha256Hex(body);
      for (const [i, preimage] of edit.preimages.entries())
        copies.push({
          path: file.path,
          oid: preimage.oid,
          before: note.front + preimage.body,
          ...(i === 0 && guard ? { targetBodyHash: guard } : {}),
        });
    }
    const outcome = new Map<RowApply, Written | null>();
    const writeAll = async () => {
      for (const r of written) {
        const held = await this.#historyHolds(r.base, sight);
        const canWrite = () => current() && held.current();
        const key = rowKey(r.base, r.row);
        outcome.set(
          r,
          canWrite() && !heldFor(held.barriers, r.base, r.row)
            ? await this.#write(
                r,
                files.get(key) ?? null,
                ops,
                notes.get(key) ?? null,
                bodies.get(r),
                canWrite,
              )
            : null,
        );
      }
    };
    if (copies.length) {
      if (!store.backups) throw new Error('Buba: agent backup is unavailable');
      await store.backups.around(TEXT_COPY_KIND, t('applyBackupText'), [], async (backup) => {
        await backup.keepText(copies);
        await writeAll();
      });
    } else await writeAll();
    const logs = store.history!.logs;
    await Promise.all(
      [...new Set(written.map((r) => r.base))].map((id) => logs.flush(id).catch(() => undefined)),
    );
    // The roles that wrote join the vault's people as agents, as a command's role does: not one whose operation was
    // refused whole (a `reader`, the owner's name).
    const roles = new Set<string>();
    for (const r of written) {
      if (!outcome.get(r)) continue;
      const refused = new Set(r.acks.filter((a) => a.skip?.some((x) => !x.f)).map((a) => a.oid));
      for (const op of ops)
        if (op.base === r.base && op.row === r.row && !refused.has(op.oid)) roles.add(op.role.trim());
    }
    if (store.people && roles.size)
      await store.people.ensure([...roles].filter(Boolean).map((name) => ({ name, kind: 'agent' as const })));
    const at = new Date(this.#now()).toISOString();
    let confirmed = nativeConfirmed;
    let applied = nativeApplied;
    for (const r of result.rows) {
      // A row not written as decided (its text changed meanwhile, a failure): nothing of it is confirmed.
      if (outcome.has(r) && outcome.get(r) === null) continue;
      if (!r.acks.length) continue;
      if (!current()) continue;
      // Re-read original durable history before creating any report, including replay/again and skip reports.
      const held = await this.#historyHolds(r.base, sight);
      if (!held.current() || heldFor(held.barriers, r.base, r.row)) continue;
      const file = app.vault.getFileByPath(rowPath(r.base, r.row, store.root));
      if (
        store.newer(r.base) ||
        (file && (await store.rowFormatHeld(file))) ||
        !current() ||
        !held.current() ||
        !RowFormatLatches.of(app).beforeCommit()
      )
        continue;
      const done = outcome.get(r);
      const snap = await (this.#deps.snapshot ?? rowSnapshotter(this.#deps))(r.base, r.row, sight, {
        text: !!done?.text,
        comments: done?.comments ?? new Set(),
      }).catch((error: unknown) => {
        console.error(`Buba: snapshot of row ${r.row} not made`, error);
        return null;
      });
      if (
        store.newer(r.base) ||
        (file && (await store.rowFormatHeld(file))) ||
        !current() ||
        !held.current() ||
        !RowFormatLatches.of(app).beforeCommit()
      )
        continue;
      confirmed += r.acks.length;
      applied += r.acks.filter((a) => !a.again).length;
      this.#report(r.base, r.row, rowAcks(r, at), snap);
    }
    this.#told.clear();
    return { confirmed, applied };
  }

  async #nativeOperation(
    op: ReplicaOp,
    job: Job,
    sight: LinkSight,
    current: () => boolean,
    beforeMutation: () => boolean,
  ): Promise<'written' | 'again' | null> {
    if (op.v !== 2) return null;
    const native = this.#deps.nativeStatus?.(),
      images = this.#deps.nativeImages?.(),
      milestones = this.#deps.nativeMilestones?.();
    const { app, store } = this.#deps;
    const imageOperation = op.source.kind === 'agent-image';
    const localPublication = imageOperation || op.source.kind === 'milestone';
    // The media writer guards exact control/row/slot. Its own binary publication changes LinkSight; capture
    // the new projection afterwards rather than invalidating its still-current mutation permission.
    const allowed = () =>
      this.#live(job) && (localPublication || current()) && RowFormatLatches.of(app).beforeCommit();
    if (!allowed()) return null;
    let applied: AppliedDeviceStatus | null | undefined,
      application: ImageApplication | null = null;
    if (op.source.kind === 'github')
      applied = await native?.apply(op as GitHubOpV2, job.delivery, allowed, beforeMutation);
    else if (op.source.kind === 'milestone')
      applied = await milestones?.apply(op as MilestoneOpV2, job.delivery, allowed, beforeMutation);
    else {
      const image = await images?.apply(op as ImageOpV2, job.delivery, allowed, beforeMutation);
      applied = image;
      application = image?.application ?? null;
    }
    if (!applied || !allowed()) return null;
    const publicationSight = localPublication
      ? (this.#deps.sight ?? (() => vaultSight(app, store, this.#deps.open)))()
      : sight;
    const publicationGeneration = this.#deps.sightGeneration?.();
    const publicationCurrent = localPublication
      ? () => this.#deps.sightGeneration?.() === publicationGeneration
      : current;
    // Links changed the row generation, while its status may be unchanged. Refresh that independent observation
    // before publishing the link snapshot; an omitted/stale status anchor must not hold the queued status forever.
    if ((op.source.kind === 'github' || op.source.kind === 'milestone') && !applied.status)
      await native?.observe(op.base, op.row).catch(() => null);
    const snap = await (this.#deps.snapshot ?? rowSnapshotter(this.#deps))(
      op.base,
      op.row,
      publicationSight,
      {
        text: false,
        comments: new Set(application?.journal.kind === 'comment' ? [application.journal.id] : []),
      },
    ).catch(() => null);
    if (!snap || snap.row.formatHeld !== false || !allowed() || !publicationCurrent()) return null;
    if (applied.status) {
      snap.row.statusAnchor = native?.currentAnchor(op.base, op.row) ?? null;
      if (!snap.row.statusAnchor) return null;
    }
    const held = await this.#historyHolds(op.base, publicationSight);
    if (!held.current() || heldFor(held.barriers, op.base, op.row)) return null;
    const file = app.vault.getFileByPath(rowPath(op.base, op.row, store.root));
    if (!file || (await store.rowFormatHeld(file)) || !allowed() || !publicationCurrent() || !held.current())
      return null;
    // Fresh repo/fence and exact durable observation are required after every snapshot/history/row await.
    const completion = await applied.complete();
    if (!completion || !completion.current() || !allowed() || !publicationCurrent() || !held.current())
      return null;
    if (application) {
      await images?.prepareApplications([op.oid]);
      if (
        !images?.pendingApplications().some((current) => stableJson(current) === stableJson(application)) ||
        !allowed() ||
        !publicationCurrent() ||
        !held.current()
      )
        return null;
    }
    this.#nativeReports.set(op.oid, { applied, guard: completion, image: application !== null });
    this.#report(
      op.base,
      op.row,
      [
        {
          oid: op.oid,
          base: op.base,
          row: op.row,
          at: new Date(this.#now()).toISOString(),
          ...(applied.again ? { again: true as const } : {}),
        },
      ],
      snap,
    );
    return applied.again ? 'again' : 'written';
  }

  /* 
                                                                                                                     
                                                                                                                    
                                 
   */
  async #note(file: TFile, journal: Journal | undefined): Promise<Judged | 'unread'> {
    const text = await this.#deps.app.vault.read(file);
    if (this.#deps.store.rowFormatHeldIn(file, text)) return 'unread';
    const props = noteProperties(text);
    if (!props) return 'unread';
    return {
      now: {
        fm: props.fm,
        body: splitNote(text).body,
        comments: journal?.get(file.path).comments ?? [],
        hasCommentEdit: (oid) => journal?.hasCommentEdit?.(file.path, oid) ?? false,
      },
      front: props.front,
    };
  }

  /**
   * An operation making a row with the service's number, judged here (`RowNumbers.serviceVerdict`): kept, without the
   * number (made as any row), or `wait` (the holder's grant not here yet). A row already there needs no number.
   */
  async #numbered(op: ReplicaOp, there: boolean): Promise<ReplicaOp | 'wait'> {
    if (op.v !== 1) return op;
    const first = op.do[0];
    const numbers = this.#deps.store.numbers;
    if (there || first?.k !== 'new' || first.n === undefined) return op;
    const verdict = numbers
      ? await numbers.serviceVerdict(this.#deps.store, op.base, op.row, first.n, this.#deps.svc())
      : 'none';
    if (verdict === 'wait') return 'wait';
    if (verdict === 'ok') return op;
    const { n: told, ...step } = first;
    this.#told.set(op.oid, told);
    return { ...op, do: [step, ...op.do.slice(1)] };
  }

  /** The author of an operation: the person of its role in the vault's people (as a command's role is). */
  #signed(op: ReplicaOp): ReplicaOp {
    // Native principals are immutable signed delivery facts. Never fill a v2 identity from local role labels.
    if (op.v !== 1) return op;
    if (op.by !== undefined || typeof op.role !== 'string' || !op.role.trim()) return op;
    const people = this.#deps.store.people;
    return { ...op, by: people?.find(op.role.trim())?.id ?? personId(op.role.trim()) };
  }

  /**
   * The one write of a row the rule decided, then its comments, then its lines. `null` — not written: the page text or
   * the properties changed since they were judged (`judged`), or the write failed; nothing of the row is confirmed,
   * the service lends it again.
   */
  async #write(
    r: RowApply,
    there: TFile | null,
    ops: readonly ReplicaOp[],
    judged: Judged | null,
    targetBody: string | undefined,
    current: () => boolean = () => true,
  ): Promise<Written | null> {
    const { app, store } = this.#deps;
    if (store.newer(r.base) || (there && (await store.rowFormatHeld(there))) || !current()) return null;
    const history = store.history!;
    const w = r.write;
    const mine = ops.filter((op) => op.base === r.base && op.row === r.row);
    const first = mine[0];
    const author: Author = {
      ...(first?.by ? { by: first.by } : {}),
      via: 'svc',
      ...(first ? { oid: first.oid } : {}),
    };
    const journal = this.#deps.comments();
    if (w && (w.comments.length || w.edits.length || w.repeats.length) && !journal) return null;
    if (w?.edits.length && !journal?.editComment) return null;
    let file = there;
    let noted = false;
    /** The page text was written, the properties not (yet): only its lines tell what the note holds. */
    let textOnly = false;
    let lines = r.lines;
    const out: Written = { text: false, comments: new Set() };
    try {
      if (w?.create) {
        const op = mine.find((o) => o.oid === w.create!.oid);
        const values: Frontmatter = { ...w.create.values };
        delete values[TITLE_KEY];
        values[CREATED_BY_KEY] = op?.role.trim() || 'agent';
        const n = w.create.n;
        const given =
          n !== undefined && store.numbers
            ? await store.numbers.given(store, r.base, r.row, n, this.#deps.svc())
            : false;
        file = await store.createRow(r.base, w.create.title, values, {
          id: r.row,
          author: { ...author, oid: w.create.oid },
          ...(w.create.text ? { body: `${w.create.text}\n` } : {}),
          history: false,
          ...(given ? { number: n } : {}),
        });
        noted = true;
        out.text = !!w.create.text;
        await readNew(app, file);
        //                                                                                           
        if (w.create.text) lines = withTextHash(lines, splitNote(await app.vault.read(file)).body);
        //                                                                             
        const told = n ?? this.#told.get(w.create.oid);
        this.#told.delete(w.create.oid);
        if (told !== undefined && !given && store.numbers)
          await store.numbers.moved(store, r.base, r.row, told);
      } else if (w && file) {
        //                                                                                                        
        if (!judged) return null;
        if (w.text) {
          if (targetBody === undefined) return null;
          const body = await this.#writeBody(file, w.text.before, targetBody, judged.front);
          if (body === null) return null;
          noted = true;
          textOnly = true;
          out.text = true;
          // A base embedded in the page went back at its end: the line names the text as written.
          if (body !== w.text.body) lines = withTextHash(lines, body);
        }
        const values: Record<string, unknown> = { ...w.values };
        let title: string | null = null;
        if (TITLE_KEY in values) {
          title = typeof values[TITLE_KEY] === 'string' ? values[TITLE_KEY] : '';
          const next: Frontmatter = { ...judged.now.fm };
          applyTitle(next, title);
          values[TITLE_KEY] = next[TITLE_KEY] ?? null;
          values.aliases = next.aliases ?? null;
        }
        if (Object.keys(values).length || w.text) {
          //                                                                                                      
          await store.writeMany(file, values, {
            author,
            history: false,
            ...(w.text ? { stamp: true } : {}),
            guard: (fm) => current() && sameProperties(judged.now.fm, fm),
          });
          noted = true;
          textOnly = false;
        }
        if (title !== null) await store.relabelLinks(file, title);
      }
      if (file && (await store.rowFormatHeld(file))) return null;
      if (w && file && journal) out.comments = await this.#discussion(file, w, journal);
    } catch (error) {
      if (store.newer(r.base)) return null;
      if (error instanceof WriteRefused)
        console.warn(
          `Buba: row ${r.row} changed while an operation of the agents’ service was applied; it waits`,
        );
      else console.error(`Buba: an operation of the agents’ service on row ${r.row} not applied`, error);
      // The note was written: its lines go all the same — they tell what it now holds; of a page text written and
      // properties refused, only the text's.
      if (noted)
        history.applied(
          store,
          r.base,
          r.row,
          textOnly ? lines.filter((l) => l.op === 'row.text') : lines,
          file,
        );
      return null;
    }
    if (store.newer(r.base) || (file && (await store.rowFormatHeld(file)))) return null;
    history.applied(store, r.base, r.row, lines, file);
    return out;
  }

  /**
   * The page text written as the rule made it, on the note it judged: its text or its block of properties changed
   * meanwhile (the owner typing, Sync), nothing is written and `null` comes back. A base embedded in the page that the
   * new text leaves out goes back at its end.
   */
  async #writeBody(file: TFile, before: string, body: string, front: string): Promise<string | null> {
    const { app, store } = this.#deps;
    let written: string | null = null;
    await app.vault.process(file, (data) => {
      if (store.rowFormatHeldIn(file, data)) return data;
      const note = splitNote(data);
      if (note.body !== before || note.front !== front) return data;
      written = body;
      return note.front + body;
    });
    return written;
  }

  /** The comments, their edits and the notes of repeating tasks; returns the ids of the comments written. */
  async #discussion(file: TFile, w: NonNullable<RowApply['write']>, journal: Journal): Promise<Set<string>> {
    const out = new Set<string>();
    const check = () => this.#deps.store.refuseFreshRow(file);
    /** A comment added by an operation of this write is named by its number until it has its id. */
    const added = new Map<string, string>();
    // A reply may still name a parent by its operation number after it was written in an earlier batch.
    const parents = new Map<string, string>();
    if (w.comments.some((c) => c.thread)) {
      for (const comment of journal.get(file.path).comments) {
        if (comment.idem) parents.set(comment.idem, comment.thread ?? comment.first ?? comment.id);
      }
    }
    for (const c of w.comments) {
      const thread = c.thread ? (parents.get(c.thread) ?? c.thread) : undefined;
      await check();
      const made = await journal.addComment(
        file.path,
        c.text,
        'agent',
        {
          role: c.role,
          ...(c.kind ? { kind: c.kind } : {}),
          ...(thread ? { thread } : {}),
          idem: c.oid,
          when: c.at,
        },
        check,
      );
      added.set(c.oid, made.id);
      parents.set(c.oid, made.thread ?? made.first ?? made.id);
      out.add(made.id);
    }
    for (const e of w.edits) {
      await check();
      const made = await journal.editComment!(
        file.path,
        added.get(e.id) ?? added.get(e.first) ?? e.id,
        e.text,
        e.oid,
        check,
      );
      added.set(e.id, made.id);
      added.set(e.first, made.id);
      out.add(made.id);
    }
    for (const note of w.repeats) {
      const done = parseCivil(note.done);
      const next = parseCivil(note.next);
      if (!done || !next) continue;
      await check();
      const made = await journal.addComment(
        file.path,
        repeatDoneNote(done, next),
        undefined,
        undefined,
        check,
      );
      out.add(made.id);
    }
    return out;
  }

  #report(base: string, row: string, acks: WireAck[], snap: RowSnapshot | null): void {
    const key = rowKey(base, row);
    const had = this.#reports.get(key);
    const byOid = new Map((had?.acks ?? []).map((a) => [a.oid, a]));
    for (const a of acks) byOid.set(a.oid, a);
    const texts = new Map((had?.texts ?? []).map((x) => [x.hash, x]));
    for (const x of snap?.texts ?? []) texts.set(x.hash, x);
    const comments = new Map((had?.comments ?? []).map((c) => [c.comment.id, c]));
    for (const c of snap?.comments ?? []) comments.set(c.comment.id, c);
    this.#reports.set(key, {
      base,
      row,
      acks: [...byOid.values()],
      snapshot: snap?.row ?? had?.snapshot ?? null,
      texts: [...texts.values()],
      comments: [...comments.values()],
    });
  }
}

/** A row's note as the rule judged it: the row (`RowNow`), and the text of its block of properties as it was read. */
interface Judged {
  now: RowNow;
  front: string;
}

/** What a row's write did, for its snapshot: the page text changed, the comments written. */
interface Written {
  text: boolean;
  comments: Set<string>;
}

/** The lines with the last «text changed» naming the text as written. */
function withTextHash(lines: readonly LogAction[], body: string): LogAction[] {
  const at = lines.map((l) => l.op).lastIndexOf('row.text');
  if (at < 0) return [...lines];
  return lines.map((l, i) => (i === at && l.op === 'row.text' ? { ...l, hash: textHash(body) } : l));
}

/* 
                                                                                                                   
                                                                                                            
 */
export function vaultSight(app: App, store: BasesStore, open?: (baseId: string) => boolean): LinkSight {
  return (path) => {
    const dest = app.metadataCache.getFirstLinkpathDest(path, '');
    const at = dest ? locateIn(store.root, dest.path) : null;
    if (at?.kind !== 'row' || !at.baseId) return 'other';
    const isOpen = open ? open(at.baseId) : store.base(at.baseId)?.agents === true;
    return isOpen ? 'open' : 'closed';
  };
}

/* 
                                                                                                                    
                                                                                                                     
                                                                   
 */
export function rowSnapshotter(
  deps: Pick<ApplierDeps, 'app' | 'store' | 'comments' | 'now'>,
): RowSnapshotter {
  return async (baseId, rowId, sight, fresh) => {
    const { app, store } = deps;
    const file = app.vault.getFileByPath(rowPath(baseId, rowId, store.root));
    if (!file) return null;
    const fm = store.frontmatter(file);
    const values: Record<string, unknown> = {};
    for (const f of store.fields(baseId) as readonly FieldSchema[]) {
      const key = noteKey(f.prop);
      if (key && fm[key] !== undefined && fm[key] !== null) values[f.id] = fm[key];
    }
    const times: Record<string, string> = {};
    const later = (key: string, at: string) => {
      const had = times[key];
      if (!had || had < at) times[key] = at;
    };
    for (const { line } of (await store.history?.logs.rowLines(baseId, rowId)) ?? []) {
      if (line.op === 'row.set') later(line.f, line.at);
      else if (line.op === 'row.new') later(TITLE_FIELD, line.at);
      else if (line.op === 'row.text') later('@text', line.at);
      else if (line.op === 'row.del' || line.op === 'row.back') later('@deleted', line.at);
    }
    const comments: readonly FileComment[] = deps.comments()?.get(file.path).comments ?? [];
    for (const c of comments) later('@comments', c.edited ?? c.at);
    const body = splitNote(await app.vault.read(file)).body;
    const row = wireRow(
      {
        row: rowId,
        at: new Date((deps.now ?? Date.now)()).toISOString(),
        title: store.title(file),
        values,
        times,
        body,
        comments,
        ...(typeof fm[CREATED_KEY] === 'string' ? { created: fm[CREATED_KEY] } : {}),
        ...(typeof fm[EDITED_KEY] === 'string' ? { edited: fm[EDITED_KEY] } : {}),
      },
      sight,
    );
    const text = fresh.text ? wireText(body, sight) : null;
    return {
      row,
      texts: text ? [text] : [],
      comments: wireComments(
        rowId,
        comments.filter((c) => fresh.comments.has(c.id)),
        sight,
      ),
    };
  };
}

/** Obsidian's dialog before a large set of operations: yes — «Apply»; Cancel, Esc, a close — no. */
export function confirmMany(app: App): (count: number) => Promise<boolean> {
  return (count) =>
    new Promise((done) =>
      new ChoiceModal(
        app,
        t('applyConfirmTitle'),
        [t('applyConfirmText', { count }), t('applyConfirmLater')],
        [{ text: t('applyConfirmButton'), value: true, main: 'cta' }],
        (answer) => done(answer === true),
      ).open(),
    );
}

/** The notice of a long application: one notice, its text changed as batches go, gone at the end. */
export function noticeProgress(): ApplyProgress {
  let notice: Notice | null = null;
  return {
    show(done, total) {
      const text = t('applyProgress', { done, total });
      if (notice) notice.setMessage(text);
      else notice = new Notice(text, 0);
    },
    end() {
      notice?.hide();
      notice = null;
    },
  };
}

/* 
                                                                                                                      
                                                                                           
 */
export function syncCaughtUp(
  app: App,
  register: (ref: EventRef) => void,
  onStop: (stop: () => void) => void,
): () => boolean {
  let arrived = false;
  void afterOtherDevices(app, register, onStop).then(() => {
    arrived = true;
  });
  return () => arrived && !syncBusy(app);
}
