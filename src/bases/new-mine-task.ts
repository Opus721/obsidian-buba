import { Notice, type App, type TFile } from 'obsidian';
import { newerField, noteKey, type FieldSchema } from '../core/bases/fields.ts';
import { sameName } from '../core/bases/people.ts';
import { roleOptions } from '../core/bases/roles.ts';
import { CREATED_BY_KEY, newRowValues, SERVICE_KEYS, type Frontmatter } from '../core/bases/row.ts';
import { initialRowTitle, type RowCreation } from '../core/bases/row-creation.ts';
import { templateValues } from '../core/bases/row-templates.ts';
import { isTaskBase, screenFields } from '../core/bases/screens.ts';
import { groupOf, statusDefault, statusOption, toggledStatus } from '../core/bases/status.ts';
import { t as basesText } from '../core/i18n/dict/bases.ts';
import { t } from '../core/i18n/dict/task-creation.ts';
import { defaultTemplate, rowFromTemplate, rowTemplates } from '../platform/bases/row-templates.ts';
import type { SavedTaskViews } from '../platform/bases/saved-task-views.ts';
import type { TaskScreens } from '../platform/bases/screens.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { baseItems } from '../platform/bases/ui/base-picker.ts';
import type { TaskDraftContext, TaskDraftHost } from '../platform/bases/ui/task-draft-host.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { historyOf } from '../platform/bases/ui/history.ts';

import { MineTaskDraft, type MineDraftSource } from './mine-task-draft.ts';
import { openMineDraft } from './mine-task-composer.ts';

const LAST_SOURCE = 'buba:my-tasks:last-created-base';
const creating = new WeakSet<BasesStore>();

export function writableKey(field: FieldSchema): string | null {
  const key = noteKey(field.prop);
  return key && key !== CREATED_BY_KEY && !SERVICE_KEYS.has(key) && !newerField(field) ? key : null;
}

export function mineAssignment(store: BasesStore, baseId: string) {
  if (store.refusal(baseId, 'row-write')) return null;
  const fields = store.fields(baseId);
  const screen = screenFields(store.base(baseId), fields);
  if (!screen) return null;
  const assignee = screen.assignee;
  if (assignee?.type !== 'select' && assignee?.type !== 'multi') return null;
  const key = writableKey(assignee);
  if (!key) return null;

  const owner = store.people?.me().name;
  const named =
    owner && (assignee.people ? owner : assignee.options?.find((o) => sameName(o.name, owner))?.name);
  const name = named || roleOptions.me(assignee)?.name;
  if (!name?.trim()) return null;

  const status = screen.status;
  const values: Frontmatter = { [key]: assignee.type === 'multi' ? [name] : name };
  return { fields, values, status, assignee };
}

/** An ordinary default stays in place, but a finished template or field default would hide the new task. */
function keepOpen(values: Frontmatter, status: FieldSchema | null, template: Frontmatter): void {
  if (!status) return;
  const key = writableKey(status);
  if (!key) return;
  const initial = values[key] ?? template[key] ?? statusDefault(status);
  if (groupOf(statusOption(status.options, initial)) === 'done') values[key] = toggledStatus(status, initial);
}

/** Top-level and inline tasks share assignment, template defaults and the creation undo step. */
export async function createAssignedTask(
  app: App,
  store: BasesStore,
  baseId: string,
  target: NonNullable<ReturnType<typeof mineAssignment>>,
  inherited: Frontmatter = {},
  draft?: RowCreation,
  confirmDraft?: () => void,
): Promise<TFile> {
  const template = defaultTemplate(app, store, baseId);
  const frontmatter = template && app.metadataCache.getFileCache(template.file)?.frontmatter;
  const values = { ...inherited, ...target.values };
  keepOpen(values, target.status, templateValues(frontmatter || null));
  const title = () => initialRowTitle(draft?.title, undefined, template?.name);
  const creation = { showOnCreate: true, confirmDraft, ...(draft ? { titleAtWrite: title } : {}) };
  const file = await historyOf(store).batch(async (step) => {
    const made = template
      ? await rowFromTemplate(
          app,
          store,
          template,
          title(),
          values,
          undefined,
          undefined,
          undefined,
          undefined,
          creation,
        )
      : await store.createRow(baseId, title(), newRowValues(target.fields, values), creation);
    step.record({ kind: 'create', app, store, file: made });
    return made;
  });
  if (draft)
    draft.bind(file.path, store.title(file), async (value) => {
      if (store.baseIdOf(file.path) !== baseId || app.vault.getFileByPath(file.path) !== file)
        throw new Error(basesText('saveFailed'));
      await store.setTitle(file, value);
    });
  return file;
}

interface TaskDraftEntry {
  mine: boolean;
  initial: () => string | undefined;
  allowed(id: string): boolean;
  fixedSource?: () => string | undefined;
  origin?: TaskDraftContext & { id: string };
  title?: string;
  sourceDb?: (id: string) => Db | undefined;
  openSources?: () => void;
  created?: (file: TFile) => void | Promise<void>;
}

async function openTaskDraft(app: App, store: BasesStore, entry: TaskDraftEntry): Promise<void> {
  if (creating.has(store)) return;
  creating.add(store);
  try {
    const eligible = (id: string) =>
      entry.allowed(id) &&
      (!entry.origin?.fixedBase || entry.origin.id === id) &&
      (entry.origin?.id !== id || !entry.origin.current || entry.origin.current()) &&
      (entry.mine
        ? !!mineAssignment(store, id)
        : isTaskBase(store.base(id)) && !store.refusal(id, 'row-write'));
    const choices = () => baseItems(store, ({ id }) => eligible(id));
    const read = (id: string): MineDraftSource | null => {
      if (!eligible(id)) return null;
      const ctx = entry.origin?.id === id ? entry.origin : undefined;
      const fields = store.fields(id);
      const roles = screenFields(store.base(id), fields);
      if (!roles) return null;
      const assigned = entry.mine ? mineAssignment(store, id) : null;
      const template =
        ctx?.template === undefined
          ? defaultTemplate(app, store, id)
          : ctx.template && rowTemplates(app, store, id).find((item) => item.id === ctx.template!.id);
      if (template === undefined) return null;
      const fm = template && app.metadataCache.getFileCache(template.file)?.frontmatter;
      const values = newRowValues(fields, { ...templateValues(fm), ...ctx?.values, ...assigned?.values });
      if (assigned) keepOpen(values, assigned.status, {});
      const lockedKeys = [...(ctx?.lockedKeys ?? []), ...Object.keys(assigned?.values ?? {})];
      return { ...ctx, fields, assignee: roles.assignee, status: roles.status, template, values, lockedKeys };
    };
    if (entry.origin && !eligible(entry.origin.id)) {
      new Notice(t('noWritableSource'));
      return;
    }
    const draft = new MineTaskDraft(app, store, choices, read, entry.initial(), () =>
      entry.origin?.fixedBase ? entry.origin.id : entry.fixedSource?.(),
    );
    if (!draft.items.length) {
      if (entry.openSources) entry.openSources();
      else new Notice(t('noWritableSource'));
      return;
    }
    draft.title = entry.title ?? '';
    await openMineDraft(app, draft, entry.sourceDb);
    if (!draft.result) return;
    const { id, file } = draft.result;
    if (entry.mine) {
      try {
        app.saveLocalStorage(LAST_SOURCE, id);
      } catch (error) {
        console.error('Buba: remembering the destination of My Tasks', error);
      }
    }
    try {
      if (entry.mine || entry.origin?.id === id) await entry.created?.(file);
    } catch (error) {
      new Notice(t('savedReturnFailed', { error: String(error) }));
    }
  } catch (error) {
    new Notice(basesText('newRowFailed', { error: String(error) }));
  } finally {
    creating.delete(store);
  }
}

export function openNewMineTask(
  app: App,
  screens: TaskScreens,
  sources: readonly string[] | undefined | (() => readonly string[] | undefined),
  created?: TaskDraftHost['created'],
  sourceDb?: (id: string) => Db | undefined,
  openSources?: () => void,
  origin?: TaskDraftContext & { id: string },
): Promise<void> {
  return openTaskDraft(app, screens.store, {
    mine: true,
    initial: () => {
      if (origin) return origin.id;
      const last: unknown = app.loadLocalStorage(LAST_SOURCE);
      return typeof last === 'string' ? last : undefined;
    },
    allowed: (id) => {
      const ids = typeof sources === 'function' ? sources() : sources;
      return !ids || ids.includes(id);
    },
    origin,
    created,
    sourceDb,
    openSources,
  });
}

/** The ordinary New action starts in its own base, even when personal screens exclude it. */
export async function openBaseTaskDraft(
  host: TaskDraftHost,
  savedViews?: Pick<SavedTaskViews, 'ready' | 'mineSources'>,
): Promise<void> {
  const { app, store, db, title, created, ...context } = host;
  const id = db.baseId;
  if (savedViews) await savedViews.ready();
  const connected = (baseId: string) => {
    const sources = savedViews ? savedViews.mineSources() : [];
    return (!sources || sources.includes(baseId)) && !!mineAssignment(store, baseId);
  };
  return openTaskDraft(app, store, {
    mine: false,
    initial: () => id,
    allowed: (destination) => destination === id || (connected(id) && connected(destination)),
    fixedSource: () => (connected(id) ? undefined : id),
    origin: { ...context, id },
    title,
    created,
    sourceDb: (selected) => (selected === id ? db : undefined),
  });
}
