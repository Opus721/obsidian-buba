// "Agent work" file panel section (`buba-work`, order 49, after "Used in generations", before comments): the
// file's agent work log, newest note first. A note is a quiet heading row, who and when (the
// full date as the hover tooltip) with a cross that deletes the note, then its text, clamped to six lines with
// "Show all", like the prompt. "Copy for agent" on the section heading copies the whole log as JSON. Shown only
// for one file with notes. Everything from a note is text (`createEl`, `createSpan`).
import { Notice, type Plugin } from 'obsidian';
import { t } from '../core/i18n/dict/generation.ts';
import { formatDateTime, formatRelative } from '../core/inspector/date.ts';
import { WORK_SECTION, type PanelSection } from '../core/inspector/events.ts';
import type { WorkNote } from '../core/storage/work.ts';
import { actionCross, setActionIcon, type ActionIcon } from '../platform/ui/cross-icon.ts';
import { iconButton } from '../platform/ui/icon-button.ts';
import { obsidianLanguage } from '../platform/locale.ts';
import { settingsOf } from '../platform/settings.ts';
import { confirm } from '../platform/bases/ui/confirm.ts';
import { workStorage, type WorkStorage } from '../platform/work.ts';
import { foldHeading } from './fold.ts';
import { copy } from './thumbs.ts';

export const WORK_SECTION_ID = WORK_SECTION;
const FOLD_KEY = 'buba-work-folded';

/**
 * The log for another agent, oldest first, as JSON like the passport's "Copy for agent": a note's text cannot
 * pass itself off as another note, as it could in plain text.
 */
export function workText(notes: readonly WorkNote[]): string {
  return JSON.stringify(
    notes.map(({ at, by, text }) => (by === undefined ? { at, text } : { at, by, text })),
    null,
    2,
  );
}

export function workSection(plugin: Plugin): PanelSection {
  const { app } = plugin;
  /** Unfolded note texts; reset when another file is shown, like the prompt. */
  const expanded = new Set<string>();
  let shown: string | null = null;

  return {
    id: WORK_SECTION_ID,
    order: 49,
    render(el, paths) {
      const [only] = paths;
      const storage = workStorage(plugin);
      if (only === undefined || paths.length > 1 || !storage) {
        el.hide();
        return;
      }
      if (only !== shown) expanded.clear();
      shown = only;
      const draw = (): void => {
        el.empty();
        const notes = storage.work(only);
        if (!notes.length) {
          el.hide();
          return;
        }
        el.show();
        const folded = foldHeading(app, el, FOLD_KEY, t('workTitle'), String(notes.length), draw, (tools) =>
          toolButton(tools, 'bot', t('copyForAgent'), () => void copy(workText(notes), t('workCopied'))),
        );
        if (folded) return;
        const now = Date.now();
        for (const note of [...notes].reverse())
          drawNote(plugin, el, storage, only, note, now, expanded, draw);
      };
      draw();
      return storage.onChange((changed) => {
        if (changed.includes(only)) draw();
      });
    },
  };
}

function drawNote(
  plugin: Plugin,
  el: HTMLElement,
  storage: WorkStorage,
  path: string,
  note: WorkNote,
  now: number,
  expanded: Set<string>,
  redraw: () => void,
): void {
  const look = settingsOf(plugin);
  const language = obsidianLanguage();
  const ms = Date.parse(note.at);
  const head = el.createDiv({ cls: 'buba-gen-label buba-work-head' });
  const meta = head.createSpan({
    cls: 'buba-gen-label-text',
    attr: { 'aria-label': formatDateTime(ms, language, look) },
  });
  if (note.by) meta.createSpan({ cls: 'buba-work-by', text: note.by });
  meta.createSpan({ text: `${note.by ? ' · ' : ''}${formatRelative(ms, now, language, look)}` });
  toolButton(head, actionCross, t('workDelete'), () => {
    const text = note.text.length > 160 ? note.text.slice(0, 160) + '…' : note.text;
    confirm(plugin.app, t('workDelete'), [text], t('workDelete'), () => {
      void storage.removeWork(path, note.id).catch((error: unknown) => {
        console.error('Buba: work note not deleted', error);
        new Notice(t('workDeleteFailed'));
      });
    });
  });

  const box = el.createDiv({ cls: 'buba-gen-text' });
  const body = box.createDiv({ cls: 'buba-gen-text-body', text: note.text });
  const open = expanded.has(note.id);
  if (!open) body.addClass('is-clamped');
  const more = el.createEl('button', {
    cls: 'buba-gen-more',
    text: open ? t('showLess') : t('showAll'),
    attr: { type: 'button' },
  });
  more.addEventListener('click', () => {
    if (expanded.has(note.id)) expanded.delete(note.id);
    else expanded.add(note.id);
    redraw();
  });
  // "Show all" only when the text is cut; a hidden panel measures zero and keeps the button.
  if (!open)
    window.requestAnimationFrame(() => {
      if (body.clientHeight > 0 && body.scrollHeight <= body.clientHeight + 1) more.hide();
    });
}

/** An icon button with Obsidian's `.clickable-icon` look, as on the "Generation" heading: no outline. */
function toolButton(parent: HTMLElement, icon: ActionIcon, label: string, run: () => void): void {
  const button = iconButton(
    parent.createEl('button', { cls: 'clickable-icon', attr: { type: 'button', 'aria-label': label } }),
    'medium',
  );
  setActionIcon(button, icon);
  button.addEventListener('click', run);
}
