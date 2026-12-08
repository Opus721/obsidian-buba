// Obsidian 1.15.1 can lock a drawer's scrollport after a horizontal first touchmove, and Chromium
// can keep the initial axis even if the finger turns vertical. Leave the drawer's own gesture intact.
const CONTROLS =
  'a, input, textarea, select, [role="slider"], [role="separator"], [contenteditable]:not([contenteditable="false"]), [data-ignore-swipe]';

export function scrollField(target: Element, root: HTMLElement): Element | null {
  for (let el: Element | null = target; el; el = el.parentElement) {
    if (
      el.scrollHeight > el.clientHeight + 1 &&
      /^(auto|scroll)$/.test(root.win.getComputedStyle(el).overflowY)
    )
      return el;
    if (el === root) break;
  }
  return null;
}

/** Observed decisions only. No event data is exposed to the optional one-touch recorder. */
export type DrawerDecision =
  | 'multi'
  | 'drawer'
  | 'control'
  | 'edge'
  | 'closed'
  | 'short'
  | 'tracking'
  | 'handlerMove'
  | 'waiting'
  | 'interrupted'
  | 'native'
  | 'detached'
  | 'vertical'
  | 'sideways'
  | 'turned'
  | 'applied'
  | 'limit';

export function treeDrawerScroll(
  root: HTMLElement,
  drawerOpen: () => boolean,
  report?: (decision: DrawerDecision) => void,
): () => void {
  let contact: {
    id: number;
    target: Element;
    x: number;
    y: number;
    previousY: number;
    phase: 'start' | 'sideways' | 'turned';
    field: Element;
    top: number;
    ended: boolean;
  } | null = null;
  let frame = 0;
  let pending = 0;
  const unlisten = (): void => {
    const doc = root.ownerDocument;
    doc.removeEventListener('touchstart', clear, true);
    doc.removeEventListener('touchmove', move);
    doc.removeEventListener('touchend', end);
    doc.removeEventListener('touchcancel', clear, true);
  };
  const clear = (): void => {
    if (contact) unlisten();
    if (frame) root.win.cancelAnimationFrame(frame);
    frame = 0;
    pending = 0;
    contact = null;
  };
  const start = (e: TouchEvent): void => {
    clear();
    const t = e.touches[0];
    const target = e.target as Element | null;
    if (!t || e.touches.length !== 1 || !target) return report?.('multi');
    const drawer = root.closest('.workspace-drawer:not(.is-pinned)');
    if (!drawer) return report?.('drawer');
    if (target.closest(CONTROLS)) return report?.('control');
    const button = target.closest('button, [role="button"], .clickable-icon, .collapse-icon');
    if (button && !button.closest('.tree-item-self, .buba-tree-section-header')) return report?.('control');
    // Keep system edge swipes, including Android's 30dp back strip, and interactive controls native.
    if (t.clientX <= 32 || t.clientX >= root.win.innerWidth - 32) return report?.('edge');
    if (!drawerOpen()) return report?.('closed');
    const field = scrollField(target, root);
    if (!field) return report?.('short');
    report?.('tracking');
    contact = {
      id: t.identifier,
      target,
      x: t.clientX,
      y: t.clientY,
      previousY: t.clientY,
      phase: 'start',
      field,
      top: field.scrollTop,
      ended: false,
    };
    const doc = root.ownerDocument;
    // Another finger may start outside the tree; a new contact may also follow a removed virtual row.
    doc.addEventListener('touchstart', clear, { passive: true, capture: true });
    doc.addEventListener('touchmove', move, { passive: true });
    doc.addEventListener('touchend', end, { passive: true });
    doc.addEventListener('touchcancel', clear, { passive: true, capture: true });
  };
  const flush = (): void => {
    frame = 0;
    if (contact && contact.field.isConnected && contact.field.scrollTop === contact.top) {
      const before = contact.top;
      contact.field.scrollTop += pending;
      contact.top = contact.field.scrollTop;
      report?.(contact.top !== before ? 'applied' : 'limit');
      pending = 0;
      if (contact.ended) clear();
    } else {
      if (contact) report?.(contact.field.isConnected ? 'native' : 'detached');
      clear();
    }
  };
  const move = (e: TouchEvent): void => {
    const c = contact;
    if (!c || c.ended) return;
    report?.('handlerMove');
    const t = e.touches[0];
    if (!t || e.touches.length !== 1 || t.identifier !== c.id || e.target !== c.target) {
      report?.('interrupted');
      clear();
      return;
    }
    const dx = Math.abs(t.clientX - c.x);
    const dy = Math.abs(t.clientY - c.y);
    // On the first sideways move Obsidian can still restore the offset it saved on touchstart, undoing
    // one last frame of inertia. No fallback can write on this sample. Check again on the next one.
    if (c.field.scrollTop !== c.top && !(c.phase === 'start' && dx > dy)) {
      report?.('native');
      clear();
      return;
    }
    const step = c.previousY - t.clientY;
    c.previousY = t.clientY;
    if (!dx && !dy && c.phase === 'start') return;
    if (c.phase === 'start' && dx <= dy) {
      report?.('vertical');
      clear(); // A native vertical start.
      return;
    }
    if (c.phase !== 'turned') {
      if (c.phase === 'start') report?.('sideways');
      c.phase = 'sideways';
      if (dy <= 30 || dy <= 1.5 * dx) return report?.('waiting');
      report?.('turned');
      c.phase = 'turned';
    }
    // A turn from horizontal to vertical: apply only motion after the turn and only if the scrollport
    // stays stationary through the next frame. Native motion immediately retires this fallback.
    pending += step;
    if (!frame) frame = root.win.requestAnimationFrame(flush);
  };
  const end = (): void => {
    // A fast turn can finish before paint. Keep its one pending frame's native-scroll check.
    if (frame && contact) contact.ended = true;
    else clear();
  };
  const passive = { passive: true };
  root.addEventListener('touchstart', start, passive);
  return () => {
    clear();
    root.removeEventListener('touchstart', start);
  };
}
