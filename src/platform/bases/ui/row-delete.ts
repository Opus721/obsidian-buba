//                                                                                                           
// audit item 5). One row goes at once, with «Undo» in its notice; several ask first, saying where they go, and
// get «Undo» too. A deleted row — its note and its files folder — is first set aside in the base's
// `deleted/<rowId>/` (core/bases/paths.ts `deletedDir`): out of `rows/`, so every view drops it at once. When the
// notice is over and Ctrl+Z can no longer bring it back (its step left the module's undo stack, history.ts), it
// goes on to the trash as the vault's «Deleted files» says (`fileManager.trashFile`, as the row's files always
// went), so «Undo» and Ctrl+Z bring the row back whatever that setting is, even the system trash.
// The moves are `vault.rename`: Obsidian sees them on a computer and a phone alike, links by id keep resolving,
//                                                                                                           
// Rows set aside when Obsidian closes go to the trash at the next start (`sweepDeleted`).
import { Notice, TFile, TFolder, type App, type WorkspaceLeaf } from 'obsidian';
import { trashLine } from '../../../core/actions/trash-text.ts';
import { BASES_DIR, DELETED, basePaths, deletedDir, rowPath } from '../../../core/bases/paths.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Author } from '../row-history.ts';
import type { BasesStore } from '../store.ts';
import { coreSetting } from '../../core-settings.ts';
import { recordFixed } from '../../files/undo.ts';
import { historyOf, undo, type Change } from './history.ts';
import { confirm } from './confirm.ts';
import { showUndoNotice } from '../../undo-notice.ts';
import { baseRefusalAt, newerAt, refuseBaseAt } from '../read-only.ts';
import { RowFormatLatches, rowFormatOfText } from '../row-format.ts';
import {
  clearRestoreConflict,
  prepareRowRestore,
  rememberRowSchema,
  RestoreFieldConflict,
  restoreConflictPath,
} from './row-restore-schema.ts';
import { removeEmptyFolder } from '../empty-folder.ts';
import { checkCanvasFileCards, requireRowFileIndex, requireUnusedRowFiles } from '../row-file-references.ts';
import { returnMovedRow } from '../row-receipt-restore.ts';
import { cleanCache, obsidianIndexing } from '../environment.ts';

/** How long the notice offers «Undo» (Ctrl+Z goes on bringing the rows back, history.ts). */
const UNDO_MS = 10_000;

/** A row set aside: its base and id say where it was and where it waits. */
export interface SetAside {
  baseId: string;
  rowId: string;
  /** The collection root of its module (engine.md E6): absent — Bases'. */
  root?: string;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A folder made if missing; `createFolder` fails on one that is there. */
async function ensureFolder(app: App, path: string): Promise<void> {
  if (app.vault.getAbstractFileByPath(path)) return;
  try {
    await app.vault.createFolder(path);
  } catch (error) {
    if (!app.vault.getAbstractFileByPath(path)) throw error;
  }
}

/** Moves a row and its files folder into `deleted/<rowId>/`; `author` — who deleted it, for the history. */
export async function setAside(app: App, store: BasesStore, row: TFile, author?: Author): Promise<SetAside> {
  const baseId = store.baseIdOf(row.path);
  if (!baseId) throw new Error(`not a row: ${row.path}`);
  //                                                                                          
  store.refuse(baseId, 'row-write');
  await store.refuseMilestoneRemoval(row);
  if (await store.rowFormatHeld(row)) store.refuse(baseId, 'row-write');
  const rowId = row.basename;
  const root = store.root ?? BASES_DIR;
  const dir = deletedDir(baseId, rowId, root);
  const folder = store.filesDir(baseId, row);
  if (app.vault.getAbstractFileByPath(folder)) {
    await checkCanvasFileCards(app, folder, 'delete');
    requireUnusedRowFiles(app, row.path, folder);
  }
  await ensureFolder(app, `${basePaths(baseId, root).dir}/${DELETED}`);
  await ensureFolder(app, dir);
  if (app.vault.getAbstractFileByPath(folder)) await checkCanvasFileCards(app, folder, 'delete');
  await store.rowFormatHeld(row);
  store.refuse(baseId, 'row-write');
  const files = app.vault.getAbstractFileByPath(folder);
  if (files) {
    requireRowFileIndex(app);
    requireUnusedRowFiles(app, row.path, folder);
  }
  // The history's line is `author`'s (a command under its role), whichever store follows the vault.
  const aside = rememberRowSchema(root === BASES_DIR ? { baseId, rowId } : { baseId, rowId, root }, store);
  const from = row.path;
  store.history?.expect(from, author ?? store.author());
  try {
    await app.vault.rename(row, `${dir}/${rowId}.md`);
  } finally {
    store.history?.claim(from);
  }
  if (files) {
    try {
      await checkCanvasFileCards(app, folder, 'delete');
      store.refuse(baseId, 'row-write');
      requireUnusedRowFiles(app, row.path, folder);
      await app.vault.rename(files, `${dir}/files`);
    } catch (error) {
      await returnMovedRow(app, row, from);
      throw error;
    }
  }
  return aside;
}

async function asideHeld(app: App, aside: SetAside, note: TFile | null): Promise<boolean> {
  const root = aside.root ?? BASES_DIR;
  const formats = RowFormatLatches.of(app);
  await formats.ready();
  if (note && formats.see(root, aside.baseId, rowFormatOfText(await app.vault.read(note)))) return true;
  return formats.held(root, aside.baseId) || newerAt(app, basePaths(aside.baseId, root).dir) !== null;
}

/** Brings a row set aside back to `rows/` and its files to `files/`; `false` — its place is taken or it is gone. */
export async function bringBack(app: App, aside: SetAside): Promise<boolean> {
  //                                                                                                        
  if (baseRefusalAt(app, basePaths(aside.baseId, aside.root).dir, 'row-write')) return false;
  const dir = deletedDir(aside.baseId, aside.rowId, aside.root);
  const note = app.vault.getFileByPath(`${dir}/${aside.rowId}.md`);
  const to = rowPath(aside.baseId, aside.rowId, aside.root);
  if (!note || app.vault.getAbstractFileByPath(to)) return false;
  if (await asideHeld(app, aside, note)) return false;
  await ensureFolder(app, basePaths(aside.baseId, aside.root).rows);
  if (await asideHeld(app, aside, note)) return false;
  await prepareRowRestore(app, aside, note);
  await app.vault.rename(note, to);
  const files = app.vault.getAbstractFileByPath(`${dir}/files`);
  const filesTo = `${basePaths(aside.baseId, aside.root).files}/${aside.rowId}`;
  if (files && !app.vault.getAbstractFileByPath(filesTo)) {
    await ensureFolder(app, basePaths(aside.baseId, aside.root).files);
    await app.vault.rename(files, filesTo);
  }
  await clearRestoreConflict(app, dir);
  await removeIfEmpty(app, dir);
  await removeIfEmpty(app, `${basePaths(aside.baseId, aside.root).dir}/${DELETED}`);
  return true;
}

/**
 * An empty folder of the module goes for good: nothing in it to keep, and a trash full of empty `deleted/` folders
 * helps nobody; files go to the trash by `fileManager.trashFile`. Only the verified desktop empty-only operation
 * may remove it; mobile/unknown adapters keep the empty directory instead of risking its contents.
 */
export async function removeIfEmpty(app: App, path: string): Promise<void> {
  const folder = app.vault.getAbstractFileByPath(path);
  if (!(folder instanceof TFolder) || folder.children.length) return;
  await removeEmptyFolder(app.vault.adapter, path);
}

/** The rows set aside go to the trash, as the vault's «Deleted files» says. */
export async function toTrash(app: App, asides: readonly SetAside[]): Promise<void> {
  for (const aside of asides) {
    if (newerAt(app, basePaths(aside.baseId, aside.root).dir) !== null) continue;
    const dir = app.vault.getAbstractFileByPath(deletedDir(aside.baseId, aside.rowId, aside.root));
    if (!dir) continue;
    try {
      const notePath = `${dir.path}/${aside.rowId}.md`;
      const note = app.vault.getFileByPath(notePath);
      // A successful Undo may leave its empty directory on an unverified adapter. Its later arrivals are not deleted
      // rows; neither are legacy file-* containers, whose original attachment path is no longer known at startup.
      if (!note || app.vault.getAbstractFileByPath(restoreConflictPath(dir.path))) continue;
      const filesPath = `${dir.path}/files`;
      if (
        app.vault.getAbstractFileByPath(filesPath) &&
        app.metadataCache &&
        obsidianIndexing(app) &&
        !(await cleanCache(app, 5000))
      )
        continue;
      const originalFolder = `${basePaths(aside.baseId, aside.root).files}/${aside.rowId}`;
      if (app.vault.getAbstractFileByPath(filesPath))
        await checkCanvasFileCards(app, filesPath, 'delete', originalFolder);
      if (await asideHeld(app, aside, note)) continue;
      if (note.path !== notePath || app.vault.getFileByPath(notePath) !== note) continue;
      const files = app.vault.getAbstractFileByPath(filesPath);
      // Only the row's two registered components. Other direct children may have arrived after Undo or through Sync.
      // Attachments first: if their trash fails, keep the pending note so the next sweep can retry the same bundle.
      if (files instanceof TFolder) {
        requireUnusedRowFiles(app, notePath, files.path, originalFolder);
        await app.fileManager.trashFile(files);
      }
      if (note.path === notePath && app.vault.getFileByPath(notePath) === note)
        await app.fileManager.trashFile(note);
      await removeIfEmpty(app, dir.path);
    } catch (error) {
      console.error('Buba: deleted row not moved to the trash', dir.path, error);
    }
    await removeIfEmpty(app, `${basePaths(aside.baseId, aside.root).dir}/${DELETED}`);
  }
}

/**
 * Pending rows from an earlier session (Obsidian closed within «Undo»): to the trash now. A remaining file-*
 * container has no durable identity of its original attachment and stays for manual recovery. `dir` — the module's
 * collection root (engine.md E6): each module sweeps its own, Bases' by default.
 */
export async function sweepDeleted(app: App, dir: string = BASES_DIR): Promise<void> {
  const root = app.vault.getAbstractFileByPath(dir);
  if (!(root instanceof TFolder)) return;
  const asides: SetAside[] = [];
  for (const base of root.children) {
    //                                                                             
    if (!(base instanceof TFolder) || newerAt(app, base.path) !== null) continue;
    const deleted = app.vault.getAbstractFileByPath(`${base.path}/${DELETED}`);
    if (!(deleted instanceof TFolder)) continue;
    for (const item of deleted.children)
      if (item instanceof TFolder && !item.name.startsWith('file-'))
        asides.push(
          dir === BASES_DIR
            ? { baseId: base.name, rowId: item.name }
            : { baseId: base.name, rowId: item.name, root: dir },
        );
  }
  await toTrash(app, asides);
}

/** Deletes the rows: one at once, several after asking; «Undo» in the notice brings them back. */
export function deleteRows(app: App, store: BasesStore, rows: readonly TFile[], after?: () => void): void {
  if (!rows.length) return;
  //                                                                                                      
  if (rows.some((f) => store.newer(store.baseIdOf(f.path) ?? '')))
    return void new Notice(t('newerBaseNotice'));
  if (rows.length === 1) {
    void run(app, store, rows, after);
    return;
  }
  const option = coreSetting(app, 'trashOption');
  confirm(
    app,
    t('deleteRowsTitle', { count: rows.length }),
    [t('deleteRowsText', { count: rows.length }), trashLine(option).text],
    t('deleteRowsButton'),
    () => void run(app, store, rows, after),
  );
}

async function run(app: App, store: BasesStore, rows: readonly TFile[], after?: () => void): Promise<void> {
  const title = rows.length === 1 ? store.title(rows[0]!) || t('untitled') : '';
  // Tabs showing a deleted row close, as Obsidian closes the tab of a deleted note; «Undo» does not reopen them.
  const open: { leaf: WorkspaceLeaf; row: TFile }[] = [];
  app.workspace.iterateAllLeaves((leaf) => {
    const file = (leaf.view as { file?: unknown }).file;
    if (file instanceof TFile && rows.includes(file)) open.push({ leaf, row: file });
  });
  const asides: SetAside[] = [];
  const deleted = new Set<TFile>();
  for (const row of rows) {
    try {
      asides.push(await setAside(app, store, row));
      deleted.add(row);
    } catch (error) {
      console.error('Buba: row not deleted', row.path, error);
      new Notice(t('rowDeleteFailed', { error: errorText(error) }));
    }
  }
  if (!asides.length) return;
  for (const { leaf, row } of open)
    if (deleted.has(row) && (leaf.view as { file?: TFile }).file === row) leaf.detach();
  after?.();
  recordFixed(app);
  // Ctrl+Z brings them back while the step is in the module's undo stack; it goes to the trash when the step
  // leaves it (history.ts), or at the next start.
  const change: Change = { kind: 'delete', app, store, asides };
  const history = historyOf(store);
  history.record(change);
  let undone = false;
  const text = rows.length === 1 ? t('rowDeleted', { title }) : t('rowsDeleted', { count: asides.length });
  const body = createFragment((f) => {
    f.createSpan({ text: `${text} ` });
    const a = f.createEl('a', { cls: 'buba-base-notice-undo', text: t('undoAction'), href: '#' });
    a.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (undone) return;
      undone = true;
      notice.hide();
      //                                                                                                         
      //                                                                                                           
      //                                                                                
      const where = history.whereIs(change);
      if (where === 'redo') return;
      if (where === 'last') {
        void undo(history);
        return;
      }
      void (async () => {
        const back = await bringBackAll(app, asides);
        history.forget(change);
        // Rows Ctrl+Z brought back before (its step since pushed out by a new action) are in their place: not
        // «not restored».
        const missing = asides.filter(
          (a) => !app.vault.getAbstractFileByPath(rowPath(a.baseId, a.rowId, a.root)),
        ).length;
        if (back) new Notice(t('rowsRestored', { count: back }));
        if (missing) new Notice(t('rowsNotRestored', { count: missing }));
      })().catch((error: unknown) => new Notice(errorText(error), 0));
    });
  });
  const notice = showUndoNotice(body, UNDO_MS);
}

/** Brings rows set aside back; returns how many came back. */
export async function bringBackAll(app: App, asides: readonly SetAside[]): Promise<number> {
  let back = 0;
  for (const aside of asides) {
    try {
      if (await bringBack(app, aside)) back++;
    } catch (error) {
      if (error instanceof RestoreFieldConflict) throw error;
      console.error('Buba: deleted row not brought back', aside.rowId, error);
    }
  }
  return back;
}

/* 
                                                                                                               
                                                                                                                    
                                                                                                              
                                                                                        
 */
export async function setFileAside(
  app: App,
  baseId: string,
  file: TFile,
  root: string = BASES_DIR,
): Promise<string> {
  refuseBaseAt(app, file.path, 'row-write');
  refuseBaseAt(app, basePaths(baseId, root).dir, 'row-write');
  const token = `file-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const dir = deletedDir(baseId, token, root);
  await ensureFolder(app, `${basePaths(baseId, root).dir}/${DELETED}`);
  await ensureFolder(app, dir);
  const aside = `${dir}/${file.name}`;
  await app.vault.rename(file, aside);
  return aside;
}

/* 
                                                                                                                 
                                                                                                                 
                                                               
 */
export async function bringFileBack(app: App, aside: string, to: string): Promise<string | null> {
  const file = app.vault.getFileByPath(aside);
  if (!file || baseRefusalAt(app, aside, 'row-write') || baseRefusalAt(app, to, 'row-write')) return null;
  const at = freeBeside(app, to);
  const parent = at.slice(0, at.lastIndexOf('/'));
  if (parent) await ensureFolder(app, parent);
  await app.vault.rename(file, at);
  const dir = aside.slice(0, aside.lastIndexOf('/'));
  await removeIfEmpty(app, dir);
  await removeIfEmpty(app, dir.slice(0, dir.lastIndexOf('/')));
  return at;
}

/** `path` when it is free, else the first free `name 2.ext`, `name 3.ext`… beside it. */
function freeBeside(app: App, path: string): string {
  if (!app.vault.getAbstractFileByPath(path)) return path;
  const slash = path.lastIndexOf('/');
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 2; ; n++) {
    const next = `${path.slice(0, slash + 1)}${base} ${n}${ext}`;
    if (!app.vault.getAbstractFileByPath(next)) return next;
  }
}

/** A registered file that no step can bring back any more: only that exact file goes to the trash. */
export async function trashFileAside(app: App, aside: string): Promise<void> {
  const dir = app.vault.getAbstractFileByPath(aside.slice(0, aside.lastIndexOf('/')));
  if (!dir || newerAt(app, dir.path) !== null) return;
  try {
    const file = app.vault.getFileByPath(aside);
    if (file) await app.fileManager.trashFile(file);
    await removeIfEmpty(app, dir.path);
  } catch (error) {
    console.error('Buba: removed file not moved to the trash', aside, error);
  }
  const deleted = dir.parent;
  if (deleted) await removeIfEmpty(app, deleted.path);
}
