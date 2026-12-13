import { setIcon } from 'obsidian';
import { iconButton } from './icon-button.ts';
import './link-row.css';

/** One link with an independent action button. Each has its own keyboard and touch target. */
export function linkRow(title: string, menuLabel: string) {
  const row = createSpan({ cls: 'buba-link-row' });
  const open = row.createEl('button', { cls: 'buba-link-row-open', attr: { type: 'button' } });
  const icon = open.createSpan({ cls: 'buba-link-row-icon' });
  open.createSpan({ cls: 'buba-link-row-title', text: title });
  const more = iconButton(
    row.createEl('button', {
      cls: 'clickable-icon buba-link-row-more',
      attr: { type: 'button', 'aria-label': menuLabel, 'aria-haspopup': 'menu' },
    }),
  );
  setIcon(more, 'more-horizontal');
  return { row, open, icon, more };
}
