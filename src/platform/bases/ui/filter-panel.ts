//                                                                                                          
//                                                                                                               
//                                                                                                                 
//                                                                                                             
//                                                                                                                  
//                                                                                                             
//                                                                             
import { Notice, setIcon, type App } from 'obsidian';
import {
  parseRelPeriod,
  REL_DIRS,
  REL_UNITS,
  relRange,
  type RelDir,
  type RelUnit,
} from '../../../core/bases/calendar.ts';
import { isRuleOp, needsValue } from '../../../core/bases/conditional.ts';
import { civilToday, dayNumber, parseCivil, weekStart, type CivilDate } from '../../../core/bases/dates.ts';
import { civilText } from '../../../core/bases/days.ts';
import {
  isDateLike,
  menuType,
  menuTypeIcon,
  TITLE_PROP,
  TYPE_ICONS,
  type FieldSchema,
} from '../../../core/bases/fields.ts';
import {
  blindRaw,
  FILTER_DEPTH,
  FILTER_MAX,
  countRules,
  defaultFilterOp,
  filterOpsOf,
  ME_VALUE,
  rawText,
  splitFilter,
  type Conj,
  type FieldOf,
  type FilterGroup,
  type FilterRaw,
  type FilterRule,
} from '../../../core/bases/filter-tree.ts';
import {
  byGroup,
  groupLabel,
  parsePriority,
  PRIORITIES,
  priorityLabel,
  STATUS_GROUPS,
  statusLook,
  type StatusGroup,
} from '../../../core/bases/status.ts';
import { intlLanguage, parseNumber } from '../../../core/bases/values.ts';
import { tagList } from '../../../core/bases/tags.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Person } from '../../../core/bases/people.ts';
import { optionLabel, pill, showDate } from './cells.ts';
import { opLabel, TOKEN_LABEL } from './conditions.ts';
import { DatePicker } from './date-picker.ts';
import type { Db } from './db.ts';
import { bindHistoryKeys, historyOf } from './history.ts';
import { renderIcon } from './icon.ts';
import { avatar } from './people.ts';
import { dropdown, focusSearch, menuRow, pickerKeys, popHeader, Popover } from './popover.ts';
import { prepareSettingsPage } from './settings-motion.ts';
import { priorityMark, statusMark } from './status-cell.ts';
import './filter-panel.css';
import { segmented } from '../../ui/segmented.ts';
import { rule } from '../../ui/rule.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';

const RELATION_LIMIT = 200;

/** The existing compact rule controls act as buttons on Tab, Enter and Space. */
function keyboardButton(el: HTMLElement): void {
  el.setAttrs({ role: 'button', tabindex: '0' });
  pressByKeys(el);
}

function menuKeys(pop: Popover, anchor: HTMLElement, at = 0): void {
  pop.backTo = anchor;
  pop.el.tabIndex = -1;
  pickerKeys(pop.el, pop.el, '.buba-base-pop-row', { at, scrollResults: true })();
  focusSearch(pop.el);
}

/** What the panel needs from the view. */
export interface FilterHost {
  db: Db;
  /** The view's one filter as stored now (Bases' part and the module's). */
  filterTree(scope?: 'view' | 'base'): FilterGroup;
  filterScope(): string[];
  /** Writes the filter (the view splits it between Bases and the module). */
  setFilterTree(tree: FilterGroup, scope?: 'view' | 'base'): boolean;
  fieldOf: FieldOf;
  /** `listener` runs when Bases reports the view again; returns the undo. */
  onConfigChange(listener: () => void): () => void;
  /** Opens Obsidian's own filter window (expressions, the filter of all views). */
  openObsidianFilter(): void;
  locked(): boolean;
}

/** Properties a rule can test: the title first, then the base's properties (file properties are Obsidian's). */
function filterProps(db: Db): string[] {
  const all = db.knownProps().filter((p) => !p.startsWith('file.'));
  return all.sort((a, b) => (a === TITLE_PROP ? -1 : b === TITLE_PROP ? 1 : 0));
}

const clone = <T>(v: T): T => structuredClone(v);

/** Label of an operator in the filter: the module's words; a number's as signs, as Notion writes them. */
function filterOpLabel(op: string): string {
  return opLabel(op);
}

/** The short text of a period relative to today: «this week», «past month». */
export function periodLabel(value: unknown): string {
  const p = parseRelPeriod(value);
  return p ? t(PHRASE[p.dir][p.unit]) : '';
}

const PHRASE = {
  past: { day: 'relPastDay', week: 'relPastWeek', month: 'relPastMonth', year: 'relPastYear' },
  next: { day: 'relNextDay', week: 'relNextWeek', month: 'relNextMonth', year: 'relNextYear' },
  this: { day: 'relThisDay', week: 'relThisWeek', month: 'relThisMonth', year: 'relThisYear' },
} as const satisfies Record<RelDir, Record<RelUnit, string>>;
const DIR_WORD = {
  past: { day: 'relDirPastM', week: 'relDirPastF', month: 'relDirPastM', year: 'relDirPastM' },
  next: { day: 'relDirNextM', week: 'relDirNextF', month: 'relDirNextM', year: 'relDirNextM' },
  this: { day: 'relDirThisM', week: 'relDirThisF', month: 'relDirThisM', year: 'relDirThisM' },
} as const satisfies Record<RelDir, Record<RelUnit, string>>;
const UNIT_WORD = {
  day: 'relUnitDay',
  week: 'relUnitWeek',
  month: 'relUnitMonth',
  year: 'relUnitYear',
} as const;

/** A date value as the filter row shows it: the field's date format, a date word, a range, a period. */
function dateValueLabel(field: FieldSchema, op: string, value: unknown): string {
  if (typeof value !== 'string' || value === '') return '';
  if (op === 'relative') return periodLabel(value);
  const one = (v: string) =>
    v === 'today' || v === 'tomorrow' || v === 'yesterday' ? t(TOKEN_LABEL[v]) : showDate(field, v, false);
  if (op === 'between') {
    const [a = '', b = ''] = value.split('/');
    return t('dateRange', { from: a ? one(a) : '…', to: b ? one(b) : '…' });
  }
  return one(value);
}

/** The text of a rule's value on its button. */
function valueText(host: FilterEditorHost, field: FieldSchema, rule: FilterRule): string {
  const v = rule.value;
  if (v === undefined || v === '') return '';
  if (rule.op === 'inGroup' || rule.op === 'notInGroup') return groupLabel(v as StatusGroup);
  if (v === ME_VALUE) return t('filterMe');
  if (isDateLike(field.type)) return dateValueLabel(field, rule.op, v);
  if (field.type === 'priority') return priorityLabel(parsePriority(v));
  if (field.type === 'relation') {
    return host.relationTitle(String(v)) ?? String(v).split('/').pop()!.replace(/\.md$/, '');
  }
  return String(v);
}

/** Whether a rule's value is picked from a list or a window rather than typed. */
function picksValue(field: FieldSchema, op: string): boolean {
  if (op === 'inGroup' || op === 'notInGroup') return true;
  return (
    ['select', 'multi', 'status', 'priority', 'relation', 'tags'].includes(field.type) ||
    isDateLike(field.type)
  );
}

/** A filter reached from settings occupies that same panel until Back or dismissal. */
export interface FilterParent {
  pop: Popover;
  back(): void;
}

/** Opens the filter panel of a view at `anchor`; `addFor` — with a new rule for that property at the end. */
export function openFilterPanel(
  host: FilterHost,
  anchor: HTMLElement,
  addFor?: string,
  parent?: FilterParent,
): void {
  if (host.locked()) {
    new Notice(t('viewLockedNotice'));
    return;
  }
  const db = host.db;
  const pop = parent?.pop ?? new Popover(db.app, anchor, 'buba-base-menu');
  const offHistory = parent ? undefined : bindHistoryKeys(pop.scope, undefined, historyOf(db.store));
  openFilterEditor(
    {
      app: db.app,
      properties: () => filterProps(db),
      schema: (prop) => db.schema(prop),
      label: (prop) => db.displayName(prop),
      me: () => db.store.people?.me(),
      optionColor: (prop, name) => db.optionColor(prop, name),
      personKind: (name) => db.personKind(name),
      startOf: (prop) => db.startOf(prop),
      tags: (prop) => tagValues(db, prop),
      relations: (field) => {
        const target = db.relatedBase(field);
        if (!target) return null;
        const other = db.other(target);
        return db.rowsOf(target).map((file) => ({
          path: file.path,
          title: other.title(file) || t('untitled'),
          icon: other.rowIcon(file),
        }));
      },
      relationTitle: (path) => {
        const file = db.app.vault.getFileByPath(path) ?? db.app.vault.getFileByPath(`${path}.md`);
        return file ? db.title(file) || t('untitled') : null;
      },
      filterTree: (scope) => host.filterTree(scope),
      setFilterTree: (tree, scope) => !!host.setFilterTree(tree, scope),
      onConfigChange: (listener) => host.onConfigChange(listener),
      native: {
        key: (tree) => JSON.stringify(splitFilter(tree, host.fieldOf)),
        fieldOf: host.fieldOf,
        scope: () => host.filterScope(),
        open: () => host.openObsidianFilter(),
      },
    },
    anchor,
    pop,
    { back: parent ? () => parent.back() : undefined, addFor, offHistory, transition: !!parent },
  );
}

type FilterScope = 'view' | 'base';

export interface FilterEditorHost {
  app: App;
  properties(): string[];
  schema(prop: string): FieldSchema;
  label(prop: string): string;
  me(): Pick<Person, 'name' | 'color' | 'kind'> | undefined;
  optionColor(prop: string, name: string): string;
  personKind(name: string): ReturnType<Db['personKind']>;
  startOf?(prop: string): FieldSchema | null;
  tags(prop: string): string[];
  relations(field: FieldSchema): { path: string; title: string; icon?: unknown }[] | null;
  relationTitle(path: string): string | null;
  filterTree(scope: FilterScope): FilterGroup;
  setFilterTree(tree: FilterGroup, scope: FilterScope): boolean | Promise<boolean>;
  onConfigChange?(listener: () => void): () => void;
  native?: {
    key(tree: FilterGroup): string;
    fieldOf: FieldOf;
    scope(): string[];
    open(): void;
  };
}

/** The same rule editor can write to an ordinary base view or a standalone list. */
export function openFilterEditor(
  host: FilterEditorHost,
  anchor: HTMLElement,
  pop: Popover,
  {
    back,
    addFor,
    offHistory,
    transition = false,
  }: {
    back?: () => void;
    addFor?: string;
    offHistory?: () => void;
    transition?: boolean;
  } = {},
): void {
  const { app, native } = host;
  const key = (tree: FilterGroup) => native?.key(tree) ?? JSON.stringify(tree);
  let present: (() => void) | undefined = prepareSettingsPage(pop.el, transition);
  pop.el.addClass('buba-filter');
  pop.el.empty();
  pop.el.scrollTop = 0;
  let scope: FilterScope = 'view';
  let tree = clone(host.filterTree(scope));
  let written = key(tree);
  /** A field of the panel to focus after the redraw (a rule just added: its value). */
  let focusPath: string | null = null;

  const save = () => {
    const now = key(tree);
    if (now === written) return draw();
    written = now;
    const finish = (ok: boolean) => {
      if (pop.isClosed || !pop.el.contains(body)) return;
      if (!ok) {
        tree = clone(host.filterTree(scope));
        written = key(tree);
      }
      draw();
    };
    const saved = host.setFilterTree(clone(tree), scope);
    if (typeof saved === 'boolean') finish(saved);
    else
      void saved.then(finish, (error: unknown) => {
        console.error('Buba: filter not saved', error);
        new Notice(t('saveFailed'));
        finish(false);
      });
  };
  const off = host.onConfigChange?.(() => {
    if (pop.isClosed) return;
    // A change made elsewhere (Obsidian's own window, a hand edit of the `.base`, another pane): drawn anew.
    const stored = host.filterTree(scope);
    if (key(stored) === written) return;
    tree = clone(stored);
    written = key(tree);
    draw();
  });
  const closed = pop.onClose;
  pop.onClose = () => {
    off?.();
    offHistory?.();
    closed?.();
  };

  const head = popHeader(
    pop.el,
    t('filter'),
    back &&
      (() => {
        off?.();
        pop.onClose = closed;
        pop.el.removeClass('buba-filter');
        back();
      }),
  );
  if (back) head.querySelector('button')?.focus({ preventScroll: true });
  if (native)
    segmented<FilterScope>(
      pop.el,
      [
        { value: 'view', label: t('filterCurrentView') },
        { value: 'base', label: t('filterAllViews') },
      ],
      scope,
      (next) => {
        scope = next;
        tree = clone(host.filterTree(scope));
        written = key(tree);
        draw();
      },
    );
  // Keep the header alive when a value's blur saves and redraws the rules during a press on Back.
  const body = pop.el.createDiv({ cls: 'buba-filter-body' });
  const foot = pop.el.createDiv({ cls: 'buba-filter-foot' });

  const newRule = (): FilterRule => {
    const props = host.properties();
    const prop = props[0] ?? TITLE_PROP;
    return { kind: 'rule', prop, op: defaultFilterOp(host.schema(prop)) };
  };

  const draw = (): void => {
    const show = present ?? prepareSettingsPage(pop.el, false);
    present = undefined;
    const scroll = pop.el.scrollTop;
    const active = pop.el.ownerDocument.activeElement;
    const previousLine = active?.closest<HTMLElement>('.buba-filter-line')?.dataset.path;
    const previousControl =
      active &&
      body.contains(active) &&
      ['.mod-prop', '.mod-end', '.mod-op', '.buba-filter-value', '.buba-filter-more'].find((sel) =>
        active.matches(sel),
      );
    body.empty();
    foot.empty();
    if (scope === 'base') {
      for (const guard of native?.scope() ?? [])
        body.createDiv({ cls: 'buba-base-pop-hint buba-filter-scope', text: guard });
    }
    const blind = native ? blindRaw(tree, native.fieldOf) : new Set<FilterRaw>();
    if (!tree.items.length) body.createDiv({ cls: 'buba-base-pop-hint', text: t('filterEmpty') });
    drawList(body, tree, 0, '', blind);
    addButton(foot, tree, 0, '');
    const total = countRules(tree);
    if (tree.items.length) {
      rule(foot);
      menuRow(foot, { icon: 'trash-2', label: t('deleteFilter'), danger: true }, () => {
        tree = { kind: 'group', conj: 'and', items: [] };
        save();
      });
    }
    if (native) {
      const button = foot.createEl('button', {
        cls: 'buba-filter-native',
        text: t('filterObsidianWindow'),
        attr: { type: 'button' },
      });
      setIcon(button.createSpan(), 'code-2');
      button.addEventListener('click', (e) => {
        e.stopPropagation();
        pop.close();
        window.setTimeout(() => native.open(), 60);
      });
    }
    if (total >= FILTER_MAX)
      foot.createDiv({ cls: 'buba-base-pop-hint', text: t('filterLimit', { count: FILTER_MAX }) });
    pop.el.scrollTop = scroll;
    pop.place(anchor, !!back);
    show();
    if (focusPath) {
      const el = pop.el.querySelector<HTMLElement>(`[data-path="${focusPath}"] .buba-filter-input`);
      focusPath = null;
      el?.focus();
    } else if (previousControl && previousLine !== undefined) {
      const line = [...body.querySelectorAll<HTMLElement>('.buba-filter-line')].find(
        (el) => el.dataset.path === previousLine,
      );
      line?.querySelector<HTMLElement>(previousControl)?.focus({ preventScroll: true });
    }
  };

  /** The rules and groups of one group, each line with its «Where» / «And» / «Or». */
  const drawList = (
    parent: HTMLElement,
    g: FilterGroup,
    depth: number,
    path: string,
    blind: Set<FilterRaw>,
  ) => {
    dropdown<Conj>(app, parent, {
      cls: 'buba-filter-mode',
      value: g.conj,
      label: t('filterMode'),
      items: [
        { value: 'and', label: t('filterMatchAll') },
        { value: 'or', label: t('filterMatchAny') },
        { value: 'not', label: t('filterMatchNone') },
      ],
      onPick: (value) => {
        g.conj = value;
        save();
      },
    });
    g.items.forEach((n, i) => {
      const at = path ? `${path}.${i}` : String(i);
      const row = parent.createDiv({ cls: 'buba-filter-line' + (n.kind === 'group' ? ' mod-group' : '') });
      row.dataset.path = at;

      const main = row.createDiv({ cls: 'buba-filter-main' });
      if (n.kind === 'group') {
        const box = main.createDiv({ cls: 'buba-filter-group' });
        drawList(box, n, depth + 1, at, blind);
        if (!n.items.length) box.createDiv({ cls: 'buba-base-pop-hint', text: t('filterEmptyGroup') });
        addButton(box, n, depth + 1, at);
      } else if (n.kind === 'raw') rawLine(main, n, blind.has(n));
      else ruleLine(main, n);
      moreButton(row, g, i, depth);
    });
  };

  /** «Add filter rule ⌄»: a rule, or a group where one more level fits. */
  const addButton = (parent: HTMLElement, g: FilterGroup, depth: number, path: string) => {
    const child = (i: number) => (path ? `${path}.${i}` : String(i));
    const full = countRules(tree) >= FILTER_MAX;
    const b = parent.createDiv({ cls: 'buba-filter-add' + (full ? ' is-disabled' : '') });
    if (!full) keyboardButton(b);
    else b.setAttr('aria-disabled', 'true');
    setIcon(b.createSpan({ cls: 'buba-filter-add-icon' }), 'plus');
    b.createSpan({ text: t('addFilterRule') });
    setIcon(b.createSpan({ cls: 'buba-filter-caret' }), 'chevron-down');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (full) return;
      const m = new Popover(app, b, 'buba-base-menu', 260);
      menuRow(m.el, { icon: 'plus', label: t('addFilterRule') }, () => {
        m.close();
        g.items.push(newRule());
        focusPath = child(g.items.length - 1);
        save();
      }).addClass('buba-menu-option-lines');
      if (depth < FILTER_DEPTH) {
        hintRow(
          m.el,
          t('addFilterGroup'),
          t('addFilterGroupHint'),
          false,
          () => {
            m.close();
            g.items.push({ kind: 'group', conj: 'and', items: [newRule()] });
            focusPath = `${child(g.items.length - 1)}.0`;
            save();
          },
          'copy-plus',
        );
      }
      menuKeys(m, b);
    });
  };

  /** «…» of a line: delete, duplicate, turn a rule into a group. */
  const moreButton = (row: HTMLElement, g: FilterGroup, i: number, depth: number) => {
    const b = row.createSpan({ cls: 'buba-filter-more clickable-icon', attr: { 'aria-label': t('more') } });
    keyboardButton(b);
    setIcon(b, 'more-horizontal');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const n = g.items[i];
      if (!n) return;
      const m = new Popover(app, b, 'buba-base-menu', 220);
      menuRow(m.el, { icon: 'trash-2', label: t('filterRemove'), danger: true }, () => {
        m.close();
        g.items.splice(i, 1);
        save();
      });
      if (n.kind !== 'raw' && countRules(tree) + countRules(n) <= FILTER_MAX)
        menuRow(m.el, { icon: 'copy', label: t('filterDuplicate') }, () => {
          m.close();
          g.items.splice(i + 1, 0, clone(n));
          save();
        });
      if (n.kind === 'rule' && depth < FILTER_DEPTH)
        menuRow(m.el, { icon: 'copy-plus', label: t('filterToGroup') }, () => {
          m.close();
          g.items[i] = { kind: 'group', conj: 'and', items: [n] };
          save();
        });
      menuKeys(m, b);
    });
  };

  const rawLine = (el: HTMLElement, n: FilterRaw, blindHere: boolean) => {
    const box = el.createDiv({ cls: 'buba-filter-raw', attr: { 'aria-label': t('filterExpression') } });
    setIcon(box.createSpan({ cls: 'buba-filter-raw-icon' }), 'code-2');
    box.createSpan({ cls: 'buba-filter-raw-text', text: rawText(n.data) });
    if (blindHere) {
      const warn = el.createSpan({ cls: 'buba-filter-warn', attr: { 'aria-label': t('filterBlindRaw') } });
      setIcon(warn, 'alert-triangle');
    }
  };

  /** A rule: property, operator, value; any change drops the expression it was read from. */
  const ruleLine = (el: HTMLElement, n: FilterRule) => {
    const field = host.schema(n.prop);
    const change = (patch: Partial<FilterRule>) => {
      Object.assign(n, patch);
      delete n.text;
      if (isRuleOp(n.op) && !needsValue(n.op)) delete n.value;
      if ('value' in patch && patch.value === undefined) delete n.value;
      save();
    };
    // Property.
    const property = el.createDiv({ cls: 'buba-filter-property' });
    const pb = property.createDiv({ cls: 'buba-filter-btn mod-prop' });
    keyboardButton(pb);
    renderIcon(pb.createSpan({ cls: 'buba-filter-icon' }), field.icon, typeIconOf(field));
    // A date with an end (E5) filters by its start or by its end: the end is a second property, named as the date.
    const endOf = host.startOf?.(n.prop);
    const dated = endOf ?? (field.type === 'date' && field.end ? field : null);
    pb.createSpan({ cls: 'buba-filter-btn-text', text: host.label(endOf ? endOf.prop : n.prop) });
    setIcon(pb.createSpan({ cls: 'buba-filter-caret' }), 'chevron-down');
    pb.addEventListener('click', (e) => {
      e.stopPropagation();
      choosePropOf(pb, endOf ? endOf.prop : n.prop, (prop) => {
        if (prop === n.prop) return;
        const ops = filterOpsOf(host.schema(prop));
        change({
          prop,
          op: (ops as string[]).includes(n.op) ? n.op : defaultFilterOp(host.schema(prop)),
          value: undefined,
        });
      });
    });
    if (dated?.end) {
      const sb = property.createDiv({ cls: 'buba-filter-btn mod-end' });
      keyboardButton(sb);
      sb.createSpan({ cls: 'buba-filter-btn-text', text: endOf ? t('dateEnd') : t('dateStart') });
      setIcon(sb.createSpan({ cls: 'buba-filter-caret' }), 'chevron-down');
      sb.addEventListener('click', (e) => {
        e.stopPropagation();
        const m = new Popover(app, sb, 'buba-base-menu', 160);
        for (const [label, prop] of [
          [t('dateStart'), dated.prop],
          [t('dateEnd'), `note.${dated.end}`],
        ] as const)
          menuRow(m.el, { label, checked: n.prop === prop }, () => {
            m.close();
            if (prop !== n.prop) change({ prop });
          });
        menuKeys(m, sb, endOf ? 1 : 0);
      });
    }
    // Operator.
    const condition = el.createDiv({ cls: 'buba-filter-condition' });
    const ob = condition.createDiv({ cls: 'buba-filter-btn mod-op' });
    keyboardButton(ob);
    ob.createSpan({ cls: 'buba-filter-btn-text', text: filterOpLabel(n.op) });
    setIcon(ob.createSpan({ cls: 'buba-filter-caret' }), 'chevron-down');
    ob.addEventListener('click', (e) => {
      e.stopPropagation();
      const m = new Popover(app, ob, 'buba-base-menu buba-filter-operators', 220);
      for (const op of filterOpsOf(field))
        menuRow(m.el, { label: filterOpLabel(op), checked: n.op === op }, () => {
          m.close();
          if (op === n.op) return;
          // A value of another kind does not carry over: a group is not an option, a period not a date.
          const kind = (o: string) =>
            o === 'inGroup' || o === 'notInGroup'
              ? 'group'
              : o === 'relative'
                ? 'period'
                : o === 'between'
                  ? 'range'
                  : 'one';
          change(kind(op) === kind(n.op) ? { op } : { op, value: undefined });
        });
      menuKeys(
        m,
        ob,
        Math.max(
          0,
          filterOpsOf(field).findIndex((op) => op === n.op),
        ),
      );
    });
    // Value.
    if (isRuleOp(n.op) && !needsValue(n.op)) {
      condition.createDiv({ cls: 'buba-filter-value mod-none' });
      return;
    }
    if (picksValue(field, n.op)) {
      const vb = condition.createDiv({ cls: 'buba-filter-btn buba-filter-value' });
      keyboardButton(vb);
      drawValue(vb, field, n);
      vb.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isDateLike(field.type) && n.op !== 'inGroup' && n.op !== 'notInGroup')
          openDateWindow(vb, field, n, (value) => change({ value }));
        else openChoices(vb, field, n, (value) => change({ value }));
      });
      return;
    }
    const numeric = field.type === 'number' || field.type === 'rollup';
    const input = condition.createEl('input', {
      cls: 'buba-filter-input buba-filter-value',
      value: n.value === undefined ? '' : String(n.value),
      attr: { placeholder: t('ruleValue'), inputmode: numeric ? 'decimal' : 'text', spellcheck: 'false' },
    });
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
    });
    input.addEventListener('change', () => {
      const text = input.value.trim();
      if (!numeric) return change({ value: text || undefined });
      const num = parseNumber(text, field.format);
      change({ value: num === null ? (text ? text : undefined) : num });
    });
  };

  /** «Me» of a «People» rule: the owner's avatar, «Me», and in a list what it means. */
  const meLabel = (el: HTMLElement, hint = false) => {
    const me = host.me();
    const box = el.createSpan({ cls: 'buba-base-person' });
    avatar(box, me?.name ?? t('filterMe'), me?.color ?? 'gray', me?.kind);
    box.createSpan({ cls: 'buba-base-person-name', text: t('filterMe') });
    if (hint) el.createSpan({ cls: 'buba-filter-hint', text: t('filterMeHint') });
  };

  /** The value on its button: an option with its color, a status with its circle, a level, a row, a date. */
  const drawValue = (el: HTMLElement, field: FieldSchema, n: FilterRule) => {
    const v = n.value;
    if (v === undefined || v === '') {
      el.addClass('is-empty');
      el.createSpan({ cls: 'buba-filter-btn-text', text: t('filterChoose') });
      setIcon(el.createSpan({ cls: 'buba-filter-caret' }), 'chevron-down');
      return;
    }
    const box = el.createSpan({ cls: 'buba-filter-btn-text' });
    if (v === ME_VALUE) meLabel(box);
    else if (n.op === 'inGroup' || n.op === 'notInGroup') {
      statusMark(box, groupLook(v as StatusGroup), 'gray');
      box.createSpan({ text: ` ${groupLabel(v as StatusGroup)}` });
    } else if (field.type === 'status') {
      const o = (field.options ?? []).find((x) => x.name === v);
      statusMark(box, statusLook(o), o?.color ?? 'gray');
      box.createSpan({ text: ` ${String(v)}` });
    } else if (field.type === 'priority') {
      priorityMark(box, parsePriority(v));
      box.createSpan({ text: ` ${priorityLabel(parsePriority(v))}` });
    } else if (field.type === 'select' || field.type === 'multi')
      optionLabel(box, field, String(v), host.optionColor(n.prop, String(v)), host.personKind(String(v)));
    else if (field.type === 'tags') pill(box, String(v));
    else {
      if (isDateLike(field.type)) setIcon(box.createSpan({ cls: 'buba-filter-icon' }), 'calendar');
      box.createSpan({ text: valueText(host, field, n) });
    }
    setIcon(el.createSpan({ cls: 'buba-filter-caret' }), 'chevron-down');
  };

  /** A list of values to pick from, with search: options with colors, groups, levels, related rows. */
  const openChoices = (
    anchorEl: HTMLElement,
    field: FieldSchema,
    n: FilterRule,
    pick: (v: string) => void,
  ) => {
    const m = new Popover(app, anchorEl, 'buba-base-picker buba-filter-choices', 280);
    m.backTo = anchorEl;
    const choose = (v: string) => {
      m.close();
      pick(v);
    };
    const groups = n.op === 'inGroup' || n.op === 'notInGroup';
    const searchable = !groups && field.type !== 'priority';
    const input = searchable
      ? m.el
          .createDiv({ cls: 'buba-base-picker-head' })
          .createEl('input', { cls: 'buba-base-picker-input', attr: { placeholder: t('filterSearch') } })
      : null;
    const list = m.el.createDiv({ cls: 'buba-base-picker-list' });
    const row = (checked: boolean, fill: (el: HTMLElement) => void, v: string) => {
      const r = list.createDiv({ cls: 'buba-base-picker-row is-option' });
      fill(r);
      if (checked) setIcon(r.createSpan({ cls: 'buba-base-pop-check' }), 'check');
      r.addEventListener('click', (e) => {
        e.stopPropagation();
        choose(v);
      });
    };
    const render = () => {
      list.empty();
      const q = input?.value.trim().toLocaleLowerCase() ?? '';
      const has = (s: string) => !q || s.toLocaleLowerCase().includes(q);
      if (groups) {
        for (const g of STATUS_GROUPS)
          row(
            n.value === g,
            (r) => {
              statusMark(r, groupLook(g), 'gray');
              r.createSpan({ cls: 'buba-base-pop-label', text: groupLabel(g) });
            },
            g,
          );
        return;
      }
      if (field.type === 'priority') {
        for (const p of PRIORITIES)
          row(
            parsePriority(n.value) === p,
            (r) => {
              priorityMark(r, p);
              r.createSpan({ cls: 'buba-base-pop-label', text: priorityLabel(p) });
            },
            p,
          );
        return;
      }
      if (field.type === 'status') {
        const options = byGroup(field.options);
        for (const g of STATUS_GROUPS) {
          const inGroup = options.filter((o) => (o.group ?? 'todo') === g && has(o.name));
          if (!inGroup.length) continue;
          list.createDiv({ cls: 'buba-base-pop-section', text: groupLabel(g) });
          for (const o of inGroup)
            row(
              n.value === o.name,
              (r) => {
                statusMark(r, statusLook(o), o.color);
                r.createSpan({ cls: 'buba-base-pop-label', text: o.name });
              },
              o.name,
            );
        }
        return;
      }
      if (field.type === 'relation') {
        const rows = host.relations(field);
        if (!rows) return void list.createDiv({ cls: 'buba-base-pop-hint', text: t('reverseBroken') });
        const matches = rows.filter(({ title }) => has(title)).sort((a, b) => a.title.localeCompare(b.title));
        for (const { path, title, icon } of matches.slice(0, RELATION_LIMIT)) {
          row(
            n.value === path,
            (r) => {
              renderIcon(r.createSpan({ cls: 'buba-filter-icon' }), icon, 'file-text');
              r.createSpan({ cls: 'buba-base-pop-label', text: title });
            },
            path,
          );
        }
        if (matches.length > RELATION_LIMIT)
          list.createDiv({
            cls: 'buba-base-pop-hint',
            text: t('moreRowsHint', { count: matches.length - RELATION_LIMIT }),
          });
        if (!matches.length) list.createDiv({ cls: 'buba-base-pop-hint', text: t('filterNothing') });
        return;
      }
      let names = field.type === 'tags' ? host.tags(n.prop) : (field.options ?? []).map((o) => o.name);
      let shown = 0;
      // A «People» field: «Me» first — the owner, whatever their name (Notion's «Me») — then the others.
      const me = field.people ? host.me() : undefined;
      if (me) {
        names = names.filter((x) => x.trim().toLocaleLowerCase() !== me.name.trim().toLocaleLowerCase());
        if (has(t('filterMe')) || has(me.name)) {
          shown++;
          row(n.value === ME_VALUE, (r) => meLabel(r, true), ME_VALUE);
        }
      }
      for (const name of names) {
        if (!has(name)) continue;
        shown++;
        row(
          n.value === name,
          (r) => {
            if (field.type === 'tags') pill(r, name);
            else optionLabel(r, field, name, host.optionColor(n.prop, name), host.personKind(name));
          },
          name,
        );
      }
      if (!shown) list.createDiv({ cls: 'buba-base-pop-hint', text: t('filterNothing') });
    };
    const keys = input ?? m.el;
    if (!input) m.el.tabIndex = -1;
    input?.addEventListener('input', render);
    const mark = pickerKeys(keys, list, '.is-option', { scrollResults: true });
    render();
    mark();
    focusSearch(keys);
  };

  /**
   * The date window of a rule: one day for «is», «before»…, two for «between» (a click sets the start, the next
   * the end), and for «relative to today» the period's two lists over the month with the period lit and «The
   * filter updates with the current date».
   */
  const openDateWindow = (
    anchorEl: HTMLElement,
    field: FieldSchema,
    n: FilterRule,
    set: (v: string) => void,
  ) => {
    const m = new Popover(app, anchorEl, 'buba-base-menu buba-filter-date', 290);
    m.backTo = anchorEl;
    const today = civilToday();
    const start = weekStart(intlLanguage());
    if (n.op === 'relative') {
      let period = parseRelPeriod(n.value) ?? { dir: 'this' as RelDir, unit: 'week' as RelUnit };
      const selects = m.el.createDiv({ cls: 'buba-filter-period' });
      const host = m.el.createDiv();
      let picker: DatePicker | null = null;
      const drawPeriod = () => {
        selects.empty();
        //                                                              
        const onSel = (next: { dir: RelDir; unit: RelUnit }) => {
          period = next;
          drawPeriod();
        };
        dropdown(app, selects, {
          items: REL_DIRS.map((d) => ({ value: d, label: t(DIR_WORD[d][period.unit]) })),
          value: period.dir,
          onPick: (dir) => onSel({ ...period, dir }),
        });
        dropdown(app, selects, {
          items: REL_UNITS.map((u) => ({ value: u, label: t(UNIT_WORD[u]) })),
          value: period.unit,
          onPick: (unit) => onSel({ ...period, unit }),
        });
        const range = relRange(period, today, start);
        const opts = { range, readOnly: true, footer: t('filterUpdatesWithDate') };
        if (!picker) picker = new DatePicker(host, opts);
        else picker.update(opts);
      };
      drawPeriod();
      menuRow(m.el, { label: t('filterApplyPeriod') }, () => {
        m.close();
        set(`${period.dir}:${period.unit}`);
      }).addClass('buba-filter-period-apply');
      m.place(anchorEl);
      selects.querySelector<HTMLElement>('.buba-base-dropdown')?.focus({ preventScroll: true });
      return;
    }
    if (n.op === 'between') {
      let [a = '', b = ''] = String(n.value ?? '').split('/');
      let next: 'from' | 'to' = a && !b ? 'to' : 'from';
      const fields = m.el.createDiv({ cls: 'buba-filter-range' });
      const host = m.el.createDiv();
      let picker: DatePicker | null = null;
      const dayN = (s: string) => {
        const d = parseCivil(s);
        return d ? dayNumber(d) : null;
      };
      const drawRange = (show?: CivilDate) => {
        fields.empty();
        const field1 = fields.createDiv({
          cls: 'buba-filter-range-end' + (next === 'from' ? ' is-active' : ''),
        });
        keyboardButton(field1);
        field1.setText(a ? showDate(field, a, false) : t('dateStart'));
        field1.addEventListener('click', (e) => {
          e.stopPropagation();
          next = 'from';
          drawRange();
        });
        const field2 = fields.createDiv({
          cls: 'buba-filter-range-end' + (next === 'to' ? ' is-active' : ''),
        });
        keyboardButton(field2);
        field2.setText(b ? showDate(field, b, false) : t('dateEnd'));
        field2.addEventListener('click', (e) => {
          e.stopPropagation();
          next = 'to';
          drawRange();
        });
        const na = dayN(a);
        const nb = dayN(b);
        const range: [number, number] | null =
          na !== null && nb !== null ? [na, nb] : na !== null ? [na, na] : nb !== null ? [nb, nb] : null;
        const opts = {
          range,
          onPick: (d: CivilDate) => {
            const text = civilText(d);
            if (next === 'from') {
              a = text;
              next = 'to';
            } else {
              b = text;
              next = 'from';
            }
            // Ends in any order: the earlier is the start.
            if (a && b && a > b) [a, b] = [b, a];
            if (a && b) set(`${a}/${b}`);
            drawRange();
          },
        };
        if (!picker) picker = new DatePicker(host, opts);
        else picker.update(opts, show);
      };
      drawRange();
      m.place(anchorEl);
      return;
    }
    const value = typeof n.value === 'string' ? n.value : '';
    const day = parseCivil(value);
    new DatePicker(m.el, {
      value: day,
      field: { text: day ? showDate(field, value, false) : '', placeholder: t('dateTypeHint') },
      onPick: (d) => {
        m.close();
        set(civilText(d));
      },
    });
    // The words for a date that moves with today, as Notion's «Today», «Tomorrow», «Yesterday».
    const words = m.el.createDiv({ cls: 'buba-filter-date-words' });
    for (const token of ['today', 'tomorrow', 'yesterday'] as const) {
      const w = words.createSpan({
        cls: 'buba-filter-word' + (value === token ? ' is-active' : ''),
        text: t(TOKEN_LABEL[token]),
      });
      keyboardButton(w);
      w.addEventListener('click', (e) => {
        e.stopPropagation();
        m.close();
        set(token);
      });
    }
    m.place(anchorEl);
  };

  /** The properties to filter by, with search. */
  const choosePropOf = (anchorEl: HTMLElement, current: string, pick: (prop: string) => void) => {
    const m = new Popover(app, anchorEl, 'buba-base-picker', 260);
    const input = m.el
      .createDiv({ cls: 'buba-base-picker-head' })
      .createEl('input', { cls: 'buba-base-picker-input', attr: { placeholder: t('filterSearchProperty') } });
    const list = m.el.createDiv({ cls: 'buba-base-picker-list' });
    const render = () => {
      list.empty();
      const q = input.value.trim().toLocaleLowerCase();
      for (const p of host.properties()) {
        const name = host.label(p);
        if (q && !name.toLocaleLowerCase().includes(q)) continue;
        const r = list.createDiv({ cls: 'buba-base-picker-row is-option' });
        renderIcon(
          r.createSpan({ cls: 'buba-filter-icon' }),
          host.schema(p).icon,
          typeIconOf(host.schema(p)),
        );
        r.createSpan({ cls: 'buba-base-pop-label', text: name });
        if (p === current) setIcon(r.createSpan({ cls: 'buba-base-pop-check' }), 'check');
        r.addEventListener('click', (e) => {
          e.stopPropagation();
          m.close();
          pick(p);
        });
      }
    };
    m.backTo = anchorEl;
    input.addEventListener('input', render);
    const mark = pickerKeys(input, list, '.is-option', { scrollResults: true });
    render();
    mark();
    focusSearch(input);
  };

  // «Filter» in a column's menu, as Notion's (audit 31.10): a rule for that property, its value ready to be typed.
  if (addFor && countRules(tree) < FILTER_MAX) {
    tree.items.push({ kind: 'rule', prop: addFor, op: defaultFilterOp(host.schema(addFor)) });
    focusPath = String(tree.items.length - 1);
    save();
  } else draw();
}

/** A menu row with a hint line under its label («Or — at least one filter must match»). */
function hintRow(
  parent: HTMLElement,
  label: string,
  hint: string,
  checked: boolean,
  onClick: () => void,
  icon?: string,
): void {
  const row = menuRow(parent, { label, checked, icon }, onClick);
  row.addClass('buba-filter-hint-row', 'buba-menu-option-lines');
  row
    .querySelector('.buba-base-pop-label')
    ?.createDiv({ cls: 'buba-filter-row-hint buba-menu-option-detail', text: hint });
}

/** The look of a status group's mark: its first look, as the group heads draw it. */
function groupLook(g: StatusGroup) {
  return g === 'done' ? 'done' : g === 'progress' ? 'progress' : 'todo';
}

/** Tags met in the base's rows, most used first: the values a tags rule picks from. */
export function tagValues(db: Db, prop: string): string[] {
  const count = new Map<string, number>();
  for (const f of db.rowsOf(db.baseId))
    for (const tag of tagList(db.raw(f, prop))) count.set(tag, (count.get(tag) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
}

/** Icon of a field type (as the view's headers). */
function typeIconOf(field: FieldSchema): string {
  // A «People» field shows the icon the field menu gives it.
  return menuType(field) === 'people' ? menuTypeIcon('people') : (TYPE_ICON[field.type] ?? 'text');
}

const TYPE_ICON = TYPE_ICONS as Record<string, string>;
