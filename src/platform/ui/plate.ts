//                                                                                                                    
// the ground, rounded 8, no line and no shadow. The pinned properties of a page, a board's column, a thread in the
// window on a tile. Its padding is the place's: 12 and 16 by default, as the pinned properties.
import './plate.css';

/** A plate in `parent`; `cls` — the module's class for its place (its padding, its width), not its look. */
export function plate(parent: HTMLElement, cls = ''): HTMLElement {
  return parent.createDiv({ cls: cls ? `buba-plate ${cls}` : 'buba-plate' });
}
