//                                                                                                                 
//                                                                                                              
//                                                                                                            
//                                                                                                                   
//                                                                                                                 
//                                                                                                               
//                                                                        
import { setIcon } from 'obsidian';
import { iconButton } from './ui/icon-button.ts';

export interface RowAdd {
  readonly title: string;
  /** An always present section row has no fold arrow to replace. */
  readonly placement?: 'after-name';
  run(evt: MouseEvent): void;
}

/** Actions named by the module that drew the row. */
const named = new WeakMap<Element, RowAdd>();

/** Row `self` (`.tree-item-self`) shows a "+" with `add` under the pointer; `null` takes it away. */
export function setRowAdd(self: HTMLElement, add: RowAdd | null): void {
  if (add) named.set(self, add);
  else named.delete(self);
}

/** The action a module named for row `self`. */
export function rowAddOf(self: Element): RowAdd | undefined {
  return named.get(self);
}

/** The class of the floating element; a press on it is not a press on its row. */
export const ROW_ADD = 'buba-tree-row-add';
/** The arrow the "+" stands in for. */
const UNDER = 'mod-under-add';
/** The "+" in a row without an arrow: it takes the arrow's room. */
const NO_ARROW = 'mod-no-arrow';
const AFTER_NAME = 'mod-after-name';

export interface RowAddHost {
  /** The tree's field: rows under it get the "+". */
  readonly field: HTMLElement;
  /** Subscribes a DOM listener for the view's life (`registerDomEvent`). */
  listen<K extends keyof HTMLElementEventMap>(
    el: HTMLElement,
    type: K,
    listener: (evt: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void;
  /** The action of row `self`, `null` for a row without "+". */
  resolve(self: HTMLElement): RowAdd | null;
}

/**
 * Starts the "+" of the tree; returns the hide, for redraws that remove the row it stands in. The element is made
 * on the first hover.
 */
export function attachRowAdd(host: RowAddHost): () => void {
  const { field } = host;
  let el: HTMLElement | null = null;
  let button: HTMLElement | null = null;
  let row: HTMLElement | null = null;
  let add: RowAdd | null = null;
  let openedAt: { x: number; y: number } | null = null;
  /** The arrow under the "+", marked while it stands there. */
  let under: HTMLElement[] = [];
  const hide = (): void => {
    for (const each of under) each.removeClass(UNDER);
    under = [];
    row = null;
    add = null;
    el?.detach();
  };
  const build = (self: HTMLElement): HTMLElement => {
    const box = self.createDiv({ cls: ROW_ADD });
    const press = iconButton(box.createDiv({ cls: 'clickable-icon', attr: { role: 'button' } }));
    setIcon(press, 'plus');
    press.addEventListener('click', (evt) => {
      evt.stopPropagation();
      evt.preventDefault();
      const run = add;
      openedAt = { x: evt.clientX, y: evt.clientY };
      hide();
      run?.run(evt);
    });
    // The row under it neither opens, nor expands, nor shows its menu.
    for (const type of ['dblclick', 'mousedown', 'contextmenu'] as const)
      press.addEventListener(type, (evt) => evt.stopPropagation());
    button = press;
    return box;
  };
  const place = (self: HTMLElement, action: RowAdd): void => {
    if (self === row) return;
    hide();
    row = self;
    add = action;
    el ??= build(self);
    button?.setAttribute('aria-label', action.title);
    // CSS order puts it after the name and before the arrow and the count.
    self.insertBefore(el, self.firstChild);
    const afterName = action.placement === 'after-name';
    const arrow = afterName ? null : self.querySelector<HTMLElement>(':scope > .collapse-icon');
    el.toggleClass(NO_ARROW, !arrow);
    el.toggleClass(AFTER_NAME, afterName);
    if (arrow) {
      arrow.addClass(UNDER);
      under.push(arrow);
    }
  };
  const follow = (evt: PointerEvent): void => {
    if (evt.pointerType === 'touch') return;
    const at = evt.target as Element | null;
    if (at && el?.contains(at)) return;
    const self = at?.closest?.<HTMLElement>('.tree-item-self') ?? null;
    const action = self && field.contains(self) ? host.resolve(self) : null;
    if (self && action) place(self, action);
    else hide();
  };
  // A modal dismissal can expose the row and fire pointerover under an unmoved pointer. Wait for actual movement
  // in the tree after an action before placing the plus again.
  host.listen(field, 'pointerover', (evt) => {
    if (!openedAt) follow(evt);
  });
  host.listen(field, 'pointermove', (evt) => {
    if (!openedAt || evt.pointerType === 'touch') return;
    if (evt.clientX === openedAt.x && evt.clientY === openedAt.y) return;
    openedAt = null;
    follow(evt);
  });
  host.listen(field, 'pointerout', (evt) => {
    if (row && !row.contains(evt.relatedTarget as Node | null)) hide();
  });
  host.listen(field, 'pointerleave', () => hide());
  // The "+" stands in a row that can be dragged: a press on it that moves a little would drag the row's folder.
  // The drag starts on the row, not on the "+", so the press is remembered and the drag stopped before the row's
  // own listeners see it.
  let pressed = false;
  host.listen(field, 'pointerdown', (evt) => (pressed = !!el?.contains(evt.target as Node | null)), {
    capture: true,
  });
  host.listen(
    field,
    'dragstart',
    (evt) => {
      if (!pressed) return;
      evt.preventDefault();
      evt.stopPropagation();
    },
    { capture: true },
  );
  return hide;
}
