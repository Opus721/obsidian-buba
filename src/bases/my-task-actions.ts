import { Notice, Platform, type App, type Menu, type TFile } from 'obsidian';
import { noteKey } from '../core/bases/fields.ts';
import type { GroupPrefs } from '../core/bases/groups.ts';
import { closedGroup } from '../core/bases/row-drop.ts';
import { initialRowTitle, type RowCreation } from '../core/bases/row-creation.ts';
import { type TaskView, type TaskViewCatalog } from '../core/bases/task-views.ts';
import { t } from '../core/i18n/dict/bases.ts';
import type { TaskScreens } from '../platform/bases/screens.ts';
import type { GroupData } from '../platform/bases/ui/ctx.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import type { RowsLayout } from '../platform/bases/ui/rows-layout.ts';
import { basePageProps } from '../platform/bases/ui/foreign.ts';
import { defaultTemplate } from '../platform/bases/row-templates.ts';
import { RowsController } from '../platform/bases/ui/row-select.ts';
import { rowActionsMenu } from '../platform/bases/ui/row-actions-menu.ts';
import { duplicateRow } from '../platform/bases/row-duplicate.ts';
import { historyOf } from '../platform/bases/ui/history.ts';
import type { RowMenuAt } from '../platform/row-menus.ts';
import { createAssignedTask, mineAssignment, openNewMineTask, writableKey } from './new-mine-task.ts';
import { openRow } from './row-open.ts';

interface TaskActionsHost {
  app: App;
  root: HTMLElement;
  db: Db;
  screens: TaskScreens;
  source(this: void, file: TFile): Db | null;
  view(this: void): TaskView & { groupPrefs?: Record<string, GroupPrefs> };
  groupLink(this: void, file: TFile, path: string): string | null;
  catalog(this: void): TaskViewCatalog;
  layout(this: void): RowsLayout | null;
  redraw(this: void): void;
  afterCreate(this: void): (file: TFile) => void;
}

/** The aggregate has an order for navigation but no persisted manual rank or single destination base. */
export class MyTaskActions {
  readonly rows: RowsController;
  readonly #host: TaskActionsHost;
  readonly #events = new AbortController();

  constructor(host: TaskActionsHost) {
    this.#host = host;
    this.rows = new RowsController({
      ...host,
      store: host.screens.store,
      sources: {
        db: host.source,
        groupProperty: (file, group) => this.#groupProperty(file, group),
        linkKey: host.groupLink,
      },
      order: () => host.layout()?.order() ?? [],
      indexOf: (p) => host.layout()?.indexOf(p) ?? -1,
      scroller: () => host.layout()?.scroller ?? null,
      groupAt: (key) => host.layout()?.groupAt(key) ?? null,
      groupsOf: (path) => host.layout()?.groupsOf(path) ?? [],
      grouping: (g) => (g.prop ? { prop: g.prop, closed: false } : null),
      activeDropView: host.view,
      manual: () => false,
      shown: () => [],
      duplicate: (files) => void this.duplicate(files),
      open: (file) => host.source(file)?.openRow(file),
      peek: (file, closed) => {
        const db = host.source(file);
        if (db)
          void openRow(host.app, file, 'center', {
            db,
            props: () => basePageProps(db),
            fromView: true,
            spaceCloses: true,
            closed,
            siblings: () =>
              host
                .layout()
                ?.order()
                .filter((path) => host.screens.store.baseIdOf(path) === db.baseId) ?? [],
          });
      },
      cellText: (file) => host.source(file)?.title(file) ?? '',
    });
    this.rows.attach((el, type, fn, capture) =>
      el.addEventListener(type, fn, { capture, signal: this.#events.signal }),
    );
  }

  #groupProperty(file: TFile, group: GroupData): string | null {
    const { view, source, catalog } = this.#host;
    const db = source(file);
    const current = view();
    const key = current.group;
    if (!db || db.baseLocked() || !key || group.prop !== key) return null;
    // A nested child follows its parent across sections regardless of its own grouping field.
    const layout = this.#host.layout();
    const sourceGroup = layout?.groupOf(file.path);
    if (sourceGroup && (layout?.dropDepth(file.path, sourceGroup) ?? 0) > 0) return null;
    const field = catalog().resolve(db.baseId, key);
    const prefs = current.groupPrefs?.[key];
    if (
      (field?.type === 'status' && prefs?.by === 'group') ||
      (field?.type === 'text' && prefs?.by === 'letter') ||
      (field?.type === 'date' && prefs?.dates) ||
      !field ||
      !writableKey(field) ||
      field.reverseOf ||
      closedGroup(group, field.type) ||
      field.type === 'files' ||
      field.type === 'repeat' ||
      field.id === db.subitemsField()?.id
    )
      return null;
    if (
      group.key &&
      ['select', 'multi', 'status'].includes(field.type) &&
      !field.people &&
      !field.options?.some((o) => o.name === group.key)
    )
      return null;
    if (group.key && field.type === 'relation' && db.store.baseIdOf(group.key) !== db.relatedBase(field))
      return null;
    return field.prop;
  }

  files(path: string): TFile[] {
    const file = this.#host.app.vault.getFileByPath(path);
    return this.rows.selection.has(path) ? this.rows.chosenFiles() : file ? [file] : [];
  }

  canCarry(path: string): boolean {
    const layout = this.#host.layout();
    const from = layout?.groupOf(path);
    if (!layout || !from || !from.prop) return false;
    const files = this.files(path);
    return layout.hasDropGroup((to) => this.rows.aggregateTarget(files, path, from, to));
  }

  canCreate(file: TFile, child: boolean): boolean {
    const db = this.#host.source(file);
    if (!db || !mineAssignment(db.store, db.baseId)) return false;
    const parent = db.subitemsField();
    return !child || !!(parent && writableKey(parent));
  }

  async create(anchor: TFile, parent?: TFile, draft?: RowCreation): Promise<void> {
    const { app, source, layout, view, catalog } = this.#host;
    const db = source(anchor);
    const target = db && mineAssignment(db.store, db.baseId);
    try {
      if (!db || !target || (parent && source(parent) !== db)) throw new Error(t('saveFailed'));
      if (parent && !Platform.isPhone && !draft) {
        layout()?.createSubitem(parent);
        return;
      }
      const values: Record<string, unknown> = {};
      const grouping = view().group;
      const groupField = grouping && catalog().resolve(db.baseId, grouping);
      if (groupField && !closedGroup({ key: '' }, groupField.type) && !groupField.reverseOf) {
        const key = writableKey(groupField);
        const value = db.raw(anchor, groupField.prop);
        if (key && value != null) values[key] = value;
      }
      const lockedKeys: string[] = [];
      if (parent) {
        const field = db.subitemsField();
        const key = field && writableKey(field);
        if (!key) throw new Error(t('saveFailed'));
        values[key] = db.rowLink(parent);
        lockedKeys.push(key);
      }
      if (draft) await createAssignedTask(app, db.store, db.baseId, target, values, draft);
      else {
        const anchorPath = anchor.path;
        const parentPath = parent?.path;
        await openNewMineTask(
          app,
          this.#host.screens,
          () => this.#host.screens.savedViews.mineSources(),
          this.#host.afterCreate(),
          (id) => (id === db.baseId ? db : undefined),
          undefined,
          {
            id: db.baseId,
            fixedBase: true,
            lockedKeys,
            values,
            current: () =>
              app.vault.getFileByPath(anchorPath) === anchor &&
              source(anchor)?.baseId === db.baseId &&
              (!parent ||
                (app.vault.getFileByPath(parentPath!) === parent &&
                  source(parent)?.baseId === db.baseId &&
                  lockedKeys[0] === noteKey(db.subitemsField()?.prop ?? ''))),
          },
        );
      }
    } catch (error) {
      new Notice(t('newRowFailed', { error: String(error) }));
      if (draft) throw error;
    }
  }

  title(anchor?: TFile): string {
    const db = anchor && this.#host.source(anchor);
    const template = db && defaultTemplate(db.app, db.store, db.baseId);
    return initialRowTitle('', undefined, template?.name);
  }

  async duplicate(files: readonly TFile[]): Promise<void> {
    if (!this.rows.writable(files)) return;
    const {
      app,
      screens: { store },
    } = this.#host;
    try {
      await historyOf(store).batch(async (step) => {
        for (const file of files) {
          if (!this.#host.source(file) || !this.rows.writable([file])) throw new Error(t('saveFailed'));
          const copy = await duplicateRow(app, store, file);
          step.record({ kind: 'create', app, store, file: copy });
        }
      });
    } catch (error) {
      new Notice(t('duplicateFailed', { error: String(error) }));
    }
  }

  menu(at: RowMenuAt, file: TFile, extra?: (menu: Menu) => void): void {
    const db = this.#host.source(file);
    if (db)
      rowActionsMenu(
        at,
        file,
        db,
        this.rows,
        {
          newTab: (row) => void openRow(this.#host.app, row, 'page', { newTab: true }),
          duplicate: (files) => void this.duplicate(files),
          canSubitem: (row) => this.canCreate(row, true),
          subitem: (row) => void this.create(row, row),
        },
        extra,
      );
  }

  destroy(): void {
    this.#events.abort();
    this.rows.destroy();
  }
}
