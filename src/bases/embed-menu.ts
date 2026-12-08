//                                                                                                                   
//                                                                                                                 
//                                                                                                               
//                                                                           
import type { App } from 'obsidian';
import { t } from '../core/i18n/dict/bases.ts';
import { told } from '../platform/bases/ui/refused.ts';
import { menuRow, Popover } from '../platform/bases/ui/popover.ts';
import { BASE_ICON, openEntry, section } from './section-actions.ts';

/** The section page a view is drawn in (doc-page.ts marks its root), `null` elsewhere — a row's page, a note. */
export function hostPageOf(el: HTMLElement): string | null {
  return el.closest<HTMLElement>('[data-buba-page]')?.dataset.bubaPage ?? null;
}

/** «…» of a base's view inline on a page: open the base; on the page it belongs to, show it as a sub-page. */
export function openEmbedMenu(
  app: App,
  anchor: HTMLElement,
  baseId: string,
  more?: (pop: Popover) => void,
): void {
  const service = section()?.service;
  const entry = service?.node(baseId)?.entry;
  const pop = new Popover(app, anchor, 'buba-base-menu', 240);
  menuRow(pop.el, { icon: BASE_ICON, label: t('openBase') }, () => {
    pop.close();
    if (entry) void openEntry(entry);
  });
  // Only on the base's own page: a view of another page's base, put here, is not a sub-page of this one.
  const parent = service?.store.base(baseId)?.parent ?? null;
  if (service && parent && parent === hostPageOf(anchor) && !service.store.refusal(baseId, 'structure-write'))
    menuRow(pop.el, { icon: 'file-text', label: t('pageShowSubpage') }, () => {
      pop.close();
      void told(service.showAsSubpage(baseId), 'base placement');
    });
  more?.(pop);
}

/** «…» of a base listed under «Inside the page»: show it inline, in the page's text, or open it. */
export function openChildBaseMenu(app: App, anchor: HTMLElement, baseId: string): void {
  const service = section()?.service;
  const entry = service?.node(baseId)?.entry;
  const pop = new Popover(app, anchor, 'buba-base-menu', 240);
  if (service && !service.store.refusal(baseId, 'structure-write'))
    menuRow(pop.el, { icon: 'layout-list', label: t('pageShowInline') }, () => {
      pop.close();
      void told(service.showInline(baseId), 'base placement');
    });
  menuRow(pop.el, { icon: BASE_ICON, label: t('openBase') }, () => {
    pop.close();
    if (entry) void openEntry(entry);
  });
}
