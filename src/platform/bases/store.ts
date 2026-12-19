//                                                                                                            
// under `__buba-data/bases/<baseId>/`. Base and field descriptions are read once at start and then follow
// vault events, so views read them synchronously while rendering; a write updates memory at once and the
// file right after. Rows are plain notes: values are read from Obsidian's metadata cache and written with
// `processFrontMatter`; an open row page takes the new properties into its editor itself (src/bases/note-body.ts).
import {
  getFrontMatterInfo,
  normalizePath,
  Notice,
  parseYaml,
  stringifyYaml,
  TFile,
  TFolder,
  type App,
  type CachedMetadata,
  type EventRef,
  type TAbstractFile,
} from 'obsidian';
import { checkCanvasFileCards, requireRowFileIndex, requireUnusedRowFiles } from './row-file-references.ts';
import {
  admitMilestoneEdit,
  admitMilestoneField,
  MilestoneRefused,
  type MilestoneNativeMode,
  milestoneNativeWorld,
  readNativeMilestoneValue,
  milestoneRowScopeKnown,
  milestoneRowSemanticsHeld,
} from './milestone-native.ts';
import { MILESTONE_KEY, readMilestoneMarker, type MilestoneMarker } from '../../core/bases/milestone.ts';
import { resolveMilestoneBinding, readMilestoneValue } from '../../core/bases/milestone-model.ts';
import { moveMilestoneAside } from './milestone-files.ts';
import { parseBase, baseJson, baseNeeds, newerBaseVersion, type BaseInfo } from '../../core/bases/base.ts';
import {
  fieldJson,
  fixedChange,
  mergeFixed,
  parseField,
  noteKey,
  newerField,
  type FieldSchema,
} from '../../core/bases/fields.ts';
import { isId, newId } from '../../core/bases/ids.ts';
import { jsonText, LateFiles } from '../../core/bases/late-json.ts';
import {
  BASES_DIR,
  DELETED,
  basePaths,
  fieldPath,
  freeName,
  locateIn,
  nameFromBaseFile,
  rowFilesDir,
  rowPath,
  safeName,
} from '../../core/bases/paths.ts';
import {
  applyTitle,
  placeTitle,
  TITLE_KEY,
  CREATED_BY_KEY,
  EDITED_KEY,
  ICON_KEY,
  newRowFrontmatter,
  titleOf,
  type Frontmatter,
} from '../../core/bases/row.ts';
import { WriteOverlay, type Changes } from '../../core/bases/overlay.ts';
import { relabelValue } from '../../core/bases/links.ts';
import type { RelationService } from './relations.ts';
import type { Author, RowHistory } from './row-history.ts';
import type { RowNumbers } from './numbers.ts';
import { isLineOid, isLogValue, type LogAction } from '../../core/bases/log/line.ts';
import type { MilestoneOpV2 } from '../../core/link/milestone-wire.ts';
import { MILESTONE_STATE_PART } from '../../core/bases/milestone-schema.ts';
import { readMilestoneState } from '../../core/bases/milestone-state.ts';
import { NUMBER_KEY, numberChanges, withoutNumber } from '../../core/bases/log/numbers.ts';
import { roleRefusal } from '../../core/bases/base-role.ts';
import type { Backup, Backups } from './backup.ts';
import type { PeopleStore } from './people.ts';
import { peopleOptions } from '../../core/bases/people.ts';
import { tellPropertyTypes } from './property-types.ts';
import { isEmpty } from '../../core/bases/values.ts';
import { setPersonColors, setPersonGlyphs, setPersonKinds } from '../person-color.ts';
import { glyphOf } from '../../core/bases/person-glyph.ts';
import { madeByBuba } from './made.ts';
import { cleanCache } from './environment.ts';
import { appendRank, rankOf, RANK_KEY } from '../../core/bases/rank.ts';
import { t as basesT } from '../../core/i18n/dict/bases.ts';
import { sameValue } from '../../core/bases/backup.ts';
import { keepsStamp, repairStampKeys } from '../../core/bases/stamps.ts';
import { OwnTitles } from '../../core/bases/own-titles.ts';
import { t as stampsT } from '../../core/i18n/dict/bases-stamps.ts';
import { NewerBase, refuseBase, watchBaseAccess } from './read-only.ts';
import { baseRefusal, type BaseAction, type BaseRefusal } from '../../core/bases/access.ts';
import { showsBase } from '../../core/bases/paths.ts';
import { ROWS_FORMAT, ROW_FORMAT_KEY, STATUS_RECEIPT_KEY, rowFormat } from '../../core/bases/row-format.ts';
import { composeGitHubRowReceipt } from '../../core/link/github-proof.ts';
import { RowFormatLatches, rowFormatOfText, type RowFormatOwner } from './row-format.ts';
import { nonGithubStatusEdit, StatusReceiptWriteRefused } from '../../core/bases/status-receipt-write.ts';
import { prepareRowReceiptRestore } from './row-receipt-restore.ts';
import {
  authorizedV2Effect,
  projectAuthorizedV2,
  type AuthorizedV2,
  type GitHubOpV2,
  type ImageOpV2,
  type V2Current,
} from '../../core/link/op-v2.ts';

type Listener = (baseId: string) => void;

export { NewerBase };

/** A visible tail with no base36 successor; the view can make room and include that change in its Undo. */
export class AppendTailFull extends Error {
  readonly rows: readonly TFile[];
  constructor(rows: readonly TFile[]) {
    super(basesT('noAppendRank'));
    this.rows = rows;
  }
}

// Let Obsidian index a cold collection. Only an isolated metadata miss warrants opening a row note.
const APPEND_DIRECT_READS = 8;
const APPEND_INDEX_WAIT_MS = 30_000;

/** The tail of a manual table. A group footer supplies its members, a general New action uses the base. */
export interface AppendPosition {
  group: string;
  rows?: readonly TFile[];
}

/*                                                                                                         */
export class RoleField extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoleField';
  }
}

/* 
                                                                                                                    
                                                                                                              
 */
export interface SchemaSource {
  fields(collection: string): readonly FieldSchema[];
  /** Calls `listener` with the collection whose fields changed; returns the undo. */
  onChange?(listener: (collection: string) => void): () => void;
}

/**
 * How a value reaches a row note (E2). Bases: the frontmatter edit with `processFrontMatter`. The tracker: its
 * operations — an event in the journal, then the projection (spine §3.2 p. 5). `changes` — the keys and values
 * (`undefined` removes a key); `edit` — the same change as a frontmatter edit.
 */
const MILESTONE_CREATE = Symbol('native-milestone-create');
const MILESTONE_DELETE = Symbol('native-milestone-delete');

export interface RowWriter {
  write(file: TFile, changes: Changes, edit: (fm: Frontmatter) => void): Promise<void>;
}

/** A collection store: Bases' without options; another module's with its root, fields in code and writer. */
export interface StoreOptions {
  root?: string;
  schema?: SchemaSource;
  writer?: RowWriter;
  /**
   * The time «Last edited» stamps a row with (G22, `buba-edited`): the clock by default; a module with its own
   * `writer` gives its own clock to be stamped at all (the tracker the time of its journal's event); `false` — this
   * store's rows are never stamped.
   */
  stamps?: (() => number) | false;
}

/**
 * How a write treats «Last edited» (G22): `stamp: false` — a rewrite of the module that is no edit of the row;
 * `at` — the time of the edit it stamps, when that was earlier than the write (text owed since its save).
 */
export interface WriteOptions {
  stamp?: boolean;
  at?: number;
  /*                                                                                                                 */
  author?: Author;
  /* 
                                                                                                                      
                                                                                                                
   */
  oid?: string;
  /** `false` — no line of history: a repair the history makes itself and logs its own way. */
  history?: false;
  /* 
                                                                                                                  
                                                                                                                      
                                                  
   */
  guard?: (fm: Readonly<Frontmatter>) => boolean;
  /** Actual successful native pre/postimage for the existing Undo recorder. Never an authorization input. */
  onWritten?: (before: Readonly<Frontmatter>, after: Readonly<Frontmatter>) => void;
}

/** A write whose `guard` found the note's properties not as the caller read them: nothing was written. */
export class WriteRefused extends Error {
  constructor() {
    super('Buba: the note changed since it was read; nothing was written');
    this.name = 'WriteRefused';
  }
}

/** An operation number no line can hold (`isLineOid`): refused before anything is written. */
export class BadOid extends Error {
  constructor() {
    super('Buba: an operation number is a text of 1 to 200 characters');
    this.name = 'BadOid';
  }
}

/** Keys whose change alone is no edit of the row (G22): a place in a manual order, as Notion's. */
const NOT_EDITS: ReadonlySet<string> = new Set([RANK_KEY, EDITED_KEY]);

/** Rows whose link labels are rewritten at once after a rename. */
const RELABEL_BATCH = 32;
/** The kind of the copy made before a row whose stamp line Sync kept twice is put right (backup.ts `START_KINDS`). */
const REPAIR_KIND = 'stamps';
/** How long after the last row put right the owner is told about them all (`#tellRepaired`). */
const REPAIR_TELL_MS = 1500;
/** Local storage of the names this device wrote into rows, until Sync brings them back (core/bases/own-titles.ts). */
export const OWN_TITLES_KEY = 'buba-bases-own-titles';

/** Frontmatter of a note the cache has not read: one object, so a row's version stays the same. */
const NO_FRONTMATTER: Frontmatter = Object.freeze({});

export class BasesStore {
  readonly app: App;
  readonly #milestoneDeleting = new Set<string>();
  readonly #milestoneProtectedRows = new Set<string>();
  readonly #milestoneOrdinaryRows = new Map<string, { file: TFile; fm: Frontmatter }>();
  readonly #bases = new Map<string, BaseInfo>();
  readonly #baseWrites = new Map<string, { tail: Promise<void>; confirmed?: BaseInfo }>();
  readonly #fields = new Map<string, Map<string, FieldSchema>>();
  /** Only the newest read of each description may publish. Startup waits for the read that overtook it. */
  readonly #descriptionReads = new Map<string, { emit: boolean; done: Promise<void> }>();
  /** A schema event may describe the temporary two-name stage of an option rename.
   * Defer its read until all writes on that path settle. Reads already in flight
   * are superseded by the next write, just as they are by a newer file event. */
  readonly #fieldWrites = new Map<
    string,
    { count: number; reload: boolean; readers: ((done: Promise<void>) => void)[] }
  >();
  readonly #listeners = new Set<Listener>();
  readonly #rowListeners = new Set<(file: TFile) => void>();
  readonly #goneListeners = new Set<(path: string) => void>();
  /** Values just written, shown until the metadata cache reports the note (review 2A, N8). */
  readonly #written = new WriteOverlay();
  #ready: Promise<void> | null = null;
  /** Description files that did not read and wait for their content (review RG-3, core/bases/late-json.ts). */
  readonly #late = new LateFiles((path) => void this.#reloadPath(path, true, true), {
    set: (run, ms) => window.setTimeout(run, ms),
    clear: (id) => window.clearTimeout(id),
  });
  /** The relation index (set by the module at start): reverse sides and rollups read it. */
  relations: RelationService | null = null;
  /* 
                                                                                                                 
                                                                                                                      
                                                                                                  
   */
  get backups(): Backups | null {
    return this.#backups;
  }
  set backups(backups: Backups | null) {
    this.#backups = backups;
    if (backups) backups.readOnly = (baseId) => this.newer(baseId);
  }
  #backups: Backups | null = null;
  /*                                                                                                             */
  history: RowHistory | null = null;
  /*                                                                          */
  numbers: RowNumbers | null = null;
  /**
   * Who makes a change the caller does not name: the owner in the interface for the module's store; an agent through
   * its command for the store of the commands.
   */
  author: () => Author = () => ({ by: this.#people?.me().id, via: 'ui' });

  /** Who makes a write and the operation it applies: the caller's author, or the store's, with `oid` (`BadOid`). */
  #authorOf(opts: { author?: Author; oid?: string }): Author {
    const author = opts.author ?? this.author();
    const oid = opts.oid ?? author.oid;
    if (oid === undefined) return author;
    if (!isLineOid(oid)) throw new BadOid();
    return { ...author, oid };
  }

  /**
   * The vault's people (set by the module at start, D-4): a field of type «People» (`people`) offers them as its
   * options, whatever options its own file still holds — so the picker, the colors, groups and conditions read the
   * one list. Its file keeps its own options untouched for an older build on another device.
   */
  #people: PeopleStore | null = null;
  #peopleVersion = 0;
  readonly #looks = new WeakMap<FieldSchema, { version: number; field: FieldSchema }>();
  /** Whether the cache's reports reach the overlay (`watch`): only then is a row's version worth anything. */
  #watching = false;

  setPeople(people: PeopleStore): () => void {
    this.#people = people;
    const off = people.onChange(() => {
      this.#peopleVersion++;
      for (const baseId of this.#fields.keys()) this.#emit(baseId);
    });
    // The avatar of a comment's author in the person's color, as an assignee's (S4-10).
    const colors = setPersonColors((name) => (name === null ? people.me() : people.find(name))?.color);
    // The avatar's shape too: an agent a rounded square wherever it is drawn (engine.md E15).
    const kinds = setPersonKinds((name) => people.find(name)?.kind);
    //                                                                                     
    const glyphs = setPersonGlyphs((name) => {
      const p = name === null ? people.me() : people.find(name);
      return p ? { glyph: glyphOf(p), me: p.me === true } : undefined;
    });
    return () => {
      off();
      colors();
      kinds();
      glyphs();
    };
  }

  get people(): PeopleStore | null {
    return this.#people;
  }

  /** A field as views read it: a people field with the vault's people as its options. */
  #look(f: FieldSchema | undefined): FieldSchema | undefined {
    if (!f?.people || !this.#people) return f;
    const cached = this.#looks.get(f);
    if (cached?.version === this.#peopleVersion) return cached.field;
    const field = { ...f, options: peopleOptions(this.#people.list(true)) };
    this.#looks.set(f, { version: this.#peopleVersion, field });
    return field;
  }

  /** The collection root: `__buba-data/bases` for Bases (E1). */
  readonly root: string;
  readonly #schema: SchemaSource | null;
  readonly #writer: RowWriter;
  readonly #nativeFrontmatter: boolean;
  readonly supportsRowRankCompare: boolean;
  readonly #stamps: (() => number) | null;
  readonly #formats: RowFormatOwner;
  readonly #textStampPermit = Symbol();
  readonly #releaseFormats: (rows?: Promise<void>) => Promise<void>;
  /** Owned metadata stays attached until accumulated row writes and their history are durable. */
  readonly released: Promise<void>;
  #released: () => void = () => {};
  #disposing: Promise<void> | null = null;
  readonly #rowWrites = new Set<Promise<void>>();
  /** Footer appends in one base see the preceding append's committed place, even before Bases indexes it. */
  readonly #appends = new Map<string, Promise<void>>();
  readonly #lastAppend = new Map<string, { file: TFile; path: string }>();

  #rowWork(): () => void {
    let finish: () => void = () => {};
    const work = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.#rowWrites.add(work);
    return () => {
      this.#rowWrites.delete(work);
      finish();
    };
  }

  constructor(app: App, options: StoreOptions = {}) {
    this.released = new Promise<void>((resolve) => {
      this.#released = resolve;
    });
    this.app = app;
    this.root = options.root ?? BASES_DIR;
    this.#schema = options.schema ?? null;
    // A module with a writer of its own takes the stamp only when it asks for it with its clock: an unknown key
    // must not reach its journal (E2).
    this.#stamps =
      options.stamps === false ? null : (options.stamps ?? (options.writer ? null : () => Date.now()));
    this.#nativeFrontmatter = options.writer === undefined;
    this.supportsRowRankCompare = this.#nativeFrontmatter;
    this.#writer = options.writer ?? {
      write: (file, _changes, edit) => app.fileManager.processFrontMatter(file, edit),
    };
    this.#ownKey = this.root === BASES_DIR ? OWN_TITLES_KEY : `${OWN_TITLES_KEY}:${this.root}`;
    this.#own = this.#stamps
      ? new OwnTitles(app.loadLocalStorage(this.#ownKey), this.#stamps())
      : new OwnTitles(null);
    // A writer that holds only the vault asks by path (read-only.ts): a file in a base of a newer Buba is not written.
    this.#unwatchAccess = watchBaseAccess(app, (path, action, text) => {
      const own = this.#locate(path)?.baseId;
      const ids = new Set(own ? [own] : []);
      if (text !== undefined)
        for (const id of this.#bases.keys()) if (showsBase(text, id, this.root)) ids.add(id);
      let first: { reason: BaseRefusal; name: string } | null = null;
      for (const id of ids) {
        const reason = this.refusal(id, action);
        if (!reason) continue;
        const found = { reason, name: this.baseName(id) };
        if (reason === 'newer-format') return found;
        first ??= found;
      }
      return first;
    });
    try {
      const lease = RowFormatLatches.acquire(app);
      this.#formats = lease.owner;
      this.#releaseFormats = lease.release;
      this.#unwatchFormats = this.#formats.onChange(() => {
        for (const id of this.#bases.keys()) this.#emit(id);
      });
    } catch (error) {
      this.#unwatchAccess();
      throw error;
    }
  }

  readonly #unwatchAccess: () => void;
  readonly #unwatchFormats: () => void;

  /** What a vault path is in this store's root (only Bases' for Bases: engine.md risk R1). */
  #locate(path: string) {
    return locateIn(this.root, path);
  }

  /** Fixed fields of a collection from the module's code, by id. */
  #fixed(baseId: string): readonly FieldSchema[] {
    return this.#schema?.fields(baseId) ?? [];
  }

  /** Follows the fields the module gives in code (the tracker's teams and labels change them). */
  watchSchema(): () => void {
    return this.#schema?.onChange?.((collection) => this.#emit(collection)) ?? (() => {});
  }

  /** Reads all bases and fields once; later calls return the same promise. */
  ready(): Promise<void> {
    this.#ready ??= this.#formats.ready().then(() => this.#loadAll());
    return this.#ready;
  }

  /** The local format journal must be read/recovered before a writer, observer or confirmation is admitted. */
  formatReady(): Promise<void> {
    return this.#formats.ready();
  }

  /** Follows changes of base and schema files made elsewhere (Sync, another window, a person in the explorer). */
  watch(register: (ref: EventRef) => void): void {
    this.#watching = true;
    const { vault } = this.app;
    const changed = (file: TAbstractFile) => void this.#reloadPath(file.path);
    // A row whose properties YAML cannot read because Sync kept a stamp line twice (G22): put right at once.
    register(
      this.app.metadataCache.on('changed', (file, _data, cache) => {
        this.#noteRead(file, cache);
        this.#repairIfBroken(file, cache);
        //                                                                                                           
        this.history?.observe(this, file);
      }),
    );
    void this.ready().then(() => this.#repairAll());
    register(vault.on('modify', changed));
    register(vault.on('create', changed));
    register(
      vault.on('delete', (file) => {
        // A row of a base with history gone outside Buba (the explorer, another plugin, a sync): «deleted» without
        // an author. Buba's own deletes are written by `deleteRow` and set aside (row-delete.ts) before this.
        const at = locateIn(this.root, file.path);
        if (at?.kind === 'row' && this.history?.reports(this)) {
          const own = this.history.claim(file.path);
          if (own === undefined) this.history.deletedOutside(this, at.baseId, at.rowId!);
          else if (own) this.history.deleted(this, at.baseId, at.rowId!, own);
        }
        this.#read.delete(file.path);
        if (this.#own.forget(file.path)) this.#saveOwn();
        this.#written.moved(file.path);
        this.#forget(file.path);
        this.#gone(file.path);
      }),
    );
    register(
      vault.on('rename', (file, old) => {
        // A row set aside by «Delete» and brought back by «Undo» (row-delete.ts): «deleted», «brought back».
        // One store writes it (the module's), by who set the row aside (a command under its role) or this one's.
        const history = this.history?.reports(this) ? this.history : null;
        const author = history?.claim(old) ?? this.author();
        const from = locateIn(this.root, old);
        const to = locateIn(this.root, file.path);
        if (from?.kind === 'row' && asideOf(this.root, file.path)?.rowId === from.rowId)
          history?.deleted(this, from.baseId, from.rowId!, author);
        else if (to?.kind === 'row' && file instanceof TFile && asideOf(this.root, old)?.rowId === to.rowId)
          history?.back(this, file, author);
        this.#read.delete(old);
        if (this.#own.moved(old, file.path)) this.#saveOwn();
        this.#written.moved(old, file.path);
        this.#forget(old);
        this.#gone(old);
        void this.#reloadPath(file.path);
        void this.#nameFromFile(file, old);
      }),
    );
    register(this.app.metadataCache.on('changed', (file) => this.#written.reported(file.path)));
  }

  /**
   * A base's `.base` file renamed in its folder by Obsidian — the title in the view's header, the way a phone renames
   * a base — renames the base (`nameFromBaseFile`): the tree and the row pages went on showing the old name of
   * `base.json` (audit 31.10).
   */
  async #nameFromFile(file: TAbstractFile, old: string): Promise<void> {
    if (!(file instanceof TFile)) return;
    const at = this.#locate(file.path);
    if (at?.kind !== 'base' || this.#locate(old)?.baseId !== at.baseId) return;
    // A base of a newer Buba keeps its `base.json` as that Buba wrote it: the name follows once Buba is updated.
    if (this.refusal(at.baseId, 'structure-write') || this.baseFile(at.baseId)?.path !== file.path) return;
    const info = this.#bases.get(at.baseId);
    const name = info ? nameFromBaseFile(info.name, file.basename, at.baseId) : null;
    if (info && name) await this.saveBase({ ...info, name });
  }

  /* 
                                                                                                                      
                                                                                                                        
                                                                                                                 
                                                                                                                 
                                                                        
   */
  dispose(rows?: Promise<void>): Promise<void> {
    if (this.#retired) return this.#disposing ?? Promise.resolve();
    this.#retired = true;
    this.#unwatchFormats();
    this.#descriptionReads.clear();
    this.#late.dispose();
    if (this.#tellTimer !== null) window.clearTimeout(this.#tellTimer);
    this.#tellTimer = null;
    const drain =
      rows || this.history || this.#rowWrites.size
        ? (async () => {
            const declared = await Promise.allSettled([rows, ...this.#rowWrites]);
            while (this.#rowWrites.size) await Promise.allSettled([...this.#rowWrites]);
            await this.history?.flush();
            const failed = declared.find((result) => result.status === 'rejected');
            if (failed?.status === 'rejected')
              throw failed.reason instanceof Error
                ? failed.reason
                : new Error('Buba: row debt failed', { cause: failed.reason });
          })()
        : undefined;
    if (!drain) this.#unwatchAccess();
    this.#disposing = this.#releaseFormats(drain).finally(() => {
      this.#unwatchAccess();
      this.#released();
    });
    return this.#disposing;
  }

  #retired = false;
  /** Synchronous lifetime fence for existing external native adapters, including pending retirement drain. */
  get rowWritesActive(): boolean {
    return !this.#retired;
  }

  #refuseRetired(): void {
    if (this.#retired)
      throw new Error('Buba: the bases of an unloaded plugin write no file from what they kept in memory');
  }

  /**
   * Calls `listener` with the path of a note deleted or renamed away: what is kept worked out from it (the manual
   * order, the values under a sum, G40) is dropped.
   */
  onGone(listener: (path: string) => void): () => void {
    this.#goneListeners.add(listener);
    return () => this.#goneListeners.delete(listener);
  }

  #gone(path: string): void {
    for (const listener of this.#goneListeners) listener(path);
  }

  /** Calls `listener` when the module writes a row: its new values can be shown before the cache has them. */
  onRowWrite(listener: (file: TFile) => void): () => void {
    this.#rowListeners.add(listener);
    return () => this.#rowListeners.delete(listener);
  }

  /** Calls `listener` with the base id whenever a base or one of its fields changes. */
  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(baseId: string): void {
    this.relations?.fieldsChanged();
    for (const listener of this.#listeners) {
      try {
        listener(baseId);
      } catch (error) {
        console.error('Buba: bases listener failed', error);
      }
    }
  }

  async #loadAll(): Promise<void> {
    const root = this.app.vault.getAbstractFileByPath(this.root);
    if (!(root instanceof TFolder)) return;
    // Obsidian splices children in place. A deletion during an await must not skip the next entry.
    for (const dir of [...root.children]) if (dir instanceof TFolder) await this.#loadDescription(dir.name);
  }

  async #loadDescription(baseId: string): Promise<void> {
    const paths = basePaths(baseId, this.root);
    await this.#reloadPath(paths.json, false);
    const schema = this.app.vault.getAbstractFileByPath(paths.schema);
    if (schema instanceof TFolder)
      for (const f of [...schema.children]) if (f instanceof TFile) await this.#reloadPath(f.path, false);
  }

  /** Reads a base's `base.json` and fields again (a folder repaired at start, platform/bases/repair.ts). */
  async reloadBase(baseId: string): Promise<void> {
    await this.#loadDescription(baseId);
    this.#emit(baseId);
  }

  /**
   * A description file as JSON. An empty or cut-off one is not an error at once: Sync creates the file and
   * writes its content in two steps, and the second step is a change that reads it again (review RG-3). It is
   * reported only when the `final` read, after the wait, fails too.
   */
  async #readJson(path: string, current: () => boolean, final: boolean): Promise<unknown> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      this.#late.forget(path);
      return undefined;
    }
    let text: string;
    try {
      text = await this.app.vault.cachedRead(file);
    } catch (error) {
      if (!current()) return undefined;
      if (final) console.error(`Buba: ${path} not read`, error);
      else this.#late.failed(path);
      return undefined;
    }
    if (!current()) return undefined; // Keep the newer read's retry timer intact.
    const read = jsonText(text);
    if (read.ok) {
      this.#late.forget(path);
      return read.value;
    }
    if (final) console.error(`Buba: ${path} is not JSON`, read.error);
    else this.#late.failed(path);
    return undefined;
  }

  #reloadPath(path: string, emit = true, final = false): Promise<void> {
    const where = this.#locate(path);
    if (this.#retired || !where || (where.kind !== 'json' && where.kind !== 'schema'))
      return Promise.resolve();
    const reads = this.#descriptionReads;
    const writing = this.#fieldWrites.get(path);
    if (writing) {
      writing.reload = true;
      // Watch events are fire-and-forget. Explicit reloadBase callers wait for the final read.
      return emit ? Promise.resolve() : new Promise<void>((resolve) => writing.readers.push(resolve));
    }
    const pending = { emit: emit || !!reads.get(path)?.emit, done: Promise.resolve() };
    reads.set(path, pending);
    const current = () => reads.get(path) === pending;
    pending.done = this.#readJson(path, current, final).then((data) => {
      if (!current()) return reads.get(path)?.done;
      reads.delete(path);
      if (where.kind === 'json') {
        const info = parseBase(data, where.baseId);
        if (info) this.#bases.set(where.baseId, { ...info, id: where.baseId });
      } else {
        const field = parseField(data);
        if (field) {
          let fields = this.#fields.get(where.baseId);
          if (!fields) this.#fields.set(where.baseId, (fields = new Map<string, FieldSchema>()));
          // The file name is the field id: a copied file with an old id inside still lands in its own place.
          fields.set(where.fieldId!, { ...field, id: where.fieldId! });
        }
      }
      if (pending.emit) this.#emit(where.baseId);
    });
    return pending.done;
  }

  #forget(path: string): void {
    this.#descriptionReads.delete(path);
    this.#late.forget(path);
    const where = this.#locate(path);
    if (!where) return;
    //                                                                                                              
    //                                                                                                              
    if (where.kind === 'dir' || where.kind === 'log') this.history?.logs.forget(where.baseId);
    if (where.kind === 'log') return;
    if (where.kind === 'dir') {
      for (const key of this.#descriptionReads.keys())
        if (key.startsWith(`${path}/`)) this.#descriptionReads.delete(key);
      this.#bases.delete(where.baseId);
      this.#fields.delete(where.baseId);
    } else if (where.kind === 'json') this.#bases.delete(where.baseId);
    else if (where.kind === 'schema') this.#fields.get(where.baseId)?.delete(where.fieldId!);
    else return;
    this.#emit(where.baseId);
  }

  // ---------- bases ----------

  /** The field with this id (a reverse relation names its forward field by id). */
  fieldById(baseId: string, fieldId: string): FieldSchema | undefined {
    const fixed = this.#fixed(baseId).find((f) => f.id === fieldId);
    if (fixed) return this.#look(this.#withFixed(baseId, fixed));
    const file = this.#fields.get(baseId)?.get(fieldId);
    // A file of a property the module fixes is that fixed field (`mergeFixed`).
    const owner = file && this.#fixed(baseId).find((f) => f.prop === file.prop);
    return this.#look(owner ? this.#withFixed(baseId, owner) : file);
  }

  /** Merged fixed fields, by the module's field object: the same object while neither side changes (views compare). */
  readonly #merged = new WeakMap<FieldSchema, { file: FieldSchema | undefined; field: FieldSchema }>();

  /**
   * A fixed field over the schema file of its property: the file named by the field's own id (the look saved through
   * `saveField`), else the older id of the others.
   */
  #withFixed(baseId: string, fixed: FieldSchema): FieldSchema {
    const files = this.#fields.get(baseId);
    let file = files?.get(fixed.id);
    if (!file)
      for (const f of files?.values() ?? []) if (f.prop === fixed.prop && (!file || f.id < file.id)) file = f;
    const cached = this.#merged.get(fixed);
    if (cached && cached.file === file) return cached.field;
    const field = mergeFixed(fixed, file);
    this.#merged.set(fixed, { file, field });
    return field;
  }

  /** Every field of every base as its file holds it (people fields with their own options): the start-up check. */
  rawFields(): { baseId: string; field: FieldSchema }[] {
    const out: { baseId: string; field: FieldSchema }[] = [];
    for (const [baseId, fields] of this.#fields)
      for (const field of fields.values()) out.push({ baseId, field });
    return out;
  }

  bases(): BaseInfo[] {
    return [...this.#bases.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  base(baseId: string): BaseInfo | undefined {
    return this.#bases.get(baseId);
  }

  baseName(baseId: string): string {
    return this.#bases.get(baseId)?.name ?? baseId;
  }

  /** Base a vault path belongs to: `__buba-data/bases/<baseId>/…`. */
  baseIdOf(path: string): string | null {
    return this.#locate(path)?.baseId ?? null;
  }

  /** The first `.base` file in the base folder. */
  baseFile(baseId: string): TFile | null {
    const dir = this.app.vault.getAbstractFileByPath(basePaths(baseId, this.root).dir);
    if (!(dir instanceof TFolder)) return null;
    const files = dir.children.filter((f): f is TFile => f instanceof TFile && f.extension === 'base');
    return files.sort((a, b) => a.name.localeCompare(b.name))[0] ?? null;
  }

  /**
   * A base written by a newer Buba (base.ts `BASES_FORMAT`): `base.json` or a field file of a higher version, or a
   * field of a type this build does not know. It is read, and nothing of it is written by this build.
   */
  newer(baseId: string): boolean {
    if (this.#formats.held(this.root, baseId)) return true;
    if (newerBaseVersion(this.#bases.get(baseId))) return true;
    for (const f of this.#fields.get(baseId)?.values() ?? []) if (newerField(f) || f.rawType) return true;
    return false;
  }

  /** Recheck the row's actual bytes at a mutation boundary; an old cache never clears a hold. */
  async rowFormatHeld(file: TFile): Promise<boolean> {
    await this.formatReady();
    const at = this.#locate(file.path);
    if (at?.kind !== 'row') return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (this.newer(at.baseId)) return true;
      const text = await this.app.vault.read(file);
      if (this.base(at.baseId)?.milestoneCatalog && this.history) {
        const lines = await this.history.logs.rowLines(at.baseId, at.rowId!);
        if (
          lines.some(
            ({ line }) =>
              (line.op === 'row.set' || line.op === 'row.repair') &&
              line.f === MILESTONE_STATE_PART &&
              (readMilestoneState(line.now) ||
                readMilestoneState(line.op === 'row.set' ? line.was : line.bad)),
          )
        )
          this.#milestoneProtectedRows.add(file.path);
        if (this.app.vault.getFileByPath(file.path) !== file || (await this.app.vault.read(file)) !== text)
          continue;
      }
      if (!this.rowFormatHeldIn(file, text) && this.#formats.beforeCommit()) return false;
      await this.formatReady();
      if (this.rowFormatHeldIn(file, text) || this.newer(at.baseId)) return true;
      // A supported marker whose failed LS write recovered is safe only after another fresh file read:
      // a newer note may have arrived while the durable transaction was finishing.
    }
    return true;
  }

  /** Both preflight and the queued journal append must check the note the operation is for. */
  async refuseFreshRow(file: TFile): Promise<void> {
    if (await this.rowFormatHeld(file)) throw new NewerBase(this.baseName(this.baseIdOf(file.path)!));
  }

  rowFormatHeldIn(file: TFile, text: string): boolean {
    const at = this.#locate(file.path);
    if (
      at?.kind === 'row' &&
      (rowFormatOfText(text) === 4 || this.#milestoneProtectedRows.has(file.path)) &&
      this.base(at.baseId)?.milestoneCatalog
    ) {
      const head = getFrontMatterInfo(text);
      if (!head?.exists) return true;
      try {
        const fm: unknown = parseYaml(head.frontmatter);
        if (!fm || typeof fm !== 'object' || Array.isArray(fm)) return true;
        this.#observeMilestoneRow(file, fm as Frontmatter);
        if (milestoneRowSemanticsHeld(this, at.baseId, fm as Frontmatter, at.rowId)) return true;
      } catch {
        return true;
      }
    }
    return (
      at?.kind === 'row' &&
      (this.#formats.see(this.root, at.baseId, rowFormatOfText(text)) ||
        this.newer(at.baseId) ||
        (rowFormatOfText(text) === 4 && !milestoneRowScopeKnown(this, at.baseId)))
    );
  }
  #observeMilestoneRow(file: TFile, fm: Frontmatter, ownedOrdinary = false): void {
    const at = this.#locate(file.path);
    if (at?.kind !== 'row' || !this.base(at.baseId)?.milestoneCatalog) return;
    if (rowFormat(fm) === 4 && Object.hasOwn(fm, MILESTONE_KEY)) {
      this.#milestoneProtectedRows.add(file.path);
      this.#milestoneOrdinaryRows.delete(file.path);
      return;
    }
    if (ownedOrdinary && !Object.hasOwn(fm, MILESTONE_KEY) && !this.#milestoneProtectedRows.has(file.path))
      this.#milestoneOrdinaryRows.set(file.path, { file, fm: structuredClone(fm) });
  }
  /** Narrow current-process witness of a native-created ordinary document, never absence-only authorization.
   * A protected observation dominates it. Unknown/replaced/externally changed bytes and cold reopen stay held. */
  milestoneOrdinaryKnown(baseId: string, rowId: string, fm: Frontmatter): boolean {
    const path = rowPath(baseId, rowId, this.root),
      known = this.#milestoneOrdinaryRows.get(path);
    if (!known || this.#milestoneProtectedRows.has(path) || this.app.vault.getFileByPath(path) !== known.file)
      return false;
    const actual = { ...fm },
      before = { ...known.fm };
    delete actual[ROW_FORMAT_KEY];
    delete before[ROW_FORMAT_KEY];
    return !Object.hasOwn(actual, MILESTONE_KEY) && sameValue(actual, before);
  }
  milestoneRowWasProtected(baseId: string, rowId: string): boolean {
    return this.#milestoneProtectedRows.has(rowPath(baseId, rowId, this.root));
  }

  refuseRowFormat(file: TFile, text: string): void {
    if (this.rowFormatHeldIn(file, text) || !this.#formats.beforeCommit())
      throw new NewerBase(this.baseName(this.baseIdOf(file.path)!));
  }

  refuseRowProperties(file: TFile, fm: Frontmatter): void {
    const at = this.#locate(file.path);
    if (
      at?.kind === 'row' &&
      (this.#formats.see(this.root, at.baseId, rowFormat(fm)) ||
        this.newer(at.baseId) ||
        milestoneRowSemanticsHeld(this, at.baseId, fm, at.rowId) ||
        !this.#formats.beforeCommit())
    )
      throw new NewerBase(this.baseName(at.baseId));
  }

  refusal(baseId: string, action: BaseAction): BaseRefusal | null {
    return baseRefusal(this.base(baseId), action, this.newer(baseId));
  }

  refuse(baseId: string, action: BaseAction): void {
    refuseBase(this.refusal(baseId, action), this.baseName(baseId));
  }

  /** The lock has its own writer so an old dialog cannot reset it with stale metadata. */
  async saveBase(info: BaseInfo, backup?: Backup | null): Promise<void> {
    this.refuse(info.id, 'structure-write');
    const current = this.base(info.id);
    const next = { ...info };
    if (current) {
      delete next.locked;
      delete next.lockScope;
      if (current.locked) next.locked = true;
      if (Object.hasOwn(current, 'lockScope')) next.lockScope = current.lockScope;
    }
    await this.#saveBase(next, backup);
  }

  /** A row-page edit owns only the page key in an existing base.json. Other devices may have updated the rest. */
  async savePage(
    baseId: string,
    page: BaseInfo['page'],
    expected?: { page: BaseInfo['page'] },
  ): Promise<void> {
    this.refuse(baseId, 'structure-write');
    const info = this.base(baseId);
    if (!info) throw new WriteRefused();
    const next = { ...info };
    if (page) next.page = page;
    else delete next.page;
    await this.#saveBase(next, undefined, true, expected);
  }

  async setLocked(baseId: string, on: boolean): Promise<void> {
    this.refuse(baseId, 'lock-change');
    const info = this.base(baseId);
    if (!info || (on && info.locked)) return;
    const next = { ...info };
    if (on) {
      next.locked = true;
      next.lockScope = 'structure';
    } else {
      delete next.locked;
      delete next.lockScope;
    }
    await this.#saveBase(next);
  }

  /** Only the parent belongs to this edit. Keep concurrent view and metadata edits. */
  async saveParent(info: BaseInfo, previous: string | null) {
    this.refuse(info.id, 'structure-write');
    await this.#saveBase(info, undefined, false, undefined, previous);
  }

  async #saveBase(
    info: BaseInfo,
    backup?: Backup | null,
    pageOnly = false,
    expected?: { page: BaseInfo['page'] },
    previousParent?: string | null,
  ): Promise<void> {
    this.#refuseRetired();
    const before = this.#bases.get(info.id);
    if (
      before?.milestoneCatalog &&
      JSON.stringify(before.milestoneCatalog) !== JSON.stringify(info.milestoneCatalog)
    )
      throw new MilestoneRefused('binding');
    if (
      !before?.milestoneCatalog &&
      info.milestoneCatalog &&
      this.fields(info.id).some((field) => field.prop === `note.${MILESTONE_KEY}`)
    )
      throw new MilestoneRefused('binding');
    if (
      before?.role?.fields.milestone &&
      info.role &&
      (info.role.fields.milestone !== before.role.fields.milestone ||
        (before.template === 'tasks' && info.role.fields.project !== before.role.fields.project))
    )
      throw new MilestoneRefused('binding');
    //                                                                                                           
    // info made before it: history turned off, the role turned off.
    const was = this.#bases.get(info.id)?.version ?? 1;
    const version = Math.max(was, info.version ?? 1, baseNeeds(info));
    if (version > 1 && info.version !== version) info = { ...info, version };
    const path = basePaths(info.id, this.root).json;
    // Capture the caller's intent before another optimistic edit replaces it. Ordinary metadata writers
    // retain their full-document contract, including explicit page replacements and removals.
    const keepPage = before && JSON.stringify(before.page) === JSON.stringify(info.page);
    const text = baseJson(info);
    const previous = this.#baseWrites.get(info.id);
    const state = previous ?? { tail: Promise.resolve(), confirmed: before };
    this.#bases.set(info.id, info);
    const write = async () => {
      let saved = info;
      await this.#writeText(
        path,
        text,
        backup,
        (current) => {
          const read = jsonText(current);
          const actual = read.ok && parseBase(read.value, info.id);
          if (!read.ok || !actual) {
            if (pageOnly || previousParent !== undefined) throw new WriteRefused();
            return text;
          }
          const raw = read.value as Record<string, unknown>;
          if (Object.hasOwn(raw, 'id') && raw.id !== info.id) throw new WriteRefused();
          // If the native write refuses this edit, the input of its transform is still the committed document.
          state.confirmed = actual;
          if (previousParent !== undefined) {
            refuseBase(baseRefusal(actual, 'structure-write'), actual.name);
            if ((actual.parent ?? null) !== previousParent) throw new WriteRefused();
            const data = { ...raw };
            if (info.parent) data.parent = info.parent;
            else delete data.parent;
            saved = parseBase(data, info.id)!;
            return JSON.stringify(data, null, 2) + '\n';
          }
          if (expected && JSON.stringify(actual.page) !== JSON.stringify(expected.page))
            throw new WriteRefused();
          if (pageOnly) refuseBase(baseRefusal(actual, 'structure-write'), actual.name);
          if (!pageOnly && !keepPage) return text;
          const encoded = JSON.parse(text) as Record<string, unknown>;
          const data = pageOnly ? { ...raw } : encoded;
          const source = pageOnly ? encoded : raw;
          if (Object.hasOwn(source, 'page')) data.page = source.page;
          else delete data.page;
          saved = parseBase(data, info.id)!;
          return JSON.stringify(data, null, 2) + '\n';
        },
        pageOnly || previousParent !== undefined,
      );
      state.confirmed = saved;
    };
    const work = previous ? previous.tail.then(write, write) : write();
    state.tail = work;
    this.#baseWrites.set(info.id, state);
    try {
      await work;
    } finally {
      if (state.tail === work) {
        this.#baseWrites.delete(info.id);
        if (this.#bases.get(info.id) === info) {
          if (state.confirmed) this.#bases.set(info.id, state.confirmed);
          else this.#bases.delete(info.id);
        }
      }
      this.#emit(info.id);
    }
  }

  // ---------- fields ----------

  /** The fields of a base in use: an archived reverse side (fields.ts `archived`) is not one of them. */
  fields(baseId: string): FieldSchema[] {
    const fixed = this.#fixed(baseId);
    const files = [...(this.#fields.get(baseId)?.values() ?? [])].filter((f) => !f.archived);
    if (!fixed.length) return files.map((f) => this.#look(f)!);
    // Fixed fields first, in the module's order; a file of a fixed property is that field, not a second one.
    const taken = new Set(fixed.map((f) => f.prop));
    return [
      ...fixed.map((f) => this.#look(this.#withFixed(baseId, f))!),
      ...files.filter((f) => !taken.has(f.prop)).map((f) => this.#look(f)!),
    ];
  }

  /** Archived reverse sides of relations, kept to come back when "Show in …" is turned on again. */
  archivedFields(baseId: string): FieldSchema[] {
    return [...(this.#fields.get(baseId)?.values() ?? [])].filter((f) => !!f.archived);
  }

  /** The field of a property; with two files for one property (two devices made it at once) — the older id. */
  field(baseId: string, prop: string): FieldSchema | undefined {
    const fixed = this.#fixed(baseId).find((f) => f.prop === prop);
    if (fixed) return this.#look(this.#withFixed(baseId, fixed));
    let found: FieldSchema | undefined;
    for (const f of this.#fields.get(baseId)?.values() ?? [])
      if (!f.archived && f.prop === prop && (!found || f.id < found.id)) found = f;
    return this.#look(found);
  }

  /**
   * Writes a field: memory at once, then its schema file. A field without an id gets a new one. `backup` — the copy of
   * the change that writes it, when a change does (made.ts).
   */
  async saveField(
    baseId: string,
    field: Omit<FieldSchema, 'id'> & { id?: string },
    backup?: Backup | null,
    compareExisting: boolean | (() => boolean) = false,
  ): Promise<FieldSchema> {
    // A fixed field keeps its type, key and relation target (E3); its look (name, icon, display) may change.
    const fixed = this.#fixed(baseId).find((f) => f.prop === field.prop || (!!field.id && f.id === field.id));
    if (fixed) {
      const locked = fixedChange(fixed, field);
      if (locked)
        throw new Error(`Buba: field «${fixed.prop}» is fixed by its module: ${locked} cannot change`);
    }
    this.#refuseRetired();
    this.refuse(baseId, 'structure-write');
    if ([`note.${ROW_FORMAT_KEY}`, `note.${STATUS_RECEIPT_KEY}`].includes(field.prop))
      throw new WriteRefused();
    //                                                                              
    const was = field.id ? this.#fields.get(baseId)?.get(field.id) : undefined;
    admitMilestoneField(this, baseId, was, field);
    const refused = was ? roleRefusal(this.#bases.get(baseId), was, field) : null;
    if (refused) throw new RoleField(refused);
    const saved: FieldSchema = { ...field, id: field.id || newId() };
    delete saved.fixed;
    let fields = this.#fields.get(baseId);
    if (!fields) this.#fields.set(baseId, (fields = new Map<string, FieldSchema>()));
    const before = fields.get(saved.id);
    let confirmed = before;
    // A people field read with the vault's people as options keeps its file's own (`#look`).
    if (saved.people && this.#people) {
      if (before?.options) saved.options = before.options;
      else delete saved.options;
    }
    const path = fieldPath(baseId, saved.id, this.root);
    const writing = this.#fieldWrites.get(path) ?? { count: 0, reload: false, readers: [] };
    writing.count++;
    if (this.#descriptionReads.delete(path)) writing.reload = true;
    this.#fieldWrites.set(path, writing);
    fields.set(saved.id, saved);
    try {
      // Guarded edits compare the cached schema with the native write's input. Rollup edits also
      // recheck the linked field there, since its type determines which calculations are valid.
      const text = fieldJson(saved);
      await this.#writeText(
        path,
        text,
        backup,
        compareExisting
          ? (source) => {
              this.refuse(baseId, 'structure-write');
              const actual = parseField(JSON.parse(source));
              if (!before || !actual || actual.id !== saved.id) throw new WriteRefused();
              confirmed = actual;
              if (
                fieldJson(actual) !== fieldJson(before) ||
                (typeof compareExisting === 'function' && !compareExisting())
              )
                throw new WriteRefused();
              return text;
            }
          : undefined,
        !!compareExisting,
      );
      // A new field, or one whose type the person has just changed: Obsidian learns the property's type.
      if (before?.type !== saved.type) tellPropertyTypes(this.app, [saved], !!before);
    } catch (error) {
      if (fields.get(saved.id) === saved) {
        if (confirmed) fields.set(saved.id, confirmed);
        else fields.delete(saved.id);
      }
      throw error;
    } finally {
      if (--writing.count === 0) {
        this.#fieldWrites.delete(path);
        if (writing.reload) {
          const read = this.#reloadPath(path);
          for (const resolve of writing.readers) resolve(read);
        }
      }
      this.#emit(baseId);
    }
    return fixed ? mergeFixed(fixed, saved) : saved;
  }

  async deleteField(baseId: string, fieldId: string): Promise<void> {
    this.#refuseRetired();
    this.refuse(baseId, 'structure-write');
    const field = this.fieldById(baseId, fieldId);
    admitMilestoneField(this, baseId, field, null);
    if (field?.fixed)
      throw new Error(`Buba: field «${field.prop}» is fixed by its module and is not deleted`);
    //                                                                              
    const refused = field ? roleRefusal(this.#bases.get(baseId), field, null) : null;
    if (refused) throw new RoleField(refused);
    this.#fields.get(baseId)?.delete(fieldId);
    const file = this.app.vault.getAbstractFileByPath(fieldPath(baseId, fieldId, this.root));
    if (file) await this.app.fileManager.trashFile(file);
    this.#emit(baseId);
  }

  readonly #ownDateEnds = new Set<string>();

  /** Undo survives a date end added by this session, only while that end's physical value is still empty. */
  dateEndCreated(baseId: string, fieldId: string, end: string): boolean {
    return this.#ownDateEnds.has(JSON.stringify([baseId, fieldId, end]));
  }

  /** Persist a date's end binding before any row uses it. Patch the actual schema inside its native writer,
   * preserving concurrent labels/options and reusing a binding another editor has already committed. */
  async ensureDateEnd(baseId: string, field: FieldSchema, choose: () => string): Promise<string> {
    const check = () => {
      this.#refuseRetired();
      this.refuse(baseId, 'structure-write');
      if (!this.#formats.beforeCommit() || this.newer(baseId)) throw new NewerBase(this.baseName(baseId));
    };
    check();
    const current = this.field(baseId, field.prop) ?? field;
    const id = current.id || newId();
    const original = this.#fields.get(baseId)?.get(id);
    const path = fieldPath(baseId, id, this.root);
    let saved: FieldSchema | null = null;
    let created = false;
    const patch = (text: string) => {
      check();
      const raw: unknown = JSON.parse(text);
      const actual = parseField(raw);
      if (
        !actual ||
        newerField(actual) ||
        actual.id !== id ||
        actual.prop !== field.prop ||
        actual.type !== 'date'
      )
        throw new WriteRefused();
      created = !actual.end;
      saved = { ...actual, end: actual.end ?? choose() };
      // Keep unknown non-semantic settings too; this operation owns only the end binding.
      return `${JSON.stringify({ ...(raw as object), end: saved.end }, null, 2)}\n`;
    };
    const file = this.app.vault.getFileByPath(path);
    if (file) await this.app.vault.process(file, patch);
    else {
      // Only a module's fixed field legitimately has no look file. A missing user schema was deleted elsewhere.
      if (!current.fixed) throw new WriteRefused();
      const text = patch(fieldJson({ ...current, id }));
      await this.ensureFolder(path.split('/').slice(0, -1).join('/'), check);
      check();
      // A fixed field can have no look file yet. Another editor creating that file wins its own settings.
      const made = this.app.vault.getFileByPath(path);
      if (made) await this.app.vault.process(made, patch);
      else {
        try {
          await this.app.vault.create(path, text);
        } catch (error) {
          const raced = this.app.vault.getFileByPath(path);
          if (!raced) throw error;
          await this.app.vault.process(raced, patch);
        }
      }
    }
    if (!saved) throw new WriteRefused();
    const committed = saved as FieldSchema;
    let fields = this.#fields.get(baseId);
    if (!fields) this.#fields.set(baseId, (fields = new Map<string, FieldSchema>()));
    const latest = fields.get(id);
    if (latest !== original) {
      // A second schema edit completed after our native patch. It owns its settings; if it removed/rebound the
      // end, stop before writing rows rather than publishing our older schema over it.
      if (!latest || latest.end !== committed.end) throw new WriteRefused();
      if (created) this.#ownDateEnds.add(JSON.stringify([baseId, id, committed.end]));
      return latest.end!;
    }
    // No optimistic binding: a pending or failed schema write must never enable a row's end values.
    fields.set(id, committed);
    if (created) this.#ownDateEnds.add(JSON.stringify([baseId, id, committed.end]));
    this.#emit(baseId);
    return committed.end!;
  }

  // ---------- rows ----------

  /** Row notes of a base, unsorted. */
  rows(baseId: string): TFile[] {
    const dir = this.app.vault.getAbstractFileByPath(basePaths(baseId, this.root).rows);
    if (!(dir instanceof TFolder)) return [];
    return dir.children.filter((f): f is TFile => f instanceof TFile && f.extension === 'md');
  }

  /**
   * Values of a row: the metadata cache's, with what the module has just written over them. While the cache has no
   * entry for the note (it was just written and is not read again yet), the last values it had (overlay.ts).
   */
  /** Whether this store has written the note at `path` and the cache has not read it back yet (overlay.ts). */
  overlaid(path: string): boolean {
    return this.#written.has(path);
  }

  frontmatter(file: TFile): Frontmatter {
    const cache = this.app.metadataCache.getFileCache(file);
    return this.#written.current(
      file.path,
      cache ? (cache.frontmatter ?? NO_FRONTMATTER) : null,
      NO_FRONTMATTER,
    );
  }

  /**
   * A number that changes whenever `frontmatter(file)` may give something else for the note at `path`: the cache
   * reported it, the module wrote it, it was renamed or deleted (overlay.ts). Values worked out from a row are kept
   * while it stays (G40).
   */
  rowVersion(path: string): number {
    // Not following the cache (a store that does not `watch`): nothing is kept, NaN equals nothing.
    return this.#watching ? this.#written.version(path) : NaN;
  }

  /** Title of a row note: `title`, else the file name (a row made by hand in the folder). */
  /** The row title; a row without one (named by its id) is untitled, any other note goes by its name. */
  title(file: TFile): string {
    return titleOf(this.frontmatter(file), isId(file.basename) ? '' : file.basename);
  }

  rowIcon(file: TFile): unknown {
    return this.frontmatter(file)[ICON_KEY];
  }

  /** Row id of a row note: its file name. */
  rowId(file: TFile): string {
    return file.basename;
  }

  /**
   * Writes one frontmatter value; an empty value removes the key. A row of a base gets its «Last edited» stamp in the
   * same rewrite (G22), unless `opts.stamp` is `false`.
   */
  async write(
    file: TFile,
    key: string,
    value: unknown,
    opts: WriteOptions = {},
    update?: (actual: unknown) => unknown,
  ): Promise<void> {
    this.frontmatter(file); // what the note holds now stands in until the cache reads it again (overlay.ts)
    await this.#process(
      file,
      { [key]: isEmpty(value) ? undefined : value },
      (fm) => {
        if (isEmpty(value)) delete fm[key];
        else fm[key] = value;
      },
      opts,
      true,
      undefined,
      this.#nativeFrontmatter && update
        ? (fm) => {
            value = update(fm[key]);
            return { [key]: isEmpty(value) ? undefined : value };
          }
        : undefined,
    );
  }

  /* 
                                                                                                                     
                                                                                                                    
                                                                                            
   */
  showAhead(writes: readonly { row: TFile; after: Record<string, unknown> }[]): {
    done: (row: TFile, ok: boolean) => void;
    rest: () => void;
  } {
    const open = new Set<string>();
    for (const { row, after } of writes) {
      const changes: Changes = {};
      for (const [key, value] of Object.entries(after)) changes[key] = isEmpty(value) ? undefined : value;
      this.frontmatter(row); // what the note holds now stands in until the cache reads it again (overlay.ts)
      this.#written.begin(row.path, changes);
      open.add(row.path);
    }
    const end = (path: string, ok: boolean): void => {
      if (!open.delete(path)) return;
      this.#written.end(path, ok);
    };
    return {
      done: (row, ok) => end(row.path, ok),
      rest: () => {
        for (const path of [...open]) end(path, false);
      },
    };
  }

  /**
   * A positional drop and its inverse own only the rank. Restoring explicit null or an empty raw value
   * differs from removing the key. Compare with the actual note inside its frontmatter writer.
   */
  async compareRowRank(
    file: TFile,
    path: string,
    before: unknown,
    after: unknown,
    guard: () => void,
  ): Promise<void> {
    if (!this.supportsRowRankCompare) throw new Error('Row writer cannot compare rank');
    const check = () => {
      guard();
      const at = this.#locate(path);
      if (file.path !== path || this.app.vault.getFileByPath(path) !== file || at?.kind !== 'row')
        throw new Error('Row no longer at its drop path');
      this.refuse(at.baseId, 'row-write');
    };
    check();
    this.frontmatter(file);
    await this.#process(
      file,
      { [RANK_KEY]: after },
      (fm) => {
        check();
        if (!sameValue(fm[RANK_KEY], before)) throw new Error('Row rank changed during drop');
        if (after === undefined) delete fm[RANK_KEY];
        else fm[RANK_KEY] = after;
      },
      { stamp: false },
      false,
    );
  }

  /** Physical rank (as stored, including invalid older keys), for a drop's preflight or recovery. */
  async readRowRank(file: TFile): Promise<unknown> {
    const info = getFrontMatterInfo(await this.app.vault.read(file));
    const value: unknown = info.exists ? parseYaml(info.frontmatter) : null;
    if (value === null || value === undefined) return undefined;
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Row frontmatter is not a map');
    return (value as Frontmatter)[RANK_KEY];
  }

  /** Writes several frontmatter values in one rewrite of the note; an empty value removes its key. */
  async writeMany(file: TFile, values: Record<string, unknown>, opts: WriteOptions = {}): Promise<void> {
    const changes: Changes = {};
    for (const [key, value] of Object.entries(values)) changes[key] = isEmpty(value) ? undefined : value;
    this.frontmatter(file); // what the note holds now stands in until the cache reads it again (overlay.ts)
    await this.#process(
      file,
      changes,
      (fm) => {
        for (const [key, value] of Object.entries(values)) {
          if (isEmpty(value)) delete fm[key];
          else fm[key] = value;
        }
      },
      opts,
    );
  }

  /** Owner-native milestone selection. No public operation maps a JSON option to this method. */
  async writeMilestoneAssignment(
    file: TFile,
    key: string,
    value: unknown,
    expected: Frontmatter,
    current: () => boolean,
    onWritten?: WriteOptions['onWritten'],
  ): Promise<void> {
    const marker = () => {
      if (!current()) throw new MilestoneRefused('changed');
    };
    const values = { [key]: isEmpty(value) ? undefined : value, [ROW_FORMAT_KEY]: 4 };
    await this.#process(
      file,
      values,
      (fm) => {
        if (isEmpty(value)) delete fm[key];
        else fm[key] = value;
        fm[ROW_FORMAT_KEY] = Math.max(typeof rowFormat(fm) === 'number' ? (rowFormat(fm) as number) : 1, 4);
      },
      { onWritten },
      true,
      undefined,
      (fm) => {
        marker();
        if (JSON.stringify(fm) !== JSON.stringify(expected)) throw new MilestoneRefused('changed');
      },
      undefined,
      'assignment',
    );
  }
  /** Internal native Restore owns precisely the Project/Stage pair, never arbitrary frontmatter keys. */
  async restoreMilestonePair(
    file: TFile,
    values: { project: unknown; milestone: unknown },
    expected: Frontmatter,
    current: () => boolean,
    onWritten: NonNullable<WriteOptions['onWritten']>,
  ): Promise<void> {
    const at = this.#locate(file.path);
    const context = at?.kind === 'row' && resolveMilestoneBinding(milestoneNativeWorld(this), at.baseId);
    if (!context || context.kind !== 'ready' || context.binding.side !== 'task')
      throw new MilestoneRefused('binding');
    const binding = context.binding,
      project = noteKey(binding.projectField!.prop)!,
      stage = noteKey(binding.field.prop)!;
    const changes: Changes = {
      [project]: isEmpty(values.project) ? undefined : values.project,
      [stage]: isEmpty(values.milestone) ? undefined : values.milestone,
      [ROW_FORMAT_KEY]: 4,
    };
    await this.#process(
      file,
      changes,
      (fm) => {
        for (const [key, value] of Object.entries(changes)) {
          if (value === undefined) delete fm[key];
          else fm[key] = structuredClone(value);
        }
      },
      { author: { ...this.author(), via: 'revert' }, onWritten },
      true,
      undefined,
      (fm) => {
        const actual = resolveMilestoneBinding(milestoneNativeWorld(this), at.baseId);
        if (
          !this.rowWritesActive ||
          !current() ||
          !sameValue(fm, expected) ||
          actual.kind !== 'ready' ||
          actual.binding.side !== 'task' ||
          actual.binding.field.id !== binding.field.id ||
          actual.binding.field.prop !== binding.field.prop ||
          actual.binding.projectField?.id !== binding.projectField!.id ||
          actual.binding.projectField.prop !== binding.projectField!.prop
        )
          throw new MilestoneRefused('changed');
      },
      undefined,
      'assignment',
    );
  }
  /** Only the validated stage marker changes; its project relation remains immutable. */
  async writeMilestoneState(
    file: TFile,
    marker: MilestoneMarker,
    expected: Frontmatter,
    current: () => boolean,
    onWritten?: WriteOptions['onWritten'],
    author?: Author,
  ): Promise<void> {
    if (!readMilestoneMarker(marker)?.revision) throw new MilestoneRefused('binding');
    await this.#process(
      file,
      { [MILESTONE_KEY]: structuredClone(marker), [ROW_FORMAT_KEY]: 4 },
      (fm) => {
        fm[MILESTONE_KEY] = structuredClone(marker);
        fm[ROW_FORMAT_KEY] = Math.max(typeof rowFormat(fm) === 'number' ? (rowFormat(fm) as number) : 1, 4);
      },
      { onWritten, author },
      true,
      undefined,
      (fm) => {
        if (!current() || JSON.stringify(fm) !== JSON.stringify(expected))
          throw new MilestoneRefused('changed');
      },
      undefined,
      'stage-state',
    );
  }
  /** A normal authenticated agent's closed semantic operation. Its opaque parent permit owns the actual
   * preimage. All conditional fields share one native mutation; publication still requires fresh completion. */
  async writeAuthorizedMilestone(
    file: TFile,
    op: MilestoneOpV2,
    permit: AuthorizedV2,
    readCurrent: () => V2Current,
    commitReady: () => boolean,
  ): Promise<'written' | 'held'> {
    if (ROWS_FORMAT < 4 || !this.history || !commitReady()) return 'held';
    const path = file.path,
      at = this.#locate(path),
      initial = readCurrent();
    if (at?.kind !== 'row' || at.baseId !== op.base || file.basename !== op.row) return 'held';
    const effect = authorizedV2Effect(permit, op, initial),
      projected = projectAuthorizedV2(permit, op, initial);
    if (effect?.kind !== 'milestone' || !projected) return 'held';
    const expectedBase = parseBase(initial.base);
    const fields = initial.fields.map(parseField);
    if (!expectedBase || fields.some((field) => !field)) return 'held';
    const changes: Changes = {};
    const actions: LogAction[] = [];
    for (const step of effect.steps) {
      const field = step.f === '@title' ? null : fields.find((field) => field?.id === step.f),
        key = step.f === '@title' ? 'title' : field && noteKey(field.prop);
      if (!key || !isLogValue(step.now)) return 'held';
      changes[key] = projected.fm[key];
      const action: LogAction = {
        op: 'row.set',
        row: op.row,
        f: step.f,
        was: structuredClone(step.was),
        now: structuredClone(step.now),
        via: 'svc',
        oid: op.oid,
        ...(op.by ? { by: op.by } : {}),
      };
      // The existing journal writer must never clip a semantic operation's exact step evidence.
      if (new TextEncoder().encode(JSON.stringify(action)).length > 7 * 1024) return 'held';
      actions.push(action);
    }
    changes[ROW_FORMAT_KEY] = 4;
    if (!Object.hasOwn(projected.fm, STATUS_RECEIPT_KEY) && Object.hasOwn(initial.row.fm, STATUS_RECEIPT_KEY))
      changes[STATUS_RECEIPT_KEY] = undefined;
    const check = (fm: Frontmatter) => {
      const current = readCurrent(),
        actual = { ...current, row: { ...current.row, fm } },
        allowed = authorizedV2Effect(permit, op, actual),
        candidate = projectAuthorizedV2(permit, op, actual);
      const base = this.base(op.base);
      if (
        !commitReady() ||
        file.path !== path ||
        this.app.vault.getFileByPath(path) !== file ||
        this.#locate(path)?.baseId !== op.base ||
        base?.agents !== true ||
        this.newer(op.base) ||
        !base ||
        baseJson(base) !== baseJson(expectedBase) ||
        allowed?.kind !== 'milestone' ||
        !candidate ||
        !sameValue(candidate.fm, projected.fm) ||
        fields.some((field) => {
          const actual = field && this.fieldById(op.base, field.id);
          return !field || !actual || fieldJson(actual) !== fieldJson(field);
        })
      )
        throw new WriteRefused();
    };
    try {
      await this.#process(
        file,
        changes,
        (fm) => {
          for (const [key, value] of Object.entries(changes)) {
            if (value === undefined) delete fm[key];
            else fm[key] = structuredClone(value);
          }
        },
        { history: false, author: { via: 'svc', oid: op.oid, ...(op.by ? { by: op.by } : {}) } },
        false,
        undefined,
        check,
        undefined,
        'assignment',
      );
      // Explicitly retain every step, including a conditional no-op, for the common operation receipt.
      this.history.applied(this, op.base, op.row, actions, file);
      await this.history.logs.flush(op.base);
      const durable = await this.history.logs.rowLines(op.base, op.row);
      for (const action of actions) {
        if (
          action.op !== 'row.set' ||
          !durable.some(
            ({ line }) =>
              line.op === 'row.set' &&
              line.oid === op.oid &&
              line.f === action.f &&
              line.via === 'svc' &&
              line.by === op.by &&
              sameValue(line.was, action.was) &&
              sameValue(line.now, action.now),
          )
        )
          return 'held';
      }
      return 'written';
    } catch (error) {
      if (error instanceof WriteRefused || error instanceof NewerBase || error instanceof MilestoneRefused)
        return 'held';
      throw error;
    }
  }
  /** Internal 1.7 writer only. A JSON label/preparation is never a permit; all three values share one native mutation.
   * The independent integration fence stays closed until the compatible writer/observer is assembled. */
  async writeAuthorizedGitHubStatus(
    file: TFile,
    op: GitHubOpV2,
    permit: AuthorizedV2,
    readCurrent: () => V2Current,
    commitReady: () => boolean,
    writer?: import('../../core/link/github-proof.ts').GitHubRowReceiptWriter,
  ): Promise<'written' | 'held'> {
    if (ROWS_FORMAT < 3 || !this.history?.github || !commitReady()) return 'held';
    const at = this.#locate(file.path);
    if (at?.kind !== 'row' || at.baseId !== op.base || file.basename !== op.row) return 'held';
    const path = file.path;
    const initial = readCurrent(),
      effect = authorizedV2Effect(permit, op, initial);
    if (effect?.kind !== 'github-status') return 'held';
    if (writer && writer.dev !== this.history.logs.device) return 'held';
    const receipt = writer ? composeGitHubRowReceipt(effect.receipt, writer) : effect.receipt;
    if (!receipt) return 'held';
    const field = initial.fields.map(parseField).find((value) => value?.id === effect.step.f);
    const key = field && noteKey(field.prop);
    if (!key || field.type !== 'status') return 'held';
    const verify = (fm: Frontmatter) => {
      const current = readCurrent();
      const actual = { ...current, row: { ...current.row, fm } };
      const allowed = authorizedV2Effect(permit, op, actual);
      const base = this.base(op.base),
        actualField = this.fields(op.base).find((value) => value.id === effect.step.f);
      if (
        !commitReady() ||
        allowed?.kind !== 'github-status' ||
        allowed.step.f !== effect.step.f ||
        file.path !== path ||
        this.app.vault.getFileByPath(path) !== file ||
        this.#locate(path)?.kind !== 'row' ||
        this.#locate(path)?.baseId !== op.base ||
        base?.agents !== true ||
        base.template !== 'tasks' ||
        base.role?.dev !== true ||
        base.role.fields.status !== effect.step.f ||
        actualField?.type !== 'status' ||
        actualField.prop !== field.prop
      )
        throw new WriteRefused();
    };
    try {
      await this.#process(
        file,
        {
          [key]: effect.step.now,
          [ROW_FORMAT_KEY]: Math.max(3, Number(rowFormat(initial.row.fm)) || 0),
          [STATUS_RECEIPT_KEY]: receipt,
        },
        (fm) => {
          fm[key] = effect.step.now;
          fm[ROW_FORMAT_KEY] = Math.max(3, Number(rowFormat(fm)) || 0);
          fm[STATUS_RECEIPT_KEY] = structuredClone(receipt);
        },
        { history: false, author: { via: 'svc', oid: op.oid, ...(op.by ? { by: op.by } : {}) } },
        false,
        verify,
      );
      return 'written';
    } catch (error) {
      if (error instanceof WriteRefused || error instanceof NewerBase) return 'held';
      throw error;
    }
  }

  /** Exact native link-only projection under the same final source/row CAS; never writes status or provenance. */
  async writeAuthorizedGitHubLinks(
    file: TFile,
    op: GitHubOpV2,
    permit: AuthorizedV2,
    readCurrent: () => V2Current,
    commitReady: () => boolean,
  ): Promise<'written' | 'held'> {
    if (!commitReady() || op.githubProof) return 'held';
    const path = file.path,
      located = this.#locate(path),
      initial = readCurrent();
    if (located?.kind !== 'row' || located.baseId !== op.base || file.basename !== op.row) return 'held';
    const effect = authorizedV2Effect(permit, op, initial),
      projected = projectAuthorizedV2(permit, op, initial);
    if (effect?.kind !== 'github-links' || !projected) return 'held';
    const changes: Changes = {};
    for (const step of effect.steps) {
      const field = this.fields(op.base).find((field) => field.id === step.f),
        key = field && noteKey(field.prop);
      if (!key || (field.type !== 'url' && field.type !== 'text')) return 'held';
      changes[key] = projected.fm[key];
    }
    const verify = (fm: Frontmatter) => {
      const current = readCurrent(),
        actual = { ...current, row: { ...current.row, fm } };
      if (
        !commitReady() ||
        file.path !== path ||
        this.app.vault.getFileByPath(path) !== file ||
        authorizedV2Effect(permit, op, actual)?.kind !== 'github-links'
      )
        throw new WriteRefused();
    };
    try {
      await this.#process(
        file,
        changes,
        (fm) => Object.assign(fm, changes),
        { history: false, author: { via: 'svc', oid: op.oid, ...(op.by ? { by: op.by } : {}) } },
        false,
        undefined,
        verify,
      );
      return 'written';
    } catch (error) {
      if (error instanceof WriteRefused || error instanceof NewerBase) return 'held';
      throw error;
    }
  }

  /** Internal image field CAS. The normal history is appended and flushed by the device image writer. */
  async writeAuthorizedImageField(
    file: TFile,
    op: ImageOpV2,
    permit: AuthorizedV2,
    readCurrent: () => V2Current,
    path: string,
    commitReady: () => boolean,
  ): Promise<'written' | 'held'> {
    const initial = readCurrent(),
      effect = authorizedV2Effect(permit, op, initial);
    if (effect?.kind !== 'image' || effect.step.target.kind !== 'field' || !this.history) return 'held';
    const fieldId = effect.step.target.field;
    const field = this.fields(op.base).find((f) => f.id === fieldId),
      key = field && noteKey(field.prop);
    const located = this.#locate(file.path),
      originalPath = file.path;
    if (
      !key ||
      field.type !== 'files' ||
      located?.kind !== 'row' ||
      located.baseId !== op.base ||
      file.basename !== op.row
    )
      return 'held';
    const before = initial.row.fm[key],
      values: unknown[] = before == null ? [] : Array.isArray(before) ? before : [before];
    if (values.some((v) => typeof v !== 'string') || values.includes(`[[${path}]]`)) return 'held';
    const next = [...values, `[[${path}]]`];
    const check = (fm: Frontmatter) => {
      const actual = readCurrent(),
        allowed = authorizedV2Effect(permit, op, { ...actual, row: { ...actual.row, fm } });
      const currentField = this.fields(op.base).find((f) => f.id === fieldId);
      if (
        !commitReady() ||
        allowed?.kind !== 'image' ||
        allowed.step.target.kind !== 'field' ||
        allowed.step.target.field !== fieldId ||
        file.path !== originalPath ||
        this.app.vault.getFileByPath(originalPath) !== file ||
        this.#locate(originalPath)?.baseId !== op.base ||
        this.base(op.base)?.agents !== true ||
        currentField?.type !== 'files' ||
        currentField.prop !== field.prop
      )
        throw new WriteRefused();
    };
    try {
      await this.#process(
        file,
        { [key]: next },
        (fm) => {
          fm[key] = next;
        },
        { history: false, author: { via: 'svc', oid: op.oid, ...(op.by ? { by: op.by } : {}) } },
        false,
        undefined,
        check,
      );
      return 'written';
    } catch (error) {
      if (error instanceof WriteRefused || error instanceof NewerBase) return 'held';
      throw error;
    }
  }

  /* 
                                                                                                                
                                                                                                       
   */
  async writeNumber(
    file: TFile,
    field: { prefix?: string; prefixPast?: readonly string[] },
    n: number,
  ): Promise<void> {
    const shown = numberChanges(this.frontmatter(file), field, n);
    const changes: Changes = {};
    for (const [key, value] of Object.entries(shown)) changes[key] = isEmpty(value) ? undefined : value;
    await this.#process(
      file,
      changes,
      (fm) => {
        for (const [key, value] of Object.entries(numberChanges(fm, field, n))) {
          if (isEmpty(value)) delete fm[key];
          else fm[key] = value;
        }
      },
      { stamp: false, history: false },
    );
  }

  /* 
                                                                                                                   
                                                                                          
   */
  async clearNumber(file: TFile, field: { prefix?: string; prefixPast?: readonly string[] }): Promise<void> {
    const fm = this.frontmatter(file);
    const shown = withoutNumber(fm, field);
    if (fm[NUMBER_KEY] === undefined && JSON.stringify(shown.aliases) === JSON.stringify(fm.aliases)) return;
    const changes: Changes = { [NUMBER_KEY]: undefined, aliases: shown.aliases };
    await this.#process(
      file,
      changes,
      (raw) => {
        const out = withoutNumber(raw, field);
        for (const key of Object.keys(raw)) if (!(key in out)) delete raw[key];
        if (out.aliases !== undefined) raw.aliases = out.aliases;
      },
      { stamp: false, history: false },
    );
  }

  /**
   * Stamps a row «Last edited» alone (G22): its text was changed on its page, which writes the text, not the
   * properties (src/bases/note-body.ts). Nothing for a file that is no row of this store.
   */
  async stampEdited(file: TFile, at?: number, opts: { author?: Author; oid?: string } = {}): Promise<void> {
    this.#refuseRetired();
    return this.#stampEdited(file, at, opts);
  }

  /** Captured by one row's editor while live; it can only settle that file's text timestamp and history. */
  textStamper(file: TFile): (at: number, sourceCurrent?: () => boolean) => Promise<void> {
    this.#refuseRetired();
    const path = file.path;
    const origin = this.#locate(path);
    return async (at, sourceCurrent) => {
      const guard = () => {
        const now = this.#locate(file.path);
        if (
          file.path !== path ||
          this.app.vault.getFileByPath(path) !== file ||
          now?.kind !== 'row' ||
          now.baseId !== origin?.baseId ||
          now.rowId !== origin?.rowId ||
          sourceCurrent?.() === false
        )
          throw new WriteRefused();
      };
      guard();
      return this.#stampEdited(file, at, {}, this.#textStampPermit, guard);
    };
  }

  async #stampEdited(
    file: TFile,
    at?: number,
    opts: { author?: Author; oid?: string } = {},
    permit?: symbol,
    guard?: () => void,
  ): Promise<void> {
    const finish = this.#rowWork();
    try {
      const where = this.#locate(file.path);
      // A row of a base of a newer Buba is read-only here: no stamp, and no error either — its text is the note's.
      if (!this.#stamps || where?.kind !== 'row' || this.refusal(where.baseId, 'row-write')) return;
      const path = file.path;
      guard ??= () => {
        const now = this.#locate(file.path);
        if (
          file.path !== path ||
          this.app.vault.getFileByPath(path) !== file ||
          now?.baseId !== where.baseId ||
          now?.rowId !== where.rowId
        )
          throw new WriteRefused();
      };
      const author = this.#authorOf(opts);
      // A later «Last edited» in the row already (a property edited since this save, G02): nothing to write — but an
      // agent's operation still leaves its line, which a repeat of it looks for.
      const now = this.#stamps();
      if (!keepsStamp(this.frontmatter(file)[EDITED_KEY], new Date(at ?? now).toISOString(), now))
        await this.#process(file, {}, () => {}, { stamp: true, at }, true, undefined, guard, permit);
      else if (!author.oid && author.via !== 'revert') return;
      guard?.();
      await this.history?.textEdited(this, file, author, guard);
    } finally {
      finish();
    }
  }

  /*                                                                                      */
  async setTitle(file: TFile, title: string, opts: WriteOptions = {}): Promise<void> {
    this.#refuseRetired();
    const finish = this.#rowWork();
    try {
      const next: Frontmatter = { ...this.frontmatter(file) };
      applyTitle(next, title);
      await this.#process(
        file,
        { title: next.title, aliases: next.aliases },
        (fm) => {
          const named = TITLE_KEY in fm;
          applyTitle(fm, title);
          // Named for the first time: the title under the keys the row opens with, not at the end (G02 R2).
          if (!named) placeTitle(fm);
        },
        opts,
      );
      await this.#relabelLinks(file, title);
    } finally {
      finish();
    }
  }

  /**
   * The new title in the links to a row or page inside the values of rows (`[[id|Old]]` → `[[id|New]]`,
   * review 4, NEW-6): Obsidian's Properties, search and reading view then show it too. Only the frontmatter of
   * rows in the bases folder; the text of notes is the person's and is left alone. Written `RELABEL_BATCH` at a
   * time. Returns the number of rows written.
   */
  async relabelLinks(file: TFile, title: string): Promise<number> {
    this.#refuseRetired();
    return this.#relabelLinks(file, title);
  }

  async #relabelLinks(file: TFile, title: string): Promise<number> {
    const finish = this.#rowWork();
    try {
      const id = file.basename;
      if (!isId(id)) return 0;
      const { metadataCache, vault } = this.app;
      const sources: TFile[] = [];
      for (const [source, dests] of Object.entries(metadataCache.resolvedLinks)) {
        const where = this.#locate(source);
        //                                                                                                   
        if (!dests[file.path] || where?.kind !== 'row' || this.refusal(where.baseId, 'row-write')) continue;
        const from = vault.getFileByPath(source);
        const links = from ? metadataCache.getFileCache(from)?.frontmatterLinks : undefined;
        if (from && links?.some((l) => l.link.split('|')[0]!.split('#')[0]!.trim() === id))
          sources.push(from);
      }
      let written = 0;
      for (let i = 0; i < sources.length; i += RELABEL_BATCH)
        await Promise.all(
          sources.slice(i, i + RELABEL_BATCH).map(async (f) => {
            const fm = metadataCache.getFileCache(f)?.frontmatter ?? {};
            if (!Object.values(fm).some((v) => relabelValue(v, id, title) !== null)) return;
            try {
              if (await this.rowFormatHeld(f)) return;
              await this.app.fileManager.processFrontMatter(f, (data: Frontmatter) => {
                this.refuseRowProperties(f, data);
                const baseId = this.baseIdOf(f.path)!;
                nonGithubStatusEdit(
                  data,
                  this.fields(baseId),
                  this.base(baseId)?.role?.fields.status,
                  (fm) => {
                    for (const [key, value] of Object.entries(fm)) {
                      if (key === ROW_FORMAT_KEY || key === STATUS_RECEIPT_KEY) continue;
                      const next = relabelValue(value, id, title);
                      if (next !== null) fm[key] = next;
                    }
                  },
                );
              });
              written += 1;
            } catch (error) {
              if (error instanceof NewerBase) return;
              console.error(`Buba: link labels in ${f.path} not updated`, error);
            }
          }),
        );
      return written;
    } finally {
      finish();
    }
  }

  /**
   * The «Last edited» stamp a write adds to its own changes (G22): a row of this store, a change that is an edit (a
   * value that differs, not a rank alone), the store's clock. Never from a vault event: two devices syncing would
   * stamp each other's rows without end. `null` — no stamp.
   */
  #stampOf(file: TFile, changes: Changes, opts: WriteOptions): string | null {
    if (!this.#stamps || opts.stamp === false || this.#locate(file.path)?.kind !== 'row') return null;
    const keys = Object.keys(changes);
    if (!opts.stamp) {
      const fm = this.frontmatter(file);
      const same = (key: string) => JSON.stringify(fm[key] ?? null) === JSON.stringify(changes[key] ?? null);
      if (keys.every((key) => NOT_EDITS.has(key) || same(key))) return null;
    }
    return new Date(opts.at ?? this.#stamps()).toISOString();
  }

  /** A frontmatter write whose `changes` are shown at once, until the cache reports the note. */
  async #process(
    file: TFile,
    changes: Changes,
    edit: (fm: Frontmatter) => void,
    opts: WriteOptions = {},
    repair = true,
    githubStatus?: (fm: Frontmatter) => void,
    nativeGuard?: (fm: Frontmatter) => void | Changes,
    permit?: symbol,
    milestoneMode: MilestoneNativeMode = 'ordinary',
  ): Promise<void> {
    if (permit !== this.#textStampPermit) this.#refuseRetired();
    const finish = this.#rowWork();
    try {
      const path = file.path;
      const current = () => file.path === path && this.app.vault.getFileByPath(path) === file;
      const at = this.#locate(file.path);
      if (at)
        this.refuse(
          at.baseId,
          file.path.startsWith(`${basePaths(at.baseId, this.root).dir}/templates/`)
            ? 'structure-write'
            : 'row-write',
        );
      if (await this.rowFormatHeld(file)) throw new NewerBase(this.baseName(at!.baseId));
      if (
        !githubStatus &&
        milestoneMode === 'ordinary' &&
        (Object.hasOwn(changes, ROW_FORMAT_KEY) || Object.hasOwn(changes, STATUS_RECEIPT_KEY))
      )
        throw new WriteRefused();
      const author = this.#authorOf(opts);
      // The row as it was, for the history: read before the write, with what is shown over the cache (overlay.ts).
      let before = this.history && opts.history !== false ? { ...this.frontmatter(file) } : null;
      let undoBefore: Frontmatter | null = null;
      let undoAfter: Frontmatter | null = null;
      let ordinaryAfter: Frontmatter | null = null;
      // «Last edited» in the same rewrite of the note (G22): no second write of the file.
      const stamp = this.#stampOf(file, changes, opts);
      if (stamp) {
        // Never back in time (G02): a later stamp in the row stays — read in the write itself, not from the cache.
        const now = this.#stamps?.() ?? Date.now();
        if (!keepsStamp(this.frontmatter(file)[EDITED_KEY], stamp, now))
          changes = { ...changes, [EDITED_KEY]: stamp };
        const own = edit;
        edit = (fm) => {
          own(fm);
          if (!keepsStamp(fm[EDITED_KEY], stamp, now)) fm[EDITED_KEY] = stamp;
        };
      }
      // The caller's check, first of all, on the properties as they are in the write itself.
      const guard = opts.guard;
      if (guard) {
        const checked = edit;
        edit = (fm) => {
          if (!guard(fm)) throw new WriteRefused();
          checked(fm);
        };
      }
      const requested = edit;
      const perform = (fm: Frontmatter) => {
        if (before) before = structuredClone(fm);
        const ordinary =
          at?.kind === 'row' && !!at.rowId && this.milestoneOrdinaryKnown(at.baseId, at.rowId, fm);
        const candidate = structuredClone(fm);
        requested(candidate);
        const accepted = admitMilestoneEdit(
          this,
          file,
          fm,
          candidate,
          new Set(Object.keys(changes)),
          milestoneMode,
          author.via,
        );
        if (ordinary) ordinaryAfter = structuredClone(accepted);
        const extra: Changes = {};
        for (const key of new Set([...Object.keys(fm), ...Object.keys(accepted)])) {
          if (
            JSON.stringify(fm[key] ?? null) !== JSON.stringify(accepted[key] ?? null) &&
            (!Object.hasOwn(changes, key) ||
              JSON.stringify(changes[key] ?? null) !== JSON.stringify(accepted[key] ?? null))
          ) {
            changes[key] = accepted[key];
            extra[key] = accepted[key];
          }
        }
        for (const key of Object.keys(fm)) delete fm[key];
        Object.defineProperties(fm, Object.getOwnPropertyDescriptors(accepted));
        if (began && Object.keys(extra).length) {
          this.#written.begin(file.path, extra);
          this.#written.end(file.path, true);
          this.#rowWritten(file);
        }
      };
      edit = (fm) => {
        if (opts.onWritten) undoBefore = structuredClone(fm);
        if (!current()) throw new WriteRefused();
        this.refuseRowProperties(file, fm);
        if (nativeGuard) {
          const prepared = nativeGuard(fm);
          if (prepared) Object.assign(changes, prepared);
          begin();
        }
        if (githubStatus) {
          githubStatus(fm);
          // Its observer/CAS witness describes the actual preimage. Invalidate it only after the final check,
          // immediately before this native mutation, not while waiting for processFrontMatter to call us back.
          begin();
          perform(fm);
          if (opts.onWritten) undoAfter = structuredClone(fm);
          return;
        }
        const marker = fm[ROW_FORMAT_KEY];
        let cleared: boolean;
        try {
          cleared =
            at?.kind === 'row'
              ? nonGithubStatusEdit(
                  fm,
                  this.fields(at.baseId),
                  this.base(at.baseId)?.role?.fields.status,
                  perform,
                )
              : (perform(fm), false);
        } catch (error) {
          if (error instanceof StatusReceiptWriteRefused) throw new WriteRefused();
          throw error;
        }
        if (cleared) {
          changes[STATUS_RECEIPT_KEY] = undefined;
          if (fm[ROW_FORMAT_KEY] !== marker) changes[ROW_FORMAT_KEY] = fm[ROW_FORMAT_KEY];
          // The overlay was opened before the physical mutation: record its actual provenance removal too.
          this.#written.begin(file.path, {
            [STATUS_RECEIPT_KEY]: undefined,
            ...(fm[ROW_FORMAT_KEY] !== marker ? { [ROW_FORMAT_KEY]: fm[ROW_FORMAT_KEY] } : {}),
          });
          this.#written.end(file.path, true);
        }
        if (opts.onWritten) undoAfter = structuredClone(fm);
      };
      // A name this device gives the row is kept until Sync brings the row back (G02 R5).
      if (
        this.#stamps &&
        this.#locate(file.path)?.kind === 'row' &&
        this.#own.wrote(file.path, changes, this.#stamps())
      )
        this.#saveOwn();
      let began = false;
      const begin = () => {
        if (began) throw new WriteRefused();
        began = true;
        this.#written.begin(file.path, changes);
        this.#rowWritten(file);
      };
      if (!githubStatus && !nativeGuard) begin();
      let ok = false;
      try {
        try {
          await this.#writer.write(file, changes, edit);
        } catch (error) {
          if (error instanceof WriteRefused || error instanceof NewerBase) throw error;
          // Unreadable properties: a stamp line Sync kept twice is put right, and the write goes once more (G22).
          if (!repair || !(await this.#repairStamps(file, undefined, true))) throw error;
          await this.#writer.write(file, changes, edit);
        }
        if ((githubStatus || nativeGuard) && !began) throw new WriteRefused();
        ok = true;
      } finally {
        if (began) this.#written.end(file.path, ok);
        if (!ok && began) this.#rowWritten(file);
      }
      //                                                        
      if (before) {
        if (!current()) throw new WriteRefused();
        this.history?.wrote(this, file, before, changes, author);
      }
      if (undoBefore && undoAfter) opts.onWritten?.(undoBefore, undoAfter);
      if (ordinaryAfter) this.#observeMilestoneRow(file, ordinaryAfter, true);
    } finally {
      finish();
    }
  }

  /** Rows being put right, each by one repair at a time: a second ask waits for the one running (G02). */
  readonly #repairing = new Map<string, Promise<boolean>>();

  /** The name each row was last read with on this device (G02 R5): of two a merge left, the other is the new one. */
  readonly #read = new Map<string, string>();
  /** The names this device wrote into rows, until Sync brings them back; kept in local storage. */
  readonly #own: OwnTitles;
  readonly #ownKey: string;

  #saveOwn(): void {
    this.app.saveLocalStorage(this.#ownKey, this.#own.toJSON());
  }

  /** A row the cache read with properties: its name, and whether Sync brought back one this device wrote. */
  #noteRead(file: TFile, cache: CachedMetadata | null | undefined): void {
    const fm = cache?.frontmatter;
    const at = this.#locate(file.path);
    if (!fm || at?.kind !== 'row' || this.#formats.see(this.root, at.baseId, rowFormat(fm))) return;
    this.#read.set(file.path, titleOf(fm));
    if (this.#own.read(file.path, fm, this.#written.has(file.path))) this.#saveOwn();
  }

  /** Rows put right since the owner was last told, and the wait before telling: one notice for a run of them. */
  #repaired: { kept?: string; other?: string }[] = [];
  #tellTimer: number | null = null;

  /**
   * Tells the owner, once for rows put right close together, that Sync's merge broke rows and they were put right; for
   * one row with two names, which stayed and that the other is among its aliases.
   */
  #tellRepaired(names: { kept?: string; other?: string }): void {
    this.#repaired.push(names);
    if (this.#tellTimer !== null) window.clearTimeout(this.#tellTimer);
    this.#tellTimer = window.setTimeout(() => {
      this.#tellTimer = null;
      const rows = this.#repaired;
      this.#repaired = [];
      const [one] = rows;
      new Notice(
        rows.length === 1 && one?.kept !== undefined && one.other !== undefined
          ? stampsT('rowRepairedNames', { kept: one.kept, other: one.other })
          : stampsT('rowsRepaired', { count: rows.length }),
      );
    }, REPAIR_TELL_MS);
  }

  /** A row the cache read without properties: perhaps a stamp line kept twice by Sync (G22). */
  #repairIfBroken(file: TFile, cache: CachedMetadata | null | undefined): void {
    if (cache && !cache.frontmatter && this.#locate(file.path)?.kind === 'row') void this.#repairStamps(file);
  }

  /** Rows broken so while Obsidian was closed: put right once the bases are read, with one copy for each base. */
  async #repairAll(): Promise<void> {
    if (!this.#stamps) return;
    for (const baseId of this.#bases.keys()) {
      //                                                                                
      if (this.newer(baseId)) continue;
      const broken = this.rows(baseId).filter((file) => {
        const cache = this.app.metadataCache.getFileCache(file);
        this.#noteRead(file, cache);
        return !!cache && !cache.frontmatter;
      });
      if (!broken.length) continue;
      const repair = async (backup: Backup | null) => {
        for (const file of broken) await this.#repairStamps(file, backup);
      };
      try {
        if (this.backups && !this.backups.held(REPAIR_KIND))
          await this.backups.around(REPAIR_KIND, this.#repairLabel(baseId), [], repair);
        else await repair(null);
      } catch (error) {
        console.error(`Buba: rows of ${baseId} not put right`, error);
      }
    }
  }

  #repairLabel(baseId: string | undefined): string {
    return stampsT('backupStamps', { base: baseId ? this.baseName(baseId) : '' });
  }

  /**
   * Puts right a row whose properties hold `buba-edited` or `buba-created` twice (core/bases/stamps.ts
   * `repairStampKeys`): one write of the note, only when that is all that is wrong — the properties as they will be
   * must read as YAML, and the note must still be what was read. Two devices put it right byte for byte the same, so
   * Sync brings nothing new back. Like every change the module makes by itself, the row is copied first (`backup` — the
   * copy of a run over many rows; without one, a copy of its own) and a restore of such a copy holds the repair at
   * start and when the cache reads the row (G02). A write to the row (`write`) puts it right even then, with a copy of
   * its own: the person asked for a change of the row, and the restored text fails every write (G02 R2). Only a store
   * that stamps rows repairs them: a module with a writer of its own keeps its files. A repair of the row running
   * already is waited for. `true` — the row reads now.
   */
  async #repairStamps(file: TFile, backup?: Backup | null, write = false): Promise<boolean> {
    const where = this.#locate(file.path);
    //                                                                                               
    if (!this.#stamps || where?.kind !== 'row' || this.newer(where.baseId)) return false;
    const path = file.path;
    const running = this.#repairing.get(path);
    if (running) {
      const done = await running;
      // A repair held back (a restore) ended without one: a write runs its own.
      if (done || !write) return done;
      if (this.#repairing.has(path)) return this.#repairStamps(file, backup, write);
    }
    const job = this.#repairRow(file, backup, write).finally(() => this.#repairing.delete(path));
    this.#repairing.set(path, job);
    return job;
  }

  async #repairRow(file: TFile, backup: Backup | null | undefined, write: boolean): Promise<boolean> {
    try {
      if (!write && this.backups?.held(REPAIR_KIND)) return false;
      const text = await this.app.vault.read(file);
      if (this.rowFormatHeldIn(file, text)) return false;
      const fixed = repairStampKeys(text, file.basename, {
        own: this.#own.title(file.path, this.#stamps?.() ?? Date.now()),
        read: this.#read.get(file.path),
      });
      if (!fixed) return false;
      try {
        const fm: unknown = parseYaml(fixed.front);
        if (!fm || typeof fm !== 'object') return false;
      } catch {
        return false;
      }
      const put = async (copy: Backup | null) => {
        const format = rowFormatOfText(text);
        const protectedRow = text.includes(STATUS_RECEIPT_KEY) || (typeof format === 'number' && format >= 3);
        const provenance = protectedRow
          ? await prepareRowReceiptRestore(this.app, file.path, text, fixed.text)
          : null;
        try {
          await copy?.keep([file.path]);
          let done = false;
          await this.app.vault.process(file, (cur) => {
            if (
              this.rowFormatHeldIn(file, cur) ||
              !this.#formats.beforeCommit() ||
              cur !== text ||
              (provenance && !provenance.current())
            )
              return cur;
            const next = provenance?.text(cur, fixed.text) ?? fixed.text;
            done = true;
            return next;
          });
          return done;
        } finally {
          provenance?.close();
        }
      };
      const done =
        backup !== undefined || !this.backups
          ? await put(backup ?? null)
          : await this.backups.around(
              REPAIR_KIND,
              this.#repairLabel(this.#locate(file.path)?.baseId),
              [],
              put,
            );
      if (done) {
        const names =
          fixed.kept !== undefined ? `: «${fixed.kept}» kept, «${fixed.other}» among its aliases` : '';
        console.warn(`Buba: ${file.path} — properties a Sync merge left unreadable were put right${names}`);
        if (this.#own.forget(file.path)) this.#saveOwn();
        this.#tellRepaired({ kept: fixed.kept, other: fixed.other });
      }
      return done;
    } catch (error) {
      console.error(`Buba: ${file.path} not put right`, error);
      return false;
    }
  }

  #rowWritten(file: TFile): void {
    this.relations?.rowWritten(file);
    for (const listener of this.#rowListeners) {
      try {
        listener(file);
      } catch (error) {
        console.error('Buba: row listener failed', error);
      }
    }
  }

  async createMilestoneRow(
    baseId: string,
    title: string,
    values: Frontmatter,
    from: { id: string; created?: number; body?: string; backup?: Backup | null },
    current: () => boolean,
  ): Promise<TFile> {
    if (!current() || !readMilestoneMarker(values[MILESTONE_KEY])?.revision)
      throw new MilestoneRefused('binding');
    return this.createRow(baseId, title, values, { ...from, [MILESTONE_CREATE]: current });
  }
  /** Read the effective order for creation or tail repair. Obsidian supplies an index for a cold batch;
   * only a few remaining cache misses are read from the notes themselves. */
  async readAppendRanks(
    files: Iterable<TFile>,
    include: (file: TFile, rank: unknown) => void,
  ): Promise<void> {
    // Repair passes a one-shot iterator. Keep the membership, not its ranks, across an index wait.
    const candidates: readonly TFile[] = Array.isArray(files) ? files : [...files];
    const cached = (file: TFile) => this.overlaid(file.path) || this.app.metadataCache.getFileCache(file);
    const exists = (file: TFile) => this.app.vault.getFileByPath(file.path) === file;
    const missing = () => candidates.filter((file) => exists(file) && !cached(file));
    let uncached = missing();
    if (uncached.length > APPEND_DIRECT_READS) {
      if (await cleanCache(this.app, APPEND_INDEX_WAIT_MS)) uncached = missing();
      if (uncached.length > APPEND_DIRECT_READS) throw new Error(basesT('appendIndexUnavailable'));
    }
    const physical = new Map<TFile, unknown>();
    if (uncached.length)
      await Promise.all(uncached.map(async (file) => physical.set(file, await this.readRowRank(file))));
    // A previously indexed row can move or disappear while other rows are being indexed or read.
    for (const file of candidates) {
      if (!exists(file)) continue;
      if (cached(file)) include(file, this.frontmatter(file)[RANK_KEY]);
      else if (physical.has(file)) include(file, physical.get(file));
      else throw new Error(basesT('appendIndexUnavailable'));
    }
  }

  /** The last row in a nested group can be a child of a lower rank. Take the greatest shown key.
   * The preceding local append can still be outside Bases' projection. */
  async #appendRank(
    rows: readonly TFile[],
    previous: TFile | undefined,
    id: string,
  ): Promise<string | undefined> {
    let tail = '';
    const files = previous && !rows.includes(previous) ? [...rows, previous] : rows;
    await this.readAppendRanks(files, (file, rank) => {
      const key = rankOf(rank, file.basename);
      if (key > tail) tail = key;
    });
    if (id > tail) return undefined;
    const rank = appendRank(tail);
    if (!rank) throw new AppendTailFull(files);
    return rank;
  }

  /** A new row note `rows/<rowId>.md` with id, creation time, title and values. */
  async createRow(
    baseId: string,
    title: string,
    values: Frontmatter = {},
    /**
     * A row of a template (D-6): its text, and for an occurrence of a schedule its seeded id and time; `backup` — the
     * copy of the change that makes the row (a schedule's run). Without it the row is no change's (made.ts): a row a
     * person makes while a change runs is never taken away by «Restore» of that change.
     */
    from: {
      id?: string;
      created?: number;
      body?: string;
      backup?: Backup | null;
      author?: Author;
      oid?: string;
      /* 
                                                                                                                      
                                                                                       
       */
      number?: number;
      /*                                                                                                            */
      history?: false;
      /** At the end of an unsorted table or of the group that requested creation. */
      append?: AppendPosition;
      /** Manual place chosen by the source base when duplicating outside a table view. */
      rank?: string;
      /** A desktop table shows the new row and its links before Obsidian indexes its note. */
      showOnCreate?: boolean;
      /** A scheduled row publishes its header and body together so concurrent runs see a complete note. */
      publishComplete?: boolean;
      /** Latest settled user input when the first frontmatter write runs. */
      titleAtWrite?: () => string;
      /** Local creation editor retains ownership of this exact new file across a failed first property write. */
      onCreated?: (file: TFile, resume: () => Promise<TFile>) => void;
      /** A submitted My Tasks form owns literal Markdown and can recheck the selected source before publication. */
      confirmDraft?: () => void;
      [MILESTONE_CREATE]?: () => boolean;
    } = {},
  ): Promise<TFile> {
    this.#refuseRetired();
    const finish = this.#rowWork();
    const scope = from.append ? JSON.stringify([baseId, from.append.group]) : null;
    let releaseAppend: (() => void) | undefined;
    try {
      if (scope !== null) {
        const previous = this.#appends.get(scope);
        let release!: () => void;
        const pending = new Promise<void>((resolve) => (release = resolve));
        this.#appends.set(scope, pending);
        releaseAppend = () => {
          release();
          if (this.#appends.get(scope) === pending) this.#appends.delete(scope);
        };
        await previous;
      }
      this.refuse(baseId, 'row-write');
      const author = this.#authorOf(from);
      const now = from.created ?? Date.now();
      let id = from.id ?? newId(now);
      while (!from.id && this.app.vault.getAbstractFileByPath(rowPath(baseId, id, this.root)))
        id = newId(now);
      await this.ensureFolder(basePaths(baseId, this.root).rows, () => this.refuse(baseId, 'row-write'));
      // Who made it (D-4): the owner unless an agent said its role.
      const by = this.#people && !values[CREATED_BY_KEY] ? { [CREATED_BY_KEY]: this.#people.me().name } : {};
      let fm = newRowFrontmatter(id, now, title, { ...values, ...by });
      const previous = scope !== null ? this.#lastAppend.get(scope) : undefined;
      const appendRank = from.append
        ? await this.#appendRank(
            from.append.rows ?? this.rows(baseId),
            previous?.file.path === previous?.path ? previous?.file : undefined,
            id,
          )
        : undefined;
      const placement = appendRank ?? from.rank;
      if (placement) fm[RANK_KEY] = placement;
      //                                                                                                          
      const uid = this.numbers?.field(this, baseId);
      let numbered = false;
      from.confirmDraft?.();
      if (uid && this.numbers) {
        fm = withoutNumber(fm, uid);
        const keys =
          from.number !== undefined
            ? numberChanges(fm, uid, from.number)
            : await this.numbers.take(this, baseId, id, fm);
        if (keys) {
          numbered = true;
          for (const [key, value] of Object.entries(keys))
            if (value === undefined) delete fm[key];
            else fm[key] = value;
        }
      }
      // A store whose rows are never stamped (a module with its own writer) gets no key it does not know (E2).
      if (!this.#stamps) delete fm[EDITED_KEY];
      const ownedStage = from[MILESTONE_CREATE];
      if (ownedStage && !ownedStage()) throw new MilestoneRefused('changed');
      if (ownedStage && values[RANK_KEY] !== undefined) fm[RANK_KEY] = values[RANK_KEY];
      fm = admitMilestoneEdit(
        this,
        { path: rowPath(baseId, id, this.root), basename: id } as TFile,
        {},
        fm,
        new Set(Object.keys(fm)),
        ownedStage ? 'stage-create' : 'ordinary',
        author.via,
      );
      // A row a change of the module makes (a schedule's) is that change's (made.ts).
      this.refuse(baseId, 'row-write');
      // A scheduled row or a page opened immediately has no draft to retry a second write.
      const originalHead = from.confirmDraft ? null : getFrontMatterInfo(from.body ?? '');
      const complete =
        (from.publishComplete ||
          (from.showOnCreate &&
            (!from.onCreated || !!from.confirmDraft) &&
            !from.titleAtWrite &&
            !originalHead?.exists)) &&
        !ownedStage &&
        rowFormat(fm) !== 4;
      const path = rowPath(baseId, id, this.root);
      if (complete) this.refuseRowProperties({ path } as TFile, fm);
      // Even a draft whose body begins with YAML fences is literal Markdown below the row's own header.
      const contents = complete
        ? `---\n${stringifyYaml(fm)}---\n${from.body ?? ''}`
        : from.confirmDraft
          ? `---\n{}\n---\n${from.body ?? ''}`
          : (from.body ?? '');
      from.confirmDraft?.();
      const file = await this.app.vault.create(path, contents);
      // On rename Obsidian updates the path on the same TFile. Initialization owns only the original row.
      const requireCreatedFile = (): void => {
        if (file.path !== path || this.app.vault.getFileByPath(path) !== file) throw new WriteRefused();
      };
      const originalProperties: unknown = originalHead?.exists ? parseYaml(originalHead.frontmatter) : {};
      let completed = false;
      const initialize = async (retry = false): Promise<TFile> => {
        if (completed) return file;
        this.#refuseRetired();
        this.refuse(baseId, 'row-write');
        requireCreatedFile();
        if (retry && (await this.app.vault.read(file)) !== contents) throw new WriteRefused();
        if (await this.rowFormatHeld(file)) throw new NewerBase(this.baseName(baseId));
        requireCreatedFile();
        let milestoneCreated = false;
        if (ownedStage) madeByBuba(this.app, file, from.backup);
        try {
          if (!complete)
            await this.app.fileManager.processFrontMatter(file, (f: Frontmatter) => {
              requireCreatedFile();
              if (
                retry &&
                (!originalProperties ||
                  typeof originalProperties !== 'object' ||
                  Array.isArray(originalProperties) ||
                  JSON.stringify(Object.entries(f).sort(([a], [b]) => a.localeCompare(b))) !==
                    JSON.stringify(Object.entries(originalProperties).sort(([a], [b]) => a.localeCompare(b))))
              )
                throw new WriteRefused();
              this.refuseRowProperties(file, f);
              if (ownedStage && !ownedStage()) throw new MilestoneRefused('changed');
              if (from.titleAtWrite) applyTitle(fm, from.titleAtWrite());
              const accepted = admitMilestoneEdit(
                this,
                file,
                f,
                fm,
                new Set(Object.keys(fm)),
                ownedStage ? 'stage-create' : 'ordinary',
                author.via,
              );
              Object.assign(f, accepted);
              milestoneCreated = true;
            });
        } catch (error) {
          if (!(error instanceof NewerBase) && (await this.rowFormatHeld(file)))
            throw new NewerBase(this.baseName(baseId));
          throw error;
        }
        if (await this.rowFormatHeld(file)) throw new NewerBase(this.baseName(baseId));
        requireCreatedFile();
        if (ownedStage || rowFormat(fm) === 4) {
          if (!milestoneCreated) throw new MilestoneRefused('changed');
          const read = getFrontMatterInfo(await this.app.vault.read(file));
          requireCreatedFile();
          const raw: unknown = read.exists ? parseYaml(read.frontmatter) : {};
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new MilestoneRefused('changed');
          const actual = raw as Frontmatter;
          if (
            Object.keys(fm).some(
              (key) => JSON.stringify(fm[key] ?? null) !== JSON.stringify(actual[key] ?? null),
            )
          )
            throw new MilestoneRefused('changed');
          this.#written.begin(file.path, actual);
          this.#written.end(file.path, true);
          this.#rowWritten(file);
        } else if (appendRank || from.showOnCreate) {
          this.#written.begin(file.path, fm);
          this.#written.end(file.path, true);
          this.#rowWritten(file);
        }
        madeByBuba(this.app, file, from.backup);
        this.#observeMilestoneRow(file, fm, !ownedStage);
        if (from.history !== false) this.history?.created(this, file, fm, author);
        // No number to give here now: the holder gives one when it sees the row; this device asks for a reserve.
        if (uid && !numbered)
          void this.numbers
            ?.duties(this, baseId)
            .catch((error: unknown) => console.error(`Buba: numbers of base ${baseId}`, error));
        return file;
      };
      const resume = async (): Promise<TFile> => {
        const finishRetry = this.#rowWork();
        try {
          const result = await initialize(true);
          completed = true;
          return result;
        } finally {
          finishRetry();
        }
      };
      from.onCreated?.(file, resume);
      const created = await initialize();
      if (scope !== null) this.#lastAppend.set(scope, { file: created, path: created.path });
      completed = true;
      return created;
    } finally {
      releaseAppend?.();
      finish();
    }
  }

  /** Folder of the "Files" fields of a row. */
  filesDir(baseId: string, file: TFile): string {
    return rowFilesDir(baseId, this.rowId(file), this.root);
  }

  /** Fresh protected-state guard used by every normal trash/set-aside/relocate boundary. */
  async refuseMilestoneRemoval(file: TFile, targetBase?: string): Promise<void> {
    if (await this.rowFormatHeld(file)) throw new NewerBase(this.baseName(this.baseIdOf(file.path)!));
    const at = locateIn(this.root, file.path);
    if (at?.kind !== 'row' || !at.rowId) return;
    const declared = this.base(at.baseId);
    const mayBeSemantic =
      !!declared?.milestoneCatalog ||
      !!declared?.role?.fields.milestone ||
      this.rawFields().some(({ baseId, field }) => baseId === at.baseId && !!field.milestone) ||
      this.bases().some((base) => base.milestoneCatalog?.projectsBase === at.baseId) ||
      (targetBase && !!this.base(targetBase)?.role?.fields.milestone);
    if (!mayBeSemantic) return;
    const head = getFrontMatterInfo(await this.app.vault.read(file));
    const raw: unknown = head.exists ? parseYaml(head.frontmatter) : {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new MilestoneRefused('changed');
    const fm = raw as Frontmatter,
      format = rowFormat(fm),
      base = this.base(at.baseId),
      world = milestoneNativeWorld(this);
    if (
      base?.milestoneCatalog &&
      (readMilestoneMarker(fm[MILESTONE_KEY]) || (typeof format === 'number' && format >= 4))
    )
      throw new MilestoneRefused('binding');
    if (targetBase) {
      const current = resolveMilestoneBinding(world, at.baseId);
      if (current.kind === 'held') throw new MilestoneRefused('binding');
      if (current.kind === 'ready' && current.binding.side === 'task') {
        const binding = current.binding,
          chosen = readNativeMilestoneValue(
            this,
            fm[noteKey(binding.field.prop)!],
            binding.catalogBase,
            file,
          );
        if (chosen.kind === 'invalid') throw new MilestoneRefused('assignment');
        if (chosen.kind === 'value') {
          const project = readNativeMilestoneValue(
            this,
            fm[noteKey(binding.projectField!.prop)!],
            binding.projectsBase,
            file,
          );
          const stage = this.app.vault.getFileByPath(rowPath(chosen.ref.baseId, chosen.ref.rowId, this.root));
          if (project.kind !== 'value' || !stage) throw new MilestoneRefused('project');
          await this.refuseFreshRow(stage);
          const stageHead = getFrontMatterInfo(await this.app.vault.read(stage));
          const stageFm: unknown = stageHead.exists ? parseYaml(stageHead.frontmatter) : {};
          if (
            !stageFm ||
            typeof stageFm !== 'object' ||
            Array.isArray(stageFm) ||
            !readMilestoneMarker((stageFm as Frontmatter)[MILESTONE_KEY])
          )
            throw new MilestoneRefused('binding');
          const owner = readNativeMilestoneValue(
            this,
            (stageFm as Frontmatter)[noteKey(binding.ownerField.prop)!],
            binding.projectsBase,
            stage,
          );
          if (owner.kind !== 'value' || JSON.stringify(owner.ref) !== JSON.stringify(project.ref))
            throw new MilestoneRefused('project');
          const target = resolveMilestoneBinding(world, targetBase);
          if (
            target.kind !== 'ready' ||
            target.binding.side !== 'task' ||
            target.binding.catalogBase !== binding.catalogBase ||
            target.binding.projectsBase !== binding.projectsBase
          )
            throw new MilestoneRefused('project');
          if (
            target.binding.field.prop !== binding.field.prop ||
            target.binding.projectField!.prop !== binding.projectField!.prop
          )
            throw new MilestoneRefused('changed');
        }
      }
    }
    for (const catalogue of this.bases().filter(
      (candidate) => candidate.milestoneCatalog?.projectsBase === at.baseId,
    )) {
      if (this.newer(catalogue.id)) throw new MilestoneRefused('newer');
      const owner = this.fieldById(catalogue.id, catalogue.milestoneCatalog!.ownerField);
      if (!owner) throw new MilestoneRefused('binding');
      for (const stage of this.rows(catalogue.id)) {
        const props = this.frontmatter(stage),
          f = rowFormat(props),
          marker = readMilestoneMarker(props[MILESTONE_KEY]);
        if (!(marker || (typeof f === 'number' && f >= 4))) continue;
        if (!marker) throw new MilestoneRefused('binding');
        const project = readNativeMilestoneValue(this, props[noteKey(owner.prop)!], at.baseId, stage);
        if (project.kind !== 'value') throw new MilestoneRefused('changed');
        if (project.ref.rowId === at.rowId) throw new MilestoneRefused('referenced');
      }
    }
  }
  milestoneDeletionPending(path: string): boolean {
    return this.#milestoneDeleting.has(path);
  }
  async deleteMilestoneRow(
    baseId: string,
    file: TFile,
    current: () => boolean,
    keepForUndo = false,
  ): Promise<boolean> {
    if (this.#milestoneDeleting.has(file.path) || !current()) throw new MilestoneRefused('changed');
    const catalog = this.base(baseId)?.milestoneCatalog;
    if (!catalog || !readMilestoneMarker(this.frontmatter(file)[MILESTONE_KEY]))
      throw new MilestoneRefused('binding');
    const path = file.path;
    this.#milestoneDeleting.add(path);
    try {
      for (const base of this.bases()) {
        if (base.template !== 'tasks') continue;
        const context = resolveMilestoneBinding(milestoneNativeWorld(this), base.id);
        if (context.kind === 'held') throw new MilestoneRefused('changed');
        if (
          context.kind !== 'ready' ||
          context.binding.side !== 'task' ||
          context.binding.catalogBase !== baseId
        )
          continue;
        for (const task of this.rows(base.id)) {
          if (await this.rowFormatHeld(task)) throw new MilestoneRefused('newer');
          const head = getFrontMatterInfo(await this.app.vault.read(task));
          const value: unknown = head.exists ? parseYaml(head.frontmatter) : {};
          if (!value || typeof value !== 'object' || Array.isArray(value))
            throw new MilestoneRefused('changed');
          const chosen = readNativeMilestoneValue(
            this,
            (value as Frontmatter)[noteKey(context.binding.field.prop)!],
            baseId,
            task,
          );
          if (chosen.kind === 'invalid') throw new MilestoneRefused('changed');
          if (chosen.kind === 'value' && chosen.ref.rowId === file.basename)
            throw new MilestoneRefused('referenced');
        }
      }
      if (!current()) throw new MilestoneRefused('changed');
      if (keepForUndo) {
        const rowId = this.rowId(file),
          from = file.path;
        this.history?.expect(from, null);
        try {
          await moveMilestoneAside(this, baseId, rowId, file, true, current);
        } finally {
          this.history?.claim(from);
        }
        this.history?.deleted(this, baseId, rowId, this.author());
        return true;
      }
      return this.deleteRow(baseId, file, { [MILESTONE_DELETE]: current });
    } finally {
      this.#milestoneDeleting.delete(path);
    }
  }
  /** Deletes a row and its files to the trash Obsidian is set to use. */
  async deleteRow(
    baseId: string,
    file: TFile,
    opts: { author?: Author; to?: string; oid?: string; [MILESTONE_DELETE]?: () => boolean } = {},
  ): Promise<boolean> {
    this.#refuseRetired();
    const finish = this.#rowWork();
    try {
      this.refuse(baseId, 'row-write');
      if (await this.rowFormatHeld(file)) throw new NewerBase(this.baseName(baseId));
      if (!opts[MILESTONE_DELETE]) await this.refuseMilestoneRemoval(file);
      if (opts[MILESTONE_DELETE] && !opts[MILESTONE_DELETE]()) throw new MilestoneRefused('changed');
      const author = this.#authorOf(opts);
      const rowId = this.rowId(file);
      const path = file.path;
      const files = this.filesDir(baseId, file);
      if (this.app.vault.getAbstractFileByPath(files)) {
        await checkCanvasFileCards(this.app, files, 'delete');
        this.refuse(baseId, 'row-write');
        requireRowFileIndex(this.app);
        requireUnusedRowFiles(this.app, path, files);
      }
      // The line is written here, with its author: the vault's «delete» event (in any store) writes none.
      this.history?.expect(path, null);
      try {
        if (opts[MILESTONE_DELETE] && !opts[MILESTONE_DELETE]()) throw new MilestoneRefused('changed');
        await this.app.fileManager.trashFile(file);
      } finally {
        // The vault's «delete» event came during the call, or never will (a refusal).
        this.history?.claim(path);
      }
      // Keep the files with any note that arrived while the vault was moving the old note to the trash.
      const arrived = this.app.vault.getFileByPath(path);
      if (arrived) await this.rowFormatHeld(arrived);
      if (this.newer(baseId) || this.app.vault.getFileByPath(path)) return false;
      this.history?.deleted(this, baseId, rowId, author, opts.to);
      const dir = this.app.vault.getAbstractFileByPath(files);
      if (dir) {
        await checkCanvasFileCards(this.app, files, 'delete');
        this.refuse(baseId, 'row-write');
        if (this.app.vault.getFileByPath(path) || this.app.vault.getAbstractFileByPath(files) !== dir)
          return false;
        requireUnusedRowFiles(this.app, path, files);
        await this.app.fileManager.trashFile(dir);
      }
      return true;
    } finally {
      finish();
    }
  }

  // ---------- files ----------

  async ensureFolder(path: string, check?: () => void): Promise<void> {
    await this.#formats.commitReady();
    const base = this.#locate(path)?.baseId;
    if (base && this.newer(base)) throw new NewerBase(this.baseName(base));
    const parts = normalizePath(path).split('/');
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (this.app.vault.getAbstractFileByPath(current)) continue;
      check?.();
      try {
        await this.app.vault.createFolder(current);
      } catch {
        // made in parallel by another write
      }
    }
  }

  /** A free path `folder/name.ext` (`name 2.ext`…), the name made safe for every system. */
  freePath(folder: string, name: string, ext: string): string {
    const base = safeName(name, 'file');
    const file = freeName(
      base,
      ext,
      (n) => !!this.app.vault.getAbstractFileByPath(normalizePath(`${folder}/${n}`)),
    );
    return normalizePath(`${folder}/${file}`);
  }

  async #writeText(
    path: string,
    text: string,
    backup?: Backup | null,
    update?: (current: string) => string,
    existingOnly = false,
  ): Promise<void> {
    const base = this.#locate(path)?.baseId;
    const check = () => {
      this.#refuseRetired();
      if (!this.#formats.beforeCommit() || (base && this.newer(base)))
        throw new NewerBase(this.baseName(base ?? ''));
    };
    check();
    if (!existingOnly) await this.ensureFolder(path.split('/').slice(0, -1).join('/'), check);
    check();
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile)
      await this.app.vault.process(file, (current) => {
        check();
        return update ? update(current) : text;
      });
    else if (existingOnly) throw new WriteRefused();
    else madeByBuba(this.app, await this.app.vault.create(path, text), backup);
  }
}

/** A row set aside by «Delete» (`<base>/deleted/<rowId>/<rowId>.md`, row-delete.ts); `null` — no such path. */
function asideOf(root: string, path: string): { baseId: string; rowId: string } | null {
  if (!path.startsWith(`${root}/`)) return null;
  const parts = path.slice(root.length + 1).split('/');
  if (parts.length !== 4 || parts[1] !== DELETED || parts[3] !== `${parts[2]}.md`) return null;
  return { baseId: parts[0]!, rowId: parts[2]! };
}
