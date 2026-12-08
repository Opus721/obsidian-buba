//                                                                                                                  
// filter, the gallery. The colour comes from the one palette (core/bases/colors.ts, core/marks/mark.ts).
import './color-dot.css';

/** A dot of colour `css` in `parent`; `cls` — the module's class for its place, not its look. */
export function colorDot(parent: HTMLElement, css: string, cls = ''): HTMLElement {
  return parent.createSpan({
    cls: cls ? `buba-color-dot ${cls}` : 'buba-color-dot',
    attr: { style: `--buba-dot: ${css}` },
  });
}

/* 
                                                                                                                     
                                                                                                                       
                                             
 */
export function colorCircle(parent: HTMLElement, css: string, label: string, cls = ''): HTMLElement {
  return parent.createSpan({
    cls: cls ? `buba-color-circle ${cls}` : 'buba-color-circle',
    attr: { style: `--buba-dot: ${css}`, role: 'button', tabindex: '0', 'aria-label': label },
  });
}
