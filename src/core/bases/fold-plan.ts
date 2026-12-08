//                                                                                                               
//                                                                                                                
//                                                                                                                   
//                                                                                                                
//                                                                                                  
//                             

/** An item drawn in the list: its offset and height, px; whether it is a group's head, and of a second level. */
export interface Placed {
  y: number;
  h: number;
  head?: 'top' | 'sub';
}

export interface FoldSpan {
  /** Items of the group's block: under its head, before the next head of its level. */
  body: number[];
  /** Items under the block: they slide by `shift`. */
  below: number[];
  /** The block's height, px; `null` — its end is not drawn (nothing drawn under it moves). */
  shift: number | null;
}

/** The block of the head at `index` among the drawn `items` (in any order) and what stands under it. */
export function foldSpan(items: readonly Placed[], index: number): FoldSpan {
  const head = items[index]!;
  const top = head.y + head.h;
  // A top group's block ends at the next top head; a second-level group's at the next head of either level.
  const ends = (it: Placed) => (head.head === 'sub' ? it.head !== undefined : it.head === 'top');
  let next: number | null = null;
  items.forEach((it, i) => {
    if (i !== index && it.y >= top && ends(it) && (next === null || it.y < next)) next = it.y;
  });
  const body: number[] = [];
  const below: number[] = [];
  items.forEach((it, i) => {
    if (i === index || it.y < top) return;
    if (next !== null && it.y >= next) below.push(i);
    else body.push(i);
  });
  return { body, below, shift: next === null ? null : next - top };
}

/*                                                                                                            */
export const FOLD_MS = 180;
export function foldDuration(_shift: number, _open: boolean): number {
  return FOLD_MS;
}

/**
 * When a row of the block at `offset` (from the block's top, px) shows or hides: as the block's edge passes it —
 * opening, from the top down; closing, from the bottom up. A fraction of the duration, 0…1.
 */
export function rowAt(offset: number, height: number, shift: number, open: boolean): number {
  if (shift <= 0) return 0;
  const f = open ? offset / shift : 1 - (offset + height) / shift;
  return Math.min(1, Math.max(0, f));
}
