import type { TFile } from 'obsidian';

/** Closing a page starts its title write on blur, before the next Bases projection. */
export const savingPageTitle = new WeakMap<TFile, Promise<void>>();

/** Only the history step that opened this file can hand it back to its originating view. */
export interface CreatedRow {
  path: string;
  base: string;
  filter: string;
}

export function isCreatedRow(value: unknown): value is CreatedRow {
  if (!value || typeof value !== 'object') return false;
  const { path, base, filter } = value as Record<string, unknown>;
  return typeof path === 'string' && typeof base === 'string' && typeof filter === 'string';
}

// A nested row page destroys its embedded Bases view when it steps to the newly created page.
export const returningToPage = new WeakMap<HTMLElement, CreatedRow>();
export const createdInPage = new WeakMap<HTMLElement, CreatedRow>();

/** The vertical scroller of an inline view is often the note or the owning row page. */
export function scrollBox(scroller: HTMLElement): HTMLElement {
  if (scroller.hasClass('has-native-pan')) return scroller;
  for (let el: HTMLElement | null = scroller; el; el = el.parentElement) {
    const y = el.win.getComputedStyle(el).overflowY;
    if ((y === 'auto' || y === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
  }
  return scroller;
}

/** Leave a visible item where it is. Centre an off-screen item within the available space. */
export function revealOffset(top: number, bottom: number, from: number, to: number): number {
  if (top >= from && bottom <= to) return 0;
  return bottom - top >= to - from ? top - from : (top + bottom - from - to) / 2;
}
