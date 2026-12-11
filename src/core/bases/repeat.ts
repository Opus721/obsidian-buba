// The "Repeat" field (stage 6, as TickTick and Notion repeat a task): every N days, weeks (on chosen weekdays),
// months or years, or N days after the task is done. Marking a repeating task done moves its due date to the
// next time and puts its status back to the default (platform/bases/repeat-done.ts). The rule is stored in the row's
// frontmatter as plain English text an agent can write and read — `every week on mon, thu`, `every month on 31`,
// `3 days after done` — and shown in the language of Buba. No `obsidian` import.
import { t } from '../i18n/dict/bases.ts';
import { movedDateEnd } from './date-value.ts';
import { dayNumber, parseCivil, type CivilDate } from './dates.ts';
import { addDays, addMonths, civilText, compareDays, daysInMonth, weekdayOf } from './days.ts';
import { noteKey, type FieldSchema } from './fields.ts';
import { dueDateField } from './roles.ts';
import { statusDefault, statusOption, valueGroup } from './status.ts';
import { asList } from './values.ts';
import { isWord, wordsOf } from './words.ts';

export type RepeatUnit = 'day' | 'week' | 'month' | 'year';

export type Repeat =
  | {
      kind: 'every';
      unit: RepeatUnit;
      /** Every `every` units: 1 — each. */
      every: number;
      /** Weeks: the weekdays (0 = Sunday), sorted; absent — the weekday of the due date. */
      days?: number[];
      /** Months: the day of the month (1–31; past a short month's end — its last day), or the last day. */
      monthDay?: number | 'last';
      /** Years: the month and day (29 Feb — 28 Feb in other years). */
      yearDay?: { month: number; day: number };
    }
  | { kind: 'after'; days: number };

/** Weekday names as stored, 0 = Sunday. */
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
/*                                                                                         */
const WEEKDAY_KEYS = [
  'qaSunday',
  'qaMonday',
  'qaTuesday',
  'qaWednesday',
  'qaThursday',
  'qaFriday',
  'qaSaturday',
];

/** Most of any one count: a repeat every 999 years is a typo. */
const MAX_EVERY = 999;

const fold = (s: string) => s.trim().toLocaleLowerCase().replace(/\s+/g, ' ');

/*                                                                              */
const WEEKDAY_PLURAL_KEYS = [
  'repeatSundays',
  'repeatMondays',
  'repeatTuesdays',
  'repeatWednesdays',
  'repeatThursdays',
  'repeatFridays',
  'repeatSaturdays',
];

function weekdayIndex(word: string): number | null {
  const w = word.replace(/[.:]$/, '');
  const stored = (WEEKDAYS as readonly string[]).indexOf(w);
  if (stored >= 0) return stored;
  const i = WEEKDAY_KEYS.findIndex((key) => isWord(key, w));
  if (i >= 0) return i;
  const j = WEEKDAY_PLURAL_KEYS.findIndex((key) => isWord(key, w));
  return j >= 0 ? j : null;
}

/*                                                                                                                */
function weekdayList(words: readonly string[]): number[] | null {
  const days = new Set<number>();
  for (const part of words
    .join(' ')
    .split(/[,\s]+/)
    .filter(Boolean)) {
    if (isWord('repeatWordAnd', part)) continue;
    const d = weekdayIndex(part);
    if (d === null) return null;
    days.add(d);
  }
  return days.size ? [...days].sort((a, b) => a - b) : null;
}

const UNIT_KEYS: [string, RepeatUnit][] = [
  ['qaDays', 'day'],
  ['qaWeeks', 'week'],
  ['qaMonths', 'month'],
  ['qaYears', 'year'],
];

/*                                                             */
const ADVERB_KEYS: [string, RepeatUnit][] = [
  ['repeatWordDaily', 'day'],
  ['repeatWordWeekly', 'week'],
  ['repeatWordMonthly', 'month'],
  ['repeatWordYearly', 'year'],
];

function unitOf(word: string): RepeatUnit | null {
  const w = word.replace(/:$/, '');
  return UNIT_KEYS.find(([key]) => isWord(key, w))?.[1] ?? null;
}

const count = (text: string | undefined): number | null => {
  if (text === undefined) return 1;
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= MAX_EVERY ? n : null;
};

/*                                                                       */
const countWord = (word: string): number | null =>
  isWord('repeatWordTwo', word) ? 2 : isWord('repeatWordThree', word) ? 3 : null;

/*                                                                                         */
function monthDayOf(word: string): { day: number; ending: boolean } | null {
  const m = /^(\d{1,2})(.*)$/.exec(word);
  if (!m) return null;
  const end = m[2]!.replace(/^-/, '');
  if (end && !isWord('repeatOrdinalEnd', end)) return null;
  return { day: Number(m[1]), ending: !!end };
}

/* 
                                                                                                                  
                                                                                                 
                                                                                                               
                                                                                                           
                                                                                                          
                                                                                                       
                                   
 */
export function parseRepeat(raw: unknown): Repeat | null {
  const v = asList(raw)[0];
  if (typeof v !== 'string') return null;
  const text = fold(v).replace(/[.!;]+$/, '');
  if (!text) return null;
  //                                                     
  const tail = [...wordsOf('repeatWordAfterDone')].find((p) => text.endsWith(` ${p}`));
  if (tail) {
    const ws = text.slice(0, -tail.length - 1).split(' ');
    if (ws.length === 3 && isWord('qaIn', ws[0]!)) ws.shift();
    if (ws.length !== 2) return null;
    const n = count(ws[0]);
    if (n === null || unitOf(ws[1]!) !== 'day') return null;
    return { kind: 'after', days: n };
  }
  //                                                       
  if (wordsOf('repeatPhraseWeekdays').has(text))
    return { kind: 'every', unit: 'week', every: 1, days: [1, 2, 3, 4, 5] };
  if (wordsOf('repeatPhraseWeekends').has(text))
    return { kind: 'every', unit: 'week', every: 1, days: [0, 6] };
  let ws = text.split(' ');
  //                                                         
  const listed = weekdayList(isWord('repeatWordBy', ws[0]!) ? ws.slice(1) : ws);
  if (listed && ws.some((w) => WEEKDAY_PLURAL_KEYS.some((key) => isWord(key, w.replace(/[,.:]$/, '')))))
    return { kind: 'every', unit: 'week', every: 1, days: listed };
  //                                       
  if (ws.length > 2 && isWord('repeatWordOnce', ws[0]!) && isWord('repeatWordPer', ws[1]!))
    ws = ['every', ...ws.slice(2)];
  //                                                      
  const adverb = ADVERB_KEYS.find(([key]) => isWord(key, ws[0]!.replace(/[:,]$/, '')))?.[1];
  if (adverb) ws = ['every', adverb, ...ws.slice(1)];
  //                                                        
  if (!isWord('repeatWordEvery', ws[0]!)) return null;
  let i = 1;
  //                                                                     
  const md = monthDayOf(ws[1] ?? '');
  if (md && (md.ending || isWord('repeatWordMonthDay', ws[2] ?? ''))) {
    if (md.day < 1 || md.day > 31 || !ws.slice(2).every((w) => isWord('repeatWordMonthDay', w))) return null;
    return { kind: 'every', unit: 'month', every: 1, monthDay: md.day };
  }
  let every: number | null = 1;
  if (/^\d+$/.test(ws[i] ?? '')) every = count(ws[i++]);
  else if (countWord(ws[i] ?? '') !== null) every = countWord(ws[i++]!);
  const unit = unitOf(ws[i++] ?? '');
  if (every === null) return null;
  if (!unit) {
    //                                                   
    const days = every === 1 ? weekdayList(ws.slice(1)) : null;
    return days ? { kind: 'every', unit: 'week', every: 1, days } : null;
  }
  const rule: Repeat = { kind: 'every', unit, every };
  if (isWord('qaOn', ws[i] ?? '') || isWord('repeatWordBy', ws[i] ?? '')) i++;
  const on = ws.slice(i).join(' ').trim();
  if (!on) return rule;
  if (unit === 'week') {
    const days = weekdayList([on]);
    if (!days) return null;
    rule.days = days;
    return rule;
  }
  if (unit === 'month') {
    const day = monthDayOf(on.split(' ').filter((w) => !isWord('repeatWordMonthDay', w))[0] ?? '');
    if (isWord('repeatWordLast', on)) rule.monthDay = 'last';
    else if (day && day.day >= 1 && day.day <= 31) rule.monthDay = day.day;
    else {
      const n = Number(/^\d+/.exec(on)?.[0] ?? NaN);
      if (!Number.isInteger(n) || n < 1 || n > 31) return null;
      rule.monthDay = n;
    }
    return rule;
  }
  if (unit === 'year') {
    const d = /^(\d{1,2})-(\d{1,2})$/.exec(on);
    if (!d) return null;
    const month = Number(d[1]);
    const day = Number(d[2]);
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(2000, month)) return null;
    rule.yearDay = { month, day };
    return rule;
  }
  return null;
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** The text a repeat is stored as: plain English an agent writes the same way. */
export function repeatText(rule: Repeat): string {
  if (rule.kind === 'after') return `${plural(rule.days, 'day')} after done`;
  const head = rule.every === 1 ? `every ${rule.unit}` : `every ${plural(rule.every, rule.unit)}`;
  if (rule.unit === 'week' && rule.days?.length)
    return `${head} on ${rule.days.map((d) => WEEKDAYS[d]).join(', ')}`;
  if (rule.unit === 'month' && rule.monthDay !== undefined) return `${head} on ${rule.monthDay}`;
  if (rule.unit === 'year' && rule.yearDay)
    return `${head} on ${String(rule.yearDay.month).padStart(2, '0')}-${String(rule.yearDay.day).padStart(2, '0')}`;
  return head;
}

/** A repeat in words of Buba's language: "Every week: Mon, Thu", "3 days after done". */
export function repeatLabel(rule: Repeat, weekdayName: (day: number) => string): string {
  if (rule.kind === 'after') return t('repeatAfter', { count: rule.days });
  const base =
    rule.unit === 'day'
      ? t('repeatEveryDay', { count: rule.every })
      : rule.unit === 'week'
        ? t('repeatEveryWeek', { count: rule.every })
        : rule.unit === 'month'
          ? t('repeatEveryMonth', { count: rule.every })
          : t('repeatEveryYear', { count: rule.every });
  if (rule.unit === 'week' && rule.days?.length) return `${base}: ${rule.days.map(weekdayName).join(', ')}`;
  if (rule.unit === 'month' && rule.monthDay === 'last') return `${base}, ${t('repeatLastDay')}`;
  if (rule.unit === 'month' && typeof rule.monthDay === 'number')
    return `${base}, ${t('repeatMonthDay', { day: rule.monthDay })}`;
  return base;
}

/** The next date of a calendar repeat after `from`, counted from `start` (the due date the series runs from). */
function step(rule: Extract<Repeat, { kind: 'every' }>, from: CivilDate, start: CivilDate): CivilDate {
  switch (rule.unit) {
    case 'day':
      return addDays(from, rule.every);
    case 'week': {
      const days = rule.days?.length ? rule.days : [weekdayOf(start)];
      // The weeks of the series: those `every` weeks apart from the start's week (weeks from Monday, as ISO).
      const monday = (d: CivilDate) => dayNumber(d) - ((weekdayOf(d) + 6) % 7);
      const startWeek = monday(start);
      for (let i = 1; i <= 7 * rule.every + 7; i++) {
        const d = addDays(from, i);
        const weeks = Math.round((monday(d) - startWeek) / 7);
        if (weeks % rule.every === 0 && days.includes(weekdayOf(d))) return d;
      }
      return addDays(from, 7 * rule.every);
    }
    case 'month': {
      const anchor = rule.monthDay === 'last' ? 31 : (rule.monthDay ?? start.day);
      // Months counted from the start, so 31 Jan → 28 Feb → 31 Mar keeps the 31st.
      const months = (from.year - start.year) * 12 + (from.month - start.month);
      return addMonths(start, Math.floor(months / rule.every) * rule.every + rule.every, anchor);
    }
    case 'year': {
      const month = rule.yearDay?.month ?? start.month;
      const day = rule.yearDay?.day ?? start.day;
      const year = from.year + rule.every;
      // Within the year of `from`, the date may still be ahead (a "yearly on 10-25" set in March).
      const same = { year: from.year, month, day: Math.min(day, daysInMonth(from.year, month)) };
      if (rule.yearDay && compareDays(same, from) > 0) return keepTime(same, from);
      return keepTime({ year, month, day: Math.min(day, daysInMonth(year, month)) }, from);
    }
  }
}

/** The next day of a calendar repeat after `from`, counted from `start` — a row template's schedule (core/bases/row-templates.ts). */
export const repeatStep = step;

function keepTime(d: CivilDate, from: CivilDate): CivilDate {
  return from.hour === undefined ? d : { ...d, hour: from.hour, minute: from.minute ?? 0 };
}

/**
 * The due date after a repeating task is done on `done`: for "N days after done", `done` + N; for a calendar
 * repeat, the first date of the series after both the due date and the day it was done — a task done late is
 * not due again in the past, a task done early moves past its due date. Without a due date the series starts
 * on the day it was done. The due date's time of day is kept.
 */
export function nextDue(rule: Repeat, due: CivilDate | null, done: CivilDate): CivilDate {
  if (rule.kind === 'after')
    return keepTime(addDays({ year: done.year, month: done.month, day: done.day }, rule.days), due ?? done);
  const start = due ?? { year: done.year, month: done.month, day: done.day };
  const floor = compareDays(start, done) > 0 ? start : done;
  const first = step(rule, start, start);
  if (compareDays(first, floor) > 0) return first;
  if (rule.unit === 'day')
    return addDays(start, (Math.floor(compareDays(floor, start) / rule.every) + 1) * rule.every);
  if (rule.unit === 'week')
    return step(rule, keepTime({ year: floor.year, month: floor.month, day: floor.day }, start), start);
  // Jump to the aligned month/year containing or preceding the floor, then check the day within it.
  const months = (floor.year - first.year) * 12 + floor.month - first.month;
  const period = rule.every * (rule.unit === 'year' ? 12 : 1);
  const anchor =
    rule.unit === 'year'
      ? (rule.yearDay?.day ?? start.day)
      : rule.monthDay === 'last'
        ? 31
        : (rule.monthDay ?? start.day);
  const offset = Math.floor(months / period) * period;
  const candidate = addMonths(first, offset, anchor);
  return compareDays(candidate, floor) > 0 ? candidate : addMonths(first, offset + period, anchor);
}

/** What marking a repeating task done writes instead: the status back to its default and the next due date. */
export interface RepeatDone {
  rule: Repeat;
  /** The status the row gets back (the field's default), `null` — none. */
  status: string | null;
  /** The note key of the due date and its new stored text. */
  dueKey: string;
  dueId: string;
  due: string;
  end?: { key: string; value: string | null | undefined };
  /** The due date before, `null` — there was none. */
  was: CivilDate | null;
  next: CivilDate;
}

/* 
                                                                                                               
                                                                                                            
                                                                                                              
                                                                                                
               
 */
export function repeatOnDone(
  fields: readonly FieldSchema[],
  status: FieldSchema,
  before: unknown,
  after: unknown,
  fm: Record<string, unknown>,
  today: CivilDate,
  roleId?: string,
): RepeatDone | null {
  if (status.type !== 'status') return null;
  if (valueGroup(status.options, after) !== 'done' || valueGroup(status.options, before) === 'done')
    return null;
  if (statusOption(status.options, after)?.kind === 'cancelled') return null;
  for (const field of fields) {
    if (field.type !== 'repeat' || field.archived) continue;
    const key = noteKey(field.prop);
    const rule = key ? parseRepeat(fm[key]) : null;
    if (!rule) continue;
    const dateField = dueDateField(fields, { dateProp: field.dateField, roleId });
    const dueKey = dateField ? noteKey(dateField.prop) : null;
    if (!dateField || !dueKey) return null;
    const was = parseCivil(fm[dueKey]);
    const next = nextDue(rule, was, today);
    const endKey = dateField.end;
    const companion = endKey && fields.find((f) => noteKey(f.prop) === endKey);
    const end = endKey
      ? {
          key: endKey,
          value:
            companion && (companion.type !== 'date' || companion.archived || companion.reverseOf)
              ? undefined
              : movedDateEnd(endKey, was, fm[endKey], next),
        }
      : undefined;
    return {
      rule,
      status: statusDefault(status),
      dueId: dateField.id,
      dueKey,
      due: civilText(next),
      was,
      next,
      ...(end ? { end } : {}),
    };
  }
  return null;
}
