// Calendar arithmetic of the date window (src/bases/date-picker.ts), shared by a date filter and a date cell, and
// the periods of Notion's «is relative to today» filter: past, next or this day, week, month or year. Whole civil
// days (dates.ts): a period is a pair of day numbers, both ends included. The week starts on the language's first
// weekday (Monday; Sunday in English, as `weekStart`). No `obsidian` import.
import { dayNumber, type CivilDate } from './dates.ts';
import { addMonths, daysInMonth, fromDayNumber, weekdayOf } from './days.ts';

export const REL_DIRS = ['past', 'next', 'this'] as const;
export type RelDir = (typeof REL_DIRS)[number];
export const REL_UNITS = ['day', 'week', 'month', 'year'] as const;
export type RelUnit = (typeof REL_UNITS)[number];

/** A relative period as stored in a condition's value: `this:week`, `past:month`… */
export interface RelPeriod {
  dir: RelDir;
  unit: RelUnit;
}

export function parseRelPeriod(value: unknown): RelPeriod | null {
  if (typeof value !== 'string') return null;
  const [dir, unit] = value.split(':');
  if (!(REL_DIRS as readonly unknown[]).includes(dir) || !(REL_UNITS as readonly unknown[]).includes(unit))
    return null;
  return { dir: dir as RelDir, unit: unit as RelUnit };
}

export function relPeriodText(p: RelPeriod): string {
  return `${p.dir}:${p.unit}`;
}

/** Day number of the first day of the week holding `d`; `start` 1 — Monday, 0 — Sunday. */
export function weekFirstDay(d: CivilDate, start: 0 | 1): number {
  return dayNumber(d) - ((weekdayOf(d) - start + 7) % 7);
}

/**
 * The days of a relative period from `today`, both ends included, as Notion's «is relative to today»:
 * «this» — the calendar day, week, month or year holding today; «past» — from one unit back up to today;
 * «next» — from today up to one unit ahead (a month and a year by the calendar: 31 Mar back a month is 28 or 29 Feb).
 */
export function relRange(p: RelPeriod, today: CivilDate, start: 0 | 1): [number, number] {
  const t = dayNumber(today);
  const back = (n: number) =>
    p.unit === 'day'
      ? t - n
      : p.unit === 'week'
        ? t - 7 * n
        : dayNumber(addMonths(today, -(p.unit === 'month' ? 1 : 12) * n));
  const ahead = (n: number) =>
    p.unit === 'day'
      ? t + n
      : p.unit === 'week'
        ? t + 7 * n
        : dayNumber(addMonths(today, (p.unit === 'month' ? 1 : 12) * n));
  if (p.dir === 'past') return [back(1), t];
  if (p.dir === 'next') return [t, ahead(1)];
  switch (p.unit) {
    case 'day':
      return [t, t];
    case 'week': {
      const first = weekFirstDay(today, start);
      return [first, first + 6];
    }
    case 'month':
      return [
        dayNumber({ year: today.year, month: today.month, day: 1 }),
        dayNumber({ year: today.year, month: today.month, day: daysInMonth(today.year, today.month) }),
      ];
    case 'year':
      return [
        dayNumber({ year: today.year, month: 1, day: 1 }),
        dayNumber({ year: today.year, month: 12, day: 31 }),
      ];
  }
}

/** One cell of a month grid. */
export interface CalendarDay {
  date: CivilDate;
  /** Day number (days since 1970-01-01). */
  n: number;
  /** In the shown month (else a neighbour month's day, drawn faint). */
  inMonth: boolean;
}

/** Six weeks of the month `year`/`month` (1–12), from the week holding its first day: always 42 cells. */
export function monthGrid(year: number, month: number, start: 0 | 1): CalendarDay[] {
  const first = { year, month, day: 1 };
  const from = weekFirstDay(first, start);
  const out: CalendarDay[] = [];
  for (let i = 0; i < 42; i++) {
    const date = fromDayNumber(from + i);
    out.push({ date, n: from + i, inMonth: date.month === month && date.year === year });
  }
  return out;
}

/** The weekday numbers (0 = Sunday) of a grid's columns, from the first weekday. */
export function weekdayColumns(start: 0 | 1): number[] {
  return Array.from({ length: 7 }, (_, i) => (start + i) % 7);
}

/** The month before or after `year`/`month`. */
export function shiftMonth(year: number, month: number, by: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + by;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

/** Where a day stands in a highlighted range: outside, its first or last day (or both), or inside. */
export function rangePlace(
  n: number,
  range: readonly [number, number] | null,
): 'out' | 'start' | 'end' | 'single' | 'in' {
  if (!range) return 'out';
  const [a, b] = range[0] <= range[1] ? range : [range[1], range[0]];
  if (n < a || n > b) return 'out';
  if (a === b) return 'single';
  if (n === a) return 'start';
  if (n === b) return 'end';
  return 'in';
}

/**
 * A date typed into the date window's field: `2026-10-30`, `30.10.2026`, `30.10.26`, `30.10` (this year), and
 * with slashes day first — month first in English (`10/30/2026`), as the language writes it. `null` if not a date.
 */
export function parseTypedDate(text: string, language: string, today: CivilDate): CivilDate | null {
  const s = text.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  let year: number;
  let month: number;
  let day: number;
  if (m) {
    year = +m[1]!;
    month = +m[2]!;
    day = +m[3]!;
  } else if ((m = /^(\d{1,2})([./])(\d{1,2})(?:\2(\d{2}|\d{4}))?$/.exec(s))) {
    const monthFirst = m[2] === '/' && /^en(-us)?$/i.test(language);
    day = monthFirst ? +m[3]! : +m[1]!;
    month = monthFirst ? +m[1]! : +m[3]!;
    year = m[4] === undefined ? today.year : m[4].length === 2 ? 2000 + +m[4] : +m[4];
  } else return null;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}
