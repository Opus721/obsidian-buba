// The part of Obsidian's built-in canvas the map (src/canvas/map.ts) reads and drives. Obsidian does not publish
// these types; the names are measured in Obsidian 1.14.4 (app.js). Every use is guarded: a canvas without one of
// them gets no map instead of an error (isLiveCanvas).

export interface CanvasNodeLike {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  label?: string;
  getData?: () => { type?: string; label?: string };
}

export interface CanvasEdgeLike {
  from?: { node?: CanvasNodeLike; side?: string };
  to?: { node?: CanvasNodeLike; side?: string };
  color?: string;
}

export interface CanvasLike {
  /** Centre of the screen in canvas coordinates. */
  x: number;
  y: number;
  /** log2 of the scale; Obsidian keeps it between -4 and 1. */
  zoom: number;
  /** Where the smooth animation is heading. */
  tx: number;
  ty: number;
  tZoom: number;
  /** Screen offset from the centre a zoom eases around; null — around the centre. */
  zoomCenter?: { x: number; y: number } | null;
  nodes: Map<string, CanvasNodeLike>;
  edges: Map<string, CanvasEdgeLike>;
  selection: Set<unknown>;
  wrapperEl: HTMLElement;
  canvasControlsEl?: HTMLElement;
  canvasRect?: { width: number; height: number };
  getViewportBBox: () => { minX: number; minY: number; maxX: number; maxY: number };
  markViewportChanged: () => void;
  panTo: (x: number, y: number) => void;
  zoomBy: (delta: number, center?: { x: number; y: number }) => void;
  requestFrame: (...args: unknown[]) => unknown;
}

export function isLiveCanvas(c: unknown): c is CanvasLike {
  if (!c || typeof c !== 'object') return false;
  const o = c as Record<string, unknown>;
  return (
    o.nodes instanceof Map &&
    o.edges instanceof Map &&
    typeof (o.wrapperEl as { appendChild?: unknown } | undefined)?.appendChild === 'function' &&
    typeof o.getViewportBBox === 'function' &&
    typeof o.markViewportChanged === 'function' &&
    typeof o.panTo === 'function' &&
    typeof o.zoomBy === 'function' &&
    typeof o.requestFrame === 'function' &&
    typeof o.x === 'number' &&
    typeof o.y === 'number' &&
    typeof o.zoom === 'number'
  );
}
