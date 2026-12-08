// A scroll owns the whole touch, even when WebKit sends its movement late or cancels it. All tree rows
// (folders, tags, bases, pins and their actions) share this boundary; no listener outside this tree changes.
// The row menu receives an explicit cancellation from the touch's original target
// while real touchmove/end still reach it. Never cancel the browser's pan, including inertial scrolling.

import { LATE_MENU_MS, LONG_PRESS_MS, MOVE_SLOP_PX, pressTimeStamp } from '../../core/gestures/long-press.ts';

interface ScrollAt {
  el: HTMLElement;
  top: number;
  left: number;
}

export function treeTouchScroll(root: HTMLElement): () => void {
  let origin: HTMLElement | null = null;
  let source: Element | null = null;
  let scrolling: ScrollAt[] = [];
  let down = false;
  let veto = false;
  let x = 0;
  let y = 0;
  let at = 0;
  let lateUntil = -Infinity;
  let watching = false;
  const doc = root.ownerDocument;
  // A second finger may land outside the tree and be lifted before the first. Only
  // listening on the root would make that interrupted hold look stationary again.
  const documentStart = (evt: TouchEvent): void => {
    if (evt.touches.length !== 1) cancel();
  };
  const documentEnd = (evt: TouchEvent): void => {
    if (evt.touches.length !== 0) return;
    unwatch();
    if (!root.contains(evt.target as Node)) {
      interrupted();
      lateUntil = performance.now() + LATE_MENU_MS;
    }
  };
  const documentCancel = (evt: TouchEvent): void => {
    cancel();
    documentEnd(evt);
  };
  const unwatch = (): void => {
    if (!watching) return;
    watching = false;
    doc.removeEventListener('touchstart', documentStart, true);
    doc.removeEventListener('touchend', documentEnd, true);
    doc.removeEventListener('touchcancel', documentCancel, true);
  };
  const watch = (): void => {
    if (watching) return;
    watching = true;
    doc.addEventListener('touchstart', documentStart, { passive: true, capture: true });
    doc.addEventListener('touchend', documentEnd, { passive: true, capture: true });
    doc.addEventListener('touchcancel', documentCancel, { passive: true, capture: true });
  };
  const changed = (): boolean =>
    scrolling.some(({ el, top, left }) => el.scrollTop !== top || el.scrollLeft !== left);
  const cancel = (): void => {
    if (!origin || veto) return;
    veto = true;
    lateUntil = performance.now() + LATE_MENU_MS;
    origin.dispatchEvent(new Event('buba-row-menu-cancel', { bubbles: true }));
  };
  const start = (evt: TouchEvent): void => {
    if (evt.touches.length !== 1) {
      cancel();
      return;
    }
    // Every fresh touch, even on the same row, is independent of the cancelled gesture before it.
    veto = false;
    lateUntil = -Infinity;
    down = true;
    origin = evt.target as HTMLElement;
    // Compatibility events can be retargeted from an SVG/name to the same row or
    // action. An unrelated accessibility activation is an independent source.
    source = origin.closest('button, [role="button"], .clickable-icon, .tree-item-self') ?? origin;
    const touch = evt.touches[0];
    if (!touch) return;
    x = touch.clientX;
    y = touch.clientY;
    at = pressTimeStamp(evt.timeStamp, performance.timeOrigin);
    watch();
    scrolling = [];
    for (let el: HTMLElement | null = origin; el; el = el.parentElement) {
      scrolling.push({ el, top: el.scrollTop, left: el.scrollLeft });
      if (el === root) break;
    }
  };
  const move = (evt: TouchEvent): void => {
    const touch = evt.touches[0];
    if (
      evt.touches.length !== 1 ||
      !touch ||
      changed() ||
      Math.hypot(touch.clientX - x, touch.clientY - y) > MOVE_SLOP_PX
    )
      cancel();
  };
  const scroll = (evt: Event): void => {
    if (down && scrolling.some(({ el }) => el === evt.target)) cancel();
  };
  const end = (evt: TouchEvent): void => {
    const touch = evt.changedTouches[0];
    if (down && (changed() || !touch || Math.hypot(touch.clientX - x, touch.clientY - y) > MOVE_SLOP_PX))
      cancel();
    if (down && pressTimeStamp(evt.timeStamp, performance.timeOrigin) - at >= LONG_PRESS_MS) veto = true;
    lateUntil = performance.now() + LATE_MENU_MS;
    down = false;
  };
  const interrupted = (): void => {
    cancel();
    down = false;
  };
  const mouse = (evt: MouseEvent): void => {
    if (evt.button === 2) {
      independent();
      return;
    }
    if (origin && !origin.isConnected) interrupted();
    if (down && changed()) cancel();
    const target = evt.target as Node | null;
    if (!target || !source?.contains(target)) return;
    // Consume host contextmenu while a finger owns the tree, including before the
    // hold deadline. Compatibility events after release have a bounded lifetime.
    if (
      evt.type === 'contextmenu'
        ? !down && performance.now() >= lateUntil
        : !veto || (!down && performance.now() >= lateUntil)
    )
      return;
    evt.preventDefault();
    evt.stopImmediatePropagation();
  };
  const independent = (): void => {
    if (down) cancel();
    unwatch();
    veto = false;
    down = false;
    origin = null;
    source = null;
    scrolling = [];
    lateUntil = -Infinity;
  };
  const pointer = (evt: PointerEvent): void => {
    if (evt.pointerType === 'mouse' || evt.pointerType === 'pen') independent();
  };
  const key = (evt: KeyboardEvent): void => {
    if (
      evt.key === 'Enter' ||
      evt.key === ' ' ||
      evt.key === 'ContextMenu' ||
      (evt.key === 'F10' && evt.shiftKey)
    )
      independent();
  };
  const passive = { passive: true, capture: true } as const;
  root.addEventListener('touchstart', start, passive);
  root.addEventListener('touchmove', move, passive);
  root.addEventListener('touchend', end, passive);
  root.addEventListener('touchcancel', interrupted, passive);
  root.addEventListener('scroll', scroll, passive);
  root.addEventListener('click', mouse, true);
  root.addEventListener('contextmenu', mouse, true);
  root.addEventListener('pointerdown', pointer, passive);
  root.addEventListener('keydown', key, true);
  return () => {
    unwatch();
    root.removeEventListener('touchstart', start, passive);
    root.removeEventListener('touchmove', move, passive);
    root.removeEventListener('touchend', end, passive);
    root.removeEventListener('touchcancel', interrupted, passive);
    root.removeEventListener('scroll', scroll, passive);
    root.removeEventListener('click', mouse, true);
    root.removeEventListener('contextmenu', mouse, true);
    root.removeEventListener('pointerdown', pointer, passive);
    root.removeEventListener('keydown', key, true);
    cancel();
    origin = null;
  };
}
