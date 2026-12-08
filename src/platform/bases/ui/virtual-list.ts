//                                                                                                           
// and each drawn item is placed at its offset. Items are kept by key: a redraw after a data change reuses the
// element of every item whose version did not change, so an edit redraws only the changed row or card and a
// click on another row during the redraw is not lost (its element stays in the page). Heights are fixed per kind
// of item or kept in sync with the drawn item (board cards).
import { ItemHeights } from '../../../core/bases/virtual.ts';

export interface VirtualSource {
  heights: ItemHeights;
  key(i: number): string;
  /** Changes when the item must be drawn again (its row changed, the columns changed). */
  version(i: number): string;
  render(i: number): HTMLElement;
  /** Update positional details on a drawn item, including one pinned by an open editor. */
  decorate?(i: number, el: HTMLElement): void;
  /** Fit a directly replaced, already mounted element while its editor panel remains open. */
  refreshed?(el: HTMLElement): void;
  /** Measure drawn items and observe later layout changes (variable-height cards). */
  measure?: boolean;
  /** A measured height, for the caller's cache. */
  measured?(i: number, height: number): void;
  /** A drawn item resized outside an update; its offsets and list height are already corrected. */
  resized?(): void;
}

function positionItem(el: HTMLElement, y: number): void {
  // Moving several existing phone rows when children appear must not recalculate their controls' styles.
  // The horizontal swipe uses the independent CSS translate property.
  if (el.hasClass('buba-base-list-row') && el.hasClass('mod-phone')) {
    el.setCssStyles({ transform: `translateY(${y}px)` });
  } else {
    el.setCssProps({ '--buba-base-y': `${y}px` });
  }
}

interface Drawn {
  el: HTMLElement;
  version: string;
  sourceRevision?: number;
  /** The offset last written to the element, so an unchanged one is not written again. */
  y?: number;
}

/** Pixels drawn above and below the visible window, so a fast scroll does not show blank space. */
const OVERSCAN = 600;
const FAST_SCROLL_OVERSCAN = 128;
const JUMP_SCROLL_OVERSCAN = 64;

export class VirtualList {
  readonly content: HTMLElement;
  #source: VirtualSource | null = null;
  #sourceRevision = 0;
  readonly #drawn = new Map<string, Drawn>();
  /** Items kept in the page whatever the scroll: one being edited or dragged. */
  readonly #pinned = new Set<string>();
  /** The content height last written. */
  #height = -1;
  /** An item was placed anew since the last `update` began. */
  #moved = false;
  #resize: ResizeObserver | null = null;
  #lastViewport: { top: number; span: number; revision: number } | null = null;
  /** The most recent fast scroll left some of the usual buffer for the idle pass. */
  deferredOverscan = false;

  constructor(content: HTMLElement) {
    this.content = content;
    content.addClass('buba-base-virtual');
  }

  set(source: VirtualSource): void {
    this.#source = source;
    this.#sourceRevision++;
    this.#setHeight(source.heights.total());
  }

  /**
   * Style is written only when it changes (stage 7): a write makes the next read of a box lay the page out
   * again, and a board reads the boxes of every cell on each scroll frame — on an Android phone a board scroll
   * spent most of its time in those layouts (0,9 s frames).
   */
  #setHeight(h: number): void {
    if (h === this.#height) return;
    this.#height = h;
    this.content.setCssProps({ '--buba-base-virtual-h': `${h}px` });
  }

  #place(d: Drawn, y: number): void {
    if (d.y === y) return;
    this.#moved = true;
    d.y = y;
    positionItem(d.el, y);
  }

  #watchSize(el: HTMLElement): void {
    const win = this.content.win as Window & typeof window;
    if (!win.ResizeObserver) return;
    this.#resize ??= new win.ResizeObserver((entries) => {
      const src = this.#source;
      if (!src?.measure || !this.content.isConnected) return;
      let moved = false;
      for (const { target, borderBoxSize } of entries) {
        const item = target as HTMLElement;
        const i = Number(item.dataset.index);
        if (!(i >= 0 && i < src.heights.count) || this.#drawn.get(src.key(i))?.el !== item) continue;
        const height = borderBoxSize?.[0]?.blockSize ?? item.getBoundingClientRect().height;
        if (height > 0 && src.heights.set(i, height)) {
          src.measured?.(i, height);
          moved = true;
        }
      }
      if (!moved) return;
      this.#setHeight(src.heights.total());
      this.#realign(src);
      src.resized?.();
    });
    this.#resize.observe(el, { box: 'border-box' });
  }

  #realign(src: VirtualSource): void {
    for (const [key, d] of this.#drawn) {
      const i = Number(d.el.dataset.index);
      if (i < src.heights.count && src.key(i) === key) this.#place(d, src.heights.start(i));
    }
  }

  pin(key: string): void {
    this.#pinned.add(key);
  }

  unpin(key: string): void {
    this.#pinned.delete(key);
  }

  /**
   * Draws a drawn item anew now, pinned or not: a window opened from it has written its value and the row shows
   * it while the window stays open (the date window, acceptance 31.10, S4-12).
   */
  refresh(key: string): void {
    const src = this.#source;
    const d = this.#drawn.get(key);
    if (!src || !d?.el.isConnected) return;
    const i = Number(d.el.dataset.index);
    // A filter or regroup can remove an edited row from the source before its picker closes.
    if (!Number.isInteger(i) || i < 0 || i >= src.heights.count || src.key(i) !== key) return;
    const el = src.render(i);
    el.addClass('buba-base-vitem');
    el.dataset.index = String(i);
    src.decorate?.(i, el);
    if (d.y !== undefined) positionItem(el, d.y);
    this.#resize?.unobserve(d.el);
    d.el.replaceWith(el);
    this.#drawn.set(key, { el, version: src.version(i), y: d.y, sourceRevision: this.#sourceRevision });
    src.refreshed?.(el);
    if (src.measure) this.#watchSize(el);
  }

  /** Forgets the drawn element of an item (or all): it is drawn anew on the next update. */
  invalidate(key?: string): void {
    if (key === undefined) for (const d of this.#drawn.values()) d.version = '\u0000';
    else {
      const d = this.#drawn.get(key);
      if (d) d.version = '\u0000';
    }
  }

  /** The drawn element of an item, if it is in the page. */
  /** Where item `i` starts in the content, px. */
  offsetOf(i: number): number {
    return this.#source?.heights.start(i) ?? 0;
  }

  element(key: string): HTMLElement | null {
    return this.#drawn.get(key)?.el ?? null;
  }

  /**
   * Draws the items that intersect the visible area `[viewTop, viewBottom)` (window coordinates) and removes the
   * others. `hold` leaves a drawn item as it is though its version changed — a mass edit is writing rows, and the
   * view is drawn once at its end (RI-11); items that come into view are drawn. Returns whether an item was drawn,
   * removed or moved: a scroll that changed nothing needs no measuring of what is drawn after it.
   */
  update(viewTop: number, viewBottom: number, hold = false, fastScrollOnly?: boolean): boolean {
    const src = this.#source;
    if (!src) return false;
    let changed = false;
    this.#moved = false;
    this.deferredOverscan = false;
    if (fastScrollOnly === undefined) this.#lastViewport = null;
    for (let pass = 0; pass < 3; pass++) {
      const top = this.content.getBoundingClientRect().top;
      const first = viewTop - top;
      const last = viewBottom - top;
      const span = last - first;
      const before = this.#lastViewport;
      const distance = Math.abs(first - (before?.top ?? first));
      const defer =
        fastScrollOnly === true &&
        !hold &&
        !src.measure &&
        !this.#pinned.size &&
        before?.revision === this.#sourceRevision &&
        before.span === span &&
        distance >= OVERSCAN;
      if (fastScrollOnly !== undefined)
        this.#lastViewport = { top: first, span, revision: this.#sourceRevision };
      const buffer = src.heights.range(first, last, OVERSCAN);
      // A whole-viewport jump already replaces the visible rows. Keep two rows of immediate margin rather
      // than drawing more badges that neither viewport can show. The full buffer still refills at rest.
      const immediate = distance > span ? JUMP_SCROLL_OVERSCAN : FAST_SCROLL_OVERSCAN;
      const { start, end } = defer ? src.heights.range(first, last, immediate) : buffer;
      this.deferredOverscan = defer && (start !== buffer.start || end !== buffer.end);
      const keep = new Set<string>();
      const fresh: [number, HTMLElement][] = [];
      for (let i = start; i < end; i++) {
        const key = src.key(i);
        keep.add(key);
        const version = src.version(i);
        let d = this.#drawn.get(key);
        if (d && d.version !== version && !this.#pinned.has(key) && !hold) {
          const el = src.render(i);
          el.addClass('buba-base-vitem');
          this.#resize?.unobserve(d.el);
          d.el.replaceWith(el);
          d = { el, version };
          this.#drawn.set(key, d);
          fresh.push([i, el]);
        } else if (!d) {
          const el = src.render(i);
          el.addClass('buba-base-vitem');
          this.content.appendChild(el);
          d = { el, version };
          this.#drawn.set(key, d);
          fresh.push([i, el]);
        }
        this.#place(d, src.heights.start(i));
        if (d.el.dataset.index !== String(i)) d.el.dataset.index = String(i);
        if (src.decorate && d.sourceRevision !== this.#sourceRevision) {
          src.decorate(i, d.el);
          d.sourceRevision = this.#sourceRevision;
        }
      }
      for (const [key, d] of this.#drawn) {
        if (keep.has(key)) continue;
        if (this.#pinned.has(key) && d.el.isConnected) continue;
        if (defer) {
          const i = Number(d.el.dataset.index);
          if (i >= buffer.start && i < buffer.end && src.key(i) === key && src.version(i) === d.version)
            continue;
        }
        this.#resize?.unobserve(d.el);
        d.el.remove();
        this.#drawn.delete(key);
        changed = true;
      }
      if (fresh.length) changed = true;
      let moved = false;
      if (src.measure)
        for (const [i, el] of fresh) {
          const h = el.getBoundingClientRect().height;
          this.#watchSize(el);
          if (!h) continue;
          src.measured?.(i, h);
          if (src.heights.set(i, h)) moved = true;
        }
      this.#setHeight(src.heights.total());
      if (!moved) break;
      // Measured heights moved later items: place them again (and draw what came into view).
      this.#realign(src);
    }
    return changed || this.#moved;
  }

  /** Removes every drawn item. */
  clear(): void {
    this.#resize?.disconnect();
    for (const d of this.#drawn.values()) d.el.remove();
    this.#drawn.clear();
    this.#pinned.clear();
    this.#lastViewport = null;
    this.deferredOverscan = false;
  }

  /** How many items are in the page now (for checks). */
  get drawnCount(): number {
    return this.#drawn.size;
  }
}
