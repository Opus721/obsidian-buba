// Field values as stored in frontmatter, parsed from what a person typed and shown in cells. Numbers and
//                                                                                                   
import { currentLanguage, PSEUDO } from '../i18n/index.ts';
import type { NumberFormat } from './fields.ts';
import { CURRENCIES, isCurrency, withCurrency, withoutCurrency, type CurrencyId } from './currency.ts';
import { formatPhone } from './phone.ts';
import { isLinkUrl } from '../storage/link.ts';

/** Language tag for `Intl`: the Buba language, English for the pseudo-language. */
export function intlLanguage(): string {
  const language = currentLanguage();
  return language === PSEUDO ? 'en' : language;
}

/** A frontmatter value as a list: nothing is `[]`, one value is `[value]`. */
export function asList(value: unknown): unknown[] {
  if (value === undefined || value === null || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

/** No value: absent, `null`, empty text or an empty list. Such a value is removed from frontmatter. */
export function isEmpty(value: unknown): boolean {
  return (
    value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
  );
}

/** Text values of a list, as select and multi-select fields keep them. */
export function textValues(value: unknown): string[] {
  return asList(value)
    .filter((v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    .map(String);
}

/*                                                                                                                   */
export type DecimalSign = 'auto' | 'comma' | 'point';
export type GroupSign = 'auto' | 'space' | 'comma' | 'point' | 'none';
const DECIMAL_SIGNS: Record<Exclude<DecimalSign, 'auto'>, string> = { comma: ',', point: '.' };
const GROUP_SIGNS: Record<Exclude<GroupSign, 'auto'>, string> = {
  space: '\u00a0',
  comma: ',',
  point: '.',
  none: '',
};
let signs: { decimal: string | null; group: string | null } = { decimal: null, group: null };

/**
 * The signs Settings → Buba → Bases chose: every number of a base is shown and read with them. A thousands
 * separator that is the decimal sign too would make numbers unreadable: it becomes a space then.
 */
export function setNumberSigns(decimal: DecimalSign, group: GroupSign): void {
  const d = decimal === 'auto' ? null : DECIMAL_SIGNS[decimal];
  let g = group === 'auto' ? null : GROUP_SIGNS[group];
  if (g !== null && g !== '' && g === d) g = GROUP_SIGNS.space;
  signs = { decimal: d, group: g };
  numberFormats.clear();
}

/** `Intl.NumberFormat` with the chosen signs in place of the language's. */
interface NumberWriter {
  format(n: number): string;
  formatToParts(n: number): Intl.NumberFormatPart[];
}

const numberFormats = new Map<string, NumberWriter>();
function numberFormat(language: string, digits = 2, least = 0): NumberWriter {
  const key = `${language}\u0001${digits}\u0001${least}`;
  let format = numberFormats.get(key);
  if (!format) {
    const intl = new Intl.NumberFormat(language, {
      maximumFractionDigits: Math.max(digits, least),
      minimumFractionDigits: least,
    });
    const own = { ...signs };
    const parts = (n: number): Intl.NumberFormatPart[] =>
      own.decimal === null && own.group === null
        ? intl.formatToParts(n)
        : intl.formatToParts(n).map((p) =>
            p.type === 'decimal' && own.decimal !== null
              ? { ...p, value: own.decimal }
              : p.type === 'group' && own.group !== null
                ? { ...p, value: own.group }
                : // The language's separator is the chosen decimal sign («1,234» with a decimal comma): a space.
                  p.type === 'group' && p.value === own.decimal
                  ? { ...p, value: GROUP_SIGNS.space }
                  : p,
          );
    format =
      own.decimal === null && own.group === null
        ? { format: (n) => intl.format(n), formatToParts: parts }
        : {
            format: (n) =>
              parts(n)
                .map((p) => p.value)
                .join(''),
            formatToParts: parts,
          };
    numberFormats.set(key, format);
  }
  return format;
}

/** Digits after the point of a number as stored (its shortest text): `1.234` has 3, `1e-7` has 7. */
export function decimalsOf(n: number): number {
  const [mantissa = '', exp = '0'] = String(Math.abs(n)).split('e');
  const frac = mantissa.split('.')[1]?.length ?? 0;
  return Math.min(20, Math.max(0, frac - Number(exp)));
}

/* 
                                                                                                              
                                                                                                                 
                     
 */
export function formatNumber(
  n: number,
  format: NumberFormat = 'plain',
  language = intlLanguage(),
  decimals?: number,
): string {
  if (!Number.isFinite(n)) return '';
  const fixed = (digits: number) => numberFormat(language, digits, digits);
  // As many decimals as stored (review 2A, N5): the cell agrees with the value and the edit box.
  if (format === 'percent') {
    const p = Number((n * 100).toPrecision(15));
    return `${(decimals === undefined ? numberFormat(language, decimalsOf(p)) : fixed(decimals)).format(p)} %`;
  }
  const digits = decimalsOf(n);
  if (format === 'plain')
    return (decimals === undefined ? numberFormat(language, digits) : fixed(decimals)).format(n);
  if (!isCurrency(format)) return numberFormat(language, digits).format(n);
  // Money with kopecks or cents shows two of them, as Notion does: «$7,50», not «$7,5»; a whole sum stays whole.
  const money = decimals === undefined ? numberFormat(language, digits, digits ? 2 : 0) : fixed(decimals);
  const amount = money.format(Math.abs(n));
  // A sign before the currency: «-$15», not «$-15»; none for a sum rounded to zero.
  return withCurrency(format, amount, n < 0 && /[1-9]/.test(amount));
}

/*                                                                                                            */
export function currencyName(id: CurrencyId, language = intlLanguage()): string {
  let name: string | undefined;
  try {
    name = new Intl.DisplayNames([language], { type: 'currency' }).of(CURRENCIES[id].code);
  } catch {
    name = undefined;
  }
  const text = name ?? CURRENCIES[id].code;
  return text.charAt(0).toLocaleUpperCase(language) + text.slice(1);
}

/** Text of any frontmatter value: empty for nothing, JSON for lists and objects. */
export function plainText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  return JSON.stringify(value) ?? '';
}

/** Group and decimal signs of a language, as `Intl` writes numbers. */
function numberSigns(language: string): { group: string; decimal: string } {
  const parts = numberFormat(language).formatToParts(12345.6);
  // No separator at all: none to skip in what is typed — a comma or point there is the decimal sign or refused.
  const group = parts.find((p) => p.type === 'group')?.value ?? (signs.group === '' ? '' : ',');
  const decimal = parts.find((p) => p.type === 'decimal')?.value ?? '.';
  return { group: /\s/.test(group) ? ' ' : group, decimal };
}

/** Digits grouped by threes with `sep`: `45,000`, `1,234,567`. */
function grouped(text: string, sep: string): boolean {
  const parts = text.split(sep);
  return (
    parts.length > 1 && /^\d{1,3}$/.test(parts[0] ?? '') && parts.slice(1).every((p) => /^\d{3}$/.test(p))
  );
}

/**
 * A number from what a person typed, read in the Buba language: spaces, currency signs and % dropped; the group sign of
 * the language (`45,000` in English, `45 000` in Russian) is skipped, its decimal sign is the point, a point is
 * a decimal point, and one comma with one or two digits after it is a decimal comma in any language (`0,5`).
 * `ambiguous` when the signs could mean two numbers (`1,234,5`; `45,000` and `45.000` in Russian):
 * the caller refuses instead of storing a wrong number. `null` if not a number.
 */
export function readNumber(
  text: string,
  format: NumberFormat = 'plain',
  language = intlLanguage(),
): number | null | 'ambiguous' {
  let clean = withoutCurrency(text).replace(/[\s\u00a0\u202f%]/g, '');
  if (!clean) return null;
  const { group, decimal } = numberSigns(language);
  const sign = /^[-+]/.test(clean) ? clean[0] : '';
  let body = sign ? clean.slice(1) : clean;
  const commas = (body.match(/,/g) ?? []).length;
  const points = (body.match(/\./g) ?? []).length;
  if (commas && points) {
    // Both: the last one is the decimal sign, the other must group by threes.
    const last = body.lastIndexOf(',') > body.lastIndexOf('.') ? ',' : '.';
    const other = last === ',' ? '.' : ',';
    const [int, frac] = [body.slice(0, body.lastIndexOf(last)), body.slice(body.lastIndexOf(last) + 1)];
    if (body.split(last).length > 2 || !grouped(int, other)) return 'ambiguous';
    body = `${int.split(other).join('')}.${frac}`;
  } else if (commas === 1 && /^\d*,\d{1,2}$/.test(body)) {
    // One comma and one or two digits after it never group thousands: a decimal comma in any language
    // (`0,5`, `1 234,56` in English too).
    body = body.replace(',', '.');
  } else if (commas) {
    if (group === ',') {
      if (!grouped(body, ',')) return 'ambiguous';
      body = body.split(',').join('');
    } else if (decimal === ',' && commas === 1) {
      // `45,000` reads as 45 here and as 45 000 in English: refuse rather than guess. `0,125` is clear.
      if (grouped(body, ',') && !body.startsWith('0')) return 'ambiguous';
      body = body.replace(',', '.');
    } else return 'ambiguous';
  } else if (points > 1) {
    if (group !== '.' || !grouped(body, '.')) return 'ambiguous';
    body = body.split('.').join('');
  } else if (points === 1 && grouped(body, '.') && !body.startsWith('0')) {
    // `45.000`: thousands where the point groups them, a decimal point in English; in Russian, where the
    // decimal sign is a comma, people write prices both ways — refuse rather than store 45 for 45 000.
    if (group === '.') body = body.replace('.', '');
    else if (decimal !== '.') return 'ambiguous';
  }
  clean = sign + body;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(clean)) return null;
  const n = Number(clean);
  if (!Number.isFinite(n)) return null;
  return format === 'percent' ? n / 100 : n;
}

/** A number from what a person typed (`readNumber`); `null` when it is not a number or is ambiguous. */
export function parseNumber(
  text: string,
  format: NumberFormat = 'plain',
  language = intlLanguage(),
): number | null {
  const n = readNumber(text, format, language);
  return typeof n === 'number' ? n : null;
}

/** A number for an input box: no group separators, percent as a whole number. */
export function rawNumber(n: unknown, format: NumberFormat = 'plain', language = intlLanguage()): string {
  if (typeof n !== 'number') return plainText(n);
  const text = String(format === 'percent' ? Number((n * 100).toPrecision(15)) : n);
  //                                                                                        
  const { decimal } = numberSigns(language);
  return decimal === '.' || /e/i.test(text) ? text : text.replace('.', decimal);
}

/** Formula text that looks like a number is shown as a number. */
export function formatMaybeNumber(text: string, format: NumberFormat = 'plain'): string {
  return /^-?\d+(\.\d+)?$/.test(text.trim()) ? formatNumber(Number(text), format) : text;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/;

/** A stored date (`2026-10-27` or `2026-10-27T14:05`) for display: "27 Oct 2026", with the time if it has one. */
export function formatDate(value: unknown, language = intlLanguage()): string {
  if (typeof value !== 'string') return plainText(value);
  const m = DATE.exec(value);
  if (!m) return value;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hasTime = m[4] !== undefined;
  const date = new Date(Date.UTC(year, month, day, hasTime ? Number(m[4]) : 12, hasTime ? Number(m[5]) : 0));
  try {
    return dateFormat(language, hasTime).format(date);
  } catch {
    return value;
  }
}

/** Date formats by language and with or without time: building one costs more than formatting a thousand dates. */
const dateFormats = new Map<string, Intl.DateTimeFormat>();
function dateFormat(language: string, hasTime: boolean): Intl.DateTimeFormat {
  const key = `${language}|${hasTime}`;
  let format = dateFormats.get(key);
  if (!format) {
    const options: Intl.DateTimeFormatOptions = {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
      calendar: 'gregory',
    };
    if (hasTime) Object.assign(options, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    dateFormats.set(key, (format = new Intl.DateTimeFormat(language, options)));
  }
  return format;
}

/** A stored date as the `<input type="date">` value. */
export function dateInputValue(value: unknown): string {
  return typeof value === 'string' && DATE.test(value) ? value.slice(0, 10) : '';
}

/** The input box of an in-place edit: its kind and the text it starts with. */
export interface EditInput {
  kind: 'date' | 'datetime-local' | 'text';
  value: string;
}

/**
 * The box for editing a stored value of a field type: a date with a time gets a date-and-time box (the time is
 * kept), a value that is not a date gets a text box with its text (never an empty date box that would wipe it).
 */
export function editInput(raw: unknown, type: string, format: NumberFormat = 'plain'): EditInput {
  if (type === 'date') {
    if (raw === undefined || raw === null || raw === '') return { kind: 'date', value: '' };
    const m = typeof raw === 'string' ? DATE.exec(raw) : null;
    // Seconds or a zone after the time are kept while the box is untouched (nothing is written then).
    if (m?.[4] !== undefined)
      return { kind: 'datetime-local', value: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` };
    if (m) return { kind: 'date', value: `${m[1]}-${m[2]}-${m[3]}` };
    return { kind: 'text', value: textValues(raw).join(', ') || plainText(raw) };
  }
  if (type === 'number') return { kind: 'text', value: rawNumber(raw, format) };
  return { kind: 'text', value: textValues(raw).join(', ') || plainText(raw) };
}

/** What an in-place edit writes: nothing when the text was not changed, else the new value, or why not. */
export type EditOutcome =
  | { write: false }
  | { write: true; value: unknown }
  | { write: false; error: 'needNumber' | 'ambiguousNumber' };

/**
 * The value an in-place edit stores. Only a change is written: leaving a box untouched never rewrites the value
 * (a time, a list or a text that is not a date stays as it is). An empty box removes the value.
 */
export function editOutcome(
  input: EditInput,
  typed: string,
  type: string,
  format: NumberFormat = 'plain',
  language = intlLanguage(),
): EditOutcome {
  if (typed === input.value) return { write: false };
  const text = typed.trim();
  if (!text) return { write: true, value: null };
  if (type === 'number') {
    const n = readNumber(text, format, language);
    if (typeof n === 'number') return { write: true, value: n };
    //                                                                                                          
    // stays refused. Only the signs a number is written with are kept.
    const kept =
      n === null
        ? withoutCurrency(text)
            .replace(/[^\d\s\u00a0\u202f.,+\-%]/g, '')
            .trim()
        : '';
    const m = kept && /\d/.test(kept) ? readNumber(kept, format, language) : null;
    if (typeof m === 'number') return { write: true, value: m };
    if (m === 'ambiguous') return { write: false, error: 'ambiguousNumber' };
    return { write: false, error: n === 'ambiguous' ? 'ambiguousNumber' : 'needNumber' };
  }
  //                                                                                            
  if (type === 'phone') {
    const phone = formatPhone(text, language);
    return phone === input.value ? { write: false } : { write: true, value: phone };
  }
  return { write: true, value: text };
}

/**
 * The link of an address or a phone, as Notion opens them (audit 31.10): `mailto:` writes a letter, `tel:` calls —
 * the phone's digits and a leading plus only, so «+7 (916) 123-45-67» calls +79161234567; an address without what
 * follows `?`. `null` — nothing to write to or call.
 */
export function contactHref(type: 'email' | 'phone', value: unknown): string | null {
  const text =
    typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : typeof value === 'string'
        ? value.trim()
        : '';
  if (!text) return null;
  //                                                                                                                 
  //                                                                                          
  if (type === 'email') {
    const address = text.split('?')[0]!.trim();
    return address ? `mailto:${address}` : null;
  }
  const digits = text.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  return /\d/.test(digits) ? `tel:${digits}` : null;
}

/**
 * A link for display: no scheme, `www.`, query or trailing slash; percent escapes decoded — unless decoding gives
 * a character that hides or turns text (a direction mark, a control, a line break): then the escapes stay, so the
 * cell never shows another address than the one it opens.
 */
export function shortUrl(url: string): string {
  let s = url
    .replace(/^https?:\/\/(www\.)?/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/$/, '');
  try {
    const decoded = decodeURI(s);
    if (!DISGUISE.test(decoded)) s = decoded;
  } catch {
    // a malformed escape stays as typed
  }
  return s;
}

/* 
                                                                                                                   
                                                                                                                     
                         
 */
export function splitLinks(text: string): string[] {
  return [...new Set(text.split(/\s+|,+(?=\s|[a-z][a-z0-9+.-]*:\/\/|$)/i).filter(Boolean))];
}

export function githubPullRequest(url: string): { owner: string; repository: string; number: string } | null {
  const m = /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)(?:[/?#].*)?$/i.exec(
    url.trim(),
  );
  return m ? { owner: m[1]!, repository: m[2]!, number: m[3]! } : null;
}

/**
 * A link as a chip of «PR» says it: a pull request of GitHub as `owner/repo#12` — `#12` when `repo` is given and
 * the same; any other link as `shortUrl` shows it.
 */
export function linkChip(url: string, repo?: string): string {
  const pr = githubPullRequest(url);
  if (!pr) return shortUrl(url);
  const where = `${pr.owner}/${pr.repository}`;
  return repo && where.toLowerCase() === repo.toLowerCase() ? `#${pr.number}` : `${where}#${pr.number}`;
}

/** Characters a decoded address must not hold to be shown decoded: any whitespace but a space, controls, format marks. */
const DISGUISE = /[^\S ]|[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

/* 
                                                                                                             
                                                                                                        
                                                                                                       
                                                                                                        
 */
export function webHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const url: string = value.trim();
  if (isLinkUrl(url)) return url;
  const guessed = `https://${value.trim()}`;
  return BARE_HOST.test(value.trim()) && isLinkUrl(guessed) ? guessed : null;
}

/** A host name with a dot and letters after the last one, maybe a port and a path: no scheme, no spaces. */
const BARE_HOST = /^(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/u;
