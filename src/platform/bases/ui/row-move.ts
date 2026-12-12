//                                                                                                               
//                                                                                                             
//                                                                                                             
//                                                                                                                
//                                                                                                               
//                                                                                           
import { Notice, type App, type TFile } from 'obsidian';
import { basePaths, rowPath } from '../../../core/bases/paths.ts';
import { noteKey } from '../../../core/bases/fields.ts';
import { parseLink } from '../../../core/bases/links.ts';
import { asList } from '../../../core/bases/values.ts';
import { obsidianIndexing } from '../environment.ts';
import { checkCanvasFileCards, externalFileLink, RowMoveBlocked } from '../row-file-references.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Author } from '../row-history.ts';
import type { BasesStore } from '../store.ts';
import { baseItems, BaseSuggestModal } from './base-picker.ts';
import { lockNotice } from './refused.ts';
import { historyOf } from './history.ts';
import { prepareRowReceiptRestore, returnMovedRow } from '../row-receipt-restore.ts';
import { rowFormatOfText } from '../row-format.ts';

export { RowMoveBlocked };

/** A parent and child must both belong to the source base for its tree to survive a move. */
function linkedSubitem(app: App, store: BasesStore, base: string, row: TFile, parentId: string): boolean {
  const field = store.fieldById(base, parentId);
  const key = field && noteKey(field.prop);
  if (!key || field?.type !== 'relation' || field.target !== base || field.reverseOf) return false;
  const parents = (file: TFile) =>
    asList(store.frontmatter(file)[key]).flatMap((raw) => {
      const link = parseLink(raw);
      return link ? [link.path] : [];
    });
  const linksTo = (links: string[], source: TFile, target: TFile) =>
    links.some(
      (path) =>
        path === target.basename ||
        path === target.path ||
        path + '.md' === target.path ||
        app.metadataCache?.getFirstLinkpathDest?.(path, source.path)?.path === target.path,
    );
  const ownParents = parents(row);
  return store
    .rows(base)
    .some(
      (other) =>
        other.path !== row.path && (linksTo(ownParents, row, other) || linksTo(parents(other), other, row)),
    );
}

function guardRowMove(
  app: App,
  store: BasesStore,
  base: string,
  row: TFile,
  folder: string,
  hasFiles: boolean,
): void {
  const info = store.base(base);
  const parentId = info?.subitems ?? info?.subitemsParentHint;
  if (!hasFiles && typeof parentId !== 'string') return;
  if (app.metadataCache && obsidianIndexing(app)) throw new RowMoveBlocked(t('rowFileLinksIndexing'));
  if (typeof parentId === 'string' && linkedSubitem(app, store, base, row, parentId))
    throw new RowMoveBlocked(t('rowMoveSubitems', { name: row.basename }));
  const source = hasFiles && externalFileLink(app, row.path, folder, 'move');
  if (source) throw new RowMoveBlocked(t('rowMoveExternalLink', { source }));
}

/**
 * Moves a row's note and files into `toBase`; `author` — who moved it, for the history. `false` — not a row, already
 * there, or its place is taken.
 */
export async function relocate(
  app: App,
  store: BasesStore,
  file: TFile,
  toBase: string,
  author?: Author,
): Promise<boolean> {
  const from = store.baseIdOf(file.path);
  if (!from || from === toBase || !store.base(toBase)) return false;
  //                                                                                 
  if (store.refusal(from, 'row-write') || store.refusal(toBase, 'row-write')) return false;
  const id = file.basename;
  // In the store's own root: a module's collections are not under the Bases folder (G02).
  const to = rowPath(toBase, id, store.root);
  if (app.vault.getAbstractFileByPath(to)) return false;
  await store.refuseMilestoneRemoval(file, toBase);
  const filesFrom = store.filesDir(from, file);
  const files = app.vault.getAbstractFileByPath(filesFrom);
  if (files) await checkCanvasFileCards(app, filesFrom, 'move');
  guardRowMove(app, store, from, file, filesFrom, !!files);
  await store.ensureFolder(basePaths(toBase, store.root).rows);
  if (await store.rowFormatHeld(file)) return false;
  // Folder creation and the row read may yield to Sync or another store's durable format latch.
  if (store.refusal(from, 'row-write') || store.refusal(toBase, 'row-write')) return false;
  const originalPath = file.path;
  const original = await app.vault.read(file);
  const provenance = await prepareRowReceiptRestore(app, to, original, original, originalPath);
  let owned = original;
  try {
    const sanitized = provenance?.text(original, original) ?? original;
    if (sanitized !== original) {
      // Rename has no atomic frontmatter callback: journal and clear the old claim before publishing a new identity.
      if (!store.backups) return false;
      let changed = false;
      await store.backups.around('row-move', 'Move row', [], async (copy) => {
        await copy.keep([originalPath]);
        await app.vault.process(file, (data) => {
          store.refuseRowFormat(file, data);
          store.refuse(toBase, 'row-write');
          if (data !== original || !provenance!.current()) return data;
          changed = true;
          return sanitized;
        });
      });
      if (!changed) return false;
      owned = sanitized;
    }
    if ((await app.vault.read(file)) !== owned || (provenance && !provenance.current())) return false;
    await store.refuseFreshRow(file);
    store.refuse(from, 'row-write');
    store.refuse(toBase, 'row-write');
    await store.refuseMilestoneRemoval(file, toBase);
    if (files) await checkCanvasFileCards(app, filesFrom, 'move');
    // The fresh format check yields too: compare the exact owned version once more before rename.
    if ((await app.vault.read(file)) !== owned || (provenance && !provenance.current())) return false;
    store.refuse(from, 'row-write');
    store.refuse(toBase, 'row-write');
    if (app.vault.getAbstractFileByPath(filesFrom) !== files) return false;
    guardRowMove(app, store, from, file, filesFrom, !!files);
    await app.vault.rename(file, to);
    if ((await app.vault.read(file)) !== owned) {
      await returnMovedRow(app, file, originalPath);
      return false;
    }
  } finally {
    if (
      owned !== original &&
      file.path === originalPath &&
      rowFormatOfText(owned) === rowFormatOfText(original)
    )
      await app.vault.process(file, (data) => {
        store.refuseRowFormat(file, data);
        return data === owned && provenance?.current() ? original : data;
      });
    provenance?.close();
  }
  //                                                                                                                 
  const uid = store.numbers?.field(store, from);
  if (uid) await store.clearNumber(file, uid);
  //                                                                                                           
  // (§6.7) — its old one stays its address in the old base.
  store.history?.deleted(store, from, id, author ?? store.author(), toBase);
  store.history?.created(store, file, store.frontmatter(file), author ?? store.author());
  if (store.numbers?.on(store, toBase)) void store.numbers.duties(store, toBase);
  const filesTo = `${basePaths(toBase, store.root).files}/${id}`;
  if (files && !app.vault.getAbstractFileByPath(filesTo)) {
    try {
      await store.ensureFolder(basePaths(toBase, store.root).files);
      await checkCanvasFileCards(app, filesFrom, 'move');
      await store.refuseFreshRow(file);
      store.refuse(from, 'row-write');
      store.refuse(toBase, 'row-write');
      const source = externalFileLink(app, file.path, filesFrom, 'move');
      if (source) throw new RowMoveBlocked(t('rowMoveExternalLink', { source }));
      await app.vault.rename(files, filesTo);
    } catch (error) {
      //                                                                                                         
      //                                                                         
      console.error('Buba: files of a moved row not moved', file.path, error);
      new Notice(t('movedFilesNotMoved', { name: file.basename }));
      return true;
    }
    //                                                                                                           
    //                                                                                      
    const fromDir = `${filesFrom}/`;
    const toDir = `${filesTo}/`;
    try {
      //                                                                                              
      store.history?.writing([file.path], author ?? store.author());
      await app.vault.process(file, (text) => {
        store.refuseRowFormat(file, text);
        return text.includes(fromDir) ? text.split(fromDir).join(toDir) : text;
      });
    } catch (error) {
      //                                                                                                        
      //                                                                                                   
      console.error('Buba: links of a moved row not rewritten', file.path, error);
      new Notice(t('movedLinksNotRewritten', { name: file.basename }));
    }
  }
  return true;
}

/** Moves the rows to `toBase` as one step of undo; a notice says how many went. */
export async function moveRows(
  app: App,
  store: BasesStore,
  rows: readonly TFile[],
  toBase: string,
  after?: () => void,
): Promise<void> {
  const target = store.base(toBase);
  if (!target || !rows.length) return;
  const from = rows.map((f) => store.baseIdOf(f.path) ?? '');
  const refusal = [toBase, ...from].map((id) => store.refusal(id, 'row-write')).find(Boolean);
  if (refusal) return void new Notice(lockNotice(refusal));
  let moved = 0;
  await historyOf(store).batch(async (step) => {
    for (const file of rows) {
      const from = store.baseIdOf(file.path);
      if (!from) continue;
      try {
        if (!(await relocate(app, store, file, toBase))) continue;
        step.record({ kind: 'move', app, store, file, from, to: toBase });
        moved++;
      } catch (error) {
        if (error instanceof RowMoveBlocked) new Notice(error.message);
        else console.error('Buba: row not moved', file.path, error);
      }
    }
  });
  new Notice(t('rowsMoved', { count: moved, base: target.name }));
  if (moved < rows.length) new Notice(t('rowsNotMoved', { count: rows.length - moved }));
  after?.();
}

/** Asks for a base other than the rows' own and moves them there; `after` — once they are moved. */
export function moveRowsTo(app: App, store: BasesStore, rows: readonly TFile[], after?: () => void): void {
  if (!rows.length) return;
  const own = new Set(rows.map((f) => store.baseIdOf(f.path)));
  // The same list as every «which base» (E1, C83): each base's icon, the pages it sits in, a search.
  const items = baseItems(store, (b) => !own.has(b.id) && !store.refusal(b.id, 'row-write')).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  new BaseSuggestModal(
    app,
    items,
    t('moveToPlaceholder'),
    (item) => void moveRows(app, store, rows, item.id, after),
  ).open();
}
