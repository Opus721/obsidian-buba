// «Duplicate» of a row (audit 31.10, as Notion's): a new row with the original's title, icon, values, text and a
// copy of its files (core/bases/row-duplicate.ts says what is copied). Comments are not copied.
import { TFile, TFolder, type App } from 'obsidian';
import { duplicateValues, relinked, relinkedNames } from '../../core/bases/row-duplicate.ts';
import { templateBody } from '../../core/bases/row-templates.ts';
import type { Frontmatter } from '../../core/bases/row.ts';
import { newId } from '../../core/bases/ids.ts';
import { rowFilesDir, rowPath } from '../../core/bases/paths.ts';
import type { BasesStore } from './store.ts';

/** Every file under `folder`, deep. */
function filesUnder(folder: TFolder): TFile[] {
  const out: TFile[] = [];
  for (const child of folder.children)
    if (child instanceof TFile) out.push(child);
    else if (child instanceof TFolder) out.push(...filesUnder(child));
  return out;
}

/** Makes the copy of `file`, a row of a base; returns the new row's note. */
export async function duplicateRow(
  app: App,
  store: BasesStore,
  file: TFile,
  position?: { rank: string; onCreated: (file: TFile) => void },
): Promise<TFile> {
  const baseId = store.baseIdOf(file.path);
  if (!baseId) throw new Error(`${file.path} is not a row`);
  const fm: Frontmatter = { ...store.frontmatter(file) };
  const fromDir = store.filesDir(baseId, file);
  const note = await app.vault.read(file);
  store.refuseRowFormat(file, note);
  const body = templateBody(note);
  // The copy's id first: its files and the links to them are written before the note (a value never points at a
  // file that is not there), and the note is made with its values in one write (review of the fixes, 4): in a base
  // with history that is one «created» line with the values as first seen, not a line per value.
  let id = newId(Date.now());
  while (app.vault.getAbstractFileByPath(rowPath(baseId, id, store.root))) id = newId(Date.now());
  const toDir = rowFilesDir(baseId, id, store.root);
  const folder = app.vault.getAbstractFileByPath(fromDir);
  if (folder instanceof TFolder)
    for (const f of filesUnder(folder)) {
      const to = `${toDir}${f.path.slice(fromDir.length)}`;
      await store.ensureFolder(to.slice(0, to.lastIndexOf('/')));
      if (!app.vault.getAbstractFileByPath(to)) await app.vault.copy(f, to);
    }
  // Links by name to the original's files (a drop writes them so with «Shortest path»): by full path to the copies.
  const byName: Record<string, string> = {};
  const cache = app.metadataCache.getFileCache(file);
  for (const l of [...(cache?.links ?? []), ...(cache?.embeds ?? []), ...(cache?.frontmatterLinks ?? [])]) {
    const text = l.link.split('#')[0]!;
    const dest = app.metadataCache.getFirstLinkpathDest(text, file.path);
    if (dest && dest.path.startsWith(`${fromDir}/`) && text !== dest.path)
      byName[text] = `${toDir}${dest.path.slice(fromDir.length)}`;
  }
  const values = relinkedNames(duplicateValues(fm, fromDir, toDir), byName) as Frontmatter;
  //                                                                                                 
  const copy = await store.createRow(baseId, store.title(file), values, {
    id,
    body,
    ...(position && { ...position, publishComplete: true, showOnCreate: true }),
  });
  const relink = (text: string) =>
    relinkedNames(relinked(text, `${fromDir}/`, `${toDir}/`), byName) as string;
  if (relink(body) !== body)
    await app.vault.process(copy, (text) => {
      store.refuseRowFormat(copy, text);
      return relink(text);
    });
  return copy;
}
