//                                                                                                          
//                                                                                                                  
//                                                                                                                
//                                                                                                                
//                                                                           
import { MarkdownView, Notice, setIcon, type App, type Plugin, type TFile } from 'obsidian';
import { civilToday, parseCivil, type CivilDate } from '../core/bases/dates.ts';
import { civilText } from '../core/bases/days.ts';
import { noteKey, type FieldSchema } from '../core/bases/fields.ts';
import { seededId, idTime } from '../core/bases/ids.ts';
import { parseRepeat, repeatLabel, type RepeatUnit } from '../core/bases/repeat.ts';
import {
  defaultSchedule,
  lastMade,
  nextOccurrence,
  parseClock,
  scheduleData,
  scheduleFromRepeat,
  templateOf,
  templatePath,
  templatesDir,
  templateValues,
  REPEAT_LAST_KEY,
  type Schedule,
} from '../core/bases/row-templates.ts';
import { newRowFrontmatter, titleOf, type Frontmatter } from '../core/bases/row.ts';
import { intlLanguage, isEmpty } from '../core/bases/values.ts';
import { t } from '../core/i18n/dict/bases.ts';
import {
  createTemplate,
  deleteTemplate,
  duplicateTemplate,
  nowCivil,
  rowTemplates,
  setDefaultTemplate,
  setSchedule,
  type RowTemplate,
} from '../platform/bases/row-templates.ts';
import { basePaths } from '../core/bases/paths.ts';
import { baseAndViews } from '../platform/bases/backup.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { showDate } from '../platform/bases/ui/cells.ts';
import { DatePicker } from '../platform/bases/ui/date-picker.ts';
import { dropdown, menuRow, popHeader, Popover } from '../platform/bases/ui/popover.ts';
import { weekdayName } from '../platform/bases/ui/repeat-cell.ts';
import { planEdits } from '../core/bases/mass-edit.ts';
import { baseDb } from '../platform/bases/ui/foreign.ts';
import { runMassEdit } from '../platform/bases/ui/mass-edit.ts';
import { madeByBuba } from '../platform/bases/made.ts';
import './row-templates.css';
import { baseRefusalAt } from '../platform/bases/read-only.ts';
import { lockNotice, told } from '../platform/bases/ui/refused.ts';
import { actionCross } from '../platform/ui/cross-icon.ts';
import { rule } from '../platform/ui/rule.ts';
import { barTarget } from '../platform/ui/bar-button.ts';

/** What the templates menu needs from a base view. */
export interface TemplatesHost {
  app: App;
  store: BasesStore;
  baseId: string;
  refused(): boolean;
  /** A new row: from `template`, or empty (`null`). */
  newRow(template: RowTemplate | null): void;
  quickAdd?(): void;
  canQuickAdd?(): boolean;
}

/** The arrow beside «New»: the templates menu. */
export function addTemplatesButton(host: TemplatesHost, after: HTMLElement): void {
  after.addClass('has-templates');
  //                                                                           
  const arrow = barTarget(
    createDiv({
      cls: 'buba-base-tool buba-base-new-btn buba-base-new-more',
      attr: { 'aria-label': t('templatesButton') },
    }),
    { keepLook: true },
  );
  after.insertAdjacentElement('afterend', arrow);
  setIcon(arrow, 'chevron-down');
  arrow.addEventListener('click', (e) => {
    e.stopPropagation();
    openTemplatesMenu(host, arrow);
  });
}

export function openTemplatesMenu(host: TemplatesHost, anchor: HTMLElement): void {
  const { app, store, baseId } = host;
  if (host.refused()) return;
  const pop = new Popover(app, anchor, 'buba-base-menu buba-base-templates', 300);
  const render = () => {
    pop.el.empty();
    pop.el.createDiv({
      cls: 'buba-base-pop-section',
      text: t('templatesFor', { base: store.base(baseId)?.name ?? '' }),
    });
    if (host.quickAdd && host.canQuickAdd?.()) {
      menuRow(pop.el, { icon: 'list-plus', label: t('quickAddButton') }, () => {
        pop.close();
        host.quickAdd?.();
      });
      pop.el.createDiv({ cls: 'buba-base-pop-sep' });
    }
    const canConfigure = !store.refusal(baseId, 'structure-write');
    const def = store.base(baseId)?.defaultTemplate ?? null;
    for (const tpl of rowTemplates(app, store, baseId)) {
      const row = pop.el.createDiv({ cls: 'buba-base-pop-row buba-base-template-row' });
      setIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), 'file-text');
      row.createSpan({ cls: 'buba-base-pop-label', text: tpl.name || t('newTemplate') });
      if (tpl.id === def) row.createSpan({ cls: 'buba-base-template-badge', text: t('templateDefault') });
      if (tpl.schedule) {
        const mark = row.createSpan({
          cls: 'buba-base-pop-btn buba-base-template-repeat',
          attr: { 'aria-label': cadenceLabel(tpl.schedule) },
        });
        setIcon(mark, 'repeat');
        if (canConfigure)
          mark.addEventListener('click', (e) => {
            e.stopPropagation();
            openCadence(app, mark, tpl, render);
          });
      }
      if (canConfigure) {
        const more = row.createSpan({ cls: 'buba-base-pop-btn buba-base-more' });
        setIcon(more, 'more-horizontal');
        more.addEventListener('click', (e) => {
          e.stopPropagation();
          templateActions(host, more, tpl, def === tpl.id, () => pop.close(), render);
        });
      }
      row.addEventListener('click', () => {
        pop.close();
        host.newRow(tpl);
      });
    }
    const empty = pop.el.createDiv({ cls: 'buba-base-pop-row buba-base-template-row' });
    setIcon(empty.createSpan({ cls: 'buba-base-pop-icon' }), 'file');
    empty.createSpan({ cls: 'buba-base-pop-label', text: t('templateEmpty') });
    if (!def) empty.createSpan({ cls: 'buba-base-template-badge', text: t('templateDefault') });
    else if (canConfigure) {
      const more = empty.createSpan({ cls: 'buba-base-pop-btn buba-base-more' });
      setIcon(more, 'more-horizontal');
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        const menu = new Popover(app, more, 'buba-base-menu', 220);
        menuRow(menu.el, { icon: 'check-circle', label: t('templateSetDefault') }, () => {
          menu.close();
          void setDefaultTemplate(store, baseId, null).then(render);
        });
      });
    }
    empty.addEventListener('click', () => {
      pop.close();
      host.newRow(null);
    });
    if (canConfigure) {
      pop.el.createDiv({ cls: 'buba-base-pop-sep' });
      menuRow(pop.el, { icon: 'plus', label: t('newTemplate') }, () => {
        if (host.refused()) return;
        pop.close();
        void createTemplate(app, store, baseId, t('newTemplate')).then((file) => editTemplate(app, file));
      });
    }
    pop.place(anchor);
  };
  render();
}

function templateActions(
  host: TemplatesHost,
  anchor: HTMLElement,
  tpl: RowTemplate,
  isDefault: boolean,
  closeMenu: () => void,
  changed: () => void,
): void {
  const { app, store } = host;
  if (store.refusal(tpl.baseId, 'structure-write')) return;
  const menu = new Popover(app, anchor, 'buba-base-menu', 240);
  menuRow(
    menu.el,
    { icon: 'repeat', label: t('templateRepeat'), value: tpl.schedule ? cadenceLabel(tpl.schedule) : '' },
    () => {
      menu.close();
      openCadence(app, anchor, tpl, changed);
    },
  );
  if (!isDefault)
    menuRow(menu.el, { icon: 'check-circle', label: t('templateSetDefault') }, () => {
      menu.close();
      void setDefaultTemplate(store, tpl.baseId, tpl.id).then(changed);
    });
  menuRow(menu.el, { icon: 'pencil', label: t('templateEdit') }, () => {
    menu.close();
    closeMenu();
    editTemplate(app, tpl.file);
  });
  menuRow(menu.el, { icon: 'copy', label: t('templateDuplicate') }, () => {
    menu.close();
    if (host.refused()) return;
    void duplicateTemplate(app, store, tpl, t('templateCopyName', { name: tpl.name })).then(changed);
  });
  rule(menu.el);
  menuRow(menu.el, { icon: 'trash-2', label: t('templateDelete'), danger: true }, () => {
    menu.close();
    if (host.refused()) return;
    void deleteTemplate(app, store, tpl).then(changed);
  });
}

/** A template opens as its note in this tab (Back returns to the base); the strip on top says what it is. */
export function editTemplate(app: App, file: TFile): void {
  const refusal = baseRefusalAt(app, file.path, 'structure-write');
  if (refusal) return void new Notice(lockNotice(refusal.reason));
  void app.workspace.getLeaf(false).openFile(file);
}

/** How a schedule's days are shown: as a date field with no format of its own — Buba's date settings, no time. */
const DATE_SHOWN = { type: 'date' } as FieldSchema;

const UNITS: { unit: RepeatUnit; label: () => string }[] = [
  { unit: 'day', label: () => t('cadenceDays') },
  { unit: 'week', label: () => t('cadenceWeeks') },
  { unit: 'month', label: () => t('cadenceMonths') },
  { unit: 'year', label: () => t('cadenceYears') },
];
/** Weekdays from Monday. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const MAX_EVERY = 999;

const dayText = (d: CivilDate) =>
  new Date(d.year, d.month - 1, d.day).toLocaleDateString(intlLanguage(), { day: 'numeric', month: 'short' });

function whenText(d: CivilDate): string {
  const hour = d.hour ?? 0;
  const minute = d.minute ?? 0;
  return `${dayText(d)}, ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** A schedule in words: «Every 2 weeks: Mon, Fri». */
export function cadenceLabel(s: Schedule): string {
  return repeatLabel(s.cadence, weekdayName);
}

/**
 * «Repeat» of a template (Notion's «Edit cadence»): every N days / weeks / months / years, the weekdays, the time, the
 * first and the last day, the next time, «Stop repeating». Each change is written at once; there is no «Save».
 */
export function openCadence(app: App, anchor: HTMLElement, tpl: RowTemplate, changed: () => void): void {
  const refusal = baseRefusalAt(app, tpl.file.path, 'structure-write');
  if (refusal) return void new Notice(lockNotice(refusal.reason));
  const pop = new Popover(app, anchor, 'buba-base-menu buba-base-cadence', 280);
  let s: Schedule = tpl.schedule ?? defaultSchedule(civilToday());
  const save = (next: Schedule | null) => {
    if (next) s = next;
    void told(
      setSchedule(app, tpl, next).then(() => {
        tpl.schedule = next;
        changed();
      }),
      'template schedule',
    );
  };
  if (!tpl.schedule) save(s);
  const render = () => {
    pop.el.empty();
    popHeader(pop.el, t('cadenceTitle'));
    const every = pop.el.createDiv({ cls: 'buba-base-repeat-row' });
    every.createSpan({ cls: 'buba-base-pop-label', text: t('cadenceEvery') });
    const count = every.createEl('input', {
      cls: 'buba-base-repeat-count',
      attr: { type: 'number', min: '1', max: String(MAX_EVERY), 'aria-label': t('cadenceEvery') },
    });
    count.value = String(s.cadence.every);
    commitOnEnter(count);
    count.addEventListener('change', () => {
      const n = Math.round(Number(count.value));
      if (!Number.isFinite(n) || n < 1 || n > MAX_EVERY) return void (count.value = String(s.cadence.every));
      save({ ...s, cadence: { ...s.cadence, every: n } });
      render();
    });
    dropdown(app, every, {
      cls: 'buba-base-cadence-unit',
      label: t('cadenceEvery'),
      items: UNITS.map((u) => ({ value: u.unit, label: u.label() })),
      value: s.cadence.unit,
      onPick: (next) => {
        const cadence: Schedule['cadence'] = { kind: 'every', unit: next, every: s.cadence.every };
        // A month repeats on a day of the month, as in Notion: the first day's number until another is picked.
        if (next === 'month') cadence.monthDay = s.from.day;
        save({ ...s, cadence });
        render();
      },
    });
    // A month: its day — 1…31 or the last one (acceptance 31.10, second pass: the day was written, never shown).
    if (s.cadence.unit === 'month') {
      const row = pop.el.createDiv({ cls: 'buba-base-repeat-row' });
      row.createSpan({ cls: 'buba-base-pop-label', text: t('cadenceMonthDay') });
      const current = s.cadence.monthDay ?? s.from.day;
      const days = Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
      dropdown(app, row, {
        cls: 'buba-base-cadence-unit buba-base-cadence-month-day',
        label: t('cadenceMonthDay'),
        items: [...days, { value: 'last', label: t('cadenceLastDay') }],
        value: String(current),
        onPick: (v) => {
          const monthDay = v === 'last' ? 'last' : Number(v);
          save({ ...s, cadence: { ...s.cadence, monthDay } });
          render();
        },
      });
    }
    if (s.cadence.unit === 'week') {
      const days = pop.el.createDiv({ cls: 'buba-base-repeat-days' });
      for (const d of WEEK_ORDER) {
        const on = s.cadence.days?.includes(d) ?? false;
        const b = days.createEl('button', {
          cls: on ? 'buba-base-repeat-day is-on' : 'buba-base-repeat-day',
          text: weekdayName(d),
          attr: { 'aria-pressed': String(on) },
        });
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const set = new Set(s.cadence.days ?? []);
          if (on) set.delete(d);
          else set.add(d);
          const cadence = { ...s.cadence };
          if (set.size) cadence.days = [...set].sort((a, b) => a - b);
          else delete cadence.days;
          save({ ...s, cadence });
          render();
        });
      }
    }
    textRow(t('cadenceAt'), s.at === undefined ? '' : clockText(s.at), t('cadenceMidnight'), (v) => {
      if (!v) {
        const next = { ...s };
        delete next.at;
        return next;
      }
      const at = parseClock(v);
      return at === null ? null : { ...s, at };
    });
    // The first and the last day as the module's dates read (Buba's date settings), picked in the date window of
    // the cells and the filter (live acceptance 31.10).
    dateRow(t('cadenceFrom'), s.from, t('cadenceNever'), (d) => (d ? { ...s, from: d } : null));
    dateRow(t('cadenceUntil'), s.until ?? null, t('cadenceNever'), (d) => {
      if (d) return { ...s, until: d };
      const next = { ...s };
      delete next.until;
      return next;
    });
    pop.el.createDiv({ cls: 'buba-base-pop-sep' });
    menuRow(pop.el, { icon: 'circle-off', label: t('cadenceCancel'), danger: true }, () => {
      save(null);
      pop.close();
    });
    const next = nextOccurrence(s, nowCivil());
    pop.el.createDiv({
      cls: 'buba-base-pop-hint',
      text: next ? t('cadenceNext', { when: whenText(next) }) : t('cadenceEnded'),
    });
    pop.place(anchor);
  };
  const dateRow = (
    label: string,
    value: CivilDate | null,
    empty: string,
    next: (d: CivilDate | null) => Schedule | null,
  ): void => {
    const row = pop.el.createDiv({ cls: 'buba-base-repeat-row' });
    row.createSpan({ cls: 'buba-base-pop-label', text: label });
    const shown = (d: CivilDate) => showDate(DATE_SHOWN, civilText(d), false);
    const btn = row.createDiv({
      cls: 'buba-base-cadence-date' + (value ? '' : ' is-empty'),
      text: value ? shown(value) : empty,
      attr: { role: 'button', tabindex: 0, 'aria-label': label },
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const m = new Popover(app, btn, 'buba-base-picker', 290);
      const take = (d: CivilDate | null) => {
        m.close();
        const n = next(d && { year: d.year, month: d.month, day: d.day });
        if (!n) return;
        save(n);
        render();
      };
      new DatePicker(m.el, {
        value,
        field: { text: value ? shown(value) : '', placeholder: t('dateTypeHint') },
        onPick: (d) => take(d),
      });
      // A first day is always there; the last one may be cleared — the series never ends.
      if (value && next(null)) menuRow(m.el, { icon: actionCross, label: t('dateClear') }, () => take(null));
      m.place(btn);
    });
  };
  const textRow = (
    label: string,
    value: string,
    placeholder: string,
    parse: (v: string) => Schedule | null,
  ): void => {
    const row = pop.el.createDiv({ cls: 'buba-base-repeat-row' });
    row.createSpan({ cls: 'buba-base-pop-label', text: label });
    const input = row.createEl('input', {
      cls: 'buba-base-picker-input buba-base-cadence-input',
      attr: { placeholder, 'aria-label': label },
    });
    input.value = value;
    commitOnEnter(input);
    input.addEventListener('change', () => {
      const next = parse(input.value.trim());
      if (!next) return void (input.value = value);
      save(next);
      render();
    });
  };
  render();
}

/** Enter commits a field of the panel: the panel's keys take Enter first, so the field would wait for a blur. */
function commitOnEnter(input: HTMLInputElement): void {
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    input.dispatchEvent(new Event('change'));
  });
}

const clockText = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** The strip on a template note: whose template it is, its repeat (a press edits it). */
export function registerTemplateStrip(plugin: Plugin, store: BasesStore, signal: AbortSignal): void {
  const { app } = plugin;
  const place = () => {
    if (signal.aborted) return;
    for (const leaf of app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const old = view.containerEl.querySelector('.buba-base-template-strip');
      const where = view.file ? templateOf(view.file.path) : null;
      // A template note shows its name and properties, not its id, time and aliases (row-templates.css).
      view.containerEl.toggleClass('buba-base-template-note', !!where);
      if (!where) {
        old?.remove();
        continue;
      }
      old?.remove();
      const strip = createDiv({ cls: 'buba-base-template-strip' });
      view.containerEl.querySelector('.view-content')?.prepend(strip);
      setIcon(strip.createSpan({ cls: 'buba-base-template-strip-icon' }), 'file-text');
      strip.createSpan({ text: t('templateBanner', { base: store.base(where.baseId)?.name ?? '' }) });
      const tpl = rowTemplates(app, store, where.baseId).find((x) => x.id === where.id);
      if (!tpl) continue;
      const repeat = strip.createSpan({ cls: 'buba-base-template-strip-repeat' });
      setIcon(repeat.createSpan(), 'repeat');
      repeat.createSpan({ text: tpl.schedule ? cadenceLabel(tpl.schedule) : t('templateNoRepeat') });
      if (!store.refusal(where.baseId, 'structure-write'))
        repeat.addEventListener('click', () => openCadence(app, repeat, tpl, place));
    }
  };
  plugin.registerEvent(app.workspace.on('file-open', place));
  plugin.registerEvent(app.workspace.on('layout-change', place));
  plugin.registerEvent(
    app.metadataCache.on('changed', (file) => {
      if (templateOf(file.path)) place();
    }),
  );
  //                                                                                        
  plugin.register(() => {
    for (const leaf of app.workspace.getLeavesOfType('markdown')) {
      const el = leaf.view.containerEl;
      el.querySelectorAll('.buba-base-template-strip').forEach((x) => x.remove());
      el.removeClass('buba-base-template-note');
    }
    document.querySelectorAll('.buba-base-template-strip').forEach((x) => x.remove());
  });
  app.workspace.onLayoutReady(place);
}

/** Titles of rows named in a notice, at most; the rest is «…». */
const NAMED_ROWS = 5;
/** The notice of repeats not moved stays until it is closed: the values wait for the owner. */
const NOT_MOVED_NOTICE_MS = 0;
/** The one-time move of the «Repeat» field, as `base.json` remembers it (`BaseInfo.moved`). */
export const REPEAT_MOVE = 'repeat';

/* 
                                                                                                                      
                                                                                                                      
                                                                                                                     
                                                                                                                      
                                                                                                                
                                                                                                                   
                                                                                                                
                                                                                                                    
                                                                                                           
 */
export async function moveRepeatFields(app: App, store: BasesStore, now = new Date()): Promise<void> {
  const backups = store.backups;
  // Held after a restore of its copy on this device: not made again by this build (recheck of 03.11, r2).
  if (!backups || backups.held('repeat')) return;
  const due = store
    .rawFields()
    .filter(
      ({ baseId, field }) =>
        field.type === 'repeat' &&
        !field.archived &&
        !store.base(baseId)?.moved?.includes(REPEAT_MOVE) &&
        !store.refusal(baseId, 'structure-write'),
    );
  for (const { baseId, field } of due) {
    const key = noteKey(field.prop);
    if (!key) continue;
    const label = t('backupRepeat', { base: store.baseName(baseId) });
    await backups.around('repeat', label, [basePaths(baseId).dir], async (backup) => {
      await backup.keep(await baseAndViews(app, baseId));
      const fields = store.fields(baseId);
      const date =
        fields.find((f) => f.type === 'date' && f.prop === field.dateField) ??
        fields.find((f) => f.type === 'date');
      const dateKey = date ? noteKey(date.prop) : null;
      const status = fields.find((f) => f.type === 'status');
      const clock = nowCivil(now);
      /** The templates of this move (made now or by an interrupted run before): «Undo» takes them away. */
      const ours: string[] = [];
      const moved = new Set<string>();
      const notMoved: string[] = [];
      for (const row of store.rows(baseId)) {
        const fm = store.frontmatter(row);
        if (isEmpty(fm[key])) continue;
        const rule = parseRepeat(fm[key]);
        if (!rule) {
          notMoved.push(store.title(row) || row.basename);
          continue;
        }
        const rowId = store.rowId(row);
        const born = idTime(rowId);
        const at = Number.isFinite(born) ? born : 0;
        const id = seededId(at, `repeat:${rowId}`);
        const path = templatePath(baseId, id);
        moved.add(row.path);
        ours.push(path);
        if (app.vault.getAbstractFileByPath(path)) continue;
        const due = dateKey ? parseCivil(fm[dateKey]) : null;
        const schedule = scheduleFromRepeat(rule, due, { ...clock });
        const values = templateValues(fm);
        delete values[key];
        if (dateKey) delete values[dateKey];
        if (status) delete values[noteKey(status.prop) ?? ''];
        const body = (await app.vault.cachedRead(row)).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
        await store.ensureFolder(templatesDir(baseId));
        const file = madeByBuba(app, await app.vault.create(path, body), backup);
        const own = newRowFrontmatter(id, at, titleOf(fm), values);
        const data = scheduleData(schedule);
        data[REPEAT_LAST_KEY] = civilText(lastMade(schedule, due, clock));
        await app.fileManager.processFrontMatter(file, (f: Frontmatter) => {
          for (const [k, v] of Object.entries({ ...own, ...data })) if (v !== null) f[k] = v;
        });
      }
      const { db } = await baseDb(app, store, baseId, () => {});
      const edits = planEdits(
        store
          .rows(baseId)
          .filter((row) => moved.has(row.path))
          .map((row) => ({ row, fm: store.frontmatter(row) })),
        (fm) => (isEmpty(fm[key]) ? null : { [key]: null }),
      );
      const name = db.displayName(field.prop) || key;
      const before: FieldSchema = structuredClone(field);
      const started = await runMassEdit(db, {
        startup: true,
        edits,
        progress: (done, total) => t('massRepeatProgress', { field: name, done, total }),
        done: (count) => t('massToTemplates', { field: name, count }),
        // The field goes only when no value is left in it.
        then: notMoved.length ? undefined : () => store.deleteField(baseId, field.id),
        undoThen: async () => {
          if (!notMoved.length) await store.saveField(baseId, before);
          for (const path of ours) {
            const f = app.vault.getFileByPath(path);
            if (f) await app.fileManager.trashFile(f);
          }
        },
      });
      // Another mass edit was running: the next start moves it (its templates are there already, the same files).
      if (!started) return;
      const info = store.base(baseId);
      if (info) await store.saveBase({ ...info, moved: [...new Set([...(info.moved ?? []), REPEAT_MOVE])] });
      if (notMoved.length) {
        const rows = notMoved
          .slice(0, NAMED_ROWS)
          .map((x) => `«${x}»`)
          .join(', ');
        new Notice(
          t('repeatNotMoved', {
            count: notMoved.length,
            base: store.baseName(baseId),
            field: name,
            rows: notMoved.length > NAMED_ROWS ? `${rows}…` : rows,
          }),
          NOT_MOVED_NOTICE_MS,
        );
      }
    });
  }
}
