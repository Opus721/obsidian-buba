//                                                                                                                
// row's labels, a table cell and a board card. Whole; then overlapping — the last chip whole, of each closed one its
// left part of one width, an opaque ground and a ring of the row's ground; then a counter «●●● N». The stage comes
// from core/bases/chip-fit.ts; here it is drawn. Hovering the counter (or a stack of people) shows the values in a
// column, rows of 28; a click goes on to the cell, which opens the property's picker.
import { linkedChipCount, phoneChipPreview } from '../../core/bases/linked-rows.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import { fitChips, FIT_DOTS, moreChipWidth, type ChipFit } from '../../core/bases/chip-fit.ts';
import { pressByKeys } from './press-by-keys.ts';
import './chip-row.css';

const trailingControls = new WeakMap<HTMLElement, HTMLElement>();

/** The chips of a row: its pills and relations, not its counter. */
export function chipsOf(box: HTMLElement): HTMLElement[] {
  const parent = box.querySelector<HTMLElement>(':scope > .buba-list-chip-prefix') ?? box;
  const trailing = trailingControls.get(box);
  return [...parent.children].filter(
    (x): x is HTMLElement =>
      x !== trailing &&
      x.instanceOf(HTMLElement) &&
      !x.hasClass('buba-chip-count') &&
      !x.hasClass('buba-hover-list') &&
      !x.hasClass('buba-base-list-more') &&
      !x.hasClass('buba-relation-line'),
  );
}

/** One value of a hover list: its name, and its colour dot or its own mark. */
export interface HoverItem {
  label: string;
  /** A CSS colour for the dot; none — no dot. */
  color?: string;
  /** Draws the value's own mark (a person's icon) in place of the dot. */
  mark?: (el: HTMLElement) => void;
}

/** The counter of a row, made once: its dots and its number. */
function counter(box: HTMLElement): HTMLElement {
  let el = box.querySelector<HTMLElement>(':scope > .buba-chip-count');
  if (el) return el;
  el = box.createEl('button', { type: 'button', cls: 'buba-chip-count' });
  const trailing = trailingControls.get(box);
  if (trailing) box.insertBefore(el, trailing);
  el.createSpan({ cls: 'buba-chip-dots' });
  el.createSpan({ cls: 'buba-chip-count-n' });
  return el;
}

/** The colour a chip is drawn in (cells.ts `setOptionColor`), for its dot. */
function colorOf(chip: HTMLElement): string {
  return chip.style.getPropertyValue('--buba-base-pill') || '';
}

/** A relation counter opens the complete typed list for this property. */
const relationCounters = new WeakMap<HTMLElement, (anchor: HTMLElement) => void>();
export function setRelationCounter(box: HTMLElement, open: (anchor: HTMLElement) => void): void {
  relationCounters.set(box, open);
}

/** Draws `fit` on the row: margins of the closed chips, the counter, the classes. `gap` — the row's gap, px. */
export function drawChipFit(box: HTMLElement, chips: HTMLElement[], fit: ChipFit, gap = 4): void {
  const focused = box.ownerDocument.activeElement;
  const shown = fit.stage === 'count' ? (fit.shown ?? 0) : chips.length;
  const returnTo = focused ? chips.slice(shown).find((chip) => chip.contains(focused)) : undefined;
  box.addClass('buba-chip-row');
  box.toggleClass('is-overlap', fit.stage === 'overlap');
  box.toggleClass('is-count', fit.stage === 'count' && shown === 0);
  const sizes = sizesOf(box, chips);
  const updateReveal = fit.revealShown !== undefined || box.hasClass('has-reveal-values');
  if (updateReveal) box.toggleClass('has-reveal-values', fit.revealShown !== undefined);
  chips.forEach((chip, i) => {
    chip.toggleClass('is-folded', i >= shown);
    if (updateReveal) chip.toggleClass('can-unfold', i >= shown && i < (fit.revealShown ?? shown));
    const closed = fit.stage === 'overlap' && i < chips.length - 1;
    chip.style.marginInlineEnd = closed ? `${fit.advance[i]! - sizes[i]! - gap}px` : '';
  });
  const count = box.querySelector<HTMLElement>(':scope > .buba-chip-count');
  if (fit.stage !== 'count') {
    count?.nextElementSibling?.matches('.buba-hover-list:popover-open') &&
      (count.nextElementSibling as HTMLElement).hidePopover();
    count?.addClass('is-hidden');
    if (count && focused === count) {
      const previous = returnChips.get(box);
      const target =
        previous && chips.includes(previous) ? previous : (chips.find((chip) => chip.tabIndex >= 0) ?? box);
      target.focus({ preventScroll: true });
    }
    return;
  }
  const el = counter(box);
  el.removeClass('is-hidden');
  if (returnTo) {
    returnChips.set(box, returnTo);
    el.focus({ preventScroll: true });
  }
  const dots = el.querySelector<HTMLElement>('.buba-chip-dots')!;
  dots.empty();
  for (const chip of chips.slice(0, fit.shown === undefined ? FIT_DOTS : 0)) {
    const dot = dots.createSpan({ cls: 'buba-chip-dot' });
    const c = colorOf(chip);
    if (c) dot.setCssProps({ '--buba-base-pill': c });
  }
  const more = fit.shown !== undefined;
  const hidden = chips.length - shown;
  el.toggleClass('mod-more', more);
  const expands = fit.revealShown !== undefined;
  el.toggleClass('has-reveal-count', expands);
  if (expands) {
    const expandedHidden = chips.length - fit.revealShown!;
    const text =
      el.querySelector<HTMLElement>('.buba-chip-expanded-count') ??
      el.createSpan({ cls: 'buba-chip-expanded-count', attr: { 'aria-hidden': 'true' } });
    text.setText('+' + expandedHidden);
  }
  if (more) el.setCssProps({ '--buba-list-count-width': moreChipWidth(hidden) + 'px' });
  el.querySelector<HTMLElement>('.buba-chip-count-n')!.setText(more ? '+' + hidden : String(chips.length));
  el.setAttr('aria-label', `${t('showAllValues')} (${chips.length})`);
  if (relationCounters.has(box)) {
    el.setAttrs({
      'aria-haspopup': 'dialog',
      'aria-expanded': el.getAttribute('aria-expanded') ?? 'false',
      'aria-label': (box.parentElement?.getAttribute('aria-label') ?? '') + ' — ' + t('showAllValues'),
    });
    if (!el.dataset.hover) {
      el.dataset.hover = '1';
      el.addEventListener('click', (event) => {
        event.stopPropagation();
        relationCounters.get(box)?.(el);
      });
      el.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
      });
    }
    return;
  }
  if (!el.dataset.hover) {
    el.dataset.hover = '1';
    valueListTrigger(el, () =>
      chipsOf(box).map((chip) => ({
        label: chip.textContent ?? '',
        color: colorOf(chip) || 'var(--text-faint)',
      })),
    );
  }
}

/** Whole widths of a row's chips, measured once as drawn whole: the stage never changes them. */
const sizes = new WeakMap<HTMLElement, number[]>();
const returnChips = new WeakMap<HTMLElement, HTMLElement>();
/** Widths given by a caller that measured them its own way (a list's canvas). */
export function setChipSizes(box: HTMLElement, widths: number[]): void {
  sizes.set(box, widths);
}
/** A link can shrink to its line's width; measure it whole in the same style context. */
function wholeChipCopies(box: HTMLElement, chips: HTMLElement[]): HTMLElement[] {
  return chips.map((chip) => {
    const copy = chip.cloneNode(true) as HTMLElement;
    copy.removeClass('is-folded');
    Object.assign(copy.style, {
      position: 'absolute',
      visibility: 'hidden',
      maxWidth: 'none',
      width: 'max-content',
    });
    box.appendChild(copy);
    return copy;
  });
}

function sizesOf(box: HTMLElement, chips: HTMLElement[]): number[] {
  let known = sizes.get(box);
  if (!known || known.length !== chips.length) {
    const copies = moreRows.has(box) ? wholeChipCopies(box, chips) : null;
    known = (copies ?? chips).map((chip) => chip.getBoundingClientRect().width);
    for (const copy of copies ?? []) copy.remove();
    sizes.set(box, known);
  }
  return known;
}

/* 
                                                                                                                  
                                                                                                                    
                                                                                                                 
                                                                        
 */
export function fitChipRow(
  box: HTMLElement,
  options?: {
    overflow: 'more';
    lines?: 1 | 2;
    /** A rebuilt field can reuse its last visible prefix until this row's own measurement. */
    replaces?: HTMLElement | null;
    phonePreview?: boolean;
    /** Suppress the passive preview when the counter opens an editable picker. */
    hoverPreview?: boolean;
    /** An action group after the values and counter. Its width remains available to its buttons. */
    trailingControl?: HTMLElement;
    open: (anchor: HTMLElement, hidden: readonly HTMLElement[]) => void;
  },
): void {
  if (options?.trailingControl) trailingControls.set(box, options.trailingControl);
  else trailingControls.delete(box);
  const chips = chipsOf(box);
  if (!chips.length) return;
  const had = rows.get(box);
  // Other chips in the same box: measured and fitted again, whatever the room.
  if (had && (had.length !== chips.length || had.some((c, i) => c !== chips[i]))) {
    sizes.delete(box);
    delete box.dataset.fit;
  }
  rows.set(box, chips);
  if (options?.overflow === 'more') {
    moreRows.set(box, options.open);
    if (options.hoverPreview === false) explicitMoreRows.add(box);
    else explicitMoreRows.delete(box);
    if (options.phonePreview) phonePreviews.add(box);
    else phonePreviews.delete(box);
    if (moreLines.get(box) !== (options.lines ?? 1)) sizes.delete(box);
    moreLines.set(box, options.lines ?? 1);
    box.toggleClass('mod-two-lines', options.lines === 2);
    const old = options.replaces && rows.get(options.replaces);
    if (
      old &&
      old.length === chips.length &&
      old.every(
        (chip, i) =>
          chip.dataset.bubaOpen === chips[i]!.dataset.bubaOpen && chip.textContent === chips[i]!.textContent,
      )
    ) {
      const kept = old.findIndex((chip) => chip.hasClass('is-folded'));
      if (kept >= 0) showPrefix(box, chips, kept);
    }
  }
  box.addClass('buba-chip-row');
  observer(box.win).observe(box);
  queue(box);
}

/** The chips of each fitted row, as `fitChipRow` was given them. */
const rows = new WeakMap<HTMLElement, HTMLElement[]>();
const moreLines = new WeakMap<HTMLElement, number>();
const phonePreviews = new WeakSet<HTMLElement>();
const explicitMoreRows = new WeakSet<HTMLElement>();
const moreRows = new WeakMap<HTMLElement, (anchor: HTMLElement, hidden: readonly HTMLElement[]) => void>();

/** Keeps the longest prefix of whole links that fits beside the count of the remaining links. */
function drawMore(box: HTMLElement, chips: HTMLElement[], widths: number[], room: number): void {
  const gap = 4;
  const countRoom = 16 + 9 * (String(chips.length).length + 1);
  const preview = phonePreviews.has(box) ? phoneChipPreview(widths, room, gap, countRoom) : null;
  const kept = preview?.kept ?? linkedChipCount(widths, room, moreLines.get(box) ?? 1, gap, countRoom);
  if (preview) {
    if (preview.firstWidth === null) box.style.removeProperty('--buba-phone-first-chip');
    else box.setCssProps({ '--buba-phone-first-chip': `${preview.firstWidth}px` });
  }
  showPrefix(box, chips, kept);
}

function showPrefix(box: HTMLElement, chips: HTMLElement[], kept: number): void {
  const focused = box.ownerDocument.activeElement;
  chips.forEach((chip, index) => chip.toggleClass('is-folded', index >= kept));

  const count = counter(box);
  count.addClass('mod-more');
  count.toggleClass('is-hidden', kept === chips.length);
  const hiddenFocus = focused ? chips.slice(kept).find((chip) => chip.contains(focused)) : undefined;
  if (hiddenFocus) {
    returnChips.set(box, hiddenFocus);
    count.focus({ preventScroll: true });
  } else if (focused === count && kept === chips.length) {
    const previous = returnChips.get(box);
    const target =
      previous && chips.includes(previous)
        ? previous
        : chips.find((chip) => chip.getAttribute('tabindex') === '0');
    target?.focus({ preventScroll: true });
  }
  count.setAttr('aria-haspopup', 'dialog');
  count.setAttr('aria-label', `${t('showAllValues')} (${chips.length})`);
  count.querySelector<HTMLElement>('.buba-chip-count-n')!.setText('+' + String(chips.length - kept));
  if (!count.dataset.hover) {
    count.dataset.hover = '1';
    count.setAttr('role', 'button');
    count.setAttr('tabindex', '0');
    pressByKeys(count);
    count.addEventListener('click', (event) => {
      event.stopPropagation();
      const hidden = chipsOf(box).filter((chip) => chip.hasClass('is-folded'));
      if (hidden.length) moreRows.get(box)?.(count, hidden);
    });
    if (!explicitMoreRows.has(box))
      hoverList(count, () =>
        chipsOf(box)
          .filter((chip) => chip.hasClass('is-folded'))
          .map((chip) => ({ label: chip.textContent ?? '' })),
      );
  }
}
/** Rows waiting for the next frame, by window: one frame fits them all. */
const waiting = new WeakMap<Window, Set<HTMLElement>>();
function queue(box: HTMLElement): void {
  const win = box.win;
  let boxes = waiting.get(win);
  if (!boxes) {
    const set = new Set<HTMLElement>();
    boxes = set;
    waiting.set(win, set);
    win.requestAnimationFrame(() => {
      waiting.delete(win);
      fitAll(set);
    });
  }
  boxes.add(box);
}

/** Finish the queued layout inside a page before restoring its scroll anchor. */
export function flushChipRows(root: HTMLElement): void {
  const boxes = waiting.get(root.win);
  if (!boxes) return;
  const inside = [...boxes].filter((box) => root.contains(box));
  for (const box of inside) boxes.delete(box);
  fitAll(inside);
}

/**
 * Fits `boxes`: every read (its room, its chips' widths), then every write. A row whose room is the one it was fitted
 * to is left. A box is known by `rows`, not by `instanceof`: a row in a window of its own is that window's element.
 */
function fitAll(boxes: Iterable<Element>): void {
  const due: { box: HTMLElement; chips: HTMLElement[]; room: number }[] = [];
  for (const target of boxes) {
    const box = target as HTMLElement;
    const chips = rows.get(box);
    if (!chips || !box.isConnected) continue;
    const width = box.clientWidth;
    if (!width) continue;
    const trailing = trailingControls.get(box);
    const room = trailing
      ? Math.max(
          0,
          width -
            trailing.getBoundingClientRect().width -
            (parseFloat(box.win.getComputedStyle(box).columnGap) || 0),
        )
      : width;
    if (box.dataset.fit === String(room)) continue;
    due.push({ box, chips, room });
  }
  // Inserting and measuring one relation cell at a time forces a layout between every pair of cells.
  const copies = due.flatMap(({ box, chips }) =>
    moreRows.has(box) && sizes.get(box)?.length !== chips.length
      ? [{ box, chips: wholeChipCopies(box, chips) }]
      : [],
  );
  for (const entry of copies)
    sizes.set(
      entry.box,
      entry.chips.map((chip) => chip.getBoundingClientRect().width),
    );
  const fitted = due.map(({ box, chips, room }) => ({ box, chips, room, widths: sizesOf(box, chips) }));
  for (const entry of copies) for (const chip of entry.chips) chip.remove();
  for (const { box, chips, room, widths } of fitted) {
    box.dataset.fit = String(room);
    if (moreRows.has(box)) drawMore(box, chips, widths, room);
    else drawChipFit(box, chips, fitChips(widths, room));
  }
}

const observers = new WeakMap<Window, ResizeObserver>();
/**
 * One observer per window for all the rows: a row gone from the page is let go. Its first report of a row (the width
 * the frame's fit has just used) changes nothing; a changed width fits the reported rows together, reads first.
 */
function observer(win: Window): ResizeObserver {
  let ro = observers.get(win);
  if (!ro) {
    const made = new (win as Window & typeof window).ResizeObserver((entries) => {
      const changed: Element[] = [];
      for (const e of entries) {
        if (!e.target.isConnected) made.unobserve(e.target);
        else changed.push(e.target);
      }
      fitAll(changed);
    });
    ro = made;
    observers.set(win, made);
  }
  return ro;
}

/** A counter or stack opens the same complete values by click, keys and touch. */
export function valueListTrigger(anchor: HTMLElement, items: () => HoverItem[]): void {
  if (anchor.tagName !== 'BUTTON') {
    anchor.tabIndex = 0;
    anchor.setAttr('role', 'button');
    anchor.setAttr('aria-label', t('showAllValues'));
  }
  anchor.addClass('buba-values-trigger');
  anchor.setAttr('aria-expanded', 'false');
  let opened: HTMLElement | null = null;
  const show = () => {
    if (opened?.matches(':popover-open')) {
      opened.hidePopover();
      return;
    }
    const list = items();
    if (!list.length) return;
    const pop = anchor.createDiv({
      cls: 'buba-hover-list is-open',
      attr: { popover: 'auto', tabindex: '-1' },
    });
    // The popup lives beside the trigger so a virtual row can remove both while scrolling.
    anchor.after(pop);
    fillList(pop, list);
    pop.showPopover();
    placeList(anchor, pop);
    opened = pop;
    anchor.setAttr('aria-expanded', 'true');
    pop.focus({ preventScroll: true });
    pop.addEventListener('toggle', () => {
      if (pop.matches(':popover-open')) return;
      if (pop.doc.activeElement === pop.doc.body || pop.contains(pop.doc.activeElement))
        anchor.focus({ preventScroll: true });
      anchor.setAttr('aria-expanded', 'false');
      if (opened === pop) opened = null;
      pop.remove();
    });
    pop.addEventListener('click', (event) => event.stopPropagation());
  };
  anchor.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    show();
  });
  anchor.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.code !== 'Space') return;
    event.preventDefault();
    event.stopPropagation();
    show();
  });
}

function fillList(pop: HTMLElement, list: readonly HoverItem[]): void {
  for (const it of list) {
    const row = pop.createDiv({ cls: 'buba-hover-list-row' });
    if (it.mark) it.mark(row);
    else if (it.color) row.createSpan({ cls: 'buba-chip-dot' }).setCssProps({ '--buba-base-pill': it.color });
    row.createSpan({ cls: 'buba-hover-list-name', text: it.label });
  }
}

function placeList(anchor: HTMLElement, pop: HTMLElement): void {
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const win = anchor.win;
  const left = Math.max(8, Math.min(r.left, win.innerWidth - w - 8));
  const below = r.bottom + 4 + h <= win.innerHeight - 8;
  const top = Math.max(8, below ? r.bottom + 4 : r.top - 4 - h);
  pop.setCssProps({
    '--buba-hover-left': `${Math.round(left)}px`,
    '--buba-hover-top': `${Math.round(top)}px`,
  });
}

/**
 * A column of the values on hover of `anchor` — the counter, a stack of people: rows of 28, a dot or a mark and the
 * name, in a window of the large radius with the hairline. It goes when the pointer leaves the anchor.
 */
export function hoverList(anchor: HTMLElement, items: () => HoverItem[]): void {
  let pop: HTMLElement | null = null;
  let sizeObserver: ResizeObserver | undefined;
  const close = (): void => {
    sizeObserver?.disconnect();
    sizeObserver = undefined;
    pop?.remove();
    pop = null;
  };
  anchor.addEventListener('mouseenter', () => {
    close();
    const list = items();
    if (!list.length) return;
    pop = anchor.doc.body.createDiv({ cls: 'buba-hover-list' });
    fillList(pop, list);
    placeList(anchor, pop);
    // Replacing a virtual row or hiding its counter does not dispatch mouseleave.
    // Observe only the open tooltip's anchor and release it together with the popup.
    sizeObserver = new (anchor.win as Window & typeof window).ResizeObserver(() => {
      if (!anchor.isConnected || !anchor.getClientRects().length) close();
    });
    sizeObserver.observe(anchor);
  });
  anchor.addEventListener('mouseleave', close);
  anchor.addEventListener('click', close);
}
