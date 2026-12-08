/** An element's font as a canvas takes it: the computed shorthand carries a line height a canvas refuses. */
export function canvasFont(el: HTMLElement): string {
  const s = el.win.getComputedStyle(el);
  return `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
}

let meter: CanvasRenderingContext2D | null = null;
/** Width of `text` in `font`, px, without the page laid out (a canvas measures it). */
export function textWidth(text: string, font: string): number {
  meter ??= createEl('canvas').getContext('2d');
  if (!meter) return 0;
  meter.font = font;
  return meter.measureText(text).width;
}
