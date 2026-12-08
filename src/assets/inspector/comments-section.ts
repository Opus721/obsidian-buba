// "Comments" panel section (`buba-comments`, order 50). For one file: its discussions in the one thread view
//                                                                                                               
// discussions»: «Open / Resolved», threads with «Resolve», answers, the message menu and «Add a comment…» under them.
// For several files: only a note.
import type { Plugin } from 'obsidian';
import { t } from '../../core/i18n/dict/inspector.ts';
import {
  newThreadsState,
  openDiscussions,
  type ThreadStorage,
  type ThreadsState,
} from '../../platform/comments/threads.ts';
import type { InspectorSection } from './sections.ts';
import { panelTitle } from './panel-title.ts';

export const COMMENTS_SECTION_ID = 'buba-comments';

/** Storage is the plugin's `storage` field: read on every draw, since it opens after load. */
function storageOf(plugin: Plugin): ThreadStorage | undefined {
  return (plugin as Plugin & { storage?: ThreadStorage }).storage;
}

export function commentsSection(plugin: Plugin): InspectorSection {
  // Drafts and threads opened in full live here, not in one draw: a redraw of the whole panel (the file was renamed
  // or changed, a setting changed) keeps the text typed so far. Another file starts clean.
  let state: { path: string; threads: ThreadsState } | null = null;
  return {
    id: COMMENTS_SECTION_ID,
    order: 50,
    render(el, paths) {
      const storage = storageOf(plugin);
      const [path] = paths;
      if (paths.length !== 1 || path === undefined || !storage) {
        // The panel's own section heading, as «Mark», «Link», «Tags» above and below (live pass 10.11).
        panelTitle(el, t('commentsTitle'), 'buba-comments-title');
        const several = paths.length !== 1 || path === undefined;
        el.createDiv({
          cls: 'buba-comments-note',
          text: several ? t('commentsOneFile') : t('storageClosed'),
        });
        return;
      }
      if (state?.path !== path) state = { path, threads: newThreadsState() };
      //                                                                                                              
      // the switch at the right of it on one row of 32.
      const panel = openDiscussions(el, { plugin, storage, path: () => path }, state.threads, {
        still: true,
        embedded: true,
        title: t('commentsTitle'),
      });
      return () => panel.close();
    },
  };
}
