//                                                                                                              
// due date), as in TickTick: the row follows the finger, the action shows under it, and past a threshold the
// release does it. Which fields the swipes use, how far is far enough, and the quick dates of the left swipe.
// No `obsidian` import.
import { weekStart, type CivilDate } from './dates.ts';
import { addDays, weekdayOf } from './days.ts';
import type { FieldSchema } from './fields.ts';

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
 * The fields the swipes use: the first status field and the first date field of the base, those shown in the
 * view first (`shown` — property ids in order). A base without either swipes only the other way, or not at all.
 */
export function swipeFields(fields: readonly FieldSchema[], shown: readonly string[]): SwipeFields {
  const pick = (type: FieldSchema['type']) => {
    const own = fields.filter((f) => f.type === type && f.prop.startsWith('note.') && !f.reverseOf);
    return shown.find((p) => own.some((field) => field.prop === p)) ?? own[0]?.prop ?? null;
  };
  return { status: pick('status'), date: pick('date') };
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
