import { menuRow } from './popover.ts';

/** A row with an on/off switch in Obsidian's look. */
export function toggleRow(
  parent: HTMLElement,
  opts: { icon?: string; label: string; disabled?: boolean },
  on: boolean,
  onChange: (on: boolean) => void,
): HTMLElement {
  return menuRow(parent, { ...opts, toggle: on }, () => onChange(!on));
}

/** A row of several choices side by side (card layout, card size). */
export function choiceRow<T extends string>(
  parent: HTMLElement,
  label: string,
  choices: { id: T; label: string }[],
  current: T,
  onPick: (id: T) => void,
): void {
  const row = parent.createDiv({ cls: 'buba-base-pop-row buba-base-choice-row' });
  row.createSpan({ cls: 'buba-base-pop-label', text: label });
  const box = row.createDiv({ cls: 'buba-base-segments' });
  for (const c of choices) {
    const b = box.createDiv({
      cls: 'buba-base-segment' + (c.id === current ? ' is-active' : ''),
      text: c.label,
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onPick(c.id);
    });
  }
}
