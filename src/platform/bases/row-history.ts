//                                                                                                                    
// it succeeded; the lines go to the base's log (log.ts) with their author and way in. A row changed outside Buba — by
// hand in the Properties panel, by another plugin, by Sync's merge — is seen when the metadata cache reads it: after a
// quiet time, the values that differ from what this device last saw and that no device's line explains are written as
// «changed outside Buba». A value of the wrong shape a merge left (a number, a date, a checkbox) is put back to the last
// good one the history holds. The values last seen live on the device (IndexedDB, else memory) and are saved only after
// the lines that explain them reached the disk: lines lost in a crash come back as «changed outside Buba» at the next
// start. A base without history gets no file and no line. One history per vault, whatever store writes.
import type { App, Plugin, TFile } from 'obsidian';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { FieldSchema } from '../../core/bases/fields.ts';
import { noteKey } from '../../core/bases/fields.ts';
import { textHash } from '../../core/bases/ids.ts';
import {
  acceptance,
  deletedInLog,
  diffValues,
  explained,
  historyEntries,
  keyFields,
  lastGood,
  rowValues,
  sameLinks,
  shapeBroken,
  writeChanges,
} from '../../core/bases/log/history.ts';
import { opLines, type OrderedLine } from '../../core/bases/log/fold.ts';
import {
  logValue,
  TITLE_FIELD,
  LINE_MAX,
  type LogAction,
  type LogValue,
  type Via,
} from '../../core/bases/log/line.ts';
import { locateIn, rowPath } from '../../core/bases/paths.ts';
import { ribbonItems, type RibbonItem } from '../../core/bases/log/ribbon.ts';
import type { Frontmatter } from '../../core/bases/row.ts';
import { deviceId } from '../device.ts';
import { newerAt } from './read-only.ts';
import { BaseLogs, LOG_QUIET_MS, type LogTimers } from './log.ts';
import { RowNumbers } from './numbers.ts';
import type { BasesStore } from './store.ts';
import type { RowHistoryGitHub } from './service/github-observation/row-history.ts';
import type { ObservationPreparation } from './service/github-observation/types.ts';
import {
  buildGitHubStatusLine,
  parseGitHubStatusPayload,
  type GitHubStatusLogLine,
  type GitHubStatusPayload,
} from '../../core/link/github-proof.ts';
import { exactCanonicalJson, stableJson } from '../../core/link/canonical.ts';

type GitHubAppliedArguments = [
  store: BasesStore,
  baseId: string,
  rowId: string,
  line: GitHubStatusLogLine,
  file: TFile,
  expected: GitHubStatusPayload,
];

/** Who made a change and how: the person's id (`p…`), the way in, the agent operation's number. */
export interface Author {
  by?: string;
  via: Via;
  oid?: string;
}

/** Quiet after a row's file changed before it is compared: Sync writes a note and its log in more than one step. */
export const OBSERVE_QUIET_MS = 3000;
/** Text edits of one row on this device within this time are one line «text changed». */
export const TEXT_WINDOW_MS = 10 * 60 * 1000;
/** How long the changes of a row file Buba writes past a store stay its own: well past the quiet before a compare. */
export const WRITING_MS = 30_000;

type Values = Record<string, LogValue>;

/**
 * The snapshot's entry of the fields the rows were seen with (field id → note key), beside the rows: no row id has a
 * `~` (ids.ts), so it is never taken for a row.
 */
const FIELDS_ENTRY = '~fields';
/** A missing row keeps its own earlier key generation until it is observed again, even across restart. */
const ROW_FIELDS_ENTRY = '~fields:';

/** The values each row of a base was last seen with on this device. `null` in a save — the row is gone. */
export interface Snapshots {
  load(baseId: string): Promise<Map<string, Values>>;
  save(baseId: string, rows: ReadonlyMap<string, Values | null>): Promise<void>;
}

export class MemorySnapshots implements Snapshots {
  readonly bases = new Map<string, Map<string, Values>>();
  async load(baseId: string): Promise<Map<string, Values>> {
    return new Map(this.bases.get(baseId) ?? []);
  }
  async save(baseId: string, rows: ReadonlyMap<string, Values | null>): Promise<void> {
    let kept = this.bases.get(baseId);
    if (!kept) this.bases.set(baseId, (kept = new Map<string, Values>()));
    for (const [row, values] of rows) {
      if (values) kept.set(row, structuredClone(values));
      else kept.delete(row);
    }
  }
}

export interface RowHistoryOptions {
  logs: BaseLogs;
  snapshots: Snapshots;
  now?: () => number;
  timers?: LogTimers;
  github?: RowHistoryGitHub;
}

interface BaseSeen {
  rows: Map<string, Values>;
  dirty: Map<string, Values | null>;
  timer: number | null;
}

export class RowHistory {
  readonly logs: BaseLogs;
  /** Installed by the paired 1.7 assembly; absent preserves ordinary/frozen 1.6 history. */
  github: RowHistoryGitHub | null;
  readonly #snapshots: Snapshots;
  readonly #now: () => number;
  readonly #timers: LogTimers;
  readonly #seen = new Map<string, Promise<BaseSeen>>();
  /** Work on a base's values in order: a write's and an observation's never cross. */
  readonly #queues = new Map<string, Promise<void>>();
  /** Rows waiting for quiet before they are compared, by path. */
  readonly #waiting = new Map<string, { timer: number; store: BasesStore; file: TFile }>();
  /** When this device last wrote «text changed» for a row. */
  readonly #texts = new Map<string, number>();

  constructor(opts: RowHistoryOptions) {
    this.logs = opts.logs;
    this.github = opts.github ?? null;
    this.#snapshots = opts.snapshots;
    this.#now = opts.now ?? Date.now;
    this.#timers = opts.timers ?? {
      set: (run, ms) => window.setTimeout(run, ms),
      clear: (id) => window.clearTimeout(id),
    };
  }

  #captureGitHub(
    store: BasesStore,
    file: TFile,
    fm: Frontmatter,
    authored = false,
    before?: Frontmatter,
  ): void {
    if (!this.github) return;
    try {
      // The event's metadata is frozen synchronously; unsupported markers hold before entering the local FIFO.
      store.refuseRowProperties(file, fm);
      const job = this.github.capture(store, file, fm, authored, before);
      if (job) void job.catch(() => console.error('Buba: GitHub observation could not be persisted'));
    } catch {
      // Owning format/source guards keep the scope unknown. Never log a frontmatter value or invent via:file.
    }
  }

  /** Whether a base keeps history: on in its `base.json`, and not a base of a newer Buba (read-only here). */
  on(store: BasesStore, baseId: string | null | undefined): baseId is string {
    return !!baseId && store.base(baseId)?.history === true && !store.newer(baseId);
  }

  #row(store: BasesStore, file: TFile): { baseId: string; rowId: string } | null {
    const at = locateIn(store.root, file.path);
    return at?.kind === 'row' && this.on(store, at.baseId)
      ? { baseId: at.baseId, rowId: file.basename }
      : null;
  }

  #base(baseId: string): Promise<BaseSeen> {
    let seen = this.#seen.get(baseId);
    if (!seen) {
      seen = this.#snapshots
        .load(baseId)
        .catch((error: unknown) => {
          console.error(`Buba: history snapshot of base ${baseId} not read`, error);
          return new Map<string, Values>();
        })
        .then((rows) => ({ rows, dirty: new Map(), timer: null }));
      this.#seen.set(baseId, seen);
    }
    return seen;
  }

  /** Runs `job` after the work on the base queued before it. */
  #queue(baseId: string, job: (seen: BaseSeen) => Promise<void> | void): Promise<void> {
    const run = (this.#queues.get(baseId) ?? Promise.resolve())
      .then(() => this.#base(baseId))
      .then(job)
      .catch((error: unknown) => console.error(`Buba: history of base ${baseId}`, error));
    this.#queues.set(baseId, run);
    return run;
  }

  /* 
                                                                                                               
                                                                                                                    
                                                                                                            
   */
  #reconcile(
    store: BasesStore,
    baseId: string,
    seen: BaseSeen,
    keys: ReadonlyMap<string, string>,
    checkedRow: string,
  ): (() => void) | Promise<(() => void) | null> {
    const now: Values = {};
    for (const [key, field] of keys) now[field] = key;
    const was = seen.rows.get(FIELDS_ENTRY);
    const changedGeneration = !was || diffValues(was, now).length > 0;
    if (!changedGeneration && !seen.rows.has(`${ROW_FIELDS_ENTRY}${checkedRow}`)) return () => {};
    return (async () => {
      const pending = new Map<string, Values | null>();
      if (was) {
        const rows = changedGeneration ? seen.rows : new Map([[checkedRow, seen.rows.get(checkedRow)]]);
        for (const [rowId, values] of rows) {
          if (rowId.startsWith('~') || !values) continue;
          const rowFields = seen.rows.get(`${ROW_FIELDS_ENTRY}${rowId}`) ?? was;
          const changed = diffValues(rowFields, now).map((c) => c.f);
          const file = store.app.vault.getFileByPath(rowPath(baseId, rowId, store.root));
          // Rebaselining a neighbour is an observation too. Read its actual marker, and stage all baselines:
          // a held or unreadable neighbour must not leave a partly acknowledged field generation.
          if (!file) {
            // A real offline deletion has no event here. Keep its values and earlier generation, but let
            // surviving rows progress; if Sync returns it, only that row's changed keys are rebaselined.
            pending.set(`${ROW_FIELDS_ENTRY}${rowId}`, rowFields);
            continue;
          }
          try {
            if (await store.rowFormatHeld(file)) return null;
          } catch {
            return null;
          }
          const fm = store.frontmatter(file);
          const next: Values = { ...values };
          for (const f of changed) {
            const key = now[f];
            const value = typeof key === 'string' ? logValue(fm[key]) : null;
            if (value === null) delete next[f];
            else next[f] = value;
          }
          pending.set(rowId, next);
          if (seen.rows.has(`${ROW_FIELDS_ENTRY}${rowId}`)) pending.set(`${ROW_FIELDS_ENTRY}${rowId}`, null);
        }
      }
      const current: Values = {};
      for (const [key, field] of keyFields(store.fields(baseId))) current[field] = key;
      if (store.newer(baseId) || diffValues(now, current).length) return null;
      // The caller rechecks its own row after these awaits, then commits synchronously with its observation.
      return () => {
        for (const [rowId, next] of pending) this.#keep(baseId, seen, rowId, next);
        this.#keep(baseId, seen, FIELDS_ENTRY, now);
      };
    })();
  }

  #keep(baseId: string, seen: BaseSeen, rowId: string, values: Values | null): void {
    if (values) seen.rows.set(rowId, values);
    else seen.rows.delete(rowId);
    seen.dirty.set(rowId, values);
    if (seen.timer !== null) this.#timers.clear(seen.timer);
    seen.timer = this.#timers.set(() => {
      seen.timer = null;
      void this.#save(baseId, seen);
    }, LOG_QUIET_MS);
  }

  #held(baseId: string): boolean {
    return [...this.stores].some((store) => store.newer(baseId));
  }

  /** The lines first, then the values they explain: a crash between the two is seen again, never lost. */
  async #save(baseId: string, seen: BaseSeen): Promise<void> {
    if (!seen.dirty.size || this.#held(baseId)) return;
    const rows = new Map(seen.dirty);
    seen.dirty.clear();
    try {
      await this.logs.flush(baseId);
      if (!this.#held(baseId)) await this.#snapshots.save(baseId, rows);
    } catch (error) {
      for (const [row, values] of rows) if (!seen.dirty.has(row)) seen.dirty.set(row, values);
      console.error(`Buba: history of base ${baseId} not saved`, error);
    }
  }

  /**
   * The store that writes the vault's deletes and renames of rows into the history: one for the vault (the module's),
   * so a row set aside once is one line, whichever store set it aside. None — each store that follows the vault.
   */
  reporter: BasesStore | null = null;
  /** Every store that writes through this history: a row is compared as the store that last wrote it shows it. */
  readonly stores = new Set<BasesStore>();
  /** Buba's own moves and deletes of rows about to happen, by the path they leave: who made them. */
  readonly #own = new Map<string, Author | null>();

  /** Whether `store` writes the vault's deletes and renames of rows. */
  reports(store: BasesStore): boolean {
    return !this.reporter || this.reporter === store;
  }

  /** Buba is about to move or delete the row at `path`: the vault's event is `author`'s; `null` — the caller writes it. */
  expect(path: string, author: Author | null): void {
    this.#own.set(path, author);
  }

  /** What Buba said of the move or delete leaving `path`, once; `undefined` — nothing: it is not Buba's. */
  claim(path: string): Author | null | undefined {
    if (!this.#own.has(path)) return undefined;
    const author = this.#own.get(path)!;
    this.#own.delete(path);
    return author;
  }

  /** Row files Buba writes past a store (a moved row's links, a restore from a copy): by whom, until when. */
  readonly #writing = new Map<string, { author: Author; until: number }>();

  /* 
                                                                                                                    
                                                
   */
  writing(paths: readonly string[], author: Author): void {
    const until = this.#now() + WRITING_MS;
    for (const path of paths) this.#writing.set(path, { author, until });
  }

  /** Who wrote a row file past a store just now; `null` — nobody in Buba: a change from outside. */
  #writer(path: string): Author | null {
    const w = this.#writing.get(path);
    if (!w) return null;
    if (w.until >= this.#now()) return w.author;
    this.#writing.delete(path);
    return null;
  }

  /** Rows gone from the vault outside Buba, waiting for quiet: by `<baseId>/<rowId>`. */
  readonly #gone = new Map<string, { timer: number; run: () => void }>();

  /* 
                                                                                                                  
                                                                                                                     
                         
   */
  deletedOutside(store: BasesStore, baseId: string, rowId: string): void {
    if (!this.on(store, baseId)) return;
    const key = `${baseId}/${rowId}`;
    const waiting = this.#gone.get(key);
    if (waiting) this.#timers.clear(waiting.timer);
    const run = () => {
      this.#gone.delete(key);
      void this.#queue(baseId, async (seen) => {
        const path = rowPath(baseId, rowId, store.root);
        const present = () => !!store.app.vault.getAbstractFileByPath(path);
        if (store.newer(baseId) || present()) return;
        const lines = await this.logs.rowLines(baseId, rowId);
        if (store.newer(baseId) || present()) return;
        if (!deletedInLog(lines)) {
          const writer = this.#writer(path);
          this.logs.add(baseId, {
            op: 'row.del',
            row: rowId,
            ...(writer?.by ? { by: writer.by } : {}),
            via: writer?.via ?? 'file',
          });
        }
        if (store.newer(baseId)) return;
        this.#keep(baseId, seen, rowId, null);
      });
    };
    // Longer than a compare: the other device's log may come a little after its delete.
    this.#gone.set(key, { timer: this.#timers.set(run, OBSERVE_QUIET_MS * 3), run });
  }

  /** A store's write succeeded: `before` — the row as it was, `changes` — what was written. */
  wrote(
    store: BasesStore,
    file: TFile,
    before: Frontmatter,
    changes: Readonly<Record<string, unknown>>,
    author: Author,
  ): void {
    const at = this.#row(store, file);
    if (!at) return;
    const keys = keyFields(store.fields(at.baseId));
    for (const ch of writeChanges(before, changes, keys))
      this.logs.add(at.baseId, {
        op: 'row.set',
        row: at.rowId,
        f: ch.f,
        was: ch.was,
        now: ch.now,
        ...(author.by ? { by: author.by } : {}),
        via: author.via,
        ...(author.oid ? { oid: author.oid } : {}),
      });
    const after: Frontmatter = { ...before };
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined) delete after[key];
      else after[key] = value;
    }
    const values = rowValues(after, keys);
    this.#captureGitHub(store, file, after, true, before);
    void this.#queue(at.baseId, (seen) => {
      if (!store.newer(at.baseId)) this.#keep(at.baseId, seen, at.rowId, values);
    });
  }

  /** A row made by a store: its values are its first seen ones, no line for each. */
  created(store: BasesStore, file: TFile, fm: Frontmatter, author: Author): void {
    const at = this.#row(store, file);
    if (!at) return;
    this.#captureGitHub(store, file, fm);
    this.logs.add(at.baseId, {
      op: 'row.new',
      row: at.rowId,
      ...(author.by ? { by: author.by } : {}),
      via: author.via,
      ...(author.oid ? { oid: author.oid } : {}),
    });
    const values = rowValues(fm, keyFields(store.fields(at.baseId)));
    void this.#queue(at.baseId, (seen) => {
      if (!store.newer(at.baseId)) this.#keep(at.baseId, seen, at.rowId, values);
    });
  }

  /** A row deleted by a store (to the trash; `to` — moved into that base). */
  deleted(store: BasesStore, baseId: string, rowId: string, author: Author, to?: string): void {
    if (!this.on(store, baseId)) return;
    this.logs.add(baseId, {
      op: 'row.del',
      row: rowId,
      ...(author.by ? { by: author.by } : {}),
      via: author.via,
      ...(to ? { to } : {}),
      ...(author.oid ? { oid: author.oid } : {}),
    });
    void this.#queue(baseId, (seen) => {
      if (!store.newer(baseId)) this.#keep(baseId, seen, rowId, null);
    });
  }

  /** A row deleted and brought back (Undo, Ctrl+Z): its values are seen again from the file, no line for each. */
  back(store: BasesStore, file: TFile, author: Author): void {
    const at = this.#row(store, file);
    if (!at) return;
    this.logs.add(at.baseId, {
      op: 'row.back',
      row: at.rowId,
      ...(author.by ? { by: author.by } : {}),
      via: author.via,
      ...(author.oid ? { oid: author.oid } : {}),
    });
    const values = rowValues(store.frontmatter(file), keyFields(store.fields(at.baseId)));
    void this.#queue(at.baseId, (seen) => {
      if (!store.newer(at.baseId)) this.#keep(at.baseId, seen, at.rowId, values);
    });
  }

  /**
   * The text of a row's page changed: one line for edits close together, the text itself is not kept. An agent's
   * operation always has its own line: a repeat of it looks for its number; so has a revert of the service's change
   * (`via: revert`): the next revert reads the page as the person's.
   */
  async textEdited(store: BasesStore, file: TFile, author: Author, current?: () => void): Promise<void> {
    current?.();
    const at = this.#row(store, file);
    if (!at) return;
    const now = this.#now();
    const last = this.#texts.get(file.path);
    if (!author.oid && author.via !== 'revert' && last !== undefined && now - last < TEXT_WINDOW_MS) return;
    const path = file.path;
    const text = await store.app.vault.read(file);
    current?.();
    if (store.rowFormatHeldIn(file, text)) return;
    const finalLast = this.#texts.get(path);
    if (!author.oid && author.via !== 'revert' && finalLast !== undefined && now - finalLast < TEXT_WINDOW_MS)
      return;
    this.#texts.set(path, now);
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
    this.logs.add(at.baseId, {
      op: 'row.text',
      row: at.rowId,
      hash: textHash(body),
      ...(author.by ? { by: author.by } : {}),
      via: author.via,
      ...(author.oid ? { oid: author.oid } : {}),
    });
  }

  /* 
                                                                                                                       
                                                                                                                       
                                                                                                          
   */
  applied(
    store: BasesStore,
    baseId: string,
    rowId: string,
    lines: readonly LogAction[],
    file: TFile | null,
  ): void {
    if (store.newer(baseId)) return;
    for (const line of lines) this.logs.add(baseId, line);
    if (!file || !this.on(store, baseId)) return;
    const fm = store.frontmatter(file);
    const proof = lines.some((line) => 'githubProof' in line);
    const statusField = store.base(baseId)?.role?.fields.status;
    const status = statusField ? store.fields(baseId).find((field) => field.id === statusField) : null;
    const statusKey = status ? noteKey(status.prop) : null;
    const statusLine = lines.find((line) => line.op === 'row.set' && line.f === statusField);
    // Own proof writes are captured by the fresh metadata/raw-row port, never a partial optimistic overlay.
    if (!proof)
      this.#captureGitHub(
        store,
        file,
        fm,
        !!statusLine,
        statusLine?.op === 'row.set' && statusKey ? { ...fm, [statusKey]: statusLine.was } : undefined,
      );
    const values = rowValues(fm, keyFields(store.fields(baseId)));
    void this.#queue(baseId, (seen) => {
      if (!store.newer(baseId)) this.#keep(baseId, seen, rowId, values);
    });
  }

  /** Paired 1.7 writer calls this after its guarded atomic value/format/receipt write. No ACK is emitted here. */
  appliedGitHub(...args: GitHubAppliedArguments): Promise<ObservationPreparation> {
    const [store, base, row, line, file, expected] = args;
    const text = exactCanonicalJson(line, LINE_MAX),
      payload = parseGitHubStatusPayload(expected);
    if (text === null || !payload)
      return Promise.resolve({ kind: 'pending', why: 'github-observation-line' });
    return this.#appliedGitHub(
      store,
      base,
      row,
      JSON.parse(JSON.stringify(line)) as GitHubStatusLogLine,
      file,
      payload,
    ).catch(() => ({
      kind: 'pending',
      why: 'github-observation-history-unavailable',
    }));
  }
  async #appliedGitHub(
    store: BasesStore,
    baseId: string,
    rowId: string,
    line: GitHubStatusLogLine,
    file: TFile,
    expected: GitHubStatusPayload,
  ): Promise<ObservationPreparation> {
    if (!this.github || store.newer(baseId) || (await store.rowFormatHeld(file)))
      return { kind: 'pending', why: 'github-observation-row-held' };
    const preflight = buildGitHubStatusLine(line.githubProof, {
      at: line.at,
      dev: line.dev,
      ...(line.by ? { by: line.by } : {}),
    });
    if (
      !preflight.ok ||
      line.row !== rowId ||
      expected.base !== baseId ||
      expected.row !== rowId ||
      stableJson(preflight.line) !== stableJson(line)
    )
      return { kind: 'pending', why: 'github-observation-line' };
    const existing = await this.operation(baseId, line.oid);
    if (
      existing.length &&
      !existing.every(
        ({ line: kept }) =>
          kept.v === 2 &&
          kept.op === 'row.set' &&
          kept.row === rowId &&
          kept.f === line.f &&
          stableJson(kept.was) === stableJson(line.was) &&
          stableJson(kept.now) === stableJson(line.now) &&
          'githubProof' in kept &&
          stableJson(kept.githubProof) === stableJson(line.githubProof),
      )
    )
      return { kind: 'pending', why: 'github-observation-oid-conflict' };
    const permit = await this.github.beforeApplied(store, file, expected, line.githubProof);
    if (permit.kind === 'pending') return permit;
    if (await store.rowFormatHeld(file)) return { kind: 'pending', why: 'github-observation-row-held' };
    if (!permit.current()) return { kind: 'pending', why: 'github-applied-changed' };
    if (!existing.length) this.applied(store, baseId, rowId, [line], file);
    await this.logs.flush(baseId);
    if (this.logs.pending(baseId) || (await store.rowFormatHeld(file)))
      return { kind: 'pending', why: 'github-observation-history-pending' };
    return this.github.applied(store, file, expected, line.githubProof);
  }

  /** Only appends the original locally authored bytes; never changes the row or acknowledges an operation. */
  async appendGitHubJournal(
    store: BasesStore,
    base: string,
    row: string,
    line: GitHubStatusLogLine,
    file: TFile,
    permit: import('./service/github-observation/types.ts').AppliedObservationPermit,
  ): Promise<boolean> {
    if (
      permit.kind !== 'ready' ||
      !this.github ||
      store.newer(base) ||
      (await store.rowFormatHeld(file)) ||
      line.dev !== this.logs.device
    )
      return false;
    const checked = buildGitHubStatusLine(line.githubProof, {
      at: line.at,
      dev: line.dev,
      ...(line.by ? { by: line.by } : {}),
    });
    if (!checked.ok || stableJson(checked.line) !== stableJson(line) || line.row !== row) return false;
    const existing = await this.operation(base, line.oid);
    if (existing.length) return existing.length === 1 && stableJson(existing[0]!.line) === stableJson(line);
    if (!permit.current() || (await store.rowFormatHeld(file)) || !permit.current()) return false;
    // Full versioned action retains the reserved at/dev; BaseLogs uses the original device's normal part selection.
    this.applied(store, base, row, [line], file);
    await this.logs.flush(base);
    if (this.logs.pending(base) || (await store.rowFormatHeld(file))) return false;
    const durable = await this.operation(base, line.oid);
    return durable.length === 1 && stableJson(durable[0]!.line) === stableJson(line);
  }

  /** The cache read a row again: compared after a quiet time (one wait per row, whatever store reports it). */
  observe(store: BasesStore, file: TFile): void {
    if (!this.#row(store, file)) return;
    const observed = store.app.metadataCache.getFileCache(file)?.frontmatter;
    if (observed) this.#captureGitHub(store, file, observed);
    const waiting = this.#waiting.get(file.path);
    if (waiting) this.#timers.clear(waiting.timer);
    const timer = this.#timers.set(() => {
      this.#waiting.delete(file.path);
      void this.check(store, file);
    }, OBSERVE_QUIET_MS);
    this.#waiting.set(file.path, { timer, store, file });
  }

  /**
   * Compares a row's file with what this device last saw: a change no line of any device explains is written as seen
   * in the file; a value of a broken shape is put back to the last good one. The first sight of a row only fills.
   */
  async check(store: BasesStore, file: TFile): Promise<void> {
    await store.formatReady();
    const at = this.#row(store, file);
    if (!at) return Promise.resolve();
    return this.#queue(at.baseId, async (seen) => {
      if (await store.rowFormatHeld(file)) return;
      // unreadable properties: the store's own repair runs first
      if (!store.app.metadataCache.getFileCache(file)?.frontmatter) return;
      // The note as the store that wrote it shows it: Buba's own write the cache has not read yet is no change from
      // outside, whichever store (the module's, the commands') made it (review of the fixes, 3).
      const fm = ([...this.stores].find((s) => s !== store && s.overlaid(file.path)) ?? store).frontmatter(
        file,
      );
      const protectedStatus = this.github ? await this.github.beforeCheck(store, file) : null;
      if (protectedStatus && (await store.rowFormatHeld(file))) return;
      const fields = store.fields(at.baseId);
      const keys = keyFields(fields);
      const now = rowValues(fm, keys);
      const previous = seen.rows.get(at.rowId);
      if (protectedStatus) {
        const field = protectedStatus.field;
        if (protectedStatus.kind === 'handled') {
          const value = logValue(protectedStatus.value);
          if (value === null) delete now[field];
          else now[field] = value;
        } else if (previous && Object.hasOwn(previous, field)) now[field] = previous[field]!;
        else delete now[field];
      }
      const needsLines = previous && diffValues(previous, now).length > 0;
      const lines = needsLines ? await this.logs.rowLines(at.baseId, at.rowId) : [];
      if (needsLines && (await store.rowFormatHeld(file))) return;
      const plan = this.#reconcile(store, at.baseId, seen, keys, at.rowId);
      const reconcile = typeof plan === 'function' ? plan : await plan;
      if (!reconcile) return;
      if (typeof plan !== 'function' && (await store.rowFormatHeld(file))) return;
      // A schema change during either read belongs to the next observation, with values of that generation.
      const current = keyFields(store.fields(at.baseId));
      if (current.size !== keys.size || [...keys].some(([k, f]) => current.get(k) !== f)) return;
      reconcile();
      const old = seen.rows.get(at.rowId);
      if (!old) {
        this.#keep(at.baseId, seen, at.rowId, now);
        return;
      }
      const changes = diffValues(old, now);
      if (!changes.length) return;
      const writer = this.#writer(file.path);
      for (const ch of changes) {
        if (protectedStatus?.field === ch.f) continue; // Causal observer alone owns attribution of this field.
        if (explained(lines, at.rowId, ch)) continue;
        const field = fieldOf(fields, ch.f);
        // New labels of the same links (a row renamed): no change of the relation.
        if (field?.type === 'relation' && sameLinks(ch.was, ch.now)) continue;
        const key = field ? noteKey(field.prop) : null;
        if (field && key && shapeBroken(field, fm[key])) {
          const good = lastGood(lines, field);
          if (good !== undefined) {
            await store.write(file, key, good, { stamp: false, history: false });
            if (await store.rowFormatHeld(file)) return;
            this.logs.add(at.baseId, { op: 'row.repair', row: at.rowId, f: ch.f, bad: ch.now, now: good });
            if (good === null) delete now[ch.f];
            else now[ch.f] = good;
            continue;
          }
        }
        this.logs.add(at.baseId, {
          op: 'row.set',
          row: at.rowId,
          f: ch.f,
          was: ch.was,
          now: ch.now,
          ...(writer?.by ? { by: writer.by } : {}),
          via: writer?.via ?? 'file',
          ...(writer?.oid ? { oid: writer.oid } : {}),
        });
      }
      if (!store.newer(at.baseId)) this.#keep(at.baseId, seen, at.rowId, now);
    });
  }

  /* 
                                                                                                                    
                                                                                                                   
                                                                                                                    
   */
  async sweep(store: BasesStore, baseId: string): Promise<void> {
    if (!this.on(store, baseId)) return;
    const rows = store.rows(baseId);
    for (let i = 0; i < rows.length; i += SWEEP_BATCH) {
      await Promise.all(rows.slice(i, i + SWEEP_BATCH).map((f) => this.check(store, f)));
      if (i + SWEEP_BATCH < rows.length) await new Promise((r) => window.setTimeout(r, 0));
    }
  }

  /* 
                                                                                                                      
                                                                                                                   
   */
  async ribbon(store: BasesStore, file: TFile): Promise<RibbonItem[]> {
    const at = this.#row(store, file);
    if (!at) return [];
    const entries = historyEntries(await this.logs.rowLines(at.baseId, at.rowId));
    const fields = store.fields(at.baseId);
    const fm = store.frontmatter(file);
    const current = new Map(Object.entries(rowValues(fm, keyFields(fields))));
    const info = store.base(at.baseId);
    const statusId = info?.role?.fields.status;
    const status = fields.find((f) => (statusId ? f.id === statusId : f.type === 'status'));
    const me = store.people?.me().id;
    const key = status ? noteKey(status.prop) : null;
    const accepted = status && me && key ? acceptance(entries, status, me, fm[key]) : null;
    return ribbonItems(entries, new Map(fields.map((f) => [f.id, f])), current, accepted);
  }

  /* 
                                                                                                                   
                                                                                                               
   */
  async operation(baseId: string, oid: string): Promise<OrderedLine[]> {
    return opLines(await this.logs.read(baseId), oid);
  }

  /** Rows still waiting for quiet are compared now; then lines and values go to disk. */
  async flush(): Promise<void> {
    await this.github?.flush();
    for (const [path, w] of [...this.#waiting]) {
      this.#timers.clear(w.timer);
      this.#waiting.delete(path);
      void this.check(w.store, w.file);
    }
    for (const g of [...this.#gone.values()]) {
      this.#timers.clear(g.timer);
      g.run();
    }
    await Promise.all([...this.#queues.values()]);
    await this.github?.flush();
    await this.logs.flush();
    await Promise.all(
      [...this.#seen].map(async ([baseId, p]) => {
        const seen = await p;
        if (seen.timer !== null) this.#timers.clear(seen.timer);
        seen.timer = null;
        await this.#save(baseId, seen);
      }),
    );
  }
}

const fieldOf = (fields: readonly FieldSchema[], id: string): FieldSchema | undefined =>
  id === TITLE_FIELD ? undefined : fields.find((f) => f.id === id);

// ---------- the device's copy of the values seen ----------

const DB_STORE = 'rows';
const DATABASE_KEY = 'buba-history-db';

interface SnapshotSchema extends DBSchema {
  rows: { key: string; value: Values };
}

/** Values seen, in IndexedDB under `<baseId>/<rowId>`; without IndexedDB (a locked-down device) — in memory. */
export class DeviceSnapshots implements Snapshots {
  readonly #app: App;
  readonly #memory = new MemorySnapshots();
  #db: Promise<IDBPDatabase<SnapshotSchema> | null> | null = null;

  constructor(app: App) {
    this.#app = app;
  }

  #open(): Promise<IDBPDatabase<SnapshotSchema> | null> {
    this.#db ??= openDB<SnapshotSchema>(databaseName(this.#app), 1, {
      upgrade(db) {
        db.createObjectStore(DB_STORE);
      },
    }).catch((error: unknown) => {
      console.error('Buba: history snapshot unavailable, kept in memory', error);
      return null;
    });
    return this.#db;
  }

  async load(baseId: string): Promise<Map<string, Values>> {
    const db = await this.#open();
    if (!db) return this.#memory.load(baseId);
    const range = IDBKeyRange.bound(`${baseId}/`, `${baseId}/￿`);
    const [keys, values] = await Promise.all([db.getAllKeys(DB_STORE, range), db.getAll(DB_STORE, range)]);
    const out = new Map<string, Values>();
    keys.forEach((key, i) => out.set(key.slice(baseId.length + 1), values[i]!));
    return out;
  }

  async save(baseId: string, rows: ReadonlyMap<string, Values | null>): Promise<void> {
    const db = await this.#open();
    if (!db) return this.#memory.save(baseId, rows);
    const tx = db.transaction(DB_STORE, 'readwrite');
    for (const [row, values] of rows) {
      const key = `${baseId}/${row}`;
      if (values) void tx.store.put(values, key);
      else void tx.store.delete(key);
    }
    await tx.done;
  }
}

/** Database `buba-history-<id>`, the id written once to the vault's local storage (as the relation cache's). */
function databaseName(app: App): string {
  let id: unknown = app.loadLocalStorage(DATABASE_KEY);
  if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    app.saveLocalStorage(DATABASE_KEY, id);
  }
  return `buba-history-${String(id)}`;
}

// ---------- one history for the vault ----------

const histories = new WeakMap<App, { history: RowHistory; numbers: RowNumbers }>();

/** Quiet after a base's log changed before the holder does its duties: Sync brings several parts at once. */
const DUTIES_QUIET_MS = 2000;

/**
 * Gives a store the vault's one history and numbers (the module's store and the commands' write the same rows): made
 * with the first store, written out when the plugin unloads and when the window goes to the background. `watch` — the
 * module's store: it does what this device owes the numbers at start and whenever a base's log changes.
 */
export function attachHistory(plugin: Plugin, store: BasesStore, watch = false): RowHistory {
  const { app } = plugin;
  let shared = histories.get(app);
  if (!shared) {
    const logs = new BaseLogs({
      adapter: app.vault.adapter,
      device: deviceId(app),
      //                                                                              
      baseThere: (dir) => !!app.vault.getAbstractFileByPath(dir),
      readOnly: (dir) => newerAt(app, dir) !== null,
    });
    shared = {
      history: new RowHistory({ logs, snapshots: new DeviceSnapshots(app) }),
      numbers: new RowNumbers(logs),
    };
    histories.set(app, shared);
    const h = shared.history;
    // The window going to the background is the last sure moment on a phone (no window under the commands' tests).
    if (typeof document !== 'undefined')
      plugin.registerDomEvent(document, 'visibilitychange', () => {
        if (document.visibilityState === 'hidden') void h.flush();
      });
    // Quitting Obsidian: the lines held go to disk first (Obsidian waits for the tasks of «quit»), then the rest.
    plugin.registerEvent(
      app.workspace.on('quit', (tasks) => {
        const done = h.logs.flush().then(() => h.flush());
        if (tasks && typeof tasks.add === 'function') tasks.add(() => done);
      }),
    );
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
      plugin.registerDomEvent(window, 'beforeunload', () => void h.logs.flush());
    plugin.register(() => {
      void h.flush();
      histories.delete(app);
    });
  }
  const { history, numbers } = shared;
  store.history = history;
  store.numbers = numbers;
  history.stores.add(store);
  // The module's store follows the vault for the history; the commands' store, which follows it too, is quiet.
  if (watch) history.reporter = store;
  plugin.register(() => {
    void store.released.then(() => {
      if (store.history === history) store.history = null;
      if (store.numbers === numbers) store.numbers = null;
      if (history.reporter === store) history.reporter = null;
      history.stores.delete(store);
    });
  });
  if (watch) {
    watchNumbers(plugin, store, numbers);
    watchSweeps(plugin, store, history);
  }
  return history;
}

/** The numbers' duties of every base with «ID» once the bases are read, then of a base whose log changed. */
function watchNumbers(plugin: Plugin, store: BasesStore, numbers: RowNumbers): void {
  const timers = new Map<string, number>();
  const due = (baseId: string) => {
    if (!numbers.on(store, baseId)) return;
    const timer = timers.get(baseId);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.set(
      baseId,
      window.setTimeout(() => {
        timers.delete(baseId);
        void numbers
          .duties(store, baseId)
          .catch((error: unknown) => console.error(`Buba: numbers of base ${baseId}`, error));
      }, DUTIES_QUIET_MS),
    );
  };
  const changed = (file: { path: string }) => {
    const at = locateIn(store.root, file.path);
    if (at?.kind !== 'log') return;
    // A part Sync brought or grew: read again even below its device's last part (review of the fixes, 1).
    store.history?.logs.touched(at.baseId, file.path);
    due(at.baseId);
  };
  plugin.registerEvent(plugin.app.vault.on('create', changed));
  plugin.registerEvent(plugin.app.vault.on('modify', changed));
  plugin.register(() => {
    for (const timer of timers.values()) window.clearTimeout(timer);
  });
  void store.ready().then(() => {
    for (const base of store.bases()) due(base.id);
  });
}

/** Rows a sweep compares at a time (`RowHistory.sweep`). */
const SWEEP_BATCH = 200;

/** A sweep of every base with history once the bases are read, and of a base whose history was just turned on. */
function watchSweeps(plugin: Plugin, store: BasesStore, history: RowHistory): void {
  const on = new Set<string>();
  const sweep = (baseId: string) =>
    void history
      .sweep(store, baseId)
      .catch((error: unknown) => console.error(`Buba: history of base ${baseId}`, error));
  void store.ready().then(() => {
    for (const base of store.bases())
      if (history.on(store, base.id)) {
        on.add(base.id);
        sweep(base.id);
      }
    plugin.register(
      store.onChange((baseId) => {
        const now = history.on(store, baseId);
        if (now && !on.has(baseId)) sweep(baseId);
        if (now) on.add(baseId);
        else on.delete(baseId);
      }),
    );
  });
}
