//                                                                                                               
// text-button.css) — never a line or a shadow.
//
//                                                                                                                   
// for a confirmation (`mod-confirmation` on the container — at the bottom, full width, rounded at the top, no cross),
// with a grabber, closed by a tap beside it (Obsidian's) or a swipe down (sheet.ts), its buttons a finger's height,
// the main one on top (Obsidian's order on a phone), above the keyboard (buba-modal.css, loaded by main.ts with the
// roles: this module is loaded by windows' tests without a loader for CSS). A large window — a file's
// view, a row in the center, the colour picker's full sheet, the gallery — stays as Obsidian makes it (`sheet: false`).
import { swipeSheetAway } from './sheet.ts';

/** The part of Obsidian's `Modal` a Buba window's look reads. */
export interface BubaModalLike {
  modalEl?: HTMLElement;
  containerEl?: HTMLElement;
  close?(): void;
}

export interface BubaModalOpts {
  /** On a phone: a sheet from the bottom (the default), or Obsidian's own window (`false`: a large one). */
  sheet?: boolean;
}

/** Whether a window becomes a sheet: on a phone, unless it is a large one. */
export function sheetOnPhone(phone: boolean, opts: BubaModalOpts = {}): boolean {
  return phone && opts.sheet !== false;
}

/**
 * Whether the window opens on a phone: by Obsidian's class on `body`, as every phone rule of the CSS reads it — no
 * `obsidian` import, so the windows' test doubles of Obsidian need no `Platform`.
 */
function onPhone(el: HTMLElement): boolean {
  return !!el.ownerDocument?.body?.classList?.contains('is-phone');
}

export function markBubaModal(modal: BubaModalLike, opts: BubaModalOpts = {}): void {
  // Test doubles of `Modal` may come without `modalEl` or without Obsidian's `addClass`.
  modal.modalEl?.addClass?.('buba-modal');
  const { modalEl, containerEl } = modal;
  if (!modalEl?.addClass || !containerEl?.addClass) return;
  if (!sheetOnPhone(onPhone(modalEl), opts)) return;
  containerEl.addClass('mod-confirmation', 'buba-sheet-host');
  modalEl.addClass('buba-sheet');
  swipeSheetAway(modalEl, { close: () => modal.close?.() });
}
