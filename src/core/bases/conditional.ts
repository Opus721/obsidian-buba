//                                                                                                          
//                                                                                                            
//                                                                                                            
//                                                                                                       
//                                                                                                           
//                                                                                                            
//                                                                                                               
import { optionColorName } from './colors.ts';
import { parseRelPeriod, relRange } from './calendar.ts';
import { dayNumber, parseCivil, weekStart, type CivilDate } from './dates.ts';
import type { FieldType, SelectOption } from './fields.ts';
import { parsePriority, valueGroup } from './status.ts';
import { parseLink } from './links.ts';
import { asList, isEmpty, textValues } from './values.ts';

export const RULE_OPS = [
  'is',
  'isNot',
  'contains',
  'notContains',
  'gt',
  'gte',
  'lt',
  'lte',
  'before',
  'after',
  'onOrBefore',
  'onOrAfter',
  'checked',
  'unchecked',
  'isEmpty',
  'isNotEmpty',
  // Status: by group ("not done" without naming every option).
  'inGroup',
  'notInGroup',
  // Date helpers (stage 4): this calendar week, today and the next 7 days, before today and not done.
  'thisWeek',
  'next7',
  'overdue',
  // The view filter as in Notion (block B, 30.10): text by its start or end; a date between two days, or in a
  // period relative to today (`value` — `this:week`, `past:month`…, calendar.ts).
  'startsWith',
  'endsWith',
  'between',
  'relative',
] as const;
export type RuleOp = (typeof RULE_OPS)[number];

export const RULE_TARGETS = ['background', 'accent'] as const;
export type RuleTarget = (typeof RULE_TARGETS)[number];

/** The rule's color is the color of the matched option. */
export const OPTION_COLOR = 'option';

/** Relative date values: compared with the device's today when the row is drawn. */
export const DATE_TOKENS = ['today', 'tomorrow', 'yesterday'] as const;
export type DateToken = (typeof DATE_TOKENS)[number];

export interface ColorRule {
  /**
   * Stable id of the rule (review 3, P-12): the panel edits a rule by it, so a panel opened before a hand edit
   * of the list can never change another rule. A rule written without one gets an id from its content in
   * memory (the same on every read) and keeps it from the next write on.
   */
  id: string;
  prop: string;
  op: RuleOp;
  /** Text, a number, an option name, a date `YYYY-MM-DD` or a `DateToken`; absent for operators without one. */
  value?: string | number;
  /** An option color name, `#rrggbb` or `OPTION_COLOR`. */
  color: string;
  target: RuleTarget;
}

/** At most this many rules per view: a longer list is cut when read (a hand-edited `.base`). */
export const RULES_MAX = 50;

const HEX = /^#[0-9a-f]{6}$/i;

/** Operators offered for a field type, in menu order. */
export function opsFor(type: FieldType): RuleOp[] {
  switch (type) {
    case 'checkbox':
      return ['checked', 'unchecked'];
    case 'number':
      return ['is', 'isNot', 'gt', 'gte', 'lt', 'lte', 'isEmpty', 'isNotEmpty'];
    case 'select':
      return ['is', 'isNot', 'isEmpty', 'isNotEmpty'];
    case 'multi':
    case 'tags':
    case 'relation':
    case 'files':
      return ['contains', 'notContains', 'isEmpty', 'isNotEmpty'];
    case 'date':
      return [
        'is',
        'before',
        'after',
        'onOrBefore',
        'onOrAfter',
        'thisWeek',
        'next7',
        'overdue',
        'isEmpty',
        'isNotEmpty',
      ];
    // «Created», «Last edited» (G22): dates of the past — «next 7 days» and «overdue» look ahead.
    case 'created':
    case 'edited':
      return ['is', 'before', 'after', 'onOrBefore', 'onOrAfter', 'thisWeek', 'isEmpty', 'isNotEmpty'];
    case 'status':
      return ['is', 'isNot', 'inGroup', 'notInGroup', 'isEmpty', 'isNotEmpty'];
    case 'priority':
      return ['is', 'isNot', 'isEmpty', 'isNotEmpty'];
    case 'rollup':
      return ['gt', 'gte', 'lt', 'lte', 'is', 'isNot', 'isEmpty', 'isNotEmpty'];
    default:
      return ['is', 'isNot', 'contains', 'notContains', 'isEmpty', 'isNotEmpty'];
  }
}

/** Whether an operator compares with a value. */
export function needsValue(op: RuleOp): boolean {
  return !['checked', 'unchecked', 'isEmpty', 'isNotEmpty', 'thisWeek', 'next7', 'overdue'].includes(op);
}

/** What a condition may need beyond the value itself. */
export interface MatchCtx {
  /** Options of the property (status groups). */
  options?: readonly SelectOption[];
  /** Whether the row is done (its status is in "Done"); `null` — the base has no status: "overdue" is by date. */
  rowDone?: boolean | null;
  /** Language of the first weekday ("this week"). */
  language?: string;
  /** The vault owner's name: what «Me» of a «People» filter stands for (filter-tree.ts `ME_VALUE`). */
  me?: string;
}

/** A rule color that may reach a style: an option color name, a checked `#rrggbb` (any case), grey or "as the option". */
export function isRuleColor(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    // Own keys only: `in` took "constructor" and "__proto__" for colours (review 2B, C-3).
    (value === OPTION_COLOR || optionColorName(value) !== null || HEX.test(value))
  );
}

/** Rules from the view setting; anything malformed is skipped, so a hand-edited `.base` cannot break a view. */
export function parseRules(raw: unknown): ColorRule[] {
  if (!Array.isArray(raw)) return [];
  const out: ColorRule[] = [];
  const taken = new Set<string>();
  for (const r of raw.slice(0, RULES_MAX)) {
    if (!r || typeof r !== 'object') continue;
    const { prop, op, value, color, target } = r as Record<string, unknown>;
    if (typeof prop !== 'string' || !prop) continue;
    if (!(RULE_OPS as readonly unknown[]).includes(op)) continue;
    if (!isRuleColor(color)) continue;
    const rule: ColorRule = {
      id: '',
      prop,
      op: op as RuleOp,
      color,
      target: target === 'accent' ? 'accent' : 'background',
    };
    if (needsValue(rule.op)) {
      if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)))
        rule.value = value;
      else if (typeof value === 'boolean') rule.value = String(value);
    }
    const stored = (r as Record<string, unknown>).id;
    rule.id = typeof stored === 'string' && RULE_ID.test(stored) && !taken.has(stored) ? stored : '';
    if (rule.id) taken.add(rule.id);
    out.push(rule);
  }
  // Rules without a (unique) id: one from the content, numbered when two rules are the same.
  for (const rule of out) {
    if (rule.id) continue;
    const base = `r${contentHash(rule)}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}${n}`;
    taken.add(id);
    rule.id = id;
  }
  return out;
}

const RULE_ID = /^[0-9a-z]{1,24}$/;

/** FNV-1a of a rule's content, base36: an id that is the same for the same rule on every read. */
function contentHash(r: ColorRule): string {
  const text = JSON.stringify([r.prop, r.op, r.value ?? null, r.color, r.target]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/** An id for a new rule, unique among `rules`. */
export function newRuleId(rules: readonly ColorRule[], now: number = Date.now()): string {
  const taken = new Set(rules.map((r) => r.id));
  let id = `n${now.toString(36)}`;
  for (let n = 2; taken.has(id); n++) id = `n${now.toString(36)}${n}`;
  return id;
}

/** Rules as stored in the view setting: only what is set, at most {@link RULES_MAX}; no rules is `null` (the setting is removed). */
export function rulesData(rules: readonly ColorRule[]): Record<string, unknown>[] | null {
  if (!rules.length) return null;
  // Never more than are read back: a 51st rule would sit in the file unseen and unused (review 2B, C-2).
  return rules.slice(0, RULES_MAX).map((r) => {
    const o: Record<string, unknown> = { id: r.id, prop: r.prop, op: r.op, color: r.color };
    if (r.target !== 'background') o.target = r.target;
    if (needsValue(r.op) && r.value !== undefined) o.value = r.value;
    return o;
  });
}

const fold = (s: string) => s.trim().toLocaleLowerCase();

/** Texts a value is compared by: the item itself, and for a link its target path and its label. */
function texts(raw: unknown): string[] {
  const out: string[] = [];
  for (const v of asList(raw)) {
    const link = parseLink(v);
    if (link) {
      out.push(link.path, link.path.replace(/\.md$/, '').split('/').pop() ?? '');
      if (link.label) out.push(link.label);
    } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out.push(String(v));
  }
  return out.map(fold).filter(Boolean);
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Day number of a rule's date value: a token relative to today, or a stored date. */
function ruleDay(value: unknown, today: CivilDate): number | null {
  const t = dayNumber(today);
  if (value === 'today') return t;
  if (value === 'tomorrow') return t + 1;
  if (value === 'yesterday') return t - 1;
  const d = parseCivil(value);
  return d ? dayNumber(d) : null;
}

/** Whether a stored value satisfies a rule. A rule missing its value matches nothing. */
export function matchRule(
  rule: Pick<ColorRule, 'op' | 'value'>,
  raw: unknown,
  fieldType: FieldType,
  today: CivilDate,
  ctx: MatchCtx = {},
): boolean {
  const { op } = rule;
  // A stamp is read as a date (G22): its value is the wall clock of this device (core/bases/stamps.ts).
  const type: FieldType = fieldType === 'created' || fieldType === 'edited' ? 'date' : fieldType;
  if (op === 'isEmpty') return type === 'checkbox' ? raw !== true : isEmpty(raw);
  if (op === 'isNotEmpty') return type === 'checkbox' ? raw === true : !isEmpty(raw);
  if (op === 'checked') return raw === true;
  if (op === 'unchecked') return raw !== true;
  if (op === 'thisWeek' || op === 'next7' || op === 'overdue') {
    const d = parseCivil(asList(raw)[0]);
    if (!d) return false;
    const day = dayNumber(d);
    const now = dayNumber(today);
    if (op === 'next7') return day >= now && day <= now + 7;
    if (op === 'overdue') return day < now && ctx.rowDone !== true;
    // The calendar week holding today, from the language's first weekday.
    const start =
      now -
      ((new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay() -
        weekStart(ctx.language ?? 'ru') +
        7) %
        7);
    return day >= start && day < start + 7;
  }
  const value = rule.value;
  if (value === undefined || value === '') return false;
  if (op === 'relative' || op === 'between') {
    const d = parseCivil(asList(raw)[0]);
    if (!d) return false;
    const day = dayNumber(d);
    let range: [number, number] | null = null;
    if (op === 'relative') {
      const period = parseRelPeriod(value);
      if (period) range = relRange(period, today, weekStart(ctx.language ?? 'ru'));
    } else range = betweenDays(value, today);
    if (!range) return false;
    return day >= Math.min(range[0], range[1]) && day <= Math.max(range[0], range[1]);
  }
  if (op === 'inGroup' || op === 'notInGroup') {
    const g = valueGroup(ctx.options, raw);
    return op === 'inGroup' ? g === value : g !== value;
  }
  if (type === 'priority' && (op === 'is' || op === 'isNot')) {
    const same = parsePriority(raw) === parsePriority(value);
    return op === 'is' ? same : !same;
  }
  if (type === 'number' || op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') {
    const a = asNumber(asList(raw)[0]);
    const b = asNumber(value);
    if (b === null) return false;
    if (a === null) return op === 'isNot';
    switch (op) {
      case 'is':
        return a === b;
      case 'isNot':
        return a !== b;
      case 'gt':
        return a > b;
      case 'gte':
        return a >= b;
      case 'lt':
        return a < b;
      case 'lte':
        return a <= b;
      default:
        return false;
    }
  }
  if (type === 'date') {
    const want = ruleDay(value, today);
    const d = parseCivil(asList(raw)[0]);
    if (want === null) return false;
    if (!d) return false;
    const day = dayNumber(d);
    switch (op) {
      case 'is':
        return day === want;
      case 'before':
        return day < want;
      case 'after':
        return day > want;
      case 'onOrBefore':
        return day <= want;
      case 'onOrAfter':
        return day >= want;
      default:
        return false;
    }
  }
  const have = texts(raw);
  const want = fold(String(value));
  switch (op) {
    case 'is':
      // A list is "this value" when it is exactly that one value (a select field may be a one-item list).
      return have.length > 0 && type !== 'multi' && type !== 'tags'
        ? have.includes(want)
        : have.length === 1 && have[0] === want;
    case 'isNot':
      return !(have.length > 0 && have.includes(want));
    case 'contains':
      return type === 'multi' || type === 'tags' || type === 'relation' || type === 'files'
        ? have.includes(want)
        : have.some((h) => h.includes(want));
    case 'notContains':
      return type === 'multi' || type === 'tags' || type === 'relation' || type === 'files'
        ? !have.includes(want)
        : !have.some((h) => h.includes(want));
    case 'startsWith':
      return have.some((h) => h.startsWith(want));
    case 'endsWith':
      return have.some((h) => h.endsWith(want));
    default:
      return false;
  }
}

/** The two days of a «between» value `YYYY-MM-DD/YYYY-MM-DD` (date words allowed at either end); `null` if not one. */
export function betweenDays(value: unknown, today: CivilDate): [number, number] | null {
  if (typeof value !== 'string') return null;
  const [a, b] = value.split('/');
  const from = ruleDay(a, today);
  const to = ruleDay(b, today);
  return from === null || to === null ? null : [from, to];
}

export function isRuleOp(op: unknown): op is RuleOp {
  return (RULE_OPS as readonly unknown[]).includes(op);
}

/** A condition without a color: of a relation filter (spec, stage 4) and of a view's own filter. */
export interface Condition {
  prop: string;
  op: string;
  value?: string | number;
}

/** At most this many conditions in a filter. */
export const CONDITIONS_MAX = 20;

/** Conditions as stored (a field's relation filter, a view's own filter); malformed ones are skipped. */
export function parseConditions(raw: unknown): Condition[] {
  if (!Array.isArray(raw)) return [];
  const out: Condition[] = [];
  for (const c of raw.slice(0, CONDITIONS_MAX)) {
    if (!c || typeof c !== 'object') continue;
    const { prop, op, value } = c as Record<string, unknown>;
    if (typeof prop !== 'string' || !prop || typeof op !== 'string' || !op) continue;
    const cond: Condition = { prop, op };
    if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)))
      cond.value = value;
    out.push(cond);
  }
  return out;
}

/** Conditions to store: no value where the operator takes none; none at all is `null` (the key is removed). */
export function conditionsData(conditions: readonly Condition[]): Record<string, unknown>[] | null {
  if (!conditions.length) return null;
  return conditions.slice(0, CONDITIONS_MAX).map((c) => {
    const o: Record<string, unknown> = { prop: c.prop, op: c.op };
    if (c.value !== undefined && !(isRuleOp(c.op) && !needsValue(c.op))) o.value = c.value;
    return o;
  });
}

/**
 * Whether a row meets every condition. As Notion, a condition not filled in yet (no value) or with an operator
 * of a newer build does not filter: a half-made filter never hides every row.
 */
export function matchAll(
  conditions: readonly Condition[],
  read: (prop: string) => { raw: unknown; type: FieldType; options?: readonly SelectOption[] },
  today: CivilDate,
  row: Omit<MatchCtx, 'options'> = {},
): boolean {
  for (const c of conditions) {
    if (!isRuleOp(c.op)) continue;
    if (needsValue(c.op) && (c.value === undefined || c.value === '')) continue;
    const { raw, type, options } = read(c.prop);
    if (!matchRule({ op: c.op, value: c.value }, raw, type, today, { ...row, options })) return false;
  }
  return true;
}

/** A matched rule and the option it matched ("as the option" takes that option's color). */
export interface RuleHit {
  rule: ColorRule;
  /** The option value the color comes from: the compared value, else the row's first value. */
  option: string | null;
}

/**
 * The first rule a row matches, as Notion: later rules are not looked at. An "as the option" rule on a row with no
 * option to take the color from gives no color, so it counts as not matching and later rules still apply
 * (review 2B, C-4).
 */
export function firstMatch(
  rules: readonly ColorRule[],
  read: (prop: string) => { raw: unknown; type: FieldType; options?: readonly SelectOption[] },
  today: CivilDate,
  row: Omit<MatchCtx, 'options'> = {},
): RuleHit | null {
  for (const rule of rules) {
    const { raw, type, options } = read(rule.prop);
    if (!matchRule(rule, raw, type, today, { ...row, options })) continue;
    const values = textValues(raw);
    const option =
      rule.value !== undefined && (rule.op === 'is' || rule.op === 'contains')
        ? (values.find((v) => fold(v) === fold(String(rule.value))) ?? values[0] ?? null)
        : (values[0] ?? null);
    if (rule.color === OPTION_COLOR && option === null) continue;
    return { rule, option };
  }
  return null;
}

/** The color of a hit: the rule's own, or for "as the option" the matched option's color via `optionColor`. */
export function hitColor(hit: RuleHit, optionColor: (prop: string, value: string) => string): string | null {
  if (hit.rule.color !== OPTION_COLOR) return hit.rule.color;
  return hit.option === null ? null : optionColor(hit.rule.prop, hit.option);
}

/** An option renamed in the field menu: rules comparing with the old name compare with the new one. */
export function renameRuleValue(
  rules: readonly ColorRule[],
  prop: string,
  from: string,
  to: string,
): ColorRule[] {
  return rules.map((r) =>
    r.prop === prop && typeof r.value === 'string' && r.value === from ? { ...r, value: to } : r,
  );
}

/** A property renamed: its rules follow it. */
export function renameRuleProp(rules: readonly ColorRule[], from: string, to: string): ColorRule[] {
  return rules.map((r) => (r.prop === from ? { ...r, prop: to } : r));
}

/** Rules with one moved from `from` to `to` (drag in the rules list): order is priority. */
/** Moves a rule by position; `null` when `shown` (the ids the panel drew) is not the list any more. */
export function moveRuleShown(
  rules: readonly ColorRule[],
  shown: readonly string[],
  from: number,
  to: number,
): ColorRule[] | null {
  if (rules.length !== shown.length || rules.some((r, i) => r.id !== shown[i])) return null;
  return moveRule(rules, from, to);
}

export function moveRule(rules: readonly ColorRule[], from: number, to: number): ColorRule[] {
  const out = rules.slice();
  const [r] = out.splice(from, 1);
  if (r) out.splice(Math.max(0, Math.min(to, out.length)), 0, r);
  return out;
}

/** Whether a value is a date token. */
export function isDateToken(value: unknown): value is DateToken {
  return (DATE_TOKENS as readonly unknown[]).includes(value);
}
