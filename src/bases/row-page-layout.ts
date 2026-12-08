import type { PageLayout } from '../core/bases/page.ts';
import { drawFoldTriangle } from '../platform/ui/fold-mark.ts';

/** Width of the page below which «Customize page» stands above the page instead of beside it. */
const NARROW = 760;

/* 
                                                                                                                         
                                                                                                                        
                                                                              
 */
export function startsNarrow(phone: boolean, parentWidth: number): boolean {
  return phone || (parentWidth > 0 && parentWidth < NARROW);
}

/** Both the saved page and its draft use the same reading rail and window width. */
export function pageWidth(root: HTMLElement, layout: PageLayout): void {
  root.toggleClass('is-full-width', layout.fullWidth);
  root.closest('.modal.buba-base-peek')?.toggleClass('has-full-width-page', layout.fullWidth);
  root.toggleClass('no-prop-icons', !layout.propIcons);
}

/** «Properties N» and its group headings share their hit area, typography and triangle. */
export function pageFoldHead(parent: HTMLElement, collapsed: boolean, label: string, count?: number) {
  const head = parent.createDiv({
    cls: count === undefined ? 'buba-base-page-group-head' : 'buba-base-page-props-head',
    attr: { role: 'button', tabindex: '0', 'aria-expanded': String(!collapsed) },
  });
  const arrow = head.createDiv({ cls: collapsed ? 'collapse-icon is-collapsed' : 'collapse-icon' });
  drawFoldTriangle(arrow);
  const title = head.createSpan({ text: label });
  if (count !== undefined) title.createSpan({ cls: 'buba-base-page-props-count', text: String(count) });
  return { head, arrow };
}
