//                                                                                                                
// active one stands lighter with the main text 500, the others quiet 400 without a fill. Not a toggle (on and off)
//                                                                                                           
import './segmented.css';

export interface Segment<T extends string> {
  value: T;
  label: string;
  renderIcon?: (item: HTMLElement) => void;
}

/** A switch in `parent`; `onChange` gets the value a press chose. Returns the switch, `set` turns it from outside. */
export function segmented<T extends string>(
  parent: HTMLElement,
  segments: readonly Segment<T>[],
  current: T,
  onChange: (value: T) => void,
  cls = '',
): { el: HTMLElement; set: (value: T) => void } {
  const el = parent.createDiv({
    cls: cls ? `buba-segmented ${cls}` : 'buba-segmented',
    attr: { role: 'radiogroup' },
  });
  const items = segments.map(({ value, label, renderIcon }) => {
    const item = el.createSpan({ cls: 'buba-segment', attr: { role: 'radio' } });
    if (renderIcon) {
      item.setAttr('aria-label', label);
      renderIcon(item);
    } else {
      item.setText(label);
    }
    item.addEventListener('click', () => {
      if (value === now) return;
      set(value);
      onChange(value);
    });
    return { value, item };
  });
  let now = current;
  const set = (value: T): void => {
    now = value;
    for (const { value: v, item } of items) {
      item.toggleClass('is-active', v === value);
      item.setAttr('aria-checked', String(v === value));
      item.tabIndex = v === value ? 0 : -1;
    }
  };
  set(current);
  el.addEventListener('keydown', (evt) => {
    if (evt.defaultPrevented || evt.isComposing || evt.altKey || evt.ctrlKey || evt.metaKey || evt.shiftKey)
      return;
    const at = items.findIndex(({ item }) => item === evt.target);
    if (at < 0) return;
    if (evt.key === ' ' || evt.key === 'Enter') {
      evt.preventDefault();
      evt.stopPropagation();
      items[at]?.item.click();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(evt.key)) return;
    const rtl = el.win.getComputedStyle(el).direction === 'rtl';
    const step =
      evt.key === 'ArrowDown' || evt.key === (rtl ? 'ArrowLeft' : 'ArrowRight')
        ? 1
        : evt.key === 'ArrowUp' || evt.key === (rtl ? 'ArrowRight' : 'ArrowLeft')
          ? -1
          : 0;
    if (!step && evt.key !== 'Home' && evt.key !== 'End') return;
    evt.preventDefault();
    evt.stopPropagation();
    const next = evt.key === 'Home' ? 0 : evt.key === 'End' ? items.length - 1 : at + step;
    const selected = items[(next + items.length) % items.length];
    selected?.item.focus();
    selected?.item.click();
  });
  return { el, set };
}
