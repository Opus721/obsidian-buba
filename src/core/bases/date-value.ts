//                                                                                                                  
//                                                                                                                 
//                                                                                                                     
//                                                                                        
import { parseCivil, type CivilDate } from './dates.ts';
import { addDays, civilText, compareDays } from './days.ts';
import { SERVICE_KEYS } from './row.ts';

/** Move the end with its start in local calendar days/minutes. Undefined means the existing pair cannot safely move. */
export function movedDateEnd(
  key: string,
  was: CivilDate | null,
  endValue: unknown,
  next: CivilDate | null,
): string | null | undefined {
  if (SERVICE_KEYS.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) return undefined;
  if (endValue == null || endValue === '') return null;
  const end = parseCivil(endValue);
  if (!was || !end) return undefined;
  const days = compareDays(end, was);
  const minutes = (d: CivilDate) => (d.hour ?? 0) * 60 + (d.minute ?? 0);
  if (
    days < 0 ||
    (days === 0 && was.hour !== undefined && end.hour !== undefined && minutes(end) < minutes(was))
  )
    return undefined;
  if (!next) return null;
  const change = compareDays(next, was);
  if (end.hour === undefined || was.hour === undefined || next.hour === undefined)
    return civilText(addDays(end, change));
  const moved = minutes(end) + minutes(next) - minutes(was);
  const clock = ((moved % 1440) + 1440) % 1440;
  return civilText({
    ...addDays(end, change + Math.floor(moved / 1440)),
    hour: Math.floor(clock / 60),
    minute: clock % 60,
  });
}

export interface DateValue {
  date: CivilDate;
  /** `HH:MM`, 24 hours; `null` — the value has no time. */
  time: string | null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A stored date (`2026-10-30`, `2026-10-30T09:00`, with seconds or a zone) as a day and a time; `null` — not a date. */
export function readDate(raw: unknown): DateValue | null {
  const d = parseCivil(raw);
  if (!d) return null;
  const date: CivilDate = { year: d.year, month: d.month, day: d.day };
  return { date, time: d.hour === undefined ? null : `${pad(d.hour)}:${pad(d.minute ?? 0)}` };
}

/** How a day and a time are stored: `2026-10-30`, or `2026-10-30T09:00` with a time — Obsidian's date and date-time. */
export function writeDate(v: DateValue): string {
  const day = `${String(v.date.year).padStart(4, '0')}-${pad(v.date.month)}-${pad(v.date.day)}`;
  return v.time ? `${day}T${v.time}` : day;
}

/**
 * A typed time: `9`, `9:30`, `09.30`, `930`, `21:15`; empty — no time (`null`); `undefined` — not a time. Hours 0–23.
 */
export function parseTime(text: string): string | null | undefined {
  const s = text.trim();
  if (!s) return null;
  const m = /^(\d{1,2})(?:[:.\s]?(\d{2}))?$/.exec(s);
  if (!m) return undefined;
  const h = +m[1]!;
  const min = m[2] === undefined ? 0 : +m[2];
  if (h > 23 || min > 59) return undefined;
  return `${pad(h)}:${pad(min)}`;
}

/** The day picked in the window, keeping the time the value had. */
export function withDay(v: DateValue | null, day: CivilDate): DateValue {
  return { date: { year: day.year, month: day.month, day: day.day }, time: v?.time ?? null };
}

/** The end's property name for a date property `name`: `«{name}» end` in the interface's words (`pattern`). */
export function endKeyFor(
  name: string,
  pattern: (name: string) => string,
  taken: (key: string) => boolean,
): string {
  let key = pattern(name);
  for (let n = 2; taken(key); n++) key = `${pattern(name)} ${n}`;
  return key;
}

/** Which field the next pick goes to with an end (Notion): start → end → start; without an end — always the start. */
export function nextField(active: 'start' | 'end', hasEnd: boolean): 'start' | 'end' {
  return hasEnd && active === 'start' ? 'end' : 'start';
}

/** Start and end in order: an end before the start swaps them, as Notion does. */
export function ordered(start: DateValue, end: DateValue | null): [DateValue, DateValue | null] {
  if (!end) return [start, null];
  const n = (v: DateValue) => writeDate({ date: v.date, time: v.time ?? '00:00' });
  return n(end) < n(start) ? [end, start] : [start, end];
}
