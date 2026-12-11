// Row templates of a base on disk (D5, D-6; core/bases/row-templates.ts): the notes in `templates/`, a row made
// from one, a template made, renamed, duplicated, deleted, its schedule written; and the scheduler that makes the
//                                                                                       
import { TFile, TFolder, type App } from 'obsidian';
import { civilToday, type CivilDate } from '../../core/bases/dates.ts';
import { civilText } from '../../core/bases/days.ts';
import { noteKey } from '../../core/bases/fields.ts';
import { dueDateField } from '../../core/bases/roles.ts';
import { newId } from '../../core/bases/ids.ts';
import { basePaths, rowPath } from '../../core/bases/paths.ts';
import {
  dueOccurrences,
  occurrenceRowId,
  readSchedule,
  REPEAT_LAST_KEY,
  scheduleData,
  templateBody,
  templateOf,
  templateOrder,
  templatePath,
  templatesDir,
  templateValues,
  type Schedule,
} from '../../core/bases/row-templates.ts';
import {
  CREATED_BY_KEY,
  ID_KEY,
  newRowFrontmatter,
  newRowValues,
  titleOf,
  type Frontmatter,
} from '../../core/bases/row.ts';
import { parseCivil } from '../../core/bases/dates.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import type { Backup } from './backup.ts';
import type { Author } from './row-history.ts';
import { rowProperties } from './row-receipt-restore.ts';
import type { AppendPosition, BasesStore } from './store.ts';
import { refuseBaseAt } from './read-only.ts';

export interface RowTemplate {
  id: string;
  baseId: string;
  name: string;
  file: TFile;
  schedule: Schedule | null;
}

/** Occurrences one run makes at most per template: a device closed for weeks catches up the newest ones. */
export const CATCH_UP_MAX = 7;

const fmOf = (app: App, file: TFile): Frontmatter => app.metadataCache.getFileCache(file)?.frontmatter ?? {};

/** The templates of a base, in their menu order. */
export function rowTemplates(app: App, store: BasesStore, baseId: string): RowTemplate[] {
  const dir = app.vault.getAbstractFileByPath(templatesDir(baseId));
  if (!(dir instanceof TFolder)) return [];
  const out: RowTemplate[] = [];
  for (const file of dir.children) {
    if (!(file instanceof TFile) || file.extension !== 'md') continue;
    const where = templateOf(file.path);
    if (!where) continue;
    const fm = fmOf(app, file);
    out.push({ id: where.id, baseId, name: titleOf(fm), file, schedule: readSchedule(fm) });
  }
  return templateOrder(out, store.base(baseId)?.templateOrder);
}

/** The base's default template, `null` — «New» makes an empty row. */
export function defaultTemplate(app: App, store: BasesStore, baseId: string): RowTemplate | null {
  const id = store.base(baseId)?.defaultTemplate;
  return (id && rowTemplates(app, store, baseId).find((x) => x.id === id)) || null;
}

/** A new template note: the name, and the base's defaults as its properties (as a new row would have them). */
export async function createTemplate(
  app: App,
  store: BasesStore,
  baseId: string,
  name: string,
): Promise<TFile> {
  //                                                                                                         
  store.refuse(baseId, 'structure-write');
  const now = Date.now();
  let id = newId(now);
  while (app.vault.getAbstractFileByPath(templatePath(baseId, id))) id = newId(now);
  await store.ensureFolder(templatesDir(baseId));
  const fm = newRowFrontmatter(id, now, name, newRowValues(store.fields(baseId), {}));
  const file = await app.vault.create(templatePath(baseId, id), '');
  await app.fileManager.processFrontMatter(file, (f: Frontmatter) => Object.assign(f, fm));
  return file;
}

/** A copy of a template, «<name> 2»; its schedule is not copied (one series per template). */
export async function duplicateTemplate(
  app: App,
  store: BasesStore,
  t: RowTemplate,
  name: string,
): Promise<TFile> {
  store.refuse(t.baseId, 'structure-write');
  const now = Date.now();
  let id = newId(now);
  while (app.vault.getAbstractFileByPath(templatePath(t.baseId, id))) id = newId(now);
  const body = templateBody(await app.vault.read(t.file));
  const file = await app.vault.create(templatePath(t.baseId, id), body);
  const fm = { ...templateValues(fmOf(app, t.file)), ...newRowFrontmatter(id, now, name) };
  await app.fileManager.processFrontMatter(file, (f: Frontmatter) => Object.assign(f, fm));
  return file;
}

/** A template to the trash; the base forgets it as its default. */
export async function deleteTemplate(app: App, store: BasesStore, t: RowTemplate): Promise<void> {
  store.refuse(t.baseId, 'structure-write');
  await app.fileManager.trashFile(t.file);
  const info = store.base(t.baseId);
  if (info?.defaultTemplate === t.id) {
    const next = { ...info };
    delete next.defaultTemplate;
    await store.saveBase(next);
  }
}

/** Sets or clears the template «New» uses. */
export async function setDefaultTemplate(
  store: BasesStore,
  baseId: string,
  id: string | null,
): Promise<void> {
  const info = store.base(baseId);
  if (!info) return;
  const next = { ...info };
  if (id) next.defaultTemplate = id;
  else delete next.defaultTemplate;
  await store.saveBase(next);
}

/** Saves the menu order of a base's templates. */
export async function saveTemplateOrder(
  store: BasesStore,
  baseId: string,
  ids: readonly string[],
): Promise<void> {
  const info = store.base(baseId);
  if (info) await store.saveBase({ ...info, templateOrder: [...ids] });
}

/**
 * Writes a template's schedule; `null` stops the repeat. A schedule set or changed starts after now: the series does
 * not make the rows of its past days (`buba-repeat-last` is now).
 */
export async function setSchedule(
  app: App,
  t: RowTemplate,
  schedule: Schedule | null,
  now = new Date(),
): Promise<void> {
  refuseBaseAt(app, t.file.path, 'structure-write');
  const data = scheduleData(schedule);
  if (schedule) data[REPEAT_LAST_KEY] = civilText(nowCivil(now));
  await app.fileManager.processFrontMatter(t.file, (f: Frontmatter) => {
    for (const [key, value] of Object.entries(data))
      if (value === null) delete f[key];
      else f[key] = value;
  });
}

const dayOf = (d: CivilDate): CivilDate => ({ year: d.year, month: d.month, day: d.day });

/** This device's wall clock to the minute. */
export function nowCivil(now = new Date()): CivilDate {
  return { ...civilToday(now), hour: now.getHours(), minute: now.getMinutes() };
}

/**
 * A row made from a template: its properties over the base's defaults, its text, and `values` on top (a view's
 * filter). An occurrence of a schedule passes its seeded id and time; an empty due field gets the
 * occurrence's day. `backup` — the copy of the schedule's run that makes it (made.ts); a person's row has none.
 */
export async function rowFromTemplate(
  app: App,
  store: BasesStore,
  t: RowTemplate,
  title: string,
  values: Frontmatter = {},
  occurrence?: CivilDate,
  backup?: Backup | null,
  author?: Author,
  /*                                                                                                 */
  id?: string,
  fromView: {
    onCreated?: (file: TFile, resume: () => Promise<TFile>) => void;
    append?: AppendPosition;
    showOnCreate?: boolean;
    titleAtWrite?: () => string;
  } = {},
): Promise<TFile> {
  const fields = store.fields(t.baseId);
  const tfm = fmOf(app, t.file);
  const own = { ...templateValues(tfm), ...values };
  // An occurrence is the same file on every device that makes it (S2-3): no clock of the device in it — its
  // «today» defaults are the occurrence's day, and it is made by whoever made the template, not this device's «me».
  const today = occurrence ? civilText(dayOf(occurrence)) : undefined;
  if (occurrence && typeof tfm[CREATED_BY_KEY] === 'string' && tfm[CREATED_BY_KEY])
    own[CREATED_BY_KEY] = tfm[CREATED_BY_KEY];
  if (occurrence) {
    const date = dueDateField(fields, { roleId: store.base(t.baseId)?.role?.fields.due });
    const key = date ? noteKey(date.prop)! : null;
    if (key && (own[key] === undefined || own[key] === null || own[key] === ''))
      own[key] = civilText(
        occurrence.hour || occurrence.minute
          ? occurrence
          : { year: occurrence.year, month: occurrence.month, day: occurrence.day },
      );
  }
  const body = templateBody(await app.vault.cachedRead(t.file));
  const from = occurrence
    ? {
        id: occurrenceRowId(t.id, occurrence),
        created: new Date(
          occurrence.year,
          occurrence.month - 1,
          occurrence.day,
          occurrence.hour ?? 0,
          occurrence.minute ?? 0,
        ).getTime(),
        body,
        backup,
        publishComplete: true,
        //                                                                                                 
        author: { via: 'auto' as const },
      }
    : {
        body,
        backup,
        ...(author ? { author } : {}),
        ...(id ? { id } : {}),
        ...fromView,
      };
  // No title typed: the template's name, as Notion's page from a template takes its title — «New ▾» and the command
  // made rows without one (G02 review F3); a repeat passes the name itself.
  const name = title.trim() ? title : t.name;
  return store.createRow(t.baseId, name, newRowValues(fields, own, today), from);
}

/**
 * Makes the rows the repeating templates of every base owe by now; returns how many. An occurrence whose row is on
 * disk already (made by another device and synced) is skipped; the template remembers the last one made. A run that
 * makes rows leaves a copy (platform/bases/backup.ts): the templates as they were and the rows it made.
 */
export async function runSchedules(app: App, store: BasesStore, now = new Date()): Promise<number> {
  //                                                                                                                
  //                                                                                                               
  //                                                                                           
  if (store.backups?.held('schedule')) return 0;
  let made = 0;
  const clock = nowCivil(now);
  let backup: Backup | null = null;
  try {
    made = await schedules(app, store, clock, async (tpl) => {
      backup ??= store.backups?.start('schedule', t('backupSchedule')) ?? null;
      backup?.watch(basePaths(tpl.baseId).rows);
      await backup?.keep([tpl.file.path]);
      return backup;
    });
  } finally {
    await (backup as Backup | null)?.finish();
  }
  return made;
}

async function hasOccurrenceAt(app: App, path: string, id: string): Promise<boolean> {
  const file = app.vault.getFileByPath(path);
  if (!file) return false;
  try {
    const fm = rowProperties(await app.vault.read(file));
    return fm?.[ID_KEY] === id && app.vault.getFileByPath(path) === file;
  } catch {
    return false;
  }
}

async function schedules(
  app: App,
  store: BasesStore,
  clock: CivilDate,
  /** Called before a template's rows are made; gives the copy of the run, which the rows are made for. */
  before: (t: RowTemplate) => Promise<Backup | null>,
): Promise<number> {
  let made = 0;
  for (const base of store.bases()) {
    if (store.refusal(base.id, 'row-write')) continue;
    let ids: Set<unknown> | undefined;
    for (const t of rowTemplates(app, store, base.id)) {
      if (!t.schedule) continue;
      const last = parseCivil(fmOf(app, t.file)[REPEAT_LAST_KEY]);
      const due = dueOccurrences(t.schedule, last, clock, last ? CATCH_UP_MAX : 1);
      if (!due.length) continue;
      const backup = await before(t);
      let completedThrough: CivilDate | undefined;
      for (const at of due) {
        // Made already — by this device, or by another and synced — whatever its file is called now: by the
        // row's id property, not only its path (S2-3).
        const id = occurrenceRowId(t.id, at);
        const path = rowPath(base.id, id);
        ids ??= new Set(store.rows(base.id).map((row) => store.frontmatter(row)[ID_KEY]));
        if (app.vault.getFileByPath(path)) {
          // A body left by an interrupted older run, or an unrelated note, may occupy the path.
          if (!(await hasOccurrenceAt(app, path, id))) {
            console.warn(`Buba: row of template ${t.file.path} at ${civilText(at)} blocked by ${path}`);
            break;
          }
        } else if (!ids.has(id)) {
          try {
            await rowFromTemplate(app, store, t, t.name, {}, at, backup);
            made++;
          } catch (error) {
            // A concurrent writer can win creation of the same complete file. Otherwise retry this occurrence
            // next time, before moving the template past it.
            if (!(await hasOccurrenceAt(app, path, id))) {
              console.warn(`Buba: row of template ${t.file.path} at ${civilText(at)} not made`, error);
              break;
            }
          }
          ids.add(id);
        }
        completedThrough = at;
      }
      if (!completedThrough || store.refusal(base.id, 'row-write')) continue;
      const completed = civilText(completedThrough);
      await app.fileManager.processFrontMatter(t.file, (f: Frontmatter) => {
        const current = parseCivil(f[REPEAT_LAST_KEY]);
        if (!current || civilText(current) < completed) f[REPEAT_LAST_KEY] = completed;
      });
    }
  }
  return made;
}
