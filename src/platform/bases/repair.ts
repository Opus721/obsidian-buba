// Repairs of bases written by earlier builds or by hand, run once at start after the prototype migration
//                                                      
import { baseFileName } from '../../core/bases/new-base.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import { parseYaml, TFile, TFolder, type App, type TAbstractFile } from 'obsidian';
import { createdOf, seedCreated } from '../../core/bases/created.ts';
import { isId, newId } from '../../core/bases/ids.ts';
import { BASES_DIR, basePaths, rowFilesDir, rowPath } from '../../core/bases/paths.ts';
import { CREATED_KEY, type Frontmatter } from '../../core/bases/row.ts';
import { baseTexts, type Backup } from './backup.ts';
import type { BasesStore } from './store.ts';
import { baseJsonCopy } from '../../core/bases/base.ts';

/** A row's frontmatter: the metadata cache's, or read from the note while Obsidian has not indexed it yet. */
async function frontmatterOf(app: App, file: TFile): Promise<Frontmatter> {
  const cached = app.metadataCache.getFileCache(file)?.frontmatter;
  if (cached) return cached;
  const text = await app.vault.cachedRead(file);
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  try {
    const data = parseYaml(m[1]!) as unknown;
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Frontmatter) : {};
  } catch {
    return {};
  }
}

/* 
                                                                                                                         
                                                                                                                    
                                                                                                                  
                                                                           
 */
export async function repairCreated(app: App, store: BasesStore): Promise<void> {
  // Held after a restore of its copy on this device: not made again by this build (recheck of 03.11, r2).
  if (store.backups?.held('created')) return;
  for (const info of store.bases()) {
    if (store.newer(info.id)) continue;
    const file = app.vault.getFileByPath(basePaths(info.id).json);
    let base = false;
    if (file)
      try {
        base = seedCreated(
          (JSON.parse(await app.vault.cachedRead(file)) as { created?: unknown } | null)?.created,
        );
      } catch {
        base = false;
      }
    const rows: TFile[] = [];
    let first: number | null = null;
    for (const row of store.rows(info.id)) {
      const fm = await frontmatterOf(app, row);
      if (seedCreated(fm[CREATED_KEY])) rows.push(row);
      const t = createdOf(fm);
      if (t !== null && (first === null || t < first)) first = t;
    }
    if (store.newer(info.id)) continue;
    if (!base && !rows.length) continue;
    let held = false;
    for (const row of rows) {
      if (!(await store.rowFormatHeld(row))) continue;
      held = true;
      break;
    }
    if (held) continue;
    const next = { ...info };
    if (first !== null) next.created = new Date(first).toISOString();
    else delete next.created;
    const backups = store.backups;
    if (!backups) return;
    try {
      await backups.around('created', t('backupCreated', { base: info.name }), [], async (backup) => {
        await backup.keep([...(base && file ? [file.path] : []), ...rows.map((r) => r.path)]);
        if (base && !store.refusal(info.id, 'structure-write')) await store.saveBase(next);
        for (const row of rows)
          await app.fileManager.processFrontMatter(row, (fm: Frontmatter) => {
            store.refuseRowProperties(row, fm);
            if (seedCreated(fm[CREATED_KEY])) delete fm[CREATED_KEY];
          });
      });
    } catch (error) {
      console.error(`Buba: created time of base ${info.id} not repaired`, error);
    }
  }
}

/** Every id in a text: base, row and field ids are 15 base36 characters. */
const ANY_ID = /\b[0-9a-z]{15}\b/g;

/**
 * A base folder copied by hand (a file manager, a backup put back next to the original): its `base.json` keeps
 * the original's id, so its `.base` filter shows and edits the original's rows (review 4). The copy — the folder
 * whose name is not the id it holds, while a folder of that id exists — gets a fresh base id, its rows fresh row
 * ids, and every text file in it (`base.json`, `.base` files, schema, rows) is rewritten to them; then the
 * folder and its rows are renamed. The original is never touched. Returns the names of the bases repaired.
 */
export async function repairCopiedBases(app: App, store: BasesStore): Promise<string[]> {
  //                                                                                               
  if (store.backups?.held('copies')) return [];
  const root = app.vault.getAbstractFileByPath(BASES_DIR);
  if (!(root instanceof TFolder)) return [];
  const folders = root.children.filter((f): f is TFolder => f instanceof TFolder);
  const names = new Set(folders.map((f) => f.name));
  const out: string[] = [];
  for (const dir of folders) {
    const json = app.vault.getFileByPath(`${dir.path}/base.json`);
    if (!json) continue;
    let held: unknown;
    try {
      held = (JSON.parse(await app.vault.cachedRead(json)) as { id?: unknown }).id;
    } catch {
      continue;
    }
    if (!isId(held) || held === dir.name || !names.has(held)) continue;
    // A copy of a base of a newer Buba, or a copy a newer Buba wrote: its ids are rewritten by that Buba, not this one.
    if (store.newer(held) || store.newer(dir.name)) continue;
    const rows = store.rows(dir.name);
    let newerRow = false;
    for (const row of rows) {
      if (!(await store.rowFormatHeld(row))) continue;
      newerRow = true;
      break;
    }
    if (newerRow) continue;
    const backups = store.backups;
    if (!backups) return out;
    try {
      const copy = await backups.around(
        'copies',
        t('backupCopy', { folder: dir.name }),
        [],
        async (backup) => {
          await backup.keep(baseTexts(app, dir.name));
          return refreshCopy(app, store, dir, held, backup);
        },
      );
      await store.reloadBase(copy.baseId);
      out.push(copy.name);
    } catch (error) {
      console.error(`Buba: copied base folder ${dir.path} not given its own id`, error);
    }
  }
  return out;
}

async function refreshCopy(
  app: App,
  store: BasesStore,
  dir: TFolder,
  oldId: string,
  backup: Backup,
): Promise<{ baseId: string; name: string }> {
  const now = Date.now();
  const baseId = newId(now);
  const ids = new Map<string, string>([[oldId, baseId]]);
  const rowsDir = app.vault.getAbstractFileByPath(`${dir.path}/rows`);
  const rows =
    rowsDir instanceof TFolder ? rowsDir.children.filter((f): f is TFile => f instanceof TFile) : [];
  for (const r of rows) if (isId(r.basename)) ids.set(r.basename, newId(now));
  const swap = (text: string) => text.replace(ANY_ID, (x) => ids.get(x) ?? x);
  // The folder first: from here on nothing in it can be taken for the original.
  const target = basePaths(baseId).dir;
  const source = dir.path;
  backup.watch(target);
  // Every file goes with the folder, the rows' attachments too: the copy records each as moved, so «Restore» moves
  // them back instead of trashing them as made by the repair.
  await app.vault.rename(dir, target);
  backup.movedFolder(source, target);
  const files: TFile[] = [];
  const walk = (f: TAbstractFile | null) => {
    if (f instanceof TFile) files.push(f);
    else if (f instanceof TFolder) f.children.forEach(walk);
  };
  walk(app.vault.getAbstractFileByPath(target));
  let name = '';
  for (const f of files) {
    if (!['md', 'json', 'base'].includes(f.extension)) continue;
    await app.vault.process(f, (text) => {
      store.refuseRowFormat(f, text);
      return swap(text);
    });
    if (f.name === 'base.json')
      try {
        const held = (JSON.parse(await app.vault.read(f)) as { name?: unknown }).name;
        name = typeof held === 'string' ? held : '';
      } catch {
        name = '';
      }
  }
  // The copy is named as «Duplicate» names one, «Name (copy)», so the tree does not show two bases of one name;
  // its `.base` file follows (embeds of the original keep leading to the original). It is no prototype base
  // either: a second `migratedFrom` of one folder would give the migration two bases for it.
  const copyName = name ? t('copyOf', { name }) : '';
  const json = app.vault.getFileByPath(basePaths(baseId).json);
  if (json)
    await app.vault.process(json, (text) => {
      try {
        const next = baseJsonCopy(JSON.parse(text) as Record<string, unknown>);
        if (copyName) next.name = copyName;
        return JSON.stringify(next, null, 2);
      } catch {
        return text;
      }
    });
  if (name) {
    const own = files.find((f) => f.extension === 'base' && f.parent?.path === target);
    const to = `${target}/${baseFileName(copyName, baseId)}`;
    if (own && own.path !== to && !app.vault.getAbstractFileByPath(to)) await app.vault.rename(own, to);
    name = copyName;
  }
  // Rows and their files folders under their new ids.
  for (const [from, to] of ids) {
    if (from === oldId) continue;
    const row = app.vault.getFileByPath(rowPath(baseId, from));
    if (row) await app.vault.rename(row, rowPath(baseId, to));
    const filesDir = app.vault.getAbstractFileByPath(rowFilesDir(baseId, from));
    if (filesDir) {
      await app.vault.rename(filesDir, rowFilesDir(baseId, to));
      backup.movedFolder(rowFilesDir(baseId, from), rowFilesDir(baseId, to));
    }
  }
  return { baseId, name: name || baseId };
}
