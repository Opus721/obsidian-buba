// The same controls configure a stored relation picker or a single sub-item browsing session.
import { setIcon } from 'obsidian';
import { TITLE_PROP, TYPE_ICONS, type FieldSchema } from '../../../core/bases/fields.ts';
import type { Condition } from '../../../core/bases/conditional.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Db } from './db.ts';
import { focusSearch, menuRow, popHeader, type Popover } from './popover.ts';
import { moveItem } from '../../../core/bases/order.ts';
import { makeSortable } from './drag.ts';
import { conditionPages } from './conditions.ts';

export type PickerOptions = Pick<
  FieldSchema,
  'pickerProps' | 'pickerFilter' | 'pickerSort' | 'pickerDescending' | 'pickerGroup'
>;

export function pickerTools(
  pop: Popover,
  anchor: () => HTMLElement,
  body: HTMLElement,
  other: Db,
  targetName: string,
  settings: () => PickerOptions,
  saveField: (patch: (next: PickerOptions) => void) => void,
  repaint: () => void,
  fixedProps?: readonly string[],
) {
  const side = pop.el.createDiv({ cls: 'buba-base-rel-side' });
  side.hide();
  const head = body.createDiv({ cls: 'buba-base-picker-head' });
  const input = head.createEl('input', {
    cls: 'buba-base-picker-input',
    attr: { placeholder: t('findIn', { base: targetName }) },
  });
  const toolButton = (label: string, icon: string): HTMLButtonElement => {
    const button = head.createEl('button', {
      cls: 'buba-base-pop-btn buba-base-rel-tool clickable-icon',
      type: 'button',
      attr: { 'aria-label': label },
    });
    setIcon(button, icon);
    return button;
  };
  const filterBtn = toolButton(t('pickerFilterHere'), 'list-filter');
  const moreBtn = toolButton(t('pickerCustomize'), 'more-horizontal');
  /** Back from a settings page to the rows, drawn with what was set there. */
  let onSettings = false;
  let returnTo: HTMLElement | null = null;
  const toList = (): void => {
    onSettings = false;

    side.empty();
    side.hide();
    if (fixedProps) pop.cancelDraft = undefined;
    body.show();
    repaint();
    pop.place(anchor(), 'anchor-side');
    if (fixedProps) (returnTo ?? pop.el).focus({ preventScroll: true });
    else focusSearch(input);
  };
  const onSide = (fill: (el: HTMLElement) => void): void => {
    onSettings = true;
    const hadFocus = pop.el.contains(pop.el.ownerDocument.activeElement);
    body.hide();
    side.empty();
    side.show();
    fill(side);
    const back = side.querySelector<HTMLElement>('.buba-base-pop-head button');
    if (fixedProps) pop.cancelDraft = back ? () => back.click() : toList;
    if (fixedProps || (hadFocus && !side.contains(side.ownerDocument.activeElement)))
      (back ?? side.querySelector<HTMLElement>('[tabindex="0"]'))?.focus({ preventScroll: true });
    // These are pages of the same picker. Keep the original edge even when a short page could fit below the
    //                                                                                               
    pop.place(anchor(), 'anchor-side');
  };
  /** The window's settings: the properties shown beside each row and which rows are offered. */
  const settingsPage = (): void =>
    onSide((el) => {
      popHeader(el, targetName, toList);
      const now = settings();
      menuRow(
        el,
        {
          icon: 'list',
          label: t('pickerCustomize'),
          value: now.pickerProps?.length ? String(now.pickerProps.length) : '',
          arrow: true,
        },
        propsPage,
      );
      menuRow(
        el,
        {
          icon: 'list-filter',
          label: t('pickerFilterHere'),
          value: now.pickerFilter?.length ? String(now.pickerFilter.length) : '',
          arrow: true,
        },
        () => filterPages(),
      );
    });
  const orderPage = (kind: 'sort' | 'group'): void =>
    onSide((el) => {
      const sorting = kind === 'sort';
      popHeader(el, t(sorting ? 'sort' : 'groupBy'), toList);
      const field = settings();
      const current = sorting ? field.pickerSort : field.pickerGroup;
      const select = (prop?: string, descending = false): void => {
        saveField((next) => {
          if (sorting) {
            if (prop) next.pickerSort = prop;
            else delete next.pickerSort;
            if (descending && prop) next.pickerDescending = true;
            else delete next.pickerDescending;
          } else if (prop) next.pickerGroup = prop;
          else delete next.pickerGroup;
        });
        toList();
      };
      menuRow(el, { label: t('none'), checked: !current }, () => select());
      for (const p of new Set([TITLE_PROP, ...other.knownProps().filter((p) => p.startsWith('note.'))])) {
        menuRow(
          el,
          {
            label: other.displayName(p),
            icon: TYPE_ICONS[other.schema(p).type],
            checked: current === p,
            arrow: sorting,
          },
          () => {
            if (!sorting) return select(p);
            onSide((side) => {
              popHeader(side, other.displayName(p), () => orderPage(kind));
              for (const descending of [false, true])
                menuRow(
                  side,
                  {
                    label: t(descending ? 'sortDesc' : 'sortAsc'),
                    checked: current === p && !!field.pickerDescending === descending,
                  },
                  () => select(p, descending),
                );
            });
          },
        );
      }
    });
  /** Shown properties in their order (drag, the eye hides), then the hidden ones (the eye shows). */
  const propsPage = (): void =>
    onSide((el) => {
      popHeader(el, t('pickerCustomize'), settingsPage);
      const hint = el.createDiv({
        cls: 'buba-base-pop-hint',
        text: fixedProps ? t('subitemsPropsHint') : t('pickerPropsHint', { base: targetName }),
      });
      const selected = settings().pickerProps ?? [];
      const shown = selected.filter((p) => p !== TITLE_PROP && !fixedProps?.includes(p));
      const setShown = (next: string[]): void => {
        saveField((field) => {
          if (next.length) field.pickerProps = next;
          else delete field.pickerProps;
        });
        const redraw = (): void => {
          if (!hint.isConnected) return;
          const focused = el.ownerDocument.activeElement as HTMLElement | null;
          const prop = focused && el.contains(focused) && focused.dataset.pickerProp;
          propsPage();
          if (prop) {
            const selector = focused.hasClass('buba-base-drag-handle')
              ? '[role="slider"]'
              : 'button, .is-hidden-prop';
            [...el.querySelectorAll<HTMLElement>(selector)]
              .find((control) => control.dataset.pickerProp === prop)
              ?.focus({ preventScroll: true });
          }
        };
        if (fixedProps) redraw();
        else window.setTimeout(redraw, 60);
      };
      for (const p of fixedProps ?? []) {
        menuRow(
          el,
          {
            icon: TYPE_ICONS[other.schema(p).type],
            label: other.displayName(p),
            checked: selected.includes(p),
          },
          () => {
            setShown(selected.includes(p) ? selected.filter((x) => x !== p) : [p, ...selected]);
          },
        );
      }
      const setMovable = (next: string[]) =>
        setShown([...selected.filter((p) => fixedProps?.includes(p)), ...next]);
      if (shown.length) {
        el.createDiv({ cls: 'buba-base-pop-section', text: t('pickerShown') });
        const sorted = el.createDiv({ cls: 'buba-base-sort-list' });
        for (const [from, p] of shown.entries()) {
          const row = sorted.createDiv({ cls: 'buba-base-pop-row buba-base-sort-row' });
          const handle = row.createSpan({ cls: 'buba-base-drag-handle' });
          if (shown.length > 1) {
            setIcon(handle, 'grip-vertical');
            handle.setAttrs({
              'data-picker-prop': p,
              role: 'slider',
              tabindex: '0',
              'aria-orientation': 'vertical',
              'aria-valuemin': '1',
              'aria-valuemax': String(shown.length),
              'aria-valuenow': String(from + 1),
              'aria-keyshortcuts': 'ArrowUp ArrowDown Home End',
              'aria-label': t('moveShownProperty', { name: other.displayName(p) }),
            });
            handle.addEventListener('keydown', (event) => {
              const positions: Record<string, number> = {
                ArrowUp: from - 1,
                ArrowDown: from + 1,
                Home: 0,
                End: shown.length - 1,
              };
              const to = positions[event.key];
              if (to === undefined) return;
              event.preventDefault();
              event.stopPropagation();
              if (to !== from && to >= 0 && to < shown.length) setMovable(moveItem(shown, from, to));
            });
          }
          setIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), TYPE_ICONS[other.schema(p).type]);
          row.createSpan({ cls: 'buba-base-pop-label', text: other.displayName(p) });
          const eye = row.createEl('button', {
            cls: 'buba-base-pop-btn buba-base-no-drag buba-base-menu-action',
            type: 'button',
            attr: { 'aria-label': t('hideProperty') + ': ' + other.displayName(p), 'data-picker-prop': p },
          });
          setIcon(eye, 'eye');
          eye.addEventListener('click', (e) => {
            e.stopPropagation();
            setMovable(shown.filter((x) => x !== p));
          });
        }
        makeSortable(sorted, {
          item: '.buba-base-sort-row',
          handle: '.buba-base-drag-handle',
          onDrop: (from, to) => setMovable(moveItem(shown, from, to)),
        });
      }
      const hidden = other
        .knownProps()
        .filter(
          (p) => p !== TITLE_PROP && p.startsWith('note.') && !shown.includes(p) && !fixedProps?.includes(p),
        );
      if (!hidden.length) return;
      el.createDiv({ cls: 'buba-base-pop-section', text: t('pickerHidden') });
      for (const p of hidden) {
        const row = menuRow(el, { icon: TYPE_ICONS[other.schema(p).type], label: other.displayName(p) }, () =>
          setMovable([...shown, p]),
        );
        row.addClass('is-hidden-prop');
        row.dataset.pickerProp = p;
        setIcon(
          row.createSpan({ cls: 'buba-base-pop-btn', attr: { 'aria-label': t('showProperty') } }),
          'eye-off',
        );
      }
    });
  let filterPage: () => void = () => {};
  const filterPages = conditionPages({
    title: t('pickerFilterHere'),
    hint: fixedProps ? t('subitemsFilterHint') : t('pickerFilterHint', { base: targetName }),
    afterWrite: fixedProps ? (navigate) => navigate() : undefined,
    conditions: () => (settings().pickerFilter ?? []).map((c) => ({ ...c })),
    setConditions: (conditions: Condition[]) => {
      saveField((field) => {
        if (conditions.length) field.pickerFilter = conditions;
        else delete field.pickerFilter;
      });
      // Whatever the panel shows now is redrawn (the list, or the condition being set).
      // Local conditions navigate synchronously themselves. A text input committing on blur must
      // keep the Back button mounted until the same press reaches it.
      if (!fixedProps) window.setTimeout(() => filterPage(), 60);
    },
    props: () => other.knownProps().filter((p) => p.startsWith('note.')),
    schema: (p) => other.schema(p),
    label: (p) => other.displayName(p),
    icon: (p) => TYPE_ICONS[other.schema(p).type],
    page: (fill, self) => {
      if (self) filterPage = self;
      onSide(fill);
    },
    back: toList,
    close: () => pop.close(),
  });
  filterBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    returnTo = filterBtn;
    // A filter with conditions opens its list; none yet — the list with «Add a condition».
    filterPages();
  });
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    returnTo = moreBtn;
    settingsPage();
  });
  const orderButtons = new Map<'sort' | 'group', HTMLElement>();
  for (const kind of ['sort', 'group'] as const) {
    const button = toolButton(
      t(kind === 'sort' ? 'sort' : 'groupBy'),
      kind === 'sort' ? 'arrow-down-up' : 'group',
    );
    orderButtons.set(kind, button);
    button.addEventListener('click', () => {
      returnTo = button;
      orderPage(kind);
    });
  }
  return {
    input,
    onSettings: () => onSettings,
    active(filtered: boolean) {
      filterBtn.toggleClass('is-active', filtered);
      orderButtons.get('sort')?.toggleClass('is-active', !!settings().pickerSort);
      orderButtons.get('group')?.toggleClass('is-active', !!settings().pickerGroup);
    },
  };
}
