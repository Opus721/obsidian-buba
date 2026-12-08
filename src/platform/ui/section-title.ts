//                                                                                                                   
//                                                                                                                 
//                                                                                                                 
// the rows they head. A module takes them from here and writes no styles of its own for the role; its own class may
// only place it.
import './section-title.css';

/** A section's title in `parent`: 13/600, main colour. `cls` — the module's class for its place, not its look. */
export function sectionTitle(parent: HTMLElement, text: string, cls = ''): HTMLElement {
  return parent.createDiv({ cls: cls ? `buba-section-title ${cls}` : 'buba-section-title', text });
}

export interface GroupTitleOptions {
  /** The first group of a window: 4 above it instead of the group's gap of 16. */
  first?: boolean;
  /** Inside a menu or a window, whose rows have a side padding: the title takes it, so its text stands on theirs. */
  inset?: boolean;
  /*                                                                                        */
  action?: { text: string; onClick: () => void };
}

/* 
                                                                                                                     
                                                                                                                      
                       
 */
export function groupTitle(
  parent: HTMLElement,
  text: string,
  cls = '',
  opts: GroupTitleOptions = {},
): HTMLElement {
  const classes = ['buba-group-title'];
  if (opts.first) classes.push('mod-first');
  if (opts.inset) classes.push('mod-inset');
  if (cls) classes.push(cls);
  const el = parent.createDiv({ cls: classes.join(' ') });
  el.createSpan({ cls: 'buba-group-title-text', text });
  const action = opts.action;
  if (action) {
    const a = el.createSpan({ cls: 'buba-group-title-action', text: action.text, attr: { role: 'button' } });
    a.addEventListener('click', (evt) => {
      evt.stopPropagation();
      action.onClick();
    });
  }
  return el;
}
