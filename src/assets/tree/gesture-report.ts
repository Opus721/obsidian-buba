import * as Obsidian from 'obsidian';
import { t } from '../../core/i18n/dict/tree-gesture.ts';
import { recordTreeGesture } from './gesture-recording.ts';
import type { DrawerDecision } from './drawer-scroll.ts';
import { writeClipboardText } from '../../platform/clipboard.ts';

declare const __BUBA_COMMIT__: string;

export function armGestureReport(app: Obsidian.App, root: HTMLElement, files = false) {
  let modal: Obsidian.Modal | null = null;
  let recorder: ReturnType<typeof recordTreeGesture> | null = recordTreeGesture(
    root,
    __BUBA_COMMIT__,
    (report) => {
      recorder = null;
      modal = showGestureReport(app, report + '\nObsidian ' + Obsidian.apiVersion, () => {
        modal = null;
      });
    },
    files,
  );
  new Obsidian.Notice(t('ready'));
  return {
    decision: (reason: DrawerDecision) => recorder?.decision(reason),
    folderSelected: (row: Element) => recorder?.folderSelected(row),
    stop() {
      recorder?.stop();
      recorder = null;
      modal?.close();
    },
  };
}

function showGestureReport(app: Obsidian.App, report: string, closed: () => void): Obsidian.Modal {
  const modal = new Obsidian.Modal(app);
  modal.setTitle(t('title'));
  const copy = modal.contentEl.createEl('button', { text: t('copy'), cls: 'mod-cta' });
  const text = modal.contentEl.createEl('textarea', {
    cls: 'buba-tree-gesture-report',
    attr: {
      readonly: true,
      rows: 10,
      'aria-label': t('title'),
    },
  });
  text.value = report;
  copy.addEventListener('click', () => {
    void writeClipboardText(report, modal.contentEl.win).then(
      () => new Obsidian.Notice(t('copied')),
      () => {
        text.focus();
        text.select();
        new Obsidian.Notice(t('manual'));
      },
    );
  });
  modal.onClose = closed;
  modal.open();
  return modal;
}
