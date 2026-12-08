import './scroll-edge.css';

/** Fade a list's clipped rows as its extent, scroll offset or viewport changes. */
export function watchScrollEdges(port: HTMLElement, rows: HTMLElement, keepScrollbar = false) {
  port.addClass('buba-scroll-edge');
  const scroll = (): void => {
    // Scroll extents are rounded to CSS pixels, while the offset can be fractional at the end.
    const end = port.scrollHeight - port.clientHeight;
    const tolerance = Math.min(1, end / 2);
    port.toggleClass('has-hidden-start', end > 0 && port.scrollTop > tolerance);
    port.toggleClass('has-hidden-end', end > 0 && end - port.scrollTop > tolerance);
  };
  const update = (): void => {
    if (keepScrollbar)
      port.setCssProps({
        '--buba-scroll-edge-gutter': `${Math.max(0, port.offsetWidth - port.clientWidth)}px`,
      });
    scroll();
  };
  const Resize = port.ownerDocument.defaultView?.ResizeObserver;
  const resize = Resize ? new Resize(update) : null;
  resize?.observe(port);
  resize?.observe(rows);
  port.addEventListener('scroll', scroll, { passive: true });
  return {
    update,
    stop: () => {
      port.removeEventListener('scroll', scroll);
      resize?.disconnect();
    },
  };
}
