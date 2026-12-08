// Pure geometry of the canvas map (src/canvas/map.ts): no Obsidian, no DOM.

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** How the world (canvas coordinates) is laid onto the map (pixels inside the panel). */
export interface Fit {
  scale: number;
  offsetX: number;
  offsetY: number;
  bounds: Box;
}

export function union(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

export function boxOf(rects: Iterable<{ x: number; y: number; width: number; height: number }>): Box | null {
  let box: Box | null = null;
  for (const r of rects) {
    box = union(box, { minX: r.x, minY: r.y, maxX: r.x + r.width, maxY: r.y + r.height });
  }
  return box;
}

/** Grows a box by a share of its longer side, so cards at the edge do not touch the panel's edge. */
export function pad(box: Box, share: number): Box {
  const p = Math.max(box.maxX - box.minX, box.maxY - box.minY, 1) * share;
  return { minX: box.minX - p, minY: box.minY - p, maxX: box.maxX + p, maxY: box.maxY + p };
}

/** Fits a box into a width x height area, keeping proportions and centring the leftover space. */
export function fitBox(bounds: Box, width: number, height: number): Fit {
  const bw = Math.max(bounds.maxX - bounds.minX, 1);
  const bh = Math.max(bounds.maxY - bounds.minY, 1);
  const scale = Math.min(width / bw, height / bh);
  return {
    scale,
    offsetX: (width - bw * scale) / 2 - bounds.minX * scale,
    offsetY: (height - bh * scale) / 2 - bounds.minY * scale,
    bounds,
  };
}

export function toMap(fit: Fit, x: number, y: number): { x: number; y: number } {
  return { x: fit.offsetX + x * fit.scale, y: fit.offsetY + y * fit.scale };
}

export function toWorld(fit: Fit, x: number, y: number): { x: number; y: number } {
  return { x: (x - fit.offsetX) / fit.scale, y: (y - fit.offsetY) / fit.scale };
}

export function contains(box: Box, x: number, y: number): boolean {
  return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;
}

/** Where an edge leaves a card: the middle of the named side, as Obsidian draws it. */
export function anchor(
  r: { x: number; y: number; width: number; height: number },
  side: string | undefined,
): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: r.x + r.width / 2, y: r.y };
    case 'bottom':
      return { x: r.x + r.width / 2, y: r.y + r.height };
    case 'left':
      return { x: r.x, y: r.y + r.height / 2 };
    case 'right':
      return { x: r.x + r.width, y: r.y + r.height / 2 };
    default:
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }
}

/** Wheel delta in pixels whatever unit the device reports (lines, pages). */
export function wheelPixels(deltaY: number, deltaMode: number): number {
  if (deltaMode === 1) return deltaY * 40;
  if (deltaMode === 2) return deltaY * 800;
  return deltaY;
}

/** A cheap number that changes when any card moves, resizes, recolours or is renamed: decides whether to rebuild. */
export function mix(hash: number, value: number): number {
  return (Math.imul(hash ^ (value | 0), 0x01000193) + Math.round((value % 1) * 1000)) | 0;
}

export function mixText(hash: number, text: string | undefined): number {
  if (!text) return mix(hash, 0);
  let h = mix(hash, text.length);
  for (let i = 0; i < text.length; i++) h = mix(h, text.charCodeAt(i));
  return h;
}

/** Obsidian keeps a canvas's zoom (log2 of the scale) between these two. */
export const MIN_ZOOM = -4;
export const MAX_ZOOM = 1;

/** The scale as a whole percentage: zoom 0 is 100 %, zoom -1 is 50 %. */
export function zoomPercent(zoom: number): number {
  return Math.round(Math.pow(2, zoom) * 100);
}

/**
 * A typed percentage as a zoom, clamped to what the canvas allows: "50", "50%", "50 %", "12,5".
 * Anything that is not a positive number gives null, and the field goes back to the current value.
 */
export function zoomFromPercent(text: string): number | null {
  const cleaned = text.replace(/%/g, '').replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(cleaned)) return null;
  const percent = Number(cleaned);
  if (!(percent > 0)) return null;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.log2(percent / 100)));
}
