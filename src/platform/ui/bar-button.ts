//                                                                                                                     
// the hairline, an icon 16 in the middle; and a group of buttons of one kind in one pill — segments 32 (the outer
// ones 34), a short line 1 × 12 between them, and only the glyph changes on hover. The look lives in classes, so a
// button another code draws (Obsidian's own toolbar items of a base) takes it too: `buba-bar-button` makes a circle,
// `buba-bar-seg` a segment, with `mod-first` / `mod-last` at the pill's rounded ends. A segment draws its own part of
// the pill's outline, so segments that stand side by side make one pill with no wrapper round them.
import { setIcon } from 'obsidian';
import './bar-button.css';

export interface BarButtonOptions {
  /** The tooltip and the name for a screen reader. */
  label: string;
  onClick?: (evt: MouseEvent) => void;
}

/**
 * Tags the actual hit target. Pass nativeKeyboard for host div controls, such as ExtraButtonComponent. `keepLook` —
 * only the keyboard (Tab, Enter, Space, the focus ring): a button with a look of its own keeps its colour and hover.
 */
export function barTarget<T extends HTMLElement>(
  el: T,
  { nativeKeyboard = false, keepLook = false } = {},
): T {
  if (el.hasClass('buba-bar-target') || el.hasClass('buba-bar-key')) return el;
  el.addClass(keepLook ? 'buba-bar-key' : 'buba-bar-target');
  if (nativeKeyboard) {
    el.setAttr('role', 'button');
    return el;
  }
  if (el.matches('button, a[href], input')) return el;
  if (!el.hasAttribute('role')) el.setAttr('role', 'button');
  if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
  el.addEventListener('keydown', (evt) => {
    if (
      evt.target !== el ||
      evt.defaultPrevented ||
      evt.isComposing ||
      evt.altKey ||
      evt.ctrlKey ||
      evt.metaKey ||
      evt.shiftKey
    )
      return;
    if (evt.key !== 'Enter' && evt.key !== ' ') return;
    evt.preventDefault();
    evt.stopPropagation();
    if (!evt.repeat && !el.matches(':disabled, [aria-disabled="true"], .is-disabled')) el.click();
  });
  return el;
}

/** A round bar button with `icon` in `parent`; `cls` — the module's class for its place. */
export function barButton(parent: HTMLElement, icon: string, opts: BarButtonOptions, cls = ''): HTMLElement {
  const b = barTarget(
    parent.createDiv({
      cls: cls ? `buba-bar-button ${cls}` : 'buba-bar-button',
      attr: { role: 'button', 'aria-label': opts.label },
    }),
  );
  setIcon(b, icon);
  const onClick = opts.onClick;
  if (onClick) b.addEventListener('click', (evt) => onClick(evt));
  return b;
}

/* 
                                                                                                                     
                                                                                                               
                                                                   
 */
export function asSegments(items: readonly HTMLElement[]): void {
  const alone = items.length === 1;
  items.forEach((el, i) => {
    el.toggleClass('buba-bar-seg', !alone);
    el.toggleClass('buba-bar-button', alone);
    el.toggleClass('mod-first', !alone && i === 0);
    el.toggleClass('mod-last', !alone && i === items.length - 1);
  });
}
