//                                                                                                              
// src/platform/ui/section-title.ts), the same in every section. Its own small module, so a section that draws only
// its title from here does not load the tags section with it.
import { groupTitle } from '../../platform/ui/section-title.ts';

export function panelTitle(el: HTMLElement, text: string, cls = ''): HTMLElement {
  return groupTitle(el, text, ['buba-storage-heading', cls].filter(Boolean).join(' '), { first: true });
}
