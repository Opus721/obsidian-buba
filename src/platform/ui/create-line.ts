// Shared compact creation row. Hosts own Enter, Escape and persistence.
import { setIcon } from 'obsidian';
import { iconButton } from './icon-button.ts';
import './create-line.css';
export function createLine(parent: HTMLElement, label: string, placeholder: string, submit: () => void) {
  const row = parent.createDiv({ cls: 'buba-create-line' });
  const input = row.createEl('input', {
    cls: 'buba-create-line-input',
    attr: { type: 'text', placeholder, 'aria-label': label },
  });
  const button = iconButton(
    row.createEl('button', {
      cls: 'clickable-icon buba-create-line-submit',
      attr: { type: 'button', 'aria-label': label },
    }),
  );
  setIcon(button, 'plus');
  button.addEventListener('click', submit);
  return { row, input, button };
}
