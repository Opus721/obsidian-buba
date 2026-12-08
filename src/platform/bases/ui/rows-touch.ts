// List rows dragged by a finger on a phone (G30b), the board cards' gesture (G30a, touch-drag.ts): a long press lifts
// the row, the finger carries it up and down — a copy of the row the width of the list under it, the row itself pale
// in its place, an accent line where it goes, a group's header lit when it goes to that group's end — and near the
// top or the bottom (above Obsidian's floating bar) the list scrolls under it. The drop writes the row's group and
// its place in the manual order as one step of undo (`ViewCtx.dropRow`). A release without a move opens the row's
// menu, as the long press did before. Only the list: Notion drags a table's rows on a computer only.
import { Notice } from 'obsidian';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { GroupData, RowDrop, ViewCtx } from './ctx.ts';
import { edgeScroll, TouchDrag, type Box, type TouchDragSession } from './touch-drag.ts';
import { groupArea, sameGroup } from './drag.ts';
import type { VirtualList } from './virtual-list.ts';
import { ROW_HELD } from './swipe.ts';
import './rows-touch.css';

/** A list row that a finger may lift: not «New», not a field being edited. */
const ROW = '.buba-base-list-row[data-buba-open]:not(.buba-base-add)';
/** Where a long press stays the field's (its text selection, its own menu). */
const NOT_A_LIFT = 'input, textarea, select, [contenteditable="true"], .is-editing, .is-title-editing';

/**
 * The box the list scrolls in for a finger at its edges: the scroller's, its bottom raised to the top of Obsidian's
 * floating bar on a phone (`navTop`), which the last rows scroll out from under (view.css, `--view-bottom-spacing`).
 */
export function touchBox(scroller: Box, navTop: number | null): Box {
  // Read field by field: a `DOMRect` keeps its sides on its prototype, so a spread copies none of them.
  const { left, top, right, bottom } = scroller;
  return { left, top, right, bottom: navTop !== null && navTop > top && navTop < bottom ? navTop : bottom };
}

/** Whether a point at height `y` over a row of box `top`–`bottom` drops the row after it (its lower half). */
export function dropsAfter(y: number, top: number, bottom: number): boolean {
  return y > (top + bottom) / 2;
}

/** Room between the drop line and the copy carried, px. */
const LINE_ROOM = 3;

/**
 * The top of the copy a finger carries, `height` tall, held at `top`: moved off the drop line at `line` (`null`: no
 * line) to the side of it the copy's middle is on, so the line where the row will land is seen and the copy's words
 * stay clear of it (G02 review UI4, R2: the copy over the line hid it in two of three places of the finger).
 */
export function liftClear(top: number, height: number, line: number | null): number {
  if (line === null || line < top - LINE_ROOM || line > top + height + LINE_ROOM) return top;
  return line <= top + height / 2 ? line + 2 + LINE_ROOM : line - LINE_ROOM - height;
}

/** What the list gives its finger drags: where it scrolls and its virtual list. */
export interface RowsTouchHost {
  readonly scroller: HTMLElement;
  readonly list: VirtualList;
  /** The group of a drawn item — a row's copy, a header, a «New» line — by its key (`data-vkey`). */
  groupAt(vkey: string | undefined): GroupData | null;
}

/** The finger drags of a phone's list (rows-layout.ts). */
export class RowsTouch {
  readonly #drag: TouchDrag;
  readonly #ctx: ViewCtx;
  readonly #host: RowsTouchHost;
  readonly #body: HTMLElement;
  /** The list's groups (first level, each with its second); `null` — not grouped. */
  readonly #groups: () => readonly GroupData[] | null;

  /** `body` — the list's rows. */
  constructor(
    host: RowsTouchHost,
    ctx: ViewCtx,
    body: HTMLElement,
    groups: () => readonly GroupData[] | null,
  ) {
    this.#host = host;
    this.#ctx = ctx;
    this.#body = body;
    this.#groups = groups;
    this.#drag = new TouchDrag(
      body,
      {
        itemAt: (target) => this.#rowAt(target),
        lift: (row) => this.#lift(row),
        menu: (row, x, y) => {
          const file = ctx.app.vault.getFileByPath(row.dataset.bubaOpen ?? '');
          if (file) ctx.rowMenu({ x, y, row }, file);
        },
      },
      host.scroller,
    );
  }

  /** The finger is on `row` and may still lift it: the row's long-press menu waits for the release. */
  holds(row: HTMLElement): boolean {
    return this.#drag.holds(row);
  }

  /** Ends a touch in progress without a drop: the list is going away. */
  stop(): void {
    this.#drag.stop();
  }

  /**
   * The row a touch would lift. None — the long press opens the menu at once, as before — in a locked base, and in a
   * sorted view without groups, where a drop would change nothing.
   */
  #rowAt(target: Element): HTMLElement | null {
    if (target.closest(`${NOT_A_LIFT}, .is-phone-selecting, .buba-base-nest-arrow`)) return null;
    const ctx = this.#ctx;
    if ((!ctx.canCarryRow && ctx.db.baseLocked()) || (!ctx.manualOrder() && !this.#groups())) return null;
    const row = target.closest<HTMLElement>(ROW);
    return row && this.#body.contains(row) && (!ctx.canCarryRow || ctx.canCarryRow(row.dataset.bubaOpen!))
      ? row
      : null;
  }

  #lift(row: HTMLElement): TouchDragSession | null {
    const path = row.dataset.bubaOpen;
    const key = row.dataset.vkey;
    if (!path || !key) return null;
    const list = this.#host.list;
    // The row stays in the page while the list scrolls under the finger, as a card on the board.
    list.pin(key);
    // No swipe of the row now: a sideways move carries it (swipe.ts).
    row.addClass(ROW_HELD);
    return this.#session(row, path, key);
  }

  #session(row: HTMLElement, path: string, key: string): TouchDragSession {
    const ctx = this.#ctx;
    const host = this.#host;
    // The group of the copy lifted: the value the row leaves when it goes to another group.
    const from = host.groupAt(key);
    const doc = row.doc;
    const win = row.win;
    const scroller = scrollerOf(host.scroller);
    let started = false;
    let ghost: HTMLElement | null = null;
    let line: HTMLElement | null = null;
    let area: HTMLElement | null = null;
    let lit: HTMLElement | null = null;
    let at: RowDrop | null = null;
    let refusedContext = false;
    let grab = 0;
    let tall = 0;
    /** Where the drop line stands, `null` while none is shown: the copy keeps off it (`liftClear`). */
    let lineAt: number | null = null;
    let last: { x: number; y: number } | null = null;
    const place = () => {
      if (ghost && last)
        ghost.setCssProps({ '--buba-base-lift-y': `${liftClear(last.y - grab, tall, lineAt)}px` });
    };
    let raf = 0;
    const box = (): Box => {
      const nav = doc.querySelector('.mobile-navbar')?.getBoundingClientRect();
      return touchBox(scroller.getBoundingClientRect(), nav?.height ? nav.top : null);
    };
    const light = (head: HTMLElement | null) => {
      if (head === lit) return;
      lit?.removeClass('is-drop');
      lit = head;
      lit?.addClass('is-drop');
    };
    const showLine = (r: DOMRect | null, after: boolean) => {
      lineAt = r ? (after ? r.bottom : r.top) - 1 : null;
      place();
      if (!r) return void line?.detach();
      line ??= createDiv({ cls: 'buba-base-drop-line mod-touch' });
      // Beside the row carried, under it: the view's leaf is a layer of its own (`contain: strict`), and a line on the
      // page's body was drawn over the row whatever their layers said (G02 review UI4).
      if (!line.parentElement) this.#body.appendChild(line);
      line.setCssProps({
        '--buba-base-line-x': `${r.left}px`,
        '--buba-base-line-y': `${lineAt}px`,
        '--buba-base-line-w': `${r.width}px`,
      });
    };
    /**
     * A sorted view: the group the row goes to lit as a whole, no line between its rows — the sort sets the place
     * there (G02 review R4), as Notion. `null` — none lit.
     */
    const showArea = (g: GroupData | null) => {
      const rect = g
        ? groupArea(
            this.#body.querySelectorAll<HTMLElement>('[data-vkey]'),
            (item) => sameGroup(host.groupAt(item.dataset.vkey), g),
            box(),
          )
        : null;
      if (!rect) return void area?.detach();
      area ??= createDiv({ cls: 'buba-base-drop-group mod-touch' });
      // Beside the row carried, under it, as the line (UI4).
      if (!area.parentElement) this.#body.appendChild(area);
      area.setCssProps({
        '--buba-base-area-x': `${rect.left}px`,
        '--buba-base-area-y': `${rect.top}px`,
        '--buba-base-area-w': `${rect.width}px`,
        '--buba-base-area-h': `${rect.height}px`,
      });
    };
    /** What is under the finger: a row (the line above or below it), a header or a «New» line (a group's end). */
    const aim = () => {
      if (!last) return;
      at = null;
      refusedContext = false;
      const b = box();
      const list = this.#body.getBoundingClientRect();
      // Up and down only: the row is aimed at the list's middle, whatever the finger's side.
      const y = Math.min(Math.max(last.y, b.top + 1), b.bottom - 1);
      const hit = doc.elementFromPoint(list.left + list.width / 2, y);
      const item = hit?.closest<HTMLElement>(`${ROW}, .buba-base-group-head, .buba-base-add`) ?? null;
      if (!item || !this.#body.contains(item)) {
        light(null);
        showArea(null);
        return showLine(null, false);
      }
      // The group of the copy under the finger: a row of several values is drawn in each of their groups. A group
      // that takes no row from this one (a rollup's, «Others») shows no place: a drop there does nothing — nor, in a
      // sorted view, does the row's own group, where the sort sets the place (G02 review R3).
      const g = host.groupAt(item.dataset.vkey);
      if (g && !ctx.rowGoes(from, g, path)) {
        light(null);
        showArea(null);
        return showLine(null, false);
      }
      if (g && !ctx.manualOrder()) {
        // Sorted: the group as a whole, over any of its items (`rowGoes` kept the row's own group out).
        at = { kind: 'group', g };
        light(null);
        showLine(null, false);
        return showArea(g);
      }
      showArea(null);
      if (item.matches(ROW)) {
        const pathAt = item.dataset.bubaOpen!;
        const position = ctx.rowPosition(path, from, pathAt, g);
        if (position !== 'allowed') {
          refusedContext = position === 'context';
          light(null);
          return showLine(null, false);
        }
        const r = item.getBoundingClientRect();
        const after = dropsAfter(y, r.top, r.bottom);
        at = { kind: 'row', path: item.dataset.bubaOpen!, g, after };
        light(null);
        return showLine(r, after);
      }
      if (!g) return;
      if (item.hasClass('buba-base-add')) {
        // «New» closes the group — an empty one's too: the line above it, the row to the group's end.
        at = { kind: 'group', g };
        light(null);
        return showLine(item.getBoundingClientRect(), false);
      }
      if (g.sub) return;
      // A header — of a folded group too — takes the row to the end of its group; lit over the row carried.
      at = { kind: 'group', g };
      showLine(null, false);
      light(item);
    };
    const frame = () => {
      raf = 0;
      if (!last) return;
      const s = edgeScroll(last.x, last.y, box());
      if (s.y) scroller.scrollBy(0, s.y);
      aim();
      if (s.y) raf = win.requestAnimationFrame(frame);
    };
    return {
      start: (_x, y) => {
        started = true;
        const r = row.getBoundingClientRect();
        grab = y - r.top;
        tall = r.height;
        ghost = row.cloneNode(true) as HTMLElement;
        for (const name of ['data-buba-open', 'data-vkey', 'data-index']) ghost.removeAttribute(name);
        ghost.removeClasses(['buba-base-vitem', 'buba-touch-lifted', ROW_HELD, 'is-swiping']);
        ghost.addClass('buba-base-row-lift');
        // The fixed copy follows the finger from the grab point, independently of its virtual slot.
        ghost.setCssStyles({ transform: '' });
        ghost.setCssProps({
          '--buba-base-lift-x': `${r.left}px`,
          '--buba-base-lift-y': `${r.top}px`,
          '--buba-base-lift-w': `${r.width}px`,
        });
        this.#body.appendChild(ghost);
        row.addClass('is-touch-carried');
        ctx.rowCarried(from);
      },
      move: (x, y) => {
        last = { x, y };
        place();
        if (!raf) raf = win.requestAnimationFrame(frame);
      },
      end: (drop) => {
        host.list.unpin(key);
        row.removeClass(ROW_HELD);
        // Lifted and let go in place: the row stays as drawn, its menu opens at it.
        if (!started) return;
        win.cancelAnimationFrame(raf);
        ghost?.remove();
        line?.remove();
        area?.remove();
        light(null);
        row.removeClass('is-touch-carried');
        host.list.invalidate(key);
        if (drop && at) ctx.dropRow(path, from, at);
        else if (drop && refusedContext) new Notice(t('rowDropContext'));
        ctx.requestUpdate();
      },
    };
  }
}

/** What scrolls the list: its own scroller, or — a list grown with a note it is embedded in — the note's. */
function scrollerOf(el: HTMLElement): HTMLElement {
  for (let at: HTMLElement | null = el; at; at = at.parentElement) {
    const style = at.win.getComputedStyle(at);
    if (/(auto|scroll)/.test(style.overflowY) && at.scrollHeight > at.clientHeight) return at;
  }
  return el;
}
