// The ordinary deleted-row bundle, with rollback of this call's own first move when the second fails.
import { deletedDir, rowFilesDir, rowPath, basePaths } from '../../core/bases/paths.ts';
import type { TFile } from 'obsidian';
import type { BasesStore } from './store.ts';
import { MilestoneRefused } from './milestone-native.ts';

export async function moveMilestoneAside(
  store: BasesStore,
  baseId: string,
  rowId: string,
  file: TFile,
  toAside: boolean,
  current: () => boolean,
): Promise<void> {
  const vault = store.app.vault,
    dir = deletedDir(baseId, rowId, store.root);
  const normal = rowPath(baseId, rowId, store.root),
    aside = `${dir}/${rowId}.md`;
  const normalFiles = rowFilesDir(baseId, rowId, store.root),
    asideFiles = `${dir}/files`;
  const from = toAside ? normal : aside,
    to = toAside ? aside : normal,
    filesFrom = toAside ? normalFiles : asideFiles,
    filesTo = toAside ? asideFiles : normalFiles;
  const text = await vault.read(file),
    files = vault.getAbstractFileByPath(filesFrom);
  const check = () => {
    store.refuse(baseId, 'row-write');
    if (
      !current() ||
      vault.getFileByPath(from) !== file ||
      vault.getAbstractFileByPath(to) ||
      (files && vault.getAbstractFileByPath(filesTo))
    )
      throw new MilestoneRefused('changed');
  };
  check();
  await store.ensureFolder(toAside ? dir : basePaths(baseId, store.root).rows, check);
  if (files) await store.ensureFolder(filesTo.split('/').slice(0, -1).join('/'), check);
  if ((await vault.read(file)) !== text) throw new MilestoneRefused('changed');
  check();
  try {
    await vault.rename(file, to);
    // The exact row witness is deliberately consumed by our own rename. Both destinations were checked
    // beforehand; a failure of the second move rolls the same owned note back rather than dropping Undo.
    store.refuse(baseId, 'row-write');
    if (files) await vault.rename(files, filesTo);
  } catch (error) {
    // Never overwrite an arrival while rolling back; only the same object this call moved may return.
    if (files && vault.getAbstractFileByPath(filesTo) === files && !vault.getAbstractFileByPath(filesFrom))
      await vault.rename(files, filesFrom);
    if (
      vault.getFileByPath(to) === file &&
      !vault.getAbstractFileByPath(from) &&
      (await vault.read(file)) === text
    )
      await vault.rename(file, from);
    throw error;
  }
}
