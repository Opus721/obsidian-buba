// Copies before the module rewrites data by itself (core/bases/backup.ts): a change takes a `Backup`, calls
// `keep` with the files it is about to write — the copy is on disk before `keep` returns, and a copy that cannot be
// written stops the change — and `finish` when it ends, which lists what it changed, removed and created. The copy
// is a vault file, so Obsidian Sync carries it and keeps its versions too. Old copies go to Obsidian's trash
// (`Backups.prune`: 30 days, and the 20 newest beyond them); the pause after a restore is kept in the copy the restore
// made, so it holds on every device with the same build.
import {
  getFrontMatterInfo,
  normalizePath,
  parseYaml,
  TFile,
  TFolder,
  type App,
  type EventRef,
  type TAbstractFile,
  type TextFileView,
} from 'obsidian';
import {
  BACKUP_DIR,
  backupJson,
  backupName,
  backupPaths,
  backupSkeletonDir,
  finishedBackup,
  holdsKind,
  leaveReadOnly,
  madeBaseDirs,
  newBackup,
  parseBackup,
  partTarget,
  prunable,
  restorableKeys,
  restorePlan,
  restoreProps,
  unsafePaths,
  type BackupFile,
  type BackupHold,
  type RestorePlan,
} from '../../core/bases/backup.ts';
import { AGENT_TEXT_KIND, type AgentTextBefore, type AgentTextRef } from '../../core/bases/agent-backup.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import { locate, locateAny } from '../../core/bases/paths.ts';
import { ROW_FORMAT_KEY, STATUS_RECEIPT_KEY, rowFormat } from '../../core/bases/row-format.ts';
import { RowFormatLatches, rowFormatOfText } from './row-format.ts';
import { sha256Hex } from '../../core/link/sign.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import { t as stampsT } from '../../core/i18n/dict/bases-stamps.ts';
import { basePaths, BASES_DIR } from '../../core/bases/paths.ts';
import { JOURNAL_DIR } from '../../core/storage/types.ts';
import { deviceId } from '../device.ts';
import { AgentBackups, type AgentHead } from './agent-backup.ts';
import type { MadeBy } from './made.ts';
import { filesShowing, openBaseViews, sameBaseContent } from './yaml.ts';
import { prepareRowReceiptRestore, type RowReceiptRestore } from './row-receipt-restore.ts';
import { StatusReceiptWriteRefused } from '../../core/bases/status-receipt-write.ts';
import { newId, textHash } from '../../core/bases/ids.ts';
import { rowProperties, returnMovedRow } from './row-receipt-restore.ts';
import {
  prepareMilestoneRestore,
  noteWithProperties,
  type MilestoneRestoreAdmission,
} from './milestone-restore-admission.ts';
import { MilestoneRestoreAppliedError, type MilestoneRestoreResult } from './milestone-restore-writer.ts';
import { sameValue } from '../../core/bases/backup.ts';
import { removeEmptyFolder } from './empty-folder.ts';

const RESTORE_STAGE = `${JOURNAL_DIR}/restore-stage/`;
const ownRestoreStage = (path: string): boolean =>
  path.startsWith(RESTORE_STAGE) && /^[0-9a-z]{15}\.json$/.test(path.slice(RESTORE_STAGE.length));

type BaseViewSnapshot = { view: TextFileView; text: string };
const isBasePath = (path: string): boolean => /\.base$/i.test(path);
const editedBaseView = (editors: readonly BaseViewSnapshot[], disk: string | null): boolean =>
  editors.some(({ text }) => disk === null || !sameBaseContent(disk, text));

/**
 * Changes the module makes by itself at start and on its schedule. A restore of one of their copies holds them on this
 * device while the same build runs (`Backups.held`): it would only make the restored change again at the next start.
 */
export const START_KINDS: ReadonlySet<string> = new Set([
  'tags',
  'repeat',
  'people',
  'created',
  'copies',
  'prototype',
  'schedule',
  // A row whose stamp line Sync kept twice, put right (store.ts `#repairStamps`, G02).
  'stamps',
  //                                                                       
  'numbers',
  'page-children',
]);

/**
 * Local storage key: the build that may not make start-up changes on this device (a copy of one was restored) —
 * `{ build, kinds }` with the kinds held back; a plain build string (an earlier build's) holds every kind. Written
 * before the restore's first write, so a restore stopped midway holds this device; the pause for every device is in
 * the vault (`holds`).
 */
const HOLD_KEY = 'buba-bases-moves-held';

/** The kinds the local mark holds for `build`: `null` — every kind; `[]` — none. */
function localKinds(raw: unknown, build: string): string[] | null {
  if (raw === build) return null;
  if (!raw || typeof raw !== 'object' || (raw as { build?: unknown }).build !== build) return [];
  const kinds = (raw as { kinds?: unknown }).kinds;
  return Array.isArray(kinds) ? kinds.filter((k): k is string => typeof k === 'string') : null;
}

/** The words for what a pause holds back (`null` — every kind), for the restore window and the notice. */
export function holdWhat(kinds: readonly string[] | null): string {
  if (!kinds) return t('holdWhatAll');
  const words: Record<string, string> = {
    tags: t('holdWhatTags'),
    repeat: t('holdWhatRepeat'),
    people: t('holdWhatPeople'),
    created: t('holdWhatCreated'),
    copies: t('holdWhatCopies'),
    'page-children': t('holdPageChildren'),
    prototype: t('holdWhatPrototype'),
    schedule: t('holdWhatSchedule'),
    stamps: stampsT('holdWhatStamps'),
  };
  return [...new Set(kinds)].map((k) => words[k] ?? k).join('; ');
}

/** Files of these kinds are text and are copied; the files of «Files» fields are not touched by the changes. */
const TEXT = new Set(['md', 'json', 'base']);

/** The copy before a change was not written: the change does not write either. */
export class BackupFailed extends Error {
  constructor(cause: unknown) {
    super(`Buba: the copy before the change was not written: ${String(cause)}`);
    this.name = 'BackupFailed';
  }
}

export class Backup implements MadeBy {
  readonly #app: App;
  readonly #data: BackupFile;
  readonly #folders: string[];
  readonly #appeared = new Set<string>();
  /** Paths given to `keep` that are not text (not copied): a move of one is still recorded. */
  readonly #named = new Set<string>();
  readonly #refs: EventRef[] = [];
  /** Files this change said it made (made.ts, naming this copy): only these are «made by the change». */
  readonly #made = new Set<string>();
  /** Ownership is the initial durable intent, never a later observation of that file. */
  readonly #stageDigests = new Map<string, string>();
  /** Only exact native Restore postimages belong to this copy; finish must never adopt later foreign edits. */
  readonly #restoreOwned = new Map<string, string | null>();
  readonly #ended: () => void;
  #path: string | null = null;
  #finished = false;
  readonly #agent: AgentBackups | undefined;

  constructor(
    app: App,
    data: BackupFile,
    folders: readonly string[],
    ended: () => void = () => {},
    agent?: AgentBackups,
  ) {
    this.#app = app;
    this.#data = data;
    if (data.kind === 'restore')
      for (const stage of Object.keys(data.moved))
        if (ownRestoreStage(stage) && typeof data.after?.[stage] === 'string')
          this.#stageDigests.set(stage, data.after[stage]);
    this.#ended = ended;
    this.#agent = agent;
    if (agent) {
      this.#folders = [];
      return;
    }
    this.#folders = folders.map((f) => `${normalizePath(f)}/`);
    const seen = (f: TAbstractFile) => {
      if (f instanceof TFile && this.#inside(f.path)) this.#appeared.add(f.path);
    };
    this.#refs.push(
      app.vault.on('create', seen),
      app.vault.on('rename', (f, old) => {
        if (f instanceof TFile) this.#renamed(f.path, old);
      }),
    );
  }

  /** This change made the file at `path` (`madeByBuba` with this copy): «Restore» takes it away again. */
  made(path: string): void {
    if (!this.#finished) this.#made.add(normalizePath(path));
  }

  /** A refusal owns no delta: its immutable copied preimage is also its zero-write postimage. */
  beginRestoreWrites(paths: Iterable<string>): void {
    if (this.#data.kind !== 'restore') throw new Error('Only Restore declares native write ownership');
    for (const path of paths)
      if (Object.hasOwn(this.#data.kept, path) && !this.#restoreOwned.has(path))
        this.#restoreOwned.set(path, this.#data.kept[path]!);
  }

  ownedRestore(path: string, text: string): void {
    if (this.#data.kind !== 'restore' || !Object.hasOwn(this.#data.kept, path))
      throw new Error('Restore postimage has no kept preimage');
    this.#restoreOwned.set(path, text);
  }

  /** Own only actual changed keys, never an independent late field/body carried through this callback. */
  ownedRestoreProps(path: string, actual: Record<string, unknown>, restored: Record<string, unknown>): void {
    const owned = this.#restoreOwned.get(path);
    const fm = typeof owned === 'string' ? rowProperties(owned) : null;
    if (!fm || typeof owned !== 'string') throw new Error('Restore properties have no owned baseline');
    for (const key of new Set([...Object.keys(actual), ...Object.keys(restored)]))
      if (!sameValue(actual[key], restored[key]))
        if (Object.hasOwn(restored, key)) fm[key] = structuredClone(restored[key]);
        else delete fm[key];
    this.ownedRestore(path, noteWithProperties(owned, fm));
  }

  ownedRestoreBody(path: string, body: string): void {
    const owned = this.#restoreOwned.get(path);
    if (typeof owned !== 'string') throw new Error('Restore body has no owned baseline');
    this.ownedRestore(path, splitNote(owned).front + body);
  }

  /** A durable recovery intent before removing a protected row from its public path. */
  async recoverableMove(from: string, stage: string, text: string): Promise<void> {
    this.#data.kept[from] = null;
    this.#data.moved[stage] = from;
    const digest = textHash(text);
    this.#stageDigests.set(stage, digest);
    (this.#data.after ??= {})[stage] = digest;
    await this.#write();
  }

  /** A conflicted move returned the actual owner bytes: this copy does not own their edit. */
  async disown(path: string, stage: string): Promise<void> {
    delete this.#data.kept[path];
    delete this.#data.moved[stage];
    delete this.#data.after?.[stage];
    this.#stageDigests.delete(stage);
    this.#named.delete(path);
    await this.#write();
  }

  #inside(path: string): boolean {
    return this.#folders.some((dir) => path.startsWith(dir));
  }

  /**
   * A file renamed while the change runs: one the change made stays «made»; one it kept, named or found in its folders
   * is «moved», from where it was before the change (a file renamed twice keeps its first place).
   */
  #renamed(path: string, old: string): void {
    if (this.#made.delete(old)) this.#made.add(path);
    if (this.#appeared.delete(old)) {
      this.#appeared.add(path);
      return;
    }
    const moved = this.#data.moved;
    const from = moved[old] ?? old;
    if (old in moved) delete moved[old];
    else if (!(old in this.#data.kept) && !this.#named.has(old) && !this.#inside(old) && !this.#inside(path))
      return;
    if (from !== path) moved[path] = from;
  }

  /**
   * A folder the change renamed: every file now under `to` was at the same place under `from` (as Obsidian moves a
   * folder with all in it) — recorded whether or not Obsidian told a rename for each file.
   */
  movedFolder(from: string, to: string): void {
    const source = normalizePath(from);
    const target = normalizePath(to);
    const walk = (f: TAbstractFile | null) => {
      if (f instanceof TFolder) f.children.forEach(walk);
      else if (f instanceof TFile && !(f.path in this.#data.moved) && !this.#appeared.has(f.path))
        this.#renamed(f.path, `${source}${f.path.slice(target.length)}`);
    };
    walk(this.#app.vault.getAbstractFileByPath(target));
  }

  /** Files that appear in `folder` from now on are listed as created (a folder the change names as it runs). */
  watch(folder: string): void {
    this.#folders.push(`${normalizePath(folder)}/`);
  }

  /** The copy's path once written. */
  get path(): string | null {
    return this.#path;
  }

  /**
   * Copies the texts of `paths` not kept yet and not made by the change (a missing file is kept as «was not there»)
   * and writes the copy. Throws
   * when the copy is not written: the change must not write then. `ops` — the agents' operations each path is copied
   * before (`BackupFile.ops`): the revert of the service takes a page back only from the copy that names its change.
   */
  async keep(paths: Iterable<string>, ops?: Readonly<Record<string, readonly string[]>>): Promise<void> {
    if (this.#agent) {
      // Compatibility for writers that can name operations but cannot supply an expected result.
      const items: AgentTextBefore[] = [];
      for (const raw of new Set(paths)) {
        const path = normalizePath(raw);
        const file = this.#app.vault.getFileByPath(path);
        const oids = ops?.[raw] ?? ops?.[path];
        if (!file || !oids?.length) throw new BackupFailed('agent text requires a note and operation');
        const before = await this.#app.vault.read(file);
        for (const oid of new Set(oids)) items.push({ path, oid, before });
      }
      return this.keepText(items);
    }
    let added = false;
    for (const [raw, oids] of Object.entries(ops ?? {})) {
      if (!oids.length) continue;
      const path = normalizePath(raw);
      const named = (this.#data.ops ??= {});
      named[path] = [...new Set([...(named[path] ?? []), ...oids])];
      added = true;
    }
    for (const raw of paths) {
      const path = normalizePath(raw);
      //                                                                                                             
      //                                                                                                              
      //                                                 
      if (path in this.#data.kept || this.#made.has(path)) continue;
      const file = this.#app.vault.getAbstractFileByPath(path);
      if (file instanceof TFolder) continue;
      if (file instanceof TFile && !TEXT.has(file.extension)) {
        this.#named.add(path);
        continue;
      }
      this.#data.kept[path] = file instanceof TFile ? await this.#app.vault.read(file) : null;
      added = true;
    }
    if (!added && this.#path) return;
    try {
      await this.#write();
    } catch (error) {
      throw new BackupFailed(error);
    }
  }

  /** Store exact text preimages and optional Restore guards before any of the corresponding writes. */
  async keepText(items: readonly AgentTextBefore[]): Promise<void> {
    if (!items.length) return;
    if (!this.#agent || this.#finished) throw new BackupFailed('no open agent backup');
    try {
      this.#path = await this.#agent.keep(this.#data, items);
    } catch (error) {
      throw new BackupFailed(error);
    }
  }

  /**
   * Ends the copy: what changed, went and appeared, read now; only what the change touched stays in it, with the hash
   * of each file as the change left it. Written when it kept or saw anything.
   */
  async finish(): Promise<void> {
    if (this.#finished) return;
    this.#finished = true;
    if (this.#agent) return this.#ended();
    for (const ref of this.#refs) this.#app.vault.offref(ref);
    const now = await textsNow(this.#app, [
      ...Object.keys(this.#data.kept),
      ...this.#appeared,
      ...Object.keys(this.#data.moved),
    ]);
    for (const [path, text] of this.#restoreOwned) now[path] = text;
    Object.assign(this.#data, finishedBackup(this.#data, now, this.#appeared, this.#made, frontmatterOf));
    for (const [stage, digest] of this.#stageDigests)
      if (Object.hasOwn(this.#data.moved, stage)) {
        (this.#data.after ??= {})[stage] = digest;
        this.#data.kept[this.#data.moved[stage]!] = null;
      }
    try {
      // A copy that only saw files arrive is written too: «Restore» names them, and the data check finds the copy
      // that saw them (a write that did not name its copy, made.ts).
      if (
        this.#path ||
        this.#data.created.length ||
        Object.keys(this.#data.moved).length ||
        this.#data.arrived?.length
      )
        await this.#write();
    } finally {
      this.#ended();
    }
  }

  /**
   * Marks this copy (a restore's) as holding the start-up changes of `kind` (and of `also`) back for `build`: written
   * with the copy's next write — the restore asks for it before its first one.
   */
  hold(build: string, copy: string, kind: string, also: readonly string[] = []): void {
    this.#data.holds = { build, copy, kind, ...(also.length ? { also: [...also] } : {}) };
  }

  async #write(): Promise<void> {
    const { vault } = this.#app;
    if (!vault.getAbstractFileByPath(BACKUP_DIR)) {
      try {
        await vault.createFolder(BACKUP_DIR);
      } catch {
        // made in parallel by another copy
      }
    }
    const text = backupJson(this.#data);
    if (this.#path) {
      const file = vault.getFileByPath(this.#path);
      if (file) return vault.modify(file, text);
    }
    const name = backupName(this.#data.kind, new Date(this.#data.made), deviceId(this.#app));
    let path = `${BACKUP_DIR}/${name}`;
    for (let n = 2; vault.getAbstractFileByPath(path); n++)
      path = `${BACKUP_DIR}/${name.replace(/\.json$/, ` ${n}.json`)}`;
    await vault.create(path, text);
    this.#path = path;
  }
}

export interface BackupEntry {
  file: TFile;
  backup: BackupFile;
  /** Paths this copy names that «Restore» may not touch (core `unsafePaths`): such a copy is not restored at all. */
  refused: string[];
  agent?: AgentHead;
}

/** A copy that names a path «Restore» may not touch: nothing of it is restored. */
export class BackupRefused extends Error {
  readonly paths: string[];
  constructor(paths: string[]) {
    super(`Buba: the copy names files outside the bases data: ${paths.slice(0, 5).join(', ')}`);
    this.name = 'BackupRefused';
    this.paths = paths;
  }
}

export interface RestoreResult {
  written: number;
  trashed: number;
  /** Files moved back to their place. */
  moved: number;
  /** Files changed since the change: left as they are. */
  later: string[];
  /** Row notes edited since: the properties the change touched taken back, the rest left (recheck 03.11, r3). */
  partly: string[];
  /*                                                                                                        */
  arrived: string[];
  /** Bases the change made, kept with what was added to them since (Notion transfer review, S2-1). */
  keptBases: NonNullable<RestorePlan['keptBases']>;
  /** The copy of the files as they were just before the restore. */
  before: string | null;
}

/** The restore window's words on the bases a restore keeps (core/bases/restore-text.ts). */
export { keptBasesNote } from '../../core/bases/restore-text.ts';

/** The module's copies: started by the changes, listed and restored by the command (bases/backup-ui.ts). */
export class Backups {
  readonly app: App;
  readonly build: string;

  /** The pauses the copies in the vault hold: copy path → the build and kinds held back (read by `list`). */
  #marks = new Map<string, BackupHold>();
  /** Windows of the restore command open now: no copy goes to the trash meanwhile. */
  #leases = 0;
  #pruning = false;
  #rescan: Promise<void> = Promise.resolve();
  #rescanQueued = false;
  /** This device's copies not finished yet: their writes as they run are not read back. */
  readonly #running = new Set<Backup>();
  readonly #agent: AgentBackups;
  /** The fresh per-file snapshot that selected a full restore, never a promise to overwrite a later arrival. */
  readonly #expected = new WeakMap<RestorePlan, ReadonlyMap<string, string | null>>();
  readonly #expectedFiles = new WeakMap<RestorePlan, ReadonlyMap<string, TFile | null>>();

  constructor(app: App, build: string) {
    this.app = app;
    this.build = build;
    this.#agent = AgentBackups.of(app);
  }

  /* 
                                                                                                               
                                                                                           
   */
  writing: ((paths: readonly string[]) => void) | null = null;

  /* 
                                                                                                                       
                                                   
   */
  readOnly: (baseId: string) => boolean = () => false;

  /* 
                                                                                                                      
                                                                                                                        
                                                                                                                    
                                                                                                                   
   */
  held(kind?: string): boolean {
    const local = localKinds(this.app.loadLocalStorage(HOLD_KEY), this.build);
    if (!local || (local.length && (kind === undefined || local.includes(kind)))) return true;
    for (const hold of this.#marks.values())
      if (hold.build === this.build && (kind === undefined || holdsKind(hold, kind))) return true;
    return false;
  }

  /** What is held back now, in words for the notice at start; `null` — nothing. */
  heldNote(): string | null {
    if (!this.held()) return null;
    const local = localKinds(this.app.loadLocalStorage(HOLD_KEY), this.build);
    const kinds = new Set(local ?? []);
    let all = !local;
    for (const hold of this.#marks.values()) {
      if (hold.build !== this.build) continue;
      if (!hold.kind) all = true;
      else for (const k of [hold.kind, ...(hold.also ?? [])]) kinds.add(k);
    }
    return t('movesHeldKinds', { what: holdWhat(all ? null : [...kinds]) });
  }

  /**
   * The kinds a restore of `entry` holds back, as `plan` says it goes: its own kind; a «Repeat» move whose templates
   * the restore leaves (made by a write that did not name its copy, or edited since) also holds the rows of repeating
   * templates, or those templates would go on making the rows the restore took back. `[]` — not a start-up change.
   */
  holdKinds(entry: BackupEntry, plan: RestorePlan): string[] {
    const kind = entry.backup.kind;
    if (!START_KINDS.has(kind)) return [];
    const left = [...(plan.arrived ?? []), ...plan.later];
    return kind === 'repeat' && left.some((p) => p.includes('/templates/')) ? [kind, 'schedule'] : [kind];
  }

  /** The restore window's words on what a restore of `entry` holds back (`plan` — as it goes); `null` — nothing. */
  holdNote(entry: BackupEntry, plan: RestorePlan): string | null {
    const kinds = this.holdKinds(entry, plan);
    return kinds.length ? t('restoreHoldKind', { what: holdWhat(kinds) }) : null;
  }

  /** The copies read once, so `held` knows the pauses other devices left in the vault. */
  async ready(): Promise<void> {
    await this.#legacyList().catch((error: unknown) => console.error('Buba: copies not read', error));
  }

  /**
   * Reads the copies again whenever one comes, changes or goes (Sync brings another device's restore): `held`
   * follows at once, without a restart.
   */
  watch(register: (ref: EventRef) => void): void {
    const mine = (f: TAbstractFile, old?: string) =>
      f.path.startsWith(`${BACKUP_DIR}/`) || !!old?.startsWith(`${BACKUP_DIR}/`);
    const again = (f: TAbstractFile, old?: unknown) => {
      if (!mine(f, typeof old === 'string' ? old : undefined) || this.#rescanQueued) return;
      for (const b of this.#running) if (b.path === f.path) return;
      // A burst (Sync brings many copies) is read once.
      this.#rescanQueued = true;
      this.#rescan = this.#rescan.then(() => {
        this.#rescanQueued = false;
        return this.ready();
      });
    };
    const { vault } = this.app;
    register(vault.on('create', again));
    register(vault.on('modify', again));
    register(vault.on('delete', again));
    register(vault.on('rename', again));
  }

  /** While the returned function is not called, no copy goes to the trash (the restore window is open). */
  use(): () => void {
    this.#leases++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#leases--;
    };
  }

  /**
   * Old copies to Obsidian's trash, as the module trashes rows (`fileManager.trashFile`): every copy made in the last
   * 30 days stays and, beyond that, the 20 newest (core `prunable`). Nothing while the start-up changes are held,
   * while the restore window is open or another prune runs. Returns the paths trashed.
   */
  async prune(now = new Date()): Promise<string[]> {
    if (this.#pruning || this.#leases || this.held()) return [];
    this.#pruning = true;
    const out: string[] = [];
    try {
      const entries = await this.#legacyList();
      const doomed = prunable(
        entries.map((e) => ({ path: e.file.path, backup: e.backup })),
        now,
      );
      for (const path of doomed) {
        // Asked again for each: a restore window opened or a pause came meanwhile.
        if (this.#leases || this.held()) break;
        const file = this.app.vault.getFileByPath(path);
        if (!file) continue;
        const entry = entries.find((e) => e.file.path === path)!;
        if (entry.refused.length) continue;
        const candidates = Object.keys(entry.backup.moved).filter((p) => p.startsWith(RESTORE_STAGE));
        if (
          candidates.some((p) => !ownRestoreStage(p)) ||
          (candidates.length &&
            (entry.backup.kind !== 'restore' ||
              candidates.some(
                (p) =>
                  locateAny(entry.backup.moved[p]!)?.kind !== 'row' ||
                  entry.backup.kept[entry.backup.moved[p]!] !== null ||
                  typeof entry.backup.after?.[p] !== 'string',
              )))
        )
          continue;
        const stages = candidates.filter(ownRestoreStage);
        const changedStage = await Promise.all(
          stages.map(async (p) => {
            const stage = this.app.vault.getFileByPath(p);
            return !!stage && textHash(await this.app.vault.read(stage)) !== entry.backup.after?.[p];
          }),
        );
        if (changedStage.some(Boolean)) continue;
        for (const p of stages) {
          const stage = this.app.vault.getFileByPath(p);
          if (stage) await this.app.fileManager.trashFile(stage);
        }
        await this.app.fileManager.trashFile(file);
        out.push(path);
      }
      out.push(...(await this.#agent.prune(now, () => !this.#leases && !this.held())));
    } catch (error) {
      console.error('Buba: old copies not removed', error);
    } finally {
      this.#pruning = false;
    }
    return out;
  }

  /** A copy for a change of `kind`; files that appear in `folders` while it runs are listed as created. */
  start(kind: string, label: string, folders: readonly string[] = []): Backup {
    // Once a copy is written to its end, the old ones may go (the pause and the restore window are asked there).
    const agent = kind === AGENT_TEXT_KIND ? this.#agent : undefined;
    const backup = new Backup(
      this.app,
      newBackup(kind, label, this.build, new Date()),
      folders,
      () => {
        this.#running.delete(backup);
        if (agent) agent.pruneAfterWrite(() => !this.#leases && !this.held());
        else void this.prune();
      },
      agent,
    );
    this.#running.add(backup);
    return backup;
  }

  /** Runs `change` with a copy and ends the copy whatever happens. */
  async around<T>(
    kind: string,
    label: string,
    folders: readonly string[],
    change: (backup: Backup) => Promise<T>,
  ): Promise<T> {
    const backup = this.start(kind, label, folders);
    try {
      return await change(backup);
    } finally {
      await backup.finish();
    }
  }

  /** The copies in the vault, newest first. Agent entries are listed from their manifests alone. */
  async list(): Promise<BackupEntry[]> {
    const out = await this.#legacyList();
    for (const agent of await this.#agent.heads()) {
      const { kind, label, build, made, kept } = agent.manifest;
      const changed = kept.filter((ref) => ref.targetBodyHash !== undefined).map((ref) => ref.path);
      if (!changed.length) continue;
      const backup = { ...newBackup(kind, label, build, new Date(made)), changed, done: true };
      out.push({ file: agent.file, backup, refused: [], agent });
    }
    return out.sort((a, b) => b.backup.made.localeCompare(a.backup.made));
  }

  /** The exact note before an operation. A missing, unreadable or ambiguous copy leaves the page alone. */
  async preimage(path: string, oid: string): Promise<string | null> {
    return (await this.preimages())(path, oid);
  }

  /** Share the manifest scan among the pages of one revert while opening blobs only on demand. */
  async preimages(): Promise<(path: string, oid: string) => Promise<string | null>> {
    const refs = new Map<string, { device: string; ref: AgentTextRef }[]>();
    for (const { device, manifest } of await this.#agent.heads()) {
      for (const ref of manifest.kept) {
        const key = ref.path + '\n' + ref.oid;
        const known = refs.get(key) ?? [];
        known.push({ device, ref });
        refs.set(key, known);
      }
    }
    return (path, oid) => this.#preimage(refs.get(path + '\n' + oid) ?? [], path, oid);
  }

  async #preimage(
    refs: readonly { device: string; ref: AgentTextRef }[],
    path: string,
    oid: string,
  ): Promise<string | null> {
    let text: string | null = null;
    for (const { device, ref } of refs) {
      const found = await this.#agent.text(device, ref).catch(() => null);
      if (found === null || (text !== null && text !== found)) return null;
      text = found;
    }
    if (text !== null) return text;
    // Dev and earlier builds stored full copies here. Only an explicitly named exact operation is eligible.
    const dir = this.app.vault.getAbstractFileByPath(BACKUP_DIR);
    if (!(dir instanceof TFolder)) return null;
    for (const file of dir.children) {
      if (!(file instanceof TFile) || file.extension !== 'json') continue;
      const backup = await this.#read(file).catch(() => null);
      if (backup?.kind !== AGENT_TEXT_KIND || !backup.ops?.[path]?.includes(oid)) continue;
      const before = backup.kept[path];
      if (typeof before !== 'string' || (text !== null && before !== text)) return null;
      text = before;
    }
    return text;
  }

  async #legacyList(): Promise<BackupEntry[]> {
    const dir = this.app.vault.getAbstractFileByPath(BACKUP_DIR);
    if (!(dir instanceof TFolder)) return [];
    const out: BackupEntry[] = [];
    const seen = new Set<string>();
    for (const file of dir.children) {
      if (!(file instanceof TFile) || file.extension !== 'json') continue;
      seen.add(file.path);
      try {
        const backup = await this.#read(file);
        if (backup) out.push({ file, backup, refused: unsafePaths(backup, this.#configDir()) });
      } catch {
        // not a copy, or a copy cut off by an interrupted write: not offered
      }
    }
    for (const path of this.#parsed.keys()) if (!seen.has(path)) this.#parsed.delete(path);
    this.#marks = new Map(
      out.flatMap((e) => (e.backup.holds ? [[e.file.path, e.backup.holds] as const] : [])),
    );
    return out.sort((a, b) => b.backup.made.localeCompare(a.backup.made));
  }

  /** Finished copies read before, by path: one is read again only when its time or size of change differ. */
  readonly #parsed = new Map<string, { mtime: number; size: number; backup: BackupFile }>();

  /* 
                                                                                                                  
                                                                                                         
   */
  async #read(file: TFile): Promise<BackupFile | null> {
    const { mtime, size } = file.stat;
    const known = this.#parsed.get(file.path);
    if (known && mtime > 0 && known.mtime === mtime && known.size === size) return known.backup;
    const backup = parseBackup(JSON.parse(await this.app.vault.read(file)));
    if (backup?.done && backup.kind !== AGENT_TEXT_KIND && mtime > 0)
      this.#parsed.set(file.path, { mtime, size, backup });
    else this.#parsed.delete(file.path);
    return backup;
  }

  /**
   * Puts the files of a copy back as they were: the kept texts written, the files the change made to the trash.
   * The files as they are now are copied first (kind `restore`), so a restore is taken back the same way.
   */
  #heldText(path: string, text?: string): boolean {
    const at = locateAny(path);
    if (!at) return false;
    const formats = RowFormatLatches.of(this.app);
    if (at.kind === 'row' && text !== undefined && formats.see(at.root, at.baseId, rowFormatOfText(text)))
      return true;
    return !formats.beforeCommit() || formats.held(at.root, at.baseId) || this.readOnly(at.baseId);
  }

  async #heldFile(path: string): Promise<boolean> {
    await RowFormatLatches.of(this.app).ready();
    if (this.#heldText(path)) return true;
    if (locateAny(path)?.kind !== 'row') return false;
    const file = this.app.vault.getFileByPath(path);
    return !!file && this.#heldText(path, await this.app.vault.read(file));
  }

  #baseViewSnapshots(paths: readonly string[]): BaseViewSnapshot[] {
    return openBaseViews(this.app, new Set(paths.filter(isBasePath))).map((view) => ({
      view,
      text: view.getViewData(),
    }));
  }

  async #refreshRestoredBase(
    file: TFile,
    path: string,
    restored: string,
    editors: BaseViewSnapshot[],
    before?: Backup,
  ): Promise<void> {
    const { vault } = this.app;
    if ((await vault.read(file)) !== restored || vault.getFileByPath(path) !== file || this.#heldText(path))
      return;
    // A scheduled native save reads the tab's current query. Bring the tabs that still show the old query up
    // to date, leaving any tab edited since the write to its own save.
    const unchanged = editors.filter(({ view, text }) => view.file === file && view.getViewData() === text);
    for (const { view } of unchanged) view.setViewData(restored, false);
    const serialized = unchanged[0]?.view.getViewData();
    if (serialized === undefined || serialized === restored || !sameBaseContent(serialized, restored)) return;

    // A pending native save can reformat the restored YAML. Claim only an equivalent serialization, and only
    // if neither the disk nor any native tab has taken a newer edit. No forced native saves are needed.
    await vault.process(file, (data) => {
      if (
        data !== restored ||
        vault.getFileByPath(path) !== file ||
        this.#heldText(path) ||
        openBaseViews(this.app, new Set([path])).some((view) => view.getViewData() !== serialized)
      )
        return data;
      before?.ownedRestore(path, serialized);
      return serialized;
    });
  }

  async restore(entry: BackupEntry): Promise<RestoreResult> {
    await RowFormatLatches.of(this.app).commitReady();
    if (entry.agent) return this.#restoreAgent(entry.agent);
    const { vault, fileManager } = this.app;
    const plan = await this.plan(entry);
    const expected = this.#expected.get(plan) ?? new Map<string, string | null>();
    const identities = this.#expectedFiles.get(plan) ?? new Map<string, TFile | null>();
    const later = [...plan.later];
    const arrived = plan.arrived ?? [];
    const partial = plan.partial ?? [];
    const keptBases = plan.keptBases ?? [];
    const madeDirs = new Set(madeBaseDirs(entry.backup));
    const keptAfterPlan = new Set<string>();
    const keepBase = (path: string) => {
      const dir = backupSkeletonDir(path);
      if (dir && madeDirs.has(dir)) keptAfterPlan.add(dir);
    };
    if (!plan.write.length && !plan.trash.length && !plan.move.length && !partial.length)
      return { written: 0, trashed: 0, moved: 0, later, partly: [], arrived, keptBases, before: null };
    const release = this.use();
    const before = this.start('restore', entry.file.basename);
    let written = 0;
    let trashed = 0;
    let moved = 0;
    const partly: string[] = [];
    //                                                                                                           
    //                                                                                                               
    //                                                       
    const kinds = this.holdKinds(entry, plan);
    const [kind, ...also] = kinds;
    let hold: BackupHold | null = null;
    if (kind) {
      hold = { build: this.build, copy: entry.file.path, kind, ...(also.length ? { also } : {}) };
      before.hold(this.build, entry.file.path, kind, also);
      const local = localKinds(this.app.loadLocalStorage(HOLD_KEY), this.build);
      if (local)
        this.app.saveLocalStorage(HOLD_KEY, { build: this.build, kinds: [...new Set([...local, ...kinds])] });
    }
    try {
      // A temporary file of the transfer is not copied: it is half-written, and a hidden path in a copy is refused.
      const hidden = plan.trash.filter((path) => partTarget(path));
      await before.keep([
        ...plan.write.map((w) => w.path),
        ...plan.trash.filter((path) => !partTarget(path)),
        ...plan.move.map((m) => m.from),
        ...partial.map((p) => p.path),
      ]);
      before.beginRestoreWrites([
        ...plan.write.map((item) => item.path),
        ...partial.map((item) => item.path),
      ]);
      this.writing?.([
        ...plan.move.map((m) => m.to),
        ...plan.write.map((w) => w.path),
        ...partial.map((p) => p.path),
        ...plan.trash,
      ]);
      // Moved back first: a file written back may be in a folder the change moved.
      for (const { from, to, text } of plan.move) {
        const file = vault.getFileByPath(from);
        if (!file) continue;
        if (vault.getAbstractFileByPath(to)) {
          keepBase(from);
          later.push(to);
          continue;
        }
        if (identities.get(from) !== file) {
          later.push(from);
          continue;
        }
        if ((await this.#heldFile(from)) || this.#heldText(to, text)) {
          later.push(from);
          continue;
        }
        const prior = expected.get(from);
        if (typeof prior !== 'string') {
          later.push(from);
          continue;
        }
        const content = TEXT.has(file.extension) ? prior : null;
        let owned = prior;
        let provenance: RowReceiptRestore | null = null;
        let semantics: MilestoneRestoreAdmission | null = null;
        try {
          if (content !== null) {
            semantics = await prepareMilestoneRestore(this.app, to, content, text ?? content, 'move', from);
            provenance = await prepareRowReceiptRestore(this.app, to, content, text ?? content, from);
          }
        } catch {
          semantics?.close();
          provenance?.close();
          later.push(from);
          continue;
        }
        try {
          // A receipt is valid only in its original identity. Clear it by exact CAS while still there;
          // the restore's durable `before` copy already retains the original bytes for recovery.
          if (content !== null && provenance) {
            const safe = provenance.text(content, content);
            if (safe !== content) {
              let cleared = false;
              await vault.process(file, (data) => {
                if (
                  vault.getFileByPath(from) !== file ||
                  data !== content ||
                  this.#heldText(from, data) ||
                  !provenance!.current()
                )
                  return data;
                cleared = true;
                return safe;
              });
              if (!cleared) {
                later.push(from);
                continue;
              }
              owned = safe;
              provenance.close();
              provenance = await prepareRowReceiptRestore(this.app, to, owned, text ?? owned, from);
            }
          }
          await ensureFolder(this.app, to.split('/').slice(0, -1).join('/'));
          if (
            (await this.#heldFile(from)) ||
            vault.getFileByPath(from) !== file ||
            this.#heldText(to) ||
            (content !== null && (await vault.read(file)) !== owned) ||
            (content === null && (await textsNow(this.app, [from]))[from] !== prior) ||
            (provenance && !provenance.current())
          ) {
            later.push(from);
            continue;
          }
          if (this.#heldText(from) || this.#heldText(to) || vault.getFileByPath(from) !== file) {
            later.push(from);
            continue;
          }
          const editors = this.#baseViewSnapshots([from, to]);
          const targetEditor = editors.some(({ view }) => view.file?.path === to);
          if (vault.getAbstractFileByPath(to) || targetEditor) {
            keepBase(from);
            later.push(to);
            continue;
          }
          if (editedBaseView(editors, content)) {
            keepBase(from);
            later.push(from);
            continue;
          }
          await vault.rename(file, to);
          const there = vault.getFileByPath(to);
          if (!there) {
            later.push(to);
            continue;
          }
          if (content !== null && (await vault.read(there)) !== owned) {
            const returned = await returnMovedRow(this.app, there, from);
            later.push(returned ? from : there.path);
            continue;
          }
          if (there && (text !== undefined || provenance)) {
            let restored = false;
            let editorData: BaseViewSnapshot[] = [];
            let restoredText: string | undefined;
            await vault.process(there, (data) => {
              if (
                vault.getFileByPath(to) !== there ||
                this.#heldText(to, data) ||
                data !== owned ||
                (provenance && !provenance.current())
              )
                return data;
              editorData = this.#baseViewSnapshots([from, to]);
              if (editedBaseView(editorData, data)) return data;
              const next = provenance?.text(data, text ?? owned) ?? text ?? data;
              restored = true;
              if (next !== data) restoredText = next;
              return next;
            });
            if (!restored) later.push(to);
            else if (restoredText !== undefined && editorData.length)
              await this.#refreshRestoredBase(there, to, restoredText, editorData);
          }
          moved++;
        } catch (error) {
          if (!(error instanceof StatusReceiptWriteRefused)) throw error;
          later.push(vault.getFileByPath(to) ? to : from);
          console.error('Buba: moved row not restored', error);
        } finally {
          if (owned !== prior && file.path === from && vault.getFileByPath(from) === file) {
            const oldFormat = rowFormatOfText(prior),
              newFormat = rowFormatOfText(owned);
            if (oldFormat === newFormat) {
              await vault.process(file, (data) =>
                data === owned && !this.#heldText(from, data) && (!provenance || provenance.current())
                  ? prior
                  : data,
              );
            }
          }
          provenance?.close();
          semantics?.close();
        }
      }
      await removeEmptyFolders(
        this.app,
        plan.move.map((m) => m.from),
      );
      for (const { path, text } of plan.write) {
        const file = vault.getFileByPath(path);
        if ((identities.get(path) ?? null) !== file) {
          later.push(path);
          continue;
        }
        if (this.#heldText(path, text)) {
          later.push(path);
          continue;
        }
        let prior = expected.get(path) ?? null,
          target = text;
        if (!file && prior !== null) {
          later.push(path);
          continue;
        }
        let provenance: RowReceiptRestore | null = null;
        let semantics: MilestoneRestoreAdmission | null = null;
        let semanticChanged = false;
        const observe = (result: MilestoneRestoreResult) => {
          if (result.changed && prior !== null) {
            semanticChanged = true;
            before.ownedRestore(path, noteWithProperties(prior, result.after));
          }
        };
        try {
          semantics = await prepareMilestoneRestore(this.app, path, prior, text);
          provenance = await prepareRowReceiptRestore(this.app, path, prior, text);
        } catch {
          semantics?.close();
          provenance?.close();
          later.push(path);
          continue;
        }
        try {
          // Validate provenance before the semantic step; saved receipts never enter the typed writer.
          if (prior !== null && provenance) provenance.text(prior, target);
          const semantic = semantics ? await semantics.restore(observe) : null;
          if (semantic && file && prior !== null) {
            observe(semantic);
            target = semantics!.targetAfter(semantic);
            semantics!.close();
            provenance?.close();
            const actual = await vault.read(file);
            if (
              !sameValue(rowProperties(actual), semantic.after) ||
              splitNote(actual.replace(/^\uFEFF/, '')).body !== splitNote(prior.replace(/^\uFEFF/, '')).body
            ) {
              later.push(path);
              if (semanticChanged) partly.push(path);
              continue;
            }
            prior = actual;
            if (semanticChanged) before.ownedRestore(path, actual);
            semantics = await prepareMilestoneRestore(this.app, path, prior, target);
            provenance = await prepareRowReceiptRestore(this.app, path, prior, target);
          }
          if (file) {
            let editorData: BaseViewSnapshot[] = [];
            let restoredText: string | undefined;
            let allowed = false;
            await vault.process(file, (data) => {
              if (
                vault.getFileByPath(path) !== file ||
                this.#heldText(path, data) ||
                data !== prior ||
                (provenance && !provenance.current()) ||
                (semantics && !semantics.current())
              )
                return data;
              editorData = this.#baseViewSnapshots([path]);
              if (editedBaseView(editorData, data)) return data;
              const receipt = provenance?.text(data, target) ?? target;
              const restored = semantics?.text(data, receipt) ?? receipt;
              allowed = true;
              if (restored !== data) restoredText = restored;
              before.ownedRestore(path, restored);
              return restored;
            });
            if (!allowed) {
              later.push(path);
              if (semanticChanged) partly.push(path);
              continue;
            }
            if (restoredText === undefined && !semanticChanged) continue;
            if (restoredText !== undefined && editorData.length)
              await this.#refreshRestoredBase(file, path, restoredText, editorData, before);
          } else {
            await ensureFolder(this.app, path.split('/').slice(0, -1).join('/'));
            if (this.#heldText(path)) {
              later.push(path);
              continue;
            }
            const restored = provenance?.text(null, text) ?? text;
            if (
              (provenance && !provenance.current()) ||
              editedBaseView(this.#baseViewSnapshots([path]), null)
            ) {
              later.push(path);
              continue;
            }
            try {
              await vault.create(path, restored);
              before.ownedRestore(path, restored);
            } catch (error) {
              if (vault.getAbstractFileByPath(path)) {
                later.push(path);
                continue;
              }
              throw error;
            }
          }
          written++;
        } catch (error) {
          if (
            !(error instanceof StatusReceiptWriteRefused) &&
            !(error instanceof MilestoneRestoreAppliedError)
          )
            throw error;
          if (error instanceof MilestoneRestoreAppliedError) observe(error.applied);
          if (semanticChanged) partly.push(path);
          // A protected source changed or cannot be interpreted; the native callback committed no values.
          later.push(path);
          console.error(`Buba: ${path} not restored`, error);
        } finally {
          provenance?.close();
          semantics?.close();
        }
      }
      // Check view files before the rest of their base, so a late open edit can still retain its schema.
      for (const path of [
        ...plan.trash.filter(isBasePath),
        ...plan.trash.filter((path) => !isBasePath(path)),
      ]) {
        if (partTarget(path)) continue;
        const dir = backupSkeletonDir(path);
        if (dir && keptAfterPlan.has(dir)) {
          later.push(path);
          continue;
        }
        if (await this.#heldFile(path)) {
          later.push(path);
          continue;
        }
        const file = vault.getFileByPath(path);
        if ((identities.get(path) ?? null) !== file) {
          later.push(path);
          continue;
        }
        if (file) {
          const current = (await textsNow(this.app, [path]))[path];
          if (
            vault.getFileByPath(path) !== file ||
            current !== expected.get(path) ||
            this.#heldText(path, current ?? undefined)
          ) {
            later.push(path);
            continue;
          }
          if (editedBaseView(this.#baseViewSnapshots([path]), current ?? null)) {
            keepBase(path);
            later.push(path);
            continue;
          }
          const fm = current !== null && current !== undefined ? rowProperties(current) : null;
          const format = fm ? rowFormat(fm) : null;
          if (
            locateAny(path)?.kind === 'row' &&
            fm &&
            (Object.hasOwn(fm, STATUS_RECEIPT_KEY) || (typeof format === 'number' && format >= 3))
          ) {
            let semantics: MilestoneRestoreAdmission | null = null;
            try {
              semantics = await prepareMilestoneRestore(this.app, path, current!, current!, 'trash');
            } catch {
              later.push(path);
              continue;
            }
            try {
              const stage = `${RESTORE_STAGE}${newId()}.json`;
              await ensureFolder(this.app, RESTORE_STAGE.slice(0, -1));
              await before.recoverableMove(path, stage, current!);
              if (
                (await vault.read(file)) !== current ||
                vault.getFileByPath(path) !== file ||
                this.#heldText(path, current) ||
                (semantics && !semantics.current())
              ) {
                await before.disown(path, stage);
                later.push(path);
                continue;
              }
              await vault.rename(file, stage);
              const stagedFile = vault.getFileByPath(stage);
              if (!stagedFile) {
                later.push(stage);
                continue;
              }
              const staged = await vault.read(stagedFile);
              if (staged !== current || this.#heldText(path, staged)) {
                const returned = await returnMovedRow(this.app, stagedFile, path);
                if (returned) {
                  await before.disown(path, stage);
                }
                later.push(returned ? path : stagedFile.path);
                continue;
              }
              // This own stage is the recoverable deletion. Never pass late owner bytes to system trash here.
            } finally {
              semantics?.close();
            }
          } else await fileManager.trashFile(file);
        }
        trashed++;
      }
      for (const path of hidden) {
        if (this.#heldText(path)) later.push(path);
        else if (await trashHidden(this.app, path)) trashed++;
      }
      // Row notes edited since: only the properties the change touched that still hold what it left.
      for (const { path, keys } of partial) {
        const changes = entry.backup.props?.[path];
        const file = vault.getFileByPath(path);
        if (identities.get(path) !== file) {
          later.push(path);
          continue;
        }
        const data = file && changes ? await vault.read(file) : null;
        const fm = data !== null && !this.#heldText(path, data) ? frontmatterOf(data) : null;
        const still = fm && changes ? restorableKeys(changes, fm) : [];
        const take = keys.filter(
          (k) => k !== ROW_FORMAT_KEY && k !== STATUS_RECEIPT_KEY && still.includes(k),
        );
        if (!file || !changes || !take.length) {
          later.push(path);
          continue;
        }
        let n = 0,
          residualConflict = false;
        let provenance: RowReceiptRestore | null = null;
        let semantics: MilestoneRestoreAdmission | null = null;
        let semanticChanged = false;
        let planned: string | undefined;
        const observe = (result: MilestoneRestoreResult) => {
          if (result.changed && planned !== undefined) {
            semanticChanged = true;
            before.ownedRestore(path, noteWithProperties(planned, result.after));
          }
        };
        try {
          const originalPlan = expected.get(path);
          if (typeof originalPlan !== 'string') throw new StatusReceiptWriteRefused();
          planned = originalPlan;
          if (typeof planned !== 'string') throw new StatusReceiptWriteRefused();
          const saved = entry.backup.kept[path];
          if (typeof saved === 'string' && this.#heldText(path, saved)) throw new StatusReceiptWriteRefused();
          const proposed = rowProperties(planned);
          if (!proposed) throw new StatusReceiptWriteRefused();
          restoreProps(proposed, changes, take);
          let target = noteWithProperties(planned, proposed);
          semantics = await prepareMilestoneRestore(
            this.app,
            path,
            planned,
            target,
            'write',
            path,
            typeof saved === 'string' ? saved : target,
          );
          provenance = await prepareRowReceiptRestore(this.app, path, planned, target);
          provenance?.text(planned, target);
          const semantic = semantics ? await semantics.restore(observe) : null;
          let remaining = take;
          if (semantic) {
            observe(semantic);
            const semanticKeys = semantics!.semanticKeys;
            remaining = take.filter((key) => !semanticKeys.includes(key));
            target = semantics!.targetAfter(semantic);
            semantics!.close();
            provenance?.close();
            const actual = await vault.read(file);
            if (
              !sameValue(rowProperties(actual), semantic.after) ||
              splitNote(actual.replace(/^\uFEFF/, '')).body !== splitNote(planned.replace(/^\uFEFF/, '')).body
            )
              throw new StatusReceiptWriteRefused();
            planned = actual;
            if (semanticChanged) before.ownedRestore(path, actual);
            semantics = await prepareMilestoneRestore(this.app, path, planned, target);
            provenance = await prepareRowReceiptRestore(this.app, path, planned, target);
          }
          if (!remaining.length) {
            if (semanticChanged) n = 1;
          } else
            await fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
              const at = locateAny(path);
              if (at?.kind === 'row' && RowFormatLatches.of(this.app).see(at.root, at.baseId, rowFormat(fm)))
                return;
              if (
                vault.getFileByPath(path) !== file ||
                this.#heldText(path) ||
                (provenance && !provenance.current()) ||
                (semantics && !semantics.propertiesCurrent(fm)) ||
                (typeof rowFormat(fm) === 'number' && Number(rowFormat(fm)) >= 4 && !semantics)
              )
                return;
              const next = { ...fm };
              const count = restoreProps(next, changes, remaining);
              if (count < remaining.length) residualConflict = true;
              if (!count) return;
              const receipt = provenance?.apply(fm, next) ?? next;
              const restored = semantics?.apply(fm, receipt) ?? receipt;
              before.ownedRestoreProps(path, fm, restored);
              for (const key of Object.keys(fm)) if (!Object.hasOwn(restored, key)) delete fm[key];
              Object.assign(fm, restored);
              n = count;
            });
        } catch (error) {
          if (error instanceof MilestoneRestoreAppliedError) observe(error.applied);
          n = semanticChanged ? 1 : 0;
          if (semanticChanged) later.push(path);
          console.error(`Buba: properties of ${path} not restored`, error);
        } finally {
          provenance?.close();
          semantics?.close();
        }
        if ((semanticChanged && !n) || (residualConflict && n)) later.push(path);
        (n || semanticChanged ? partly : later).push(path);
      }
    } finally {
      if (hold && before.path) this.#marks.set(before.path, hold);
      await before.finish();
      release();
    }
    return { written, trashed, moved, later: later.sort(), partly, arrived, keptBases, before: before.path };
  }

  async #agentPlan(head: AgentHead): Promise<{ plan: RestorePlan; expected: Map<string, string> }> {
    const { device, manifest } = await this.#agent.reread(head);
    const plan: RestorePlan = { write: [], trash: [], later: [], move: [], blind: false };
    const expected = new Map<string, string>();
    for (const ref of manifest.kept) {
      if (!ref.targetBodyHash) continue;
      const file = this.app.vault.getFileByPath(ref.path);
      const base = locate(ref.path);
      if (!file || !base || this.readOnly(base.baseId)) {
        plan.later.push(ref.path);
        continue;
      }
      // Reject the whole restore if any eligible preimage is unavailable, before changing any note.
      const before = splitNote(await this.#agent.text(device, ref)).body;
      const data = await this.app.vault.read(file);
      if (this.#heldText(ref.path, data)) {
        plan.later.push(ref.path);
        continue;
      }
      const note = splitNote(data);
      if (before === note.body) continue;
      if ((await sha256Hex(note.body)) !== ref.targetBodyHash) {
        plan.later.push(ref.path);
        continue;
      }
      plan.write.push({ path: ref.path, text: note.front + before });
      expected.set(ref.path, note.body);
    }
    return { plan, expected };
  }

  async #restoreAgent(head: AgentHead): Promise<RestoreResult> {
    const release = this.use();
    const result: RestoreResult = {
      written: 0,
      trashed: 0,
      moved: 0,
      later: [],
      partly: [],
      arrived: [],
      keptBases: [],
      before: null,
    };
    try {
      const { plan, expected } = await this.#agentPlan(head);
      result.later = plan.later;
      if (!plan.write.length) return result;
      const undo = this.start('restore', head.file.basename);
      try {
        await undo.keep(plan.write.map((item) => item.path));
        undo.beginRestoreWrites(plan.write.map((item) => item.path));
        this.writing?.(plan.write.map((item) => item.path));
        for (const item of plan.write) {
          const file = this.app.vault.getFileByPath(item.path);
          const base = locate(item.path);
          let changed = false;
          if (file && base && !this.readOnly(base.baseId)) {
            const body = splitNote(item.text).body;
            let semantics: MilestoneRestoreAdmission | null = null;
            try {
              const fresh = await this.app.vault.read(file);
              semantics = await prepareMilestoneRestore(
                this.app,
                item.path,
                fresh,
                splitNote(fresh).front + body,
              );
              await this.app.vault.process(file, (data) => {
                if (
                  this.app.vault.getFileByPath(item.path) !== file ||
                  this.#heldText(item.path, data) ||
                  (semantics && !semantics.current()) ||
                  (typeof rowFormat(rowProperties(data)) === 'number' &&
                    Number(rowFormat(rowProperties(data))) >= 4 &&
                    !semantics)
                )
                  return data;
                const note = splitNote(data);
                if (note.body !== expected.get(item.path)) return data;
                const next = semantics?.text(data, note.front + body) ?? note.front + body;
                undo.ownedRestoreBody(item.path, body);
                changed = true;
                return next;
              });
            } catch (error) {
              if (!(error instanceof StatusReceiptWriteRefused)) throw error;
            } finally {
              semantics?.close();
            }
          }
          if (changed) result.written++;
          else result.later.push(item.path);
        }
      } finally {
        await undo.finish();
      }
      result.before = undo.path;
      return result;
    } finally {
      release();
    }
  }

  /**
   * What a restore of `entry` does now: read before the confirmation and again by the restore itself. A copy naming a
   * path it may not touch is refused whole (checked again here: the file may have changed since the list).
   */
  async plan(entry: BackupEntry): Promise<RestorePlan> {
    await RowFormatLatches.of(this.app).commitReady();
    if (entry.agent) return (await this.#agentPlan(entry.agent)).plan;
    const refused = unsafePaths(entry.backup, this.#configDir());
    if (refused.length) throw new BackupRefused(refused);
    const paths = backupPaths(entry.backup);
    const identities = new Map<string, TFile | null>();
    const current = await textsNow(this.app, paths, identities);
    for (const [path, text] of Object.entries(current)) if (text !== null) this.#heldText(path, text);
    await RowFormatLatches.of(this.app).ready();
    // Compare all affected native view buffers without saving them. The planner must know which files stay
    // before it decides whether to retain the structure of any base the change created.
    const edited = new Set<string>();
    for (const editor of this.#baseViewSnapshots(paths)) {
      const path = editor.view.file!.path;
      if (editedBaseView([editor], current[path] ?? null)) edited.add(path);
    }
    const plan = leaveReadOnly(
      restorePlan(
        entry.backup,
        current,
        frontmatterOf,
        await filesIn(this.app, madeBaseDirs(entry.backup), entry.backup.done ? [] : entry.backup.created),
        await commentedSince(this.app, entry.backup),
        edited,
      ),
      (baseId) => this.readOnly(baseId) || RowFormatLatches.of(this.app).held(BASES_DIR, baseId),
    );
    for (const [stage, original] of Object.entries(entry.backup.moved))
      if (ownRestoreStage(stage) && current[stage] !== null && plan.later.includes(original))
        plan.later = [...new Set([...plan.later, stage])].sort();
    this.#expected.set(plan, new Map(Object.entries(current)));
    this.#expectedFiles.set(plan, identities);
    return plan;
  }

  #configDir(): string {
    // A hidden part of a path is refused anyway, so Obsidian's default settings folder is covered without it.
    return (this.app.vault as { configDir?: string }).configDir ?? '';
  }
}

/**
 * A note's properties from its text, as Obsidian reads them: `{}` — the note has none; `null` — they cannot be read
 * (broken YAML, not a map): then no property of the note is taken back, it is only named.
 */
function frontmatterOf(text: string): Record<string, unknown> | null {
  try {
    const info = getFrontMatterInfo(text);
    if (!info) return null;
    if (!info.exists) return {};
    const yaml: unknown = parseYaml(info.frontmatter);
    if (yaml === null || yaml === undefined) return {};
    return typeof yaml === 'object' && !Array.isArray(yaml) ? (yaml as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The texts of `paths` now: a text file's text; for another file its size and time (`bin:<size>:<mtime>`), so one
 * replaced since is told from the one the change left (recheck of 03.11, r5 — every picture hashed as `''`);
 * `null` — not there.
 */
async function textsNow(
  app: App,
  paths: Iterable<string>,
  identities?: Map<string, TFile | null>,
): Promise<Record<string, string | null>> {
  const now: Record<string, string | null> = {};
  for (const path of paths) {
    if (path in now) continue;
    const file = app.vault.getAbstractFileByPath(path);
    identities?.set(path, file instanceof TFile ? file : null);
    now[path] =
      file instanceof TFile
        ? TEXT.has(file.extension)
          ? await app.vault.read(file)
          : `bin:${file.stat.size}:${file.stat.mtime}`
        : null;
  }
  return now;
}

/* 
                                                                                                                      
                                                                                                               
 */
async function commentedSince(app: App, b: BackupFile): Promise<string[]> {
  const made = new Set([...b.created, ...Object.keys(b.kept).filter((p) => b.kept[p] === null)]);
  if (!made.size) return [];
  const root = app.vault.getAbstractFileByPath(JOURNAL_DIR);
  if (!(root instanceof TFolder)) return [];
  const out = new Set<string>();
  for (const file of root.children) {
    if (!(file instanceof TFile) || file.extension !== 'jsonl') continue;
    let text = '';
    try {
      text = await app.vault.cachedRead(file);
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as { at?: unknown; path?: unknown };
        if (
          typeof entry.path === 'string' &&
          made.has(entry.path) &&
          typeof entry.at === 'string' &&
          entry.at > b.made
        )
          out.add(entry.path);
      } catch {
        // a broken line names nothing
      }
    }
  }
  return [...out].sort();
}

/* 
                                                                                                                    
                                                                                                                      
                                                                                                                       
                                                                                                     
 */
async function filesIn(app: App, dirs: readonly string[], made: readonly string[] = []): Promise<string[]> {
  const out = new Set<string>();
  const walk = (f: TAbstractFile | null) => {
    if (f instanceof TFolder) for (const child of f.children) walk(child);
    else if (f instanceof TFile) out.add(f.path);
  };
  for (const dir of dirs) walk(app.vault.getAbstractFileByPath(dir));
  const adapter = app.vault.adapter as Partial<Pick<App['vault']['adapter'], 'list'>>;
  if (adapter.list) {
    const list = adapter.list.bind(app.vault.adapter);
    const disk = async (dir: string): Promise<void> => {
      let listed: { files: string[]; folders: string[] };
      try {
        listed = await list(dir);
      } catch {
        return;
      }
      for (const file of listed.files) if (partTarget(file)) out.add(file);
      for (const folder of listed.folders) await disk(folder);
    };
    for (const dir of dirs) await disk(dir);
    // An interrupted copy's own temp files beside the files it was to make, in a folder that was there before (a row
    // added to a base an earlier run made, fifth round, M4): the folders of those files, one level each.
    const targets = new Set(made);
    const inMade = (path: string) => dirs.some((dir) => path.startsWith(`${dir}/`));
    for (const dir of new Set(
      made.filter((path) => !inMade(path)).map((path) => path.slice(0, path.lastIndexOf('/'))),
    ))
      try {
        for (const file of (await list(dir)).files) {
          const target = partTarget(file);
          if (target && targets.has(target)) out.add(file);
        }
      } catch {
        // a folder that is not there holds nothing
      }
  }
  return [...out].sort();
}

/** A temporary file of the transfer to the trash by the disk: Obsidian's index does not have it. */
async function trashHidden(app: App, path: string): Promise<boolean> {
  const adapter = app.vault.adapter as Partial<
    Pick<App['vault']['adapter'], 'exists' | 'trashSystem' | 'trashLocal'>
  >;
  if (!adapter.exists || !(await adapter.exists.call(app.vault.adapter, path))) return false;
  if (adapter.trashSystem && (await adapter.trashSystem.call(app.vault.adapter, path))) return true;
  if (!adapter.trashLocal) return false;
  await adapter.trashLocal.call(app.vault.adapter, path);
  return true;
}

/**
 * The folders the files of `paths` were moved out of, removed while empty, up to the module's data folder: a base
 * folder a repair renamed is not left behind empty. Only empty folders, so nothing in them is lost.
 */
async function removeEmptyFolders(app: App, paths: readonly string[]): Promise<void> {
  const dirs = new Set<string>();
  const parent = (path: string) => path.split('/').slice(0, -1).join('/');
  for (const path of paths)
    for (let dir = parent(path); dir.startsWith(`${BASES_DIR}/`); dir = parent(dir)) dirs.add(dir);
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    const folder = app.vault.getAbstractFileByPath(dir);
    if (!(folder instanceof TFolder) || folder.children.length) continue;
    await removeEmptyFolder(app.vault.adapter, dir);
  }
}

async function ensureFolder(app: App, path: string): Promise<void> {
  let current = '';
  for (const part of normalizePath(path).split('/')) {
    current = current ? `${current}/${part}` : part;
    if (app.vault.getAbstractFileByPath(current)) continue;
    try {
      await app.vault.createFolder(current);
    } catch {
      // made in parallel
    }
  }
}

/** Every text file of a base: `base.json`, `schema/`, its `.base` files, rows, templates, rows set aside. */
export function baseTexts(app: App, baseId: string, root: string = BASES_DIR): string[] {
  const { dir, files } = basePaths(baseId, root);
  const out: string[] = [];
  const walk = (f: TAbstractFile | null) => {
    if (f instanceof TFolder) {
      if (f.path === files) return;
      for (const child of f.children) walk(child);
    } else if (f instanceof TFile && TEXT.has(f.extension)) out.push(f.path);
  };
  walk(app.vault.getAbstractFileByPath(dir));
  return out.sort();
}

/** A base's texts and the `.base` files elsewhere that show its rows (views placed on pages, row page tabs). */
export async function baseAndViews(app: App, baseId: string, root: string = BASES_DIR): Promise<string[]> {
  return [...baseTexts(app, baseId, root), ...(await filesShowing(app, baseId, root)).map((f) => f.path)];
}
