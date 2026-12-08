// Deleting a Buba comment the same way everywhere (the one thread view, threads.ts): at once, without asking, with
//                                                                                        
import { Notice } from 'obsidian';
import { t } from '../../core/i18n/dict/inspector.ts';
import type {
  BubaStorage,
  CommentDone,
  CommentEdit,
  CommentRestore,
  FileComment,
} from '../../core/storage/types.ts';
import { showUndoNotice } from '../undo-notice.ts';
import './comments.css';

/** How long the «Comment deleted» notice with «Undo» stays. */
const UNDO_NOTICE_MS = 6000;

/**
 * The plugin's storage always supports the "done" mark and «Undo» of a deletion; a fake storage in tests may
 * not: then no «Undo».
 */
export type CommentStorage = BubaStorage & Partial<CommentDone & CommentRestore & CommentEdit>;

/**
 * Deletes a comment at once, without asking, and offers «Undo» in the notice (review RG-1), as Obsidian's
 * own deletions go without a question: «Undo» writes the comment back with its text, date and done mark.
 */
export async function removeWithUndo(storage: CommentStorage, path: string, id: string): Promise<void> {
  const comment = storage.get(path).comments.find((c) => c.id === id);
  try {
    await storage.removeComment(path, id);
  } catch (error) {
    console.error('Buba: comment not deleted', error);
    new Notice(t('commentDeleteFailed'));
    return;
  }
  const restore = storage.restoreComment?.bind(storage);
  if (comment && restore) undoNotice(() => restore(path, comment));
}

/** «Comment deleted» with «Undo», which runs `undo` once. */
function undoNotice(undo: () => Promise<FileComment>): void {
  const body = createFragment((f) => {
    f.createSpan({ text: `${t('commentDeleted')} ` });
    const link = f.createEl('a', { cls: 'buba-comment-notice-undo', text: t('commentUndo'), href: '#' });
    link.addEventListener('click', (evt) => {
      evt.preventDefault();
      notice.hide();
      undo().catch((error: unknown) => {
        console.error('Buba: comment not brought back', error);
        new Notice(t('commentRestoreFailed'));
      });
    });
  });
  const notice = showUndoNotice(body, UNDO_NOTICE_MS);
}
