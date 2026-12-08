// Conditions without a color (stage 4): the filter of a relation (which rows its picker offers, kept in the
// field's schema) and a view's own filter (what Bases' filter cannot test: rollups, reverse links, status groups,
// "overdue", "this week"). The same pages as conditional color — property, operator, value — and the same
// operators (core/bases/conditional.ts); the value choices are shared with the color rules (rules.ts).
import { setIcon } from 'obsidian';
import {
  DATE_TOKENS,
  isDateToken,
  isRuleOp,
  needsValue,
  opsFor,
  type Condition,
  type RuleOp,
} from '../../../core/bases/conditional.ts';
import { isDateLike, TITLE_PROP, type FieldSchema } from '../../../core/bases/fields.ts';
import {
  byGroup,
  groupLabel,
  parsePriority,
  PRIORITIES,
  priorityLabel,
  STATUS_GROUPS,
  statusLook,
  isStatusGroup,
} from '../../../core/bases/status.ts';
import { dateInputValue, parseNumber } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { optionLabel } from './cells.ts';
import { menuRow, popHeader } from './popover.ts';
import { priorityMark, statusMark } from './status-cell.ts';
import { rule } from '../../ui/rule.ts';

export const OP_LABEL: Record<RuleOp, () => string> = {
  is: () => t('opIs'),
  isNot: () => t('opIsNot'),
  contains: () => t('opContains'),
  notContains: () => t('opNotContains'),
  gt: () => t('opGt'),
  gte: () => t('opGte'),
  lt: () => t('opLt'),
  lte: () => t('opLte'),
  before: () => t('opBefore'),
  after: () => t('opAfter'),
  onOrBefore: () => t('opOnOrBefore'),
  onOrAfter: () => t('opOnOrAfter'),
  checked: () => t('opChecked'),
  unchecked: () => t('opUnchecked'),
  isEmpty: () => t('opIsEmpty'),
  isNotEmpty: () => t('opIsNotEmpty'),
  inGroup: () => t('opInGroup'),
  notInGroup: () => t('opNotInGroup'),
  thisWeek: () => t('opThisWeek'),
  next7: () => t('opNext7'),
  overdue: () => t('opOverdue'),
  startsWith: () => t('opStartsWith'),
  endsWith: () => t('opEndsWith'),
  between: () => t('opBetween'),
  relative: () => t('opRelative'),
};

export const TOKEN_LABEL = {
  today: 'dateToday',
  tomorrow: 'dateTomorrow',
  yesterday: 'dateYesterday',
} as const;

/** Label of an operator; one of a newer build is shown as stored. */
export function opLabel(op: string): string {
  return isRuleOp(op) ? OP_LABEL[op]() : op;
}

/** Short text of a condition's value for a list: a group, a priority, a date word, an option, a number. */
export function valueLabel(field: FieldSchema, op: string, value: unknown): string {
  if (value === undefined || value === '' || (isRuleOp(op) && !needsValue(op))) return '';
  if ((op === 'inGroup' || op === 'notInGroup') && isStatusGroup(value)) return groupLabel(value);
  if (field.type === 'priority') return priorityLabel(parsePriority(value));
  if (isDateToken(value)) return t(TOKEN_LABEL[value]).toLocaleLowerCase();
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** Whether a value is picked from a list (options, groups, levels, dates) rather than typed. */
export function choosesValue(field: FieldSchema): boolean {
  return ['select', 'multi', 'status', 'priority'].includes(field.type) || isDateLike(field.type);
}

/**
 * The value choices of a condition: status groups for "in group", status options with their circle,
 * priority levels with their bars, select options as pills, date words and an exact date.
 */
export function valueChoices(
  el: HTMLElement,
  field: FieldSchema,
  op: string,
  current: unknown,
  choose: (value: string) => void,
): void {
  if (op === 'inGroup' || op === 'notInGroup') {
    for (const g of STATUS_GROUPS)
      menuRow(el, { label: groupLabel(g), checked: current === g }, () => choose(g));
    return;
  }
  if (field.type === 'priority') {
    for (const p of PRIORITIES) {
      const row = menuRow(el, { label: priorityLabel(p), checked: parsePriority(current) === p }, () =>
        choose(p),
      );
      const icon = row.querySelector<HTMLElement>('.buba-base-pop-icon');
      if (icon) priorityMark(icon, p);
    }
    return;
  }
  if (isDateLike(field.type)) {
    for (const token of DATE_TOKENS)
      menuRow(el, { icon: 'calendar', label: t(TOKEN_LABEL[token]), checked: current === token }, () =>
        choose(token),
      );
    const row = el.createDiv({ cls: 'buba-base-pop-row buba-base-rule-input-row' });
    row.createSpan({ cls: 'buba-base-pop-label', text: t('exactDate') });
    const input = row.createEl('input', {
      cls: 'buba-base-picker-input',
      type: 'date',
      value: isDateToken(current) ? '' : dateInputValue(current),
    });
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('change', () => input.value && choose(input.value));
    return;
  }
  const options = field.type === 'status' ? byGroup(field.options) : (field.options ?? []);
  for (const o of options) {
    const row = menuRow(el, { label: '', checked: current === o.name }, () => choose(o.name));
    const label = row.querySelector<HTMLElement>('.buba-base-pop-label');
    if (!label) continue;
    if (field.type === 'status') {
      statusMark(label, statusLook(o), o.color);
      label.createSpan({ text: ` ${o.name}` });
    } else optionLabel(label, field, o.name, o.color);
  }
}

/** A typed value (text, number) in a row of the page; a number is read by the field's format. */
export function valueInput(
  el: HTMLElement,
  field: FieldSchema,
  current: unknown,
  set: (value: string | number | undefined) => void,
): void {
  const row = el.createDiv({ cls: 'buba-base-pop-row buba-base-rule-input-row' });
  setIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), 'text-cursor-input');
  const numeric = field.type === 'number' || field.type === 'rollup';
  const input = row.createEl('input', {
    cls: 'buba-base-picker-input',
    value: typeof current === 'string' || typeof current === 'number' ? String(current) : '',
    attr: { placeholder: t('ruleValue'), inputmode: numeric ? 'decimal' : 'text' },
  });
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
  });
  input.addEventListener('change', () => {
    const text = input.value.trim();
    if (numeric) {
      const n = parseNumber(text, field.format);
      set(n === null ? (text ? text : undefined) : n);
    } else set(text || undefined);
  });
}

/** What the condition pages need from the panel they live in. */
export interface ConditionsNav {
  title: string;
  /** A hint under the title (what these conditions do). */
  hint: string;
  /** Stored settings settle asynchronously; an in-window filter is ready immediately. */
  afterWrite?: (navigate: () => void) => void;
  conditions: () => Condition[];
  setConditions: (conditions: Condition[]) => void;
  /** «Any condition is enough» (a view's own filter), with its hint; without it every condition is needed. */
  any?: { get: () => boolean; set: (on: boolean) => void; hint: string };
  /** Properties a condition can test, and how each is described. */
  props: () => string[];
  schema: (prop: string) => FieldSchema;
  label: (prop: string) => string;
  icon: (prop: string) => string;
  page: (fill: (el: HTMLElement) => void, self?: () => void) => void;
  back: () => void;
  close: () => void;
}

/** The condition pages: the list (add, remove) and one condition. Returns the list page. */
export function conditionPages(nav: ConditionsNav): () => void {
  let editing = 0;
  const later = nav.afterWrite ?? ((fn: () => void) => window.setTimeout(fn, 80));
  const update = (i: number, patch: Partial<Condition>) => {
    const all = nav.conditions();
    const c = all[i];
    if (!c) return;
    const next: Condition = { ...c, ...patch };
    if (isRuleOp(next.op) && !needsValue(next.op)) delete next.value;
    if (patch.value === undefined && 'value' in patch) delete next.value;
    all[i] = next;
    nav.setConditions(all);
  };

  const list = (): void =>
    nav.page((el) => {
      popHeader(el, nav.title, nav.back);
      const all = nav.conditions();
      const any = !!nav.any && all.length > 1 && nav.any.get();
      el.createDiv({
        cls: 'buba-base-pop-hint',
        text: !all.length ? t('noConditions') : any ? nav.any!.hint : nav.hint,
      });
      if (nav.any && all.length > 1)
        menuRow(el, { icon: 'split', label: t('ownFilterAny'), checked: any }, () => {
          nav.any!.set(!any);
          later(list);
        });
      all.forEach((c, i) => {
        const field = nav.schema(c.prop);
        const row = menuRow(el, { icon: nav.icon(c.prop), label: '', arrow: true }, () => {
          editing = i;
          one();
        });
        const label = row.querySelector<HTMLElement>('.buba-base-pop-label');
        if (label) {
          label.createSpan({ cls: 'buba-base-rule-prop', text: nav.label(c.prop) });
          label.createSpan({ cls: 'buba-base-rule-op', text: ` ${opLabel(c.op)} ` });
          const v = valueLabel(field, c.op, c.value);
          if (v) label.createSpan({ cls: 'buba-base-rule-value', text: v });
        }
      });
      menuRow(el, { icon: 'plus', label: t('addCondition'), disabled: all.length >= 20 }, () => {
        const props = nav.props();
        const prop = props.find((p) => nav.schema(p).type === 'status') ?? props[0] ?? TITLE_PROP;
        const cur = nav.conditions();
        cur.push({ prop, op: opsFor(nav.schema(prop).type)[0]! });
        nav.setConditions(cur);
        editing = cur.length - 1;
        later(one);
      });
    }, list);

  const one = (): void =>
    nav.page((el) => {
      popHeader(el, t('condition'), list);
      const c = nav.conditions()[editing];
      if (!c) return list();
      const field = nav.schema(c.prop);
      menuRow(
        el,
        { icon: nav.icon(c.prop), label: t('property'), value: nav.label(c.prop), arrow: true },
        propPage,
      );
      menuRow(el, { icon: 'equal', label: t('ruleOperator'), value: opLabel(c.op), arrow: true }, opPage);
      if (!isRuleOp(c.op) || needsValue(c.op)) {
        if (choosesValue(field) || c.op === 'inGroup' || c.op === 'notInGroup')
          menuRow(
            el,
            {
              icon: 'text-cursor-input',
              label: t('ruleValue'),
              value: valueLabel(field, c.op, c.value),
              arrow: true,
            },
            valuePage,
          );
        else valueInput(el, field, c.value, (value) => update(editing, { value }));
      }
      rule(el);
      menuRow(el, { icon: 'trash-2', label: t('deleteCondition'), danger: true }, () => {
        const all = nav.conditions();
        all.splice(editing, 1);
        nav.setConditions(all);
        later(list);
      });
    }, one);

  const propPage = (): void =>
    nav.page((el) => {
      popHeader(el, t('property'), one);
      const c = nav.conditions()[editing];
      for (const p of nav.props())
        menuRow(el, { icon: nav.icon(p), label: nav.label(p), checked: c?.prop === p }, () => {
          const ops = opsFor(nav.schema(p).type);
          update(editing, {
            prop: p,
            op: c && isRuleOp(c.op) && ops.includes(c.op) ? c.op : ops[0]!,
            value: undefined,
          });
          later(one);
        });
    }, propPage);

  const opPage = (): void =>
    nav.page((el) => {
      popHeader(el, t('ruleOperator'), one);
      const c = nav.conditions()[editing];
      if (!c) return;
      for (const op of opsFor(nav.schema(c.prop).type))
        menuRow(el, { label: OP_LABEL[op](), checked: c.op === op }, () => {
          const groupish = (o: string) => o === 'inGroup' || o === 'notInGroup';
          update(editing, groupish(op) !== groupish(c.op) ? { op, value: undefined } : { op });
          later(one);
        });
    }, opPage);

  const valuePage = (): void =>
    nav.page((el) => {
      popHeader(el, t('ruleValue'), one);
      const c = nav.conditions()[editing];
      if (!c) return;
      valueChoices(el, nav.schema(c.prop), c.op, c.value, (value) => {
        update(editing, { value });
        later(one);
      });
    }, valuePage);

  return list;
}
