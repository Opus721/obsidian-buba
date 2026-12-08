// Flags of the agent's bases commands (stage 9, `src/cli/bases.ts`): find bases and rows, read a row, make one,
// change its fields, take, comment and close a task — as the Notion connector reads and writes pages. Values are
// given by field name as one JSON object, the way `buba:passport` takes its passport. A failed check throws
// `CliError` before anything is read or written. No `obsidian` import.
import { parseCivil, type CivilDate } from '../bases/dates.ts';
import { daysInMonth } from '../bases/days.ts';
import {
  COLOR_IDS,
  MENU_TYPES,
  NUMBER_FORMATS,
  ROLLUP_FNS,
  type MenuType,
  type NumberFormat,
  type RollupFn,
} from '../bases/fields.ts';
import { isId } from '../bases/ids.ts';
import { FIELDS_LIMIT, OPTIONS_LIMIT } from '../bases/limits.ts';
import { locate } from '../bases/paths.ts';
import { parseRepeat } from '../bases/repeat.ts';
import { CHECKED, TODAY } from '../bases/row.ts';
import { parseClock, type Cadence, type Schedule } from '../bases/row-templates.ts';
import { parsePriority } from '../bases/status.ts';
import { isStatusGroup, STATUS_GROUPS, type StatusGroup } from '../bases/status-group.ts';
import { ROLE_MAX } from '../storage/types.ts';
import { CliError } from './answer.ts';
import type { Params } from './input.ts';

/** A row as the agent names it: its id (or its note's path), or its title, looked up in `base` or every base. */
export type RowFlag = { id: string } | { title: string };

/**
 * Fields of an answer given while Obsidian was still indexing the vault after the wait (review 9, R9-3): rows
 * not read yet are missing from lists and are not found by title, so the answer says so.
 */
export const INDEXING: Readonly<Record<string, unknown>> = {
  indexing: true,
  warning:
    'Obsidian is still indexing the vault: rows not read yet are missing or have no values, and a row may not be found by title; repeat the call in a minute',
};

/** Rows in one answer by default and at most. */
export const ROWS_DEFAULT = 50;
export const ROWS_MAX = 500;

/** `due=`: past due and not done, today, the next seven days from today, no due date, one day. */
export type DueFilter = { kind: 'overdue' | 'today' | 'week' | 'none' } | { kind: 'on'; date: CivilDate };

/** `buba:rows`: everything given narrows the list; nothing given lists every row of the base. */
export interface RowsQuery {
  base: string | null;
  text: string | null;
  /** Field name → wanted value, a list meaning any of them; `null` — no value. */
  where: Record<string, unknown>;
  /** `open` (not in "Done"), a status group, or an option name. */
  status: string | null;
  /** `me`, `agent`, or an option name of the assignee field. */
  assignee: string | null;
  /** `needed`, `answered`, or an option name of the owner's attention field. */
  attention: string | null;
  due: DueFilter | null;
  limit: number;
}

export interface RowCall {
  row: RowFlag;
  base: string | null;
  /**
   * `as=<role>`: the agent's role («Manager», «Builder», «Reviewer»…; D-4) — the comment's author, the new row's
   * «Created by», the taken task's assignee; `null` — «Agent».
   */
  as?: string | null;
}

/** A title is one line, as the title field takes it: line breaks become one space (review 9, R9-10). */
export const oneLine = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, ' ').trim();

const trimmed = (raw: string | undefined): string | null => {
  const text = raw?.trim();
  return text ? text : null;
};

/** `base=<name | id | tasks | projects | areas>`; required where the command writes a new row. */
export function checkBase(raw: string | undefined): string | null {
  return trimmed(raw);
}

/** `row=<id | note path | title>`: an id or the path of a row note gives the id, anything else is a title. */
export function checkRow(raw: string | undefined): RowFlag {
  const text = trimmed(raw);
  if (text === null) throw new CliError('bad-query', 'row=<id or title> is needed');
  if (isId(text)) return { id: text };
  const where = locate(text);
  if (where?.kind === 'row' && where.rowId) return { id: where.rowId };
  return { title: text };
}

/** A JSON value a field takes: text, number, true/false, `null`, or a list of those. */
function isFlat(value: unknown): boolean {
  const scalar = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
  return scalar(value) || (Array.isArray(value) && value.every(scalar));
}

/** `values=<JSON object>`: field name → value; `{}` and absent are empty. A nested object gives `bad-json`. */
export function checkValues(raw: string | undefined, flag = 'values'): Record<string, unknown> {
  if (raw === undefined) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new CliError('bad-json', `${flag} is not JSON`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new CliError('bad-json', flag);
  for (const [name, value] of Object.entries(data))
    if (!isFlat(value))
      throw new CliError('bad-json', `${flag}: "${name}" must be text, a number, true/false, null or a list`);
  return data as Record<string, unknown>;
}

function checkLimit(raw: string | undefined): number {
  if (raw === undefined) return ROWS_DEFAULT;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > ROWS_MAX)
    throw new CliError('bad-query', `limit must be a whole number from 1 to ${ROWS_MAX}`);
  return n;
}

function checkDue(raw: string | undefined): DueFilter | null {
  const text = trimmed(raw);
  if (text === null) return null;
  if (text === 'overdue' || text === 'today' || text === 'week' || text === 'none') return { kind: text };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? parseCivil(text) : null;
  if (!date) throw new CliError('bad-query', 'due must be overdue, today, week, none or YYYY-MM-DD');
  return { kind: 'on', date };
}

/** A bare flag (`attention`) is the string "true": it means the flag's first choice. */
const choice = (raw: string | undefined, bare: string): string | null => {
  const text = trimmed(raw);
  return text === 'true' ? bare : text;
};

/** Field filters need one base: its fields give the names. Only `text=` looks through every base. */
export function parseRows(params: Params): RowsQuery {
  const query: RowsQuery = {
    base: checkBase(params.base),
    text: trimmed(params.text),
    where: checkValues(params.where, 'where'),
    status: choice(params.status, 'open'),
    assignee: choice(params.assignee, 'me'),
    attention: choice(params.attention, 'needed'),
    due: checkDue(params.due),
    limit: checkLimit(params.limit),
  };
  const byField =
    Object.keys(query.where).length > 0 ||
    !!query.status ||
    !!query.assignee ||
    !!query.attention ||
    !!query.due;
  if (byField && query.base === null)
    throw new CliError(
      'bad-query',
      'base=<name or id> is needed with where, status, assignee, attention or due',
    );
  return query;
}

/** `as=<role>`: one line, at most `ROLE_MAX` characters; absent or empty — `null`. */
export function checkRole(raw: string | undefined): string | null {
  const text = oneLine(raw ?? '');
  if (!text) return null;
  if (text.length > ROLE_MAX)
    throw new CliError('too-long', `as= is ${text.length} characters, at most ${ROLE_MAX}`);
  return text;
}

/* 
                                                                                                                 
                                                                                                                       
                                                                             
 */
export function opsInput(params: Params): { input: Record<string, string>; as: string | null } {
  const input: Record<string, string> = {};
  for (const [key, value] of Object.entries(params))
    if (key !== 'as' && key !== 'format' && value !== undefined) input[key] = value;
  return { input, as: checkRole(params.as) };
}

export function parseRow(params: Params): RowCall {
  return { row: checkRow(params.row), base: checkBase(params.base), as: checkRole(params.as) };
}

// ---------- structure: bases, fields, pages, row templates (G25, as the Notion connector makes databases) ----------

/** An option as the agent gives it: its name, or `{name, color, group}` (a status option's group). */
export interface OptionSpec {
  name: string;
  color?: string;
  group?: StatusGroup;
}

/** A rollup as the agent gives it: the relation field of this base, the field of the related base, the function. */
export interface RollupSpec {
  relation: string;
  field: string;
  fn: RollupFn;
}

/**
 * A field as the agent describes it, in `buba:base-new fields=` and `buba:field-new`: the keys `buba:bases` shows
 * (`name`, `type`, `options`, `base` — the related base, `one`), and what the field menu sets besides.
 */
export interface FieldSpec {
  name: string;
  type: MenuType;
  options?: OptionSpec[];
  /** Relation: the related base, by name or id. */
  base?: string;
  /** Relation: one link only. */
  one?: boolean;
  /** Relation: the related base shows the links back («Show in …»). */
  twoWay?: boolean;
  rollup?: RollupSpec;
  format?: NumberFormat;
  /** What a new row gets: an option (a list for a multi-select), a priority, `checked`, `today`. */
  default?: string | string[];
}

/** Field names, like titles, are one line; the characters a property key cannot hold become spaces (Db.createProp). */
export const FIELD_NAME_MAX = 100;
/** A section page's or a template's name and an icon: one line of at most this many characters. */
export const NAME_MAX = 300;
const ICON_MAX = 64;

/* 
                                                                                                                  
                                                                                                                                             
                              
 */
const SPEC_TYPES: readonly MenuType[] = MENU_TYPES.filter(
  (type) => type !== 'files' && type !== 'created' && type !== 'edited' && type !== 'mark' && type !== 'uid',
);

const optionTypes = new Set<MenuType>(['select', 'multi', 'status']);

type Code = 'bad-json' | 'bad-query';

/**
 * The property key a field name gives (the rule of the field menu's «+», Db.createProp): the characters a key cannot
 * hold become spaces; `''` — none is left.
 */
export const keyName = (name: string): string =>
  name
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function fieldNameOf(raw: unknown, where: string, code: Code): string {
  const name = typeof raw === 'string' ? oneLine(raw) : '';
  if (!name) throw new CliError(code, `${where}: "name" is needed`);
  // Checked here, with the flags: a base is not made for a field that cannot be (review of G25, base-new).
  if (!keyName(name)) throw new CliError(code, `${where}: "${name}" has no letters a property name can hold`);
  if (name.length > FIELD_NAME_MAX)
    throw new CliError(
      'too-long',
      `${where}: the name is ${name.length} characters, at most ${FIELD_NAME_MAX}`,
    );
  return name;
}

function optionSpecs(raw: unknown, type: MenuType, where: string, code: Code): OptionSpec[] {
  if (!Array.isArray(raw)) throw new CliError(code, `${where}: "options" must be a list`);
  if (raw.length > OPTIONS_LIMIT)
    throw new CliError(code, `${where}: ${raw.length} options, at most ${OPTIONS_LIMIT}`);
  const out: OptionSpec[] = [];
  for (const item of raw as unknown[]) {
    const o: unknown = typeof item === 'string' ? { name: item } : item;
    if (!o || typeof o !== 'object' || Array.isArray(o))
      throw new CliError(code, `${where}: an option is a name or {"name","color","group"}`);
    const { name, color, group, ...rest } = o as Record<string, unknown>;
    if (Object.keys(rest).length)
      throw new CliError(code, `${where}: an option has no "${Object.keys(rest)[0]}"`);
    const text = typeof name === 'string' ? oneLine(name) : '';
    if (!text) throw new CliError(code, `${where}: an option needs a name`);
    if (out.some((x) => x.name.toLocaleLowerCase() === text.toLocaleLowerCase()))
      throw new CliError(code, `${where}: option "${text}" is given twice`);
    const spec: OptionSpec = { name: text };
    if (color !== undefined) {
      if (typeof color !== 'string' || !(COLOR_IDS as readonly string[]).includes(color))
        throw new CliError(code, `${where}: color of "${text}" must be one of ${COLOR_IDS.join(', ')}`);
      spec.color = color;
    }
    if (group !== undefined) {
      if (type !== 'status' || !isStatusGroup(group))
        throw new CliError(code, `${where}: "group" is a status option's: ${STATUS_GROUPS.join(', ')}`);
      spec.group = group;
    }
    out.push(spec);
  }
  return out;
}

function rollupSpec(raw: unknown, where: string, code: Code): RollupSpec {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const relation = typeof r?.relation === 'string' ? r.relation.trim() : '';
  const field = typeof r?.field === 'string' && r.field.trim() ? r.field.trim() : 'title';
  const fn = r?.fn;
  if (!r || !relation || !(ROLLUP_FNS as readonly unknown[]).includes(fn))
    throw new CliError(
      code,
      `${where}: "rollup" is {"relation": <relation field>, "field": <field of the related base>, "fn": ${ROLLUP_FNS.join(' | ')}}`,
    );
  return { relation, field, fn: fn as RollupFn };
}

/** The defaults a type takes (core/bases/row.ts `defaultValue`), checked against the options given. */
export function defaultSpec(
  raw: unknown,
  spec: Pick<FieldSpec, 'type' | 'options'>,
  where = 'default',
  code: Code = 'bad-query',
): string | string[] {
  const names = spec.options?.map((o) => o.name.toLocaleLowerCase());
  const own = (v: unknown) => typeof v === 'string' && (!names || names.includes(v.toLocaleLowerCase()));
  const fail = (what: string) => new CliError(code, `${where}: "default" ${what}`);
  switch (spec.type) {
    case 'select':
    case 'status':
      if (!own(raw)) throw fail('must be one of the options');
      return raw as string;
    case 'multi': {
      const list = Array.isArray(raw) ? raw : [raw];
      if (!list.length || !list.every(own)) throw fail('must be options of the field');
      return list as string[];
    }
    case 'priority': {
      const p = parsePriority(raw);
      if (!p) throw fail('is urgent, high, medium or low');
      return p;
    }
    case 'checkbox':
      if (raw === true || raw === CHECKED) return CHECKED;
      throw fail('of a checkbox is true');
    case 'date':
      if (raw === TODAY) return TODAY;
      throw fail('of a date is "today"');
    default:
      throw fail(`is not taken by a ${spec.type} field`);
  }
}

const SPEC_KEYS = new Set([
  'name',
  'type',
  'options',
  'base',
  'one',
  'twoWay',
  'rollup',
  'format',
  'default',
]);

/**
 * A field the agent describes, checked before anything is written: a known type, options only where a type has
 * them, a related base for a relation, a rollup's relation and function. `code` — `bad-json` for a JSON list,
 * `bad-query` for the flags of `buba:field-new`.
 */
export function checkFieldSpec(raw: unknown, where = 'field', code: Code = 'bad-json'): FieldSpec {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new CliError(code, `${where} must be an object with "name" and "type"`);
  const o = raw as Record<string, unknown>;
  const unknown = Object.keys(o).find((k) => !SPEC_KEYS.has(k));
  if (unknown) throw new CliError(code, `${where}: no key "${unknown}"; keys: ${[...SPEC_KEYS].join(', ')}`);
  const type = o.type ?? 'text';
  if (!(SPEC_TYPES as readonly unknown[]).includes(type))
    throw new CliError(code, `${where}: "type" must be one of ${SPEC_TYPES.join(', ')}`);
  const spec: FieldSpec = { name: fieldNameOf(o.name, where, code), type: type as MenuType };
  const only = (key: string, ok: boolean, what: string) => {
    if (o[key] !== undefined && !ok) throw new CliError(code, `${where}: "${key}" is ${what}`);
  };
  only('options', optionTypes.has(spec.type), 'for select, multi and status');
  only('base', spec.type === 'relation', "a relation's");
  only('one', spec.type === 'relation', "a relation's");
  only('twoWay', spec.type === 'relation', "a relation's");
  only('rollup', spec.type === 'rollup', "a rollup's");
  only('format', spec.type === 'number', "a number's");
  if (o.options !== undefined) spec.options = optionSpecs(o.options, spec.type, where, code);
  if (spec.type === 'relation') {
    const base = typeof o.base === 'string' ? o.base.trim() : '';
    if (!base) throw new CliError(code, `${where}: a relation needs "base": the related base`);
    spec.base = base;
    for (const key of ['one', 'twoWay'] as const) {
      if (o[key] === undefined) continue;
      if (typeof o[key] !== 'boolean') throw new CliError(code, `${where}: "${key}" is true or false`);
      if (o[key]) spec[key] = true;
    }
  }
  if (spec.type === 'rollup') spec.rollup = rollupSpec(o.rollup, where, code);
  if (o.format !== undefined) {
    if (!(NUMBER_FORMATS as readonly unknown[]).includes(o.format))
      throw new CliError(code, `${where}: "format" must be one of ${NUMBER_FORMATS.join(', ')}`);
    spec.format = o.format as NumberFormat;
  }
  if (o.default !== undefined && o.default !== null) spec.default = defaultSpec(o.default, spec, where, code);
  return spec;
}

/** `fields=<JSON list>` of `buba:base-new`: each field checked; two of one name are refused. */
export function checkFieldSpecs(raw: string | undefined): FieldSpec[] {
  if (raw === undefined) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new CliError('bad-json', 'fields is not JSON');
  }
  if (!Array.isArray(data)) throw new CliError('bad-json', 'fields must be a list of fields');
  if (data.length > FIELDS_LIMIT)
    throw new CliError('too-many', `${data.length} fields, at most ${FIELDS_LIMIT}`);
  const specs = data.map((item, i) => checkFieldSpec(item, `fields[${i}]`));
  const seen = new Set<string>();
  for (const s of specs) {
    const key = s.name.toLocaleLowerCase();
    if (seen.has(key) || key === 'title')
      throw new CliError('bad-json', `fields: "${s.name}" is given twice`);
    seen.add(key);
  }
  return specs;
}

/** A bare flag (`one`) is the string "true"; `true` / `false` given; absent — `null`. */
function flagBool(raw: string | undefined, flag: string): boolean | null {
  if (raw === undefined) return null;
  const text = raw.trim().toLowerCase();
  if (text === 'true' || text === '') return true;
  if (text === 'false') return false;
  throw new CliError('bad-query', `${flag} is true or false`);
}

/** A JSON flag of any shape; absent — `undefined`. */
function jsonFlag(raw: string | undefined, flag: string): unknown {
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw new CliError('bad-json', `${flag} is not JSON`);
  }
}

export interface BaseNewCall {
  name: string;
  /** The page of the section it sits in, by id or title; `null` — the top of the section. */
  parent: string | null;
  fields: FieldSpec[];
}

export function parseBaseNew(params: Params): BaseNewCall {
  const name = oneLine(params.name ?? '');
  if (!name) throw new CliError('bad-query', 'name=<text> is needed');
  if (name.length > NAME_MAX)
    throw new CliError('too-long', `name is ${name.length} characters, at most ${NAME_MAX}`);
  return { name, parent: trimmed(params.parent), fields: checkFieldSpecs(params.fields) };
}

/** The flags of `buba:field-new` as one field: `related=` is the related base (`base=` is the field's own). */
export function parseFieldNew(params: Params): { base: string; spec: FieldSpec } {
  const base = checkBase(params.base);
  if (base === null) throw new CliError('bad-query', 'base=<name or id> is needed');
  const raw: Record<string, unknown> = { name: params.name, type: trimmed(params.type) ?? 'text' };
  if (params.options !== undefined) raw.options = jsonFlag(params.options, 'options');
  if (params.related !== undefined) raw.base = params.related;
  const one = flagBool(params.one, 'one');
  if (one !== null) raw.one = one;
  const twoWay = flagBool(params.twoway, 'twoway');
  if (twoWay !== null) raw.twoWay = twoWay;
  if (params.rollup !== undefined) raw.rollup = jsonFlag(params.rollup, 'rollup');
  if (params.format !== undefined) raw.format = trimmed(params.format);
  if (params.default !== undefined && params.default.trim())
    raw.default = defaultFor(params.default, raw.type as MenuType);
  return { base, spec: checkFieldSpec(raw, 'field', 'bad-query') };
}

/**
 * `default=` read as a value of the field's type, not as JSON first: an option named «2026», «true» or «null» is that
 * option. A multi-select takes a JSON list, or one option; a checkbox `true` (or `checked`). An empty flag clears the
 * default, in `buba:field-set`.
 */
export function defaultFor(raw: string, type: MenuType): unknown {
  const text = raw.trim();
  if (type === 'multi' && text.startsWith('[')) {
    try {
      const list: unknown = JSON.parse(text);
      if (Array.isArray(list)) return list;
    } catch {
      // Not a list: one option of that name.
    }
  }
  if (type === 'multi') return [text];
  if (type === 'checkbox') return text === 'true' || text === CHECKED ? true : text;
  return text;
}

export interface FieldCall {
  base: string;
  /** The field by name, as `buba:bases` names it. */
  field: string;
}

export interface FieldSetCall extends FieldCall {
  name: string | null;
  type: MenuType | null;
  /** Relation: the related base. */
  related: string | null;
  one: boolean | null;
  twoWay: boolean | null;
  rollup: RollupSpec | null;
  /** Options added, or their color or group changed; options not named stay. */
  options: OptionSpec[] | null;
  /** Options renamed (old name → new); a new name that is an option already merges the two. */
  renameOptions: Record<string, string>;
  /** Options deleted: rows lose them. */
  deleteOptions: string[];
  format: NumberFormat | null;
  /** As given, read by the field's type (`defaultFor`) when it is applied; `undefined` — unchanged; `null` — none. */
  default: string | null | undefined;
}

function fieldCall(params: Params): FieldCall {
  const base = checkBase(params.base);
  if (base === null) throw new CliError('bad-query', 'base=<name or id> is needed');
  const field = trimmed(params.field);
  if (field === null) throw new CliError('bad-query', 'field=<field name> is needed');
  return { base, field };
}

export const parseFieldDelete = fieldCall;

/** At least one change; each checked as `buba:field-new` checks it. */
export function parseFieldSet(params: Params): FieldSetCall {
  const type = trimmed(params.type);
  if (type !== null && !(SPEC_TYPES as readonly string[]).includes(type))
    throw new CliError('bad-query', `type must be one of ${SPEC_TYPES.join(', ')}`);
  const call: FieldSetCall = {
    ...fieldCall(params),
    name: params.name === undefined ? null : fieldNameOf(params.name, 'name', 'bad-query'),
    type: type as MenuType | null,
    related: trimmed(params.related),
    one: flagBool(params.one, 'one'),
    twoWay: flagBool(params.twoway, 'twoway'),
    rollup:
      params.rollup === undefined
        ? null
        : rollupSpec(jsonFlag(params.rollup, 'rollup'), 'rollup', 'bad-query'),
    options:
      params.options === undefined
        ? null
        : optionSpecs(
            jsonFlag(params.options, 'options'),
            type === null ? 'status' : (type as MenuType),
            'options',
            'bad-query',
          ),
    renameOptions: {},
    deleteOptions: [],
    format: null,
    default: params.default === undefined ? undefined : params.default.trim() || null,
  };
  if (params.renameoptions !== undefined) {
    const data = jsonFlag(params.renameoptions, 'renameoptions');
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new CliError('bad-json', 'renameoptions is {"old name": "new name"}');
    for (const [from, to] of Object.entries(data)) {
      const next = typeof to === 'string' ? oneLine(to) : '';
      if (!next) throw new CliError('bad-json', `renameoptions: "${from}" needs a new name`);
      call.renameOptions[from] = next;
    }
  }
  if (params.deleteoptions !== undefined) {
    const data = jsonFlag(params.deleteoptions, 'deleteoptions');
    if (!Array.isArray(data) || !data.every((x) => typeof x === 'string' && x.trim()))
      throw new CliError('bad-json', 'deleteoptions is a list of option names');
    call.deleteOptions = (data as string[]).map((x) => x.trim());
  }
  const format = trimmed(params.format);
  if (format !== null) {
    if (!(NUMBER_FORMATS as readonly string[]).includes(format))
      throw new CliError('bad-query', `format must be one of ${NUMBER_FORMATS.join(', ')}`);
    call.format = format as NumberFormat;
  }
  const changes =
    call.name !== null ||
    call.type !== null ||
    call.related !== null ||
    call.one !== null ||
    call.twoWay !== null ||
    call.rollup !== null ||
    call.options !== null ||
    Object.keys(call.renameOptions).length > 0 ||
    call.deleteOptions.length > 0 ||
    call.format !== null ||
    call.default !== undefined;
  if (!changes)
    throw new CliError(
      'bad-query',
      'nothing to change: name, type, related, one, twoway, rollup, options, renameoptions, deleteoptions, format or default',
    );
  return call;
}

// ---------- pages of the section «Bases and pages» ----------

export interface PageNewCall {
  title: string;
  parent: string | null;
  text: string | null;
  icon: string | null;
}

export interface PageSetCall {
  page: string;
  title: string | null;
  /** The page text replaced. */
  text: string | null;
  /** Text added at the end of the page. */
  append: string | null;
  /** `undefined` — unchanged; `null` — no icon. */
  icon: string | null | undefined;
  /** `undefined` — stays; `null` — to the top of the section; else the page it moves into. */
  parent: string | null | undefined;
}

function iconFlag(raw: string | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  const icon = oneLine(raw);
  if (!icon || icon === 'none') return null;
  if (icon.length > ICON_MAX)
    throw new CliError('too-long', `icon is ${icon.length} characters, at most ${ICON_MAX}`);
  return icon;
}

function titleFlag(raw: string | undefined, flag = 'title'): string | null {
  if (raw === undefined) return null;
  const text = oneLine(raw);
  if (text.length > NAME_MAX)
    throw new CliError('too-long', `${flag} is ${text.length} characters, at most ${NAME_MAX}`);
  return text;
}

export function parsePages(params: Params): { parent: string | null } {
  return { parent: trimmed(params.parent) };
}

export function parsePage(params: Params): { page: string } {
  const page = trimmed(params.page);
  if (page === null) throw new CliError('bad-query', 'page=<id or title> is needed');
  return { page };
}

export function parsePageNew(params: Params): PageNewCall {
  return {
    title: titleFlag(params.title) ?? '',
    parent: trimmed(params.parent),
    text: params.text === undefined ? null : params.text,
    icon: iconFlag(params.icon) ?? null,
  };
}

export function parsePageSet(params: Params): PageSetCall {
  const parent = params.parent === undefined ? undefined : trimmed(params.parent);
  const call: PageSetCall = {
    ...parsePage(params),
    title: titleFlag(params.title),
    text: params.text === undefined ? null : params.text,
    append: params.append === undefined ? null : params.append,
    icon: iconFlag(params.icon),
    parent: parent === undefined ? undefined : parent === null || parent === 'top' ? null : parent,
  };
  if (call.text !== null && call.append !== null)
    throw new CliError('bad-query', 'text= replaces the page text, append= adds to it: give one of them');
  if (
    call.title === null &&
    call.text === null &&
    call.append === null &&
    call.icon === undefined &&
    call.parent === undefined
  )
    throw new CliError('bad-query', 'title, text, append, icon or parent is needed');
  return call;
}

// ---------- row templates and their schedule (D5: the repeat lives on the template) ----------

/** `repeat=`, `from=`, `at=`, `until=` as given; `undefined` — not given. */
export interface ScheduleFlags {
  /** A calendar rule, or `null` — `repeat=off`, the template stops repeating. */
  repeat?: Cadence | null;
  from?: CivilDate;
  /** Minutes after midnight; `null` — no time (around midnight). */
  at?: number | null;
  /** `null` — never ends. */
  until?: CivilDate | null;
}

const OFF = new Set(['off', 'none', 'never', 'stop']);

function dayFlag(raw: string, flag: string): CivilDate {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw.trim()) ? parseCivil(raw.trim()) : null;
  if (!d || d.day > daysInMonth(d.year, d.month))
    throw new CliError('bad-query', `${flag} must be YYYY-MM-DD`);
  return d;
}

export function checkSchedule(params: Params): ScheduleFlags {
  const out: ScheduleFlags = {};
  const repeat = trimmed(params.repeat);
  if (repeat !== null) {
    if (OFF.has(repeat.toLowerCase())) out.repeat = null;
    else {
      const rule = parseRepeat(repeat);
      if (rule?.kind !== 'every')
        throw new CliError(
          'bad-query',
          'repeat is a calendar rule like "every day", "every 2 weeks on mon, thu", "every month on 31", "every year on 03-08", or off',
        );
      out.repeat = rule;
    }
  }
  if (params.from !== undefined) out.from = dayFlag(params.from, 'from');
  if (params.at !== undefined) {
    const text = params.at.trim();
    const at = text ? parseClock(text) : null;
    if (text && at === null) throw new CliError('bad-query', 'at must be HH:mm');
    out.at = at;
  }
  if (params.until !== undefined) {
    const text = params.until.trim();
    out.until = !text || OFF.has(text.toLowerCase()) ? null : dayFlag(text, 'until');
  }
  if (out.repeat === null && (out.from || out.at !== undefined || out.until !== undefined))
    throw new CliError('bad-query', 'repeat=off stops the repeat: from, at and until go with a rule');
  return out;
}

/**
 * The schedule a template gets from the flags and the one it has: `undefined` — unchanged, `null` — no repeat.
 * A new rule keeps the days and time it had; a template that does not repeat yet starts from `today`.
 */
export function scheduleOf(
  flags: ScheduleFlags,
  current: Schedule | null,
  today: CivilDate,
): Schedule | null | undefined {
  if (flags.repeat === null) return null;
  if (!Object.keys(flags).length) return undefined;
  const cadence = flags.repeat ?? current?.cadence;
  if (!cadence) throw new CliError('bad-query', 'the template does not repeat: repeat=<rule> is needed');
  const next: Schedule = { cadence, from: flags.from ?? current?.from ?? today };
  const at = flags.at === undefined ? current?.at : flags.at;
  if (at !== null && at !== undefined) next.at = at;
  const until = flags.until === undefined ? current?.until : flags.until;
  if (until) {
    if (
      until.year * 10_000 + until.month * 100 + until.day <
      next.from.year * 10_000 + next.from.month * 100 + next.from.day
    )
      throw new CliError('bad-query', 'until is before the first day');
    next.until = until;
  }
  return next;
}

export interface TemplateCall {
  base: string;
  template: string;
}

export interface TemplateNewCall {
  base: string;
  name: string;
  values: Record<string, unknown>;
  text: string | null;
  schedule: ScheduleFlags;
  /** «New» makes rows from it (`true`), stops (`false`), or as it is (`null`). */
  isDefault: boolean | null;
}

export interface TemplateSetCall extends TemplateCall {
  name: string | null;
  values: Record<string, unknown>;
  text: string | null;
  schedule: ScheduleFlags;
  isDefault: boolean | null;
}

function baseFlag(params: Params): string {
  const base = checkBase(params.base);
  if (base === null) throw new CliError('bad-query', 'base=<name or id> is needed');
  return base;
}

export function parseTemplates(params: Params): { base: string } {
  return { base: baseFlag(params) };
}

export function parseTemplateNew(params: Params): TemplateNewCall {
  return {
    base: baseFlag(params),
    name: titleFlag(params.name, 'name') ?? '',
    values: checkValues(params.values),
    text: params.text === undefined ? null : params.text,
    schedule: checkSchedule(params),
    isDefault: flagBool(params.default, 'default'),
  };
}

export function parseTemplateDelete(params: Params): TemplateCall {
  const template = trimmed(params.template);
  if (template === null) throw new CliError('bad-query', 'template=<id or name> is needed');
  return { base: baseFlag(params), template };
}

export function parseTemplateSet(params: Params): TemplateSetCall {
  const template = trimmed(params.template);
  if (template === null) throw new CliError('bad-query', 'template=<id or name> is needed');
  const call: TemplateSetCall = {
    base: baseFlag(params),
    template,
    name: titleFlag(params.name, 'name'),
    values: checkValues(params.values),
    text: params.text === undefined ? null : params.text,
    schedule: checkSchedule(params),
    isDefault: flagBool(params.default, 'default'),
  };
  if (
    call.name === null &&
    !Object.keys(call.values).length &&
    call.text === null &&
    !Object.keys(call.schedule).length &&
    call.isDefault === null
  )
    throw new CliError('bad-query', 'name, values, text, repeat, from, at, until or default is needed');
  return call;
}

// ---------- a row deleted, moved to another base ----------

export interface RowMoveCall extends RowCall {
  /** The base it goes to, by name or id. */
  to: string;
}

export function parseRowMove(params: Params): RowMoveCall {
  const to = checkBase(params.to);
  if (to === null) throw new CliError('bad-query', 'to=<base name or id> is needed');
  return { ...parseRow(params), to };
}
