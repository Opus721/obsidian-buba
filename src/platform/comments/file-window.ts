//                                                                                                             
// file's discussions — the one thread view (threads.ts) with its open threads, «Resolved», answers and «Add a
// comment…». Not modal: Esc and a click outside close it, a typed draft stays with the file while Obsidian runs.
// The grid opens it from the tile's badge and from «Comment» of the file menu.
import type { Plugin } from 'obsidian';
import type { FileMarks } from '../../core/storage/types.ts';
import { Popover } from '../bases/ui/popover.ts';
import { t } from '../../core/i18n/dict/inspector.ts';
import { drawMarkRow } from './mark-row.ts';
import { newThreadsState, openDiscussions, type ThreadStorage, type ThreadsState } from './threads.ts';

/** Drafts and opened threads by file, kept while Obsidian runs: a window closed by a click outside loses nothing. */
const states = new Map<string, ThreadsState>();

export function openFileWindow(
  plugin: Plugin,
  storage: ThreadStorage & FileMarks,
  anchor: HTMLElement | DOMRect,
  path: string,
  opts: { focus?: boolean } = {},
): void {
  const pop = new Popover(plugin.app, anchor, 'buba-base-thread-pop buba-file-window', 380);
  let state = states.get(path);
  if (!state) states.set(path, (state = newThreadsState()));
  const marks = pop.el.createDiv({ cls: 'buba-file-window-marks' });
  const drawMarks = (): void => {
    marks.empty();
    drawMarkRow(marks, storage, [path], drawMarks);
  };
  drawMarks();
  let open = true;
  const panel = openDiscussions(pop.el, { plugin, storage, path: () => path }, state, {
    still: true,
    title: t('commentsTitle'),
    onClose: () => {
      open = false;
      pop.close();
    },
  });
  // Another device's mark arrives while the window is open: the row follows it.
  const off = storage.onChange((paths) => {
    if (paths.includes(path)) drawMarks();
  });
  pop.onClose = () => {
    off();
    if (open) panel.close();
  };
  pop.place(anchor);
  if (opts.focus)
    window.setTimeout(() => pop.el.querySelector<HTMLElement>('.buba-composer-field')?.focus(), 60);
}
