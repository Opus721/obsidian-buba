//                                                                                                               
// swipes it down, and goes away when let go far or fast enough (`sheetCloses`), else comes back — as Obsidian's own
// sheets do (G31). One gesture for every sheet: the panels of the Bases (popover.ts) and Buba's windows on Obsidian's
// `Modal` (buba-modal.ts). No `obsidian` import: the gesture is `SheetPull` (touch-drag.ts), tested on its own.
import { SheetPull, sheetOffset, type SheetStep } from '../bases/ui/touch-drag.ts';

/** The top band of a sheet that counts as its grabber (`::before` of the sheet), px. */
export const GRABBER_PX = 28;
/** How long a sheet takes to come back, or to leave, after the finger lets go, ms (its CSS transitions). */
export const SETTLE_MS = 200;
export const LEAVE_MS = 120;

/**
 * Whether a touch on `target` is not the sheet's to drag: something between it and the sheet scrolls and is not at
 * its top (the swipe is that scroll), or drags things of its own (`touch-action: none`: a handle of a sortable row).
 */
export function scrolledOrOwn(target: Element, sheet: Element): boolean {
  for (let el: Element | null = target; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.touchAction === 'none') return true;
    if (el.scrollTop > 0 && /auto|scroll/.test(style.overflowY)) return true;
    if (el === sheet) break;
  }
  return false;
}

export interface SheetSwipeOpts {
  /** Closes what the sheet is: called once it has slid away. */
  close(): void;
  /** Hands the transform from the entrance animation to a swipe. */
  beforeSlide?(): void;
  /** The dim under it follows the pull: 1 — whole, 0 — gone, `null` — as it was. */
  fade?(k: number | null): void;
  /** Something else has the finger now (a row being dragged): the sheet stays. */
  busy?(): boolean;
}

/**
 * A swipe down on `sheet` follows the finger and the dim fades with it; let go far or fast enough the sheet slides
 * away (`is-leaving`) and closes, else it comes back (`is-settling`), as it does when a second finger comes or the
 * touch is cancelled (`SheetPull`). While pulled it has `is-swiping` and stands `--buba-base-sheet-y` lower. Obsidian's
 * own swipes (sidebars) keep off the sheet (`data-ignore-swipe`). Text being selected in a field keeps the touch the
 * field's.
 */
export function swipeSheetAway(sheet: HTMLElement, opts: SheetSwipeOpts): void {
  sheet.dataset.ignoreSwipe = 'true';
  const pull = new SheetPull();
  let target: Element | null = null;
  const place = (y: number) => sheet.setCssProps({ '--buba-base-sheet-y': `${y}px` });
  const settle = (cls: string, ms: number, then: () => void) => {
    sheet.removeClass('is-swiping');
    sheet.addClass(cls);
    sheet.win.setTimeout(() => {
      sheet.removeClass(cls);
      then();
    }, ms);
  };
  const apply = (step: SheetStep) => {
    if (!step) return;
    opts.beforeSlide?.();
    if (step === 'close') {
      place(sheet.offsetHeight);
      opts.fade?.(0);
      settle('is-leaving', LEAVE_MS, () => opts.close());
    } else if (step === 'back') {
      place(0);
      opts.fade?.(null);
      settle('is-settling', SETTLE_MS, () => undefined);
    } else {
      sheet.addClass('is-swiping');
      const h = sheet.offsetHeight;
      const y = sheetOffset(step.pull, h);
      place(y);
      opts.fade?.(h > 0 ? 1 - y / h : 1);
    }
  };
  const own = () => {
    const sel = sheet.win.getSelection();
    return !!opts.busy?.() || (!!sel && !sel.isCollapsed) || (!!target && scrolledOrOwn(target, sheet));
  };
  sheet.addEventListener(
    'touchstart',
    (e) => {
      const touch = e.changedTouches[0];
      if (!touch || sheet.hasClass('is-leaving')) return;
      target = e.target as Element;
      const top = sheet.getBoundingClientRect().top;
      const grabber = touch.clientY - top <= GRABBER_PX;
      apply(
        pull.down(
          touch.identifier,
          touch.clientX,
          touch.clientY,
          performance.now(),
          grabber,
          e.touches.length,
        ),
      );
    },
    { passive: true },
  );
  sheet.addEventListener(
    'touchmove',
    (e) => {
      for (const touch of Array.from(e.changedTouches)) {
        const step = pull.move(
          touch.identifier,
          touch.clientX,
          touch.clientY,
          performance.now(),
          e.touches.length,
          own,
        );
        if (step && step !== 'back' && e.cancelable) e.preventDefault();
        apply(step);
      }
    },
    { passive: false },
  );
  sheet.addEventListener('touchend', (e) => {
    for (const touch of Array.from(e.changedTouches))
      apply(pull.up(touch.identifier, performance.now(), sheet.offsetHeight));
  });
  sheet.addEventListener('touchcancel', () => apply(pull.cancel()));
}
