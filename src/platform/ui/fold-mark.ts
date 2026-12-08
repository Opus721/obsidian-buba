//                                                                                                                   
//                                                                                                                    
// down; folded, it is turned −90° and points right, in the fold's 180 ms. One shape, one meaning: «›» opens the next
// page or window, «⌄» a dropdown. Our own mark — Obsidian's right-triangle is a stroked chevron, the dropdown's shape —
// drawn in the quiet colour. Obsidian's own collapse icons (note headings, the native explorer) are not restyled.
import './fold-mark.css';

/**
 * Puts the triangle into `el` in place of what it held, keeping `el` and its classes: a tree row's `collapse-icon`
 * stays where its layout put it, only its picture changes. Folding is the class `is-collapsed` on `el` (Obsidian's
 * name) or `is-folded`.
 */
export function drawFoldTriangle(el: HTMLElement): SVGSVGElement {
  el.empty();
  const svg = el.createSvg('svg', {
    cls: 'buba-fold-triangle',
    attr: { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
  });
  svg.createSvg('path', { attr: { d: 'M4.5 5.875h7L8 10.125Z' } });
  return svg;
}

/** A native disclosure control. The caller supplies the label, count and layout around its fold mark. */
export function foldButton(parent: HTMLElement, cls: string, open: boolean): HTMLButtonElement {
  return parent.createEl('button', {
    cls: `buba-fold-button ${cls}`,
    attr: { type: 'button', 'aria-expanded': String(open) },
  });
}

/** A fold mark in `parent`: the triangle in a 16 box, open or folded. `cls` — the module's class for its place. */
export function foldMark(parent: HTMLElement, open: boolean, cls = ''): HTMLElement {
  const el = parent.createSpan({ cls: cls ? `buba-fold-mark ${cls}` : 'buba-fold-mark' });
  drawFoldTriangle(el);
  setFolded(el, !open);
  return el;
}

/** Turns a fold mark (or a `collapse-icon` holding the triangle) to folded or open. */
export function setFolded(el: HTMLElement, folded: boolean): void {
  el.toggleClass('is-folded', folded);
}
