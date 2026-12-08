/** Native and custom Lucide glyphs have different amounts of empty space in the same 24 px viewBox.
 * Fit the longest painted side to the marker square. Other views keep the original SVG and its proportions. */
export function fitListGlyphs(list: HTMLElement, compact: boolean): void {
  const pending = new Map<SVGSVGElement, string>();
  const visible = compact
    ? '.buba-base-list-row[data-stack] .mod-right .is-field-icon > .buba-base-list-compact-marker:not(.mod-standard-mark)'
    : '.buba-base-list-row[data-stack] .mod-right .buba-stack-field:not(.is-field-icon) .buba-chip-row .buba-base-rel-icon';
  for (const svg of list.querySelectorAll<SVGSVGElement>(`${visible} svg[viewBox="0 0 24 24"]`)) {
    const key = [...svg.classList].find((cl) => cl.startsWith('lucide-'));
    let fit = key && fitted.get(key);
    if (!fit) {
      const box = svg.getBBox();
      if (!box.width && !box.height) continue; // A column currently in overflow.
      const style = list.win.getComputedStyle(svg);
      const stroke = style.stroke === 'none' ? 0 : parseFloat(style.strokeWidth) || 0;
      const side = Math.max(box.width, box.height) + stroke;
      fit = [box.x + (box.width - side) / 2, box.y + (box.height - side) / 2, side, side].join(' ');
      if (key) fitted.set(key, fit);
    }
    pending.set(svg, fit);
  }
  // Measure the visible glyphs together before changing any of their viewports.
  for (const [svg, fit] of pending) svg.setAttribute('viewBox', fit);
}
const fitted = new Map<string, string>();

/** Centre a priority triangle between the status circle and Lucide file-text in the mounted phone row.
 * Read the stationary frames, so a resize never compounds the previous translation. */
export function phonePriorityShift(row: HTMLElement): number | undefined {
  const marks = row.querySelector<HTMLElement>('.mod-left');
  if (!marks) return;
  const status = Array.from(marks.querySelectorAll<SVGSVGElement>('.buba-base-status-mark > svg'))
    .map((svg) => svg.getBoundingClientRect())
    .find((rect) => rect.width > 0);
  const priority = marks.querySelector('.buba-base-priority-mark')?.getBoundingClientRect();
  const file = row.querySelector('.buba-base-title-icon > svg.lucide-file-text')?.getBoundingClientRect();
  if (!status || !priority?.width || !file?.width) return;
  const stroke = parseFloat(row.win.getComputedStyle(marks).getPropertyValue('--buba-task-mark-outline'));
  if (!Number.isFinite(stroke)) return;
  // The status ring has radius 6 on a 16-unit grid and a non-scaling stroke. The standard file path
  // has three blank units at each edge of its 24-unit viewport, including the stroke.
  const forward = file.left > status.left;
  const radius = (status.width * 6) / 16 + stroke / 2;
  const statusEdge = status.left + status.width / 2 + (forward ? radius : -radius);
  const inset = (file.width * 3) / 24;
  const fileEdge = forward ? file.left + inset : file.right - inset;
  return (statusEdge + fileEdge - priority.left - priority.right) / 2;
}
