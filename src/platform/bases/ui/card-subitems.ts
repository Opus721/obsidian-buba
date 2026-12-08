// One line of direct children, also used for the board settings example.
import { setIcon } from 'obsidian';
import { moreChipWidth } from '../../../core/bases/chip-fit.ts';
import { childChipPreview } from '../../../core/bases/linked-rows.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { renderRelationChip } from '../../ui/chip.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';
import { renderIcon } from './icon.ts';

export function childCountButton(parent: HTMLElement, total: number, open?: (anchor: HTMLElement) => void) {
  const button = parent.createEl('button', {
    cls: 'buba-base-card-subcount',
    attr: { type: 'button', 'aria-haspopup': 'dialog', 'aria-label': t('subItemsCount', { count: total }) },
  });
  setIcon(
    button.createSpan({ cls: 'buba-base-card-subicon', attr: { 'aria-hidden': 'true' } }),
    'corner-down-right',
  );
  const number = button.createSpan({ text: String(total) });
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    open?.(button);
  });
  return { button, number };
}

interface ChildLink {
  title: string;
  icon?: unknown;
  path?: string;
  open?: () => void;
}

const fits = new WeakMap<Element, (width: number) => void>();
const observers = new WeakMap<Window, ResizeObserver>();

export function renderChildLinks(
  parent: HTMLElement,
  total: number,
  childAt: (index: number) => ChildLink,
  open?: (anchor: HTMLElement) => void,
): void {
  if (!total) return;
  const box = parent.createDiv({ cls: 'buba-base-card-subitems buba-relation-chips' });
  const { button, number } = childCountButton(box, total, open);
  const links: HTMLElement[] = [];
  const widths: number[] = [];
  let lastWidth = -1;
  const fit = (room: number) => {
    if (room <= 0 || room === lastWidth) return;
    lastWidth = room;
    const style = box.win.getComputedStyle(box);
    const gap = parseFloat(style.columnGap) || 0;
    // Each link has at least this inline size. A thousand children need no more probes than ten thousand.
    const minimum = parseFloat(style.getPropertyValue('--buba-child-link-min'));
    const candidates = Math.min(total, Math.max(1, Math.ceil(room / (minimum + gap))));
    for (let i = links.length; i < candidates; i++) {
      const child = childAt(i);
      const link = renderRelationChip(box, {
        cls: 'buba-base-card-subitem is-measuring',
        label: child.title,
        attr: child.path ? { role: 'link', tabindex: '0', 'data-buba-open': child.path } : {},
        icon: (slot) => renderIcon(slot, child.icon, 'file-text'),
      });
      const openChild = child.open;
      if (openChild) {
        link.addEventListener('click', (event) => {
          event.stopPropagation();
          openChild();
        });
        pressByKeys(link);
      }
      box.insertBefore(link, button);
      links.push(link);
    }
    for (let i = widths.length; i < links.length; i++) widths.push(links[i]!.getBoundingClientRect().width);
    const { kept, firstWidth } = childChipPreview(widths, total, room, gap, moreChipWidth);
    const active = box.ownerDocument.activeElement;
    const hidesFocus = links.some((link, i) => i >= kept && link === active);
    for (const [i, link] of links.entries()) {
      link.removeClass('is-measuring');
      link.hidden = i >= kept;
    }
    if (firstWidth === null) box.style.removeProperty('--buba-first-child-width');
    else box.setCssProps({ '--buba-first-child-width': firstWidth + 'px' });
    const hidden = total - kept;
    button.hidden = hidden === 0;
    button.toggleClass('is-more', kept > 0);
    if (kept && hidden) button.setCssProps({ '--buba-child-count-width': moreChipWidth(hidden) + 'px' });
    number.setText(kept ? '+' + hidden : String(total));
    if (hidesFocus) button.focus({ preventScroll: true });
    else if (!hidden && active === button) links[0]?.focus({ preventScroll: true });
  };
  fits.set(box, fit);
  let observer = observers.get(box.win);
  if (!observer) {
    observer = new (box.win as Window & typeof window).ResizeObserver((entries, self) => {
      for (const { target, contentRect } of entries) {
        if (!target.isConnected) self.unobserve(target);
        else fits.get(target)?.(contentRect.width);
      }
    });
    observers.set(box.win, observer);
  }
  observer.observe(box);
}
