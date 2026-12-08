//                                                                                                                    
//                                                                                                                       
//                                                                                                               
// scroll), the touch is cancelled, the list scrolls, or a moment after the finger lifts — kept that long, so the frame
// before the page opens still shows what was pressed. A press on a part with its own tap (a checkbox, a value, an
//                                                                                                        

/** The class of the pressed item; its fill is the item's own rule (rows-touch.css, touch-drag.css, …). */
export const PRESSED = 'is-pressed';
/** A finger moved farther than this from where it came down: a scroll, not a tap. */
export const PRESS_MOVE_PX = 10;
/*                                                                                                              */
export const PRESS_KEEP_MS = 400;

interface Point {
  clientX: number;
  clientY: number;
}
interface TouchLike {
  target: unknown;
  touches?: ArrayLike<Point>;
}
interface Closest {
  closest(selector: string): Element | null;
}

/** The timers the fill keeps its lift by: the window of the list. */
export interface PressTimers {
  setTimeout(fn: () => void, ms?: number): number;
  clearTimeout(id: number): void;
}

/**
 * Lights `item` under a finger's press inside `root`; `skip` — parts of an item with their own tap. Returns the
 * undo: the listeners go, a fill on goes. Set keepMs to zero to release with the finger (Bases).
 * A surface can also signal that its own gesture recognizer has discarded the press.
 */
export function pressFill(
  root: HTMLElement,
  item: string,
  skip: string,
  timers: PressTimers,
  keepMs = PRESS_KEEP_MS,
  cancelOn: readonly string[] = [],
): () => void {
  let lit: HTMLElement | null = null;
  let x = 0;
  let y = 0;
  let timer = 0;
  const clear = (): void => {
    if (timer) timers.clearTimeout(timer);
    timer = 0;
    lit?.removeClass(PRESSED);
    lit = null;
  };
  const start = (e: Event): void => {
    clear();
    const touch = e as unknown as TouchLike;
    const points = touch.touches;
    if (points && points.length !== 1) return;
    const at = touch.target as Partial<Closest> | null;
    if (typeof at?.closest !== 'function') return;
    const el = at.closest(item) as HTMLElement | null;
    if (!el || !root.contains(el)) return;
    const own = at.closest(skip);
    if (own && el.contains(own)) return;
    lit = el;
    x = points?.[0]?.clientX ?? 0;
    y = points?.[0]?.clientY ?? 0;
    el.addClass(PRESSED);
  };
  const move = (e: Event): void => {
    if (!lit) return;
    const p = (e as unknown as TouchLike).touches?.[0];
    if (!p || Math.abs(p.clientX - x) > PRESS_MOVE_PX || Math.abs(p.clientY - y) > PRESS_MOVE_PX) clear();
  };
  const end = (): void => {
    if (!lit) return;
    if (!keepMs) return clear();
    if (timer) timers.clearTimeout(timer);
    timer = timers.setTimeout(clear, keepMs);
  };
  const passive = { passive: true, capture: true } as const;
  root.addEventListener('touchstart', start, passive);
  root.addEventListener('touchmove', move, passive);
  root.addEventListener('touchend', end, passive);
  root.addEventListener('touchcancel', clear, passive);
  root.addEventListener('scroll', clear, passive);
  for (const type of cancelOn) root.addEventListener(type, clear, passive);
  return () => {
    root.removeEventListener('touchstart', start, passive);
    root.removeEventListener('touchmove', move, passive);
    root.removeEventListener('touchend', end, passive);
    root.removeEventListener('touchcancel', clear, passive);
    root.removeEventListener('scroll', clear, passive);
    for (const type of cancelOn) root.removeEventListener(type, clear, passive);
    clear();
  };
}
