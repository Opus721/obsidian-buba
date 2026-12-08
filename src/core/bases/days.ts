// Whole-day arithmetic on civil dates (core/bases/dates.ts `CivilDate`): what repeats and quick add need — add
// days and months, the weekday, the stored text. Days are counted from 1970-01-01 in UTC, so a difference is
// always whole days, whatever the time zone or summer time. No `obsidian` import.
import { dayNumber, type CivilDate } from './dates.ts';

const DAY_MS = 86_400_000;

/** The civil date of a day number (days since 1970-01-01). */
export function fromDayNumber(n: number): CivilDate {
  const d = new Date(n * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** `d` moved by `n` days; its time of day, if any, kept. */
export function addDays(d: CivilDate, n: number): CivilDate {
  return withTime(fromDayNumber(dayNumber(d) + n), d);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * `d` moved by `n` months on the day `anchor` (default: its own day), or the last day of a shorter month — as
 * Notion and TickTick move "every month" on the 31st: 31 Jan → 28 or 29 Feb → 31 Mar.
 */
export function addMonths(d: CivilDate, n: number, anchor: number = d.day): CivilDate {
  const total = d.year * 12 + (d.month - 1) + n;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return withTime({ year, month, day: Math.min(anchor, daysInMonth(year, month)) }, d);
}

/** Day of the week, 0 = Sunday. */
export function weekdayOf(d: CivilDate): number {
  return new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
}

/** Earlier, equal or later as a number, by day only. */
export function compareDays(a: CivilDate, b: CivilDate): number {
  return dayNumber(a) - dayNumber(b);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The stored text of a date: `YYYY-MM-DD`, with `THH:mm` when it has a time — as Obsidian's date properties. */
export function civilText(d: CivilDate): string {
  const day = `${String(d.year).padStart(4, '0')}-${pad(d.month)}-${pad(d.day)}`;
  return d.hour === undefined ? day : `${day}T${pad(d.hour)}:${pad(d.minute ?? 0)}`;
}

function withTime(d: CivilDate, from: CivilDate): CivilDate {
  if (from.hour === undefined) return d;
  return { ...d, hour: from.hour, minute: from.minute ?? 0 };
}
