// One My tasks tab. Legacy workspace links still open it, and numbered task links open their source row.
import { Notice, type App, type Plugin, type Workspace } from 'obsidian';
import { readTasksLink, taskSectionName, TASKS_ICON, TASKS_LINK_ACTION } from '../core/bases/screens.ts';
import { t as tr } from '../core/i18n/dict/bases-roles.ts';
import type { SavedTaskViews } from '../platform/bases/saved-task-views.ts';
import { TaskScreens } from '../platform/bases/screens.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { openRow } from './row-open.ts';
import { SCREENS_VIEW, ScreensView } from './screens-view.ts';

// Two commands can arrive before the first setViewState has finished opening its leaf.
const openings = new WeakMap<Workspace, Promise<void>>();

/** Reuses an existing task tab unless the user explicitly asks for a new one. */
export async function openScreen(app: App, newTab = false): Promise<void> {
  const { workspace } = app;
  const open = async () => {
    const current = workspace.getMostRecentLeaf();
    const tasks = newTab ? [] : workspace.getLeavesOfType(SCREENS_VIEW);
    const existing = tasks.find((leaf) => leaf === current) ?? tasks[0];
    const leaf = existing ?? workspace.getLeaf(newTab ? 'tab' : false);
    if (existing) await workspace.revealLeaf(leaf);
    if (!existing) {
      await leaf.setViewState({
        type: SCREENS_VIEW,
        state: { viewId: 'mine' },
        active: true,
      });
    }
    workspace.setActiveLeaf(leaf, { focus: true });
  };
  const prior = openings.get(workspace);
  const opening = prior ? prior.then(open, open) : open();
  openings.set(workspace, opening);
  try {
    await opening;
  } finally {
    if (openings.get(workspace) === opening) openings.delete(workspace);
  }
}

/** The row a number names, opened as its page; a number no row ever had is said so. */
export async function openTaskByNumber(app: App, store: BasesStore, number: string): Promise<void> {
  await store.ready();
  const file = store.numbers ? await store.numbers.find(store, number) : null;
  if (!file) {
    new Notice(tr('taskNotFound', { number }));
    return;
  }
  await openRow(app, file, 'page');
}

/** Registers the screens; their rows' facts (`TaskScreens`) are returned for the tree. */
export function registerScreens(plugin: Plugin, store: BasesStore, savedViews?: SavedTaskViews): TaskScreens {
  const { app } = plugin;
  const screens = new TaskScreens(app, store, savedViews);
  screens.watch(
    (ref) => plugin.registerEvent(ref),
    (off) => plugin.register(off),
  );
  plugin.registerView(SCREENS_VIEW, (leaf) => new ScreensView(leaf, screens));
  plugin.addCommand({
    id: 'bases-screen-mine',
    name: tr('cmdScreen', { screen: taskSectionName() }),
    icon: TASKS_ICON,
    callback: () => void openScreen(app),
  });
  plugin.registerObsidianProtocolHandler(TASKS_LINK_ACTION, (params) => {
    const to = readTasksLink(params);
    if (!to) return;
    if ('task' in to) void openTaskByNumber(app, store, to.task);
    else void openScreen(app);
  });
  return screens;
}
