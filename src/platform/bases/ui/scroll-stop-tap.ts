import { LONG_PRESS_MS, MOVE_SLOP_PX } from '../../../core/gestures/long-press.ts';
import { isA } from '../../dom.ts';
import { isFinger } from './touch-drag.ts';

// Old WebViews without scrollend expose only motion samples. Modern ones own the fling until scrollend.
const SCROLL_IDLE_MS = 200;
// A compositor can report the end of deceleration just before delivering the touch that stopped it.
const END_DISPATCH_MS = 32;
type Point = { clientX: number; clientY: number };
type Contact = Point & { at: number };

/** Preserve the native pan. Consume only the short contact that stops it and its synthesized mouse events. */
export function watchScrollStopTap(
  scroller: HTMLElement,
  viewport: HTMLElement,
  fingerCoasting?: () => boolean,
): () => void {
  const doc = viewport.ownerDocument;
  const root = doc.documentElement;
  const moving = new Map<Element, number>();
  let endedAt = -Infinity;
  let panSource: Element | null = null;
  let contact: Contact | null = null;
  let release: Contact | null = null;
  let touching = false;
  const board = scroller.hasClass('buba-base-board-scroll');
  let cardPress: { card: Element; left: number; top: number; down: Contact } | null = null;
  const cardAt = (target: EventTarget | null): Element | null =>
    board && isA(target, Element) ? target.closest('.buba-base-card[data-buba-open]') : null;
  const clearContact = (): void => {
    contact = release = cardPress = null;
  };

  const pan = (target: EventTarget | null): void => {
    if (isA(target, Element))
      panSource = scroller.contains(target) ? scroller : (target.closest('.buba-base-sticky-head') ?? target);
  };
  const scroll = (event: Event): void => {
    const owner = event.target === doc ? root : event.target;
    if (!isA(owner, Element)) return;
    if (event.type === 'scrollend') {
      if (!moving.delete(owner)) return;
      endedAt = event.timeStamp;
      if (!moving.size) panSource = null;
      return;
    }
    if (!panSource || !owner.contains(panSource)) return;
    if (
      owner === scroller ||
      owner.contains(viewport) ||
      (viewport.contains(owner) && owner.hasClass('buba-base-sticky-head'))
    )
      moving.set(owner, event.timeStamp);
  };
  const reset = (): void => {
    panSource = null;
    moving.clear();
    endedAt = -Infinity;
    clearContact();
    touching = false;
  };
  const begin = (target: EventTarget | null, point: Point, at: number): void => {
    const recentEnd = Math.abs(at - endedAt) <= END_DISPATCH_MS;
    const inMotion =
      moving.size && ('onscrollend' in doc || [...moving.values()].some((t) => at - t <= SCROLL_IDLE_MS));
    reset();
    if (!viewport.contains(target as Node)) return;
    const down = { clientX: point.clientX, clientY: point.clientY, at };
    // A standalone view owns its touch inertia. Its tiny release-only settlement is interruptible
    // without consuming the next tap; embedded native scrollports still need scroll/scrollend evidence.
    if (fingerCoasting ? fingerCoasting() : inMotion || recentEnd) contact = down;
    const card = cardAt(target);
    if (card) {
      const { left, top } = card.getBoundingClientRect();
      cardPress = { card, left, top, down };
    }
  };
  const near = (a: Point, b: Point): boolean =>
    Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) <= MOVE_SLOP_PX;
  const end = (point: Point, at: number): void => {
    // Async compositing and column virtualization can move or discard the card before its
    // scroll notification. A stationary tap must still land on the card where it started.
    if (!contact && cardPress && near(cardPress.down, point) && at - cardPress.down.at < LONG_PRESS_MS) {
      const { card, left, top, down } = cardPress;
      const now = card.getBoundingClientRect();
      if (!viewport.contains(card) || Math.abs(left - now.left) > 1 || Math.abs(top - now.top) > 1)
        contact = down;
    }
    if (contact && at - contact.at < LONG_PRESS_MS && near(contact, point))
      release = { clientX: point.clientX, clientY: point.clientY, at };
    contact = null;
  };

  const pointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch' || !e.isPrimary) return reset();
    if (touching && contact && near(e, contact) && Math.abs(e.timeStamp - contact.at) <= END_DISPATCH_MS)
      return;
    begin(e.target, e, e.timeStamp);
  };
  const pointerMove = (e: PointerEvent): void => {
    if (cardPress && !near(cardPress.down, e)) cardPress = null;
    if (contact && !near(contact, e)) contact = null;
  };
  const pointerUp = (e: PointerEvent): void => {
    if (!touching && e.pointerType === 'touch') end(e, e.timeStamp);
  };
  const pointerCancel = (e: PointerEvent): void => {
    // Pointer cancellation is normal when the native scroller takes over. Touch events can continue.
    if (e.pointerType === 'touch') pan(e.target);
    if (!touching) contact = null;
  };
  const touchStart = (e: TouchEvent): void => {
    const finger = e.touches[0];
    if (e.touches.length !== 1 || !finger || !isFinger(finger)) return reset();
    // Most WebViews send pointerdown first; some deliver only the Touch Events for this contact.
    if (touching || !contact) begin(e.target, finger, e.timeStamp);
    touching = true;
  };
  const touchMove = (e: TouchEvent): void => {
    const finger = e.touches[0];
    if (e.touches.length !== 1 || !finger) return reset();
    if (cardPress && !near(cardPress.down, finger)) cardPress = null;
    if (contact && !near(contact, finger)) contact = null;
    if (!contact) pan(e.target);
  };
  const touchEnd = (e: TouchEvent): void => {
    touching = false;
    const finger = e.changedTouches?.[0];
    if (!finger || e.touches.length) {
      contact = null;
      return;
    }
    end(finger, e.timeStamp);
    if (release && e.cancelable) e.preventDefault();
  };
  const cancelContact = (): void => {
    touching = false;
    clearContact();
  };
  const activation = (e: MouseEvent): void => {
    // WebKit can deliver touchend to an already-detached virtual row. The visible row then
    // receives the compatibility mouse sequence without an observable release. A new pointer
    // or key always clears this contact before an independent activation.
    if (!release && (contact || cardPress) && e.detail && e.button === 0)
      end(contact && cardPress && cardAt(e.target) ? contact : e, e.timeStamp);
    const up = release;
    if (!up || e.button !== 0 || e.timeStamp - up.at > LONG_PRESS_MS) return;
    const type = (e as PointerEvent).pointerType;
    // WebKit can retarget a touch click to the centre of a nearby control, or an icon's
    // parent card. The associated release is already known; the next physical press resets it.
    const targetCard = cardAt(e.target);
    const boardAction =
      cardPress &&
      targetCard &&
      (cardPress.card === targetCard ||
        (!viewport.contains(cardPress.card) &&
          Math.hypot(e.clientX - up.clientX, e.clientY - up.clientY) <= 32));
    if (type === 'pen' || (!e.detail && type !== 'touch') || (!boardAction && !near(up, e))) return;
    if (e.type === 'click') cancelContact();
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  const passive = { capture: true, passive: true };
  root.addEventListener('scroll', scroll, passive);
  root.addEventListener('scrollend', scroll, passive);
  doc.addEventListener('scroll', scroll);
  doc.addEventListener('scrollend', scroll);
  root.addEventListener('pointerdown', pointerDown, passive);
  root.addEventListener('pointermove', pointerMove, passive);
  root.addEventListener('pointerup', pointerUp, passive);
  root.addEventListener('pointercancel', pointerCancel, passive);
  root.addEventListener('touchstart', touchStart, passive);
  root.addEventListener('touchmove', touchMove, passive);
  root.addEventListener('touchend', touchEnd, { capture: true, passive: false });
  root.addEventListener('touchcancel', cancelContact, passive);
  root.addEventListener('contextmenu', cancelContact, passive);
  root.addEventListener('wheel', reset, passive);
  root.addEventListener('keydown', reset, passive);
  viewport.addEventListener('mousedown', activation, true);
  viewport.addEventListener('mouseup', activation, true);
  viewport.addEventListener('click', activation, true);
  return () => {
    root.removeEventListener('scroll', scroll, true);
    root.removeEventListener('scrollend', scroll, true);
    doc.removeEventListener('scroll', scroll);
    doc.removeEventListener('scrollend', scroll);
    root.removeEventListener('pointerdown', pointerDown, true);
    root.removeEventListener('pointermove', pointerMove, true);
    root.removeEventListener('pointerup', pointerUp, true);
    root.removeEventListener('pointercancel', pointerCancel, true);
    root.removeEventListener('touchstart', touchStart, true);
    root.removeEventListener('touchmove', touchMove, true);
    root.removeEventListener('touchend', touchEnd, true);
    root.removeEventListener('touchcancel', cancelContact, true);
    root.removeEventListener('contextmenu', cancelContact, true);
    root.removeEventListener('wheel', reset, true);
    root.removeEventListener('keydown', reset, true);
    viewport.removeEventListener('mousedown', activation, true);
    viewport.removeEventListener('mouseup', activation, true);
    viewport.removeEventListener('click', activation, true);
  };
}
