//                                                                                                               
// scheme everywhere — [grip] [icon 16] name … [value] [mark 16]. Height 32, sides 8, 8 between icon and name. The
// name in the main colour, the current value at the right in the quiet one, the «›» arrow faint. The mark's place is
// kept in every row of a list when any row may have one, so a check, an arrow, an eye, a pin, «…» stand in one column
// and a mark that appears moves nothing. A window's head: «back», the title 13/600, the cross in that column.
import { setIcon } from 'obsidian';
import { t } from '../../core/i18n/dict/platform.ts';
import { actionCross, setActionIcon, setCrossIcon, type ActionIcon } from './cross-icon.ts';
import './menu-row.css';

/* 
                                                                                                                  
                                                  
 */
export type RowMark = 'check' | 'arrow' | 'drop' | 'close' | null;

export interface MenuRowOptions {
  /** A Lucide icon before the name, 16. */
  icon?: ActionIcon;
  name: string;
  /*                                                          */
  value?: string;
  /** The mark in its column; `null` keeps the place empty. Leave out for a list whose rows never have one. */
  mark?: RowMark;
  /*                                                                    */
  grip?: boolean;
  /*                                                                */
  quiet?: boolean;
  onClick?: (evt: MouseEvent) => void;
}

const MARK_ICON: Readonly<Record<Exclude<RowMark, null>, ActionIcon>> = {
  check: 'check',
  arrow: 'chevron-right',
  drop: 'chevron-down',
  close: actionCross,
};

/** Draws `mark` in a row's mark place (an element made by `menuRow`). */
export function setRowMark(place: HTMLElement, mark: RowMark): void {
  place.empty();
  place.className = 'buba-menu-row-mark buba-menu-option-icon' + (mark ? ` mod-${mark}` : '');
  if (mark) setActionIcon(place, MARK_ICON[mark]);
}

/** A row in `parent`; returns the row, with its mark's place as `mark` when one was asked for. */
export function menuRow(
  parent: HTMLElement,
  opts: MenuRowOptions,
  cls = '',
): { row: HTMLElement; mark: HTMLElement | null } {
  const row = parent.createDiv({
    cls: ['buba-menu-row buba-menu-option-lines', opts.quiet ? 'mod-quiet' : '', cls]
      .filter(Boolean)
      .join(' '),
    attr: { role: 'menuitem' },
  });
  if (opts.grip)
    setIcon(row.createSpan({ cls: 'buba-menu-row-grip buba-menu-option-icon' }), 'grip-vertical');
  if (opts.icon)
    setActionIcon(row.createSpan({ cls: 'buba-menu-row-icon buba-menu-option-icon' }), opts.icon);
  row.createSpan({ cls: 'buba-menu-row-name buba-menu-option-title', text: opts.name });
  if (opts.value !== undefined) row.createSpan({ cls: 'buba-menu-row-value', text: opts.value });
  let mark: HTMLElement | null = null;
  if (opts.mark !== undefined) {
    mark = row.createSpan();
    setRowMark(mark, opts.mark);
  }
  showTruncatedMenuText(row, '.buba-menu-row-name, .buba-menu-row-value');
  const onClick = opts.onClick;
  if (onClick) {
    row.tabIndex = 0;
    row.addEventListener('click', (evt) => onClick(evt));
    row.addEventListener('keydown', (event) => {
      if (event.target !== row || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      row.click();
    });
  }
  return { row, mark };
}

const textSelectors = new WeakMap<HTMLElement, string>();
const truncationHints = new WeakMap<Document, HTMLElement>();

/** Clears the last keyboard hint before a list moves its cursor or the pointer takes over. */
export function clearTruncatedMenuText(doc: Document): void {
  truncationHints.get(doc)?.remove();
  truncationHints.delete(doc);
}

export function refreshTruncatedMenuText(row: HTMLElement, keyboard = false): void {
  const selector = textSelectors.get(row);
  if (!selector) return;
  const clipped: string[] = [];
  for (const text of row.querySelectorAll<HTMLElement>(selector)) {
    const value = text.textContent?.trim();
    if (value && text.clientWidth && text.scrollWidth > text.clientWidth + 1) {
      text.setAttr('title', value);
      clipped.push(value);
    } else text.removeAttribute('title');
  }
  if (!keyboard) return;
  const doc = row.ownerDocument;
  clearTruncatedMenuText(doc);
  if (!clipped.length) return;
  const hint = row.createDiv({
    cls: 'buba-menu-overflow-hint',
    text: clipped.join('\n'),
    attr: { popover: 'manual', role: 'tooltip', 'aria-hidden': 'true' },
  });
  if (typeof hint.showPopover !== 'function') {
    hint.remove();
    return;
  }
  truncationHints.set(doc, hint);
  hint.showPopover();
  const r = row.getBoundingClientRect();
  const b = hint.getBoundingClientRect();
  const win = row.win;
  const left = Math.max(8, Math.min(r.left, win.innerWidth - b.width - 8));
  const top = r.bottom + b.height + 8 <= win.innerHeight ? r.bottom + 4 : Math.max(8, r.top - b.height - 4);
  hint.style.left = left + 'px';
  hint.style.top = top + 'px';
}

export function showTruncatedMenuText(row: HTMLElement, selector: string): void {
  textSelectors.set(row, selector);
  row.addEventListener('pointerenter', () => {
    clearTruncatedMenuText(row.ownerDocument);
    refreshTruncatedMenuText(row);
  });
  row.addEventListener('focusin', () => {
    const focus = row.ownerDocument.activeElement;
    if (!focus?.matches(':focus-visible')) return;
    // Nested controls own their own hint; the outer row must not replace it.
    for (let target: Element | null = focus; target && target !== row; target = target.parentElement) {
      if (textSelectors.has(target as HTMLElement)) return;
    }
    refreshTruncatedMenuText(row, true);
  });
  row.addEventListener('focusout', () => {
    const hint = truncationHints.get(row.ownerDocument);
    if (hint && row.contains(hint)) clearTruncatedMenuText(row.ownerDocument);
  });
}

export interface WindowHeadOptions {
  title: string;
  /** «Back» to the window's previous page. */
  back?: () => void;
  /** The cross, in the column of the rows' marks. */
  close?: () => void;
  /** A panel's or a large window's name: 15 instead of 13. */
  panel?: boolean;
}

/** A window's head in `parent`: «back», the title, the cross. */
export function windowHead(parent: HTMLElement, opts: WindowHeadOptions, cls = ''): HTMLElement {
  const head = parent.createDiv({
    cls: ['buba-window-head', opts.panel ? 'mod-panel' : '', cls].filter(Boolean).join(' '),
  });
  const back = opts.back;
  if (back) {
    const b = head.createEl('button', {
      cls: 'buba-window-head-back',
      attr: { type: 'button', 'aria-label': t('uiBack') },
    });
    setIcon(b, 'chevron-left');
    b.addEventListener('click', () => back());
  }
  head.createSpan({ cls: 'buba-window-head-title', text: opts.title });
  const close = opts.close;
  if (close) {
    const x = head.createEl('button', {
      cls: 'buba-menu-row-mark mod-close',
      attr: { type: 'button', 'aria-label': t('uiClose') },
    });
    setCrossIcon(x);
    x.addEventListener('click', () => close());
  }
  showTruncatedMenuText(head, '.buba-window-head-title');
  return head;
}
