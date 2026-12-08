// Touch drags on a phone (stage 7, G30a and G31), as Notion's and Obsidian's phone apps do them.
// A board card: a long press lifts it, then the finger drags it to another column, lane or place; a release
// without a move opens its menu (where «Move to…» stays); a short tap still opens the row; a finger that moves
// before the lift scrolls the board, as before. Near the board's edges the board scrolls under the card.
// A sheet (popover.ts on a phone): a swipe down with its content scrolled to the top follows the finger and,
// far or fast enough, closes it — Obsidian's own sheets do the same (`menu-grabber`, Obsidian 1.14).
//                                                                                                         
// feeds them the touch events of an element. No `obsidian` import.
import { SWIPE_EDGE_PX } from '../../../core/bases/swipe.ts';
import { LONG_PRESS_MS, MOVE_SLOP_PX } from '../../../core/gestures/long-press.ts';

/** Hold time without movement that lifts a card, ms: a long press, as the card's menu had it. */
export const LIFT_MS = LONG_PRESS_MS;
/** Movement of a lifted card's finger that starts the drag, px; less is a release that opens the menu. */
export const DRAG_SLOP_PX = 6;
/** The band along the scroller's edges where a dragged card scrolls it, px. */
export const EDGE_PX = 48;
/** The fastest scroll at an edge, px per frame. */
export const EDGE_SPEED = 16;
/** The gap at the bottom of a card's slot, px (view.css `.buba-base-card-slot`). */
export const SLOT_GAP_PX = 8;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * How far to scroll the scroller `box` in a frame for a dragged point at `x`, `y`: inside the band along an edge,
 * faster the deeper in (past the edge, at full speed); elsewhere not at all.
 */
export function edgeScroll(
  x: number,
  y: number,
  box: Box,
  edge = EDGE_PX,
  speed = EDGE_SPEED,
): { x: number; y: number } {
  const along = (p: number, lo: number, hi: number): number => {
    const band = Math.min(edge, (hi - lo) / 2);
    if (band <= 0) return 0;
    if (p < lo + band) return -Math.ceil(speed * Math.min(1, (lo + band - p) / band));
    if (p > hi - band) return Math.ceil(speed * Math.min(1, (p - (hi - band)) / band));
    return 0;
  };
  return { x: along(x, box.left, box.right), y: along(y, box.top, box.bottom) };
}

/** A finger carrying a card vertically may already be beside an edge when it lifts the card.
 * Only scroll sideways once the finger has actually travelled toward that edge. */
export function cardEdgeScroll(
  x: number,
  y: number,
  box: Box,
  touchStartX?: number,
): { x: number; y: number } {
  const step = edgeScroll(x, y, box);
  if (touchStartX !== undefined && Math.sign(step.x) * (x - touchStartX) <= DRAG_SLOP_PX) step.x = 0;
  return step;
}

/** How far from a column a point still aims at it, px: the gap between columns, a scrollbar at the edge. */
export const AIM_REACH_PX = 40;

/**
 * The box a point aims at: the one it is in, else the nearest within `reach` — a finger at the screen's edge is over
 * the board's scrollbar or the gap between two columns, not over a column. -1: none near.
 */
export function aimAt(x: number, y: number, boxes: readonly (Box | null)[], reach = AIM_REACH_PX): number {
  let best = -1;
  let bestD = Infinity;
  boxes.forEach((b, i) => {
    if (!b) return;
    const dx = Math.max(b.left - x, 0, x - b.right);
    const dy = Math.max(b.top - y, 0, y - b.bottom);
    const d = Math.hypot(dx, dy);
    if (d <= reach && d < bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}

/**
 * The column a point aims at when it is over none (`aimAt`): the gap between columns, the scrollbar, or — a finger
 * only — off the board. Only the columns' parts seen in `view` below `top` (the sticky column heads' bottom) count,
 * and the point is taken into that part: a lane scrolled under the heads takes no card. A mouse let go off the board
 * cancels the drag, as it always did. -1: none.
 */
export function aimAside(
  x: number,
  y: number,
  boxes: readonly Box[],
  view: Box,
  top: number,
  touch: boolean,
  reach = AIM_REACH_PX,
): number {
  const outside = x < view.left || x > view.right || y < view.top || y > view.bottom;
  if (outside && !touch) return -1;
  const floor = Math.max(top, view.top);
  const seen = boxes.map((b) =>
    b.bottom <= floor || b.top >= view.bottom || b.right <= view.left || b.left >= view.right
      ? null
      : {
          left: b.left,
          right: b.right,
          top: Math.max(b.top, floor),
          bottom: Math.min(b.bottom, view.bottom),
        },
  );
  const cx = Math.min(Math.max(x, view.left), view.right);
  const cy = Math.min(Math.max(y, floor), view.bottom);
  return aimAt(cx, cy, seen, reach);
}

/**
 * Where a card dropped at height `y` goes among the slots of a column (top to bottom, the dragged card's own left
 * out): the index of the slot it goes above — above a slot while above its card's middle — or -1, the end.
 */
export function dropBefore(
  y: number,
  slots: readonly { top: number; height: number }[],
  gap = SLOT_GAP_PX,
): number {
  return slots.findIndex((s) => y < s.top + (s.height - gap) / 2);
}

/** What a finger's move did: `wait` — nothing yet, `scroll` — it is the board's, `start` / `drag` — the card's. */
export type LiftMove = 'wait' | 'scroll' | 'start' | 'drag' | 'none';
/** How a touch ended: `tap` opens the row, `menu` its menu, `drop` puts the card down, `none` nothing. */
export type LiftEnd = 'tap' | 'menu' | 'drop' | 'none';

type LiftState = 'idle' | 'pressing' | 'lifted' | 'dragging' | 'dead';

/** A touch this soon after the board scrolled stops a fling: it is the scroll's, not a press on a card, ms. */
export const FLING_STOP_MS = 120;

/** A touch of a finger, not of an iPad's pencil (`touchType`, WebKit): the pencil drags by its pointer events. */
export function isFinger(touch: { touchType?: string }): boolean {
  return touch.touchType !== 'stylus';
}

/**
 * One finger on a card: pressing, then lifted by a hold of `LIFT_MS` within `MOVE_SLOP_PX`, then dragging once it
 * moved `DRAG_SLOP_PX`. A move before the lift gives the touch to the scroll; a second finger ends it.
 */
export class TouchLift {
  readonly #pressSlop: number;

  constructor(pressSlop = MOVE_SLOP_PX) {
    this.#pressSlop = pressSlop;
  }
  #state: LiftState = 'idle';
  #x = 0;
  #y = 0;
  #t = 0;

  get state(): LiftState {
    return this.#state;
  }

  /** The finger is down and the gesture is the card's or may still be. */
  get active(): boolean {
    return this.#state === 'pressing' || this.#state === 'lifted' || this.#state === 'dragging';
  }

  /** The card is up: the page under the finger must not scroll. */
  get holding(): boolean {
    return this.#state === 'lifted' || this.#state === 'dragging';
  }

  /** A finger came down; `scrolledAt` — when the board last scrolled: a touch that stops a fling lifts nothing. */
  start(x: number, y: number, t: number, scrolledAt = -Infinity): void {
    this.#state = t - scrolledAt < FLING_STOP_MS ? 'dead' : 'pressing';
    this.#x = x;
    this.#y = y;
    this.#t = t;
  }

  /** Timer deadline: whether the card lifts now; true once per touch. */
  due(t: number): boolean {
    if (this.#state !== 'pressing' || t - this.#t < LIFT_MS) return false;
    this.#state = 'lifted';
    return true;
  }

  move(x: number, y: number): LiftMove {
    const far = (slop: number) => Math.hypot(x - this.#x, y - this.#y) > slop;
    switch (this.#state) {
      case 'pressing':
        if (!far(this.#pressSlop)) return 'wait';
        this.#state = 'dead';
        return 'scroll';
      case 'lifted':
        if (!far(DRAG_SLOP_PX)) return 'wait';
        this.#state = 'dragging';
        return 'start';
      case 'dragging':
        return 'drag';
      default:
        return 'none';
    }
  }

  /** The board scrolled under a pressing finger: the touch is the scroll's. True when that ended the press. */
  scrolled(): boolean {
    if (this.#state !== 'pressing') return false;
    this.#state = 'dead';
    return true;
  }

  end(t: number): LiftEnd {
    const s = this.#state;
    this.#state = 'idle';
    if (s === 'dragging') return 'drop';
    if (s === 'lifted') return 'menu';
    if (s === 'pressing' && t - this.#t < LIFT_MS) return 'tap';
    return 'none';
  }

  /** The browser cancelled the touch, or a second finger came: nothing happens. */
  cancel(): void {
    this.#state = 'idle';
  }
}

/** A lifted card's drag: `start` at the first move with the press point, then each move, `end` always once. */
export interface TouchDragSession {
  start(x: number, y: number): void;
  move(x: number, y: number): void;
  end(drop: boolean): void;
}

export interface TouchDragHost {
  /** The board's concurrent card menu must also relinquish a pending hold when native panning wins. */
  cancelHoldForPan?: () => void;
  pressSlop?: number;
  /** The item a touch on `target` would lift, or `null`: nothing to drag there (a locked base, a field, a link). */
  itemAt(target: Element, clientX: number): HTMLElement | null;
  /** The item is lifted: its drag, or `null` when it cannot move now (its menu opens at once then). */
  lift(item: HTMLElement): TouchDragSession | null;
  /** A lifted item was released without a move: its menu. */
  menu(item: HTMLElement, x: number, y: number): void;
}

/** Class of a lifted card, until it is dragged or released (touch-drag.css). */
const LIFTED = 'buba-touch-lifted';

/**
 * The finger drags items of `root` (board-layout.ts: cards). One finger at a time. Touch events go to the element
 * the touch began on; when a virtual list redraws, that element may leave the page and its events no longer
 * reach `root` (MDN, `Touch.target`), so the touch is followed on its target too, each event taken once. `root`
 * listens to `touchmove` actively from the start: WebKit lets a page stop scrolling only where such a listener
 * was in place when the touch began.
 */
export class TouchDrag {
  readonly #lift: TouchLift;
  readonly #host: TouchDragHost;
  #item: HTMLElement | null = null;
  #session: TouchDragSession | null = null;
  #touch = -1;
  #x = 0;
  #y = 0;
  #timer = 0;
  #win: Window | null = null;
  #target: EventTarget | null = null;
  #seen: Event | null = null;
  /** When `scroller` last scrolled. */
  #scrolledAt = -Infinity;

  /**
   * `scroller` — what the board scrolls in: its scroll takes a pressing finger's touch (the board moved under it), and
   * a touch that stops its fling lifts nothing.
   */
  constructor(root: HTMLElement, host: TouchDragHost, scroller?: EventTarget) {
    this.#host = host;
    this.#lift = new TouchLift(host.pressSlop);
    if (host.cancelHoldForPan) {
      // Before native touch slop is crossed, a WebView can report several pointermove
      // samples without a single touchmove. They can disqualify a hold, never start a drag.
      root.addEventListener(
        'pointermove',
        (event) => {
          if (
            this.#lift.state === 'pressing' &&
            event.pointerType === 'touch' &&
            event.isPrimary &&
            this.#lift.move(event.clientX, event.clientY) === 'scroll'
          )
            this.#giveToPan();
        },
        { capture: true, passive: true },
      );
      root.addEventListener(
        'pointercancel',
        (event) => {
          if (event.pointerType === 'touch' && !this.#lift.holding) this.#giveToPan();
        },
        { passive: true },
      );
    }
    scroller?.addEventListener(
      'scroll',
      () => {
        this.#scrolledAt = performance.now();
        if (this.#lift.scrolled()) this.#giveToPan();
      },
      { capture: true, passive: true },
    );
    root.addEventListener('touchstart', (e) => this.#down(e), { passive: true });
    root.addEventListener('touchmove', this.#onMove, { passive: false });
    root.addEventListener('touchend', this.#onEnd, { passive: false });
    root.addEventListener('touchcancel', this.#onCancel);
  }

  /** The finger is on `item` and may still lift it: its long-press menu waits for the release. */
  holds(item: HTMLElement): boolean {
    return this.#lift.active && !!this.#item && (this.#item === item || item.contains(this.#item));
  }

  /** Ends a touch in progress without a drop: the view is going away. */
  stop(): void {
    this.#finish(null);
  }

  #down(e: TouchEvent): void {
    // A recycled card can lose its final touch event before our timer fires.
    if (this.#item && !this.#item.isConnected) this.#finish(null);
    if (this.#lift.active) {
      // A second finger: neither a drag nor a menu.
      this.#finish(null);
      return;
    }
    const touch = e.changedTouches[0];
    if (e.touches.length !== 1 || !touch || !isFinger(touch)) return;
    // A touch at the left edge is Obsidian's: it opens the left sidebar (as on a list row, swipe.ts).
    if (touch.clientX < SWIPE_EDGE_PX) return;
    const item = this.#host.itemAt(e.target as Element, touch.clientX);
    if (!item) return;
    const at = performance.now();
    this.#lift.start(touch.clientX, touch.clientY, at, this.#scrolledAt);
    if (!this.#lift.active) return;
    this.#item = item;
    this.#touch = touch.identifier;
    this.#x = touch.clientX;
    this.#y = touch.clientY;
    // Obsidian's own swipe (a sidebar) keeps off a touch on a card: it may lift the card (swipe.ts does so for rows).
    item.dataset.ignoreSwipe = 'true';
    this.#target = e.target;
    this.#target?.addEventListener('touchmove', this.#onMove as EventListener, { passive: false });
    this.#target?.addEventListener('touchend', this.#onEnd as EventListener, { passive: false });
    this.#target?.addEventListener('touchcancel', this.#onCancel);
    this.#win = item.win;
    const resting = this.#host.cancelHoldForPan && item.getBoundingClientRect();
    this.#timer = this.#win.setTimeout(() => {
      this.#timer = 0;
      // As the row menus' timer (row-menus.ts): the time is up even if the page's clock lags a little.
      if (!item.isConnected) return this.#finish(null);
      if (resting) {
        // An auto-height board moves with its enclosing note, outside the board's scroll listener.
        const now = item.getBoundingClientRect();
        if (Math.abs(now.top - resting.top) > 1 || Math.abs(now.left - resting.left) > 1)
          return this.#giveToPan();
      }
      if (!this.#lift.due(Math.max(performance.now(), at + LIFT_MS + 1))) return;
      this.#session = this.#host.lift(item);
      if (!this.#session) {
        this.#finish(null);
        this.#host.menu(item, this.#x, this.#y);
        return;
      }
      item.addClass(LIFTED);
    }, LIFT_MS);
  }

  #giveToPan(): void {
    this.#host.cancelHoldForPan?.();
    this.#finish(null);
  }

  #once(e: Event): boolean {
    if (this.#seen === e) return false;
    this.#seen = e;
    return true;
  }

  #own(e: TouchEvent): Touch | null {
    for (const t of Array.from(e.changedTouches)) if (t.identifier === this.#touch) return t;
    return null;
  }

  readonly #onMove = (e: TouchEvent): void => {
    if (!this.#lift.active || !this.#once(e)) return;
    if (e.touches.length > 1) return this.#finish(null);
    const touch = this.#own(e);
    if (!touch) return;
    const step = this.#lift.move(touch.clientX, touch.clientY);
    if (step === 'scroll') return this.#giveToPan();
    if (this.#lift.holding && e.cancelable) e.preventDefault();
    if (step === 'start') {
      this.#item?.removeClass(LIFTED);
      this.#session?.start(this.#x, this.#y);
    }
    if (step === 'start' || step === 'drag') this.#session?.move(touch.clientX, touch.clientY);
  };

  readonly #onEnd = (e: TouchEvent): void => {
    if (!this.#lift.active || !this.#once(e)) return;
    const touch = this.#own(e);
    if (!touch) return;
    const item = this.#item;
    const held = this.#lift.holding;
    const end = this.#lift.end(performance.now());
    // A lifted card's release is no click on it: the row does not open under the menu or the dropped card.
    if (held && e.cancelable) e.preventDefault();
    this.#finish(end);
    if (end === 'menu' && item) this.#host.menu(item, touch.clientX, touch.clientY);
  };

  readonly #onCancel = (e: Event): void => {
    if (!this.#once(e)) return;
    this.#finish(null);
  };

  /** Clears the touch; `drop` puts a dragged card down, anything else puts it back. */
  #finish(end: LiftEnd | null): void {
    if (this.#timer) this.#win?.clearTimeout(this.#timer);
    this.#timer = 0;
    if (this.#lift.active) this.#lift.cancel();
    this.#target?.removeEventListener('touchmove', this.#onMove as EventListener);
    this.#target?.removeEventListener('touchend', this.#onEnd as EventListener);
    this.#target?.removeEventListener('touchcancel', this.#onCancel);
    this.#target = null;
    if (this.#item) delete this.#item.dataset.ignoreSwipe;
    this.#item?.removeClass(LIFTED);
    this.#item = null;
    this.#touch = -1;
    const session = this.#session;
    this.#session = null;
    session?.end(end === 'drop');
  }
}

// ---------- a sheet swiped down ----------

/** Movement before a sheet's gesture is decided, px. */
export const SHEET_DECIDE_PX = 4;
/** Off the grabber, a finger that rests longer than this before it moves does not drag the sheet (Obsidian's). */
export const SHEET_DECIDE_MS = 200;

/**
 * Whether a finger moved by `dx`, `dy`, `ms` after it touched the sheet, drags it down: undecided (`null`) until it
 * moved `SHEET_DECIDE_PX`; then only straight down, with nothing under the finger scrolled (`scrolled`: the content
 * could scroll up — the swipe is its scroll), and soon after the touch unless it began on the grabber.
 */
export function sheetSwipe(
  dx: number,
  dy: number,
  ms: number,
  scrolled: boolean,
  grabber: boolean,
): boolean | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < SHEET_DECIDE_PX) return null;
  if (scrolled || (!grabber && ms > SHEET_DECIDE_MS)) return false;
  return dy > 0 && dy > Math.abs(dx);
}

/** Where the sheet stands for a finger `dy` below where it touched: with the finger, never above its place. */
export function sheetOffset(dy: number, height: number): number {
  return Math.min(Math.max(dy, 0), Math.max(height, 0));
}

/** The finger's speed down, px per ms, smoothed as Obsidian's (0.8 of the last speed, 0.2 of the new step). */
export function sheetVelocity(last: number, step: number, ms: number): number {
  return ms > 0 ? 0.8 * last + (0.2 * step) / ms : last;
}

/** A finger still this long before it lets go has no speed left: a slow pull that stopped is no flick, ms. */
export const SHEET_REST_MS = 100;

/**
 * A release closes the sheet when the finger, carried on by its speed for a second, passes half of it; `restMs` —
 * how long the finger stood still before the release (a resting finger sends no moves, so its speed is stale).
 */
export function sheetCloses(dy: number, velocity: number, height: number, restMs = 0): boolean {
  return dy + (restMs > SHEET_REST_MS ? 0 : 1000 * velocity) >= height / 2;
}

/** What a sheet does after a touch event: stays (`null`), stands `pull` px down, comes back, or closes. */
export type SheetStep = { pull: number } | 'back' | 'close' | null;

/**
 * One finger on a sheet: undecided, then pulling it down (`sheetSwipe`) or leaving the touch to the content. A second
 * finger or a cancelled touch during a pull brings the sheet back; a release closes it or brings it back
 * (`sheetCloses`). `own` — the touch is not the sheet's (its content scrolled, a handle, selected text), asked once.
 */
export class SheetPull {
  #start: { x: number; y: number; t: number; id: number; grabber: boolean } | null = null;
  #on: boolean | null = null;
  #dy = 0;
  #speed = 0;
  #lastY = 0;
  #lastT = 0;

  get pulling(): boolean {
    return this.#on === true;
  }

  /** A finger came down; `fingers` — how many are down now. A pull in progress comes back. */
  down(id: number, x: number, y: number, t: number, grabber: boolean, fingers: number): SheetStep {
    const back = this.#reset();
    if (fingers === 1) {
      this.#start = { x, y, t, id, grabber };
      this.#lastY = y;
      this.#lastT = t;
    }
    return back;
  }

  move(id: number, x: number, y: number, t: number, fingers: number, own: () => boolean): SheetStep {
    const s = this.#start;
    if (!s || this.#on === false || id !== s.id) return null;
    if (fingers > 1) {
      const back = this.#reset();
      this.#on = false;
      return back;
    }
    if (this.#on === null) {
      this.#on = sheetSwipe(x - s.x, y - s.y, t - s.t, own(), s.grabber);
      if (!this.#on) return null;
    }
    this.#speed = sheetVelocity(this.#speed, y - this.#lastY, t - this.#lastT);
    this.#lastY = y;
    this.#lastT = t;
    this.#dy = y - s.y;
    return { pull: this.#dy };
  }

  /** The finger `id` lifted; `height` — the sheet's. */
  up(id: number, t: number, height: number): SheetStep {
    if (!this.#start || id !== this.#start.id) return null;
    const on = this.#on === true;
    const close = on && sheetCloses(this.#dy, this.#speed, height, t - this.#lastT);
    this.#reset();
    return !on ? null : close ? 'close' : 'back';
  }

  /** The browser cancelled the touch. */
  cancel(): SheetStep {
    return this.#reset();
  }

  #reset(): SheetStep {
    const was = this.#on === true;
    this.#start = null;
    this.#on = null;
    this.#dy = 0;
    this.#speed = 0;
    return was ? 'back' : null;
  }
}
