import { sidebarEdge } from '../../../core/bases/swipe.ts';
import { isA } from '../../dom.ts';

const TAP_SLOP = 5;
const LANDING = 10;
const SAMPLE_MS = 100;
const FRICTION_MS = 220;
const ONSET_MS = 80;
const OWN_TOUCH =
  'input:not([type="checkbox"]), textarea, select, [contenteditable="true"], .buba-base-grip, .buba-base-resize, .buba-base-drag-handle';
type Axis = 'x' | 'y';
type Point = { clientX: number; clientY: number };

/** The first few pixels of landing can point in the opposite direction from the actual push. Measure its
 * departure from that small region, using distance rather than time. A short stroke can resolve on release, when its direction is final. */
function direction(
  dx: number,
  dy: number,
  landing: { x: number; y: number } | null,
  releasing: boolean,
): Axis | null {
  const extent = Math.max(Math.abs(dx), Math.abs(dy));
  if (extent < TAP_SLOP) return null;
  if (releasing) return Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
  if (!landing) return null;
  const x = Math.abs(dx - landing.x),
    y = Math.abs(dy - landing.y);
  if (Math.max(x, y) < LANDING) return null;
  return x === y ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : x > y ? 'x' : 'y';
}

/** One controller owns one-finger panning on the standalone view. CSS reserves pinch for WebKit, and mouse,
 * wheel and keyboard keep their platform handlers. Only the selected native scroll offset is ever written. */
export function oneFingerPan(scroller: HTMLElement, phone: boolean) {
  const win = scroller.win;
  let start: { id: number; x: number; y: number; target: Element } | null = null;
  let landing: { x: number; y: number } | null = null;
  let axis: Axis | null = null;
  let xOwner = scroller;
  let origin = 0;
  let previous = { x: 0, y: 0, time: 0 };
  let onset = { distance: 0, at: 0 };
  let lastDelta = 0;
  let kinetic = false;
  let frame = 0;
  let samples: { position: number; time: number }[] = [];
  let swiped = false;

  function halt(): void {
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
    kinetic = false;
  }

  function reset(): void {
    if (start && scroller.hasPointerCapture?.(start.id)) scroller.releasePointerCapture(start.id);
    start = null;
    landing = null;
    axis = null;
    samples = [];
  }

  function down(e: PointerEvent): void {
    halt();
    reset();
    swiped = false;
    onset.distance = 0;
    if (e.pointerType !== 'touch' || !e.isPrimary || !isA(e.target, Element)) return;
    if (phone && sidebarEdge(e.clientX, win.innerWidth)) return;
    if (e.target.closest('.buba-base-scroll') !== scroller || e.target.closest(OWN_TOUCH)) return;
    const strip = e.target.closest<HTMLElement>('.buba-base-cell .buba-base-pills, .buba-base-rel-props');
    xOwner = strip && strip.scrollWidth > strip.clientWidth ? strip : scroller;
    previous = { x: 0, y: 0, time: e.timeStamp };
    start = { id: e.pointerId, x: e.clientX, y: e.clientY, target: e.target };
  }

  function recognize(point: Point, time: number, now: number, releasing = false): void {
    if (!start || axis) return;
    if (start.target.closest('.buba-touch-lifted') || scroller.hasClass('buba-touch-carrying'))
      return reset();
    const dx = point.clientX - start.x,
      dy = point.clientY - start.y;
    const extent = Math.max(Math.abs(dx), Math.abs(dy));
    if (!landing && extent >= LANDING) landing = { x: (dx * LANDING) / extent, y: (dy * LANDING) / extent };
    axis = direction(dx, dy, landing, releasing);
    if (!axis) {
      previous = { x: dx, y: dy, time };
      return;
    }
    const owner = axis === 'x' ? xOwner : scroller;
    const position = axis === 'x' ? owner.scrollLeft : owner.scrollTop;
    const along = axis === 'x' ? dx : dy;
    const afterLanding = along - (landing?.[axis] ?? 0);
    const step = along - previous[axis];
    // Paint the last ordinary step, or the real overrun of a sparse sample. Only the accumulated
    // distance before that step is spread over the onset window.
    const firstStep =
      Math.sign(afterLanding) *
      Math.max(Math.abs(afterLanding) - LANDING, Math.min(Math.abs(step), TAP_SLOP));
    origin = position;
    onset = {
      distance: win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : along - firstStep,
      at: now,
    };
    const fraction = step ? Math.min(1, Math.abs(firstStep / step)) : 0;
    samples = [{ position: position - onset.distance, time: time - fraction * (time - previous.time) }];
    swiped = true;
  }

  function remainder(now: number): number {
    return onset.distance * Math.max(0, 1 - Math.max(0, now - onset.at) / ONSET_MS);
  }

  function paint(now: number): void {
    if (!axis) return;
    const owner = axis === 'x' ? xOwner : scroller;
    const prop = axis === 'x' ? 'scrollLeft' : 'scrollTop';
    const next = origin - lastDelta + remainder(now);
    if (owner[prop] !== next) owner[prop] = next;
    if (Math.abs(owner[prop] - next) >= 1) {
      // At an edge the unspent landing distance cannot move the content. A reversal starts here.
      onset.distance = 0;
      origin = owner[prop] + lastDelta;
      samples = [];
    }
  }

  function advance(point: Point, time: number, now: number): void {
    if (!start || !axis) return;
    lastDelta = axis === 'x' ? point.clientX - start.x : point.clientY - start.y;
    paint(now);
    const position = axis === 'x' ? xOwner.scrollLeft : scroller.scrollTop;
    // Only actual pointer movement contributes to release velocity, never the onset easing.
    samples.push({ time, position: position - remainder(now) });
    while (samples.length > 1 && samples[0]!.time < time - SAMPLE_MS) samples.shift();
  }

  function finishOnset(): void {
    frame = 0;
    const now = win.performance.now();
    if (!start || !axis) return;
    paint(now);
    if (remainder(now)) frame = win.requestAnimationFrame(finishOnset);
  }

  function move(e: PointerEvent): void {
    if (!start || e.pointerId !== start.id) return;
    const now = win.performance.now();
    if (!axis) {
      for (const point of e.getCoalescedEvents?.() ?? []) recognize(point, point.timeStamp, now);
      recognize(e, e.timeStamp, now);
      if (axis && start && scroller.isConnected) scroller.setPointerCapture?.(e.pointerId);
    }
    advance(e, e.timeStamp, now);
    if (axis && !frame && remainder(now)) frame = win.requestAnimationFrame(finishOnset);
  }

  function up(e: PointerEvent): void {
    if (!start || e.pointerId !== start.id) return;
    halt();
    const now = win.performance.now();
    let shortRelease = false;
    if (!axis) {
      const dx = e.clientX - start.x,
        dy = e.clientY - start.y;
      // A release has always used the total direction for a gesture still undecided at pointerup.
      recognize(e, e.timeStamp, now, true);
      shortRelease = !!axis && direction(dx, dy, landing, false) === null;
      if (shortRelease) onset = { distance: axis === 'x' ? dx : dy, at: now };
    }
    advance(e, e.timeStamp, now);
    const selected = axis;
    const owner = selected === 'x' ? xOwner : scroller;
    const first = samples[0],
      last = samples[samples.length - 1];
    const pending = -remainder(now);
    const settleMs = Math.max(1, ONSET_MS - (now - onset.at));
    reset();
    if (!selected) return;
    const prop = selected === 'x' ? 'scrollLeft' : 'scrollTop';
    const from = owner[prop];
    if (win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      if (pending) owner[prop] = from + pending;
      return;
    }
    const velocity =
      first && last && first !== last
        ? (last.position - first.position) / Math.max(1, e.timeStamp - first.time)
        : 0;
    kinetic = !shortRelease && Math.abs(velocity) >= 0.12;
    const distance = kinetic ? Math.max(-4, Math.min(4, velocity)) * FRICTION_MS : 0;
    if (!distance && !pending) return;
    const coast = (stamp: number): void => {
      frame = 0;
      if (!owner.isConnected) return;
      const elapsed = Math.max(0, stamp - now);
      const remaining = distance * Math.exp(-elapsed / FRICTION_MS);
      const next = from + pending * Math.min(1, elapsed / settleMs) + distance - remaining;
      if (owner[prop] !== next) owner[prop] = next;
      const moving = (pending && elapsed < settleMs) || Math.abs(remaining) > 0.5;
      if (moving && Math.abs(owner[prop] - next) < 1) frame = win.requestAnimationFrame(coast);
    };
    frame = win.requestAnimationFrame(coast);
  }

  function touch(e: TouchEvent): void {
    if (e.touches.length > 1) {
      reset();
      swiped = false;
      return;
    }
    // Do not veto native pinch or a tap. WebKit can still synthesize a click after a pointer drag.
    if (e.type !== 'touchstart' && swiped && e.cancelable) e.preventDefault();
  }
  function click(e: MouseEvent): void {
    if (swiped && e.detail && e.button === 0) {
      swiped = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }
  scroller.addEventListener('pointerdown', down, { passive: true });
  scroller.addEventListener('pointermove', move, { passive: true });
  scroller.addEventListener('pointerup', up, { passive: true });
  scroller.addEventListener('pointercancel', reset, { passive: true });
  scroller.addEventListener('touchstart', touch, { passive: true });
  scroller.addEventListener('touchmove', touch, { passive: false });
  scroller.addEventListener('touchend', touch, { passive: false });
  scroller.addEventListener('click', click, true);
  scroller.addEventListener('wheel', halt, { passive: true });
  scroller.addEventListener('keydown', halt);
  return {
    coasting: () => !!frame && kinetic,
    destroy(): void {
      halt();
      reset();
      scroller.removeEventListener('pointerdown', down);
      scroller.removeEventListener('pointermove', move);
      scroller.removeEventListener('pointerup', up);
      scroller.removeEventListener('pointercancel', reset);
      scroller.removeEventListener('touchstart', touch);
      scroller.removeEventListener('touchmove', touch);
      scroller.removeEventListener('touchend', touch);
      scroller.removeEventListener('click', click, true);
      scroller.removeEventListener('wheel', halt);
      scroller.removeEventListener('keydown', halt);
    },
  };
}
