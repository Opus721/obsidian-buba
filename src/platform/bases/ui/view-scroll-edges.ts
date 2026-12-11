import { baseViewport, headerStrip } from './scroll-axis.ts';

/** Paint the horizontal edges beside the native scrollports. The scrollbars and their hit targets stay above them. */
export function watchBaseViewEdges(scroller: HTMLElement, content: HTMLElement, root: HTMLElement) {
  const viewport = baseViewport(scroller);
  const strip = headerStrip(scroller);
  const overlay = root.createDiv({ cls: 'buba-base-view-edges', attr: { 'aria-hidden': 'true' } });
  let end = 0;
  let rtl = false;
  let previous = '';
  let nativeGutter = -1;

  const mark = (): void => {
    const offset = Math.abs(scroller.scrollLeft);
    const tolerance = Math.min(1, end / 2);
    const start = end > 0 && offset > tolerance;
    const finish = end > 0 && end - offset > tolerance;
    overlay.toggleClass('has-clipped-left', rtl ? finish : start);
    overlay.toggleClass('has-clipped-right', rtl ? start : finish);
  };

  const update = (): void => {
    const style = scroller.win.getComputedStyle(scroller);
    rtl = style.direction === 'rtl';
    // Split WebView panes reserve the part of the sidebar gutter that the overlay scrollbar does not reserve.
    if (strip) {
      const owner = scroller.hasClass('has-native-pan') ? scroller : viewport;
      const gutter = Math.max(0, owner.offsetWidth - owner.clientWidth);
      if (gutter !== nativeGutter) {
        nativeGutter = gutter;
        viewport.setCssProps({ '--buba-base-native-gutter': `${gutter}px` });
      }
    }
    const clientWidth = scroller.clientWidth;
    end = scroller.hasClass('is-search-empty') ? 0 : Math.max(0, scroller.scrollWidth - clientWidth);
    const head = (strip ?? content).querySelector('.buba-base-head');
    const frozen = head?.querySelectorAll<HTMLElement>('.buba-base-hcell.is-frozen');
    const gutter = head?.querySelector<HTMLElement>('.buba-base-gutter')?.offsetWidth ?? 0;
    const fixed = frozen ? [...frozen].reduce((width, cell) => width + cell.offsetWidth, gutter) : gutter;
    const nativeX = scroller.offsetHeight - scroller.clientHeight;
    const blockEnd = strip && end > 0 ? Math.max(8, nativeX) : 0;
    const height = Math.max(0, viewport.clientHeight - blockEnd);
    const top = viewport.offsetTop;
    // Chromium can paint content into a stable gutter while the vertical scrollbar is absent.
    // The fade covers that paint. When a track is active it ends at the client area as before.
    const emptyGutter =
      !strip && style.overflowY !== 'scroll' && scroller.scrollHeight <= scroller.clientHeight;
    const borderLeft = parseFloat(style.borderLeftWidth) || 0;
    const borderRight = parseFloat(style.borderRightWidth) || 0;
    const width = emptyGutter ? scroller.offsetWidth - borderLeft - borderRight : clientWidth;
    const left = scroller.offsetLeft + (emptyGutter ? borderLeft : scroller.clientLeft);
    const next = `${top},${left},${height},${width},${fixed}`;
    if (next !== previous) {
      previous = next;
      overlay.setCssProps({
        '--buba-base-edge-top': `${top}px`,
        '--buba-base-edge-height': `${height}px`,
        '--buba-base-edge-left': `${left}px`,
        '--buba-base-edge-width': `${width}px`,
        '--buba-base-edge-frozen': `${fixed}px`,
      });
    }
    mark();
  };

  const Resize = scroller.ownerDocument.defaultView?.ResizeObserver;
  const sizes = Resize ? new Resize(update) : null;
  sizes?.observe(viewport);
  sizes?.observe(content);
  if (strip) {
    sizes?.observe(scroller);
    sizes?.observe(strip);
  }
  scroller.addEventListener('scroll', mark, { passive: true });
  update();
  return {
    update,
    stop: () => {
      sizes?.disconnect();
      scroller.removeEventListener('scroll', mark);
      overlay.remove();
    },
  };
}
