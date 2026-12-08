// Numeric editing of civil dates and clocks. The mask owns presentation only; existing parsers own validity.
import { parseTypedDate } from './calendar.ts';
import { parseTime } from './date-value.ts';
import type { CivilDate } from './dates.ts';

type Part = 'day' | 'month' | 'year' | 'hour' | 'minute';
export interface DateInputMask {
  parts: readonly { part: Part; size: number; after: string }[];
  language: string;
  clock: boolean;
}

export function dateInputMask(language: string, clock = false): DateInputMask {
  if (clock)
    return {
      language,
      clock,
      parts: [
        { part: 'hour', size: 2, after: ':' },
        { part: 'minute', size: 2, after: '' },
      ],
    };
  const parts: { part: Part; size: number; after: string }[] = [];
  const format = new Intl.DateTimeFormat(language, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    calendar: 'gregory',
    numberingSystem: 'latn',
    timeZone: 'UTC',
  });
  for (const p of format.formatToParts(Date.UTC(2026, 10, 29))) {
    if (p.type === 'day' || p.type === 'month' || p.type === 'year')
      parts.push({ part: p.type, size: p.type === 'year' ? 4 : 2, after: '' });
    else if (p.type === 'literal' && parts.length) parts.at(-1)!.after += p.value;
  }
  return { language, clock, parts };
}

const digits = (text: string) => text.replace(/\D/g, '');

export function maskedDateText(mask: DateInputMask, date?: CivilDate): string {
  if (!date) return '';
  return mask.parts.map((p) => String(date[p.part] ?? 0).padStart(p.size, '0') + p.after).join('');
}

interface Segment {
  value: string;
  start: number;
  end: number;
}
function segments(text: string, mask: DateInputMask): Segment[] | null {
  let at = 0;
  const out: Segment[] = [];
  for (const p of mask.parts) {
    const stop = p.after ? text.indexOf(p.after, at) : -1;
    const end = stop < 0 ? text.length : stop;
    const value = text.slice(at, end);
    if (!/^\d*$/.test(value) || value.length > p.size) return null;
    out.push({ value, start: at, end });
    at = stop < 0 ? text.length : end + p.after.length;
  }
  return at === text.length ? out : null;
}

/** A committed date needs complete day/month segments. YY uses the same century as a pasted date. */
export function parseMaskedDate(text: string, mask: DateInputMask): CivilDate | null {
  const tokens = segments(text, mask)?.map((segment) => segment.value);
  return tokens ? parseDateParts(tokens, mask, false) : null;
}

export function parseMaskedTime(text: string, mask: DateInputMask): string | null | undefined {
  if (!text) return null;
  const chunks = segments(text, mask);
  if (!chunks || chunks.some((s, i) => s.value.length !== mask.parts[i]!.size)) return undefined;
  return parseTime(text);
}

function allowed(values: string[], mask: DateInputMask): boolean {
  for (const [i, chunk] of values.entries()) {
    if (!chunk) continue;
    const p = mask.parts[i]!;
    if (chunk.length > p.size) return false;
    const max = { day: 31, month: 12, year: 9999, hour: 23, minute: 59 }[p.part];
    const min = p.part === 'hour' || p.part === 'minute' ? 0 : 1;
    if (chunk.length === p.size ? +chunk < min || +chunk > max : +chunk * 10 ** (p.size - chunk.length) > max)
      return false;
  }
  if (values.every((v, i) => v.length === mask.parts[i]!.size)) {
    const text = present(values, mask);
    return mask.clock ? parseTime(text) !== undefined : parseMaskedDate(text, mask) !== null;
  }
  return true;
}

function present(values: string[], mask: DateInputMask): string {
  let out = '';
  const last = values.findLastIndex((v) => !!v);
  for (let i = 0; i <= last; i++) {
    const p = mask.parts[i]!;
    const chunk = values[i]!;
    out += chunk;
    if (chunk.length === p.size || i < last) out += p.after;
  }
  return out;
}

/** A structured paste is parsed as supplied. Invalid ISO never falls through to locale digit order. */
function pastedDate(text: string, mask: DateInputMask, allowShort: boolean): CivilDate | null {
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(text))
    return parseTypedDate(text, mask.language, { year: 2000, month: 1, day: 1 });
  const tokens = text.match(/\d+/g);
  return tokens && parseDateParts(tokens, mask, allowShort);
}

function parseDateParts(
  tokens: string[],
  mask: DateInputMask,
  allowSingleDayMonth: boolean,
): CivilDate | null {
  if (tokens.length !== 3) return null;
  const value: Partial<Record<Part, number>> = {};
  for (const [i, p] of mask.parts.entries()) {
    const token = tokens[i]!;
    if (p.part === 'year') {
      if (token.length !== 2 && token.length !== 4) return null;
      value.year = token.length === 2 ? 2000 + +token : +token;
      if (!value.year) return null;
    } else {
      if (token.length !== p.size && !(allowSingleDayMonth && token.length === 1)) return null;
      value[p.part] = +token;
    }
  }
  return parseTypedDate(`${String(value.year).padStart(4, '0')}-${value.month}-${value.day}`, mask.language, {
    year: 2000,
    month: 1,
    day: 1,
  });
}

export interface MaskEdit {
  text: string;
  caret: number;
}
/** Selection positions are in displayed text; edits operate on digits, including deletion across a separator. */
export function editDateInput(
  text: string,
  start: number,
  end: number,
  insert: string,
  deletion: 'backward' | 'forward' | null,
  mask: DateInputMask,
  structuredPaste = true,
): MaskEdit | null {
  if (/[^\d\s./:\-\u200e\u200f]/.test(insert)) return null;
  // A keyboard replacement stays editable through the fourth year digit. A paste can normalize immediately.
  if (insert.length > 1 && start === 0 && end === text.length && /\D/.test(insert.trim())) {
    if (mask.clock) {
      const time = parseTime(insert);
      if (!time) return null;
      insert = time;
    } else {
      if (!structuredPaste && parseMaskedDate(insert, mask)) return { text: insert, caret: insert.length };
      const date = pastedDate(insert.trim(), mask, structuredPaste);
      if (!date) return null;
      insert = maskedDateText(mask, date);
    }
  } else if (structuredPaste && mask.clock && start === 0 && end === text.length && /^\d{3}$/.test(insert)) {
    const time = parseTime(insert);
    if (!time) return null;
    insert = time;
  }
  const parts = segments(text, mask);
  if (!parts) return null;
  if (start === end && deletion) {
    let pos = deletion === 'backward' ? start - 1 : start;
    const step = deletion === 'backward' ? -1 : 1;
    while (pos >= 0 && pos < text.length && /\D/.test(text[pos]!)) pos += step;
    if (pos >= 0 && pos < text.length) {
      start = pos;
      end = pos + 1;
    }
  }
  let index = parts.findIndex((s) => start <= s.end);
  if (index < 0) index = parts.length - 1;
  let offset = Math.max(0, Math.min(parts[index]!.value.length, start - parts[index]!.start));
  const values = parts.map((s) => {
    const a = Math.max(0, Math.min(s.value.length, start - s.start));
    const b = Math.max(a, Math.min(s.value.length, end - s.start));
    return s.value.slice(0, a) + s.value.slice(b);
  });
  let added = digits(insert);
  while (added) {
    const space = mask.parts[index]!.size - values[index]!.length;
    if (!space) {
      if (index === values.length - 1) return null;
      index++;
      offset = 0;
      continue;
    }
    const take = added.slice(0, space);
    values[index] = values[index]!.slice(0, offset) + take + values[index]!.slice(offset);
    offset += take.length;
    added = added.slice(take.length);
    if (added) {
      if (index === values.length - 1) return null;
      index++;
      offset = 0;
    }
  }
  if (!allowed(values, mask)) return null;
  const shown = present(values, mask);
  const result = segments(shown, mask)!;
  let caret = result[index]!.start + offset;
  if (!deletion && offset === mask.parts[index]!.size) caret += mask.parts[index]!.after.length;
  return { text: shown, caret: Math.min(caret, shown.length) };
}
