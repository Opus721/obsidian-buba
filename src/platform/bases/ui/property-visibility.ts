import { setIcon } from 'obsidian';
import { TITLE_PROP, type FieldSchema } from '../../../core/bases/fields.ts';
import { autoPin, pinColumnsOf } from '../../../core/bases/list-plan.ts';
import { aroundTitle, listDropIndex, moveItem } from '../../../core/bases/order.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { iconButton } from '../../ui/icon-button.ts';
import { rule } from '../../ui/rule.ts';
import { makeSortable } from './drag.ts';
import { menuRow } from './popover.ts';

interface VisibilityOptions {
  shown: readonly string[];
  candidates: readonly string[];
  listed: boolean;
  phone: boolean;
  schema: (prop: string) => Pick<FieldSchema, 'type' | 'people'>;
  labelFor: (prop: string) => string;
  icon: (prop: string) => string;
  write: (order: string[], moved?: string) => void;
  pin?: { value: string | false | null; write(prop: string | false): void };
}

export function propertyVisibilityRows(
  el: HTMLElement,
  { shown, candidates, listed, phone, schema, labelFor, icon, write, pin }: VisibilityOptions,
): void {
  const typeOf = (p: string) => schema(p).type;
  const head = el.createDiv({ cls: 'buba-base-pop-section buba-base-section-row' });
  const label = head.createSpan({ text: t('shownInView') });
  if (listed) {
    head.addClass('buba-base-visibility-heading');
    const hintId = 'buba-leading-hint-' + crypto.randomUUID();
    const info = label.createEl('button', {
      cls: 'clickable-icon buba-base-leading-info',
      type: 'button',
      attr: { 'aria-labelledby': hintId },
    });
    iconButton(info);
    setIcon(info, 'info');
    label.createSpan({
      cls: 'buba-base-leading-hint',
      text: t(phone ? 'beforePhoneListTitleHint' : 'beforeListTitleHint'),
      attr: { id: hintId, role: 'tooltip' },
    });
    info.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      info.addClass('is-hint-dismissed');
    });
    for (const reset of ['focus', 'pointerenter', 'click'])
      info.addEventListener(reset, () => info.removeClass('is-hint-dismissed'));
  }
  const hideAll = head.createSpan({ cls: 'buba-base-pop-link', text: t('hideAll') });
  hideAll.addEventListener('click', (e) => {
    e.stopPropagation();
    write(phone ? [] : [TITLE_PROP]);
  });
  const list = el.createDiv({ cls: 'buba-base-sort-list' });
  //                                                                                                              
  // pinned one's pin always in sight, a faint crossed pin on the row under the pointer of a column that can be one.
  const columns =
    listed && !phone && pin
      ? new Set(pinColumnsOf(aroundTitle(shown).after, (p) => schema(p)).map((c) => c.prop))
      : new Set<string>();
  const hasLeading = listed && shown.indexOf(TITLE_PROP) > 0;
  const destination = (from: number, to: number) =>
    listed ? listDropIndex(shown, from, to, typeOf, phone) : to;
  if (hasLeading) list.createDiv({ cls: 'buba-base-pop-section', text: t('beforeListTitle') });
  const setPin = pin?.value ?? null;
  const pinned = setPin === null ? autoPin(pinColumnsOf(aroundTitle(shown).after, (p) => schema(p))) : setPin;
  for (const p of shown) {
    if (hasLeading && p === TITLE_PROP) rule(list);
    const row = list.createDiv({ cls: 'buba-base-pop-row buba-base-sort-row' });
    row.dataset.prop = p;
    // Enter on a shown property hides it, as its eye does.
    row.dataset.pick = '.buba-base-vis-eye';
    const handle = row.createSpan({
      cls: 'buba-base-drag-handle',
      attr: { 'aria-label': t('dragToMove') },
    });
    setIcon(handle, 'grip-vertical');
    if (listed) {
      const from = shown.indexOf(p);
      handle.setAttrs({
        role: 'slider',
        tabindex: '0',
        'aria-orientation': 'vertical',
        'aria-valuemin': String(destination(from, 0) + 1),
        'aria-valuemax': String(destination(from, shown.length - 1) + 1),
        'aria-valuenow': String(from + 1),
        'aria-keyshortcuts': 'ArrowUp ArrowDown Home End',
        'aria-label': t('moveShownProperty', { name: labelFor(p) }),
      });
      handle.addEventListener('keydown', (e) => {
        const positions: Record<string, number> = {
          ArrowUp: from - 1,
          ArrowDown: from + 1,
          Home: 0,
          End: shown.length - 1,
        };
        const position = positions[e.key];
        if (position === undefined) return;
        e.preventDefault();
        e.stopPropagation();
        const to = destination(from, position);
        if (to === from) return;
        write(moveItem(shown, from, to), p);
      });
    }
    setIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), icon(p));
    row.createSpan({ cls: 'buba-base-pop-label', text: labelFor(p) });
    if (listed && !phone && pin) {
      const on = pinned === p;
      const button = row.createSpan({
        cls: 'buba-base-pop-btn buba-base-no-drag buba-base-vis-pin' + (on ? ' is-pinned' : ''),
        attr: columns.has(p) ? { 'aria-label': t(on ? 'unpinColumn' : 'pinColumn') } : {},
      });
      if (columns.has(p)) {
        setIcon(button, on ? 'pin' : 'pin-off');
        button.addEventListener('click', (e) => {
          e.stopPropagation();
          pin.write(on ? false : p);
        });
      }
    }
    const eye = iconButton(
      row.createEl('button', {
        cls:
          'clickable-icon buba-base-pop-btn buba-base-no-drag buba-base-vis-eye' +
          (p === TITLE_PROP ? ' is-disabled' : ''),
        type: 'button',
        attr: { 'aria-label': p === TITLE_PROP ? t('titleAlwaysShown') : t('hideProperty') },
      }),
    );
    eye.disabled = p === TITLE_PROP;
    setIcon(eye, 'eye');
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      if (p === TITLE_PROP) return;
      write(shown.filter((prop) => prop !== p));
    });
  }
  makeSortable(list, {
    item: '.buba-base-sort-row',
    handle: '.buba-base-drag-handle',
    constrainDrop: destination,
    onDrop: (from, to) => {
      write(moveItem(shown, from, to));
    },
  });
  const hidden = candidates.filter((p) => !shown.includes(p));
  if (!hidden.length) return;
  el.createDiv({ cls: 'buba-base-pop-section', text: t('hiddenInView') });
  for (const p of hidden) {
    const row = menuRow(el, { icon: icon(p), label: labelFor(p) }, () => {
      write([...shown, p]);
    });
    row.dataset.prop = p;
    row.addClass('is-hidden-prop');
    setIcon(
      row.createSpan({ cls: 'buba-base-pop-btn', attr: { 'aria-label': t('showProperty') } }),
      'eye-off',
    );
  }
}
