import { setIcon } from 'obsidian';

/** Draws the same filled cross in a Buba close, clear or remove control. */
export function setCrossIcon(el: HTMLElement): void {
  el.empty();
  const svg = el.createSvg('svg', {
    cls: ['svg-icon', 'buba-cross-icon'],
    attr: { viewBox: '0 0 24 24', fill: 'currentColor', stroke: 'none', 'aria-hidden': 'true' },
  });
  svg.createSvg('path', {
    attr: {
      d: 'M12 10.3 17.15 5.15a1.2 1.2 0 0 1 1.7 1.7L13.7 12l5.15 5.15a1.2 1.2 0 0 1-1.7 1.7L12 13.7l-5.15 5.15a1.2 1.2 0 0 1-1.7-1.7L10.3 12 5.15 6.85a1.2 1.2 0 0 1 1.7-1.7Z',
    },
  });
}

/** An explicit close, clear or remove icon. A user-chosen Lucide x keeps its original drawing. */
export const actionCross = Symbol('actionCross');
export type ActionIcon = string | typeof actionCross;

export function setActionIcon(el: HTMLElement, icon: ActionIcon): void {
  if (icon === actionCross) setCrossIcon(el);
  else setIcon(el, icon);
}
