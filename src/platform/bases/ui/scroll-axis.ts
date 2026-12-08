import { sidebarEdge } from '../../../core/bases/swipe.ts';
import { isA } from '../../dom.ts';
import { oneFingerPan } from './one-finger-pan.ts';
import { watchScrollStopTap } from './scroll-stop-tap.ts';
import { isFinger } from './touch-drag.ts';

/** A standalone mobile board or table owns its viewport. An embed can scroll with its enclosing note. */
export function makeBaseScroller(
  root: HTMLElement,
  kind: 'table' | 'board' | 'list',
  mobile: boolean,
): HTMLElement {
  const parent = mobile && kind !== 'list' ? root.createDiv({ cls: 'buba-base-scroll-y' }) : root;
  const scroller = parent.createDiv({ cls: `buba-base-scroll buba-base-${kind}-scroll` });
  if (parent === root) return scroller;
  const css = (root.win as Window & typeof window).CSS;
  if (
    root.closest('.workspace-leaf-content[data-type="bases"]') &&
    !root.closest('.internal-embed, .block-language-base')
  ) {
    scroller.addClass('has-shared-head', 'has-native-pan');
    scroller.createDiv({ cls: `buba-base-sticky-head mod-${kind}` });
    return scroller;
  }
  const singleAxis = css?.supports('named-feature(single-axis-scroll-container)');
  const timeline =
    css?.supports('view-timeline: --buba-content block') &&
    css.supports('animation-range: exit-crossing 0% exit-crossing calc(100% - 1px)');
  const shared = singleAxis || timeline;
  const strip = (shared ? scroller : parent).createDiv({ cls: `buba-base-sticky-head mod-${kind}` });
  if (shared) {
    scroller.addClass('has-shared-head', singleAxis ? 'has-axis-sticky' : 'has-view-timeline');
  } else parent.insertBefore(strip, scroller);
  return scroller;
}

/** The view's own viewport. An auto-height embedded viewport continues to scroll with its note. */
export function baseViewport(scroller: HTMLElement): HTMLElement {
  const parent = scroller.parentElement;
  return parent?.hasClass('buba-base-scroll-y') ? parent : scroller;
}

/** The view's own Y offset (distinct from the page's offset for an embed). */
export function verticalViewport(scroller: HTMLElement): HTMLElement {
  return scroller.hasClass('has-native-pan') ? scroller : baseViewport(scroller);
}

/** Desktop headers live with their content. Mobile headers share the vertical viewport with the horizontal body. */
export function headerStrip(scroller: HTMLElement): HTMLElement | null {
  if (scroller.hasClass('has-shared-head')) return scroller.querySelector(':scope > .buba-base-sticky-head');
  return baseViewport(scroller).querySelector<HTMLElement>(':scope > .buba-base-sticky-head');
}

const OWN_GESTURE =
  'input, textarea, select, [contenteditable="true"], .buba-base-grip, .buba-base-resize, .buba-base-drag-handle';

/** Standalone mobile views handle one-finger pan and inertia. Embeds keep their native scroll owner. */
export function watchBasePan(scroller: HTMLElement, phone: boolean): () => void {
  const viewport = baseViewport(scroller);
  const fingerPan = scroller.hasClass('has-native-pan') ? oneFingerPan(scroller, phone) : null;
  const stopTap = watchScrollStopTap(scroller, viewport, fingerPan?.coasting);
  const strip = headerStrip(scroller);
  const separate = !!strip && strip.parentElement !== scroller;
  let headOwnsX = false;
  let start: Touch | null = null;
  let panning = false;

  function down(e: TouchEvent): void {
    start = null;
    panning = false;
    delete scroller.dataset.ignoreSwipe;
    if (strip) delete strip.dataset.ignoreSwipe;
    const finger = e.touches[0];
    if (!finger || e.touches.length !== 1 || !isFinger(finger)) return;
    if (phone && sidebarEdge(finger.clientX, scroller.win.innerWidth)) return;
    if (phone && scroller.scrollWidth > scroller.clientWidth) {
      const surface = strip && isA(e.target, Element) && strip.contains(e.target) ? strip : scroller;
      surface.dataset.ignoreSwipe = 'true';
    }
    if (
      isA(e.target, Element) &&
      !e.target.closest(OWN_GESTURE) &&
      e.target.closest('.buba-base-scroll-y') === viewport
    )
      start = finger;
  }

  function move(e: TouchEvent): void {
    const finger = e.touches[0];
    if (e.touches.length !== 1 || e.defaultPrevented) return end();
    if (!panning && start && finger?.identifier === start.identifier)
      panning =
        Math.max(Math.abs(finger.clientX - start.clientX), Math.abs(finger.clientY - start.clientY)) >= 4;
  }

  function end(): void {
    start = null;
    panning = false;
  }

  function cancelPanPointer(e: PointerEvent): void {
    if (panning && e.pointerType === 'touch' && scroller.closest('.markdown-preview-view'))
      e.stopPropagation();
  }

  function followBody(): void {
    if (!strip || headOwnsX) return;
    if (strip.scrollLeft !== scroller.scrollLeft) strip.scrollLeft = scroller.scrollLeft;
  }

  function followHead(): void {
    if (!strip || !headOwnsX) return;
    if (scroller.scrollLeft !== strip.scrollLeft) scroller.scrollLeft = strip.scrollLeft;
  }

  function takeX(e: Event): void {
    headOwnsX = !!strip && isA(e.target, Element) && strip.contains(e.target);
  }

  function releaseHead(): void {
    followHead();
    headOwnsX = false;
  }

  // A full-height embed scrolls with its note. Only pass sticky positioning through wrappers that actually
  // fit their contents; an explicitly constrained pane must retain its own native scrollport.
  const embed = scroller.closest<HTMLElement>('.internal-embed.bases-embed');
  const embeddedEditor = embed?.closest<HTMLElement>(
    '.buba-base-page-body > .markdown-embed-content > .markdown-source-view > .cm-editor > .cm-scroller',
  );
  const shells = embed
    ? ([
        [viewport, 'is-auto-height'],
        [viewport.closest<HTMLElement>('.bases-view'), 'has-auto-height-view'],
        [embed, 'has-auto-height-embed'],
        [embeddedEditor, 'has-auto-height-editor'],
      ] as const)
    : [];
  const timeline = scroller.hasClass('has-view-timeline');
  let travel = -1;
  let headerHeight = -1;
  const checkHeight = (): void => {
    // The timeline follows the WebView's own scroll position. Its endpoints change only when the view is
    // resized or virtual content changes height; gestures have no JavaScript position or timing feedback.
    if (timeline && strip) {
      const height = strip.getBoundingClientRect().height;
      const next = Math.max(0, scroller.getBoundingClientRect().height - height);
      if (height !== headerHeight || next !== travel) {
        headerHeight = height;
        travel = next;
        strip.setCssProps({ '--buba-head-height': `${height}px`, '--buba-head-travel': `${next}px` });
      }
    }
    for (const [shell, cls] of shells)
      if (shell) viewport.toggleClass(cls, shell.scrollHeight <= shell.clientHeight + 1);
  };
  const Observer = (scroller.win as Window & typeof window).ResizeObserver;
  const sizes = (shells.length || timeline) && Observer ? new Observer(checkHeight) : null;
  if (embed || timeline) {
    checkHeight();
    if (timeline && strip) sizes?.observe(strip);
    sizes?.observe(scroller);
    for (const [shell] of shells) if (shell) sizes?.observe(shell);
  }

  // A real horizontal swipe may begin on either surface. Its follower cannot feed a later scroll event
  // back into the active source. Vertical scrolling belongs entirely to native position:sticky.
  if (separate) {
    viewport.addEventListener('pointerdown', takeX, { passive: true, capture: true });
    viewport.addEventListener('wheel', takeX, { passive: true, capture: true });
    scroller.addEventListener('scroll', followBody, { passive: true });
    strip?.addEventListener('scroll', followHead, { passive: true });
    strip?.addEventListener('scrollend', releaseHead, { passive: true });
  }
  viewport.addEventListener('touchstart', down, { passive: true });
  viewport.addEventListener('touchmove', move, { passive: true });
  viewport.addEventListener('touchend', end, { passive: true });
  viewport.addEventListener('touchcancel', end, { passive: true });
  viewport.addEventListener('pointercancel', cancelPanPointer);
  return () => {
    fingerPan?.destroy();
    stopTap();
    sizes?.disconnect();
    viewport.removeEventListener('pointerdown', takeX, true);
    viewport.removeEventListener('wheel', takeX, true);
    scroller.removeEventListener('scroll', followBody);
    strip?.removeEventListener('scroll', followHead);
    strip?.removeEventListener('scrollend', releaseHead);
    viewport.removeEventListener('touchstart', down);
    viewport.removeEventListener('touchmove', move);
    viewport.removeEventListener('touchend', end);
    viewport.removeEventListener('touchcancel', end);
    viewport.removeEventListener('pointercancel', cancelPanPointer);
  };
}
