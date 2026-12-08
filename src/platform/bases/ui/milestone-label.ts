// One presentation identity for pickers and project lists; names, dates and counts never identify a row.
import type { MilestoneItem } from '../milestone-contract.ts';

export function milestoneLabel(
  item: MilestoneItem,
  siblings: readonly MilestoneItem[],
  date: (item: MilestoneItem) => string,
): { date: string; id?: string } {
  const shownDate = date(item);
  const duplicate = siblings.some((other) => other !== item && other.title === item.title);
  if (!duplicate) return { date: shownDate };
  const peers = siblings.filter(
    (other) => other !== item && other.title === item.title && date(other) === shownDate,
  );
  if (shownDate && !peers.length) return { date: shownDate };
  let length = 6;
  while (
    length < item.ref.rowId.length &&
    peers.some((other) => other.ref.rowId.slice(-length) === item.ref.rowId.slice(-length))
  )
    length++;
  return { date: shownDate, id: item.ref.rowId.slice(-length) };
}
