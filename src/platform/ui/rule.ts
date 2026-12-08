//                                                                                                                   
// to edge, 4 above and 4 below. Two places only: under a picker's head, and instead of a title before a group with no
//                                                                                                                   
// title never stand together; rows of one group are never split by it; a page's blocks and a panel's sections have none.
import './rule.css';

/** A separator in `parent` (a window whose padding is `--buba-pad`, which it spans). */
export function rule(parent: HTMLElement, cls = ''): HTMLElement {
  return parent.createDiv({ cls: cls ? `buba-rule ${cls}` : 'buba-rule', attr: { role: 'separator' } });
}
