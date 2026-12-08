// A single task list across source bases. The originals and their schemas remain in each base.
import {
  ItemView,
  Platform,
  type Modal,
  type TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from 'obsidian';
import { isTaskBase, taskSectionName, TASKS_ICON, TASKS_VIEW_TYPE } from '../core/bases/screens.ts';
import { countRules } from '../core/bases/filter-tree.ts';
import { locateIn } from '../core/bases/paths.ts';
import {
  TASK_NO_GROUP,
  taskViewFilters,
  taskViewList,
  type TaskView,
  type TaskViewCatalog,
} from '../core/bases/task-views.ts';
import { t as tr } from '../core/i18n/dict/bases-roles.ts';
import { t as ts } from '../core/i18n/dict/task-sources.ts';
import type { TaskScreens } from '../platform/bases/screens.ts';
import { taskViewCatalog } from '../platform/bases/task-views.ts';
import { baseItems } from '../platform/bases/ui/base-picker.ts';
import { onDatesChange } from '../platform/bases/ui/cells.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { baseDb } from '../platform/bases/ui/foreign.ts';
import type { Popover } from '../platform/bases/ui/popover.ts';
import { openRoleWindow } from '../platform/bases/ui/role-window.ts';
import { onMiddleClick } from '../platform/middle-click.ts';
import { textButton } from '../platform/ui/text-button.ts';
import { openNewMineTask } from './new-mine-task.ts';
import { MyTasksList } from './my-tasks-list.ts';
import { openAnyRow, openRow } from './row-open.ts';
import { TaskListHeader } from './task-list-header.ts';
import { openTaskSourcesModal } from './task-sources-modal.ts';
import { openTaskViewMenu } from './task-view-menu.ts';
import './screens.css';
import './my-tasks.css';

export const SCREENS_VIEW = TASKS_VIEW_TYPE;

interface CreatedTask {
  file: TFile;
  path: string;
  current(): boolean;
  until: number;
}

export class ScreensView extends ItemView {
  readonly #screens: TaskScreens;
  #view: TaskView = { id: 'mine', preset: 'mine', bases: [] };
  #catalog: TaskViewCatalog | null = null;
  #dbs = new Map<string, Db>();
  #times = new Map<string, number>();
  #order = new Map<string, string[]>();
  #list: MyTasksList | null = null;
  #host: HTMLElement | null = null;
  #menu: Popover | null = null;
  #sources: Modal | null = null;
  #body: HTMLElement | null = null;
  #empty: HTMLElement | null = null;
  #header: TaskListHeader | null = null;
  #searchText = '';
  #searchTimer = 0;
  #pendingScroll = 0;
  #request = 0;
  #creationEvents: AbortController | null = null;
  #interaction = 0;
  #created: CreatedTask | null = null;
  #createdFrame = 0;

  constructor(leaf: WorkspaceLeaf, screens: TaskScreens) {
    super(leaf);
    this.#screens = screens;
    this.navigation = true;
  }

  override getViewType(): string {
    return SCREENS_VIEW;
  }

  override getDisplayText(): string {
    return taskSectionName();
  }

  override getIcon(): string {
    return TASKS_ICON;
  }

  override getState(): Record<string, unknown> {
    return { viewId: 'mine' };
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(this.getState(), result);
    const entry = state as { viewId?: unknown; screen?: unknown } | null;
    if (entry?.viewId !== 'mine' || entry?.screen !== undefined) this.app.workspace.requestSaveLayout();
  }

  override getEphemeralState(): Record<string, unknown> {
    const scroll =
      this.#body?.querySelector<HTMLElement>('.buba-base-list-scroll')?.scrollTop ?? this.#pendingScroll;
    return {
      ...super.getEphemeralState(),
      query: { search: this.#searchText },
      ...(scroll ? { scroll } : {}),
    };
  }

  override setEphemeralState(state: unknown): void {
    super.setEphemeralState(state);
    const entry = state as { query?: { search?: unknown }; scroll?: unknown } | null;
    this.#pendingScroll =
      typeof entry?.scroll === 'number' && Number.isFinite(entry.scroll) ? Math.max(0, entry.scroll) : 0;
    const search = entry?.query?.search;
    if (typeof search !== 'string') return;
    window.clearTimeout(this.#searchTimer);
    this.#searchText = search;
    this.#header?.restoreSearch(search);
    this.#draw();
  }

  #settings(): TaskView {
    const saved = this.#screens.savedViews.snapshot().views.find((v) => v.id === 'mine');
    // The view ID and membership are fixed, even if an older custom preset used another name.
    return { ...saved, id: 'mine', preset: 'mine' };
  }

  override async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('buba-screen', 'buba-my-tasks');
    const events = (this.#creationEvents = new AbortController());
    const stopReveal = (event: Event) => {
      // The form's property menus can sit outside its DOM. While it is being edited, their gestures belong to it.
      const draft = root.doc.querySelector('.buba-mine-draft');
      if (draft && (!draft.querySelector('[aria-busy="true"]') || event.composedPath().includes(draft)))
        return;
      this.#interaction++;
      this.#created = null;
      this.#list?.clearCreatedMark();
    };
    for (const name of ['pointerdown', 'touchstart', 'wheel', 'keydown'])
      root.win.addEventListener(name, stopReveal, { capture: true, signal: events.signal });
    const header = (this.#header = new TaskListHeader(root, {
      search: (value) => {
        const changed = this.#searchText !== value;
        this.#searchText = value;
        if (!changed) return;
        this.#pendingScroll = 0;
        window.clearTimeout(this.#searchTimer);
        if (!value) this.#draw();
        else this.#searchTimer = window.setTimeout(() => this.#draw(), 140);
      },
      menu: (anchor, page) => this.#openMenu(anchor, page),
      sources: () => this.#pickSources(),
      create: () => this.#createTask(),
    }));
    header.restoreSearch(this.#searchText);
    this.#empty = root.createDiv({ cls: 'buba-screen-empty is-hidden' });
    const host = (this.#host = root.createDiv({ cls: 'buba-base-host buba-my-tasks-list' }));
    this.#body = host
      .createDiv({ cls: 'bases-view' })
      .createDiv({ cls: 'buba-base buba-base-view', attr: { 'data-buba-root': this.#screens.store.root } });
    onMiddleClick(
      this.#body,
      (evt) =>
        (evt.target as Element | null)?.closest<HTMLElement>('[data-buba-open]')?.dataset.bubaOpen ?? null,
      (path) => {
        const file = this.app.vault.getFileByPath(path);
        if (file) void openRow(this.app, file, 'page', { newTab: true });
      },
    );
    const invalidateSource = (path?: string) => {
      if (!path?.endsWith('.base')) return false;
      const at = locateIn(this.#screens.store.root, path);
      if (at?.kind !== 'base' || !this.#screens.taskBases().some((base) => base.id === at.baseId))
        return false;
      this.#times.delete(at.baseId);
      return true;
    };
    const sourceChanged = (file: { path: string }, old?: string) => {
      const removed = invalidateSource(old);
      if (invalidateSource(file.path) || removed) void this.#reload();
    };
    this.registerEvent(this.app.vault.on('modify', sourceChanged));
    this.registerEvent(this.app.vault.on('rename', sourceChanged));
    this.registerEvent(this.app.vault.on('delete', sourceChanged));
    this.registerEvent(this.app.vault.on('create', sourceChanged));
    this.register(onDatesChange(() => void this.#reload()));
    this.register(this.#screens.onChange(() => void this.#reload()));
    this.register(
      this.#screens.savedViews.onChange(() => {
        const next = this.#settings();
        if (JSON.stringify(next) === JSON.stringify(this.#view)) return;
        this.#view = next;
        void this.#reload();
      }),
    );
    await this.#screens.savedViews.ready();
    if (!this.#body) return;
    this.#view = this.#settings();
    await this.#reload();
  }

  #createTask(): void {
    void openNewMineTask(
      this.app,
      this.#screens,
      () => this.#screens.savedViews.mineSources(),
      this.#afterCreate(),
      (id) => this.#dbs.get(id),
      () => this.#pickSources(),
    );
  }

  #afterCreate(): (file: TFile) => void {
    const body = this.#body;
    const view = this.#view;
    const search = this.#searchText;
    const interaction = this.#interaction;
    const current = () =>
      !!body &&
      this.#body === body &&
      this.#view === view &&
      this.#searchText === search &&
      this.#interaction === interaction &&
      this.app.workspace.getMostRecentLeaf() === this.leaf;
    return (file) => {
      if (!current()) return;
      this.#created = { file, path: file.path, current, until: performance.now() + 2000 };
      this.#draw();
    };
  }

  #openMenu(anchor: HTMLElement, page?: 'filters' | 'sort'): void {
    if (!this.#catalog) return;
    this.#menu?.close(false);
    this.#menu = openTaskViewMenu(
      this.app,
      anchor,
      {
        store: this.#screens.savedViews,
        catalog: () => this.#catalog!,
        phone: () => Platform.isPhone,
        databases: () => this.#dbs,
        groups: (view) =>
          taskViewList(
            view,
            this.#screens.facts(this.#dbs.keys()),
            { bases: null, search: '' },
            this.#catalog!,
            true,
          ),
        hasSubitems: () => [...this.#dbs.values()].some((db) => !!db.subitemsField()),
      },
      page,
    );
  }

  #pickSources(): void {
    if (!this.#catalog) return;
    const sources = baseItems(this.#screens.store, isTaskBase);
    const before = this.#view.bases;
    this.#sources?.close();
    this.#sources = openTaskSourcesModal(this.app, {
      sources,
      selectedIds: before ?? sources.map((b) => b.id),
      onSave: async (ids) => {
        // Merely confirming a legacy 'all' selection preserves its inclusion of future sources.
        const bases = !before && ids.length === sources.length && sources.length ? undefined : ids;
        await this.#screens.savedViews.update('mine', { bases }, { bases: before });
      },
    });
  }

  async #reload(): Promise<void> {
    if (!this.#body) return;
    const request = ++this.#request;
    const selected = this.#view.bases && new Set(this.#view.bases);
    const sources = this.#screens.taskBases().filter((b) => !selected || selected.has(b.id));
    const dbs = new Map<string, Db>();
    const times = new Map<string, number>();
    for (const base of sources) {
      const time = this.#screens.store.baseFile(base.id)?.stat.mtime ?? 0;
      const current = this.#times.get(base.id) === time ? this.#dbs.get(base.id) : undefined;
      let db = current;
      if (!db) {
        const source: Awaited<ReturnType<typeof baseDb>> = await baseDb(
          this.app,
          this.#screens.store,
          base.id,
          (file) => {
            if (this.#screens.store.baseIdOf(file.path) !== base.id) {
              void openAnyRow(this.app, file);
              return;
            }
            void openRow(this.app, file, this.#view.openIn ?? 'center', {
              db: source.db,
              props: source.props,
              fromView: true,
              siblings: () => this.#order.get(base.id) ?? [],
            });
          },
        );
        db = source.db;
      }
      if (request !== this.#request) return;
      dbs.set(base.id, db);
      times.set(base.id, time);
    }
    const catalog = taskViewCatalog(this.#screens, dbs, sources, this.#view);
    if (JSON.stringify(catalog.fields) !== JSON.stringify(this.#catalog?.fields)) this.#menu?.close();
    this.#catalog = catalog;
    this.#dbs = dbs;
    this.#times = times;
    this.#draw();
  }

  #draw(): void {
    const root = this.#body;
    if (!root || !this.#catalog || !this.#empty) return;
    const empty = this.#empty;
    const filterCount = countRules(taskViewFilters(this.#view));
    const facts = this.#dbs.size ? this.#screens.facts(this.#dbs.keys()) : [];
    const sections = this.#dbs.size
      ? taskViewList(this.#view, facts, { bases: null, search: this.#searchText }, this.#catalog)
      : [];
    // RowModal navigates siblings with the database it was opened with.
    const bySource = new Map<string, Set<string>>();
    for (const section of sections)
      for (const fact of section.items) {
        const paths = bySource.get(fact.baseId);
        if (paths) paths.add(fact.path);
        else bySource.set(fact.baseId, new Set([fact.path]));
      }
    this.#order = new Map([...bySource].map(([id, paths]) => [id, [...paths]]));
    empty.toggleClass('is-hidden', sections.length > 0);
    this.#host?.toggleClass('is-hidden', !sections.length);
    this.#header?.update(
      [...bySource.values()].reduce((sum, paths) => sum + paths.size, 0),
      filterCount,
      !!(this.#view.sorts?.length ?? this.#view.sort),
      !!this.#view.group && this.#view.group !== TASK_NO_GROUP,
    );
    const created = this.#created;
    if (created && (!created.current() || performance.now() > created.until)) this.#created = null;
    else if (created && facts.some((fact) => fact.path === created.path)) {
      // A row excluded by this projection is settled too. Searching or clearing a filter later should not jump.
      this.#created = null;
      if (sections.some((section) => section.items.some((fact) => fact.path === created.path))) {
        root.win.cancelAnimationFrame(this.#createdFrame);
        this.#createdFrame = root.win.requestAnimationFrame(() => {
          this.#createdFrame = 0;
          if (created.current() && created.file.path === created.path)
            this.#list?.revealCreated(created.file);
        });
      }
    }
    if (sections.length) {
      this.#list ??= new MyTasksList(this.app, root, this.#screens, {
        open: () => this.#createTask(),
        afterCreate: () => this.#afterCreate(),
      });
      this.#list.set(this.#view, sections, this.#catalog, this.#dbs);
      if (this.#pendingScroll) {
        const scroller = root.querySelector<HTMLElement>('.buba-base-list-scroll');
        if (scroller) {
          scroller.scrollTop = this.#pendingScroll;
          this.#pendingScroll = 0;
        }
      }
      return;
    }
    this.#list?.destroy();
    this.#list = null;
    empty.empty();
    if (!this.#screens.taskBases().length) {
      empty.createDiv({ cls: 'buba-screen-empty-text', text: tr('screenNoRole') });
      const roleless = this.#screens.roleless();
      if (!roleless.length) empty.createDiv({ cls: 'buba-screen-empty-hint', text: tr('screenNoBase') });
      for (const base of roleless)
        textButton(empty, tr('screenTurnOn', { base: base.name }), 'normal', {
          onClick: () => openRoleWindow(this.app, this.#screens.store, base.id),
        });
    } else if (!this.#dbs.size) {
      empty.createDiv({ cls: 'buba-screen-empty-text', text: ts('noneSelected') });
      textButton(
        empty,
        ts('title'),
        'normal',
        { icon: 'database', onClick: () => this.#pickSources() },
        'buba-my-tasks-select-sources',
      );
    } else {
      empty.createDiv({
        cls: 'buba-screen-empty-text',
        text: tr(this.#searchText.trim() || filterCount ? 'screenNothingFound' : 'screenEmptyMine'),
      });
    }
  }

  override async onClose(): Promise<void> {
    this.#request++;
    this.#creationEvents?.abort();
    this.#creationEvents = null;
    this.#created = null;
    this.contentEl.win.cancelAnimationFrame(this.#createdFrame);
    this.#createdFrame = 0;
    window.clearTimeout(this.#searchTimer);
    this.#sources?.close();
    this.#sources = null;
    this.#menu?.close(false);
    this.#menu = null;
    this.#list?.destroy();
    this.#list = null;
    this.#body = null;
    this.#host = null;
    this.#header?.destroy();
    this.#header = null;
    this.#catalog = null;
    this.#dbs.clear();
    this.#times.clear();
    this.contentEl.empty();
  }
}
