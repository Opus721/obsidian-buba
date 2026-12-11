import { Notice, Platform, type App, type TFile } from 'obsidian';
import { TITLE_PROP } from '../core/bases/fields.ts';
import { plainText } from '../core/bases/values.ts';
import type { TaskFact } from '../core/bases/screens.ts';
import { parseGroupPrefs, toggleGroup, type GroupPrefs } from '../core/bases/groups.ts';
import { listPropertyOrder } from '../core/bases/order.ts';
import { optionColorCss } from '../core/bases/colors.ts';
import { subitemsMode } from '../core/bases/subitems.ts';
import { taskListTree } from '../core/bases/task-list-tree.ts';
import { taskRowDefaults } from '../core/bases/task-row-columns.ts';
import type { TaskView, TaskViewCatalog, TaskViewSection } from '../core/bases/task-views.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { t as tr } from '../core/i18n/dict/bases-roles.ts';
import type { Entry } from '../platform/bases/api.ts';
import type { TaskScreens } from '../platform/bases/screens.ts';
import { editValue } from '../platform/bases/ui/cells.ts';
import type { GroupData, ViewCtx } from '../platform/bases/ui/ctx.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { RowsLayout } from '../platform/bases/ui/rows-layout.ts';
import { statusMark } from '../platform/bases/ui/status-cell.ts';
import { MyTaskActions } from './my-task-actions.ts';
import { TaskListSources } from './task-list-sources.ts';

interface TaskListCreation {
  open: () => void;
  afterCreate(): (file: TFile) => void;
}

export class MyTasksList {
  readonly #app: App;
  readonly #root: HTMLElement;
  readonly #screens: TaskScreens;
  readonly #resize: ResizeObserver;
  #foldWrites: Promise<void> = Promise.resolve();
  #phone = Platform.isPhone;
  readonly #open = new Map<string, boolean>();
  #catalog!: TaskViewCatalog;
  readonly #facts = new Map<string, TaskFact>();
  #actions: MyTaskActions | null = null;
  #layout: RowsLayout | null = null;
  #sources: TaskListSources | null = null;
  #dbs = new Map<string, Db>();
  #sections: readonly TaskViewSection[] = [];
  #view: TaskView = { id: 'mine', preset: 'mine' };
  #shape = '';
  #epoch = 0;
  #frame = 0;
  #createdMark = '';
  #createdTimer = 0;
  readonly #revealedGroups = new Set<string>();

  readonly #creation?: TaskListCreation;
  constructor(app: App, root: HTMLElement, screens: TaskScreens, creation?: TaskListCreation) {
    this.#creation = creation;
    this.#app = app;
    this.#root = root;
    this.#screens = screens;
    this.#resize = new ResizeObserver(() => {
      if (this.#layout && this.#phone !== Platform.isPhone)
        this.set(this.#view, this.#sections, this.#catalog, this.#dbs);
      else this.#schedule();
    });
    this.#resize.observe(root);
  }

  set(
    view: TaskView,
    sections: readonly TaskViewSection[],
    catalog: TaskViewCatalog,
    dbs: ReadonlyMap<string, Db>,
  ): void {
    const phone = (this.#phone = Platform.isPhone);
    const fields = new Set(catalog.fields.map((field) => field.key));
    const order = [...new Set((phone ? view.phone : view.desktop) ?? taskRowDefaults(phone))]
      .filter((key) => fields.has(key) || [...dbs.keys()].some((id) => catalog.resolve(id, key)))
      .map((key) => (key === 'title' ? TITLE_PROP : key));
    if (!order.includes(TITLE_PROP)) order.unshift(TITLE_PROP);
    const shape = JSON.stringify([
      view.id,
      phone,
      order,
      view.listDensity,
      view.listHoverReveal,
      view.listPin,
      view.phoneTwoLines,
      catalog.fields,
      [...dbs.keys()].map((id) => this.#screens.store.fields(id)),
    ]);
    const switched = this.#view.id !== view.id;
    if (switched) this.#open.clear();
    if (this.#view !== view) this.#revealedGroups.clear();
    this.#catalog = catalog;
    this.#view = view;
    this.#sections = sections;
    if (shape !== this.#shape || [...dbs].some(([id, db]) => this.#dbs.get(id) !== db)) {
      const scroll = this.#layout && this.#layout.scroller.scrollTop;
      this.#actions?.destroy();
      this.#actions = null;
      this.#layout?.destroy();
      this.#layout = null;
      this.#sources?.dispose();
      this.#sources = null;
      this.#shape = shape;
      this.#dbs = new Map(dbs);
      const first = dbs.values().next().value;
      if (first) {
        const sources = new TaskListSources(catalog, dbs, order, (path) =>
          this.#screens.store.baseIdOf(path),
        );
        this.#sources = sources;
        this.#actions = new MyTaskActions({
          app: this.#app,
          root: this.#root,
          db: first,
          screens: this.#screens,
          source: (file) => {
            if (this.#app.vault.getFileByPath(file.path) !== file) return null;
            const id = this.#screens.store.baseIdOf(file.path);
            return id && this.#dbs.has(id) ? sources.db(file) : null;
          },
          groupLink: (file, path) => {
            const fact = this.#facts.get(file.path);
            return fact ? (this.#catalog.link?.(fact, path, this.#view.group)?.path ?? null) : null;
          },
          layout: () => this.#layout,
          view: () => this.#view,
          catalog: () => this.#catalog,
          redraw: () => this.#draw(),
          afterCreate: () => this.#creation?.afterCreate() ?? (() => {}),
        });
        const shown = listPropertyOrder(order, (key) => sources.schema(key).type, phone);
        this.#layout = new RowsLayout(this.#context(first, shown), this.#root, 'list', shown, sources);
        this.#layout.scroller.addEventListener('scroll', () => this.#schedule(), { passive: true });
        this.#draw();
        if (!switched && scroll) this.#layout.scroller.scrollTop = scroll;
        this.#schedule();
        return;
      }
    }
    this.#draw();
  }

  /** The list has already applied its filters. Expand only the matching branch, then use the virtual row's key. */
  revealCreated(file: TFile): boolean {
    const { path } = file;
    const layout = this.#layout;
    if (!layout || this.#app.vault.getFileByPath(path) !== file || !this.#facts.has(path)) return false;
    if (layout.indexOf(path) < 0) this.#draw(path);
    const row = layout.revealCreated(path);
    if (!row) return false;
    this.clearCreatedMark();
    this.#createdMark = row.dataset.vkey ?? '';
    row.addClass('is-buba-just-created');
    this.#createdTimer = this.#root.win.setTimeout(() => this.clearCreatedMark(), 2200);
    this.#actions?.rows.focusCreated(path, row);
    return true;
  }

  clearCreatedMark(): void {
    if (!this.#createdTimer) return;
    this.#root.win.clearTimeout(this.#createdTimer);
    this.#createdTimer = 0;
    this.#createdMark = '';
    for (const row of this.#root.querySelectorAll('.is-buba-just-created'))
      row.removeClass('is-buba-just-created');
  }

  #draw(reveal?: string): void {
    if (!this.#layout || !this.#sources) return;
    this.#epoch++;
    const view = this.#view;
    const byPath = new Map<string, Entry>();
    this.#facts.clear();
    const rows = this.#sections.map((section) =>
      section.items.flatMap((fact) => {
        let entry = byPath.get(fact.path);
        if (entry) return [entry];
        const file = this.#app.vault.getFileByPath(fact.path);
        if (!file || this.#screens.store.baseIdOf(file.path) !== fact.baseId || !this.#dbs.has(fact.baseId))
          return [];
        entry = { file, text: (p) => plainText(this.#sources!.db(file).raw(file, p)) };
        byPath.set(fact.path, entry);
        this.#facts.set(fact.path, fact);
        return [entry];
      }),
    );
    const mode = subitemsMode(view.subitemsShow, view.subitemsInclude);
    const hasTree = mode.show !== 'off' && [...this.#dbs.values()].some((db) => db.subitemsField());
    const parent = (entry: Entry) => this.#sources!.db(entry.file).parentRow(entry.file)?.path ?? null;
    const revealParents = new Set<string>();
    if (hasTree && mode.show === 'nested' && reveal) {
      let child = byPath.get(reveal);
      while (child) {
        const path = parent(child);
        if (!path || path === reveal || revealParents.has(path) || !byPath.has(path)) break;
        revealParents.add(path);
        child = byPath.get(path);
      }
    }
    const tree = hasTree
      ? taskListTree(
          rows,
          (e) => e.file.path,
          parent,
          mode,
          (path) => revealParents.has(path) || (this.#open.get(path) ?? false),
        )
      : null;
    const grouped = this.#sections.some((s) => s.key !== undefined || s.group !== 'all');
    const groups: GroupData[] = [];
    const property = grouped ? (view.group ?? 'status') : null;
    for (const [i, section] of this.#sections.entries()) {
      const entries = (tree?.groups ?? rows)[i]!;
      if (!entries.length && section.items.length) continue;
      const key = section.key ?? section.group;
      const look = section.group;
      const label =
        section.label ??
        (look === 'progress'
          ? tr('screenGroupProgress')
          : look === 'todo'
            ? tr('screenGroupTodo')
            : look === 'backlog'
              ? tr('screenGroupBacklog')
              : '');
      const color = section.color ?? (look === 'progress' ? 'yellow' : 'gray');
      const mark = section.look ?? (look === 'all' ? undefined : look);
      groups.push({
        key,
        entries,
        ...(section.key !== undefined && property ? { prop: property } : {}),
        values: {},
        sample: section.sample,
        color: section.color,
        collapsed:
          !!property &&
          !this.#revealedGroups.has(key) &&
          view.groupPrefs?.[property]?.collapsed.includes(key) === true,
        ...(view.groupLines && grouped
          ? {
              line: optionColorCss(color) ?? 'var(--background-modifier-border-hover)',
            }
          : {}),
        label(el) {
          if (mark) statusMark(el, mark, color);
          el.createSpan({ text: label });
        },
      });
    }
    if (reveal) {
      const group = groups.find(
        (g) =>
          g.entries.some((entry) => entry.file.path === reveal) &&
          (!tree || tree.arrange(g.entries).some(({ item }) => item.file.path === reveal)),
      );
      if (group) {
        if (group.collapsed) {
          this.#revealedGroups.add(group.key);
          group.collapsed = false;
        }
        for (const path of revealParents) this.#open.set(path, true);
      } else revealParents.clear();
    }
    this.#layout.setData(groups, property, tree?.arrange ?? null, mode.show === 'nested');
    this.#actions?.rows.sync();
    this.#schedule();
  }

  #context(db: Db, columns: string[]): ViewCtx {
    const app = this.#app;
    const actions = this.#actions!;
    const open = (file: TFile) => this.#sources!.db(file).openRow(file);
    return {
      app,
      db,
      shown: () => columns,
      alignColumns: () => true,
      listDensity: () => this.#view.listDensity ?? 'medium',
      listHoverReveal: () => this.#view.listHoverReveal !== false,
      listPin: () => this.#view.listPin ?? null,
      phoneTwoLines: () => !!this.#view.phoneTwoLines,
      openRow: open,
      rowMenu: (at, file, extra) => actions.menu(at, file, extra),
      editAt: (el, file, prop, list, key) => {
        const source = this.#sources!.db(file);
        const type = source.schema(prop).type;
        if (type === 'file' || (type !== 'relation' && type !== 'rollup' && source.rowRefused())) return;
        if (type === 'checkbox') {
          source.put(file, prop, source.raw(file, prop) !== true);
          return;
        }
        list.pin(key);
        editValue(
          source,
          el,
          file,
          prop,
          () => {
            list.unpin(key);
            list.invalidate(key);
            this.#schedule();
          },
          () => list.refresh(key),
        );
      },
      toggleCollapsed: (prop, key) => {
        if (this.#revealedGroups.delete(key)) this.#draw();
        else this.#saveGroup(prop, (prefs) => toggleGroup(prefs, 'collapsed', key));
      },
      toggleItem: (path, open, defer) => {
        this.#open.set(path, open ?? !this.#open.get(path));
        if (!defer) this.#draw();
      },
      itemOpen: (path, initial) => this.#open.get(path) ?? initial,
      rowVersion: () => String(this.#epoch),
      dataEpoch: () => this.#epoch,
      requestUpdate: () => this.#schedule(),
      redraw: () => this.#draw(),
      outsideFilter: () => false,
      rowTint: () => null,
      markRow: (el, key) => {
        actions.rows.markCursor(el, key);
        if (key === this.#createdMark) el.addClass('is-buba-just-created');
      },
      // The aggregate has no schema, table header, or unambiguous destination for a new row.
      searching: () => false,
      searchText: () => '',
      clearSearch() {},
      frozenColumns: () => 0,
      locked: () => false,
      width: () => 0,
      setWidth() {},
      setShownOrder() {},
      creationTitle: (_values, anchor) => actions.title(anchor),
      canCreateNext: (file, child) => actions.canCreate(file, child),
      newRow: async (_values, opts) => {
        if (opts?.after) await actions.create(opts.after, undefined, opts.draft);
        else this.#creation?.open();
      },
      newSubitem: (parent, _values, opts) => actions.create(opts?.after ?? parent, parent, opts?.draft),
      manualOrder: () => false,
      isSelected: (path) => actions.rows.selection.has(path),
      toggleSelected: (path, range) => actions.rows.choose(path, { toggle: true, range }),
      toggleAllSelected: () => actions.rows.toggleAll(),
      canCarryRow: (path) => actions.canCarry(path),
      dragRows: (evt, path) => actions.rows.drag(evt, path),
      dropRow: (path, from, at) => void actions.rows.dropChosen(actions.files(path), path, from, at, true),
      rowGoes: (from, to, path) =>
        !!path && actions.rows.aggregateTarget(actions.files(path), path, from, to),
      rowPosition: () => 'unavailable',
      rowCarried: (from) => actions.rows.tellSorted(from),
      fieldMenu() {},
      createProperty() {},
      summaryKey: () => null,
      setSummaryKey() {},
      summary: () => '',
      groupPrefs: (prop) => this.#view.groupPrefs?.[prop] ?? parseGroupPrefs(null),
      setGroupPrefs: (prop, prefs) => this.#saveGroup(prop, () => prefs),
    };
  }

  #saveGroup(prop: string, next: (prefs: GroupPrefs) => GroupPrefs): void {
    const store = this.#screens.savedViews;
    // Rapid folds compose on the last successful write; an external edit is checked by the store.
    this.#foldWrites = this.#foldWrites
      .then(async () => {
        const before = store.snapshot().views.find((v) => v.id === 'mine')?.groupPrefs;
        const prefs = next(before?.[prop] ?? parseGroupPrefs(null));
        await store.update('mine', { groupPrefs: { ...before, [prop]: prefs } }, { groupPrefs: before });
      })
      .catch(() => {
        new Notice(t('saveFailed'));
      });
  }

  #schedule(): void {
    if (!this.#layout || this.#frame) return;
    this.#frame = this.#root.win.requestAnimationFrame(() => {
      this.#frame = 0;
      const box = this.#layout?.scroller.getBoundingClientRect();
      if (box) this.#layout?.update(Math.max(0, box.top), Math.min(box.bottom, this.#root.win.innerHeight));
    });
  }

  destroy(): void {
    this.clearCreatedMark();
    this.#actions?.destroy();
    this.#actions = null;
    this.#resize.disconnect();
    this.#root.win.cancelAnimationFrame(this.#frame);
    this.#layout?.destroy();
    this.#layout = null;
    this.#sources?.dispose();
    this.#sources = null;
  }
}
