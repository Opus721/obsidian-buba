//                                                                                                              
// (13; 12.5), (1; 12.5), corners rounded by 1. Three steps of fill, told apart at the real size:
// low — the outline, medium — filled from the bottom up to the height 5, high — whole; urgent — whole and orange, the
//                                                                                      
//
// The shape lives in `SHAPE` alone: the bars or the diamond of the page's spare variants would be another `SHAPE`
// here, and every place that shows a priority (a cell, a card, a list row, a picker, a filter, the row page) follows.
import { addIcon, removeIcon, type Plugin } from 'obsidian';
import './priority-mark.css';

export type PriorityLevel = 'urgent' | 'high' | 'medium' | 'low';

/** The mark's shape on its 14 grid: `inner` — the outline's inner edge (the shape inset by 1; grown back by a round
 * stroke of 2 it gives the outer edge rounded by 1); `cut` — where «medium» is filled from, down. */
const SHAPE = {
  //                                                                                   
  inner: '7 3.5883 11.3155 11.5 2.6845 11.5',
  cut: 12.5 - 5,
} as const;

const RADIUS = 1;
const SIZE = 14;

/** Offset each clockwise edge by the radius and connect successive edges with round joins. */
function roundedOuterPath(points: string, radius = RADIUS): string {
  const coords = points.split(' ').map(Number);
  const vertices = coords.filter((_, i) => i % 2 === 0).map((x, i) => ({ x, y: coords[2 * i + 1]! }));
  const edges = vertices.map((from, i) => {
    const to = vertices[(i + 1) % vertices.length]!;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const dx = ((to.y - from.y) * radius) / length;
    const dy = ((from.x - to.x) * radius) / length;
    return { from: `${from.x + dx} ${from.y + dy}`, to: `${to.x + dx} ${to.y + dy}` };
  });
  return (
    `M${edges[0]!.from}` +
    edges
      .map((edge, i) => `L${edge.to}A${radius} ${radius} 0 0 1 ${edges[(i + 1) % edges.length]!.from}`)
      .join('') +
    'Z'
  );
}

const OUTER = roundedOuterPath(SHAPE.inner);
const OUTLINE = `${OUTER}M${SHAPE.inner}Z`;

/** Obsidian wraps custom icon content in a 100-unit SVG. */
export function registerPriorityIcon(plugin: Plugin): void {
  const id = 'buba-priority';
  addIcon(
    id,
    `<path transform="scale(${100 / SIZE})" d="${OUTLINE}" fill="currentColor" fill-rule="evenodd" stroke="none"/>`,
  );
  plugin.register(() => removeIcon(id));
}

let seq = 0;

/** The mark of `level` (or the dash of none) in `parent`; `cls` — the module's class for its place. */
export function priorityMark(parent: HTMLElement, level: PriorityLevel | null, cls = ''): HTMLElement {
  const box = parent.createSpan({ cls: `buba-priority-mark is-${level ?? 'none'}${cls ? ` ${cls}` : ''}` });
  const svg = box.createSvg('svg', {
    attr: {
      viewBox: '0 0 14 14',
      'aria-hidden': 'true',
    },
  });
  if (!level) {
    svg.createSvg('rect', { attr: { x: 3, y: 6.25, width: 8, height: 1.5, rx: 0.75 } });
    return box;
  }
  if (level === 'high' || level === 'urgent') {
    svg.createSvg('path', { attr: { d: OUTER } });
    return box;
  }
  const id = `buba-prio-${++seq}`;
  const clip = svg.createSvg('defs').createSvg('clipPath', { attr: { id } });
  clip.createSvg('path', { attr: { d: OUTER } });
  const ink = svg.createSvg('g', { attr: { 'clip-path': `url(#${id})` } });
  ink.createSvg('path', { attr: { d: OUTER, class: 'buba-priority-outline' } });
  if (level === 'medium') {
    ink.createSvg('rect', {
      attr: { x: 0, y: SHAPE.cut, width: SIZE, height: SIZE - SHAPE.cut },
    });
  }
  return box;
}
