// "Files" field: a file is copied into `files/<rowId>/` of its row and the field keeps a link to that copy.
// Uploads follow the limits of a base (src/core/bases/limits.ts): files over the size limit (a Buba setting:
// Sync Standard 5 MB or Sync Plus 200 MB) and past 50 at once are refused with a notice, never cut silently.
import { Menu, Notice, Platform, setIcon, TFile, type App } from 'obsidian';
import { FILE_SIZE_LIMIT, nameList, splitUpload } from '../../../core/bases/limits.ts';
import { parseLink } from '../../../core/bases/links.ts';
import { asList } from '../../../core/bases/values.ts';
import { BASES_DIR, safeName } from '../../../core/bases/paths.ts';
import { pageFilesPath, pageIdOf } from '../../../core/bases/pages.ts';
import { sha256Hex } from '../../../core/link/sign.ts';
import type { BasesStore } from '../store.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { hasBubaDragData, isOwnTileDrag, readBubaDragPaths } from '../../canvas-drag.ts';
import { t as actions } from '../../../core/i18n/dict/actions.ts';
import { quickLook } from '../../files/quick-look.ts';
import { onMiddleClick } from '../../middle-click.ts';
import type { Db } from './db.ts';
import { openVaultFile } from './vault-open.ts';
import { asStep, historyOf, takeBack, type Change } from './history.ts';
import { undoNotice } from './status-cell.ts';
import { errorText } from './refused.ts';
import { setFileAside } from './row-delete.ts';
import './files.css';

export {
  IMAGE_EXT,
  isImage,
  fileIcon,
  setPreviews,
  hasPreview,
  PICTURE_EVENT,
  renderThumb,
} from '../../previews/file-thumbnail.ts';

/** Each module's file size limit, by its collection root (engine.md E7): read at the moment of an upload. */
const limits = new Map<string, () => number>();

/** The file size limit of a module's rows (Bases: their Buba setting); answers the undo. */
export function setFileLimit(root: string, limit: () => number): () => void {
  limits.set(root, limit);
  return () => {
    if (limits.get(root) === limit) limits.delete(root);
  };
}

/** The limit in force for the rows of `root`; a module that set none has the default. */
const maxBytes = (root: string): number => limits.get(root)?.() ?? FILE_SIZE_LIMIT;

export function listFileCount(parent: HTMLElement, files: readonly TFile[]): HTMLElement {
  const clip = parent.createSpan({
    cls: 'buba-base-clip',
    attr: { 'aria-label': files.map((f) => f.name).join('\n') },
  });
  setIcon(clip.createSpan({ cls: 'buba-base-clip-icon' }), 'paperclip');
  clip.createSpan({ text: String(files.length) });
  return clip;
}

export function filesOf(db: Db, row: TFile, prop: string): TFile[] {
  const out: TFile[] = [];
  for (const v of asList(db.raw(row, prop))) {
    const l = parseLink(v);
    const f = l && db.resolve(l.path, row.path);
    if (f) out.push(f);
  }
  return out;
}

/** A value of a «Files» field of `row` is a link to the file at `path`. */
function linkLeadsTo(db: Db, row: TFile, v: unknown, path: string): boolean {
  const l = parseLink(v);
  return !!l && db.resolve(l.path, row.path)?.path === path;
}

async function save(db: Db, row: TFile, prop: string, added: TFile[]): Promise<void> {
  if (!added.length) return;
  const links = asList(db.raw(row, prop)).filter((v): v is string => typeof v === 'string');
  const baseId = db.store.baseIdOf(row.path);
  let changes: Change[] = [];
  // Back beside its place (a file of its name took it while it was aside): the value links to where it came back.
  const relink = (from: string, to: string) => {
    const back = db.app.vault.getFileByPath(to);
    for (const c of changes)
      if (back && c.kind === 'value' && c.file === row && c.prop === prop)
        c.after = asList(c.after).map((v) => (linkLeadsTo(db, row, v, from) ? db.fileLink(back) : v));
  };
  try {
    //                                                                                                              
    //                                                                    
    //                                                                                                              
    //                                                                                                             
    //                                                                    
    changes = await asStep(async (step) => {
      const value: Change[] = [];
      await db.write(row, prop, [...links, ...added.map((f) => db.fileLink(f))], {
        record: (c) => void value.push(c),
      });
      if (baseId !== null)
        for (const f of added)
          step.record({
            kind: 'file',
            app: db.app,
            baseId,
            root: db.store.root,
            at: f.path,
            aside: '',
            out: false,
            added: true,
            relink,
          });
      for (const c of value) step.record(c);
    }, historyOf(db.store));
  } catch {
    //                                                                                                         
    //                                   
    for (const f of added) await db.app.fileManager.trashFile(f).catch(() => undefined);
  }
}

/* 
                                                                                                          
                                                                                                     
 */
function lockedFor(db: Db, row: TFile): boolean {
  const baseId = db.store.baseIdOf(row.path);
  return baseId !== null && db.rowRefused(baseId);
}

/** Splits a batch by the limits and names what was left out, in a notice that stays until dismissed. */
function limited<T extends { name: string; size: number }>(root: string, files: readonly T[]): T[] {
  const limit = maxBytes(root);
  const { take, tooBig, overCount } = splitUpload(files, limit);
  if (tooBig.length)
    new Notice(
      t('fileTooBig', {
        names: nameList(tooBig.map((f) => f.name)),
        size: `${Math.round(limit / (1024 * 1024))}`,
      }),
      0,
    );
  if (overCount.length)
    new Notice(
      t('tooManyFiles', { count: overCount.length, names: nameList(overCount.map((f) => f.name)) }),
      0,
    );
  return take;
}

function splitName(name: string): [string, string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot + 1)] : [name, ''];
}

/**
 * Saves files from the computer in the row's files folder (no property is touched): a comment's attachments and a
 * file dropped into the page text keep their files there too, beside the row's «Files».
 */
export async function saveToRowFolder(db: Db, row: TFile, files: File[]): Promise<TFile[]> {
  if (await db.store.rowFormatHeld(row)) return [];
  const take = limited(db.store.root, files);
  if (!take.length) return [];
  const folder = db.filesFolder(row);
  await db.store.ensureFolder(folder);
  const added: TFile[] = [];
  await allOrNone(db, added, async () => {
    for (const file of take) {
      const [base, ext] = splitName(file.name);
      const path = db.store.freePath(folder, base, ext);
      const data = await file.arrayBuffer();
      if (await db.store.rowFormatHeld(row)) db.store.refuse(db.store.baseIdOf(row.path)!, 'row-write');
      added.push(await db.app.vault.createBinary(path, data));
    }
  });
  return added;
}

/* 
                                                                                                               
                                                                                                                      
 */
async function allOrNone(db: Db, added: TFile[], copy: () => Promise<void>): Promise<void> {
  try {
    await copy();
  } catch (error) {
    for (const f of added.splice(0)) await db.app.fileManager.trashFile(f).catch(() => undefined);
    throw error;
  }
}

/**
 * Saves files from the system for a page that is not a row (a section page): where Obsidian puts attachments of
 * that note (its «Default location for new attachments»), under the same size limits.
 */
export async function saveAsAttachments(
  app: App,
  source: TFile,
  files: File[],
  root: string = BASES_DIR,
): Promise<TFile[]> {
  const added: TFile[] = [];
  try {
    for (const file of limited(root, files)) {
      const path = await app.fileManager.getAvailablePathForAttachment(file.name, source.path);
      added.push(await app.vault.createBinary(path, await file.arrayBuffer()));
    }
  } catch (error) {
    //                                                                                                           
    for (const f of added.splice(0)) await app.fileManager.trashFile(f).catch(() => undefined);
    throw error;
  }
  return added;
}

/** Section-page uploads keep their original name under a content fingerprint. Prior shared attachments stay in place. */
export async function savePageFiles(store: BasesStore, page: TFile, files: File[]): Promise<TFile[]> {
  const id = pageIdOf(page.path);
  if (!id || safeName(id, '') !== id) throw new Error(t('pageFilesUnverified'));
  const added: TFile[] = [];
  for (const file of limited(BASES_DIR, files)) {
    try {
      const bytes = await file.arrayBuffer();
      const digest = (await sha256Hex(new Uint8Array(bytes))).slice(0, 24);
      const folder = `${pageFilesPath(id)}/${digest}`;
      await store.ensureFolder(folder);
      if (store.app.vault.getFileByPath(page.path) !== page) throw new Error(t('pageFilesUnverified'));
      const [base, ext] = splitName(safeName(file.name, 'file'));
      added.push(await store.app.vault.createBinary(store.freePath(folder, base, ext), bytes));
    } catch (error) {
      if (!added.length) throw error;
      new Notice(t('uploadFailed', { error: errorText(error) }));
      break;
    }
  }
  return added;
}

/** Uploads files from the computer (file input or a drop from the system). */
export async function uploadFiles(db: Db, row: TFile, prop: string, files: File[]): Promise<void> {
  if (lockedFor(db, row)) return;
  const added = await saveToRowFolder(db, row, files);
  if (!added.length) return;
  await save(db, row, prop, added);
}

/** Vault items already exist on disk. Only append links, including the current value when concurrent edits land. */
async function linkVaultFiles(db: Db, row: TFile, prop: string, files: TFile[]): Promise<void> {
  const field = db.schemaOf(row, prop);
  if (field.type !== 'files' || lockedFor(db, row) || (await db.store.rowFormatHeld(row))) return;
  const append = (links: string[]): string[] => {
    const seen = new Set(
      links.map((value) => {
        const target = parseLink(value);
        return target && db.resolve(target.path, row.path)?.path;
      }),
    );
    const next = [...links];
    for (const file of files) {
      if (seen.has(file.path) || db.app.vault.getFileByPath(file.path) !== file) continue;
      next.push(db.fileLink(file));
      seen.add(file.path);
    }
    return next;
  };
  const current = asList(db.raw(row, prop)).filter((v): v is string => typeof v === 'string');
  const next = append(current);
  if (next.length > current.length) await db.writePickerValues(row, prop, field, next, append);
}

/** What the system's file chooser offers: anything, the camera at once, or photos and videos. */
type PickKind = 'any' | 'camera' | 'media';

/* 
                                                                                                                  
                                                                                                             
                                                              
 */
export function pickAndUpload(db: Db, row: TFile, prop: string): void {
  if (lockedFor(db, row)) return;
  if (!Platform.isMobile) return choose(db, row, prop, 'any');
  const menu = new Menu();
  const item = (kind: PickKind, icon: string, title: string) =>
    menu.addItem((i) =>
      i
        .setTitle(title)
        .setIcon(icon)
        .onClick(() => choose(db, row, prop, kind)),
    );
  item('camera', 'camera', t('addFileCamera'));
  item('media', 'image', t('addFilePhotos'));
  item('any', 'paperclip', t('addFileAny'));
  // A phone shows the menu as a sheet from the bottom; the place is for a tablet.
  menu.showAtPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
}

/**
 * The file input: `accept` and `capture` tell the system's chooser what to open — the camera app for `capture`
 * (Android's WebView and iOS), the photo picker for images and video.
 */
function choose(db: Db, row: TFile, prop: string, kind: PickKind): void {
  const attr: Record<string, string> = { type: 'file' };
  if (kind !== 'camera') attr.multiple = 'true';
  if (kind === 'camera') Object.assign(attr, { accept: 'image/*', capture: 'environment' });
  if (kind === 'media') attr.accept = 'image/*,video/*';
  const input = activeDocument.body.createEl('input', { cls: 'buba-base-hidden', attr });
  input.addEventListener('cancel', () => input.remove(), { once: true });
  input.addEventListener('change', () => {
    const list = Array.from(input.files ?? []);
    input.remove();
    if (list.length)
      void uploadFiles(db, row, prop, list).catch(
        (e: unknown) => new Notice(t('uploadFailed', { error: errorText(e) })),
      );
  });
  input.click();
}

interface DragInternals {
  dragManager?: { draggable?: { type?: string; file?: unknown; files?: unknown[] } | null };
}

/** Vault files being dragged from Obsidian's file list or search. */
export function draggedVaultFiles(app: App): TFile[] {
  const d = (app as App & DragInternals).dragManager?.draggable;
  if (!d) return [];
  if (d.type === 'file' && d.file instanceof TFile) return [d.file];
  if (d.type === 'files' && Array.isArray(d.files))
    return d.files.filter((f): f is TFile => f instanceof TFile);
  return [];
}

export function makeDropTarget(el: HTMLElement, db: Db, row: () => TFile | null, prop: string): void {
  el.addEventListener('dragover', (e) => {
    if (!dragsFiles(db.app, e)) return;
    e.preventDefault();
    el.addClass('is-drop');
  });
  el.addEventListener('dragleave', () => el.removeClass('is-drop'));
  el.addEventListener('drop', (e) => {
    if (!dragsFiles(db.app, e)) return;
    e.preventDefault();
    e.stopPropagation();
    el.removeClass('is-drop');
    const r = row();
    if (r) void takeDrop(db, r, prop, e);
  });
}

/** Whether a drag carries files: from the system or from Obsidian's file list. */
export function dragsFiles(app: App, e: DragEvent): boolean {
  return (
    hasBubaDragData(e.dataTransfer) ||
    draggedVaultFiles(app).length > 0 ||
    !!e.dataTransfer?.types.includes('Files')
  );
}

/** A vault drag links its existing files. Files from disk are uploaded into the row's folder. */
export async function takeDrop(db: Db, row: TFile, prop: string, e: DragEvent): Promise<void> {
  try {
    const dt = e.dataTransfer;
    if (hasBubaDragData(dt)) {
      if (!isOwnTileDrag(dt)) {
        new Notice(actions('otherVaultTiles'));
        return;
      }
      const files = (readBubaDragPaths(dt) ?? [])
        .map((path) => db.app.vault.getFileByPath(path))
        .filter((f): f is TFile => !!f);
      if (files.length) await linkVaultFiles(db, row, prop, files);
      else new Notice(t('dropVaultFiles'));
      return;
    }
    const files = draggedVaultFiles(db.app);
    if (files.length) await linkVaultFiles(db, row, prop, files);
    else if (dt?.files.length) await uploadFiles(db, row, prop, Array.from(dt.files));
  } catch (err) {
    new Notice(t('addFileFailed', { error: errorText(err) }));
  }
}

/* 
                                                                                                               
                                                                                                            
                                                                                                                
           
 */
export async function removeFile(db: Db, row: TFile, prop: string, f: TFile): Promise<void> {
  if (lockedFor(db, row) || (await db.store.rowFormatHeld(row))) return;
  const leadsTo = (v: unknown, path: string) => linkLeadsTo(db, row, v, path);
  const links = asList(db.raw(row, prop)).filter((v) => !leadsTo(v, f.path));
  const baseId = db.store.baseIdOf(row.path);
  const own = baseId !== null && f.path.startsWith(`${db.filesFolder(row)}/`);
  let changes: Change[] = [];
  // Back beside its place (a file of its name took it meanwhile): the old value links to where it came back.
  const relink = (from: string, to: string) => {
    const back = db.app.vault.getFileByPath(to);
    for (const c of changes)
      if (back && c.kind === 'value' && c.file === row && c.prop === prop)
        c.before = asList(c.before).map((v) => (leadsTo(v, from) ? db.fileLink(back) : v));
  };
  try {
    changes = await asStep(async (step) => {
      await db.write(row, prop, links, step);
      if (!own) return;
      const at = f.path;
      let aside: string;
      try {
        aside = await setFileAside(db.app, baseId, f, db.store.root);
      } catch (error) {
        // The link is gone, the file stays in the row's folder: Ctrl+Z brings the link back.
        console.error('Buba: removed file not set aside', f.path, error);
        return;
      }
      step.record({ kind: 'file', app: db.app, baseId, root: db.store.root, at, aside, out: true, relink });
    }, historyOf(db.store));
  } catch {
    return; // the refused write is told by `Db.write`
  }
  //                                                                                                                
  undoNotice(t('fileRemoved', { name: f.name }), () => takeBack(changes));
}

/**
 * Opens a file of a "Files" field: in Buba's viewer, above whatever is open, with arrows through `list` (the
 * field's files); a file the viewer does not take (a note, a PDF), or no viewer — in a new tab, after `leave`
 * closes the window the page is in, so the file is not opened behind it (review 3, P-9).
 */
export function openFile(app: App, f: TFile, list: readonly TFile[] = [f], leave?: () => void): void {
  const paths = list.map((x) => x.path);
  const at = paths.indexOf(f.path);
  if (quickLook(app, at < 0 ? [f.path] : paths, Math.max(at, 0))) return;
  leave?.();
  void openVaultFile(app, f, 'tab');
}

/* 
                                                                                                                 
                                                                                                                                 
                                                                                                               
                                                 
 */
export function openAttachment(app: App, f: TFile, newTab: boolean, leave?: () => void): void {
  if (newTab) {
    void openVaultFile(app, f, 'tab');
    return;
  }
  if (quickLook(app, [f.path], 0)) return;
  leave?.();
  void openVaultFile(app, f, false);
}

/**
 * The middle button and «Open in new tab» of the menu on a comment's attached file inside `el` (a page, the thread
 * popover): a new tab. The file cards are drawn by the shared threads view (platform/comments/threads.ts), which
 * names the file's path in the card's `aria-label`; a missing file has nothing to open. Returns the unsubscribe.
 */
export function attachmentTabs(app: App, el: HTMLElement, source?: () => string): () => void {
  const card = (evt: MouseEvent): TFile | null => {
    const path = (evt.target as Element | null)
      ?.closest?.('.buba-cmsg-file:not(.is-missing)')
      ?.getAttribute('aria-label');
    return path ? app.vault.getFileByPath(path) : null;
  };
  // The middle button: a comment's file, and a picture or file in the page's text or «Files» (Obsidian's own menu of
  // a picture in the text stays as it is).
  const hit = (evt: MouseEvent): TFile | null =>
    card(evt) ?? (source ? embeddedFile(app, evt.target as Element | null, source()) : null);
  const open = (f: TFile) => openAttachment(app, f, true);
  const off = onMiddleClick(el, hit, open);
  const menu = (evt: MouseEvent): void => {
    const f = card(evt);
    if (!f) return;
    evt.preventDefault();
    evt.stopPropagation();
    new Menu()
      .addItem((i) =>
        i
          .setTitle(t('itemOpenNewTab'))
          .setIcon('file-plus-2')
          .onClick(() => open(f)),
      )
      .showAtMouseEvent(evt);
  };
  el.addEventListener('contextmenu', menu);
  return () => {
    off();
    el.removeEventListener('contextmenu', menu);
  };
}

/* 
                                                                                                                    
                                                                                                                 
                                                                                                             
 */
export function embeddedFile(app: App, el: Element | null, source: string): TFile | null {
  const thumb = el?.closest?.<HTMLElement>('[data-buba-file]');
  if (thumb?.dataset.bubaFile) return app.vault.getFileByPath(thumb.dataset.bubaFile);
  const src = el?.closest?.('.internal-embed[src], .image-embed[src]')?.getAttribute('src');
  if (!src) return null;
  const link = src.split('#')[0]!.split('|')[0]!;
  return link ? app.metadataCache.getFirstLinkpathDest(link, source) : null;
}

export const canDownload = (): boolean => Platform.isDesktopApp;

interface Electron {
  dialog: { showOpenDialog(o: unknown): Promise<{ canceled: boolean; filePaths?: string[] }> };
}
interface NodeFs {
  constants: { COPYFILE_EXCL: number };
  copyFileSync(source: string, destination: string, mode: number): void;
}
interface NodePath {
  join(...p: string[]): string;
}

/** Saves files into a folder the person picks (desktop only). */
export async function downloadFiles(app: App, files: TFile[]): Promise<void> {
  if (!canDownload() || !files.length) return;
  const load = (window as unknown as { require?: (m: string) => unknown }).require;
  const adapter = app.vault.adapter as unknown as { getFullPath?(p: string): string };
  if (!load || !adapter.getFullPath) return;
  const remote = load('@electron/remote') as Electron;
  const fs = load('fs') as NodeFs;
  const path = load('path') as NodePath;
  const res = await remote.dialog.showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
    title: t('whereToSave'),
  });
  const dir = res.filePaths?.[0];
  if (res.canceled || !dir) return;
  let saved = 0;
  try {
    for (const file of files) {
      const source = adapter.getFullPath(file.path);
      const extension = file.extension ? `.${file.extension}` : '';
      for (let n = 1; ; n++) {
        const name = n === 1 ? file.name : `${file.basename} ${n}${extension}`;
        try {
          fs.copyFileSync(source, path.join(dir, name), fs.constants.COPYFILE_EXCL);
          saved++;
          break;
        } catch (error) {
          if ((error as { code?: string } | null)?.code !== 'EEXIST') throw error;
        }
      }
    }
  } catch (error) {
    new Notice(t('filesSaveFailed', { saved, total: files.length, error: errorText(error) }));
    return;
  }
  new Notice(t('filesSaved', { count: saved }));
}

export function showInFolder(app: App, f: TFile): void {
  (app as App & { showInFolder?(path: string): void }).showInFolder?.(f.path);
}
