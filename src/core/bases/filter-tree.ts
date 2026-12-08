//                                                                                                                 
//                                                                                                            
//                                                                                                              
//                                                                                                         
//                                                                                   
//                                                                                                              
//                                                                              
//                                                                                                      
//                                                                                        
//                                                                                                              
//                                                                                                             
//                                                                                                             
//                                                                                                                  
import { isRuleOp, matchRule, needsValue, type MatchCtx, type RuleOp } from './conditional.ts';
import { parseRelPeriod } from './calendar.ts';
import { asList } from './values.ts';
import { parseCivil, type CivilDate } from './dates.ts';
import { isStampType, type FieldType, type SelectOption } from './fields.ts';

export type Conj = 'and' | 'or' | 'not';

export interface FilterRule {
  kind: 'rule';
  /** Bases property id: `note.Status`, `formula.Total`, `file.name`. */
  prop: string;
  op: string;
  /**
   * Text, a number, an option, a status group, a date `YYYY-MM-DD` (or `today`, `tomorrow`, `yesterday`), a
   * period `this:week`, a range `YYYY-MM-DD/YYYY-MM-DD`, the path of a related row.
   */
  value?: string | number;
  /** The Bases expression the rule was read from: written back as it was until the rule changes. */
  text?: string;
}

/** An expression or group of Bases' filter not read as rules: kept and written back exactly. */
export interface FilterRaw {
  kind: 'raw';
  data: unknown;
}

export interface FilterGroup {
  kind: 'group';
  conj: Conj;
  items: FilterNode[];
}

export type FilterNode = FilterRule | FilterRaw | FilterGroup;

/** What the filter needs to know of a property. */
export interface FieldInfo {
  type: FieldType;
  /** Computed by the module (a rollup, the other side of a relation): not in the notes, Bases sees nothing. */
  computed?: boolean;
  /** A field of type «People» (a select or multi-select of the vault's people, D-4). */
  people?: boolean;
}
export type FieldOf = (prop: string) => FieldInfo;

/** Deepest nesting of groups, as Notion: a group in a group, no deeper. */
export const FILTER_DEPTH = 2;
/** At most this many rules and groups in one filter. */
export const FILTER_MAX = 50;

/** Operators of the filter for a field type, in Notion's order. */
export function filterOps(type: FieldType): RuleOp[] {
  switch (type) {
    case 'checkbox':
      return ['checked', 'unchecked'];
    case 'number':
    case 'rollup':
      return ['is', 'isNot', 'gt', 'lt', 'gte', 'lte', 'isEmpty', 'isNotEmpty'];
    case 'select':
    case 'priority':
      return ['is', 'isNot', 'isEmpty', 'isNotEmpty'];
    case 'status':
      return ['is', 'isNot', 'inGroup', 'notInGroup', 'isEmpty', 'isNotEmpty'];
    case 'multi':
    case 'tags':
    case 'relation':
    case 'files':
      return ['contains', 'notContains', 'isEmpty', 'isNotEmpty'];
    case 'date':
    case 'created':
    case 'edited':
      return [
        'is',
        'before',
        'after',
        'onOrBefore',
        'onOrAfter',
        'between',
        'relative',
        'isEmpty',
        'isNotEmpty',
      ];
    case 'repeat':
      return ['isEmpty', 'isNotEmpty'];
    default:
      return ['is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty'];
  }
}

/**
 * «Me» as a value of a «People» rule (Notion's «Me»): the vault's owner whatever the name — the person renamed, the
 * filter still finds their rows. Bases cannot know who that is, so such a rule is tested by the module.
 */
export const ME_VALUE = '@me';

/**
 * Operators of a field in the filter: a «People» field is a list of people whatever it holds (one person or
 * several) — «contains», «does not contain», «is empty», «is not empty», as Notion's people filter.
 */
export function filterOpsOf(info: Pick<FieldInfo, 'type' | 'people'>): RuleOp[] {
  if (info.people && (info.type === 'select' || info.type === 'multi'))
    return ['contains', 'notContains', 'isEmpty', 'isNotEmpty'];
  return filterOps(info.type);
}

/**
 * The operator a new rule starts with, as in Notion: «contains» for a text (a word typed finds the rows that have it,
 * acceptance 31.10 second pass), else the first of the type's operators.
 */
export function defaultFilterOp(info: Pick<FieldInfo, 'type' | 'people'>): RuleOp {
  const ops = filterOpsOf(info);
  return ops.includes('contains') && ops.includes('startsWith') ? 'contains' : ops[0]!;
}

/** The type a rule is written and tested by: a «People» field as a list (`list(p).contains("Ann")`, the whole name). */
export const exprType = (info: Pick<FieldInfo, 'type' | 'people'>): FieldType =>
  info.people && (info.type === 'select' || info.type === 'multi')
    ? 'multi'
    : isStampType(info.type)
      ? 'date'
      : info.type;

/** Operators only the module can test: by status group, relative to today, the stage-4 date helpers. */
const OWN_OPS: readonly string[] = ['inGroup', 'notInGroup', 'relative', 'thisWeek', 'next7', 'overdue'];

/** Whether a rule is tested by the module rather than by Bases. */
export function isOwnRule(rule: Pick<FilterRule, 'prop' | 'op' | 'value'>, info: FieldInfo): boolean {
  if (OWN_OPS.includes(rule.op)) return true;
  if (rule.value === ME_VALUE) return true;
  if (info.computed || info.type === 'rollup') return true;
  // «Created», «Last edited» (G22): the note holds a UTC moment, or nothing — a row read by its id's time or its
  // creation; only the module knows the fallback and this device's wall clock.
  if (isStampType(info.type)) return true;
  return !/^(note|formula|file)\./.test(rule.prop);
}

/** Whether a rule has what it needs to filter: a known operator, and a value where it takes one. */
export function isComplete(rule: FilterRule): boolean {
  if (rule.text !== undefined) return true;
  if (!isRuleOp(rule.op)) return false;
  if (!needsValue(rule.op)) return true;
  if (rule.value === undefined || rule.value === '') return false;
  if (rule.op === 'between') {
    const [a, b] = String(rule.value).split('/');
    return !!a && !!b;
  }
  if (rule.op === 'relative') return parseRelPeriod(rule.value) !== null;
  return true;
}

// ---------- writing Bases expressions ----------

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set(['true', 'false', 'null', 'this', 'note', 'file', 'formula']);

/*                                                                                                                */
export function propRef(prop: string): string {
  const m = /^(note|file|formula)\.(.*)$/.exec(prop);
  const type = m ? m[1]! : 'note';
  const name = m ? m[2]! : prop;
  if (type === 'file' && name === 'file') return 'file';
  const bare = IDENT.test(name) && !RESERVED.has(name);
  if (type === 'note') return bare ? name : `note[${JSON.stringify(name)}]`;
  return bare ? `${type}.${name}` : `${type}[${JSON.stringify(name)}]`;
}

const str = (v: unknown) => JSON.stringify(String(v));

/** A date of a rule as a Bases value: `date("2026-10-30")`, `today()`, a day before or after it. */
function dateLit(value: unknown): string | null {
  if (value === 'today') return 'today()';
  if (value === 'tomorrow') return 'today() + "1 day"';
  if (value === 'yesterday') return 'today() - "1 day"';
  const d = parseCivil(value);
  if (!d) return null;
  return `date(${str(String(value).slice(0, 10))})`;
}

/** A value of a rule as a Bases literal of the field's type. */
function lit(value: string | number | undefined, type: FieldType): string {
  if (type === 'relation') return `link(${str(value)})`;
  if (type === 'number' && typeof value === 'number') return String(value);
  if (type === 'number' && typeof value === 'string' && value.trim() && Number.isFinite(Number(value)))
    return String(Number(value));
  return str(value ?? '');
}

const DATE_CMP: Record<string, string> = {
  is: '==',
  before: '<',
  after: '>',
  onOrBefore: '<=',
  onOrAfter: '>=',
};
const NUM_CMP: Record<string, string> = { is: '==', isNot: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' };

/**
 * The Bases expression of a complete rule (`null` when Bases cannot test it). Measured on Obsidian 1.14.4 (30.10):
 * a missing value makes `p.contains()`, `list(p).contains()` and `p.date()` errors that drop the row, so «does not
 * contain» is written `p.isEmpty() || !…` (an empty value does not contain, as Notion); text is compared without
 * case (`.lower()` on both sides); a date by its day (`p.date()`), so a date with a time is on its day.
 */
export function ruleExpression(rule: FilterRule, type: FieldType): string | null {
  if (rule.text !== undefined) return rule.text;
  if (!isComplete(rule) || rule.value === ME_VALUE) return null;
  const r = propRef(rule.prop);
  const { op, value } = rule;
  switch (op) {
    case 'isEmpty':
      return `${r}.isEmpty()`;
    case 'isNotEmpty':
      return `!${r}.isEmpty()`;
    case 'checked':
      return `${r} == true`;
    case 'unchecked':
      return `${r} != true`;
  }
  if (type === 'date') {
    if (op === 'between') {
      const [a, b] = String(value).split('/');
      const from = dateLit(a);
      const to = dateLit(b);
      return from && to ? `${r}.date() >= ${from} && ${r}.date() <= ${to}` : null;
    }
    const cmp = DATE_CMP[op];
    const d = dateLit(value);
    return cmp && d ? `${r}.date() ${cmp} ${d}` : null;
  }
  if (type === 'multi' || type === 'tags' || type === 'relation' || type === 'files') {
    const v = lit(value, type);
    if (op === 'contains') return `list(${r}).contains(${v})`;
    if (op === 'notContains') return `${r}.isEmpty() || !list(${r}).contains(${v})`;
    return null;
  }
  if (type === 'number' || type === 'rollup') {
    const cmp = NUM_CMP[op];
    return cmp ? `${r} ${cmp} ${lit(value, 'number')}` : null;
  }
  const v = str(value);
  switch (op) {
    case 'is':
      return `${r} == ${v}`;
    case 'isNot':
      return `${r} != ${v}`;
    case 'contains':
      return `${r}.lower().contains(${v}.lower())`;
    case 'notContains':
      return `${r}.isEmpty() || !${r}.lower().contains(${v}.lower())`;
    case 'startsWith':
      return `${r}.lower().startsWith(${v}.lower())`;
    case 'endsWith':
      return `${r}.lower().endsWith(${v}.lower())`;
  }
  return null;
}

// ---------- reading Bases expressions ----------

const Q = String.raw`"(?:[^"\\]|\\.)*"`;
const NAME = String.raw`[\p{L}_][\p{L}\p{N}_]*`;
const REF = String.raw`(?:note\[(${Q})\]|(note|file|formula)\.(${NAME})|(file|formula)\[(${Q})\]|(${NAME}))`;
const LIT = String.raw`(${Q}|-?\d+(?:\.\d+)?|true|false|link\(\s*${Q}\s*(?:,\s*${Q}\s*)?\)|date\(\s*${Q}\s*\)|today\(\)(?:\s*[+-]\s*"1 day")?)`;
const re = (body: string) => new RegExp(`^${body}$`, 'u');

/** A reference matched by `REF` (six groups from `at`) as a property id; `null` for a word that is not one. */
function refProp(m: RegExpExecArray, at: number): string | null {
  const [quoted, dotType, dotName, bType, bQuoted, bare] = m.slice(at, at + 6);
  if (quoted !== undefined) return `note.${JSON.parse(quoted) as string}`;
  if (dotType !== undefined) return `${dotType}.${dotName}`;
  if (bType !== undefined) return `${bType}.${JSON.parse(bQuoted!) as string}`;
  if (bare === undefined || RESERVED.has(bare) || bare === 'list' || bare === 'today') return null;
  return bare === 'file' ? 'file.file' : `note.${bare}`;
}

/** A literal matched by `LIT` as a rule value: text, number, boolean, a link's path, a date or a date word. */
function litValue(text: string): string | number | boolean {
  if (text === 'true' || text === 'false') return text === 'true';
  if (/^-?\d/.test(text)) return Number(text);
  if (text.startsWith('"')) return JSON.parse(text) as string;
  if (text.startsWith('today()'))
    return /\+/.test(text) ? 'tomorrow' : /-/.test(text) ? 'yesterday' : 'today';
  const first = new RegExp(Q).exec(text);
  return first ? (JSON.parse(first[0]) as string) : text;
}

const P_EMPTY = re(String.raw`(!\s*)?(?:list\(\s*${REF}\s*\)|${REF})\.isEmpty\(\)`);
const P_DATE = re(String.raw`${REF}\.date\(\)\s*(==|<=|>=|<|>)\s*${LIT}`);
const P_BETWEEN = re(String.raw`${REF}\.date\(\)\s*>=\s*${LIT}\s*&&\s*${REF}\.date\(\)\s*<=\s*${LIT}`);
const P_CMP = re(String.raw`${REF}\s*(==|!=|<=|>=|<|>)\s*${LIT}`);
const P_HAS = re(String.raw`(!\s*)?(?:list\(\s*${REF}\s*\)|${REF})\.contains\(\s*${LIT}\s*\)`);
const P_NOT_HAS = re(
  String.raw`${REF}\.isEmpty\(\)\s*\|\|\s*!\s*(?:list\(\s*${REF}\s*\)|${REF})\.contains\(\s*${LIT}\s*\)`,
);
const P_TEXT = re(
  String.raw`(!\s*)?${REF}(\.lower\(\))?\.(contains|startsWith|endsWith)\(\s*${LIT}(?:\.lower\(\))?\s*\)`,
);
const P_NOT_TEXT = re(
  String.raw`${REF}\.isEmpty\(\)\s*\|\|\s*!\s*${REF}\.lower\(\)\.contains\(\s*${LIT}\.lower\(\)\s*\)`,
);

const DATE_OPS: Record<string, string> = {
  '==': 'is',
  '<': 'before',
  '>': 'after',
  '<=': 'onOrBefore',
  '>=': 'onOrAfter',
};
const NUM_OPS: Record<string, string> = {
  '==': 'is',
  '!=': 'isNot',
  '>': 'gt',
  '>=': 'gte',
  '<': 'lt',
  '<=': 'lte',
};

const LISTISH: readonly FieldType[] = ['multi', 'tags', 'relation', 'files'];

/** A value read back as the rule keeps it: a link's path for a relation, a date's day, text otherwise. */
function ruleValue(v: string | number | boolean, type: FieldType): string | number {
  if (typeof v === 'boolean') return String(v);
  if (type === 'date' && typeof v === 'string' && parseCivil(v)) return v.slice(0, 10);
  return v;
}

/**
 * A rule read from a Bases expression — the ones this file writes and the ones Obsidian's filter window writes
 * (`p == "x"`, `!p.contains("x")`, `p.isEmpty()`…); `null` when the expression is anything else. The rule keeps the
 * expression (`text`), so it is written back exactly as it was until changed.
 */
export function parseExpression(expression: string, fieldOf: FieldOf): FilterRule | null {
  let text = expression.trim();
  while (text.startsWith('(') && text.endsWith(')') && balanced(text.slice(1, -1)))
    text = text.slice(1, -1).trim();
  const rule = (prop: string | null, op: string, value?: string | number): FilterRule | null => {
    if (!prop) return null;
    const out: FilterRule = { kind: 'rule', prop, op, text: expression };
    if (value !== undefined) out.value = value;
    return out;
  };
  let m: RegExpExecArray | null;
  if ((m = P_EMPTY.exec(text))) {
    const prop = refProp(m, 2) ?? refProp(m, 8);
    return rule(prop, m[1] ? 'isNotEmpty' : 'isEmpty');
  }
  if ((m = P_BETWEEN.exec(text))) {
    const a = refProp(m, 1);
    if (!a || a !== refProp(m, 8)) return null;
    const from = litValue(m[7]!);
    const to = litValue(m[14]!);
    if (typeof from !== 'string' || typeof to !== 'string') return null;
    return rule(a, 'between', `${from.slice(0, 10)}/${to.slice(0, 10)}`);
  }
  if ((m = P_DATE.exec(text))) {
    const prop = refProp(m, 1);
    const v = litValue(m[8]!);
    if (typeof v !== 'string') return null;
    return rule(prop, DATE_OPS[m[7]!]!, ruleValue(v, 'date'));
  }
  if ((m = P_NOT_HAS.exec(text))) {
    const a = refProp(m, 1);
    const b = refProp(m, 7) ?? refProp(m, 13);
    if (!a || a !== b) return null;
    const v = litValue(m[19]!);
    return rule(a, 'notContains', ruleValue(v, fieldOf(a).type));
  }
  if ((m = P_NOT_TEXT.exec(text))) {
    const a = refProp(m, 1);
    if (!a || a !== refProp(m, 7)) return null;
    return rule(a, 'notContains', ruleValue(litValue(m[13]!), fieldOf(a).type));
  }
  if ((m = P_HAS.exec(text))) {
    const prop = refProp(m, 2) ?? refProp(m, 8);
    if (!prop) return null;
    return rule(prop, m[1] ? 'notContains' : 'contains', ruleValue(litValue(m[14]!), fieldOf(prop).type));
  }
  if ((m = P_TEXT.exec(text))) {
    const prop = refProp(m, 2);
    if (!prop) return null;
    const fn = m[9]!;
    if (m[1] && fn !== 'contains') return null;
    const op = fn === 'contains' ? (m[1] ? 'notContains' : 'contains') : fn;
    return rule(prop, op, ruleValue(litValue(m[10]!), fieldOf(prop).type));
  }
  if ((m = P_CMP.exec(text))) {
    const prop = refProp(m, 1);
    if (!prop) return null;
    const cmp = m[7]!;
    const v = litValue(m[8]!);
    const type = fieldOf(prop).type;
    if (typeof v === 'boolean') {
      if (cmp === '==') return rule(prop, v ? 'checked' : 'unchecked');
      if (cmp === '!=') return rule(prop, v ? 'unchecked' : 'checked');
      return null;
    }
    if (type === 'date' && typeof v === 'string' && DATE_OPS[cmp])
      return rule(prop, DATE_OPS[cmp], ruleValue(v, type));
    if (type === 'number' || type === 'rollup' || typeof v === 'number') return rule(prop, NUM_OPS[cmp]!, v);
    if (cmp === '==' || cmp === '!=') {
      if (LISTISH.includes(type)) return null;
      // A «People» field has only «contains / does not contain» (Notion's people filter): `p == "Ann"` written by
      // Obsidian's filter window or the demo set is that rule for one person, shown with an operator of the list
      // (audit 31.10: the panel showed «is», which its own list of operators does not have).
      if (fieldOf(prop).people)
        return rule(prop, cmp === '==' ? 'contains' : 'notContains', ruleValue(v, type));
      return rule(prop, cmp === '==' ? 'is' : 'isNot', ruleValue(v, type));
    }
    return null;
  }
  return null;
}

/** Whether the parentheses of a text are balanced (outside quotes): `(a) && (b)` is not one parenthesised whole. */
function balanced(text: string): boolean {
  let depth = 0;
  let quote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === '"') quote = false;
      continue;
    }
    if (c === '"') quote = true;
    else if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

// ---------- the tree ----------

const asObject = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function parseNode(raw: unknown, fieldOf: FieldOf, depth: number): FilterNode {
  if (typeof raw === 'string') return parseExpression(raw, fieldOf) ?? { kind: 'raw', data: raw };
  const o = asObject(raw);
  const keys = o ? Object.keys(o) : [];
  if (
    o &&
    keys.length === 1 &&
    (keys[0] === 'and' || keys[0] === 'or' || keys[0] === 'not') &&
    Array.isArray(o[keys[0]]) &&
    depth < FILTER_DEPTH + 1
  )
    return {
      kind: 'group',
      conj: keys[0],
      items: (o[keys[0]] as unknown[]).map((x) => parseNode(x, fieldOf, depth + 1)),
    };
  return { kind: 'raw', data: raw };
}

/** The filter of a Bases view as a tree; nothing — an empty «and». */
export function parseFilter(raw: unknown, fieldOf: FieldOf): FilterGroup {
  if (raw === undefined || raw === null || raw === '') return { kind: 'group', conj: 'and', items: [] };
  const node = parseNode(raw, fieldOf, 0);
  return node.kind === 'group' ? node : { kind: 'group', conj: 'and', items: [node] };
}

function nodeData(n: FilterNode, fieldOf: FieldOf): unknown {
  if (n.kind === 'raw') return n.data;
  if (n.kind === 'rule') return ruleExpression(n, exprType(fieldOf(n.prop)));
  const items = n.items.map((x) => nodeData(x, fieldOf)).filter((x) => x !== null && x !== undefined);
  return items.length ? { [n.conj]: items } : null;
}

/** The tree as Bases' `filters`: `{and: […]}` or `{or: […]}`; nothing to filter — `null` (the key goes). */
export function filterData(tree: FilterGroup, fieldOf: FieldOf): unknown {
  return nodeData(tree, fieldOf);
}

/** Rules not filled in and groups left empty taken out: what is written. */
export function pruneFilter(tree: FilterGroup): FilterGroup {
  const items: FilterNode[] = [];
  for (const n of tree.items) {
    if (n.kind === 'rule' && !isComplete(n)) continue;
    if (n.kind === 'group') {
      const g = pruneFilter(n);
      if (g.items.length) items.push(g);
      continue;
    }
    items.push(n);
  }
  return { ...tree, items };
}

/** Whether a node holds a rule only the module can test. */
export function holdsOwn(n: FilterNode, fieldOf: FieldOf): boolean {
  if (n.kind === 'rule') return isOwnRule(n, fieldOf(n.prop));
  if (n.kind === 'raw') return false;
  return n.items.some((x) => holdsOwn(x, fieldOf));
}

/** Count of rules and kept expressions in a tree (the number on the filter button). */
export function countRules(n: FilterNode): number {
  if (n.kind !== 'group') return 1;
  return n.items.reduce((s, x) => s + countRules(x), 0);
}

// ---------- the module's own part (`bubaFilter`) ----------

/** One stored item of the module's part: a condition, a group, or a kept expression; `at` — its place in the list. */
type OwnItem = Record<string, unknown>;

function ownNode(raw: unknown, depth: number): FilterNode | null {
  const o = asObject(raw);
  if (!o) return null;
  if (typeof o.prop === 'string' && o.prop && typeof o.op === 'string' && o.op) {
    const rule: FilterRule = { kind: 'rule', prop: o.prop, op: o.op };
    if (typeof o.value === 'string' || (typeof o.value === 'number' && Number.isFinite(o.value)))
      rule.value = o.value;
    if (typeof o.expr === 'string' && o.expr) rule.text = o.expr;
    return rule;
  }
  if (
    (o.conj === 'and' || o.conj === 'or' || o.conj === 'not') &&
    Array.isArray(o.items) &&
    depth < FILTER_DEPTH + 1
  ) {
    const items = o.items.map((x) => ownNode(x, depth + 1)).filter((x): x is FilterNode => !!x);
    return { kind: 'group', conj: o.conj, items };
  }
  if ('raw' in o) return { kind: 'raw', data: o.raw };
  return null;
}

function ownItem(n: FilterNode): OwnItem | null {
  if (n.kind === 'raw') return { raw: n.data };
  if (n.kind === 'group') {
    const items = n.items.map(ownItem).filter((x): x is OwnItem => !!x);
    return items.length ? { conj: n.conj, items } : null;
  }
  if (!isComplete(n)) return null;
  const o: OwnItem = { prop: n.prop, op: n.op };
  if (n.value !== undefined && !(isRuleOp(n.op) && !needsValue(n.op))) o.value = n.value;
  if (n.text !== undefined) o.expr = n.text;
  return o;
}

/** The module's part as stored (`bubaFilter`), each item with its place; old lists of conditions read as they are. */
export function parseOwn(raw: unknown): { items: FilterNode[]; at: (number | null)[] } {
  const items: FilterNode[] = [];
  const at: (number | null)[] = [];
  if (!Array.isArray(raw)) return { items, at };
  for (const x of raw.slice(0, FILTER_MAX)) {
    const n = ownNode(x, 1);
    if (!n) continue;
    items.push(n);
    const place = asObject(x)?.at;
    at.push(typeof place === 'number' && Number.isInteger(place) && place >= 0 ? place : null);
  }
  return { items, at };
}

/**
 * The one filter the panel shows: Bases' `filters` of the view and the module's `bubaFilter` (with
 * `bubaFilterAny`). Both present — Bases' part «and» the module's, each own item in its place.
 */
export function unifyFilter(bases: unknown, own: unknown, ownAny: boolean, fieldOf: FieldOf): FilterGroup {
  const b = parseFilter(bases, fieldOf);
  const o = parseOwn(own);
  if (!o.items.length) return b;
  const anyOwn = ownAny && o.items.length > 1;
  if (!b.items.length && o.items.length === 1 && o.items[0]?.kind === 'group' && o.items[0].conj === 'not')
    return o.items[0];
  if (!b.items.length) return { kind: 'group', conj: anyOwn ? 'or' : 'and', items: o.items };
  const items: FilterNode[] = b.conj === 'and' ? [...b.items] : [b];
  if (anyOwn) {
    items.push({ kind: 'group', conj: 'or', items: o.items });
    return { kind: 'group', conj: 'and', items };
  }
  // Own items back in their places, in the order of those places; items without one at the end.
  const placed = o.items.map((n, i) => ({ n, at: o.at[i] ?? Number.MAX_SAFE_INTEGER, i }));
  placed.sort((x, y) => x.at - y.at || x.i - y.i);
  for (const { n, at } of placed) items.splice(Math.min(at, items.length), 0, n);
  return { kind: 'group', conj: 'and', items };
}

/** What the tree writes: Bases' `filters`, the module's `bubaFilter` and `bubaFilterAny` (`null` — the key goes). */
export interface SplitFilter {
  bases: unknown;
  own: OwnItem[] | null;
  ownAny: boolean;
}

/** The tree split for writing (see the top of the file); rules not filled in are left out. */
export function splitFilter(tree: FilterGroup, fieldOf: FieldOf): SplitFilter {
  const t = pruneFilter(tree);
  if (t.conj === 'not') {
    if (!holdsOwn(t, fieldOf)) return { bases: filterData(t, fieldOf), own: null, ownAny: false };
    const node = ownItem(t);
    return { bases: null, own: node ? [node] : null, ownAny: false };
  }
  if (t.conj === 'or') {
    if (!holdsOwn(t, fieldOf)) return { bases: filterData(t, fieldOf), own: null, ownAny: false };
    const own = t.items.map(ownItem).filter((x): x is OwnItem => !!x);
    return { bases: null, own: own.length ? own : null, ownAny: own.length > 1 };
  }
  const bases: FilterNode[] = [];
  const own: OwnItem[] = [];
  t.items.forEach((n, i) => {
    if (!holdsOwn(n, fieldOf)) return void bases.push(n);
    const item = ownItem(n);
    if (item) own.push({ ...item, at: i });
  });
  return {
    bases: bases.length ? filterData({ kind: 'group', conj: 'and', items: bases }, fieldOf) : null,
    own: own.length ? own : null,
    ownAny: false,
  };
}

// ---------- testing rows by the module's part ----------

/** A property's value of a row as the module tests it. */
export type ReadValue = (prop: string) => {
  /** A cross-source list can lack the property itself, independently of its value. */
  available?: boolean;
  /** Resolve a relation value to its unambiguous path when the rule stored a full path. */
  relationPath?: (item: unknown) => string | null;
  raw: unknown;
  type: FieldType;
  options?: readonly SelectOption[];
};

function active(n: FilterNode): boolean {
  if (n.kind === 'raw') return false;
  if (n.kind === 'rule')
    return isRuleOp(n.op) && isComplete(n) && (!needsValue(n.op) || n.value !== undefined);
  return n.items.some(active);
}

/** The last part of a related row's path, as a relation value is compared (`[[id|Title]]` names the row by `id`). */
const rowName = (path: string) => path.replace(/\.md$/, '').split('/').pop() ?? path;

/**
 * A value a row does not hold but its module knows (engine.md E14, spine §5 p. 3): the tracker's personal fields from
 * its index — «recent», «I am the assignee», «I am subscribed», «read». `undefined` — no such value.
 */
export type ResolveDerived = (prop: string) => ReturnType<ReadValue> | undefined;

/** The module's context of a filter: the rule context and, optionally, the module's derived values (E14). */
export type FilterCtx = Omit<MatchCtx, 'options'> & { derived?: ResolveDerived };

/** A row's value, or the module's derived value when the row holds none and the module gives one (E14). */
export function readWithDerived(read: ReadValue, derived: ResolveDerived | undefined): ReadValue {
  if (!derived) return read;
  return (prop) => {
    const own = read(prop);
    return own.raw === undefined ? (derived(prop) ?? own) : own;
  };
}

/** The same for sorting and grouping, which read the raw value alone: the row's, else the derived one. */
export function rawWithDerived(raw: unknown, prop: string, derived: ResolveDerived | undefined): unknown {
  return raw === undefined && derived ? derived(prop)?.raw : raw;
}

function testNode(n: FilterNode, read: ReadValue, today: CivilDate, ctx: Omit<MatchCtx, 'options'>): boolean {
  if (n.kind === 'group') return matchFilter(n, read, today, ctx);
  if (n.kind !== 'rule' || !isRuleOp(n.op)) return true;
  const { raw, type, options, available, relationPath } = read(n.prop);
  if (available === false) return false;
  if (
    type === 'relation' &&
    relationPath &&
    typeof n.value === 'string' &&
    (n.value.includes('/') || n.value.endsWith('.md'))
  ) {
    const value = n.value.endsWith('.md') ? n.value : `${n.value}.md`;
    return matchRule({ op: n.op, value }, asList(raw).map(relationPath), type, today, { ...ctx, options });
  }
  const value =
    n.value === ME_VALUE
      ? ctx.me
      : type === 'relation' && typeof n.value === 'string'
        ? rowName(n.value)
        : n.value;
  return matchRule({ op: n.op, value }, raw, type, today, { ...ctx, options });
}

/**
 * Whether a row passes a filter tested by the module: «and» — every filled-in rule, «or» — any. Rules not filled
 * in and kept Bases expressions (the module cannot test those) are left out; a group with nothing left filters
 * nothing, as Notion.
 */
export function matchFilter(
  tree: FilterGroup,
  read: ReadValue,
  today: CivilDate,
  ctx: FilterCtx = {},
): boolean {
  const items = tree.items.filter(active);
  if (!items.length) return true;
  const { derived, ...rule } = ctx;
  const value = readWithDerived(read, derived);
  const test = (n: FilterNode) => testNode(n, value, today, rule);
  if (tree.conj === 'not') return !items.some(test);
  return tree.conj === 'or' ? items.some(test) : items.every(test);
}

/** Whether a rule of `tree` (in any group) tests with `op`: what a test needs to know of each row (`overdue`). */
export function usesOp(tree: FilterNode, op: string): boolean {
  if (tree.kind === 'group') return tree.items.some((n) => usesOp(n, op));
  return tree.kind === 'rule' && tree.op === op;
}

/** The module's part of a view as one group to test rows with. */
export function ownGroup(own: unknown, ownAny: boolean): FilterGroup {
  const { items } = parseOwn(own);
  return { kind: 'group', conj: ownAny && items.length > 1 ? 'or' : 'and', items };
}

/** Kept Bases expressions inside a part the module tests: they cannot filter there, the panel says so. */
export function blindRaw(tree: FilterGroup, fieldOf: FieldOf): Set<FilterRaw> {
  const out = new Set<FilterRaw>();
  const walk = (n: FilterNode, own: boolean) => {
    if (n.kind === 'raw') {
      if (own) out.add(n);
      return;
    }
    if (n.kind === 'group') for (const x of n.items) walk(x, own);
  };
  if (tree.conj !== 'and') {
    if (holdsOwn(tree, fieldOf)) walk(tree, true);
  } else for (const n of tree.items) if (n.kind === 'group' && holdsOwn(n, fieldOf)) walk(n, true);
  return out;
}

/** The text a kept expression is shown by: the expression itself, or a group's conjunction and items. */
export function rawText(data: unknown): string {
  if (typeof data === 'string') return data;
  const o = asObject(data);
  if (o) {
    const [key] = Object.keys(o);
    const items = key && Array.isArray(o[key]) ? (o[key] as unknown[]) : null;
    if (key && items) return `${key}(${items.map(rawText).join(', ')})`;
  }
  try {
    return JSON.stringify(data);
  } catch {
    return String(data);
  }
}
