//                                                                                                              
// one thread view (src/platform/comments/threads.ts) and views show a comment mark beside a row title, as in
// Notion. The storage is the plugin's, set once by src/bases/index.ts; without it (journals failed to open)
// there are no marks and the page says comments are unavailable.
import { Platform, setIcon, type App, type Plugin, type TFile } from 'obsidian';
import { commentBadge, discussionCounts, type CommentBadge } from '../../../core/comments/comments.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import {
  newThreadsState,
  openDiscussions,
  type ThreadsHost,
  type ThreadsState,
} from '../../comments/threads.ts';
import type { CommentStorage } from '../../comments/remove.ts';
import { attachmentTabs, openAttachment } from './files.ts';
import { Popover } from './popover.ts';

let storage: CommentStorage | undefined;
let owner: Plugin | null = null;
const listeners = new Set<(paths: string[]) => void>();
/* 
                                                                                                                    
                                                                                                                      
                                                                                                
 */
const counts = new Map<string, number>();
const badgeDrafts = new Map<TFile | string, ThreadsState>();

/** Called once at registration; returns the unsubscribe for plugin unload. */
export function setRowComments(plugin: Plugin, next: CommentStorage | undefined): () => void {
  owner = plugin;
  storage = next;
  badgeDrafts.clear();
  counts.clear();
  const off = next?.onChange((paths) => {
    if (paths.length) for (const path of paths) counts.delete(path);
    else counts.clear();
    for (const listener of listeners) listener(paths);
  });
  return () => {
    off?.();
    storage = undefined;
    badgeDrafts.clear();
    counts.clear();
  };
}

export const rowComments = (): CommentStorage | undefined => storage;

/** The plugin, for the shared comments view (its settings: date format, language). */
export const commentsPlugin = (): Plugin | null => owner;

/** Calls `listener` with the changed paths whenever comments, tags or ratings change. */
export function onRowComments(listener: (paths: string[]) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function badgeOf(path: string): CommentBadge | null {
  if (!storage) return null;
  let count = counts.get(path);
  if (count === undefined) {
    count = commentBadge(storage.get(path).comments)?.count ?? 0;
    counts.set(path, count);
  }
  return count ? { count } : null;
}

/* 
                                                                                                                
                                  
                                                                              
 */
export function discussionsCount(btn: HTMLElement, path: string): void {
  const el =
    btn.querySelector<HTMLElement>('.buba-base-page-btn-count') ??
    btn.createSpan({ cls: 'buba-base-page-btn-count' });
  const count = storage ? discussionCounts(storage.get(path).comments).total : 0;
  el.setText(count ? `(${count})` : '');
  btn.setAttr('aria-label', `${t('pageDiscussions')} (${count})`);
}

/**
 * The mark drawn beside a row title: a speech bubble and the number of open comments. `attach` — see openThread.
 */
export function renderBadge(
  el: HTMLElement,
  path: string,
  attach?: (files: File[]) => Promise<string[]>,
): void {
  const badge = badgeOf(path);
  if (!badge) return;
  const box = el.createSpan({
    cls: 'buba-base-comment-badge',
    attr: { 'aria-label': t('commentsCount', { count: badge.count }) },
  });
  setIcon(box.createSpan({ cls: 'buba-base-comment-badge-icon' }), 'message-square');
  box.createSpan({ text: String(badge.count) });
  // A click shows the row page's discussion over the view, without opening the page (A9, as Notion's thread).
  box.addEventListener('click', (e) => {
    e.stopPropagation();
    if (owner) openThread(owner.app, box, path, attach);
  });
}

/**
 * The row's discussion in a window at `anchor` (A9): the page's «All discussions» (platform/comments/threads.ts, C5) —
 * the same threads, replies, «Resolved», edits and links as on the row page, with «Add a comment…» under them.
 * `attach` saves the files of a comment into the row's folder, as the page does.
 */
export function openThread(
  app: App,
  anchor: HTMLElement,
  path: string,
  attach?: (files: File[]) => Promise<string[]>,
): void {
  const plugin = owner;
  if (!storage || !plugin) return;
  const pop = new Popover(app, anchor, 'buba-base-thread-pop', 400);
  const row = app.vault.getFileByPath(path);
  const draftKey = row ?? path;
  const host: ThreadsHost = {
    plugin,
    storage,
    path: () => row?.path ?? path,
    ...(attach ? { attach, deferAttachments: true } : {}),
    openFile: (to) => {
      const f = app.vault.getFileByPath(to);
      if (f) openAttachment(app, f, false, () => pop.close());
    },
  };
  let open = true;
  attachmentTabs(app, pop.el);
  const state = badgeDrafts.get(draftKey) ?? newThreadsState();
  badgeDrafts.set(draftKey, state);
  const panel = openDiscussions(pop.el, host, state, {
    still: true,
    onClose: () => {
      open = false;
      pop.close();
    },
  });
  pop.onClose = () => {
    if (open) panel.close();
    const inUse = [...state.drafts.values()].some(
      (draft) => draft.text || draft.files.length || draft.saving || draft.views.size,
    );
    if (!inUse && badgeDrafts.get(draftKey) === state) badgeDrafts.delete(draftKey);
  };
  pop.place(anchor);
}

/* 
                                                                                                                  
                                                                                                                     
 */
export function openThreadOver(
  app: App,
  anchor: HTMLElement | DOMRect,
  host: ThreadsHost,
  state: ThreadsState,
  opts: { quote?: string; focus?: string; threads?: string[] },
): void {
  // The caller already captured the quote and its rectangle. Moving focus to the phone sheet with
  // a live editor selection can terminate Obsidian's renderer before the composer opens.
  if (Platform.isPhone && opts.quote) activeDocument.getSelection()?.removeAllRanges();
  const pop = new Popover(app, anchor, 'buba-base-thread-pop is-over-text', 400);
  let open = true;
  if (opts.focus) state.expanded.add(opts.focus);
  for (const id of opts.threads ?? []) state.expanded.add(id);
  const panel = openDiscussions(pop.el, host, state, {
    ...opts,
    still: true,
    only: true,
    onClose: () => {
      open = false;
      pop.close();
    },
  });
  pop.onClose = () => {
    if (open) panel.close();
  };
  pop.place(anchor);
}

/** Where the selection of `doc` stands on the screen; `null` — nothing selected. */
export function selectionRect(doc: Document): DOMRect | null {
  const sel = doc.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0).getBoundingClientRect();
  return r.width || r.height ? r : null;
}

/** Part of a row's draw version: the row is drawn again when its comments change. */
export function badgeKey(path: string): string {
  const badge = badgeOf(path);
  return badge ? String(badge.count) : '';
}
