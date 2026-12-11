// Buba date and time follow the "Date format" and "Time format" settings (Settings → Buba → Language and
// region), not the Obsidian language. No `obsidian` import, so `node --test` checks it as is.
import { t } from '../i18n/dict/inspector.ts';

/* 
                                                                                                             
                                                                                                              
                                     
 */
export const DATE_FORMATS = ['dmy', 'mdy'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
/** "Time format": `24h` is 24-hour (23:31), `12h` is 12-hour (11:31 PM). */
export const TIME_FORMATS = ['24h', '12h'] as const;
export type TimeFormat = (typeof TIME_FORMATS)[number];

export interface DateLook {
  dateFormat: DateFormat;
  timeFormat: TimeFormat;
}

/** Defaults: day first and 24-hour time. */
export const DEFAULT_DATE_LOOK: Readonly<DateLook> = Object.freeze({ dateFormat: 'dmy', timeFormat: '24h' });

/** Digits of any script (`\p{Nd}`): a month written as a number, not a word (ja, zh, cs, fi). */
const NUMERIC = /^\p{Nd}+$/u;

/**
 * Date and time: "21 Oct 2026, 23:31", "Oct 21, 2026, 11:31 PM". Day/month order (see {@link joinDate}) and 12
 * or 24 hours come from `look`; the language (`language` is a tag from src/platform/locale.ts, default `Intl` language if
 * absent) gives the month name and digits, as Obsidian does for its own numbers; outside ru/uk/en a date with a
 * month word is written whole by the language ({@link languageDate}). A language with numeric
 * months gives "21.10.2026" and "10/21/2026". AM/PM is Latin in any language. The calendar is always
 * Gregorian, as Obsidian dates (`moment`): otherwise `Intl` writes the Persian solar year or the Thai
 * Buddhist one. The time zone is the device's unless given.
 */
export function formatDateTime(
  ms: number,
  language: string | undefined,
  look: Readonly<DateLook> = DEFAULT_DATE_LOOK,
  timeZone?: string,
): string {
  const format = dateFormat(language, timeZone);
  const { day = '', month = '', year = '' } = parts(format, ms);
  const date = languageDate(format, ms, month) ?? joinDate(look.dateFormat, language, day, month, year);
  const twelve = look.timeFormat === '12h';
  const time = parts(
    intlFormat(language, {
      hour: twelve ? 'numeric' : '2-digit',
      minute: '2-digit',
      hourCycle: twelve ? 'h12' : 'h23',
      timeZone,
    }),
    ms,
  );
  const clock = `${time.hour ?? ''}:${time.minute ?? ''}`;
  if (!twelve) return `${date}, ${clock}`;
  // Noon and later is PM: the hour of day in the time zone, in Latin digits.
  const hour = Number(parts(intlFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone }), ms).hour);
  return `${date}, ${clock} ${hour < 12 ? 'AM' : 'PM'}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * Short time, as in Notion and GitHub: "now" under a minute (and slightly ahead of `now`:
 * another device's clock), then minutes ("5m") under an hour, hours under a day, days
 * under 7 days (elapsed time, rounded down), then day and month without time ("6 Oct",
 * "Oct 6"), with the year only if it is not the current calendar year in the time zone
 * ("6 Oct 2025"). Day/month order: {@link joinDate}; words follow the Buba language.
 */
export function formatRelative(
  ms: number,
  now: number,
  language: string | undefined,
  look: Readonly<DateLook> = DEFAULT_DATE_LOOK,
  timeZone?: string,
): string {
  const ago = now - ms;
  if (ago > -MINUTE) {
    if (ago < MINUTE) return t('agoNow');
    if (ago < HOUR) return t('agoMinutes', { count: Math.floor(ago / MINUTE) });
    if (ago < DAY) return t('agoHours', { count: Math.floor(ago / HOUR) });
    if (ago < WEEK) return t('agoDays', { count: Math.floor(ago / DAY) });
  }
  const thisYear = yearOf(ms, timeZone) === yearOf(now, timeZone);
  const format = dateFormat(language, timeZone, !thisYear);
  const { day = '', month = '', year = '' } = parts(format, ms);
  return (
    languageDate(format, ms, month) ?? joinDate(look.dateFormat, language, day, month, thisYear ? null : year)
  );
}

/** Year by the time zone's calendar. */
function yearOf(ms: number, timeZone: string | undefined): string | undefined {
  return parts(intlFormat('en', { year: 'numeric', calendar: 'gregory', timeZone }), ms).year;
}

const formats = new Map<string, Intl.DateTimeFormat>();

/* 
                                                                                                                      
                                                                                                     
 */
function intlFormat(language: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${language ?? ''}\u0001${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(language, options);
    formats.set(key, format);
  }
  return format;
}

function parts(
  format: Intl.DateTimeFormat,
  ms: number,
): Partial<Record<Intl.DateTimeFormatPartTypes, string>> {
  const out: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const part of format.formatToParts(ms)) out[part.type] = part.value;
  return out;
}

/** Day, month and (unless `withYear` is false) year format of the language: short month word, Gregorian calendar. */
function dateFormat(
  language: string | undefined,
  timeZone: string | undefined,
  withYear = true,
): Intl.DateTimeFormat {
  return intlFormat(language, {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    calendar: 'gregory',
    timeZone,
  });
}

/* 
                                                                                                                
                                                                                                         
 */
const HAND_JOINED: ReadonlySet<string> = new Set(['ru', 'uk', 'en']);

/**
 * A date with a month word in any other language, exactly as the language writes it (`Intl`): «20. Okt. 2026»
 * in German, «20 de octubre de 2026» in Spanish, «2026. okt. 20.» in Hungarian, «2026년 10월 20일» in Korean —
 * a hand join gets the dots, the «de» and the year-first order wrong (review 3, P-14). `null` where Buba joins
 * the date itself: a numeric month (follows the "Date format" setting) or a language of {@link HAND_JOINED}. The
 * language is the one `Intl` resolved, so an unknown tag falls back as the format does.
 */
export function languageDate(format: Intl.DateTimeFormat, ms: number, month: string): string | null {
  if (NUMERIC.test(month)) return null;
  const base = format.resolvedOptions().locale.split('-')[0]!.toLowerCase();
  return HAND_JOINED.has(base) ? null : format.format(ms);
}

const digitSets = new Map<string, readonly string[] | null>();

/**
 * Latin digits of `text` in the digits the language writes dates with: Persian «۱۴:۰۵» in Persian, as the date
 * next to it and the inspector (review 3, P-14); unchanged where the language uses Latin digits. Letters (AM/PM)
 * are left as they are.
 */
export function localDigits(text: string, language: string | undefined): string {
  const key = language ?? '';
  let set = digitSets.get(key);
  if (set === undefined) {
    const system = new Intl.DateTimeFormat(language).resolvedOptions().numberingSystem;
    set =
      system === 'latn'
        ? null
        : Array.from({ length: 10 }, (_, i) =>
            new Intl.NumberFormat(language, { numberingSystem: system, useGrouping: false }).format(i),
          );
    digitSets.set(key, set);
  }
  const digits = set;
  return digits ? text.replace(/[0-9]/g, (d) => digits[+d]!) : text;
}

const monthFirst = new Map<string, boolean>();

/* 
                                                                                                           
                                                                                                       
                                                                                
 */
export function monthWordFirst(language: string | undefined): boolean {
  const key = language ?? '';
  let first = monthFirst.get(key);
  if (first === undefined) {
    const types = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', calendar: 'gregory' })
      .formatToParts(Date.UTC(2026, 9, 21, 12))
      .map((p) => p.type);
    first = types.indexOf('month') < types.indexOf('day');
    monthFirst.set(key, first);
  }
  return first;
}

/* 
                                                                                                              
                                                                                                          
                                                                                                        
                                                                                                            
                                                            
 */
export function joinDate(
  order: DateFormat,
  language: string | undefined,
  day: string,
  month: string,
  year: string | null,
): string {
  if (NUMERIC.test(month)) {
    if (order === 'mdy') return year === null ? `${month}/${day}` : `${month}/${day}/${year}`;
    return year === null ? `${day}.${month}` : `${day}.${month}.${year}`;
  }
  if (order === 'mdy' && monthWordFirst(language))
    return year === null ? `${month} ${day}` : `${month} ${day}, ${year}`;
  return year === null ? `${day} ${month}` : `${day} ${month} ${year}`;
}
