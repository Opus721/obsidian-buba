import { parseYaml, type App } from 'obsidian';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { locateAny } from '../../core/bases/paths.ts';
import { newerAt, watchFormatCommit, retireFormatCommit, resumeFormatCommit } from './read-only.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import {
  rowFormat,
  ROW_FORMAT_KEY,
  unsupportedRowFormat,
  type RowFormat,
} from '../../core/bases/row-format.ts';

export const ROW_FORMAT_LATCH_KEY = 'buba-row-format-latches';
export const ROW_FORMAT_SCOPE_KEY = 'buba-row-format-scope';
export const ROW_FORMAT_DATABASE = 'buba-local-row-formats';

interface Scope {
  v: 1;
  id: string;
  idb?: true;
}
interface Document {
  v: 1;
  entries: Entry[];
}
interface Persisted extends Document {
  legacy: boolean;
  channels: string[];
}
interface FormatDatabase extends DBSchema {
  vaults: { key: string; value: Persisted };
}
class FormatWriteFailed extends Error {}
class NeedsFormatBarrier extends Error {}
interface CoherenceDatabase extends DBSchema {
  barrier: { key: string; value: true };
}
export const rowFormatCoherenceName = (scope: string) => `${ROW_FORMAT_DATABASE}-coherence-${scope}`;

interface Entry {
  root: string;
  base: string;
  min: number;
  unreadable?: true;
}

// RAM evidence survives a plugin reload. After the pending fence drains, the app keeps only plain data.
const HANDOFF = Symbol.for('buba.row-format-handoff');
interface Handoff {
  v: 1;
  entries: Entry[];
  pending?: Promise<void>;
  scope?: Scope;
  channels: string[];
}

function handoff(app: App): Handoff {
  const host = app as unknown as Record<symbol, Handoff | undefined>;
  let value = host[HANDOFF];
  if (!value) {
    value = { v: 1, entries: [], channels: [] };
    Object.defineProperty(host, HANDOFF, { value });
  }
  if (
    value.v !== 1 ||
    !Array.isArray(value.entries) ||
    !value.entries.every(validEntry) ||
    !Array.isArray(value.channels) ||
    !value.channels.every((key) => typeof key === 'string' && /^[0-9a-f]{32}$/.test(key)) ||
    (value.scope !== undefined && !scopeOf(value.scope))
  )
    throw new Error('row format reload evidence is unreadable');
  return value;
}

function validEntry(value: unknown): value is Entry {
  if (value === null || typeof value !== 'object') return false;
  const e = value as Partial<Entry>;
  return (
    typeof e.root === 'string' &&
    !!e.root &&
    typeof e.base === 'string' &&
    !!e.base &&
    typeof e.min === 'number' &&
    Number.isSafeInteger(e.min) &&
    e.min >= 0 &&
    (e.unreadable === undefined || e.unreadable === true)
  );
}

const entryKey = (root: string, base: string) => JSON.stringify([root, base]);

function documentOf(value: unknown): Document | null {
  if (value === null || value === undefined) return null;
  const doc = value as Partial<Document>;
  if (
    doc.v !== 1 ||
    !Array.isArray(doc.entries) ||
    !doc.entries.every(validEntry) ||
    new Set(doc.entries.map((e) => entryKey(e.root, e.base))).size !== doc.entries.length
  )
    throw new Error('unreadable row format latches');
  return doc as Document;
}

function stateOf(value: unknown): Persisted | null {
  const doc = documentOf(value);
  if (!doc) return null;
  const state = value as Partial<Persisted>;
  if (
    typeof state.legacy !== 'boolean' ||
    !Array.isArray(state.channels) ||
    !state.channels.every((id) => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id)) ||
    new Set(state.channels).size !== state.channels.length
  )
    throw new Error('unreadable row format channels');
  return state as Persisted;
}

const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export const rowFormatChannelKey = (scope: string, channel: string) =>
  `buba-row-format-local/${scope}/${channel}`;

function scopeOf(value: unknown): Scope | null {
  if (value === null || value === undefined) return null;
  const scope = value as Partial<Scope>;
  if (
    scope.v !== 1 ||
    typeof scope.id !== 'string' ||
    !/^[0-9a-f]{32}$/.test(scope.id) ||
    (scope.idb !== undefined && scope.idb !== true)
  )
    throw new Error('unreadable row format scope');
  return scope as Scope;
}

const covers = (saved: Entry | undefined, current: Entry): boolean =>
  !!saved && saved.min >= current.min && (!current.unreadable || saved.unreadable === true);

/** If malformed YAML contains the reserved key, never let a repair erase or reinterpret it. */
export function rowFormatOfText(text: string): RowFormat {
  const source = text.replace(/^\uFEFF/, '');
  if (!/^---[ \t]*(?:\r?\n|$)/.test(source)) return null;
  const { front } = splitNote(source);
  const candidate = front || source;
  const possible = candidate.includes(ROW_FORMAT_KEY) || candidate.includes('\\');
  if (!front) return possible ? 'unreadable' : null;
  if (!possible) return null;
  const yaml = front.replace(/^---[^\n]*\n|\r?\n---[ \t]*(?:\r?\n|$)/g, '');
  try {
    return rowFormat(parseYaml(yaml));
  } catch {
    return 'unreadable';
  }
}

/** One durable monotonic view for every store of this vault, scoped by collection root and base. */
export type RowFormatOwner = Pick<
  RowFormatLatches,
  'ready' | 'commitReady' | 'held' | 'see' | 'beforeCommit' | 'onChange'
>;

export class RowFormatLatches {
  static readonly #vaults = new WeakMap<App, RowFormatLatches>();

  static of(app: App): RowFormatLatches {
    let known = this.#vaults.get(app);
    if (!known) this.#vaults.set(app, (known = new RowFormatLatches(app)));
    return known;
  }

  static acquire(app: App): {
    formats: RowFormatLatches;
    owner: RowFormatOwner;
    release: (rows?: Promise<void>) => Promise<void>;
  } {
    let formats = this.of(app);
    if (formats.#retiring) this.#vaults.set(app, (formats = new RowFormatLatches(app)));
    return { formats, ...formats.#lease() };
  }

  readonly #app: App;
  readonly #entries = new Map<string, Entry>();
  readonly #dirty = new Set<string>();
  readonly #channel = randomId();
  readonly #knownChannels = new Set<string>();
  #registered = false;
  readonly #listeners = new Set<() => void>();
  #notified = '';
  #scope: Scope | null = null;
  #db: Promise<IDBPDatabase<FormatDatabase>> | null = null;
  #running: Promise<void> | null = null;
  #loaded = false;
  #uncertain = true;
  #retryAt = 0;
  #failures = 0;
  #generation = 0;
  #mirrored = 0;
  #coherence: IDBPDatabase<CoherenceDatabase> | null = null;
  #knownVersion = 0;
  #legacyPrint = '';
  #owners = 0;
  readonly #active = new Set<symbol>();
  readonly #draining = new Set<symbol>();
  readonly #rowDrains = new Set<Promise<void>>();
  #retiring = false;
  #closing: Promise<void> | null = null;
  readonly #unwatchCommit: () => void;
  readonly #handoff: Handoff;
  #predecessor: Promise<void> | undefined;

  constructor(app: App) {
    this.#app = app;
    this.#handoff = handoff(app);
    this.#predecessor = this.#handoff.pending;
    this.#scope = this.#handoff.scope ? { ...this.#handoff.scope } : null;
    for (const channel of this.#handoff.channels) this.#knownChannels.add(channel);
    this.#takeHandoff();
    this.#unwatchCommit = watchFormatCommit(app, () => this.beforeCommit());
  }

  /** Stores in one app share the witness. The last owner drains its durable fence before closing both handles. */
  retain(): (rows?: Promise<void>) => Promise<void> {
    return this.#lease().release;
  }

  #live(owner?: symbol): boolean {
    return owner === undefined ? !this.#retiring : this.#active.has(owner) || this.#draining.has(owner);
  }

  #lease(): { owner: RowFormatOwner; release: (rows?: Promise<void>) => Promise<void> } {
    if (this.#retiring) throw new Error('row format witness is retired');
    const token = Symbol();
    this.#active.add(token);
    this.#owners++;
    resumeFormatCommit(this.#app);
    let released = false;
    let ownDrain: Promise<void> | undefined;
    let completion: Promise<void> | undefined;
    const release = (rows?: Promise<void>): Promise<void> => {
      if (released) return completion ?? Promise.resolve();
      released = true;
      this.#active.delete(token);
      if (rows) {
        this.#draining.add(token);
        const run = rows.finally(() => {
          this.#draining.delete(token);
          this.#rowDrains.delete(run);
        });
        ownDrain = run;
        this.#rowDrains.add(run);
      }
      if (--this.#owners) return (completion = ownDrain ?? Promise.resolve());
      this.#retiring = true;
      retireFormatCommit(this.#app);
      this.#publishHandoff();
      const closing = (this.#closing = (async () => {
        // The public witness is already retired. Only the captured row owners can finish existing debts.
        await Promise.allSettled([...this.#rowDrains]);
        await this.#running;
        this.#publishHandoff();
        // Closing a witness invalidates it; no retired callback may reopen either database.
        this.#coherence?.close();
        this.#coherence = null;
        const db = await this.#db?.catch(() => null);
        db?.close();
        this.#db = null;
        this.#unwatchCommit();
        this.#listeners.clear();
        // Keep this retired sentinel in its module: late callbacks cannot create an unowned replacement.
        // Only an explicit new owner (acquire) can start a fresh witness.
      })());
      const pending = Promise.all([this.#handoff.pending, closing]).then(() => {
        if (this.#handoff.pending === pending) delete this.#handoff.pending;
      });
      this.#handoff.pending = pending;
      return (completion = pending.then(() => ownDrain));
    };
    return {
      release,
      owner: {
        ready: () => this.ready(token),
        commitReady: () => this.commitReady(token),
        held: (root, base) => this.held(root, base, token),
        see: (root, base, format) => this.see(root, base, format, token),
        beforeCommit: () => this.beforeCommit(token),
        onChange: (listener) => this.onChange(listener),
      },
    };
  }

  #takeHandoff(): void {
    if (
      this.#handoff.scope &&
      (this.#scope?.id !== this.#handoff.scope.id || (this.#handoff.scope.idb && !this.#scope?.idb))
    ) {
      this.#scope = { ...this.#handoff.scope };
      this.#uncertain = true;
    }
    for (const channel of this.#handoff.channels) {
      if (!this.#knownChannels.has(channel)) this.#uncertain = true;
      this.#knownChannels.add(channel);
    }
    for (const entry of this.#handoff.entries) {
      const key = entryKey(entry.root, entry.base);
      if (covers(this.#entries.get(key), entry)) continue;
      this.#merge([entry]);
      this.#dirty.add(key);
      this.#generation++;
      this.#uncertain = true;
    }
  }

  #publishHandoff(): void {
    if (
      this.#scope &&
      (!this.#handoff.scope || (this.#handoff.scope.id === this.#scope.id && this.#scope.idb))
    )
      this.#handoff.scope = { ...this.#scope };
    if (this.#registered) this.#knownChannels.add(this.#channel);
    this.#handoff.channels = [...new Set([...this.#handoff.channels, ...this.#knownChannels])].sort();
    const entries = new Map(this.#handoff.entries.map((entry) => [entryKey(entry.root, entry.base), entry]));
    for (const entry of this.#snapshot()) {
      const key = entryKey(entry.root, entry.base);
      const prior = entries.get(key);
      entries.set(key, {
        ...entry,
        min: Math.max(prior?.min ?? 0, entry.min),
        ...(prior?.unreadable || entry.unreadable ? { unreadable: true } : {}),
      });
    }
    this.#handoff.entries = [...entries.values()];
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
  #changed(): void {
    const state = JSON.stringify([
      this.#loaded,
      this.#uncertain,
      [...this.#dirty],
      [...this.#entries.values()],
    ]);
    if (state === this.#notified) return;
    this.#notified = state;
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        console.error('Buba: row format state listener failed', error);
      }
    }
  }

  #merge(entries: readonly Entry[]): void {
    for (const entry of entries) {
      const key = entryKey(entry.root, entry.base);
      const old = this.#entries.get(key);
      this.#entries.set(key, {
        root: entry.root,
        base: entry.base,
        min: Math.max(old?.min ?? 0, entry.min),
        ...(old?.unreadable || entry.unreadable ? { unreadable: true } : {}),
      });
    }
  }

  #snapshot(): Entry[] {
    return [...this.#entries.values()].sort((a, b) => {
      const x = entryKey(a.root, a.base),
        y = entryKey(b.root, b.base);
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }

  #open(): Promise<IDBPDatabase<FormatDatabase>> {
    return (this.#db ??= openDB<FormatDatabase>(ROW_FORMAT_DATABASE, 1, {
      upgrade(db) {
        db.createObjectStore('vaults');
      },
      terminated: () => {
        this.#db = null;
        this.#uncertain = true;
      },
    }).catch((error: unknown) => {
      this.#db = null;
      throw error;
    }));
  }

  #saveScope(scope: Scope): void {
    this.#app.saveLocalStorage(ROW_FORMAT_SCOPE_KEY, scope);
    if (JSON.stringify(scopeOf(this.#app.loadLocalStorage(ROW_FORMAT_SCOPE_KEY))) !== JSON.stringify(scope))
      throw new Error('row format scope did not persist');
  }

  /** Serialized across windows in the neutral database, so two first launches never allocate competing scopes. */
  async #identity(db: IDBPDatabase<FormatDatabase>): Promise<Scope> {
    const tx = db.transaction('vaults', 'readwrite', { durability: 'strict' });
    try {
      await tx.store.get('@scope-lock');
      let scope = scopeOf(this.#app.loadLocalStorage(ROW_FORMAT_SCOPE_KEY));
      if (this.#scope && (scope?.id !== this.#scope.id || (this.#scope.idb && !scope.idb)))
        throw new Error('row format scope changed');
      if (!scope) {
        const id = randomId();
        scope = { v: 1, id };
        this.#saveScope(scope);
      }
      await tx.done;
      this.#scope = scope;
      return scope;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* An already-finished transaction cannot be aborted; tx.done below retains its actual result. */
      }
      await tx.done.catch(() => {});
      throw error;
    }
  }

  /** Refresh before async operations. Synchronous callbacks only consult RAM; their caller has to pass this gate. */
  ready(owner?: symbol): Promise<void> {
    if (!this.#live(owner)) return this.#closing ?? Promise.resolve();
    this.#takeHandoff();
    if (
      this.#loaded &&
      !this.#uncertain &&
      this.#coherence?.version === this.#knownVersion &&
      !this.#dirty.size &&
      this.#generation === this.#mirrored
    )
      return Promise.resolve();
    return (this.#running ??= this.#recover()
      .catch(async (error: unknown) => {
        // A write abort after a complete read leaves identified dirty bases held. A failed read may hide
        // additional affected bases and must hold the scope until all known replicas can be read again.
        let restored = false;
        if (error instanceof FormatWriteFailed && this.#loaded && this.#scope) {
          try {
            const connection = await this.#openCoherence(this.#scope);
            restored = connection.version === this.#knownVersion;
          } catch {
            /* No readable generation witness: keep the scope held. */
          }
        }
        this.#uncertain = !restored;
        this.#retryAt = Date.now() + Math.min(30_000, 100 * 2 ** Math.min(this.#failures++, 8));
      })
      .finally(() => {
        this.#running = null;
        this.#changed();
        if ((this.#dirty.size || this.#generation > this.#mirrored) && Date.now() >= this.#retryAt)
          this.#requestRecovery();
      }));
  }

  /** Explicit recovery/focus probe also verifies backups that an unchanged coherent read need not scan. */
  recover(): Promise<void> {
    this.#uncertain = true;
    return this.ready();
  }

  /** Async half of a mutation/send barrier; the final callback must still call beforeCommit(). */
  async commitReady(owner?: symbol): Promise<void> {
    await this.ready(owner);
    if (!this.beforeCommit(owner)) await this.ready(owner);
  }

  #adoptCoherence(connection: IDBPDatabase<CoherenceDatabase>): void {
    this.#coherence = connection;
    connection.onversionchange = () => {
      if (this.#coherence === connection) {
        this.#coherence = null;
        this.#uncertain = true;
        this.#changed();
      }
      connection.close();
    };
    connection.onclose = () => {
      if (this.#coherence === connection) {
        this.#coherence = null;
        this.#uncertain = true;
        this.#changed();
      }
    };
  }

  async #openCoherence(scope: Scope): Promise<IDBPDatabase<CoherenceDatabase>> {
    if (this.#coherence) return this.#coherence;
    const connection = await openDB<CoherenceDatabase>(rowFormatCoherenceName(scope.id), undefined, {
      upgrade(db) {
        db.createObjectStore('barrier');
      },
    });
    this.#adoptCoherence(connection);
    return connection;
  }

  /** Upgrade cannot start until every old context has closed its generation witness. Keep that barrier
   * active only across the payload IDB transaction; aborting it cannot admit an uncommitted generation. */
  async #generationBarrier(
    scope: Scope,
    previous: IDBPDatabase<CoherenceDatabase>,
    write: () => Promise<void>,
  ): Promise<boolean> {
    const version = previous.version + 1;
    if (this.#coherence === previous) this.#coherence = null;
    previous.close();
    let ran = false;
    // Keep the original thrown value/identity in its catch scope, without asserting that arbitrary failures are Error.
    let failure: { value: unknown; rethrow: () => never } | undefined;
    let work: Promise<void> = Promise.resolve();
    let completion: Promise<void> = Promise.resolve();
    try {
      const connection = await openDB<CoherenceDatabase>(rowFormatCoherenceName(scope.id), version, {
        upgrade(_db, _old, _next, tx) {
          ran = true;
          let active = true;
          const pump = () => {
            if (active)
              void tx
                .objectStore('barrier')
                .get('@payload')
                .then(pump, () => {});
          };
          pump();
          completion = (async () => {
            try {
              await tx.done;
            } catch (error) {
              if (!failure || failure.value === null || failure.value === undefined)
                failure = {
                  value: error,
                  rethrow: () => {
                    throw error;
                  },
                };
            }
          })();
          const writing = write();
          work = (async () => {
            try {
              await writing;
              active = false;
            } catch (error) {
              failure = {
                value: error,
                rethrow: () => {
                  throw error;
                },
              };
              active = false;
              try {
                tx.abort();
              } catch {
                /* tx.done above owns the native completion even when abort is no longer available. */
              }
            }
          })();
        },
      });
      await work;
      await completion;
      if (failure?.value) {
        connection.close();
        failure.rethrow();
      }
      this.#adoptCoherence(connection);
      if (ran) this.#knownVersion = connection.version;
      return ran;
    } catch (error) {
      await work;
      await completion;
      if (failure?.value) failure.rethrow();
      if ((error as { name?: string })?.name === 'VersionError') return false;
      throw error;
    }
  }

  /** Final synchronous mutation boundary. A live version witness proves IDB generation coherence; raw v1
   * is the legacy exception, so its identity/content is checked here, never on render-only held/see calls. */
  beforeCommit(owner?: symbol): boolean {
    if (!this.#live(owner)) return false;
    this.#takeHandoff();
    if (
      !this.#loaded ||
      this.#uncertain ||
      !this.#coherence ||
      this.#coherence.version !== this.#knownVersion
    ) {
      this.#requestRecovery(owner);
      return false;
    }
    try {
      const scope = scopeOf(this.#app.loadLocalStorage(ROW_FORMAT_SCOPE_KEY));
      const raw: unknown = this.#app.loadLocalStorage(ROW_FORMAT_LATCH_KEY);
      if (scope?.id !== this.#scope?.id || !scope?.idb || JSON.stringify(raw ?? null) !== this.#legacyPrint)
        throw new Error('row format admission witness changed');
      return true;
    } catch {
      this.#uncertain = true;
      this.#requestRecovery(owner);
      return false;
    }
  }

  async #recover(): Promise<void> {
    await this.#predecessor;
    this.#predecessor = undefined;
    this.#takeHandoff();
    const db = await this.#open();
    let scope = await this.#identity(db);
    const local = documentOf(this.#app.loadLocalStorage(ROW_FORMAT_LATCH_KEY));
    if (!scope.idb) {
      // Establish the installation witness BEFORE the first new RAM observation can rely on IDB alone.
      // A crash in bootstrap leaves only an empty/imported legacy record; it cannot hide an acknowledged
      // higher generation behind a scope still claiming that IDB has never been used.
      const bootstrap = db.transaction('vaults', 'readwrite', { durability: 'strict' });
      try {
        const saved = stateOf(await bootstrap.store.get(scope.id));
        if (saved?.legacy && !local) throw new Error('row format legacy channel disappeared');
        if (!saved)
          await bootstrap.store.put(
            { v: 1, entries: local?.entries ?? [], legacy: !!local, channels: [] },
            scope.id,
          );
        await bootstrap.done;
      } catch (error) {
        try {
          bootstrap.abort();
        } catch {
          /* Bootstrap may already have finished; its done promise below reports the original outcome. */
        }
        await bootstrap.done.catch(() => {});
        throw error;
      }
      this.#saveScope({ ...scope, idb: true });
      scope = { ...scope, idb: true };
      this.#scope = scope;
    }
    const hydrate = async (permit: boolean) => {
      const tx = db.transaction('vaults', 'readwrite', { durability: 'strict' });
      let committed: Persisted;
      let generation = this.#generation;
      let readComplete = false;
      try {
        const saved = stateOf(await tx.store.get(scope.id));
        // The raw v1 blob is imported, never replaced: an old window cannot lower another window's new shard.
        if ((scope.idb && !saved) || (saved?.legacy && !local))
          throw new Error('row format storage disappeared');
        this.#merge(local?.entries ?? []);
        this.#merge(saved?.entries ?? []);
        const channels = new Set(saved?.channels ?? []);
        if ([...this.#knownChannels].some((channel) => !channels.has(channel)))
          throw new Error('row format known channel registration disappeared');
        for (const channel of channels) this.#knownChannels.add(channel);
        if (this.#registered && !channels.has(this.#channel))
          throw new Error('row format channel registry disappeared');
        for (const channel of channels) {
          const doc = documentOf(this.#app.loadLocalStorage(rowFormatChannelKey(scope.id, channel)));
          if (!doc) throw new Error('row format local channel disappeared');
          this.#merge(doc.entries);
        }
        if (!channels.has(this.#channel)) {
          // Register an EMPTY private slot before it can hold an observation. A crash before registration leaves
          // no orphaned evidence, and a crash afterwards leaves an ordinary readable slot, not an unclean ticket.
          const key = rowFormatChannelKey(scope.id, this.#channel);
          let own = documentOf(this.#app.loadLocalStorage(key));
          if (!own) {
            try {
              this.#app.saveLocalStorage(key, { v: 1, entries: [] });
              own = documentOf(this.#app.loadLocalStorage(key));
            } catch {
              /* A new, unused LS slot is not prior evidence. IDB remains the durable channel. */
            }
          }
          if (own) {
            this.#merge(own.entries);
            channels.add(this.#channel);
          }
        }
        committed = {
          v: 1,
          entries: this.#snapshot(),
          legacy: !!local || saved?.legacy === true,
          channels: [...channels],
        };
        generation = this.#generation;
        readComplete = true;
        if (!permit && JSON.stringify(saved?.entries) !== JSON.stringify(committed.entries)) {
          await tx.done;
          throw new NeedsFormatBarrier();
        }
        if (JSON.stringify(saved) !== JSON.stringify(committed)) await tx.store.put(committed, scope.id);
        await tx.done;
      } catch (error) {
        try {
          tx.abort();
        } catch {
          /* A completed/aborted transaction retains its outcome through tx.done below. */
        }
        await tx.done.catch(() => {});
        if (error instanceof NeedsFormatBarrier) throw error;
        throw readComplete && this.#loaded ? new FormatWriteFailed() : error;
      }
      // Clear only the generation actually committed. A higher observation during tx.done remains dirty.
      const durable = new Map(committed.entries.map((entry) => [entryKey(entry.root, entry.base), entry]));
      this.#mirrored = Math.max(this.#mirrored, generation);
      for (const key of this.#dirty)
        if (covers(durable.get(key), this.#entries.get(key)!)) this.#dirty.delete(key);
      this.#registered = committed.channels.includes(this.#channel);
      if (this.#registered) this.#knownChannels.add(this.#channel);
      this.#loaded = true;
      this.#uncertain = false;
      this.#failures = 0;
      this.#retryAt = 0;
      this.#legacyPrint = JSON.stringify(local ?? null);
      this.#saveLocal(committed.entries);
      if (
        !this.#handoff.pending &&
        this.#handoff.entries.every((entry) => covers(durable.get(entryKey(entry.root, entry.base)), entry))
      )
        this.#handoff.entries = [];
    };
    for (let attempt = 0; attempt < 4; attempt++) {
      const witness = await this.#openCoherence(scope);
      try {
        await hydrate(false);
        if (this.#coherence !== witness) {
          this.#uncertain = true;
          continue;
        }
        this.#knownVersion = witness.version;
        return;
      } catch (error) {
        if (!(error instanceof NeedsFormatBarrier)) throw error;
        if (await this.#generationBarrier(scope, witness, () => hydrate(true))) return;
      }
    }
    throw new Error('row format generation kept changing during admission');
  }

  #requestRecovery(owner?: symbol): void {
    if (!this.#live(owner)) return;
    if (
      (this.#dirty.size || this.#uncertain || !this.#coherence || this.#generation > this.#mirrored) &&
      Date.now() >= this.#retryAt
    )
      void this.ready(owner);
  }

  /** A private, pre-registered LS replica: there is no shared whole-blob read/replace race across windows. */
  #saveLocal(committed: readonly Entry[]): boolean {
    if (!this.#registered || !this.#scope) return false;
    const key = rowFormatChannelKey(this.#scope.id, this.#channel);
    let before: Document | null;
    try {
      before = documentOf(this.#app.loadLocalStorage(key));
      if (!before) throw new Error('row format local channel disappeared');
      this.#merge(before.entries);
    } catch {
      this.#uncertain = true;
      return false;
    }
    const previous = new Map(before.entries.map((e) => [entryKey(e.root, e.base), e]));
    for (const entry of committed) {
      const old = previous.get(entryKey(entry.root, entry.base));
      previous.set(entryKey(entry.root, entry.base), {
        ...entry,
        min: Math.max(old?.min ?? 0, entry.min),
        ...(old?.unreadable || entry.unreadable ? { unreadable: true } : {}),
      });
    }
    const doc = { v: 1, entries: [...previous.values()] };
    const prior = new Map(before.entries.map((e) => [entryKey(e.root, e.base), e]));
    if (doc.entries.every((entry) => covers(prior.get(entryKey(entry.root, entry.base)), entry))) return true;
    try {
      this.#app.saveLocalStorage(key, doc);
    } catch {
      return false;
    }
    try {
      const read = documentOf(this.#app.loadLocalStorage(key));
      if (!read) throw new Error('row format local channel disappeared');
      this.#merge(read.entries);
      const kept = new Map(read.entries.map((e) => [entryKey(e.root, e.base), e]));
      return doc.entries.every((e) => covers(kept.get(entryKey(e.root, e.base)), e));
    } catch {
      this.#uncertain = true;
      return false;
    }
  }

  held(root: string, base: string, owner?: symbol): boolean {
    if (!this.#live(owner)) return true;
    this.#takeHandoff();
    this.#requestRecovery(owner);
    if (
      !this.#loaded ||
      this.#uncertain ||
      !this.#coherence ||
      this.#coherence.version !== this.#knownVersion ||
      this.#dirty.has(entryKey(root, base))
    )
      return true;
    const entry = this.#entries.get(entryKey(root, base));
    return !!entry && (entry.unreadable === true || unsupportedRowFormat(entry.min));
  }

  see(root: string, base: string, format: RowFormat, owner?: symbol): boolean {
    if (format === null) return this.held(root, base, owner);
    const key = entryKey(root, base);
    const was = this.#entries.get(key);
    const min = Math.max(was?.min ?? 0, typeof format === 'number' ? format : 0);
    const unreadable = was?.unreadable === true || format === 'unreadable';
    if (was?.min !== min || (was?.unreadable === true) !== unreadable) {
      this.#entries.set(key, { root, base, min, ...(unreadable ? { unreadable: true } : {}) });
      this.#dirty.add(key);
      this.#generation++;
      if (!this.#live(owner)) this.#publishHandoff();
      else {
        this.#changed();
        // The second channel is transactional even when the first channel reported success.
        void this.ready(owner);
      }
    }
    return this.held(root, base, owner);
  }
}

/** Check current row bytes for writers that know only a path, including other registered collections. */
export function newerTextAt(app: App, path: string, text: string): boolean {
  const at = locateAny(path);
  return (
    (at?.kind === 'row' && RowFormatLatches.of(app).see(at.root, at.baseId, rowFormatOfText(text))) ||
    newerAt(app, path) !== null
  );
}
