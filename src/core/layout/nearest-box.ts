// The box a tap goes to when it lands beside the boxes, without `obsidian`: a phone's row page shows the related rows
// of a rollup as chips 20 high in a value row 44 high; a tap anywhere in that row opens the chip nearest to it
//                                                                   

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The index of the box nearest to (`x`, `y`): 0 inside one; the distance to a box's edge otherwise, the line the tap
 * is on first (a box on another line of chips is farther than any box on the tap's own line). `-1` without boxes.
 */
export function nearestBox(x: number, y: number, boxes: readonly Box[]): number {
  let best = -1;
  let bestDy = Infinity;
  let bestDx = Infinity;
  boxes.forEach((b, i) => {
    if (b.right <= b.left || b.bottom <= b.top) return;
    const dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
    const dx = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
    if (dy < bestDy || (dy === bestDy && dx < bestDx)) {
      best = i;
      bestDy = dy;
      bestDx = dx;
    }
  });
  return best;
}
