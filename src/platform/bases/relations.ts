//                                                                                                              
// filled from the metadata cache, kept up to date row by row from its events, and saved as a cache in the
// device's IndexedDB, like previews. A start reads the cache and only the rows changed since (by modification
// time and size); a lost or broken cache, or another set of relation fields, means reading every row again —
// from Obsidian's metadata cache, no file is opened. Nothing is written into the vault. One index for the vault
// (engine.md E6, R2): every module's store joins it (`addStore`), so a relation between rows of two modules has its
// reverse side and rollups as one inside a module.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { TFile, type App, type EventRef, type TAbstractFile } from 'obsidian';
import { sameValue } from '../../core/bases/backup.ts';
import type { Frontmatter } from '../../core/bases/row.ts';
import { BASES_DIR, locateAny } from '../../core/bases/paths.ts';
import {
  fieldsKey,
  isSnapshot,
  linksOf,
  RelationIndex,
  type IndexSnapshot,
  type RelationField,
  type RowLinks,
} from '../../core/bases/relations.ts';
import type { BasesStore } from './store.ts';

const DATABASE_KEY = 'buba-relations';
const STORE = 'index';
const RECORD = 'snapshot';
/** The cache is written this long after the last change: typing in a cell does not write it on every key. */
const SAVE_DELAY = 3000;

interface RelationSchema extends DBSchema {
  index: { key: string; value: IndexSnapshot };
}

/** How the last build went: for the perf notes and a reviewer's console. */
export interface BuildStats {
  ms: number;
  rows: number;
  fromCache: number;
  read: number;
  cache: 'hit' | 'other-fields' | 'broken' | 'none';
}

type Listener = (paths: readonly string[] | null) => void;

/** Obsidian's own record of what it has read: the metadata cache keeps the version of each note it indexed. */
interface MetadataInternals {
  fileCache?: Record<string, { mtime?: number; size?: number } | undefined>;
}

/* 
                                                                                                                
                                                                                                              
                                                                                                             
                                                     
 */
function stampOf(app: App, file: TFile): string {
  const read = (app.metadataCache as unknown as MetadataInternals).fileCache?.[file.path];
  if (read && typeof read.mtime === 'number' && typeof read.size === 'number')
    return `${read.mtime}:${read.size}`;
  return `${file.stat.mtime}:${file.stat.size}`;
}

/** Most values kept by `memo` at once: past it the memo starts anew (a vault of very many related rows). */
const MEMO_MAX = 200_000;

export class RelationService {
  readonly index = new RelationIndex();
  readonly #app: App;
  /** The stores of the modules whose rows are indexed, the first one's module made the index. */
  readonly #stores: BasesStore[];
  readonly #listeners = new Set<Listener>();
  /** A local write has already notified related rows. Its native metadata acknowledgement may only restamp it. */
  readonly #local = new WeakMap<TFile, { path: string; values: Frontmatter; previous?: Frontmatter }>();
  /** Relation fields with a target, by source base. */
  #sources = new Map<string, RelationField[]>();
  #ready: Promise<void> | null = null;
  #built = false;
  #saveTimer = 0;
  #db: Promise<IDBPDatabase<RelationSchema> | null> | null = null;
  stats: BuildStats | null = null;

  constructor(app: App, store: BasesStore) {
    this.#app = app;
    this.#stores = [store];
  }

  /**
   * Another module's store joins the index (engine.md E6): its rows and relation fields are read too, at once when
   * the index is built already. Returns the undo (the module unloads): its rows leave the index.
   */
  addStore(store: BasesStore): () => void {
    if (this.#stores.includes(store)) return () => {};
    this.#stores.push(store);
    store.relations = this;
    if (this.#built) void store.ready().then(() => this.fieldsChanged());
    return () => {
      const at = this.#stores.indexOf(store);
      if (at < 0) return;
      this.#stores.splice(at, 1);
      if (store.relations === this) store.relations = null;
      this.fieldsChanged();
    };
  }

  /** The store a base belongs to: the first that knows it. */
  #storeOf(baseId: string): BasesStore {
    return this.#stores.find((s) => s.base(baseId)) ?? this.#stores[0]!;
  }

  /** What a path is in the roots of the joined stores; `null` outside them. */
  #locate(path: string) {
    const at = locateAny(path);
    return at && this.#stores.some((s) => (s.root ?? BASES_DIR) === at.root) ? at : null;
  }

  /** Builds the index once (cache first); later calls return the same promise. */
  ready(): Promise<void> {
    this.#ready ??= this.#build();
    return this.#ready;
  }

  /** Whether the index has been built: before that, reverse sides and rollups are empty. */
  get built(): boolean {
    return this.#built;
  }

  /** `listener` gets the rows whose relations or related values changed; `null` — all of them (a rebuild). */
  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(paths: readonly string[] | null): void {
    if (!paths) {
      this.#epoch++;
      this.#memo.clear();
    }
    for (const listener of this.#listeners) {
      try {
        listener(paths);
      } catch (error) {
        console.error('Buba: relations listener failed', error);
      }
    }
  }

  watch(register: (ref: EventRef) => void): void {
    const { metadataCache, vault } = this.#app;
    register(
      metadataCache.on('changed', (file) => {
        const stamp = stampOf(this.#app, file);
        const local = this.#local.get(file);
        const reported = local?.previous && metadataCache.getFileCache(file)?.frontmatter;
        if (
          local?.previous &&
          reported &&
          sameValue(local.previous, reported) &&
          !sameValue(local.values, reported)
        ) {
          // Another listener can release the write overlay in this very event. Only suppress an older receipt
          // after every listener has run and the newer local values are still what readers actually see.
          const previous = local.previous;
          queueMicrotask(() => {
            if (this.#local.get(file) === local) this.#rowChanged(file, stamp, previous);
          });
        } else this.#rowChanged(file, stamp);
      }),
    );
    register(vault.on('delete', (file) => this.#removed(file)));
    register(
      vault.on('rename', (file, old) => {
        if (!this.#built || !(file instanceof TFile)) return;
        const was = this.#locate(old);
        const now = this.#locate(file.path);
        if (was?.kind !== 'row' && now?.kind !== 'row') return;
        const touched = this.index.renameRow(old, file.path);
        // Moved into or out of a base: read as a row of where it is now.
        if (now?.kind === 'row' && this.#sources.has(now.baseId))
          this.#rowChanged(file, stampOf(this.#app, file));
        // A row in a base with no forward fields may still be a target. Drop only the moved row's old
        // source edges; renameRow already transferred the incoming links to the destination path.
        else this.index.removeRow(file.path);
        this.#emit(touched);
        this.#scheduleSave();
      }),
    );
  }

  /**
   * A value computed from a row's relations (its related rows, a rollup), kept while the index says nothing
   * about the row or its neighbours changed (review 5, N2): a big view sorted by a rollup re-sorts on every
   * Bases update, and without this recomputed every row's rollup each time. `key` names what is computed (the
   * field and its settings); before the index is built nothing is kept.
   */
  memo<T>(path: string, key: string, compute: () => T): T {
    if (!this.#built) return compute();
    const version = this.index.version(path);
    const k = `${path}\u0001${key}`;
    const hit = this.#memo.get(k);
    if (hit && hit.version === version && hit.epoch === this.#epoch) return hit.value as T;
    const value = compute();
    if (this.#memo.size >= MEMO_MAX) this.#memo.clear();
    this.#memo.set(k, { version, epoch: this.#epoch, value });
    return value;
  }

  readonly #memo = new Map<string, { version: number; epoch: number; value: unknown }>();
  #epoch = 0;

  /** Called by the store when a base or its fields change: another set of relation fields reads the rows anew. */
  fieldsChanged(): void {
    // A rollup's settings or a field's options may have changed: nothing computed before holds.
    this.#epoch++;
    this.#memo.clear();
    if (!this.#built) return;
    const fields = this.#relationFields();
    if (fieldsKey(fields) === this.index.fields) return;
    const started = performance.now();
    this.index.reset(fieldsKey(fields));
    this.#sources = bySource(fields);
    const { read } = this.#readAll();
    this.stats = {
      ms: performance.now() - started,
      rows: this.index.size,
      fromCache: 0,
      read,
      cache: 'other-fields',
    };
    this.#emit(null);
    this.#scheduleSave();
  }

  /** The module has just written a row: its links are shown at once, before the cache reports the note. */
  rowWritten(file: TFile): void {
    // An empty stamp: the next start reads the row again, whatever the cache says.
    this.#rowChanged(file, '');
  }

  /** Saves a pending cache at once and closes the database (the plugin unloads). */
  async stop(): Promise<void> {
    if (this.#saveTimer) {
      window.clearTimeout(this.#saveTimer);
      this.#saveTimer = 0;
      await this.#save();
    }
    const db = await this.#db;
    db?.close();
  }

  // ---------- building ----------

  /** Relation fields that store links: forward ones with a target (the reverse side is read from them). */
  #relationFields(): RelationField[] {
    const out: RelationField[] = [];
    for (const store of this.#stores)
      for (const base of store.bases())
        for (const f of store.fields(base.id))
          if (f.type === 'relation' && f.target && !f.reverseOf && f.prop.startsWith('note.'))
            out.push({ baseId: base.id, prop: f.prop, target: f.target });
    return out;
  }

  async #build(): Promise<void> {
    await Promise.all(this.#stores.map((s) => s.ready()));
    const started = performance.now();
    let cache: BuildStats['cache'] = 'none';
    const snapshot = await this.#load().catch((error: unknown) => {
      console.error('Buba: relation cache not read', error);
      return undefined;
    });
    // fieldsChanged() skips rebuilds until #built. Read the schema after the last await.
    const fields = this.#relationFields();
    const key = fieldsKey(fields);
    this.#sources = bySource(fields);
    if (snapshot === null) cache = 'broken';
    else if (snapshot && snapshot.fields !== key) cache = 'other-fields';
    else if (snapshot) {
      cache = 'hit';
      this.index.load(snapshot, (path) => {
        const where = this.#locate(path);
        return where?.kind === 'row' && this.#sources.has(where.baseId) ? where.baseId : null;
      });
    }
    if (cache !== 'hit') this.index.reset(key);
    const { read, kept } = this.#readAll();
    this.#built = true;
    this.stats = { ms: performance.now() - started, rows: this.index.size, fromCache: kept, read, cache };
    console.debug('Buba: relation index ready', this.stats);
    this.#emit(null);
    if (read || cache !== 'hit') this.#scheduleSave();
  }

  /** Reads every source row whose stamp differs from the index's; drops rows that are gone. */
  #readAll(): { read: number; kept: number } {
    let read = 0;
    let kept = 0;
    const seen = new Set<string>();
    for (const [baseId, fields] of this.#sources)
      for (const file of this.#storeOf(baseId).rows(baseId)) {
        seen.add(file.path);
        const stamp = stampOf(this.#app, file);
        if (this.index.stamp(file.path) === stamp) {
          kept++;
          continue;
        }
        // Not read by the cache yet: its `changed` event brings it.
        if (!this.#app.metadataCache.getFileCache(file)) continue;
        this.index.setRow(file.path, baseId, this.#links(file, fields, baseId), stamp);
        read++;
      }
    for (const path of this.index.paths()) if (!seen.has(path)) this.index.removeRow(path);
    return { read, kept };
  }

  #links(
    file: TFile,
    fields: readonly RelationField[],
    baseId: string,
    values = this.#storeOf(baseId).frontmatter(file),
  ): RowLinks {
    return linksOf(values, fields, (link) => {
      const dest = this.#app.metadataCache.getFirstLinkpathDest(link.split('#')[0]!, file.path);
      return dest?.path ?? null;
    });
  }

  #rowChanged(file: TFile, stamp: string, previous?: Frontmatter): void {
    if (!this.#built) return;
    const where = this.#locate(file.path);
    if (where?.kind !== 'row') return;
    const fields = this.#sources.get(where.baseId);
    const values = this.#storeOf(where.baseId).frontmatter(file);
    const pending = this.#local.get(file);
    let confirmed = false;
    if (stamp) {
      if (pending) {
        const reported = this.#app.metadataCache.getFileCache(file)?.frontmatter;
        confirmed =
          pending.path === file.path &&
          reported !== undefined &&
          sameValue(previous ?? pending.values, reported) &&
          sameValue(pending.values, values);
        if (confirmed && previous) delete pending.previous;
        else this.#local.delete(file);
      }
    } else {
      // Bound retained data to the newest two local states. Older or unrecognised reports take the
      // ordinary invalidation path, including while a succession of local edits outruns native indexing.
      this.#local.set(file, {
        path: file.path,
        values: structuredClone(values),
        previous: pending?.path === file.path ? pending.values : undefined,
      });
    }
    if (fields) {
      const links = this.#links(file, fields, where.baseId, values);
      if (!this.index.same(file.path, links, where.baseId)) {
        // Alias resolution and renamed targets can change the graph even when the stored YAML is identical.
        const touched = this.index.setRow(file.path, where.baseId, links, stamp);
        this.#scheduleSave();
        this.#emit(touched);
        return;
      }
      this.index.restamp(file.path, stamp);
      this.#scheduleSave();
    }
    // Every genuine value edit still invalidates incoming and outgoing rollups, even with identical links.
    if (!confirmed) this.#emit(this.index.touch(file.path));
  }

  #removed(file: TAbstractFile): void {
    if (!this.#built || this.#locate(file.path)?.kind !== 'row') return;
    this.#emit(this.index.removeRow(file.path));
    this.#scheduleSave();
  }

  // ---------- the cache ----------

  #scheduleSave(): void {
    if (this.#saveTimer) window.clearTimeout(this.#saveTimer);
    this.#saveTimer = window.setTimeout(() => {
      this.#saveTimer = 0;
      void this.#save();
    }, SAVE_DELAY);
  }

  async #save(): Promise<void> {
    try {
      const db = await this.#open();
      await db?.put(STORE, this.index.snapshot(), RECORD);
    } catch (error) {
      console.error('Buba: relation cache not saved', error);
    }
  }

  /** The cached snapshot; `undefined` — none, `null` — one that is not well formed. */
  async #load(): Promise<IndexSnapshot | null | undefined> {
    const db = await this.#open();
    const value: unknown = await db?.get(STORE, RECORD);
    if (value === undefined) return undefined;
    return isSnapshot(value) ? value : null;
  }

  #open(): Promise<IDBPDatabase<RelationSchema> | null> {
    this.#db ??= openDB<RelationSchema>(databaseName(this.#app), 1, {
      upgrade(db) {
        db.createObjectStore(STORE);
      },
    }).catch((error: unknown) => {
      // No IndexedDB (a locked-down device): the index lives in memory and is built at every start.
      console.error('Buba: relation cache unavailable', error);
      return null;
    });
    return this.#db;
  }
}

function bySource(fields: readonly RelationField[]): Map<string, RelationField[]> {
  const out = new Map<string, RelationField[]>();
  for (const f of fields) {
    let list = out.get(f.baseId);
    if (!list) out.set(f.baseId, (list = []));
    list.push(f);
  }
  return out;
}

/**
 * Database name `buba-relations-<id>`, with a random id written once to the vault's local storage, because
 * `app.appId` is not public API (as the preview database).
 */
function databaseName(app: App): string {
  let id: unknown = app.loadLocalStorage(DATABASE_KEY);
  if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    app.saveLocalStorage(DATABASE_KEY, id);
  }
  return `buba-relations-${String(id)}`;
}
