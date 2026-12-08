//                                                                                                         
//                                                                                                          
//                                                                                                         
//                                                                                                           
//                                                                                                            
//                                                                               
/** Slack after the icon, px: half the gap to the name (`--buba-tree-gap`, 8 px). */
const ICON_SLACK_PX = 4;

/** Parts of a tree row: the arrow (`null` when the row cannot expand), the folder or item icon, the name. */
export interface RowParts {
  arrow: Element | null;
  icon: Element | null;
  name: HTMLElement | null;
}

/**
 * Whether the press at `at`, `x` px from the window's left, lands in the icon's zone of the row of `parts`: on
 * the icon, or left of its right edge plus the slack. Such a press expands or collapses a row that can expand
 * and does nothing on one that cannot. A click without a pointer position, as Enter on a focused row, opens.
 */
export function foldPress(parts: RowParts, at: Element, x: number): boolean {
  const { arrow, icon } = parts;
  if (!icon) return false;
  if (icon.contains(at)) return true;
  if (arrow?.contains(at) || !(x > 0)) return false;
  return x <= icon.getBoundingClientRect().right + ICON_SLACK_PX;
}
