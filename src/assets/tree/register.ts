// Buba tree items: "All files" in the tree's section "Files", with the count of all indexed files; its menu (right-click, long press on a
// phone) has "New folder…" in the root, like "New tag…" on "All tags". A folder dragged from the tree onto
// "All files" or the empty space below the folders goes to the vault root; while the tree shows a pinned folder,
// a drop on the space goes into it (the view, `setFolderMove`).
import type { Plugin } from 'obsidian';
import { ROOT } from '../../core/actions/new-folder.ts';
import { foldersDrop } from '../../core/actions/tree-drop.ts';
import { endTreeRowDrag, treeRowDrag } from '../../platform/tree-drag.ts';
import { moveFolders } from '../actions/tree-drop.ts';
import { t } from '../../core/i18n/dict/tree.ts';
import { renamesOf } from '../../platform/files/folder-renames.ts';
import { vaultFileIndex } from '../../platform/files/vault-index.ts';
import type { BubaAssets } from '../api.ts';
import { addNewFolderItem } from './create-folder.ts';
import { newFolder, setFolderMove } from './view.ts';

export function registerTree(plugin: Plugin, assets: BubaAssets): void {
  const index = vaultFileIndex(plugin);
  // Folder renames are tracked from load: a tree view built later (a deferred leaf, the phone drawer opened for the
  // first time) carries its saved choice and expansion across them (view.ts `setState`).
  renamesOf(plugin);
  //                                                                                       
  setFolderMove(plugin, (paths, to) => void moveFolders(plugin.app, paths, to));
  assets.registerTreeItem({
    id: 'all',
    title: t('allFiles'),
    icon: 'files',
    source: { kind: 'all' },
    count: () => index.total(),
    onChange: (listener) => index.onChange(listener),
    menu: (menu) => addNewFolderItem(menu, () => newFolder(plugin, ROOT)),
    drop: {
      space: true,
      accepts: (dt) => {
        const drag = treeRowDrag(dt);
        return drag?.kind === 'folder' && foldersDrop(drag.paths, ROOT) !== null;
      },
      drop: (dt) => {
        const drag = treeRowDrag(dt);
        endTreeRowDrag();
        if (drag?.kind === 'folder') void moveFolders(plugin.app, drag.paths, ROOT);
      },
    },
  });
}
