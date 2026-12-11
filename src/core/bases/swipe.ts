//                                                                                                              
// due date), as in TickTick: the row follows the finger, the action shows under it, and past a threshold the
// release does it. Which fields the swipes use, how far is far enough, and the quick dates of the left swipe.
// No `obsidian` import.
import { weekStart, type CivilDate } from './dates.ts';
import { addDays, weekdayOf } from './days.ts';
import type { FieldSchema } from './fields.ts';
import { dueDateField } from './roles.ts';

/** The finger moves this far before the gesture is a swipe or a scroll. */
export const SWIPE_DECIDE_PX = 10;
/** A release this far out does the action. */
export const SWIPE_ACT_PX = 80;
/** The row goes no further than this. */
export const SWIPE_MAX_PX = 128;
/** A touch this close to the left edge of the screen is Obsidian's: it opens the left sidebar. */
export const SWIPE_EDGE_PX = 24;

/** A two-dimensional phone view leaves a swipe starting at either screen edge to Obsidian. */
export function sidebarEdge(x: number, screenWidth: number): boolean {
  return x < SWIPE_EDGE_PX || x > screenWidth - SWIPE_EDGE_PX;
}

export type SwipeAxis = 'x' | 'y';
export type SwipeAction = 'done' | 'date';

/** What the swipes of a row can do: the status field marked done (right), the date field moved (left). */
export interface SwipeFields {
  status: string | null;
  date: string | null;
}

/**
 * The gesture after the finger moved by `dx`, `dy`: undecided (`null`) until it moved `SWIPE_DECIDE_PX`, then a
 * swipe only when it went clearly sideways, else a scroll.
 */
export function swipeAxis(dx: number, dy: number): SwipeAxis | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < SWIPE_DECIDE_PX) return null;
  return ax > ay * 1.5 ? 'x' : 'y';
}

/** The action of a swipe by `dx`; a direction without its field does nothing. */
export function swipeAction(dx: number, fields: SwipeFields): SwipeAction | null {
  if (dx >= SWIPE_ACT_PX && fields.status) return 'done';
  if (dx <= -SWIPE_ACT_PX && fields.date) return 'date';
  return null;
}

/**
 * In an available direction the row follows the finger to the action threshold, then moves at a third of its speed.
 */
export function swipeOffset(dx: number, fields: SwipeFields): number {
  if ((dx > 0 && !fields.status) || (dx < 0 && !fields.date)) return 0;
  const ax = Math.abs(dx);
  const out = ax <= SWIPE_ACT_PX ? ax : Math.min(SWIPE_MAX_PX, SWIPE_ACT_PX + (ax - SWIPE_ACT_PX) / 3);
  return Math.sign(dx) * out;
}

/**
 * Use the tracker's configured status and due date. Where neither role nor a conventional due date is known,
 * the first visible editable field keeps ordinary bases' existing swipe behavior.
 */
export function swipeFields(
  fields: readonly FieldSchema[],
  shown: readonly string[],
  roles?: Readonly<Record<string, string>>,
): SwipeFields {
  const visible = shown.flatMap((p) => fields.filter((f) => f.prop === p));
  const ordered = [...new Set([...visible, ...fields])];
  const statuses = ordered.filter(
    (f) => f.type === 'status' && f.prop.startsWith('note.') && !f.archived && !f.reverseOf,
  );
  const status = statuses.find((f) => f.id === roles?.status) ?? statuses[0];
  const date = dueDateField(fields, { roleId: roles?.due, fallback: false }) ?? dueDateField(ordered);
  return { status: status?.prop ?? null, date: date?.prop ?? null };
}

export type QuickDate = 'today' | 'tomorrow' | 'nextWeek';

/**
 * The dates the left swipe offers, as TickTick: today, tomorrow and the first day of next week (Monday, or Sunday
 * in English). A date with a time keeps its time.
 */
export function quickDates(
  today: CivilDate,
  language: string,
  was: CivilDate | null,
): Record<QuickDate, CivilDate> {
  const keep = (d: CivilDate): CivilDate =>
    was?.hour === undefined ? d : { ...d, hour: was.hour, minute: was.minute ?? 0 };
  const start = weekStart(language);
  const toNext = (start - weekdayOf(today) + 7) % 7 || 7;
  return {
    today: keep(today),
    tomorrow: keep(addDays(today, 1)),
    nextWeek: keep(addDays(today, toNext)),
  };
}
