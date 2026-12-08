//                                                                                                              
// window over it (marks on top, discussions under them); the tile menu has the row of marks itself — a colour in
// one click, for every selected file — and «Comment», which opens the same window; the grid sorts «By mark». The
// window comes with its first use: it brings the thread view and the popover, which the grid does not need before.
import { TFile, type Events, type Menu, type Plugin, type TAbstractFile, type View } from 'obsidian';
import { t } from '../../core/i18n/dict/marks.ts';
import { TILE_MENU } from '../../core/layout/grid-events.ts';
import { markSections } from '../../core/marks/filter.ts';
import { markRank } from '../../core/marks/mark.ts';
import { inDataDir, type StorageEngine } from '../../core/storage/types.ts';
import { drawMarkRow } from '../../platform/comments/mark-row.ts';
import { ownTitle } from '../../platform/menu-title.ts';
import type { BubaAssets, BubaGridView } from '../api.ts';
import { onGridEvent } from '../grid/selection.ts';

const MARK = 'mark';

/** Storage is the plugin's `storage` field (src/platform/storage/index.ts); before it exists nothing is offered. */
const storageOf = (plugin: Plugin): StorageEngine | undefined =>
  (plugin as Plugin & { storage?: StorageEngine }).storage;

/** The tile of `path` in the grids on screen: where the window stands. */
function tileOf(path: string): HTMLElement | null {
  for (const tile of Array.from(activeDocument.querySelectorAll<HTMLElement>('.buba-tile')))
    if (tile.dataset.path === path) return tile;
  return null;
}

export function registerMarks(plugin: Plugin, assets: BubaAssets): void {
  const { workspace } = plugin.app;
  // The badge in a tile's corner — or the empty circle on hover of a file without one — opens the window; the tile is
  // chosen by the same click, as any click on it.
  onGridEvent(plugin, assets, 'click', (evt, { path }) => {
    const badge = (evt.target as Element | null)?.closest?.('.buba-tile-comment, .buba-tile-mark-add');
    const storage = storageOf(plugin);
    if (!badge || path === null || !storage || evt.button !== 0) return;
    void import('../../platform/comments/file-window.ts').then(({ openFileWindow }) =>
      openFileWindow(plugin, storage, badge as HTMLElement, path),
    );
  });
  plugin.registerEvent(
    (workspace as Events).on(TILE_MENU, (...data: unknown[]) => {
      const [menu, files] = data as [Menu, unknown];
      if (Array.isArray(files)) addMarkItems(plugin, menu, files as TAbstractFile[]);
    }),
  );
  registerMarkSort(plugin, assets);
  //                                                                                         
  for (const section of markSections(() => storageOf(plugin))) {
    const off = assets.registerFilterSection?.(section);
    if (off) plugin.register(off);
  }
}

/** The row of marks as one item of the tile menu, then «Comment» for a single file. */
function addMarkItems(plugin: Plugin, menu: Menu, files: readonly TAbstractFile[]): void {
  const storage = storageOf(plugin);
  const paths = files.filter((f) => f instanceof TFile && !inDataDir(f.path)).map((f) => f.path);
  if (!storage || !paths.length) return;
  // The circles stand in the item's title: a click on one sets the mark, and the menu closes as after any item.
  const row = createFragment();
  drawMarkRow(row.createDiv({ cls: 'buba-mark-menu' }), storage, paths);
  menu.addItem((item) => item.setTitle(row).setSection('action'));
  if (paths.length === 1)
    menu.addItem((item) =>
      item
        .setTitle(ownTitle(t('markComment')))
        .setIcon('message-square')
        .setSection('action')
        .onClick(() => {
          const path = paths[0]!;
          const at = tileOf(path) ?? new DOMRect(window.innerWidth / 2 - 190, window.innerHeight / 3, 380, 0);
          void import('../../platform/comments/file-window.ts').then(({ openFileWindow }) =>
            openFileWindow(plugin, storage, at, path, { focus: true }),
          );
        }),
    );
}

/** «By mark»: the palette's order, files without a mark last; a mark set redraws the grids sorted by it. */
function registerMarkSort(plugin: Plugin, assets: BubaAssets): void {
  let followed: StorageEngine | undefined;
  let unfollow = (): void => {};
  const current = (): StorageEngine | undefined => {
    const found = storageOf(plugin);
    if (found !== followed) {
      unfollow();
      followed = found;
      unfollow =
        found?.onChange(() => {
          for (const view of assets.gridViews()) {
            const state = (view as BubaGridView & Partial<Pick<View, 'getState'>>).getState?.();
            if (state === undefined || state['sort'] === MARK || state['thenSort'] === MARK) view.refresh();
          }
        }) ?? (() => {});
    }
    return found;
  };
  plugin.register(() => unfollow());
  current();
  assets.registerSortKey(MARK, t('sortByMark'), (a, b) => {
    const storage = current();
    return markRank(storage?.mark(a.path) ?? null) - markRank(storage?.mark(b.path) ?? null);
  });
}
