// How long a notice with «Undo» stays. On a computer Ctrl+Z undoes as well, and the notice goes after its time. A
// phone has no Ctrl+Z: the notice is its only undo, so it stays longer there — `PHONE_UNDO_MS`, a tap closes it
// sooner — and the next notice with «Undo» takes its place (G02 review F11: a notice that left after 6 s took the
// undo with it). Not for good: on a phone it covers the top bar, and a notice that stayed until tapped held the
// sidebar button, the title and «⋮» under it after every action (G02 review R2). Its «Undo» takes back its own step.
import { Notice, Platform } from 'obsidian';

/** How long a phone shows a notice with «Undo». */
export const PHONE_UNDO_MS = 8000;

/** The notice with «Undo» a phone shows now: the next one takes its place. */
let shown: Notice | null = null;

/** Shows `body` with its «Undo» for `ms` — on a phone for `PHONE_UNDO_MS`, in place of the one before. */
export function showUndoNotice(body: DocumentFragment | string, ms: number): Notice {
  if (!Platform.isPhone) return new Notice(body, ms);
  shown?.hide();
  const notice = new Notice(body, Math.max(ms, PHONE_UNDO_MS));
  shown = notice;
  return notice;
}
