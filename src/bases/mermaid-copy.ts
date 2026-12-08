import { Notice, setIcon } from 'obsidian';
import { t } from '../core/i18n/dict/bases-mermaid-viewer.ts';
import { writeClipboardText } from '../platform/clipboard.ts';
import './mermaid-copy.css';

const feedback = new WeakMap<HTMLButtonElement, { reset?: number }>();

/** Copy on every activation. Keep the button's action label and nearby controls available during feedback. */
export async function copyMermaidText(button: HTMLButtonElement, text: string): Promise<void> {
  const win = button.win;
  const previous = feedback.get(button);
  if (previous?.reset !== undefined) {
    win.clearTimeout(previous.reset);
    setIcon(button, 'copy');
  }
  const current: { reset?: number } = {};
  feedback.set(button, current);
  const bar = button.parentElement;
  const status =
    bar?.querySelector<HTMLElement>(':scope > .buba-mermaid-copy-status') ??
    bar?.createSpan({
      cls: 'buba-mermaid-copy-status',
      attr: { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
    });
  status?.setText('');
  try {
    await writeClipboardText(text, win);
  } catch {
    if (feedback.get(button) === current) {
      feedback.delete(button);
      new Notice(t('failed'));
    }
    return;
  }
  if (feedback.get(button) !== current || !button.isConnected) return;
  setIcon(button, 'check');
  status?.setText(t('copied'));
  current.reset = win.setTimeout(() => {
    feedback.delete(button);
    if (!button.isConnected) return;
    setIcon(button, 'copy');
    status?.setText('');
  }, 1400);
}
