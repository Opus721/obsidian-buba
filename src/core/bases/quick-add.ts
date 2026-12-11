//                                                                                                            
//                                                                                                            
// title: a date (today, tomorrow, the day after tomorrow, a weekday, "in 3 days", 25.10, 2026-10-25), a
// priority after `!` (a word or !1–!4) and a project after `#`, matched by its title. Russian and English words
// both work whatever the language of Buba: what a person types has no language setting. No `obsidian` import.
import type { CivilDate } from './dates.ts';
import { parseTypedDate } from './calendar.ts';
import { parseTime } from './date-value.ts';
import { intlLanguage } from './values.ts';
import { addDays, daysInMonth, weekdayOf } from './days.ts';
import { PRIORITIES, type Priority } from './status.ts';
import { isWord } from './words.ts';

export interface QuickProject {
  /** Whatever the caller needs back: a row path. */
  id: string;
  title: string;
}

export type QuickPart = 'date' | 'priority' | 'project';

/** A recognised piece of the line, by its place in the text: the preview marks it. */
export interface QuickToken {
  kind: QuickPart;
  start: number;
  end: number;
}

export interface QuickTask {
  title: string;
  due?: CivilDate;
  priority?: Priority;
  project?: QuickProject;
  /** The first `#word` that named no project (shown as «project not found»; it stays in the title). */
  unknownProject?: string;
  tokens: QuickToken[];
}

interface Word {
  text: string;
  lower: string;
  start: number;
  end: number;
}

function words(text: string): Word[] {
  const out: Word[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)))
    out.push({ text: m[0], lower: m[0].toLocaleLowerCase(), start: m.index, end: m.index + m[0].length });
  return out;
}

/*                                                                                 */
const bare = (w: string) => w.replace(/[.,;:!?]+$/, '');

/** Meaning keys of the weekdays, 0 = Sunday (core/bases/words.ts). */
const WEEKDAY_KEYS = [
  'qaSunday',
  'qaMonday',
  'qaTuesday',
  'qaWednesday',
  'qaThursday',
  'qaFriday',
  'qaSaturday',
];

const UNIT_KEYS: [string, 'day' | 'week' | 'month'][] = [
  ['qaDays', 'day'],
  ['qaWeeks', 'week'],
  ['qaMonths', 'month'],
];

/** Priorities by word, and as !1–!4: 1 the most urgent, as Linear numbers them. */
const PRIORITY_KEYS: [string, Priority][] = [
  ['qaUrgent', 'urgent'],
  ['qaHigh', 'high'],
  ['qaMedium', 'medium'],
  ['qaLow', 'low'],
];

const unitOf = (w: string) => UNIT_KEYS.find(([key]) => isWord(key, w))?.[1];

function priorityOf(w: string): Priority | undefined {
  const n = Number(w);
  if (/^[1-4]$/.test(w)) return PRIORITIES[n - 1];
  return PRIORITY_KEYS.find(([key]) => isWord(key, w))?.[1];
}

function weekdayOfWord(w: string): number | null {
  const i = WEEKDAY_KEYS.findIndex((key) => isWord(key, w));
  return i >= 0 ? i : null;
}

/** The next given weekday after `today` (a weekday named on that very day is a week ahead, as TickTick reads it). */
function nextWeekday(today: CivilDate, day: number): CivilDate {
  const diff = (day - weekdayOf(today) + 7) % 7 || 7;
  return addDays(today, diff);
}

function inUnits(today: CivilDate, n: number, unit: 'day' | 'week' | 'month'): CivilDate {
  if (unit === 'day') return addDays(today, n);
  if (unit === 'week') return addDays(today, 7 * n);
  const total = today.year * 12 + today.month - 1 + n;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return { year, month, day: Math.min(today.day, daysInMonth(year, month)) };
}

/** Dotted numbers with a one-digit month also look like versions and decimal quantities in a title. */
function digitsDate(w: string, today: CivilDate, explicit = false): CivilDate | null {
  if (!explicit && /^\d{1,2}\.\d$/.test(w)) return null;
  const language = intlLanguage();
  const date = parseTypedDate(w, language, today);
  // A yearless February 29 keeps its next real occurrence, including across a non-leap century.
  if (!/^\d{1,2}[./]\d{1,2}$/.test(w)) return date;
  const leap = parseTypedDate(w, language, { year: 2000, month: 1, day: 1 });
  if (leap?.month !== 2 || leap.day !== 29) return date;
  let year = today.year + Number(today.month > 2);
  while (daysInMonth(year, 2) < 29) year++;
  return { year, month: 2, day: 29 };
}

interface DateHit {
  due: CivilDate;
  /** Index of the first and last word taken. */
  from: number;
  to: number;
}

/*                                                                    */
function dateAt(ws: Word[], i: number, today: CivilDate): DateHit | null {
  const w = bare(ws[i]!.lower);
  if (isWord('qaToday', w)) return { due: today, from: i, to: i };
  if (isWord('qaTomorrow', w)) return { due: addDays(today, 1), from: i, to: i };
  if (isWord('qaAfterTomorrow', w)) return { due: addDays(today, 2), from: i, to: i };
  const day = weekdayOfWord(w);
  if (day !== null && !/^[a-z]{2,5}$/.test(w)) return { due: nextWeekday(today, day), from: i, to: i };
  //                                                                            
  if (isWord('qaOn', w) && ws[i + 1]) {
    const next = bare(ws[i + 1]!.lower);
    const d = weekdayOfWord(next);
    if (d !== null) return { due: nextWeekday(today, d), from: i, to: i + 1 };
    if (isWord('qaToday', next)) return { due: today, from: i, to: i + 1 };
    if (isWord('qaTomorrow', next)) return { due: addDays(today, 1), from: i, to: i + 1 };
    if (isWord('qaAfterTomorrow', next)) return { due: addDays(today, 2), from: i, to: i + 1 };
    const due = digitsDate(next, today, true);
    if (due) return { due, from: i, to: i + 1 };
  }
  //                                                         
  if (isWord('qaIn', w) && ws[i + 1]) {
    const second = bare(ws[i + 1]!.lower);
    const n = Number(second);
    const third = ws[i + 2] ? unitOf(bare(ws[i + 2]!.lower)) : undefined;
    if (Number.isInteger(n) && n > 0 && n <= 999 && third)
      return { due: inUnits(today, n, third), from: i, to: i + 2 };
    if (isWord('qaOne', second) && third) return { due: inUnits(today, 1, third), from: i, to: i + 2 };
    //                                           
    const unit = unitOf(second);
    if (unit) return { due: inUnits(today, 1, unit), from: i, to: i + 1 };
  }
  if (i > 0 && isWord('qaVersion', bare(ws[i - 1]!.lower)) && /^\d+(?:\.\d{1,2})+$/.test(w)) return null;
  const digits = digitsDate(w, today);
  if (digits) return { due: digits, from: i, to: i };
  return null;
}

/*                                                                                             */
const titleWords = (title: string) =>
  title
    .toLocaleLowerCase()
    .split(/[\s\-_.,;:/()]+/)
    .filter(Boolean);

/**
 * Projects a typed `#word` may mean, as TickTick's list after `#` (review 6, T4): titles starting with it first,
 * then titles with a word starting with it; an empty word — every project. In the given order within each part.
 */
export function projectsByStart(word: string, projects: readonly QuickProject[]): QuickProject[] {
  const q = word.toLocaleLowerCase();
  if (!q) return [...projects];
  const named = projects.filter((p) => p.title.trim());
  const first = named.filter((p) => p.title.trim().toLocaleLowerCase().startsWith(q));
  const inside = named.filter((p) => !first.includes(p) && titleWords(p.title).some((w) => w.startsWith(q)));
  return [...first, ...inside];
}

/** The `#word` the caret stands in (for suggestions): its place in the text and the typed part after `#`. */
export function hashAt(text: string, caret: number): { start: number; end: number; word: string } | null {
  let start = caret;
  while (start > 0 && !/\s/.test(text.charAt(start - 1))) start--;
  if (text.charAt(start) !== '#') return null;
  let end = caret;
  while (end < text.length && !/\s/.test(text.charAt(end))) end++;
  return { start, end, word: text.slice(start + 1, caret) };
}

/* 
                                                                                                              
                                                                                                                 
                                                                                                                   
                                                                                                                 
                    
 */
export function parseQuickAdd(
  text: string,
  today: CivilDate,
  projects: readonly QuickProject[] = [],
  literalDate: string | true = '',
): QuickTask {
  const ws = words(text);
  const taken = new Set<number>();
  const tokens: QuickToken[] = [];
  const out: QuickTask = { title: '', tokens };
  const take = (from: number, to: number, kind: QuickPart, end?: number) => {
    for (let k = from; k <= to; k++) taken.add(k);
    tokens.push({ kind, start: ws[from]!.start, end: end ?? ws[to]!.end });
  };
  const sorted = [...projects].sort((a, b) => b.title.length - a.title.length);
  for (let i = 0; i < ws.length; i++) {
    if (taken.has(i)) continue;
    const w = ws[i]!;
    if (!out.priority && w.text.startsWith('!') && w.text.length > 1) {
      const p = priorityOf(bare(w.lower.slice(1)));
      if (p) {
        out.priority = p;
        take(i, i, 'priority');
        continue;
      }
    }
    if (!out.project && w.text.startsWith('#') && w.text.length > 1) {
      const rest = text.slice(w.start + 1).toLocaleLowerCase();
      const hit = sorted.find((p) => {
        const name = p.title.trim().toLocaleLowerCase();
        if (!name || !rest.startsWith(name)) return false;
        const after = rest.charAt(name.length);
        return after === '' || /[\s.,;:!?]/.test(after);
      });
      if (hit) {
        const end = w.start + 1 + hit.title.trim().length;
        let to = i;
        while (ws[to + 1] && ws[to + 1]!.start < end) to++;
        out.project = hit;
        take(i, to, 'project', end);
        continue;
      }
      const word = bare(w.text.slice(1));
      const starts = word.length > 1 ? projectsByStart(word, projects) : [];
      const lead = starts.filter((p) =>
        p.title.trim().toLocaleLowerCase().startsWith(word.toLocaleLowerCase()),
      );
      const one = starts.length === 1 ? starts[0] : lead.length === 1 ? lead[0] : undefined;
      if (one) {
        out.project = one;
        take(i, i, 'project', bareEnd(w));
        continue;
      }
      out.unknownProject ??= w.text;
    }
    if (!out.due && literalDate !== true) {
      const d = dateAt(ws, i, today);
      if (d) {
        const next = ws[d.to + 1];
        const at = next && isWord('qaAtTime', bare(next.lower)) ? d.to + 2 : d.to + 1;
        const clock = ws[at] && bare(ws[at].lower);
        const time = clock && /^\d{1,2}:\d{2}$/.test(clock) ? parseTime(clock) : null;
        if (time) {
          const [hour, minute] = time.split(':').map(Number);
          d.due = { ...d.due, hour, minute };
          d.to = at;
        }
        const end = bareEnd(ws[d.to]!);
        if (literalDate === text.slice(ws[d.from]!.start, end)) {
          i = d.to;
          continue;
        }
        out.due = d.due;
        take(d.from, d.to, 'date', end);
        i = d.to;
        continue;
      }
    }
  }
  // The title: the text without the recognised pieces, spaces collapsed.
  let title = '';
  let at = 0;
  for (const tok of [...tokens].sort((a, b) => a.start - b.start)) {
    title += text.slice(at, tok.start);
    at = tok.end;
  }
  title += text.slice(at);
  out.title = title
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/^[\s.,;:]+/, '')
    .trim();
  tokens.sort((a, b) => a.start - b.start);
  return out;
}

/*                                                                                              */
function bareEnd(w: Word): number {
  return w.start + bare(w.text).length;
}
