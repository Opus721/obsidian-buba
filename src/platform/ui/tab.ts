//                                                                                                                  
// high, 8 at the icon's side and 10 at the text's, 6 between them; the icon in the text's colour (its own colour only
// where the user chose it). The active tab — a quiet fill and the main text 500; the rest quiet 400 without a fill.
import { setIcon } from 'obsidian';
import './tab.css';

export interface TabOptions {
  /** A Lucide icon before the text, 16. */
  icon?: string;
  active?: boolean;
  onClick?: (evt: MouseEvent) => void;
}

/** A tab in `parent`; `cls` — the module's class for its place. */
export function tab(parent: HTMLElement, text: string, opts: TabOptions = {}, cls = ''): HTMLElement {
  const el = parent.createDiv({
    cls: ['buba-tab', opts.icon ? 'has-icon' : '', opts.active ? 'is-active' : '', cls]
      .filter(Boolean)
      .join(' '),
    attr: { role: 'tab', 'aria-selected': String(!!opts.active) },
  });
  if (opts.icon) setIcon(el.createSpan({ cls: 'buba-tab-icon' }), opts.icon);
  el.createSpan({ cls: 'buba-tab-text', text });
  const onClick = opts.onClick;
  if (onClick) el.addEventListener('click', (evt) => onClick(evt));
  return el;
}
