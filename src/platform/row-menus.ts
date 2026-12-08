// Row menus for Buba lists and the tree ("All tags" in src/assets/tags/tag-list.ts, tree items in
// src/assets/tree/view.ts) and the thumbnails of the generation sections (src/generation/thumbs.ts): right
// click, or a long press on a phone. iOS WebKit sends no `contextmenu` on a
// hold, and Obsidian synthesizes one only for draggable rows (`onDragEnd`, Obsidian 1.13), so the timer is
// our own, on `LongPress` (0.5 s and 10 pt, as in UIKit). The explicit tree host instead commits a hold
// only on release; its shared touch boundary owns compatibility events. One listener serves all lists: rows a list draws
// itself attach per row; rows rebuilt wholesale are delegated from the container by selector. The row with an
// open menu is highlighted as in Obsidian's file explorer: with `Menu.setParentElement` Obsidian adds
// `has-active-menu` on show and removes it on close; an empty menu is not shown and leaves the row alone
// (Obsidian 1.14).
import { Platform, type Menu } from 'obsidian';
import { LONG_PRESS_MS, LongPress, pressTimeStamp } from '../core/gestures/long-press.ts';

/**
 * Where to show a menu: the right-click event or the long-press point. `row` is the menu's row, highlighted
 * while the menu is open; a menu not opened from a row (a command) has none.
 */
export type MenuAt = ({ evt: MouseEvent } | { x: number; y: number }) & { row?: HTMLElement };

/** Row menu position: always has a row. */
export type RowMenuAt = MenuAt & { row: HTMLElement };

/** Shows the menu at `at`; a given row stays highlighted while the menu is open, as in the file explorer. */
export function showRowMenu(menu: Menu, at: MenuAt): Menu {
  if (at.row) menu.setParentElement(at.row);
  if ('evt' in at) menu.showAtMouseEvent(at.evt);
  else menu.showAtPosition({ x: at.x, y: at.y });
  return menu;
}

/**
 * Row menus of one list. There is one finger, so the touch state is shared by the list. A foreign menu during
 * a hold and shortly after it is cancelled (`nativeMenu`, as for tiles); a `click` after a long press or a
 * move is not a click. Non-tree timers run in the row's window: the view may have moved to another
 * Obsidian window. The tree has no timer: event timestamps and the final point decide on release.
 *
 * If the row is removed under the finger (the tree rebuilt its folder rows), touch events keep going to the
 * target where the touch began and no longer bubble from the detached row to the container (MDN,
 * `Touch.target`), so no `touchend` arrives. Such a touch ends without a menu: detached rows cannot open
 * one, and the next tree touch resets the abandoned press.
 */
export class RowMenus {
  readonly #tree: HTMLElement | null;
  readonly #press = new LongPress();
  #timer = 0;
  #win: Window | null = null;
  /** Row of the last touch. */
  #row: HTMLElement | null = null;
  #treeHold: {
    row: HTMLElement;
    id: number;
    scrollAt: { el: HTMLElement; top: number; left: number }[];
  } | null = null;

  /** Only tree hosts opt into native-scroll cancellation; other lists keep their original touch path. */
  constructor(tree: HTMLElement | null = null) {
    this.#tree = tree;
  }

  /**
   * Attaches to the row `el`; with `selector`, to every `selector` row inside `el` by delegation: one
   * listener set per container, so rebuilt rows keep working. A click or touch outside rows gives no menu and
   * leaves the browser menu alone. `open` receives the menu position and the row.
   */
  attach(el: HTMLElement, open: (at: RowMenuAt) => void, selector?: string, panSlop?: number): void {
    const rowOf = (evt: Event): HTMLElement | null => {
      if (selector === undefined) return el;
      const row = (evt.target as Element | null)?.closest<HTMLElement>(selector) ?? null;
      return row && el.contains(row) ? row : null;
    };
    el.addEventListener('contextmenu', (evt) => {
      const row = rowOf(evt);
      if (!row) return;
      evt.preventDefault();
      // The tree boundary captures compatibility contextmenu, even nonbubbling ones.
      // A detached row no longer reaches it and must not open a menu of its own.
      if (Platform.isMobile && this.#tree) {
        if (!row.isConnected) return;
        this.#press.cancel(performance.now());
        this.#treeHold = null;
      } else if (Platform.isMobile && !this.#press.nativeMenu(performance.now())) return;
      this.stop();
      open({ evt, row });
    });
    if (!Platform.isMobile) return;
    if (panSlop !== undefined) {
      // Native touchmove may start after the hold deadline even as Pointer Events track the finger.
      const passive = { capture: true, passive: true };
      el.addEventListener(
        'pointermove',
        (evt) => {
          if (evt.pointerType === 'touch' && evt.isPrimary && this.#timer)
            this.#press.move(evt.clientX, evt.clientY, panSlop);
        },
        passive,
      );
      el.addEventListener(
        'pointercancel',
        (evt) => {
          if (evt.pointerType === 'touch' && this.#timer) this.cancelPress();
        },
        passive,
      );
    }
    // The tree's scrolling boundary cancels from the touch origin. It does not suppress real touch
    // cleanup or change gestures in other lists. Cancellation ends the timer as well as LongPress.
    if (this.#tree)
      el.addEventListener('buba-row-menu-cancel', () => {
        this.#press.cancel(performance.now());
        this.#treeHold = null;
        this.stop();
      });
    el.addEventListener(
      'touchstart',
      (evt) => {
        if (this.#row && !this.#row.isConnected) this.#press.cancel(performance.now());
        const row = rowOf(evt);
        const [touch] = Array.from(evt.changedTouches);
        if (!row || !touch) return;
        if (this.#tree && evt.touches.length === 1) {
          this.#press.cancel(performance.now());
          this.#treeHold = null;
          this.stop();
        }
        // Buttons keep their own action; holding an action must not open its parent row's menu.
        if (
          this.#tree &&
          (evt.target as Element | null)?.closest(
            'button, input, textarea, select, a, [contenteditable="true"], .buba-tree-section-actions, .buba-tree-item-actions',
          )
        )
          return;
        const at = this.#tree ? pressTimeStamp(evt.timeStamp, performance.timeOrigin) : performance.now();
        const { clientX: x, clientY: y } = touch;
        const tree = this.#tree;
        if (tree && evt.touches.length !== 1) {
          this.#press.cancel(performance.now());
          this.stop();
          return;
        }
        const scrollAt: { el: HTMLElement; top: number; left: number }[] = [];
        if (tree)
          for (let node: HTMLElement | null = row; node; node = node.parentElement) {
            scrollAt.push({ el: node, top: node.scrollTop, left: node.scrollLeft });
            if (node === tree) break;
          }
        this.#press.start(x, y, at);
        this.stop();
        this.#row = row;
        this.#win = row.win;
        if (tree) {
          // No deadline task under the finger: movement stays cancellable until release.
          this.#treeHold = { row, id: touch.identifier, scrollAt };
          return;
        }
        this.#timer = this.#win.setTimeout(() => {
          this.#timer = 0;
          if (!row.isConnected) {
            this.#press.cancel(performance.now());
            return;
          }
          // The timer fired, so the time is up even if the page's coarsened clock lags by a fraction of a
          // millisecond. The extra 1 ms covers rounding: `(at + 500) - at` in floating point can be slightly
          // under 500.
          if (!this.#press.due(Math.max(performance.now(), at + LONG_PRESS_MS + 1))) return;
          open({ x, y, row });
        }, LONG_PRESS_MS);
      },
      { passive: true },
    );
    el.addEventListener(
      'touchmove',
      (evt) => {
        const [touch] = Array.from(evt.touches);
        if (evt.touches.length > 1 || !touch) this.#press.cancel(performance.now());
        else this.#press.move(touch.clientX, touch.clientY, panSlop);
      },
      { passive: true },
    );
    el.addEventListener('touchend', (evt) => {
      this.stop();
      if (this.#tree) {
        const hold = this.#treeHold;
        this.#treeHold = null;
        const touch = Array.from(evt.changedTouches).find((each) => each.identifier === hold?.id);
        if (
          !hold ||
          !touch ||
          evt.touches.length !== 0 ||
          !hold.row.isConnected ||
          hold.scrollAt.some(({ el, top, left }) => el.scrollTop !== top || el.scrollLeft !== left)
        )
          this.#press.cancel(performance.now());
        else {
          // WebKit can omit the final touchmove. The endpoint is still movement.
          this.#press.move(touch.clientX, touch.clientY);
          if (this.#press.due(pressTimeStamp(evt.timeStamp, performance.timeOrigin)))
            open({ x: touch.clientX, y: touch.clientY, row: hold.row });
        }
      }
      if (this.#press.end(performance.now()) === 'long' && evt.cancelable) evt.preventDefault();
    });
    el.addEventListener('touchcancel', () => {
      this.#press.cancel(performance.now());
      if (this.#tree) {
        this.#treeHold = null;
      }
      this.stop();
    });
  }

  /** A click on a row is a click unless it follows a long press or a finger move. */
  click(): boolean {
    // The tree boundary owns compatibility clicks for every row/control. A per-list
    // one-shot veto could otherwise swallow a later keyboard or independent activation.
    if (this.#tree) return true;
    return this.#press.click();
  }

  /** Native panning owns this contact, even if its last touchmove was below the menu's movement threshold. */
  cancelPress(): void {
    this.#press.cancel(performance.now());
    this.stop();
  }

  /** Clears the timer, on release and when the list is cleaned up. */
  stop(): void {
    if (this.#timer) this.#win?.clearTimeout(this.#timer);
    this.#timer = 0;
  }
}
