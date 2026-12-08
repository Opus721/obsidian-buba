// The canvas map on every open canvas (src/canvas/map.ts). The button sits in the canvas's own control column;
// open or closed is one state for all canvases on this device and survives a restart (Obsidian's local storage).
import type { Plugin, View, WorkspaceLeaf } from 'obsidian';
import { t } from '../core/i18n/dict/canvas.ts';
import { isLiveCanvas } from '../platform/canvas-live.ts';
import { CanvasMap } from './map.ts';

/** Local storage key: whether the map is shown. Absent means shown. */
export const MAP_OPEN_KEY = 'buba-canvas-map-open';

export function registerCanvasMap(plugin: Plugin): void {
  const { app } = plugin;
  const maps = new Map<View, CanvasMap>();
  let open = app.loadLocalStorage(MAP_OPEN_KEY) !== 'false';

  const toggle = (): void => {
    open = !open;
    app.saveLocalStorage(MAP_OPEN_KEY, String(open));
    maps.forEach((map) => map.setOpen(open));
  };

  const attach = (leaf: WorkspaceLeaf): void => {
    const view = leaf.view;
    if (view.getViewType() !== 'canvas' || maps.has(view)) return;
    const canvas = (view as View & { canvas?: unknown }).canvas;
    if (!isLiveCanvas(canvas)) return;
    const map = new CanvasMap(canvas, open, toggle);
    maps.set(view, map);
    // The view closes: its map goes with it.
    view.register(() => {
      map.destroy();
      maps.delete(view);
    });
  };
  const attachAll = (): void => app.workspace.iterateAllLeaves(attach);

  app.workspace.onLayoutReady(attachAll);
  // A new tab or pane moves the status bar and the card menus: each map finds its corner again.
  const relayout = (): void => {
    attachAll();
    maps.forEach((map) => map.relayout());
  };
  plugin.registerEvent(app.workspace.on('layout-change', relayout));
  plugin.registerEvent(app.workspace.on('active-leaf-change', relayout));
  plugin.registerEvent(app.workspace.on('css-change', () => maps.forEach((map) => map.refreshColors())));
  plugin.addCommand({
    id: 'canvas-map-toggle',
    name: t('mapCommand'),
    checkCallback: (checking) => {
      const view = app.workspace.getMostRecentLeaf()?.view;
      if (!view || view.getViewType() !== 'canvas') return false;
      if (!checking) toggle();
      return true;
    },
  });
  plugin.register(() => {
    maps.forEach((map) => map.destroy());
    maps.clear();
  });
}
