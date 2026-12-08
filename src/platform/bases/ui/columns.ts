//                                                                                                               
// page; no `obsidian` import (Obsidian's `setCssProps` and `toggleClass` are on every element there).

/*                                                                                                       */
const COLUMN_MAX = 120;

/* 
                                                                                                                    
                                                                                                               
 */
function natural(cell: HTMLElement): number {
  const box = typeof cell.getBoundingClientRect === 'function' ? cell.getBoundingClientRect().width : 0;
  return Math.ceil(Math.max(cell.scrollWidth || 0, box || 0));
}

/* 
                                                                                                                
                                                                                                        
                                             
 */
export function evenColumns(list: HTMLElement, count: number): void {
  for (let i = 0; i < count; i++) {
    const cells = [...list.querySelectorAll<HTMLElement>(`.buba-base-rel-prop[data-col="${i}"]`)];
    const date = cells.some((cell) => cell.hasClass('has-preview-date'));
    for (const c of cells) {
      c.setCssProps({ '--buba-rel-col': '' });
      c.toggleClass('is-date-column', date);
    }
    const widest = Math.max(0, ...cells.map(natural));
    const width = date ? widest : Math.min(COLUMN_MAX, widest);
    for (const c of cells) {
      c.setCssProps({ '--buba-rel-col': `${width}px` });
      c.toggleClass('is-empty-column', width === 0);
    }
  }
}
