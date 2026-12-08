//                                                                                                                   
//                                                                                                                   
//                                                                                                                    
import type { App } from 'obsidian';
import { roleKind } from '../../../core/bases/base-role.ts';
import { t as tr } from '../../../core/i18n/dict/bases-roles.ts';
import type { BasesStore } from '../store.ts';
import { ChoiceModal } from './confirm.ts';

/** Whether devices with Buba 1.4 still write the base: no role, no history, no «ID». */
export function writableByOld(store: BasesStore, baseId: string): boolean {
  const info = store.base(baseId);
  if (!info || roleKind(info) || info.history || (info.version ?? 1) >= 2) return false;
  return !store.fields(baseId).some((f) => f.type === 'uid');
}

/** Turns on `what` after the question, or at once when the base is not written by older devices anyway. */
export function askOldDevices(
  app: App,
  store: BasesStore,
  baseId: string,
  what: string,
  yes: () => void,
  no?: () => void,
): void {
  if (!writableByOld(store, baseId)) {
    yes();
    return;
  }
  new ChoiceModal(
    app,
    tr('roleOldTitle'),
    [tr('roleOldAction', { what, base: store.baseName(baseId) }), tr('roleOldText')],
    [{ text: tr('roleOldButton'), value: true, main: 'cta' }],
    (answer) => (answer ? yes() : no?.()),
  ).open();
}
