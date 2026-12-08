// Conditional color of a view (src/core/bases/conditional.ts) in the view: the rules pages of the view settings
// panel, coloring a drawn row or card, and rules following a renamed option or property in every view.
import { setIcon, type App, type TFile } from 'obsidian';
import { optionColorCss } from '../../../core/bases/colors.ts';
import {
  moveRuleShown,
  newRuleId,
  needsValue,
  OPTION_COLOR,
  opsFor,
  parseRules,
  RULES_MAX,
  renameRuleProp,
  renameRuleValue,
  rulesData,
  type ColorRule,
  type RuleTarget,
} from '../../../core/bases/conditional.ts';
import { noteKey, TITLE_PROP } from '../../../core/bases/fields.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { editViewSetting } from '../yaml.ts';
import { choosesValue, OP_LABEL, valueChoices, valueInput, valueLabel } from './conditions.ts';
import { drawColorDots } from './color-dots.ts';
import type { RowTint } from './ctx.ts';
import { told } from './refused.ts';
import type { Db } from './db.ts';
import { makeSortable } from './drag.ts';
import { menuRow, popHeader } from './popover.ts';
import { rule } from '../../ui/rule.ts';

/** Colors a drawn row or card: a background tint or a stripe on the left. */
export function applyTint(el: HTMLElement, tint: RowTint | null): void {
  if (!tint) return;
  el.addClass('has-tint', tint.target === 'accent' ? 'mod-accent' : 'mod-background');
  el.setCssProps({ '--buba-base-tint': tint.css });
}

/** An option or a property was renamed: the rules of every view of the `.base` file follow it. */
export function renameInRules(
  app: App,
  file: TFile | null,
  edit: { prop: string; from: string; to: string; what: 'value' | 'prop' },
): void {
  if (!file) return;
  void told(
    editViewSetting(app, file, 'colorRules', (raw) => {
      const rules = parseRules(raw);
      return rulesData(
        edit.what === 'value'
          ? renameRuleValue(rules, edit.prop, edit.from, edit.to)
          : renameRuleProp(rules, edit.from, edit.to),
      );
    }),
    'color rules',
  );
}

/** What the rules pages need from the view and from the settings panel they live in. */
export interface RulesNav {
  db: Db;
  rules: () => ColorRule[];
  setRules: (rules: ColorRule[]) => void;
  /** Draws a page of the panel; `self` redraws the same page keeping its scroll. */
  page: (fill: (el: HTMLElement) => void, self?: () => void) => void;
  /** Redraws the current page once the view took the change. */
  again: () => void;
  back: () => void;
  close: () => void;
  typeIcon: (prop: string) => string;
  /** Properties of the base for lists, the title first. */
  props: () => string[];
}

/** Short text of a rule's value for the list: an option, a group, a level, a date word, a number or text. */
function valueText(db: Db, r: ColorRule): string {
  return valueLabel(db.schema(r.prop), r.op, r.value);
}

/** The rules pages: the list (drag to reorder, add, remove) and one rule. Returns the list page. */
export function rulesPages(nav: RulesNav): () => void {
  const { db } = nav;
  /** The rule open on the rule pages, by id (review 3, P-12): a list changed meanwhile never shifts it. */
  let editing = '';
  const find = () => nav.rules().find((r) => r.id === editing);
  const customColor = '.buba-base-rule-colors .buba-base-icon-dot.mod-custom';
  let custom: HTMLElement | null = null;

  const save = (rules: ColorRule[]) => {
    nav.setRules(rules);
    nav.again();
  };
  /** Changes the open rule; gone (removed by hand meanwhile) — back to the list as it is now. */
  const update = (patch: Partial<ColorRule>) => {
    const rules = nav.rules();
    const i = rules.findIndex((r) => r.id === editing);
    if (i < 0) return list();
    const next: ColorRule = { ...rules[i]!, ...patch, id: editing };
    if (!needsValue(next.op)) delete next.value;
    rules[i] = next;
    save(rules);
  };

  const list = (): void =>
    nav.page((el) => {
      popHeader(el, t('conditionalColor'), nav.back);
      const rules = nav.rules();
      el.createDiv({
        cls: 'buba-base-pop-hint',
        text: rules.length ? t('firstRuleWins') : t('noColorRules'),
      });
      const box = el.createDiv({ cls: 'buba-base-sort-list' });
      const shown = rules.map((r) => r.id);
      rules.forEach((r) => {
        const row = box.createDiv({ cls: 'buba-base-pop-row buba-base-sort-row buba-base-rule-row' });
        setIcon(
          row.createSpan({ cls: 'buba-base-drag-handle', attr: { 'aria-label': t('dragToMove') } }),
          'grip-vertical',
        );
        const sw = row.createSpan({
          cls: 'buba-base-rule-swatch' + (r.target === 'accent' ? ' mod-accent' : ''),
        });
        if (r.color === OPTION_COLOR) setIcon(sw, 'tags');
        else sw.setCssProps({ '--buba-base-tint': tintCss(r.color) });
        const label = row.createSpan({ cls: 'buba-base-pop-label' });
        label.createSpan({ cls: 'buba-base-rule-prop', text: db.displayName(r.prop) });
        label.createSpan({ cls: 'buba-base-rule-op', text: ` ${OP_LABEL[r.op]()} ` });
        const v = valueText(db, r);
        if (v) label.createSpan({ cls: 'buba-base-rule-value', text: v });
        //                                                                                                   
        else if (needsValue(r.op))
          label.createSpan({ cls: 'buba-base-rule-value mod-missing', text: t('ruleNoValue') });
        setIcon(row.createSpan({ cls: 'buba-base-pop-arrow' }), 'chevron-right');
        row.addEventListener('click', () => {
          editing = r.id;
          one();
        });
      });
      makeSortable(box, {
        item: '.buba-base-rule-row',
        handle: '.buba-base-drag-handle',
        // Positions are the drawn list's: a list changed meanwhile is drawn again instead.
        onDrop: (from, to) => {
          const moved = moveRuleShown(nav.rules(), shown, from, to);
          if (moved) save(moved);
          else list();
        },
      });
      const full = rules.length >= RULES_MAX;
      menuRow(el, { icon: 'plus', label: t('addColorRule'), disabled: full }, () => {
        const all = nav.rules();
        if (all.length >= RULES_MAX) return;
        const prop =
          nav.props().find((p) => ['select', 'status'].includes(db.schema(p).type)) ??
          nav.props()[0] ??
          TITLE_PROP;
        const type = db.schema(prop).type;
        const id = newRuleId(all);
        all.push({
          id,
          prop,
          op: opsFor(type)[0]!,
          color: type === 'select' || type === 'status' ? OPTION_COLOR : '#ff9c00',
          target: 'background',
        });
        nav.setRules(all);
        editing = id;
        window.setTimeout(one, 80);
      });
      if (full) el.createDiv({ cls: 'buba-base-pop-hint', text: t('rulesLimit', { count: RULES_MAX }) });
    }, list);

  const one = (): void => {
    const keepColorFocus = !!custom?.matches(':focus');
    nav.page((el) => {
      popHeader(el, t('colorRule'), list);
      const r = find();
      if (!r) return list();
      const type = db.schema(r.prop).type;
      menuRow(
        el,
        { icon: nav.typeIcon(r.prop), label: t('property'), value: db.displayName(r.prop), arrow: true },
        propPage,
      );
      menuRow(el, { icon: 'equal', label: t('ruleOperator'), value: OP_LABEL[r.op](), arrow: true }, opPage);
      if (needsValue(r.op)) valueRow(el, r);
      el.createDiv({ cls: 'buba-base-pop-section', text: t('color') });
      const dots = el.createDiv({ cls: 'buba-base-icon-colors buba-base-rule-colors' });
      const options = type === 'select' || type === 'multi' || type === 'status';
      drawColorDots(db.app, dots, r.color, (c) => c && update({ color: c }), {
        title: t('colorRule'),
        none: false,
        lead: options ? { value: OPTION_COLOR, label: t('asOption'), icon: 'tags' } : undefined,
        afterCustom: () =>
          queueMicrotask(() => {
            if (editing === r.id && el.isConnected)
              el.querySelector<HTMLElement>(customColor)?.focus({ preventScroll: true });
          }),
      });
      custom = el.querySelector<HTMLElement>(customColor);
      if (keepColorFocus) custom?.focus({ preventScroll: true });
      const seg = el.createDiv({ cls: 'buba-base-pop-row buba-base-choice-row' });
      seg.createSpan({ cls: 'buba-base-pop-label', text: t('ruleTarget') });
      const box = seg.createDiv({ cls: 'buba-base-segments' });
      for (const [id, label] of [
        ['background', t('ruleBackground')],
        ['accent', t('ruleAccent')],
      ] as [RuleTarget, string][]) {
        const b = box.createDiv({
          cls: 'buba-base-segment' + (r.target === id ? ' is-active' : ''),
          text: label,
        });
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          update({ target: id });
        });
      }
      rule(el);
      menuRow(el, { icon: 'trash-2', label: t('deleteRule'), danger: true }, () => {
        nav.setRules(nav.rules().filter((x) => x.id !== editing));
        window.setTimeout(list, 80);
      });
    }, one);
  };

  /** The value: options, groups, levels or dates to pick from a page; else a text or number field. */
  const valueRow = (el: HTMLElement, r: ColorRule): void => {
    const field = db.schema(r.prop);
    if (choosesValue(field) || r.op === 'inGroup' || r.op === 'notInGroup') {
      menuRow(
        el,
        { icon: 'text-cursor-input', label: t('ruleValue'), value: valueText(db, r), arrow: true },
        () => valuePage(),
      );
      return;
    }
    valueInput(el, field, r.value, (value) => update({ value }));
  };

  const propPage = (): void =>
    nav.page((el) => {
      popHeader(el, t('property'), one);
      const r = find();
      if (!r) return list();
      for (const p of nav.props()) {
        menuRow(el, { icon: nav.typeIcon(p), label: db.displayName(p), checked: r.prop === p }, () => {
          const type = db.schema(p).type;
          const keepOp = opsFor(type).includes(r.op);
          update({
            prop: p,
            op: keepOp ? r.op : opsFor(type)[0]!,
            value: undefined,
            color:
              r.color === OPTION_COLOR && type !== 'select' && type !== 'multi' && type !== 'status'
                ? '#ff9c00'
                : r.color,
          });
          window.setTimeout(one, 80);
        });
      }
    }, propPage);

  const opPage = (): void =>
    nav.page((el) => {
      popHeader(el, t('ruleOperator'), one);
      const r = find();
      if (!r) return list();
      for (const op of opsFor(db.schema(r.prop).type)) {
        menuRow(el, { label: OP_LABEL[op](), checked: r.op === op }, () => {
          const groupish = (o: string) => o === 'inGroup' || o === 'notInGroup';
          update(groupish(op) !== groupish(r.op) ? { op, value: undefined } : { op });
          window.setTimeout(one, 80);
        });
      }
    }, opPage);

  const valuePage = (): void =>
    nav.page((el) => {
      popHeader(el, t('ruleValue'), one);
      const r = find();
      if (!r) return list();
      valueChoices(el, db.schema(r.prop), r.op, r.value, (value) => {
        update({ value });
        window.setTimeout(one, 80);
      });
    }, valuePage);

  return list;
}

/** CSS color of a rule's own color for its swatch in the list. */
function tintCss(color: string): string {
  return optionColorCss(color) ?? 'var(--text-faint)';
}

/** Properties a rule can test: note properties and the title (computed ones are Bases', not in the notes). */
export function ruleProps(props: readonly string[]): string[] {
  return props.filter((p) => p === TITLE_PROP || noteKey(p) !== null);
}
