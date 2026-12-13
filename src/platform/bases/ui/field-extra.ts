// Field settings of stage 4, inside the field panel (menus.ts `fieldPage`): a relation's limit, its other side
// (two-way), the properties its picker shows and its filter; a status's options in their groups, its default,
// its look (circle or checkbox) and label; a priority's label; a rollup's relation, property and calculation.
import { setIcon } from 'obsidian';
import type { Condition } from '../../../core/bases/conditional.ts';
import {
  DEFAULT_TYPES,
  nextColor,
  TITLE_PROP,
  TYPE_ICONS,
  type FieldSchema,
  type RollupConfig,
  type RollupFn,
  type SelectOption,
} from '../../../core/bases/fields.ts';
import { canAddOption, OPTIONS_LIMIT } from '../../../core/bases/limits.ts';
import { doneField, readableProp, rollupFnsFor } from '../../../core/bases/rollup.ts';
import {
  groupLabel,
  groupOf,
  parsePriority,
  PRIORITIES,
  priorityLabel,
  STATUS_GROUPS,
  statusDefault,
  regroupStatus,
  statusLook,
  statusOption,
  type StatusGroup,
  type StatusItem,
} from '../../../core/bases/status.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as trel } from '../../../core/i18n/dict/bases-relations.ts';
import { t as ta } from '../../../core/i18n/dict/bases-attention.ts';
import { Notice } from 'obsidian';
import { CHECKED, TODAY } from '../../../core/bases/row.ts';
import { chooseStatusDefault, openOptionEditor, optionLabel, pill } from './cells.ts';
import { personChip, renderPeople } from './people.ts';
import { conditionPages, opLabel, valueLabel } from './conditions.ts';
import type { Db } from './db.ts';
import { changeType } from './mass-edit.ts';
import { menuRow, optionActions, popHeader } from './popover.ts';
import { limitLabel } from './relation-picker.ts';
import { confirm } from './confirm.ts';
import { priorityMark, statusMark } from './status-cell.ts';
import { told } from './refused.ts';
import { optionGrip, optionTarget } from './option-order.ts';
import { makeSortable } from './drag.ts';
import { moveItem } from '../../../core/bases/order.ts';
import { showTruncatedMenuText } from '../../ui/menu-row.ts';
import { prepareSettingsPage } from './settings-motion.ts';

/** What the extra rows need from the field panel. */
export interface FieldNav {
  db: Db;
  el: HTMLElement;
  prop: string;
  /** Back to the field panel. */
  back: () => void;
  close: () => void;
  /** Places the panel again after its content changed. */
  replace: () => void;
  /** Draws the field panel again after a change was saved. */
  again: () => void;
}

/** A row with an on/off switch (as menus.ts `toggleRow`, kept here so this file does not import the menus). */
function toggle(
  parent: HTMLElement,
  label: string,
  icon: string,
  on: boolean,
  set: (on: boolean) => void,
): void {
  menuRow(parent, { icon, label, toggle: on }, () => set(!on));
}

const ROLLUP_LABEL: Record<RollupFn, () => string> = {
  original: () => t('rollupOriginal'),
  unique: () => t('rollupUnique'),
  count: () => t('rollupCount'),
  countValues: () => t('rollupCountValues'),
  countUnique: () => t('rollupCountUnique'),
  sum: () => t('summarySum'),
  average: () => t('summaryAverage'),
  min: () => t('summaryMin'),
  max: () => t('summaryMax'),
  percentChecked: () => t('rollupPercentChecked'),
  percentGroup: () => t('rollupPercentGroup'),
  earliest: () => t('rollupEarliest'),
  latest: () => t('rollupLatest'),
};

export function rollupFnLabel(fn: RollupFn): string {
  return ROLLUP_LABEL[fn]();
}

/** A sub-page of the field panel. */
function subPage(nav: FieldNav, title: string, fill: (el: HTMLElement) => void, refill = false): void {
  const { el } = nav;
  const present = prepareSettingsPage(el, !refill);
  const top = refill ? el.scrollTop : 0;
  el.empty();
  popHeader(el, title, nav.back);
  fill(el);
  el.scrollTop = top;
  nav.replace();
  present();
}

function refillFieldPage(el: HTMLElement, draw: () => void): void {
  const head = el.firstElementChild;
  window.setTimeout(() => {
    if (el.isConnected && !el.inert && head === el.firstElementChild) draw();
  }, 60);
}

// ---------- relation ----------

/**
 * Turning "Show in …" off asks first (review 4, NEW-3): the other side's field leaves its views and the rollups
 * built on it go empty until it is turned on again; the links themselves stay.
 */
export function askTwoWayOff(db: Db, prop: string, after: () => void): void {
  const field = db.schema(prop);
  const rev = db.reverseOf(field);
  if (!rev) return;
  const base = db.store.baseName(rev.baseId);
  const name = db.other(rev.baseId).displayName(rev.field.prop);
  const rollups = db.rollupsOn(rev.baseId, rev.field.prop);
  const lines = [t('twoWayOffText', { field: name, base, links: db.displayName(prop) })];
  if (rollups.length)
    lines.push(
      t('twoWayOffRollups', {
        count: rollups.length,
        names: rollups.map((r) => db.other(rev.baseId).displayName(r.prop)).join(', '),
      }),
    );
  confirm(db.app, t('twoWayOffTitle', { base }), lines, t('twoWayOffButton'), () => {
    void told(db.setTwoWay(prop, false).then(after), 'two-way relation');
  });
}

/** Presentation is saved on this exact field: reverse sides keep their own choice. */
export function relationViewPresentation(nav: FieldNav, count: boolean, choose: (on: boolean) => void): void {
  menuRow(
    nav.el,
    { icon: 'list', label: trel('inView'), value: trel(count ? 'iconCount' : 'names'), arrow: true },
    () =>
      subPage(nav, trel('inView'), (el) => {
        for (const on of [false, true])
          menuRow(el, { label: trel(on ? 'iconCount' : 'names'), checked: count === on }, () => choose(on));
      }),
  );
}

export function relationPresentation(nav: FieldNav, s: FieldSchema): void {
  menuRow(
    nav.el,
    {
      icon: 'list',
      label: trel('presentation'),
      value: trel(s.relationDisplay ?? 'chips'),
      arrow: true,
    },
    () =>
      subPage(nav, trel('presentation'), (page) => {
        for (const mode of ['chips', 'count', 'list'] as const)
          menuRow(page, { label: trel(mode), checked: (s.relationDisplay ?? 'chips') === mode }, () => {
            if (nav.db.structureRefused()) return nav.again();
            const next = { ...nav.db.schema(nav.prop) };
            if (mode === 'chips') delete next.relationDisplay;
            else next.relationDisplay = mode;
            nav.db.saveSchema(nav.prop, next);
            nav.again();
          });
      }),
  );
}

export function relationRows(nav: FieldNav, s: FieldSchema): void {
  const { db, el, prop } = nav;
  const target = db.relatedBase(s);
  // The limit and "Show in …" belong to the forward field; from its reverse side they change it there (review 4,
  // NEW-14), so either side of a two-way relation can set them.
  let fdb = db;
  let fprop = prop;
  if (s.reverseOf) {
    const fwd = db.forwardOf(s);
    el.createDiv({
      cls: 'buba-base-pop-hint',
      text: fwd
        ? t('reverseHint', {
            field: db.other(fwd.baseId).displayName(fwd.field.prop),
            base: db.store.baseName(fwd.baseId),
          })
        : t('reverseBroken'),
    });
    if (!fwd) return;
    fdb = db.other(fwd.baseId);
    fprop = fwd.field.prop;
  }
  const fs = fdb.schema(fprop);
  if (fs.target) {
    menuRow(el, { icon: 'link-2', label: t('relationLimit'), value: limitLabel(fs), arrow: true }, () =>
      subPage(nav, t('relationLimit'), (page) => {
        for (const one of [true, false])
          menuRow(
            page,
            {
              label: one ? t('limitOne') : t('limitNone'),
              checked: (fdb.schema(fprop).limit === 'one') === one,
            },
            () => {
              const next = { ...fdb.schema(fprop) };
              if (one) next.limit = 'one';
              else delete next.limit;
              fdb.saveSchema(fprop, next);
              nav.again();
            },
          );
        page.createDiv({
          cls: 'buba-base-pop-hint',
          text: s.reverseOf
            ? t('limitHintReverse', { field: fdb.displayName(fprop), base: fdb.baseName() })
            : t('limitHint'),
        });
      }),
    );
    const twoWay = !!fdb.reverseOf(fs);
    toggle(el, t('twoWay', { base: db.store.baseName(fs.target) }), 'arrow-left-right', twoWay, (on) => {
      //                                                                                
      if (on) void told(fdb.setTwoWay(fprop, true), 'two-way relation').then(nav.again);
      else {
        // The confirmation is a dialog: the field panel, a menu above dialogs, closes first.
        nav.close();
        askTwoWayOff(fdb, fprop, () => {});
      }
    });
  }
  if (!target) return;
  const other = db.other(target);
  const shown = s.pickerProps ?? [];
  menuRow(
    el,
    { icon: 'list', label: t('pickerProps'), value: shown.length ? String(shown.length) : '', arrow: true },
    () => propsPage(),
  );
  const propsPage = (refill = false): void =>
    subPage(
      nav,
      t('pickerProps'),
      (page) => {
        page.createDiv({
          cls: 'buba-base-pop-hint',
          text: t('pickerPropsHint', { base: db.store.baseName(target) }),
        });
        const now = db.schema(prop).pickerProps ?? [];
        for (const p of other.knownProps().filter((x) => x !== TITLE_PROP && x.startsWith('note.')))
          menuRow(
            page,
            { icon: TYPE_ICONS[other.schema(p).type], label: other.displayName(p), checked: now.includes(p) },
            () => {
              const cur = db.schema(prop).pickerProps ?? [];
              const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
              const field = { ...db.schema(prop) };
              if (next.length) field.pickerProps = next;
              else delete field.pickerProps;
              db.saveSchema(prop, field);
              refillFieldPage(el, () => propsPage(true));
            },
          );
      },
      refill,
    );
  const filter = s.pickerFilter ?? [];
  menuRow(
    el,
    { icon: 'list-filter', label: t('pickerFilter'), value: filterSummary(other, filter), arrow: true },
    () => filterPages(),
  );
  const filterPages = conditionPages({
    title: t('pickerFilter'),
    hint: t('pickerFilterHint', { base: db.store.baseName(target) }),
    conditions: () => (db.schema(prop).pickerFilter ?? []).map((c) => ({ ...c })),
    setConditions: (conditions: Condition[]) => {
      const field = { ...db.schema(prop) };
      if (conditions.length) field.pickerFilter = conditions;
      else delete field.pickerFilter;
      db.saveSchema(prop, field);
      refillFieldPage(nav.el, current);
    },
    props: () => other.knownProps().filter((p) => p.startsWith('note.')),
    schema: (p) => other.schema(p),
    label: (p) => other.displayName(p),
    icon: (p) => TYPE_ICONS[other.schema(p).type],
    page: (fill, self) => {
      const same = !!self && self === drawnPage;
      const top = same ? nav.el.scrollTop : 0;
      const present = prepareSettingsPage(nav.el, !same);
      drawnPage = self;
      if (self) current = self;
      nav.el.empty();
      fill(nav.el);
      nav.el.scrollTop = top;
      nav.replace();
      present();
    },
    back: nav.back,
    close: nav.close,
  });
  let current: () => void = filterPages;
  let drawnPage: (() => void) | undefined;
}

/** "Status is not Done" — one condition in words; several as a count. */
function filterSummary(other: Db, filter: readonly Condition[]): string {
  if (!filter.length) return '';
  if (filter.length > 1) return String(filter.length);
  const c = filter[0]!;
  return `${other.displayName(c.prop)} ${opLabel(c.op)} ${valueLabel(other.schema(c.prop), c.op, c.value)}`.trim();
}

// ---------- status ----------

export function optionNameInput(parent: HTMLElement, kind: 'status' | 'label'): HTMLInputElement {
  const name = t('addOption');
  // Status lists place the same plus in the mark column, outside the name's typing area.
  return parent.createEl('input', {
    cls: 'buba-base-picker-input buba-base-option-control',
    attr: { placeholder: kind === 'status' ? name : '+ ' + name, 'aria-label': name },
  });
}

export function statusRows(nav: FieldNav, s: FieldSchema): void {
  const { db, el } = nav;
  const options = s.options ?? [];
  // Heads and options in one list: an option is dragged within its group or into another, as in Notion
  //                                                                      
  const list = el.createDiv({ cls: 'buba-base-status-list' });
  for (const g of STATUS_GROUPS) {
    const head = list.createDiv({
      cls: 'buba-base-pop-section buba-base-section-row buba-base-status-item buba-base-no-drag',
      attr: { 'data-head': g },
    });
    head.createSpan({ text: groupLabel(g) });
    const add = head.createEl('button', {
      cls: 'buba-base-pop-btn buba-base-menu-action buba-base-option-control',
      attr: { type: 'button', 'aria-label': t('addOptionTo', { group: groupLabel(g) }) },
    });
    setIcon(add, 'plus');
    add.addEventListener('click', (e) => {
      e.stopPropagation();
      addInput(g);
    });
    for (const o of options.filter((x) => groupOf(x) === g)) {
      const row = list.createDiv({
        cls: 'buba-base-picker-row buba-base-status-item buba-base-option-control',
        attr: { 'data-name': o.name },
      });
      optionGrip(row);
      statusMark(row, statusLook(o), o.color);
      row.createSpan({ cls: 'buba-base-pop-label', text: o.name });
      if (statusDefault(s) === o.name) row.createSpan({ cls: 'buba-base-pop-value', text: t('defaultMark') });
      optionActions(row, o.name, (button) => openOptionEditor(db, button, nav.prop, o, nav.again));
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        row.querySelector<HTMLElement>('.buba-base-menu-action')?.click();
      });
      showTruncatedMenuText(row, '.buba-base-pop-label, .buba-base-pop-value');
    }
    const slot = list.createDiv({ cls: 'buba-base-status-add', attr: { 'data-group': g } });
    slot.hide();
  }
  const current = optionTarget(db, list, s);
  makeSortable(list, {
    item: '.buba-base-status-item',
    handle: '.buba-base-drag',
    onDrop: (from, to) => {
      const field = current();
      if (
        !field?.options ||
        field.options.length !== options.length ||
        field.options.some((o, i) => o.name !== options[i]!.name || groupOf(o) !== groupOf(options[i]))
      )
        return;
      const items: StatusItem[] = [...list.querySelectorAll<HTMLElement>('.buba-base-status-item')].map(
        (row) =>
          row.dataset.head ? { head: row.dataset.head as StatusGroup } : { name: row.dataset.name ?? '' },
      );
      db.saveSchema(nav.prop, {
        ...field,
        options: regroupStatus(field.options ?? [], moveItem(items, from, to)),
      });
      nav.again();
    },
  });
  /** An input under the group's options: Enter adds the option to that group. */
  const addInput = (g: StatusGroup): void => {
    const slot = el.querySelector<HTMLElement>(`.buba-base-status-add[data-group="${g}"]`);
    if (!slot) return;
    slot.empty();
    slot.show();
    const input = optionNameInput(slot, 'status');
    input.focus();
    input.addEventListener('keydown', (e) => {
      const name = input.value.trim();
      if (e.key === 'Escape') slot.hide();
      if (e.key !== 'Enter' || e.isComposing || !name) return;
      const field = current();
      if (!field) return;
      const opts = field.options ?? [];
      const existing = statusOption(opts, name);
      if (existing) {
        new Notice(t('optionNameTaken', { name: existing.name }));
        return;
      }
      if (!canAddOption(opts.length)) {
        new Notice(t('optionsLimit', { count: OPTIONS_LIMIT }));
        return;
      }
      const next: SelectOption = { name, color: nextColor(opts, name), group: g };
      db.saveSchema(nav.prop, { ...field, options: [...opts, next] });
      nav.again();
    });
  };
  el.createDiv({ cls: 'buba-base-pop-sep' });
  menuRow(
    el,
    { icon: 'star', label: t('statusDefault'), value: statusDefault(s) ?? t('none'), arrow: true },
    () =>
      subPage(nav, t('statusDefault'), (page) => {
        for (const o of options) {
          const row = menuRow(page, { label: o.name, checked: statusDefault(s) === o.name }, () => {
            chooseStatusDefault(db, s, o.name);
            nav.again();
          });
          const icon = row.querySelector<HTMLElement>('.buba-base-pop-icon');
          if (icon) statusMark(icon, statusLook(o), o.color);
        }
      }),
  );
  const looks = [
    { id: 'circle', label: t('statusAsCircle') },
    { id: 'checkbox', label: t('statusAsCheckbox') },
  ] as const;
  const seg = el.createDiv({ cls: 'buba-base-pop-row buba-base-choice-row' });
  //                                                                       
  setIcon(seg.createSpan({ cls: 'buba-base-pop-icon' }), 'eye');
  seg.createSpan({ cls: 'buba-base-pop-label', text: t('statusLook') });
  const box = seg.createDiv({ cls: 'buba-base-segments' });
  for (const l of looks) {
    const b = box.createDiv({
      cls: 'buba-base-segment' + ((s.display ?? 'circle') === l.id ? ' is-active' : ''),
      text: l.label,
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = { ...db.schema(nav.prop) };
      if (l.id === 'checkbox') next.display = 'checkbox';
      else delete next.display;
      db.saveSchema(nav.prop, next);
      nav.again();
    });
  }
  labelToggle(nav, s);
}

/**
 * «Default value» of a select, a multi-select, a priority, a checkbox and a date (audit item 6; a status has its
 * own among its groups): what a new row gets (core/bases/row.ts `defaultValue`), as in Notion.
 */
export function defaultRow(nav: FieldNav, s: FieldSchema): void {
  const { db } = nav;
  if (!DEFAULT_TYPES.includes(s.type) || s.type === 'status') return;
  const def = s.default;
  const list = Array.isArray(def) ? def : def ? [def] : [];
  const save = (value: string | string[] | null) => {
    const next = { ...db.schema(nav.prop) };
    if (value === null || (Array.isArray(value) && !value.length)) delete next.default;
    else next.default = value;
    db.saveSchema(nav.prop, next);
  };
  const shown = (): string => {
    if (s.type === 'priority') {
      const p = parsePriority(def);
      return p ? priorityLabel(p) : t('none');
    }
    if (s.type === 'checkbox') return def === CHECKED ? t('defaultChecked') : t('none');
    if (s.type === 'date') return def === TODAY ? t('defaultToday') : t('none');
    return list.length ? list.join(', ') : t('none');
  };
  const options = s.type === 'select' || s.type === 'multi';
  // A field of people shows its default as its cells show people: the same avatar — drawing or letter by the shared
  //                                                                                                                
  const people = options && !!s.people;
  const colorOf = (name: string): string => s.options?.find((o) => o.name === name)?.color ?? 'gray';
  const parent = menuRow(
    nav.el,
    { icon: 'star', label: t('fieldDefault'), value: shown(), arrow: true },
    () =>
      subPage(nav, t('fieldDefault'), (page) => {
        const pick = (value: string | string[] | null) => {
          save(value);
          nav.again();
        };
        /* 
                                                                                                                          
                                                                                                       
         */
        const asOption = (row: HTMLElement, name: string, color: string, cls = ''): void => {
          row.querySelector('.buba-base-pop-icon')?.remove();
          const label = row.querySelector<HTMLElement>('.buba-base-pop-label');
          if (!label) return;
          label.empty();
          if (people) optionLabel(label, s, name, color, db.personKind(name), 'default-value');
          else pill(label, name, color, cls);
        };
        const choose = (name: string, on: boolean) =>
          // A multi-select takes several: a click adds or takes away one.
          pick(s.type === 'select' ? name : on ? list.filter((x) => x !== name) : [...list, name]);
        const none = menuRow(page, { label: t('none'), checked: !list.length }, () => pick(null));
        if (people) {
          asOption(none, t('none'), 'gray');
          const chip = none.querySelector<HTMLElement>('.buba-base-person');
          chip?.addClass('is-none');
          chip?.querySelector('.buba-base-avatar')?.setAttr('aria-hidden', 'true');
        } else if (options) asOption(none, t('none'), 'default', 'is-faint');
        const choices = (people && db.store?.people ? db.store.people.list() : s.options) ?? [];
        if (options)
          for (const o of choices) {
            const on = list.includes(o.name);
            const row = menuRow(page, { label: o.name, checked: on }, () => choose(o.name, on));
            asOption(row, o.name, o.color);
          }
        // A stored name no longer among the people (removed, or its file not yet synced) still shows, chosen: hidden,
        // it could not be taken away. Choosing it again writes the same.
        if (people)
          for (const name of list.filter((n) => !choices.some((o) => o.name === n))) {
            const row = menuRow(page, { label: name, checked: true }, () => choose(name, true));
            asOption(row, name, colorOf(name));
          }
        else if (s.type === 'priority')
          for (const p of PRIORITIES) {
            const row = menuRow(page, { label: priorityLabel(p), checked: parsePriority(def) === p }, () =>
              pick(p),
            );
            const icon = row.querySelector<HTMLElement>('.buba-base-pop-icon');
            if (icon) priorityMark(icon, p);
          }
        else if (s.type === 'checkbox')
          menuRow(page, { label: t('defaultChecked'), checked: def === CHECKED }, () => pick(CHECKED));
        else if (s.type === 'date')
          menuRow(page, { label: t('defaultToday'), checked: def === TODAY }, () => pick(TODAY));
      }),
  );
  //                                                                                                                  
  const value = parent.querySelector<HTMLElement>('.buba-base-pop-value');
  if (people && list.length && value) {
    value.empty();
    value.addClass('mod-people');
    if (list.length === 1)
      personChip(value, list[0]!, colorOf(list[0]!), db.personKind(list[0]!), 'default-value');
    else renderPeople(value, list, colorOf, false, (name) => db.personKind(name), false, 'default-value');
    //                                                                                                           
    value.win?.requestAnimationFrame?.(() => {
      const name = value.querySelector<HTMLElement>('.buba-base-person-name');
      if (name && name.scrollWidth > name.clientWidth + 1) value.addClass('is-avatar-only');
    });
  }
}

/** "Label beside the mark": off — the label shows on hover. */
export function labelToggle(nav: FieldNav, s: FieldSchema): void {
  const { db, el } = nav;
  toggle(el, t('showLabel'), 'type', !!s.showLabel, (on) => {
    const next = { ...db.schema(nav.prop) };
    if (on) next.showLabel = true;
    else delete next.showLabel;
    db.saveSchema(nav.prop, next);
    nav.again();
  });
}

/**
 * «One person at most» of a «People» field (Notion's «Limit»; D-4): one name or a list. Turning it on keeps the
 * first name of a list (a mass edit with «Undo»); off, a name becomes a list of one.
 */
export function peopleLimit(nav: FieldNav, s: FieldSchema): void {
  const { db, el, prop } = nav;
  toggle(el, t('peopleOne'), 'user-round', s.type === 'select', (on) => {
    if (db.structureRefused()) return nav.again();
    void changeType(db, prop, on ? 'select' : 'multi', db.schema(prop).options).then(() => {
      const now = db.schema(prop);
      if (!now.people) db.saveSchema(prop, { ...now, people: true });
      nav.again();
    });
  });
}

// ---------- rollup ----------

/** The settings represented by the menu, including the identity and type of its source in the other base. */
export function rollupMenuState(db: Db, field: FieldSchema): string {
  const cfg = field.rollup;
  const relation = cfg && db.schema(cfg.relation);
  const target = relation && db.relatedBase(relation);
  const property = cfg && target ? db.other(target).schema(cfg.prop) : null;
  return JSON.stringify([
    field.id,
    field.type,
    cfg,
    field.openOnly,
    relation?.id,
    target,
    property?.id,
    property?.type,
    db.structureLocked(),
  ]);
}

export function rollupRows(nav: FieldNav, s: FieldSchema): void {
  const { db, el, prop } = nav;
  const cfg = s.rollup;
  if (db.structureLocked()) {
    const target = cfg && db.relatedBase(db.schema(cfg.relation));
    const other = target && db.other(target);
    for (const [label, value] of [
      [t('rollupRelation'), cfg && db.displayName(cfg.relation)],
      [
        t('rollupProperty'),
        cfg && other && (cfg.prop === TITLE_PROP ? t('typeTitle') : other.displayName(cfg.prop)),
      ],
      [t('rollupCalculate'), cfg && rollupFnLabel(cfg.fn)],
    ] as const) {
      menuRow(el, { label, value: value || t('notChosen'), disabled: true }, () => {});
    }
    if (cfg?.fn === 'percentGroup')
      menuRow(
        el,
        { label: t('rollupGroup'), value: groupLabel(cfg.group ?? 'done'), disabled: true },
        () => {},
      );
    el.createDiv({ cls: 'buba-base-pop-hint', text: db.lockedNotice() });
    return;
  }
  const relations = db
    .knownProps()
    .filter((p) => p !== prop && db.schema(p).type === 'relation' && !!db.relatedBase(db.schema(p)));
  if (!relations.length) {
    el.createDiv({ cls: 'buba-base-pop-hint', text: t('rollupNeedsRelation') });
    return;
  }
  const rel = cfg ? db.schema(cfg.relation) : undefined;
  const target = rel ? db.relatedBase(rel) : null;
  const other = target ? db.other(target) : null;
  const shown = rollupMenuState(db, s);
  function save(patch: Partial<RollupConfig>, openOnly?: boolean): void {
    if (!el.isConnected) return;
    const field = db.schema(prop);
    if (db.structureRefused() || shown !== rollupMenuState(db, field)) return nav.again();
    const next: RollupConfig = { relation: '', prop: TITLE_PROP, fn: 'count', ...field.rollup, ...patch };
    if (next.fn !== 'percentGroup') delete next.group;
    if (next.prop !== field.rollup?.prop || next.relation !== field.rollup?.relation) delete next.only;
    const relation = db.schema(next.relation);
    const targetId = db.relatedBase(relation);
    if (!targetId) return nav.again();
    const related = db.other(targetId);
    const property = related.schema(next.prop);
    // The native writer calls this again: the linked field may have changed while our write was pending.
    const valid = () => {
      const currentRelation = db.schema(next.relation);
      const currentProperty = related.schema(next.prop);
      return (
        currentRelation.id === relation.id &&
        db.relatedBase(currentRelation) === targetId &&
        currentProperty.id === property.id &&
        (patch.prop === undefined || related.knownProps().includes(next.prop)) &&
        rollupFnsFor(currentProperty.type, next.prop).includes(next.fn) &&
        (openOnly === undefined || (next.fn !== 'percentGroup' && !!doneField(db.store.fields(targetId))))
      );
    };
    if (!valid()) return nav.again();
    const updated = { ...field, rollup: next };
    if (openOnly === true) updated.openOnly = true;
    if (openOnly === false) delete updated.openOnly;
    const page = el.firstElementChild;
    void told(db.store.saveField(db.baseId, updated, undefined, valid), `rollup ${prop}`).then(() => {
      if (el.isConnected && el.firstElementChild === page) nav.again();
    });
  }
  menuRow(
    el,
    {
      icon: 'link-2',
      label: t('rollupRelation'),
      value: cfg ? db.displayName(cfg.relation) : t('notChosen'),
      arrow: true,
    },
    () =>
      subPage(nav, t('rollupRelation'), (page) => {
        for (const p of relations)
          menuRow(
            page,
            { icon: TYPE_ICONS.relation, label: db.displayName(p), checked: cfg?.relation === p },
            () => save({ relation: p, prop: TITLE_PROP, fn: 'count' }),
          );
      }),
  );
  if (!cfg || !other) return;
  menuRow(
    el,
    {
      icon: 'list',
      label: t('rollupProperty'),
      value: cfg.prop === TITLE_PROP ? t('typeTitle') : other.displayName(cfg.prop),
      arrow: true,
    },
    () =>
      subPage(nav, t('rollupProperty'), (page) => {
        for (const p of other.knownProps().filter((x) => x.startsWith('note.')))
          menuRow(
            page,
            {
              icon: TYPE_ICONS[other.schema(p).type],
              label: p === TITLE_PROP ? t('typeTitle') : other.displayName(p),
              checked: cfg.prop === p,
            },
            () => {
              const fns = rollupFnsFor(other.schema(p).type, p);
              save({ prop: p, fn: fns.includes(cfg.fn) ? cfg.fn : 'count' });
            },
          );
      }),
  );
  menuRow(
    el,
    { icon: 'sigma', label: t('rollupCalculate'), value: rollupFnLabel(cfg.fn), arrow: true },
    () => {
      if (shown !== rollupMenuState(db, db.schema(prop))) return nav.again();
      subPage(nav, t('rollupCalculate'), (page) => {
        for (const fn of rollupFnsFor(other.schema(cfg.prop).type, cfg.prop))
          menuRow(page, { label: rollupFnLabel(fn), checked: cfg.fn === fn }, () => save({ fn }));
      });
    },
  );
  if (cfg.fn === 'percentGroup')
    menuRow(
      el,
      { icon: 'circle-dot', label: t('rollupGroup'), value: groupLabel(cfg.group ?? 'done'), arrow: true },
      () =>
        subPage(nav, t('rollupGroup'), (page) => {
          for (const g of STATUS_GROUPS)
            menuRow(page, { label: groupLabel(g), checked: (cfg.group ?? 'done') === g }, () =>
              save({ fn: 'percentGroup', group: g }),
            );
        }),
    );
  // Only the open rows (G23): offered where the related base says what is done — its status — and not for a percent
  // of a status group, which would be of open rows alone.
  if (cfg.fn !== 'percentGroup' && doneField(other.store.fields(other.baseId))) {
    toggle(el, ta('rollupOpenOnly'), 'circle-dashed', s.openOnly === true, (on) => save({}, on));
    if (s.openOnly)
      el.createDiv({
        cls: 'buba-base-pop-hint',
        text: ta('rollupOpenOnlyHint', { group: groupLabel('done') }),
      });
  }
  //                                                                                                  
  if (!readableProp(cfg.prop)) el.createDiv({ cls: 'buba-base-pop-hint', text: t('rollupComputedHint') });
  el.createDiv({ cls: 'buba-base-pop-hint', text: t('rollupHint') });
}
