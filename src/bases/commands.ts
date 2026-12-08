//                                                                                                        
// actions): a new task, the quick task, a new row in the open base, open «Tasks», and on the current row — mark it
// done, change its status, priority, assignee or due date. No hotkey is set by default (Obsidian's rule for
// plugins: the person sets them in Settings → Hotkeys). The current row is, in order: the row page in the window
// over the view; the row under the pointer (as Linear acts on the hovered row); the row page in the active tab;
// the row last pointed at or tapped, while it is still on screen (the command palette takes the pointer away).
import { Notice, Platform, TFile, type App, type Plugin } from 'obsidian';
import type { FieldSchema } from '../core/bases/fields.ts';
import { isTaskBase } from '../core/bases/screens.ts';
import { openBaseTaskDraft } from './new-mine-task.ts';
import { initialRowTitle } from '../core/bases/row-creation.ts';
import { trackerRoles } from '../core/bases/roles.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { defaultTemplate, rowFromTemplate } from '../platform/bases/row-templates.ts';
import type { SavedTaskViews } from '../platform/bases/saved-task-views.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { openSelectPicker } from '../platform/bases/ui/cells.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { BubaBaseView } from '../platform/bases/ui/view.ts';
import { baseDb } from '../platform/bases/ui/foreign.ts';
import { noteSheetPress } from '../platform/bases/ui/popover.ts';
import { history, historyOf, redo, undo, type Change } from '../platform/bases/ui/history.ts';
import type { History } from '../core/bases/history.ts';
import { locateAny } from '../core/bases/paths.ts';
import { historyFor } from '../platform/bases/engine.ts';
import { QuickAddModal, tasksBaseId } from './quick-add.ts';
import { linkMode, openAnyRow, openRow } from './row-open.ts';
import { markDone, openPriorityPicker, openStatusPicker } from '../platform/bases/ui/status-cell.ts';
import { dateSheet } from '../platform/bases/ui/swipe.ts';
import { isA } from '../platform/dom.ts';

/** A row, a card or a list row of a base view: they carry the path of their row. */
const ROW_EL =
  '.buba-base-row[data-buba-open], .buba-base-list-row[data-buba-open], .buba-base-card[data-buba-open]';
/** A row page (window, tab or side): its root carries the row's path. */
const PAGE_EL = '.buba-base-page[data-row-path]';

/** The row a command acts on, and where its picker opens. */
interface Current {
  file: TFile;
  baseId: string;
  /** The row's element in a view, or the row page. */
  el: HTMLElement;
}

export function registerBaseCommands(plugin: Plugin, store: BasesStore, savedViews?: SavedTaskViews): void {
  const { app } = plugin;
  let last: HTMLElement | null = null;
  const point = (e: Event) => {
    const target = isA(e.target, Element) ? e.target : null;
    if (Platform.isPhone && e.type === 'pointerdown' && target) noteSheetPress(target.ownerDocument);
    const row = target?.closest<HTMLElement>(ROW_EL);
    if (row) last = row;
  };
  //                                                                                                             
  const listen = (doc: Document) => {
    plugin.registerDomEvent(doc, 'mouseover', point, { passive: true });
    plugin.registerDomEvent(doc, 'pointerdown', point, { capture: true, passive: true });
  };
  listen(document);
  plugin.registerEvent(app.workspace.on('window-open', (win) => listen(win.doc)));

  const shown = (el: Element | null | undefined): el is HTMLElement =>
    !!el && el.isConnected && (el as HTMLElement).offsetParent !== null;
  const rowOf = (el: HTMLElement, path: string | undefined): Current | null => {
    const file = path ? app.vault.getFileByPath(path) : null;
    const baseId = file ? store.baseIdOf(file.path) : null;
    if (!file || !baseId || !store.base(baseId)) return null;
    return { file, baseId, el };
  };
  const current = (): Current | null => {
    const modal = activeDocument.querySelector<HTMLElement>(`.modal-container .buba-base-peek ${PAGE_EL}`);
    if (shown(modal)) return rowOf(modal, modal.dataset.rowPath);
    const hovered = [...activeDocument.querySelectorAll<HTMLElement>(`:is(${ROW_EL}):hover`)].pop();
    if (shown(hovered)) return rowOf(hovered, hovered.dataset.bubaOpen);
    const page = app.workspace.getMostRecentLeaf()?.view.containerEl.querySelector<HTMLElement>(PAGE_EL);
    if (shown(page)) return rowOf(page, page.dataset.rowPath);
    if (shown(last)) return rowOf(last, last.dataset.bubaOpen);
    return null;
  };

  /** A command on the current row with the field `pick` chooses; says so when there is no row or field. */
  const onRow = (
    pick: (fields: readonly FieldSchema[]) => FieldSchema | null,
    act: (db: Db, at: HTMLElement, file: TFile, prop: string) => void,
  ): void => {
    const row = current();
    if (!row) return void new Notice(t('cmdNoRow'));
    const field = pick(store.fields(row.baseId));
    if (!field) return void new Notice(t('cmdNoField', { base: store.base(row.baseId)?.name ?? '' }));
    void baseDb(app, store, row.baseId, (f) => void openAnyRow(app, f)).then(({ db }) => {
      // The picker opens at the field's value when the row shows it, else at the row.
      const at = row.el.querySelector<HTMLElement>(`[data-prop="${CSS.escape(field.prop)}"]`) ?? row.el;
      act(db, at, row.file, field.prop);
    });
  };
  const none = () => {};

  // Undo and redo of the bases as commands (R2): the command palette and a phone's toolbar, where there is no Ctrl+Z
  // and no notice after each edit — a property edited, a card dragged. Only while a base is in front: its view in
  // the active tab, or a row page (the window over a view, a tab). The stack is the one Ctrl+Z there takes: the row
  // page's module (`historyFor`, as the row tab), the view's store (its root on the view) — a second module with a
  // root of its own (the tracker) undoes its own steps, not Bases' (R3).
  const rowStack = (path: string | undefined): History<Change> =>
    historyFor(app, (path && app.vault.getFileByPath(path)) || null);
  const inFront = (): History<Change> | null => {
    const peek = activeDocument.querySelector<HTMLElement>(`.modal-container .buba-base-peek ${PAGE_EL}`);
    if (shown(peek)) return rowStack(peek.dataset.rowPath);
    const el = app.workspace.getMostRecentLeaf()?.view.containerEl;
    const page = el?.querySelector<HTMLElement>(PAGE_EL);
    if (shown(page)) return rowStack(page.dataset.rowPath);
    const view = el?.querySelector<HTMLElement>('.buba-base');
    if (shown(view)) return view.dataset.bubaRoot ? historyOf({ root: view.dataset.bubaRoot }) : history;
    return null;
  };
  const step = (run: typeof undo) => (checking: boolean) => {
    const stack = inFront();
    if (!stack) return false;
    if (!checking) void run(stack);
    return true;
  };
  plugin.addCommand({ id: 'bases-undo', name: t('cmdUndo'), icon: 'undo-2', checkCallback: step(undo) });
  plugin.addCommand({ id: 'bases-redo', name: t('cmdRedo'), icon: 'redo-2', checkCallback: step(redo) });
  // The base view's «⋮» on a phone: «Undo» and «Redo» of the bases there too, at the top among the first actions.
  plugin.registerEvent(
    app.workspace.on('file-menu', (menu, file, source) => {
      if (!Platform.isPhone || source !== 'more-options' || !(file instanceof TFile)) return;
      if (file.extension !== 'base' || locateAny(file.path)?.kind !== 'base') return;
      const stack = historyFor(app, file);
      menu.addItem((i) =>
        i
          .setTitle(t('undoAction'))
          .setIcon('undo-2')
          .setSection('open')
          .setDisabled(!stack.canUndo)
          .onClick(() => void undo(stack)),
      );
      menu.addItem((i) =>
        i
          .setTitle(t('redoAction'))
          .setIcon('redo-2')
          .setSection('open')
          .setDisabled(!stack.canRedo)
          .onClick(() => void redo(stack)),
      );
    }),
  );

  plugin.addCommand({
    id: 'bases-new-task',
    name: t('cmdNewTask'),
    callback: () => void newRowIn(app, store, tasksBaseId(store), t('quickAddNoBase'), savedViews),
  });
  plugin.addCommand({
    id: 'bases-new-row',
    name: t('cmdNewRow'),
    callback: () => {
      // The view's own «New», as a click on it: the values of its filter and groups (view.ts `newRow`). The view
      // last pointed at first (a note may hold several), else the first one in the active tab.
      const near = shown(last) ? last.closest('.bases-view') : null;
      const selector = Platform.isPhone ? '.buba-mobile-create' : '.buba-base-new-btn';
      const button: HTMLElement | null | undefined =
        near?.querySelector<HTMLElement>(selector) ??
        app.workspace.getMostRecentLeaf()?.view.containerEl.querySelector<HTMLElement>(selector);
      // The view's «New» is hidden in a locked base: the command refuses as the base does (RI-1).
      if (button?.closest('.is-buba-base-newer')) return void new Notice(t('newerBaseNotice'));
      if (button?.closest('.is-buba-base-locked')) return void new Notice(t('baseLockedNotice'));
      if (shown(button)) return button.click();
      // A row page: a new row of its base.
      const row = current();
      if (row) return void newRowIn(app, store, row.baseId, t('cmdNoBase'), savedViews);
      new Notice(t('cmdNoBase'));
    },
  });
  plugin.addCommand({
    id: 'bases-open-tasks',
    name: t('cmdOpenTasks'),
    callback: () => {
      const id = tasksBaseId(store);
      const file = id ? store.baseFile(id) : null;
      if (!file) return void new Notice(t('quickAddNoBase'));
      void app.workspace.getLeaf(false).openFile(file);
    },
  });
  plugin.addCommand({
    id: 'bases-mark-done',
    name: t('cmdMarkDone'),
    callback: () =>
      onRow(
        (f) => trackerRoles(f).status,
        (db, at, file, prop) => void markDone(db, file, prop, 'complete', at),
      ),
  });
  plugin.addCommand({
    id: 'bases-set-status',
    name: t('cmdSetStatus'),
    callback: () =>
      onRow(
        (f) => trackerRoles(f).status,
        (db, at, file, prop) => openStatusPicker(db, at, file, prop, none),
      ),
  });
  plugin.addCommand({
    id: 'bases-set-priority',
    name: t('cmdSetPriority'),
    callback: () =>
      onRow(
        (f) => trackerRoles(f).priority,
        (db, at, file, prop) => openPriorityPicker(db, at, file, prop, none),
      ),
  });
  plugin.addCommand({
    id: 'bases-set-assignee',
    name: t('cmdSetAssignee'),
    callback: () =>
      onRow(
        //                                                                                            
        (f) =>
          f.find((x) => (x.type === 'select' || x.type === 'multi') && x.people) ?? trackerRoles(f).assignee,
        (db, at, file, prop) => openSelectPicker(db, at, file, prop, none),
      ),
  });
  plugin.addCommand({
    id: 'bases-set-due',
    name: t('cmdSetDue'),
    callback: () =>
      onRow(
        (f) => trackerRoles(f).due,
        (db, at, file, prop) => dateSheet({ app, db }, at, file, prop),
      ),
  });
}

/**
 * A new row of `baseId` — from its default template when it has one (D-6), else with its defaults — opened where its
 * base opens rows, the cursor in the title. The view's «New» does the same (view.ts `newRow`).
 */
export async function newRowIn(
  app: App,
  store: BasesStore,
  baseId: string | null,
  missing: string,
  savedViews?: SavedTaskViews,
): Promise<void> {
  if (!baseId || !store.base(baseId)) return void new Notice(missing);
  const task = isTaskBase(store.base(baseId));
  const created = task ? BubaBaseView.draftReturnFor(app, baseId) : undefined;
  const { db } = await baseDb(app, store, baseId, (f) => void openAnyRow(app, f));
  if (db.rowRefused()) return;
  if (task) return openBaseTaskDraft({ app, store, db, created }, savedViews);
  const tpl = defaultTemplate(app, store, baseId);
  // Ctrl+Z takes the new row back, as the view's «New» does (history.ts).
  const file = await history.batch(async (step) => {
    const title = initialRowTitle('', undefined, tpl?.name);
    const creation = { showOnCreate: true };
    const made = tpl
      ? await rowFromTemplate(
          app,
          store,
          tpl,
          title,
          {},
          undefined,
          undefined,
          undefined,
          undefined,
          creation,
        )
      : await db.createRow(title, {}, baseId, creation);
    step.record({ kind: 'create', app, store, file: made });
    return made;
  });
  await openRow(app, file, linkMode(store, baseId), { focusTitle: true });
}

/** The quick task: into the tasks base open now, else the first one made from the template (stage 6). */
export function quickTask(app: App, store: BasesStore): void {
  void (async () => {
    const active = app.workspace.getActiveFile();
    const here = active ? store.baseIdOf(active.path) : null;
    const baseId = here && store.base(here)?.template === 'tasks' ? here : tasksBaseId(store);
    if (!baseId) {
      new Notice(t('quickAddNoBase'));
      return;
    }
    const { db } = await baseDb(app, store, baseId, (f) => void openAnyRow(app, f));
    new QuickAddModal(app, store, db, () => {}).open();
  })();
}
