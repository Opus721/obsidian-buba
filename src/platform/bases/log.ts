//                                                                                                                     
// gathered, and appended in one write after 2 s of quiet (at most 10 s after the first), at once when the window goes
// to the background or the plugin unloads. A series of edits is one append: one version of one small file in Sync, not
// one per keystroke. Parts are read once and again only when they grew; a part never shrinks (one writer, append only).
// Only types come from `obsidian`: tests give an in-memory adapter.
import type { DataAdapter } from 'obsidian';
import { appendJournal } from '../storage/journal-append.ts';
import type { OrderedLine } from '../../core/bases/log/fold.ts';
import { LogLines, withHeld } from '../../core/bases/log/ordered.ts';
import { isNumberLine } from '../../core/bases/log/numbers.ts';
import {
  logLineText,
  LOG_SCHEMA,
  parseLog,
  type LogAction,
  type LogLine,
} from '../../core/bases/log/line.ts';
import {
  logDir,
  partFor,
  partName,
  parsePartName,
  PART_MAX,
  splitForParts,
  utf8Length,
  type OwnPart,
  type PartName,
} from '../../core/bases/log/parts.ts';
import { BASES_DIR, basePaths } from '../../core/bases/paths.ts';

/** Quiet time after the last line before the lines go to disk. */
export const LOG_QUIET_MS = 2000;
/** Longest wait from the first line held to its write. */
export const LOG_LATEST_MS = 10_000;
/*                                                                        */
const HORIZON = 24 * 60 * 60 * 1000;

export type LogAdapter = Pick<
  DataAdapter,
  'exists' | 'write' | 'append' | 'read' | 'list' | 'stat' | 'mkdir'
>;

export interface LogTimers {
  set(run: () => void, ms: number): number;
  clear(id: number): void;
}

export interface BaseLogsOptions {
  adapter: LogAdapter;
  device: string;
  /** Device clock, ms. */
  now?: () => number;
  timers?: LogTimers;
  /** Collection root of the bases (Bases' own by default). */
  root?: string;
  /**
   * Whether a base's folder is there (the vault's own view). A base deleted, or being deleted, keeps its lines held:
   * a write would make its folder again, a base nobody sees; they are written if it comes back. None — always there.
   */
  baseThere?: (dir: string) => boolean;
  readOnly?: (dir: string) => boolean;
}

/** A part as last read: its size, how many lines it held then, and what was skipped in it. */
interface ReadPart {
  size: number;
  count: number;
  unknown: number;
  broken: number;
}

interface BaseState {
  /** Lines stamped and not yet on disk, in order. */
  held: LogLine[];
  /**
   * Lines being appended right now: out of `held`, not yet in `lines`. Readers see them all the same (review of the
   * fixes, 2): a fold made while a write runs never misses a number just given.
   */
  flying: LogLine[];
  /** Parts the vault reported changed since they were read: read again even when below the top (`touched`). */
  dirty: Set<string>;
  /** When the first held line was stamped (for `LOG_LATEST_MS`). */
  since: number;
  timer: number | null;
  /** This device's parts and their sizes, once listed. */
  own: OwnPart[] | null;
  /** Every part read, by file name. */
  read: Map<string, ReadPart>;
  /** The lines of the parts read, in order, by row and of the numbers (`ordered.ts`). */
  lines: LogLines;
  /** The highest part number of each device and month at the last look: a part below it is full, it never grows. */
  top: Map<string, number>;
  /** The write running, so a second flush waits for it. */
  writing: Promise<void>;
  /** Grows whenever the lines of the base change: a line added, a part read again, the base forgotten. */
  version: number;
  /** Whether this device's lines of the base on disk were read before its first write here. */
  seeded: boolean;
  /** The lines in order as last folded, and the version they are of: folded again only when it changed. */
  folded: { version: number; lines: readonly OrderedLine[] } | null;
}

export class BaseLogs {
  readonly #adapter: LogAdapter;
  readonly #device: string;
  readonly #now: () => number;
  readonly #timers: LogTimers;
  readonly #root: string;
  readonly #baseThere: (dir: string) => boolean;
  readonly #readOnly: (dir: string) => boolean;
  readonly #bases = new Map<string, BaseState>();
  /** Hybrid clock: the latest time stamped or read, ms. */
  #clock = 0;

  constructor(opts: BaseLogsOptions) {
    this.#adapter = opts.adapter;
    this.#device = opts.device;
    this.#now = opts.now ?? Date.now;
    this.#timers = opts.timers ?? {
      set: (run, ms) => window.setTimeout(run, ms),
      clear: (id) => window.clearTimeout(id),
    };
    this.#root = opts.root ?? BASES_DIR;
    this.#baseThere = opts.baseThere ?? (() => true);
    this.#readOnly = opts.readOnly ?? (() => false);
  }

  get device(): string {
    return this.#device;
  }

  /** Original durable bytes, including unknown lines the folded reader cannot expose. No parsed-history fallback. */
  async rawHistory(baseId: string): Promise<{ part: string; text: string; bytes: number }[]> {
    await this.flush(baseId);
    const state = this.#bases.get(baseId);
    if (state?.held.length || state?.flying.length) throw new Error('History is not durable');
    const dir = logDir(baseId, this.#root);
    const out: { part: string; text: string; bytes: number }[] = [];
    for (const part of await this.#list(baseId)) {
      const name = partName(part.name);
      const text = await this.#adapter.read(`${dir}/${name}`);
      out.push({ part: name, text, bytes: utf8Length(text) });
    }
    return out;
  }

  #state(baseId: string): BaseState {
    let s = this.#bases.get(baseId);
    if (!s)
      this.#bases.set(
        baseId,
        (s = {
          held: [],
          flying: [],
          dirty: new Set(),
          since: 0,
          timer: null,
          own: null,
          read: new Map(),
          lines: new LogLines(),
          top: new Map(),
          writing: Promise.resolve(),
          version: 0,
          seeded: false,
          folded: null,
        }),
      );
    return s;
  }

  /** The next own line time: not before the device clock, after every line seen, at most a day ahead. */
  #tick(): string {
    const t = this.#now();
    this.#clock = Math.min(Math.max(t, this.#clock + 1), t + HORIZON);
    return new Date(this.#clock).toISOString();
  }

  /** Reserve the normal device/hybrid-clock head for an exact versioned line assembled before its guarded append. */
  head(): { at: string; dev: string } {
    return { at: this.#tick(), dev: this.#device };
  }

  /*                                                                                                */
  #see(at: string): void {
    const ms = Date.parse(at);
    if (ms <= this.#now() + HORIZON && ms > this.#clock) this.#clock = ms;
  }

  /**
   * Stamps an action now and holds it for the next write. Returns the line: its time is the change's, whenever the
   * write happens. A base being deleted or a write failing never loses the line silently: it stays held and is tried
   * again with the next write.
   */
  add(baseId: string, action: LogAction): LogLine {
    const line = { v: LOG_SCHEMA, at: this.#tick(), dev: this.#device, ...action };
    if (this.#readOnly(basePaths(baseId, this.#root).dir)) return line;
    const s = this.#state(baseId);
    if (!s.held.length) s.since = this.#now();
    s.held.push(line);
    s.version++;
    this.#schedule(baseId, s);
    return line;
  }

  #schedule(baseId: string, s: BaseState): void {
    if (s.timer !== null) this.#timers.clear(s.timer);
    const wait = Math.max(0, Math.min(LOG_QUIET_MS, s.since + LOG_LATEST_MS - this.#now()));
    s.timer = this.#timers.set(() => {
      s.timer = null;
      void this.flush(baseId).catch((error) =>
        console.error(`Buba: log of base ${baseId} not written`, error),
      );
    }, wait);
  }

  /** Whether lines wait to be written. */
  pending(baseId?: string): boolean {
    if (baseId) return !!this.#bases.get(baseId)?.held.length;
    for (const s of this.#bases.values()) if (s.held.length) return true;
    return false;
  }

  /** Writes the held lines of a base now (of every base without `baseId`). */
  async flush(baseId?: string): Promise<void> {
    if (baseId === undefined) {
      await Promise.all([...this.#bases.keys()].map((id) => this.flush(id)));
      return;
    }
    const s = this.#bases.get(baseId);
    if (!s) return;
    if (s.timer !== null) {
      this.#timers.clear(s.timer);
      s.timer = null;
    }
    const run = s.writing.then(() => this.#write(baseId, s));
    s.writing = run.catch(() => undefined);
    return run;
  }

  async #write(baseId: string, s: BaseState): Promise<void> {
    if (!s.held.length) return;
    const base = basePaths(baseId, this.#root).dir;
    const canWrite = () => this.#baseThere(base) && !this.#readOnly(base);
    if (!canWrite()) return;
    // The first write of a base since start: its lines are read first, so the clock is past this device's own lines
    // already on disk. Lines stamped before that, when the device clock went back, are stamped again after them:
    //                                                 
    if (!s.seeded) {
      s.seeded = true;
      // The latest of this device's lines on disk only: the held lines are not compared with themselves.
      const latest = await this.#refresh(baseId, s)
        .then(() => {
          let at = '';
          for (const l of s.lines.all()) if (l.line.dev === this.#device && l.line.at > at) at = l.line.at;
          return at;
        })
        .catch(() => '');
      if (latest && s.held.some((l) => l.at <= latest)) {
        s.held = s.held.map((l) => ({ ...l, at: this.#tick() }));
        s.version++;
      }
    }
    if (!canWrite()) return;
    const lines = s.held.splice(0);
    const pending = new Set(lines);
    s.flying = lines;
    try {
      const dir = logDir(baseId, this.#root);
      const own = s.own ?? (s.own = (await this.#list(baseId)).filter((p) => p.name.device === this.#device));
      // Lines of one month go to that month's parts; a write across a month's end writes two runs.
      const byMonth = new Map<string, { texts: string[]; lines: LogLine[] }>();
      for (const line of lines) {
        const month = line.at.slice(0, 7);
        let group = byMonth.get(month);
        if (!group) byMonth.set(month, (group = { texts: [], lines: [] }));
        group.texts.push(`${logLineText(line)}\n`);
        group.lines.push(line);
      }
      for (const [month, group] of byMonth) {
        const first = partFor(own, this.#device, month, 0);
        const current = own.find((p) => same(p.name, first));
        const runs = splitForParts(group.texts, PART_MAX - (current?.size ?? 0));
        let name = first;
        let at = 0;
        for (const [i, run] of runs.entries()) {
          if (i > 0) name = { ...name, n: Math.min(name.n + 1, 999) };
          if (!run.length) continue;
          const text = run.join('');
          const written = group.lines.slice(at, at + run.length);
          at += run.length;
          const part = own.find((p) => same(p.name, name));
          const before = part?.size ?? 0;
          if (!canWrite()) return;
          await this.#ensureDir(dir, canWrite);
          if (!canWrite()) return;
          // What reached the disk: a part whose end was not known gets a line break first (review of the fixes, 8).
          const data = await appendJournal(this.#adapter, `${dir}/${partName(name)}`, text, canWrite);
          if (!data) return;
          const bytes = utf8Length(data);
          if (part) part.size += bytes;
          else own.push({ name, size: bytes });
          this.#wrote(s, name, before, bytes, written);
          for (const line of written) pending.delete(line);
        }
      }
    } catch (error) {
      // Back in front of what came since, in their order; the next write tries again. A part may hold a piece of
      // them now: a line written twice is read as one (fold.ts).
      s.own = null;
      if (pending.size && s.timer === null) this.#schedule(baseId, s);
      throw error;
    } finally {
      if (!this.#readOnly(base)) s.held.unshift(...pending);
      s.flying = [];
    }
  }

  async #ensureDir(dir: string, canWrite: () => boolean): Promise<void> {
    if (await this.#adapter.exists(dir)) return;
    const parts = dir.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join('/');
      if (!(await this.#adapter.exists(path))) {
        if (!canWrite()) return;
        try {
          await this.#adapter.mkdir(path);
        } catch {
          // made at the same time by another write
        }
      }
    }
  }

  /** The parts of a base's log on disk, every device's, with their sizes. */
  async #list(baseId: string): Promise<OwnPart[]> {
    const dir = logDir(baseId, this.#root);
    if (!(await this.#adapter.exists(dir))) return [];
    const listed = await this.#adapter.list(dir);
    const out: OwnPart[] = [];
    for (const path of listed.files) {
      const name = parsePartName(path.slice(path.lastIndexOf('/') + 1));
      if (!name) continue;
      const stat = await this.#adapter.stat(path);
      out.push({ name, size: stat?.size ?? 0 });
    }
    return out;
  }

  /**
   * This device appended `lines` to a part: what is known of the part follows, so it is not read again for its own
   * lines. A part this device had not read to its end before the append is left to be read whole.
   */
  #wrote(s: BaseState, name: PartName, before: number, bytes: number, lines: readonly LogLine[]): void {
    const file = partName(name);
    const known = s.read.get(file);
    if (known ? known.size === before : before === 0) {
      s.read.set(file, {
        size: before + bytes,
        count: (known?.count ?? 0) + lines.length,
        unknown: known?.unknown ?? 0,
        broken: known?.broken ?? 0,
      });
      s.lines.add(lines);
    }
    const key = `${name.device}|${name.month}`;
    s.top.set(key, Math.max(s.top.get(key) ?? 0, name.n));
  }

  /**
   * Reads what is new on disk: parts not read yet, and the last part of each device and month when it grew. A part
   * below the last of its device and month is full and never grows (parts only grow: one writer, append only); of a
   * grown part only its new lines are added.
   */
  async #refresh(baseId: string, s: BaseState): Promise<void> {
    const dir = logDir(baseId, this.#root);
    if (!(await this.#adapter.exists(dir))) return;
    const listed = await this.#adapter.list(dir);
    const top = new Map(s.top);
    const more: LogLine[] = [];
    for (const path of listed.files) {
      const name = parsePartName(path.slice(path.lastIndexOf('/') + 1));
      if (!name) continue;
      const file = partName(name);
      const key = `${name.device}|${name.month}`;
      const known = s.read.get(file);
      top.set(key, Math.max(top.get(key) ?? 0, name.n));
      // A part below the top is full — unless the vault said it changed: Sync may bring a device's next part before
      // the last lines of this one (review of the fixes, 1).
      const dirty = s.dirty.delete(file);
      if (known && name.n < (s.top.get(key) ?? 0) && !dirty) continue;
      const stat = await this.#adapter.stat(path);
      if (known && known.size === (stat?.size ?? 0)) continue;
      const text = await this.#adapter.read(`${dir}/${file}`);
      const parsed = parseLog(text);
      s.read.set(file, {
        size: utf8Length(text),
        count: parsed.lines.length,
        unknown: parsed.unknown,
        broken: parsed.broken,
      });
      for (const line of parsed.lines.slice(known?.count ?? 0)) {
        this.#see(line.at);
        more.push(line);
      }
    }
    s.top = top;
    // Added at once: one sort and one merge however many parts came, in whatever order.
    if (s.lines.add(more).length) s.version++;
  }

  /**
   * Every line of a base's log, each once, in the log's order — the held ones too. Shared: the caller does not change
   * it. A change reads only what is new (`#refresh`) and costs its own lines.
   */
  async read(baseId: string): Promise<readonly OrderedLine[]> {
    const s = this.#state(baseId);
    await this.#refresh(baseId, s);
    if (s.folded?.version === s.version) return s.folded.lines;
    const lines = withHeld(s.lines.all(), [...s.flying, ...s.held], (l) => s.lines.has(l));
    s.folded = { version: s.version, lines };
    return lines;
  }

  /** The lines about one row, in the log's order, the held ones too. */
  async rowLines(baseId: string, rowId: string): Promise<readonly OrderedLine[]> {
    const s = this.#state(baseId);
    await this.#refresh(baseId, s);
    const held = [...s.flying, ...s.held].filter((l) => 'row' in l && l.row === rowId);
    return withHeld(s.lines.row(rowId), held, (l) => s.lines.has(l));
  }

  /** The lines of the numbers (`num.*`, `svc.*`: `isNumberLine`), in the log's order, the held ones too. */
  async numberLines(baseId: string): Promise<readonly OrderedLine[]> {
    const s = this.#state(baseId);
    await this.#refresh(baseId, s);
    const held = [...s.flying, ...s.held].filter(isNumberLine);
    return withHeld(s.lines.numbers(), held, (l) => s.lines.has(l));
  }

  /** Grows whenever the lines of a base change (`read` folds them again then); the same — the same lines. */
  version(baseId: string): number {
    return this.#state(baseId).version;
  }

  /** Lines of a base's log this device skipped: of a newer Buba (`unknown`) and damaged (`broken`). */
  skipped(baseId: string): { unknown: number; broken: number } {
    const out = { unknown: 0, broken: 0 };
    for (const p of this.#bases.get(baseId)?.read.values() ?? []) {
      out.unknown += p.unknown;
      out.broken += p.broken;
    }
    return out;
  }

  /** The vault reports a part of a base's log made or changed (`path` — its file): it is read again at the next look. */
  touched(baseId: string, path: string): void {
    const s = this.#bases.get(baseId);
    if (!s) return;
    s.dirty.add(path.slice(path.lastIndexOf('/') + 1));
    // The fold kept is of the lines before: a reader looks at the disk again.
    s.folded = null;
  }

  /** Forgets what was read of a base (its folder was deleted or replaced); held lines stay. */
  forget(baseId: string): void {
    const s = this.#bases.get(baseId);
    if (!s) return;
    s.read.clear();
    s.lines.clear();
    s.top.clear();
    s.own = null;
    s.folded = null;
    s.version++;
  }

  /** Writes everything held; the plugin calls it on unload and when the window goes to the background. */
  async close(): Promise<void> {
    await this.flush();
  }
}

const same = (a: PartName, b: PartName): boolean =>
  a.device === b.device && a.month === b.month && a.n === b.n;
