// A font's advance width and cap height do not centre the painted shape of an arbitrary initial.
// Render the font's ink into a centred alpha mask. CSS keeps the frame, theme colour and hit area.
const EM = 128;
const TILE = 2 * EM;

// Computed styles return percentages. Canvas exposes the nine named CSS widths.
const FONT_WIDTHS: ReadonlyArray<readonly [number, CanvasFontStretch]> = [
  [50, 'ultra-condensed'],
  [62.5, 'extra-condensed'],
  [75, 'condensed'],
  [87.5, 'semi-condensed'],
  [100, 'normal'],
  [112.5, 'semi-expanded'],
  [125, 'expanded'],
  [150, 'extra-expanded'],
  [200, 'ultra-expanded'],
];
function fontWidth(value: string): CanvasFontStretch {
  const percent = parseFloat(value);
  if (!Number.isFinite(percent)) return FONT_WIDTHS.find(([, name]) => name === value)?.[1] ?? 'normal';
  return FONT_WIDTHS.reduce((best, width) =>
    Math.abs(width[0] - percent) < Math.abs(best[0] - percent) ? width : best,
  )[1];
}

function initialMask(
  doc: Document,
  font: string,
  initial: string,
  resolution: number,
  stretch: CanvasFontStretch,
): string | null {
  const source = doc.createElement('canvas');
  source.width = source.height = TILE;
  const ink = source.getContext('2d');
  if (!ink) return null;
  ink.font = font;
  ink.fontStretch = stretch;
  const m = ink.measureText(initial);
  const width = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  if (!(width > 0 && height > 0)) return null;
  ink.translate(EM, EM);
  const fit = Math.min(1, TILE / width, TILE / height);
  ink.scale(fit, fit);
  ink.fillText(
    initial,
    (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2,
    (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2,
  );

  // Downsample the outline to the display density before CSS paints it. Nearest sampling of a large mask
  // at an 11px font size would turn diagonals into a staircase.
  const tile = doc.createElement('canvas');
  tile.width = tile.height = resolution;
  const dst = tile.getContext('2d');
  if (!dst) return null;
  dst.imageSmoothingQuality = 'high';
  dst.drawImage(source, 0, 0, resolution, resolution);
  return `url(${tile.toDataURL()})`;
}

interface Initials {
  watch(el: HTMLElement): void;
  refresh(): void;
  close(): void;
}
const windows = new Map<Document, Initials>();

function inWindow(doc: Document): Initials | undefined {
  const existing = windows.get(doc);
  if (existing) return existing;
  const win = doc.defaultView;
  if (!win?.ResizeObserver || !win.CSS?.supports?.('mask-image', 'linear-gradient(black, black)')) return;
  const masks = new Map<string, string>();
  const maskFor = (el: HTMLElement): string | null => {
    const initial = el.textContent;
    if (!initial) return null;
    const css = win.getComputedStyle(el);
    const font = `${css.fontStyle} ${css.fontWeight} ${EM}px ${css.fontFamily}`;
    const resolution = Math.max(
      2,
      Math.min(TILE, Math.round(2 * parseFloat(css.fontSize) * win.devicePixelRatio)),
    );
    const stretch = fontWidth(css.fontStretch);
    const key = JSON.stringify([font, stretch, resolution, initial]);
    let mask = masks.get(key);
    if (!mask) {
      try {
        mask = initialMask(doc, font, initial, resolution, stretch) ?? undefined;
      } catch {
        // In a restricted renderer the browser may deny canvas export.
      }
      if (!mask) return null;
      if (masks.size >= 256) masks.delete(masks.keys().next().value!);
      masks.set(key, mask);
    }
    return mask;
  };
  // Read fonts for the whole batch before changing any classes or custom properties. An interleaved
  // read forced Chromium to lay out the other cards again for every avatar on a board.
  const paint = (elements: HTMLElement[]) => {
    const masksToApply = elements.map((el) => maskFor(el));
    elements.forEach((el, index) => {
      const mask = masksToApply[index];
      if (!mask) {
        el.removeClass('has-ink-mask');
        el.style.removeProperty('--buba-initial-mask');
      } else if (el.style.getPropertyValue('--buba-initial-mask') !== mask) {
        el.setCssProps({ '--buba-initial-mask': mask });
        el.addClass('has-ink-mask');
      }
    });
  };
  // Virtual rows are often built off-document and alternative letters start hidden. Their first measured
  // box has the actual local font. An unavailable canvas or mask leaves the ordinary text visible.
  const observer = new win.ResizeObserver((entries) => {
    paint(
      entries
        .filter(({ target, contentRect }) => target.isConnected && contentRect.width && contentRect.height)
        .map(({ target }) => target as HTMLElement),
    );
  });
  const refresh = () => {
    masks.clear();
    paint(
      [...doc.querySelectorAll<HTMLElement>('.buba-person-letter')].filter(
        (el) => el.isConnected && el.getClientRects().length,
      ),
    );
  };
  let density = win.devicePixelRatio;
  const resize = () => {
    if (density === win.devicePixelRatio) return;
    density = win.devicePixelRatio;
    refresh();
  };
  const close = () => {
    observer.disconnect();
    masks.clear();
    doc.fonts.removeEventListener('loadingdone', refresh);
    win.removeEventListener('resize', resize);
    win.removeEventListener('pagehide', close);
    windows.delete(doc);
  };
  doc.fonts.addEventListener('loadingdone', refresh);
  win.addEventListener('resize', resize);
  win.addEventListener('pagehide', close);
  const renderer = { watch: (el: HTMLElement) => observer.observe(el), refresh, close };
  windows.set(doc, renderer);
  return renderer;
}

/** Draw either the selected initial or the letter alternative of a pictogram, in the frame's own document. */
export function personInitial(parent: HTMLElement, text: string, alternate = false): void {
  const el = parent.createSpan({
    cls: alternate ? 'buba-person-letter buba-person-letter-alt' : 'buba-person-letter',
    text,
    attr: { 'aria-hidden': 'true' },
  });
  if (el.ownerDocument) inWindow(el.ownerDocument)?.watch(el);
}

/** A theme may replace a font without changing an avatar's box. */
export function refreshInitials(): void {
  for (const renderer of windows.values()) renderer.refresh();
}

export function closeInitials(): void {
  for (const renderer of windows.values()) renderer.close();
}
