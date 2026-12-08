// Date formats of a date field (spec, addition 27.10 item 8), as in Notion: relative ("today", "in 3 days",
//                                                                                                            
// short ("22 Oct") and ISO (2026-10-22), each with the time in 24 or 12 hours or without it. The default
// follows Buba's "Language and region" settings: 24/12 hours, and the day/month order of numeric dates; a month
// word goes where the language puts it (joinDate in core/inspector/date.ts), and outside ru/uk/en the whole date
// is the language's own (languageDate there); numbers and the time are in the language's digits, ISO in Latin.
// Only the display changes: the stored value is always `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`, a date on the wall
// clock with no zone, so the calendar arithmetic here is on civil days, never on the device's time zone.
// Month and weekday words come from `Intl` in the Buba language; other words from the dictionary.
import { t } from '../i18n/dict/bases.ts';
import { joinDate, languageDate, localDigits, type DateLook } from '../inspector/date.ts';

export const DATE_STYLES = ['default', 'relative', 'long', 'numeric', 'short', 'iso'] as const;
export type DateStyle = (typeof DATE_STYLES)[number];
/** `default` follows the Buba setting; `hidden` shows no time even when the value has one. */
export const TIME_STYLES = ['default', '24h', '12h', 'hidden'] as const;
export type TimeStyle = (typeof TIME_STYLES)[number];

export interface DateFieldFormat {
  date?: DateStyle;
  time?: TimeStyle;
}

/** A date on the wall clock: month 1–12; `hour` and `minute` only when the value has a time. */
export interface CivilDate {
  year: number;
  month: number;
  day: number;
  hour?: number;
  minute?: number;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/;
/** A time with its zone: `…T06:00:00.000Z`, `…T09:00+03:00` — a moment, not a wall-clock time. */
const ZONED = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})/;
const DAY_MS = 86_400_000;

const DATE_TEXT = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/* 
                                                                                                            
                                                                                                             
               
 */
export function isDateText(text: string): boolean {
  return DATE_TEXT.test(text.trim()) && parseCivil(text) !== null;
}

/** A stored date value; `null` for anything that is not one (shown as text by the caller). */
export function parseCivil(value: unknown): CivilDate | null {
  if (typeof value !== 'string') return null;
  // A moment with its zone (a row's `buba-created`, Notion's times): the wall clock of this device, not of the
  // zone it was written in — `06:00Z` is 09:00 in Moscow, and a row made at 01:30 there is today's (G22).
  const zoned = ZONED.exec(value.trim());
  if (zoned) {
    const at = new Date(zoned[0].replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    if (!Number.isNaN(at.getTime()))
      return {
        year: at.getFullYear(),
        month: at.getMonth() + 1,
        day: at.getDate(),
        hour: at.getHours(),
        minute: at.getMinutes(),
      };
  }
  const m = DATE.exec(value.trim());
  if (!m) return null;
  const d: CivilDate = { year: +m[1]!, month: +m[2]!, day: +m[3]! };
  if (d.month < 1 || d.month > 12 || d.day < 1 || d.day > 31) return null;
  if (m[4] !== undefined) {
    d.hour = +m[4];
    d.minute = +m[5]!;
  }
  return d;
}

/** Today on this device's clock. */
export function civilToday(now: Date = new Date()): CivilDate {
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

/** Days since 1970-01-01 of a civil date: differences are whole days, whatever the time zone or DST. */
export function dayNumber(d: CivilDate): number {
  return Math.round(Date.UTC(d.year, d.month - 1, d.day) / DAY_MS);
}

/** Day of the week, 0 = Sunday. */
function weekday(d: CivilDate): number {
  return new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
}

/** First day of the week of the language: Sunday in English, Monday elsewhere (as Obsidian's calendar). */
export function weekStart(language: string): 0 | 1 {
  const tag = language.toLowerCase();
  return tag === 'en' || tag === 'en-us' ? 0 : 1;
}

/** Day number of the first day of the week holding `d`. */
function weekOf(d: CivilDate, start: 0 | 1): number {
  return dayNumber(d) - ((weekday(d) - start + 7) % 7);
}

const formats = new Map<string, Intl.DateTimeFormat>();
function intl(language: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${language}|${JSON.stringify(options)}`;
  let f = formats.get(key);
  if (!f)
    formats.set(
      key,
      (f = new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC', calendar: 'gregory' })),
    );
  return f;
}

/** Noon of the civil date in UTC: the time zone of {@link intl}, so the day never shifts. */
const noon = (d: CivilDate): number => Date.UTC(d.year, d.month - 1, d.day, 12);

function parts(
  language: string,
  options: Intl.DateTimeFormatOptions,
  d: CivilDate,
): Partial<Record<Intl.DateTimeFormatPartTypes, string>> {
  const out: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const p of intl(language, options).formatToParts(noon(d))) out[p.type] = p.value;
  return out;
}

/**
 * A date with a month word: as the language writes it (`languageDate`: «20. Okt. 2026», «2026. okt. 20.»), or
 * joined by Buba for ru/uk/en and numeric months, the order then following the setting where the language allows.
 */
function wordDate(
  language: string,
  options: Intl.DateTimeFormatOptions,
  d: CivilDate,
  look: DateLook,
  year: string | null,
): string {
  const p = parts(language, options, d);
  const own = languageDate(intl(language, options), noon(d), p.month ?? '');
  if (own !== null) return own;
  return joinDate(look.dateFormat, language, p.day ?? String(d.day), p.month ?? '', year);
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The time of a value in 24 or 12 hours, as the language writes it (review 4, NEW-11): "14:05"; "2:05 PM",
 * "오후 2:05", "2:05 م", "du. 2:05" — the day period and its place are the language's (`Intl`). Latin digits:
 * the caller puts the language's own digits in, as for dates.
 */
export function formatClock(hour: number, minute: number, twelve: boolean, language = 'en'): string {
  if (!twelve) return `${pad(hour)}:${pad(minute)}`;
  const options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', hour12: true };
  try {
    return intl(`${language}-u-nu-latn`, options).format(Date.UTC(2000, 0, 1, hour, minute));
  } catch {
    const h = hour % 12 === 0 ? 12 : hour % 12;
    return `${h}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`;
  }
}

const joiners = new Map<string, string>();

/**
 * What joins a date and its time in the language: ", " in most, "، " in Arabic and Persian, a space in Thai,
 * Japanese, Chinese and Korean — the separator `Intl` puts before the time, without the date's own ending.
 */
export function dateTimeJoiner(language: string): string {
  let out = joiners.get(language);
  if (out !== undefined) return out;
  out = ', ';
  try {
    const p = intl(language, { dateStyle: 'medium', timeStyle: 'short' }).formatToParts(
      Date.UTC(2026, 9, 22, 14, 5),
    );
    const at = p.findIndex((x) => x.type === 'hour' || x.type === 'dayPeriod');
    const lit = at > 0 && p[at - 1]!.type === 'literal' ? p[at - 1]!.value : ', ';
    out = /[,،]?\s*$/.exec(lit)?.[0] || ' ';
  } catch {
    out = ', ';
  }
  joiners.set(language, out);
  return out;
}

/** The date part alone, in a fixed (not relative) style. */
function fixedDate(
  d: CivilDate,
  style: DateStyle,
  look: DateLook,
  today: CivilDate,
  language: string,
): string {
  switch (style) {
    case 'iso':
      return `${d.year}-${pad(d.month)}-${pad(d.day)}`;
    case 'numeric':
      return localDigits(
        joinDate(look.dateFormat, language, pad(d.day), pad(d.month), String(d.year)),
        language,
      );
    case 'long': {
      //                                                                         
      const options = { day: 'numeric', month: 'long', year: 'numeric' } as const;
      return wordDate(language, options, d, look, parts(language, options, d).year ?? String(d.year));
    }
    case 'short': {
      if (d.year === today.year) return wordDate(language, { day: 'numeric', month: 'short' }, d, look, null);
      const options = { day: 'numeric', month: 'short', year: 'numeric' } as const;
      return wordDate(language, options, d, look, parts(language, options, d).year ?? String(d.year));
    }
    default: {
      const options = { day: 'numeric', month: 'short', year: 'numeric' } as const;
      return wordDate(language, options, d, look, parts(language, options, d).year ?? String(d.year));
    }
  }
}

/**
 * Relative words for a date near today, `null` farther away: today, tomorrow, yesterday; in 2–6 days and
 * 2–6 days ago; then the next or the last calendar week (by the language's first weekday).
 */
export function relativeWords(d: CivilDate, today: CivilDate, language: string): string | null {
  const diff = dayNumber(d) - dayNumber(today);
  if (diff === 0) return t('dateToday');
  if (diff === 1) return t('dateTomorrow');
  if (diff === -1) return t('dateYesterday');
  if (diff >= 2 && diff <= 6) return t('dateInDays', { count: diff });
  if (diff <= -2 && diff >= -6) return t('dateDaysAgo', { count: -diff });
  const start = weekStart(language);
  const weeks = Math.round((weekOf(d, start) - weekOf(today, start)) / 7);
  if (weeks === 1) return t('dateNextWeek');
  if (weeks === -1) return t('dateLastWeek');
  return null;
}

/**
 * A stored date as the field shows it. Not a date: the text as is. A value without a time never shows one;
 * with a time, unless the field hides it, in the field's or the setting's 24/12 hours.
 */
export function formatFieldDate(
  value: unknown,
  format: DateFieldFormat,
  look: DateLook,
  today: CivilDate,
  language: string,
): string {
  const d = parseCivil(value);
  if (!d) {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return value === undefined || value === null ? '' : JSON.stringify(value);
  }
  const style = format.date ?? 'default';
  const date =
    (style === 'relative' ? relativeWords(d, today, language) : null) ??
    fixedDate(d, style === 'relative' ? 'default' : style, look, today, language);
  const time = format.time ?? 'default';
  if (d.hour === undefined || time === 'hidden') return date;
  const twelve = time === '12h' || (time === 'default' && look.timeFormat === '12h');
  // ISO stays Latin and English throughout; otherwise the language's day period, digits and joiner.
  if (style === 'iso') return `${date}, ${formatClock(d.hour, d.minute ?? 0, twelve)}`;
  const clock = formatClock(d.hour, d.minute ?? 0, twelve, language);
  // The time is in the digits of the date next to it (Persian «۱۴:۰۵»).
  return `${date}${dateTimeJoiner(language)}${localDigits(clock, language)}`;
}

/* 
                                                                                                                 
                                                                                                                    
                                                           
 */
export function shortFieldDate(
  value: unknown,
  look: DateLook,
  today: CivilDate,
  language: string,
  relative = false,
): string {
  const d = parseCivil(value);
  if (!d) return '';
  if (relative && Math.abs(dayNumber(d) - dayNumber(today)) <= 1) {
    const words = relativeWords(d, today, language);
    if (words) return words;
  }
  return fixedDate(d, d.year === today.year ? 'short' : 'numeric', look, today, language);
}

/** Milliseconds until the next local midnight: relative dates are drawn again then. */
export function msToMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  return Math.max(1000, next.getTime() - now.getTime());
}
