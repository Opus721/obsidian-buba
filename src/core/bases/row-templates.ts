//                                                                                                          
//                                                                                                                    
//                                                                                                                   
//                                                                                                                    
//                                                                                                                   
//                                                                                      
import { dayNumber, parseCivil, type CivilDate } from './dates.ts';
import { addDays, addMonths, civilText, compareDays, weekdayOf } from './days.ts';
import { seededId } from './ids.ts';
import { basePaths } from './paths.ts';
import { parseRepeat, repeatStep, repeatText, type Repeat } from './repeat.ts';
import {
  ALIASES_KEY,
  CREATED_BY_KEY,
  CREATED_KEY,
  EDITED_KEY,
  ID_KEY,
  TITLE_KEY,
  type Frontmatter,
} from './row.ts';

/** A calendar repeat: the «after done» kind of the old field has no schedule. */
export type Cadence = Extract<Repeat, { kind: 'every' }>;

export interface Schedule {
  cadence: Cadence;
  /** The time of day, minutes after midnight; absent — around midnight (00:00). */
  at?: number;
  /** The first day the series may fall on. */
  from: CivilDate;
  /** The last day, absent — never ends. */
  until?: CivilDate;
}

/** Frontmatter keys of a template's schedule; a row made from it gets none of them. */
export const REPEAT_KEY = 'buba-repeat';
export const REPEAT_AT_KEY = 'buba-repeat-at';
export const REPEAT_FROM_KEY = 'buba-repeat-from';
export const REPEAT_UNTIL_KEY = 'buba-repeat-until';
/** The last occurrence made (wall-clock `YYYY-MM-DDTHH:mm`): the next run starts after it. */
export const REPEAT_LAST_KEY = 'buba-repeat-last';

/** The folder of a base's templates. */
export const templatesDir = (baseId: string): string => `${basePaths(baseId).dir}/templates`;
export const templatePath = (baseId: string, id: string): string => `${templatesDir(baseId)}/${id}.md`;

/** The base and template id of a template note's path, `null` for any other path. */
export function templateOf(path: string): { baseId: string; id: string } | null {
  const m = /^__buba-data\/bases\/([^/]+)\/templates\/([^/]+)\.md$/.exec(path);
  return m ? { baseId: m[1]!, id: m[2]! } : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

/** `HH:mm` to minutes after midnight, `null` for anything else. */
export function parseClock(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = +m[1]!;
  const min = +m[2]!;
  return h < 24 && min < 60 ? h * 60 + min : null;
}

const dayOnly = (d: CivilDate): CivilDate => ({ year: d.year, month: d.month, day: d.day });

/** A template's schedule from its frontmatter, `null` when it does not repeat. */
export function readSchedule(fm: Frontmatter | null | undefined): Schedule | null {
  const rule = parseRepeat(fm?.[REPEAT_KEY]);
  const from = parseCivil(fm?.[REPEAT_FROM_KEY]);
  if (!rule || rule.kind !== 'every' || !from) return null;
  const out: Schedule = { cadence: rule, from: dayOnly(from) };
  const at = parseClock(fm?.[REPEAT_AT_KEY]);
  if (at !== null) out.at = at;
  const until = parseCivil(fm?.[REPEAT_UNTIL_KEY]);
  if (until) out.until = dayOnly(until);
  return out;
}

/** The frontmatter keys a schedule is written as; `null` — the keys removed (no repeat). */
export function scheduleData(schedule: Schedule | null): Frontmatter {
  if (!schedule)
    return {
      [REPEAT_KEY]: null,
      [REPEAT_AT_KEY]: null,
      [REPEAT_FROM_KEY]: null,
      [REPEAT_UNTIL_KEY]: null,
      [REPEAT_LAST_KEY]: null,
    };
  return {
    [REPEAT_KEY]: repeatText(schedule.cadence),
    [REPEAT_AT_KEY]: schedule.at === undefined ? null : clock(schedule.at),
    [REPEAT_FROM_KEY]: civilText(schedule.from),
    [REPEAT_UNTIL_KEY]: schedule.until ? civilText(schedule.until) : null,
  };
}

/** An occurrence: the day with the schedule's time. */
const withAt = (d: CivilDate, at: number | undefined): CivilDate => ({
  ...dayOnly(d),
  hour: Math.floor((at ?? 0) / 60),
  minute: (at ?? 0) % 60,
});

/** The first day of the series: the start itself when it is one of its days, else the next one. */
function firstDay(s: Schedule): CivilDate {
  const { cadence, from } = s;
  if (cadence.unit === 'day') return from;
  if (cadence.unit === 'year') {
    if (!cadence.yearDay) return from;
    const { month, day } = cadence.yearDay;
    const offset = month - from.month;
    const same = addMonths(from, offset, day);
    return compareDays(same, from) >= 0 ? same : addMonths(from, offset + cadence.every * 12, day);
  }
  if (cadence.unit === 'week' && !cadence.days?.length) return from;
  if (cadence.unit === 'month') {
    // The anchor day in the start's own month, when it is not past yet (from the 10th, «on the 31st» — the 31st).
    const anchor = cadence.monthDay === 'last' ? 31 : (cadence.monthDay ?? from.day);
    const same = addMonths(from, 0, anchor);
    if (compareDays(same, from) >= 0) return same;
  }
  return repeatStep(cadence, addDays(from, -1), from);
}

/** Wall-clock order of two occurrences (minutes apart). */
const minutesOf = (d: CivilDate) => dayNumber(d) * 1440 + (d.hour ?? 0) * 60 + (d.minute ?? 0);

/**
 * The occurrences after `after` (exclusive; `null` — none made yet) up to `now` (inclusive), oldest first, at most
 * `max` — the newest ones when there are more (a device closed for weeks catches up the last few, not a flood).
 */
export function dueOccurrences(
  s: Schedule,
  after: CivilDate | null,
  now: CivilDate,
  max: number,
): CivilDate[] {
  const out: CivilDate[] = [];
  const nowAt = minutesOf(now);
  const afterAt = after ? minutesOf(after) : -Infinity;
  let day = firstDay(s);
  for (let i = 0; i < 20_000; i++) {
    if (s.until && compareDays(day, s.until) > 0) break;
    const at = withAt(day, s.at);
    if (minutesOf(at) > nowAt) break;
    if (minutesOf(at) > afterAt) {
      out.push(at);
      if (out.length > max) out.shift();
    }
    day = repeatStep(s.cadence, day, s.from);
  }
  return out;
}

/** The next occurrence after `now`, `null` when the series has ended. */
export function nextOccurrence(s: Schedule, now: CivilDate): CivilDate | null {
  const nowAt = minutesOf(now);
  let day = firstDay(s);
  for (let i = 0; i < 20_000; i++) {
    if (s.until && compareDays(day, s.until) > 0) return null;
    const at = withAt(day, s.at);
    if (minutesOf(at) > nowAt) return at;
    day = repeatStep(s.cadence, day, s.from);
  }
  return null;
}

/** A new schedule as Notion starts one: every week on today's weekday, from today. */
export function defaultSchedule(today: CivilDate): Schedule {
  return {
    cadence: { kind: 'every', unit: 'week', every: 1, days: [weekdayOf(today)] },
    from: dayOnly(today),
  };
}

/* 
                                                                                                                   
                                                                                                       
 */
export function occurrenceRowId(templateId: string, at: CivilDate): string {
  const ms = Date.UTC(at.year, at.month - 1, at.day, at.hour ?? 0, at.minute ?? 0);
  return seededId(ms, `template:${templateId}:${civilText(at)}`);
}

/** Keys of a template a row does not copy: the template's own (id, times, title, schedule) and who made it. */
const OWN_KEYS = new Set([ID_KEY, CREATED_KEY, EDITED_KEY, TITLE_KEY, ALIASES_KEY, CREATED_BY_KEY]);

/** What a row made from a template gets: its properties without the template's own keys and schedule. */
export function templateValues(fm: Frontmatter | null | undefined): Frontmatter {
  const out: Frontmatter = {};
  for (const [key, value] of Object.entries(fm ?? {}))
    if (!OWN_KEYS.has(key) && !key.startsWith('buba-repeat')) out[key] = value;
  return out;
}

/** A template note's text without its frontmatter: the text a row made from it starts with. */
export function templateBody(text: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text);
  return (m ? text.slice(m[0].length) : text).replace(/^\s*\n/, '');
}

/** The order of a base's templates in its menu: the saved order, then the rest by name. */
export function templateOrder<T extends { id: string; name: string }>(
  templates: readonly T[],
  saved: readonly string[] | undefined,
): T[] {
  const at = (id: string) => saved?.indexOf(id) ?? -1;
  return [...templates].sort((a, b) => {
    const x = at(a.id);
    const y = at(b.id);
    if (x >= 0 || y >= 0) return x < 0 ? 1 : y < 0 ? -1 : x - y;
    return a.name.localeCompare(b.name);
  });
}

/** The schedule an old «Repeat» value becomes (D5): a calendar repeat from the row's due date; «after done» — every N days. */
export function scheduleFromRepeat(rule: Repeat, due: CivilDate | null, today: CivilDate): Schedule {
  const start = dayOnly(due ?? today);
  const cadence: Cadence = rule.kind === 'after' ? { kind: 'every', unit: 'day', every: rule.days } : rule;
  const out: Schedule = { cadence, from: start };
  if (due?.hour !== undefined) out.at = due.hour * 60 + (due.minute ?? 0);
  return out;
}

/**
 * The occurrence a moved row stands for: its due date at the schedule's time — or, when the task is overdue, the
 * series' last occurrence by now, so the move does not make the rows of the days it was late. From the row and the
 * minute, not the clock's seconds: two runs in the same minute write the same template.
 */
export function lastMade(schedule: Schedule, due: CivilDate | null, now: CivilDate): CivilDate {
  const day = due ?? now;
  const at = schedule.at ?? 0;
  const dueAt = withAt(day, at);
  if (civilText(dueAt) >= civilText({ ...now, hour: now.hour ?? 0, minute: now.minute ?? 0 })) return dueAt;
  return dueOccurrences(schedule, dueAt, now, 1).at(-1) ?? dueAt;
}
