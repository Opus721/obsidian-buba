//                                                                                                                  
//                                                                                                                    
// large window's foot; 12 at the sides; 13/500 in the very middle; no line, no shadow. Its name says what will happen.
import { setIcon } from 'obsidian';
import './text-button.css';

export type TextButtonKind = 'main' | 'normal' | 'quiet';

export interface TextButtonOptions {
  /** A large window's foot: 32 high. */
  foot?: boolean;
  /** A Lucide icon before the text, 16. */
  icon?: string;
  onClick?: (evt: MouseEvent) => void;
}

/** A button of `kind` in `parent`; `cls` — the module's class for its place, not its look. */
export function textButton(
  parent: HTMLElement,
  text: string,
  kind: TextButtonKind,
  opts: TextButtonOptions = {},
  cls = '',
): HTMLButtonElement {
  const b = parent.createEl('button', {
    cls: ['buba-text-button', `mod-${kind}`, opts.foot ? 'mod-foot' : '', cls].filter(Boolean).join(' '),
    attr: { type: 'button' },
  });
  // The row of foot buttons is named for its look on a phone's sheet (buba-modal.css): found by a `:has()` on any
  //                                                                                                                  
  if (opts.foot) parent.addClass('buba-foot-row');
  if (opts.icon) setIcon(b.createSpan({ cls: 'buba-text-button-icon' }), opts.icon);
  b.createSpan({ text });
  const onClick = opts.onClick;
  if (onClick) b.addEventListener('click', (evt) => onClick(evt));
  return b;
}
