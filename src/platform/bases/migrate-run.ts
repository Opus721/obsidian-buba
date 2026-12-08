// Runs the prototype migration (src/core/bases/migrate.ts) on the vault: reads `__buba-bases/` and every
// `.base` file pointing at it, then applies the plan one operation at a time. Copies never overwrite a file
// already there, so a run stopped half way continues where it stopped; the prototype folder is never
// changed. The log goes to the console for developers and agents.
import { cleanCache, withTimeout } from './environment.ts';
import { getFrontMatterInfo, parseYaml, stringifyYaml, TFile, TFolder, type App } from 'obsidian';
import {
  baseFileFolders,
  planMigration,
  type MigrationBase,
  type MigrationOp,
  type ProtoBaseFile,
  type ProtoFile,
  type ProtoRow,
} from '../../core/bases/migrate.ts';
import { BASES_DIR, PROTOTYPE_DIR } from '../../core/bases/paths.ts';
import type { Frontmatter } from '../../core/bases/row.ts';
import type { Backup } from './backup.ts';
import { NewerBase, type BasesStore } from './store.ts';
import { madeByBuba } from './made.ts';

/** Whether there is a prototype folder at all: the cheap check before reading anything. */
export function hasPrototype(app: App): boolean {
  return app.vault.getAbstractFileByPath(PROTOTYPE_DIR) instanceof TFolder;
}

function allFiles(folder: TFolder): TFile[] {
  const out: TFile[] = [];
  for (const child of folder.children) {
    if (child instanceof TFile) out.push(child);
    else if (child instanceof TFolder) out.push(...allFiles(child));
  }
  return out;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/* 
                                                                                                                 
                                                                                                                    
                                                                                                 
                                                                                            
 */
function movedFolder(app: App, folder: string): TFolder | null {
  const name = folder.slice(PROTOTYPE_DIR.length + 1);
  const skip = [`${PROTOTYPE_DIR}/`, `${BASES_DIR.split('/')[0]}/`, `${app.vault.configDir}/`];
  const found = app.vault
    .getAllLoadedFiles()
    .filter(
      (f): f is TFolder =>
        f instanceof TFolder && f.name === name && !skip.some((s) => `${f.path}/`.startsWith(s)),
    );
  if (found.length !== 1) return null;
  const dir = found[0]!;
  return dir.children.some((f) => f instanceof TFile && f.extension === 'md') ? dir : null;
}

async function readInput(app: App, store: BasesStore) {
  const baseFiles: ProtoBaseFile[] = [];
  for (const file of app.vault.getFiles()) {
    if (file.extension !== 'base') continue;
    const text = await app.vault.cachedRead(file);
    if (!text.includes(PROTOTYPE_DIR)) continue;
    try {
      const yaml = asObject(parseYaml(text));
      if (baseFileFolders(yaml).length) baseFiles.push({ path: file.path, yaml });
    } catch (error) {
      console.error(`Buba: ${file.path} is not YAML, not migrated`, error);
    }
  }
  const named = new Set(baseFiles.flatMap((b) => baseFileFolders(b.yaml)));
  const folders: string[] = [];
  const rows: ProtoRow[] = [];
  const files: ProtoFile[] = [];
  /** Where a file of a moved prototype folder really is, by the path the plan knows it under. */
  const real = new Map<string, string>();
  /** The folder each prototype base's rows are really read from (review 5B, R5B-6). */
  const sources = new Map<string, string>();
  const read = async (dir: TFolder, folder: string) => {
    sources.set(folder, dir.path);
    const at = (path: string) => {
      const as = `${folder}${path.slice(dir.path.length)}`;
      if (as !== path) real.set(as, path);
      return as;
    };
    for (const file of allFiles(dir)) {
      if (file.extension === 'md' && file.parent?.path === dir.path) {
        const text = await app.vault.cachedRead(file);
        const info = getFrontMatterInfo(text);
        let frontmatter: Frontmatter = {};
        try {
          frontmatter = info.exists ? asObject(parseYaml(info.frontmatter)) : {};
        } catch (error) {
          console.error(`Buba: frontmatter of ${file.path} not read, values moved as text only`, error);
        }
        rows.push({
          path: at(file.path),
          frontmatter,
          body: text.slice(info.contentStart),
          text,
        });
      } else files.push({ path: at(file.path) });
    }
  };
  const root = app.vault.getAbstractFileByPath(PROTOTYPE_DIR);
  const known = new Set(store.bases().map((b) => b.migratedFrom));
  if (root instanceof TFolder)
    for (const dir of root.children) {
      if (!(dir instanceof TFolder)) continue;
      //                                                                                                       
      const notes = dir.children.some((f) => f instanceof TFile && f.extension === 'md');
      if (!notes && !named.has(dir.path) && !known.has(dir.path)) continue;
      folders.push(dir.path);
      await read(dir, dir.path);
    }
  // A `.base` naming a prototype folder that is gone: its rows are read where they were moved, under the
  // prototype path, so the base gets the same ids as on a device that migrated it before the move.
  for (const folder of [...named].sort()) {
    if (folders.includes(folder)) continue;
    const dir = movedFolder(app, folder);
    if (!dir) continue;
    console.debug(`Buba: prototype base ${folder} is read from ${dir.path}, where its rows were moved`);
    folders.push(folder);
    await read(dir, folder);
  }
  const migrated = store
    .bases()
    .filter((b) => b.migratedFrom)
    .map((b) => ({
      id: b.id,
      migratedFrom: b.migratedFrom!,
      migrating: b.migrating === true,
      ...(b.migrateAgain ? { again: true, info: b } : {}),
      rows: store.rows(b.id).map((f) => ({ title: store.title(f), id: f.basename })),
    }));
  const done = new Set(migrated.filter((m) => !m.migrating && !m.again).map((m) => m.id));
  // Backups of `.base` files a run moved (`<base>/migration/*.base.bak`): the prototype text of each, read for
  // the moved file, which no longer names the prototype once rewritten. The plan uses them only for a base it
  // plans again: a stopped run, or a `base.json` lost.
  const backups: ProtoBaseFile[] = [];
  const all = app.vault.getAbstractFileByPath(BASES_DIR);
  if (all instanceof TFolder)
    for (const dir of all.children) {
      const folder = app.vault.getAbstractFileByPath(`${dir.path}/migration`);
      if (!(folder instanceof TFolder) || done.has(dir.name)) continue;
      for (const file of folder.children) {
        if (!(file instanceof TFile) || !file.name.endsWith('.base.bak')) continue;
        try {
          const yaml = asObject(parseYaml(await app.vault.cachedRead(file)));
          backups.push({ path: `${dir.path}/${file.name.slice(0, -'.bak'.length)}`, yaml });
        } catch (error) {
          console.error(`Buba: backup ${file.path} is not YAML`, error);
        }
      }
    }
  return { input: { folders, rows, files, baseFiles, migrated, backups }, real, sources };
}

async function writeText(
  app: App,
  store: BasesStore,
  path: string,
  text: string,
  backup: Backup | null,
  check: () => void,
  expected?: { file: TFile; text: string } | null,
): Promise<TFile> {
  check();
  if (expected === undefined) {
    const file = app.vault.getAbstractFileByPath(path);
    expected = file instanceof TFile ? { file, text: await app.vault.read(file) } : null;
  }
  await store.ensureFolder(path.split('/').slice(0, -1).join('/'), check);
  check();
  if (expected) {
    const before = expected;
    await app.vault.process(before.file, (current) => {
      check();
      store.refuseRowFormat(before.file, current);
      if (app.vault.getAbstractFileByPath(path) !== before.file || current !== before.text)
        throw new MigrationStopped(path);
      return text;
    });
    return before.file;
  }
  // An absent target is create-only. A file Sync delivered during the wait belongs to its author.
  return madeByBuba(app, await app.vault.create(path, text), backup);
}

/** Notes whose links lead to `path`: a rename of it rewrites them (Obsidian's setting), so they are copied first. */
function linkingTo(app: App, path: string): string[] {
  return Object.entries(app.metadataCache.resolvedLinks ?? {})
    .filter(([, dests]) => dests[path])
    .map(([source]) => source);
}

async function apply(
  app: App,
  store: BasesStore,
  op: MigrationOp,
  real: ReadonlyMap<string, string>,
  backup: Backup | null,
  check: () => void,
): Promise<void> {
  check();
  const parent = (path: string) => path.split('/').slice(0, -1).join('/');
  /** A file that is there is copied before it is written over (the new files are listed by the copy as made). */
  const keepIfThere = async (path: string) => {
    if (backup && app.vault.getAbstractFileByPath(path)) await backup.keep([path]);
  };
  switch (op.kind) {
    case 'folder':
      await store.ensureFolder(op.path, check);
      return;
    case 'copy': {
      if (app.vault.getAbstractFileByPath(op.to)) return;
      const from = app.vault.getAbstractFileByPath(real.get(op.from) ?? op.from);
      if (!(from instanceof TFile)) return;
      await store.ensureFolder(parent(op.to));
      check();
      madeByBuba(app, await app.vault.copy(from, op.to), backup);
      return;
    }
    case 'row': {
      // A row a stopped run finished (it has its id) is kept: it may have been edited since.
      const old = app.vault.getAbstractFileByPath(op.path);
      const expected = old instanceof TFile ? { file: old, text: await app.vault.read(old) } : null;
      if (expected) {
        store.refuseRowFormat(expected.file, expected.text);
        if (/^buba-id:/m.test(expected.text)) return;
      }
      await keepIfThere(op.path);
      const file = await writeText(app, store, op.path, op.text, backup, check, expected);
      // The keys Buba sets open the properties, «Last edited» first, the person's values under them: a key set on a
      // note goes to its end, next to its last value, where Sync's merge of two stamps would reach it (G02 R2).
      await app.fileManager.processFrontMatter(file, (fm: Frontmatter) => {
        check();
        store.refuseRowProperties(file, fm);
        const rest = Object.entries(fm).filter(([key]) => !(key in op.set));
        for (const key of Object.keys(fm)) delete fm[key];
        Object.assign(fm, op.set, Object.fromEntries(rest));
      });
      return;
    }
    case 'text':
      // Schema files a stopped run wrote are kept: options and colours may have been changed since.
      if (!op.overwrite && app.vault.getAbstractFileByPath(op.path)) return;
      await keepIfThere(op.path);
      await writeText(app, store, op.path, op.text, backup, check);
      return;
    case 'base': {
      const from = op.from ? app.vault.getAbstractFileByPath(op.from) : null;
      //                                                                                                            
      //                                                                                                 
      if (backup && from instanceof TFile)
        await backup.keep([from.path, op.to, ...linkingTo(app, from.path)]);
      else await keepIfThere(op.to);
      if (from instanceof TFile && op.backup && !app.vault.getAbstractFileByPath(op.backup))
        await writeText(app, store, op.backup, await app.vault.read(from), backup, check);
      if (from instanceof TFile && op.from !== op.to && !app.vault.getAbstractFileByPath(op.to)) {
        await store.ensureFolder(parent(op.to));
        // The rename updates links, so it waits for Obsidian's clean cache: only once the cache is clean, so a
        // stopped link resolver stops the run here instead of hanging it (review 5, N1).
        if (!(await cleanCache(app, CLEAN_CACHE_MS))) throw new MigrationStopped(op.from ?? op.to);
        check();
        // The name is kept, so `![[Name.base]]` embeds in notes resolve to the moved file.
        await app.fileManager.renameFile(from, op.to);
      }
      // Never over a `.base` already rewritten (views, formulas, labels made since stay) or one of someone else.
      const target = app.vault.getAbstractFileByPath(op.to);
      if (target instanceof TFile && !(await app.vault.read(target)).includes(PROTOTYPE_DIR)) return;
      await writeText(app, store, op.to, stringifyYaml(op.yaml), backup, check);
      return;
    }
  }
}

/**
 * Migrates every prototype base not migrated yet; returns the bases migrated now, each with the folder its rows
 * were really read from (`source`: the prototype folder, or the folder its rows were moved to).
 */
export async function migratePrototype(
  app: App,
  store: BasesStore,
  onStart: (count: number) => void = () => {},
  backup: Backup | null = null,
): Promise<(MigrationBase & { source: string })[]> {
  const { input, real, sources } = await readInput(app, store);
  const planned = planMigration(input);
  // A base a newer Buba wrote meanwhile (a run stopped here, finished and changed there) is that Buba's to finish:
  //                                                                          
  const plan = { ...planned, bases: planned.bases.filter((b) => !store.newer(b.id)) };
  for (const b of planned.bases)
    if (store.newer(b.id)) console.warn(`Buba: prototype base ${b.folder} left to a newer Buba (${b.id})`);
  if (plan.bases.length) onStart(plan.bases.length);
  for (const base of plan.bases) {
    console.debug(
      `Buba: migrating prototype base ${base.folder} → ${base.id}: ${base.rows} rows, ${base.files} files, ${base.fields} fields`,
    );
    for (const op of base.ops) {
      const check = () => {
        if (store.newer(base.id)) throw new NewerBase(store.baseName(base.id));
      };
      check();
      // A step that hangs (a write Obsidian never finishes) stops the run; `base.json` still says `migrating`,
      // so the next start plans the base again and finishes it.
      const done = await withTimeout(
        apply(app, store, op, real, backup, check).then(() => true),
        STEP_MS,
      );
      if (done === null) throw new MigrationStopped('path' in op ? op.path : op.to);
    }
  }
  return plan.bases.map((b) => ({ ...b, source: sources.get(b.folder) ?? b.folder }));
}

/** How long the migration waits for Obsidian to finish indexing before a rename that updates links. */
const CLEAN_CACHE_MS = 120_000;
/** How long one step (a file written, copied or renamed) may take before the run stops. */
const STEP_MS = 60_000;

/** The run stopped on a step that did not finish in time; it resumes at the next start. */
export class MigrationStopped extends Error {
  readonly path: string;
  constructor(path: string) {
    super(`Buba: prototype migration stopped at ${path}; it resumes at the next start`);
    this.name = 'MigrationStopped';
    this.path = path;
  }
}
