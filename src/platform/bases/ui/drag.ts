// Dragging with pointer events, for the mouse and the finger alike (HTML drag and drop does not work on phones):
// a press becomes a drag after a few pixels of movement; a press without movement stays a click. After a drag
// the click that follows is swallowed, so a dropped card does not open its row.
import { dropIndex } from '../../../core/bases/order.ts';
import type { GroupData } from './ctx.ts';
import './drag.css';

export interface DragHandlers {
  /** Pixels of movement before the press becomes a drag. */
  threshold?: number;
  start(e: PointerEvent): void;
  move(e: PointerEvent): void;
  end(e: PointerEvent | null): void;
}

/** Follows a press from `down`; calls the handlers once it moved far enough. */
export function trackDrag(down: PointerEvent, h: DragHandlers): void {
  if (down.button !== 0) return;
  const threshold = h.threshold ?? 5;
  const doc = (down.target as Node).ownerDocument ?? document;
  const win = doc.defaultView ?? window;
  let started = false;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return;
    if (!started) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < threshold) return;
      started = true;
      doc.body.addClass('buba-base-dragging');
      h.start(down);
    }
    e.preventDefault();
    h.move(e);
  };
  const finish = (e: PointerEvent | null) => {
    win.removeEventListener('pointermove', move, true);
    win.removeEventListener('pointerup', up, true);
    win.removeEventListener('pointercancel', cancel, true);
    win.removeEventListener('keydown', key, true);
    if (!started) return;
    doc.body.removeClass('buba-base-dragging');
    const swallow = (c: MouseEvent) => {
      c.stopPropagation();
      c.preventDefault();
    };
    win.addEventListener('click', swallow, true);
    win.setTimeout(() => win.removeEventListener('click', swallow, true), 0);
    h.end(e);
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId === down.pointerId) finish(e);
  };
  const cancel = (e: PointerEvent) => {
    if (e.pointerId === down.pointerId) finish(null);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    finish(null);
  };
  win.addEventListener('pointermove', move, true);
  win.addEventListener('pointerup', up, true);
  win.addEventListener('pointercancel', cancel, true);
  win.addEventListener('keydown', key, true);
}

/**
 * Items of `list` (its children matching `item`) can be dragged to a new place along an axis; `onDrop` gets the
 * old and the new index. With `handle`, only a press on the handle drags (on a phone the handle, `touch-action:
 * none`, is the only way); otherwise a mouse press anywhere on the item drags and a finger needs the handle.
 */
export function makeSortable(
  list: HTMLElement,
  opts: {
    item: string;
    handle?: string;
    axis?: 'x' | 'y';
    /** Headers pan under a finger. Their touch reorder handles are in the view settings. */
    touchPans?: boolean;
    canDrag?: () => boolean;
    acceptDrop?: (event: PointerEvent) => boolean;
    constrainDrop?: (from: number, to: number) => number;
    onDrop: (from: number, to: number) => void;
  },
): void {
  const axis = opts.axis ?? 'y';
  list.addEventListener('pointerdown', (down) => {
    if ((opts.touchPans && down.pointerType === 'touch') || opts.canDrag?.() === false) return;
    const target = down.target as HTMLElement;
    const onHandle = !!(opts.handle && target.closest(opts.handle));
    if (opts.handle && !onHandle && down.pointerType !== 'mouse') return;
    const el = target.closest<HTMLElement>(opts.item);
    if (!el || el.parentElement !== list) return;
    if (target.closest('input, .buba-base-no-drag')) return;
    const items = () => [...list.children].filter((c): c is HTMLElement => c.matches(opts.item));
    let from = -1;
    let others: HTMLElement[] = [];
    let to = -1;
    // The marker shares the row's stacking context, below its lifted plate. A body-level marker drew across
    // the dragged text even when its coordinates named the correct gap.
    const doc = list.ownerDocument;
    const line = (doc.win as Window & typeof window).createDiv();
    line.className = `buba-base-drop-line buba-base-sort-line is-${axis}`;
    const startPos = axis === 'y' ? down.clientY : down.clientX;
    let positioned = false;
    trackDrag(down, {
      start: () => {
        const all = items();
        from = all.indexOf(el);
        others = all.filter((x) => x !== el);
        el.addClass('is-sorting');
        list.addClass('is-sorting');
        line.hidden = true;
        positioned = doc.win.getComputedStyle(list).position === 'static';
        if (positioned) list.addClass('buba-sort-surface');
        list.appendChild(line);
      },
      move: (e) => {
        const pos = axis === 'y' ? e.clientY : e.clientX;
        el.setCssProps({ '--buba-base-drag-d': `${pos - startPos}px` });
        // Re-read after scrolling; the original row still reserves its slot while its copy follows the pointer.
        const mids = others.map((x) => {
          const r = x.getBoundingClientRect();
          return axis === 'y' ? r.top + r.height / 2 : r.left + r.width / 2;
        });
        const gap = dropIndex(mids, pos);
        to = opts.constrainDrop?.(from, gap) ?? gap;
        // The gap across the source row is not an insertion gap: a line there crossed its text.
        line.hidden = to === from || others.length === 0;
        if (line.hidden) return;
        const ref = others[to] ?? others[others.length - 1];
        if (!ref) return;
        const r = ref.getBoundingClientRect();
        // Between two items: half way across the gap, so the line stands between them and not on one of them.
        const prev = to > 0 ? others[to - 1]!.getBoundingClientRect() : null;
        const bounds = list.getBoundingClientRect();
        const x = list.scrollLeft - list.clientLeft - bounds.left;
        const y = list.scrollTop - list.clientTop - bounds.top;
        if (axis === 'y') {
          const at = !others[to] ? r.bottom : prev ? (prev.bottom + r.top) / 2 : r.top;
          line.setCssStyles({
            top: `${at - 1 + y}px`,
            left: `${r.left + x - 4}px`,
            width: `${r.width + 8}px`,
          });
        } else {
          const at = !others[to] ? r.right : prev ? (prev.right + r.left) / 2 : r.left;
          line.setCssStyles({
            left: `${at - 1 + x}px`,
            top: `${r.top + y - 4}px`,
            height: `${r.height + 8}px`,
          });
        }
      },
      end: (e) => {
        el.removeClass('is-sorting');
        list.removeClass('is-sorting');
        el.setCssProps({ '--buba-base-drag-d': '0px' });
        line.remove();
        if (positioned) list.removeClass('buba-sort-surface');
        if (e && to >= 0 && from >= 0 && to !== from && opts.acceptDrop?.(e) !== false) opts.onDrop(from, to);
      },
    });
  });
}

/** Whether two of the view's groups are one: a second level's group and a first level's may share a key. */
export function sameGroup(a: GroupData | null, b: GroupData | null): boolean {
  return a === b || (!!a && !!b && a.key === b.key && !a.sub === !b.sub);
}

/** A box on the screen, in the page's pixels. */
export interface Area {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The area a group of a list or table takes on the screen: the box round its drawn items — its header, its rows'
 * copies, its «New» line — that `ofGroup` says are its, cut to the band `clip` the view shows. A sorted view lights
 * it as a whole where a row carried goes, as Notion does: the sort sets the row's place there, so a line between two
 * rows would say a place it will not take (G02 review R4). `null` — none of its items is drawn there.
 */
export function groupArea(
  items: Iterable<HTMLElement>,
  ofGroup: (item: HTMLElement) => boolean,
  clip: { top: number; bottom: number },
): Area | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const item of items) {
    const r = item.getBoundingClientRect();
    if (r.height <= 0 || !ofGroup(item)) continue;
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  top = Math.max(top, clip.top);
  bottom = Math.min(bottom, clip.bottom);
  if (!(bottom > top) || !(right > left)) return null;
  return { left, top, width: right - left, height: bottom - top };
}
