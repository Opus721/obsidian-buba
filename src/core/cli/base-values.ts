// Field values of the agent's bases commands (stage 9): what a value given by the agent is stored as — checked
// against the field's type and options, as a cell would take it — and how a stored value is shown to the agent:
// options by name, links as the rows they lead to, dates as `YYYY-MM-DD[THH:mm]`. Rows are filtered and sorted
// here too, by field values and by the tracker's roles (core/bases/roles.ts). No `obsidian` import.
import { templateBase, TRACKER_TEMPLATES, type BaseInfo, type TemplateKind } from '../bases/base.ts';
import { dayNumber, parseCivil, type CivilDate } from '../bases/dates.ts';
import { civilText, daysInMonth } from '../bases/days.ts';
import {
  fieldLabel,
  nextColor,
  noteKey,
  propName,
  TITLE_PROP,
  type FieldSchema,
  type SelectOption,
} from '../bases/fields.ts';
import { OPTIONS_LIMIT } from '../bases/limits.ts';
import { retypedField } from '../bases/mass-edit.ts';
import { SERVICE_KEYS } from '../bases/row.ts';
import { ROW_FORMAT_KEY, STATUS_RECEIPT_KEY } from '../bases/row-format.ts';
import { nextOccurrence, type Schedule } from '../bases/row-templates.ts';
import { parseLink, rowLink } from '../bases/links.ts';
import { parseRepeat, repeatText } from '../bases/repeat.ts';
import { roleOptions, trackerRoles, type TrackerRoles } from '../bases/roles.ts';
import {
  groupOf,
  isStatusGroup,
  parsePriority,
  priorityRank,
  statusOption,
  toStatusOptions,
} from '../bases/status.ts';
import { descendantsOf } from '../bases/subitems.ts';
import { cleanTag, tagList } from '../bases/tags.ts';
import { asList, isEmpty, plainText, textValues } from '../bases/values.ts';
import { isWord } from '../bases/words.ts';
import { foldSearchText } from '../bases/base-pick.ts';
import { CliError } from './answer.ts';
import { readMilestoneField } from '../bases/milestone-schema.ts';
import { milestoneFieldValid } from '../bases/milestone-model.ts';
import { isWireId } from '../link/wire-id.ts';
import {
  keyName,
  oneLine,
  type DueFilter,
  type FieldSpec,
  type OptionSpec,
  type RowFlag,
  type RowsQuery,
} from './bases.ts';

/** A row a link leads to: a row of a base by id and title, any other note by path and name. */
export interface Linked {
  id?: string;
  title: string;
  path?: string;
}

/** Canonical write/query identity of the title, also used for display when no title schema exists. */
export const TITLE_FIELD: FieldSchema = { id: '', prop: TITLE_PROP, type: 'title' };

const fold = (s: string) => s.trim().toLocaleLowerCase();
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The displayed label, falling back to the property name (including the default `title`). */
export const fieldName = (field: FieldSchema): string => fieldLabel(field);

/**
 * Types the commands never write: computed (rollup, formula, file info), the stamps «Created» and «Last edited»
 * (G22), the other side of a relation, files.
 */
export function readOnly(field: FieldSchema): boolean {
  return (
    ['rollup', 'formula', 'file', 'files', 'created', 'edited', 'uid'].includes(field.type) ||
    (field.type === 'relation' && !!field.reverseOf) ||
    [ROW_FORMAT_KEY, STATUS_RECEIPT_KEY].includes(noteKey(field.prop) ?? '')
  );
}

const TEMPLATE_WORDS: Record<TemplateKind, string> = {
  tasks: 'tplTasks',
  projects: 'tplProjects',
  areas: 'tplAreas',
};

/* 
                                                                                                                
                                                                                                  
 */
export function findBase(bases: readonly BaseInfo[], ref: string): BaseInfo {
  const byId = bases.find((b) => b.id === ref);
  if (byId) return byId;
  const named = bases.filter((b) => fold(b.name) === fold(ref));
  if (named.length === 1) return named[0]!;
  if (named.length > 1)
    throw new CliError('ambiguous', `${ref}: ${named.map((b) => b.id).join(', ')}; use base=<id>`);
  const kind = TRACKER_TEMPLATES.find((k) => fold(ref) === k || isWord(TEMPLATE_WORDS[k], ref));
  const made = kind ? templateBase(bases, kind) : null;
  if (made) return made;
  throw new CliError('no-base', `${ref}; bases: ${bases.map((b) => b.name).join(', ') || 'none'}`);
}

/**
 * A row among `rows` by id, else by title (any case); two of one title give `ambiguous` with their ids and
 * `use` — how to name one of them instead (by default `row=<id>`).
 */
export function findRow<R extends { id: string; title: string }>(
  rows: readonly R[],
  ref: RowFlag,
  use: (id: string) => string = () => 'use row=<id>',
): R {
  const id = 'id' in ref ? ref.id : ref.title;
  const byId = rows.find((r) => r.id === id);
  if (byId) return byId;
  if ('id' in ref) throw new CliError('no-row', ref.id);
  const named = rows.filter((r) => fold(r.title) === fold(ref.title));
  if (named.length === 1) return named[0]!;
  if (named.length > 1)
    throw new CliError(
      'ambiguous',
      `${ref.title}: ${named.map((r) => r.id).join(', ')}; ${use(named[0]!.id)}`,
    );
  throw new CliError('no-row', ref.title);
}

/** Rows of a base by its id, as a relation value is looked up among them. */
export type RowsOf = (baseId: string) => readonly { id: string; title: string }[];

/**
 * The row of the relation's base a value names — its id, title or `[[id|Title]]` — as `findRow` finds it; two of
 * one title are refused with the remedy for `flag`: the id as the field's value (review 9, R9-8).
 */
function linkedRow(
  field: FieldSchema,
  value: unknown,
  rowsOf: RowsOf,
  flag: string,
): { id: string; title: string } {
  const ref = parseLink(value)?.path ?? (typeof value === 'string' ? value.trim() : '');
  if (!ref || !field.target) throw bad(field, `${JSON.stringify(value)} is not a row`);
  const name = fieldName(field);
  return findRow(
    rowsOf(field.target),
    { title: ref },
    (id) => `give the id as the value: ${flag}=${JSON.stringify({ [name]: id })}`,
  );
}

/*                                                                                                         */
export function findField(fields: readonly FieldSchema[], name: string): FieldSchema {
  const want = fold(name);
  const field =
    fields.find((f) => fold(fieldLabel(f)) === want) ?? fields.find((f) => fold(propName(f.prop)) === want);
  if (field) return field.prop === TITLE_PROP ? TITLE_FIELD : field;
  if (want === 'title' || isWord('typeTitle', want)) return TITLE_FIELD;
  throw new CliError('no-field', `${name}; fields: ${['title', ...fields.map(fieldName)].join(', ')}`);
}

const bad = (field: FieldSchema, detail: string) =>
  new CliError('bad-value', `${fieldName(field)}: ${detail}`);

const optionNames = (field: FieldSchema) => (field.options ?? []).map((o) => o.name).join(', ') || 'none';

/** The option a value names (any case), as stored; anything else gives `bad-value` with the options. */
function option(field: FieldSchema, value: unknown): string {
  const found = typeof value === 'string' ? statusOption(field.options, value) : undefined;
  if (found) return found.name;
  throw bad(field, `${JSON.stringify(value)} is not an option; options: ${optionNames(field)}`);
}

function scalarText(field: FieldSchema, value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  throw bad(field, 'one value is needed, not a list');
}

const DATE_TEXT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

/**
 * What a value the agent gives is stored as: the frontmatter value a cell of the field writes. `null`, `""` and
 * `[]` clear the field, except a status, which always has one (review 9, R9-9). A relation takes rows of its
 * base by id, title or `[[id|Title]]`, found among `rowsOf` its base (a missing or ambiguous one refused). A
 * title is one line: line breaks become spaces (R9-10). Computed fields and files give `read-only`, a value that
 * does not fit gives `bad-value` naming the field and what it takes.
 */
export function storedValue(field: FieldSchema, value: unknown, rowsOf: RowsOf): unknown {
  if (readOnly(field)) {
    const why =
      field.type === 'relation'
        ? 'it shows the links of the other base; set the relation there'
        : field.type === 'files'
          ? 'files are added on the row page'
          : field.type === 'created' || field.type === 'edited'
            ? 'Buba sets it itself when the row is made or changed'
            : field.type === 'uid'
              ? 'Buba gives the number itself'
              : 'it is computed';
    throw new CliError('read-only', `${fieldName(field)}: ${why}`);
  }
  if (isEmpty(value)) {
    if (field.type === 'status')
      throw bad(field, `a status always has a value; options: ${optionNames(field)}`);
    return null;
  }
  switch (field.type) {
    case 'title':
      return oneLine(scalarText(field, value)) || null;
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return scalarText(field, value).trim() || null;
    case 'number': {
      const n = typeof value === 'number' ? value : Number(scalarText(field, value).trim());
      if (!Number.isFinite(n)) throw bad(field, 'a number is needed');
      return n;
    }
    case 'checkbox':
      if (value === true || value === 'true') return true;
      if (value === false || value === 'false') return false;
      throw bad(field, 'true or false is needed');
    case 'date': {
      const text = scalarText(field, value).trim();
      const d = DATE_TEXT.test(text) ? parseCivil(text) : null;
      if (!d || d.day > daysInMonth(d.year, d.month) || (d.hour ?? 0) > 23 || (d.minute ?? 0) > 59)
        throw bad(field, 'a date YYYY-MM-DD or YYYY-MM-DDTHH:mm is needed');
      return civilText(d);
    }
    case 'select':
    case 'status':
      return option(field, scalarText(field, value));
    case 'multi':
      return [...new Set(asList(value).map((v) => option(field, v)))];
    case 'tags':
      return tagList(
        asList(value).map((v) => {
          const tag = typeof v === 'string' ? cleanTag(v) : null;
          if (!tag) throw bad(field, `${JSON.stringify(v)} is not a tag`);
          return tag;
        }),
      );
    case 'priority': {
      const p = parsePriority(value);
      if (!p) throw bad(field, 'urgent, high, medium, low or null is needed');
      return p;
    }
    case 'repeat': {
      const rule = parseRepeat(scalarText(field, value));
      if (!rule)
        throw bad(
          field,
          'a rule like "every day", "every 2 weeks on mon, thu", "every month on 31" or "3 days after done"',
        );
      return repeatText(rule);
    }
    case 'relation': {
      if (!field.target) throw bad(field, 'the relation has no base');
      const links = asList(value).map((v) => {
        const row = linkedRow(field, v, rowsOf, 'values');
        return rowLink(row.id, row.title);
      });
      const unique = [...new Set(links)];
      if (field.limit === 'one' && unique.length > 1) throw bad(field, 'it takes one row');
      return field.limit === 'one' ? unique[0]! : unique;
    }
    default:
      throw bad(field, 'it cannot be written');
  }
}

/**
 * A stored value as the agent reads it; `null` — no value. Options and text as text, multi-select and tags as
 * lists, a checkbox as true/false, a priority as `urgent`…`low`, links as the rows `linked` finds for them.
 */
export function shownValue(
  field: FieldSchema,
  raw: unknown,
  linked: (link: string) => Linked | null,
): unknown {
  if (isEmpty(raw)) return field.type === 'checkbox' ? false : null;
  switch (field.type) {
    case 'select':
    case 'status':
      return textValues(raw)[0] ?? null;
    case 'multi':
      return textValues(raw);
    case 'tags':
      return tagList(raw);
    case 'checkbox':
      return raw === true || raw === 'true';
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(plainText(raw));
      return Number.isFinite(n) ? n : plainText(raw);
    }
    case 'priority':
      return parsePriority(raw);
    case 'relation':
    case 'files':
      return asList(raw).map((v) => {
        const text = plainText(v);
        return linked(text) ?? { title: parseLink(v)?.label ?? text };
      });
    default:
      return Array.isArray(raw) ? raw.map(plainText).join(', ') : plainText(raw);
  }
}

/** A field as `buba:bases` describes it: what the agent may write into it. */
export function fieldInfo(
  field: FieldSchema,
  baseName: (id: string) => string,
  scope?: { semantic: true; targetVisible: boolean },
): Record<string, unknown> {
  const out: Record<string, unknown> = { name: fieldName(field), type: field.type };
  const marker = readMilestoneField(field.milestone);
  const typed =
    marker &&
    isWireId(field.id) &&
    field.target &&
    isWireId(field.target) &&
    (marker.side === 'task' || isWireId(field.reverseOf)) &&
    milestoneFieldValid(field, marker.side, field.target, field.reverseOf ?? '');
  const semantic = typed || scope?.semantic;
  if (typed) {
    out.id = field.id;
    out.milestone = marker;
  }
  if (!semantic && field.type === 'status')
    out.options = (field.options ?? []).map((o) => ({ name: o.name, group: groupOf(o) }));
  else if (!semantic && field.options) out.options = field.options.map((o) => o.name);
  if (!semantic && field.default) out.default = field.default;
  if (field.type === 'relation' && field.target && scope?.targetVisible !== false)
    out.base = baseName(field.target);
  if (field.type === 'number' && field.format) out.format = field.format;
  if (field.limit === 'one') out.one = true;
  if (readOnly(field)) out.readOnly = true;
  return out;
}

/** What the filters read of a row: its title and the shown value of a field. */
export interface RowAccess {
  title: string;
  value(field: FieldSchema): unknown;
}

/** A date of `where=`: a year, a month, a day, or a day with its time. */
const DATE_PREFIX = /^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2})?)?)?$/;

/**
 * What one wanted value of `where=` stands for, checked as `values=` checks a value (review 9, R9-1, R9-2): an
 * option by its own spelling, a priority key, true/false, a number, a date, a row of the relation's base by id or
 * title (a missing or ambiguous one refused). A word that is not an option gives the options, never "no value".
 * Text, the title, tags, computed fields and files are matched as given; `null` and `""` — no value.
 */
function wanted(field: FieldSchema, want: unknown, rowsOf: RowsOf): unknown {
  if (isEmpty(want)) return null;
  switch (field.type) {
    case 'select':
    case 'status':
    case 'multi':
      return option(field, scalarText(field, want));
    case 'priority': {
      const p = parsePriority(want);
      if (!p) throw bad(field, 'urgent, high, medium, low or null is needed');
      return p;
    }
    case 'checkbox':
      if (want === true || want === 'true') return true;
      if (want === false || want === 'false') return false;
      throw bad(field, 'true or false is needed');
    case 'number': {
      const n = typeof want === 'number' ? want : Number(scalarText(field, want).trim());
      if (!Number.isFinite(n)) throw bad(field, 'a number is needed');
      return n;
    }
    case 'date': {
      const text = scalarText(field, want).trim();
      if (!DATE_PREFIX.test(text)) throw bad(field, 'a date YYYY-MM-DD (or YYYY-MM, YYYY) is needed');
      return text;
    }
    case 'relation':
      return field.target ? { id: linkedRow(field, want, rowsOf, 'where').id } : want;
    default:
      return want;
  }
}

/** Whether a shown value is the one `wanted` gives; `null` means no value. */
function matches(field: FieldSchema, shown: unknown, want: unknown): boolean {
  if (want === null) return isEmpty(shown) || shown === false;
  const text = fold(plainText(want));
  switch (field.type) {
    case 'select':
    case 'status':
      return typeof shown === 'string' && fold(shown) === text;
    case 'multi':
    case 'tags':
      return asList(shown).some((v) => fold(plainText(v)) === text);
    case 'relation':
      if (field.target) return asList(shown).some((v) => (v as Linked).id === (want as Linked).id);
      return asList(shown).some(
        (v) => (v as Linked).id === plainText(want) || fold((v as Linked).title) === text,
      );
    case 'files':
      return asList(shown).some((v) => {
        const l = v as Linked;
        return l.id === plainText(want) || fold(l.title) === text || l.path === plainText(want);
      });
    case 'checkbox':
    case 'number':
    case 'priority':
      return shown === want;
    case 'date':
      return typeof shown === 'string' && shown.startsWith(plainText(want));
    default:
      return fold(plainText(shown)).includes(text);
  }
}

/** A field of a role the filter needs, or `not-tracker` naming the role. */
function role(field: FieldSchema | null, name: string): FieldSchema {
  if (!field) throw new CliError('not-tracker', `the base has no ${name} field`);
  return field;
}

/** An option of a role field: a word of the role (`me`, `agent`, `needed`…), else an option by name. */
function roleOption(field: FieldSchema, want: string, words: Record<string, string | undefined>): string {
  return words[want] ?? option(field, want);
}

/**
 * The filter of `buba:rows` for one base: `where` by field names, the tracker's `status`, `assignee`, `attention`
 * and `due` by roles. Names, values, options and roles are checked here, before any row is read; a relation's
 * rows are found among `rowsOf` its base.
 */
export function rowFilter(
  query: RowsQuery,
  fields: readonly FieldSchema[],
  roles: TrackerRoles,
  today: CivilDate,
  rowsOf: RowsOf,
): (row: RowAccess) => boolean {
  const tests: ((row: RowAccess) => boolean)[] = [];
  for (const [name, value] of Object.entries(query.where)) {
    const field = findField(fields, name);
    // A list means any of it.
    const wants = (Array.isArray(value) ? value : [value]).map((v) => wanted(field, v, rowsOf));
    tests.push((row) => {
      const shown = field === TITLE_FIELD ? row.title : row.value(field);
      return wants.some((want) => matches(field, shown, want));
    });
  }
  if (query.status) {
    const status = role(roles.status, 'status');
    const want = query.status;
    const option_ = (row: RowAccess) => statusOption(status.options, row.value(status));
    if (want === 'open') tests.push((row) => groupOf(option_(row)) !== 'done' || !option_(row));
    else if (isStatusGroup(want)) tests.push((row) => !!option_(row) && groupOf(option_(row)) === want);
    else {
      const name = option(status, want);
      tests.push((row) => option_(row)?.name === name);
    }
  }
  if (query.assignee) {
    const field = role(roles.assignee, 'assignee');
    const name = roleOption(field, query.assignee, {
      me: roleOptions.me(field)?.name,
      agent: roleOptions.agent(field)?.name,
    });
    tests.push((row) => row.value(field) === name);
  }
  if (query.attention) {
    const field = role(roles.attention, 'owner attention');
    const name = roleOption(field, query.attention, {
      needed: roleOptions.needed(field)?.name,
      answered: roleOptions.answered(field)?.name,
    });
    tests.push((row) => row.value(field) === name);
  }
  if (query.due) tests.push(dueTest(query.due, role(roles.due, 'due date'), roles.status, today));
  return (row) => tests.every((test) => test(row));
}

function dueTest(
  due: DueFilter,
  field: FieldSchema,
  status: FieldSchema | null,
  today: CivilDate,
): (row: RowAccess) => boolean {
  const now = dayNumber(today);
  const day = (row: RowAccess) => {
    const d = parseCivil(row.value(field));
    return d ? dayNumber(d) : null;
  };
  const done = (row: RowAccess) => {
    const o = status ? statusOption(status.options, row.value(status)) : undefined;
    return !!o && groupOf(o) === 'done';
  };
  switch (due.kind) {
    case 'none':
      return (row) => day(row) === null;
    case 'overdue':
      return (row) => {
        const d = day(row);
        return d !== null && d < now && !done(row);
      };
    case 'today':
      return (row) => day(row) === now;
    case 'week':
      return (row) => {
        const d = day(row);
        return d !== null && d >= now && d <= now + 6;
      };
    case 'on': {
      const want = dayNumber(due.date);
      return (row) => day(row) === want;
    }
  }
}

/**
 * A relation of a base to itself (the parent of sub-items) is not set to the row or a row under it: that would
 * make a loop, which the parent picker never offers (review 9, R9-6; review 4, NEW-8). `parents` — every row's
 * first link through the field.
 */
export function checkNoLoop(
  field: FieldSchema,
  rowId: string,
  linked: readonly string[],
  parents: ReadonlyMap<string, string | null>,
): void {
  const below = descendantsOf(rowId, parents);
  const loop = linked.find((id) => id === rowId || below.has(id));
  if (loop === undefined) return;
  throw bad(
    field,
    loop === rowId
      ? 'a row cannot be linked to itself here'
      : `${loop} is under this row through ${fieldName(field)}; linking it would make a loop`,
  );
}

/** Where a task is: cancelled (a "Done" option marked as a cancellation), done, or open. */
export function taskState(status: FieldSchema, raw: unknown): 'cancelled' | 'done' | 'open' {
  const now = statusOption(status.options, raw);
  if (!now || groupOf(now) !== 'done') return 'open';
  return now.kind === 'cancelled' ? 'cancelled' : 'done';
}

/** Whether `text` is in the title or in a shown value of a row (any case). */
export function textMatch(row: RowAccess, fields: readonly FieldSchema[], text: string): boolean {
  const want = foldSearchText(text);
  if (foldSearchText(row.title).includes(want)) return true;
  return fields.some((f) =>
    asList(row.value(f)).some((v) =>
      foldSearchText(v && typeof v === 'object' ? (v as Linked).title : plainText(v)).includes(want),
    ),
  );
}

/** Rows in the tracker's order: due date first (none last), then priority, then title in natural order. */
export function sortRows<R extends RowAccess>(rows: readonly R[], roles: TrackerRoles): R[] {
  const dueOf = (row: R) => {
    const d = roles.due ? parseCivil(row.value(roles.due)) : null;
    return d ? dayNumber(d) * 1440 + (d.hour ?? 0) * 60 + (d.minute ?? 0) : Infinity;
  };
  const rankOf = (row: R) => priorityRank(roles.priority ? parsePriority(row.value(roles.priority)) : null);
  return rows
    .map((row) => ({ row, due: dueOf(row), rank: rankOf(row) }))
    .sort(
      (a, b) =>
        (a.due === b.due ? 0 : a.due < b.due ? -1 : 1) ||
        a.rank - b.rank ||
        collator.compare(a.row.title, b.row.title),
    )
    .map(({ row }) => row);
}

// ---------- structure: fields, pages, templates (G25) ----------

/**
 * The property key a new field named `name` gets, by the rule of the field menu's «+» (Db.createProp): the characters
 * a key cannot hold become spaces; a key taken (`taken` — `note.<key>` props) or one the module writes itself
 * (`SERVICE_KEYS`) takes «name 2», «name 3»…
 */
export function freeKey(name: string, taken: ReadonlySet<string>): string {
  const own = keyName(name);
  if (!own) throw new CliError('bad-query', `"${name}" has no letters a property name can hold`);
  let key = own;
  for (let n = 2; taken.has(`note.${key}`) || SERVICE_KEYS.has(key); n++) key = `${own} ${n}`;
  return key;
}

/**
 * The options of a field after the agent's `specs`: options already there keep their place and color unless a spec
 * gives another; new ones go at the end with the color the picker gives a new option (`nextColor`). A status option
 * keeps or takes its group: given, else as its name means (core/bases/status.ts `toStatusOptions`).
 */
export function optionList(
  specs: readonly OptionSpec[],
  existing: readonly SelectOption[] | undefined,
  status: boolean,
): SelectOption[] {
  const out = (existing ?? []).map((o) => ({ ...o }));
  for (const spec of specs) {
    const at = out.findIndex((o) => fold(o.name) === fold(spec.name));
    if (at >= 0) {
      const o = out[at]!;
      if (spec.color) o.color = spec.color;
      if (spec.group) o.group = spec.group;
      continue;
    }
    const o: SelectOption = { name: spec.name, color: spec.color ?? nextColor(out, spec.name) };
    if (spec.group) o.group = spec.group;
    out.push(o);
  }
  if (out.length > OPTIONS_LIMIT)
    throw new CliError('too-many', `${out.length} options, at most ${OPTIONS_LIMIT}`);
  return status ? toStatusOptions(out) : out;
}

/** What `specField` needs found in the vault: the related base's id, a rollup's properties. */
export interface SpecLinks {
  target?: string;
  rollup?: { relation: string; prop: string };
}

/**
 * The field a spec describes, under property `prop`, as the field menu leaves it: a text field given its type
 * (`retypedField`), options, the related base, the rollup, the number format and the default. «People» is a
 * multi-select marked as people (the vault's people are its options).
 */
export function specField(spec: FieldSpec, prop: string, links: SpecLinks = {}): FieldSchema {
  const type = spec.type === 'people' ? 'multi' : spec.type === 'mark' ? 'select' : spec.type;
  const options = spec.options ? optionList(spec.options, undefined, type === 'status') : undefined;
  const field = retypedField(
    { id: '', prop, type: 'text' },
    type,
    type === 'status' ? toStatusOptions(options) : options,
    [],
  );
  if (spec.type === 'people') {
    field.people = true;
    delete field.options;
  }
  if (type === 'status') field.showLabel = true;
  if (type === 'relation') {
    if (!links.target) throw new CliError('no-base', `${spec.name}: the related base`);
    field.target = links.target;
    if (spec.one) field.limit = 'one';
  }
  if (type === 'rollup' && spec.rollup && links.rollup) {
    field.rollup = { relation: links.rollup.relation, prop: links.rollup.prop, fn: spec.rollup.fn };
    if (spec.rollup.fn === 'percentGroup') field.rollup.group = 'done';
  }
  if (spec.format) field.format = spec.format;
  if (spec.default !== undefined) field.default = optionDefault(field, spec.default);
  return field;
}

/** A default of a select-like field by the option's stored name (the agent may give it in any case). */
export function optionDefault(field: FieldSchema, value: string | string[]): string | string[] {
  if (!field.options) return value;
  const name = (v: string) => {
    const found = field.options!.find((o) => fold(o.name) === fold(v));
    if (!found) throw bad(field, `default "${v}" is not an option; options: ${optionNames(field)}`);
    return found.name;
  };
  return Array.isArray(value) ? value.map(name) : name(value);
}

/** A page of the section the agent names: by id, else by title (any case); two of one title give `ambiguous`. */
export function findPage<P extends { id: string; title: string }>(pages: readonly P[], ref: string): P {
  const byId = pages.find((p) => p.id === ref);
  if (byId) return byId;
  const named = pages.filter((p) => fold(p.title) === fold(ref));
  if (named.length === 1) return named[0]!;
  if (named.length > 1)
    throw new CliError('ambiguous', `${ref}: ${named.map((p) => p.id).join(', ')}; use page=<id>`);
  throw new CliError('not-found', `page ${ref}`);
}

/** A row template of a base by id, else by name (any case). */
export function findTemplate<T extends { id: string; name: string }>(
  templates: readonly T[],
  ref: string,
): T {
  const byId = templates.find((x) => x.id === ref);
  if (byId) return byId;
  const named = templates.filter((x) => fold(x.name) === fold(ref));
  if (named.length === 1) return named[0]!;
  if (named.length > 1)
    throw new CliError('ambiguous', `${ref}: ${named.map((x) => x.id).join(', ')}; use template=<id>`);
  throw new CliError(
    'not-found',
    `template ${ref}; templates: ${templates.map((x) => x.name || x.id).join(', ') || 'none'}`,
  );
}

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** A template's schedule as the agent reads it and writes it back: the rule, the first and last day, the time. */
export function scheduleInfo(s: Schedule, now: CivilDate): Record<string, unknown> {
  const next = nextOccurrence(s, now);
  return {
    repeat: repeatText(s.cadence),
    from: civilText(s.from),
    ...(s.at !== undefined ? { at: hhmm(s.at) } : {}),
    ...(s.until ? { until: civilText(s.until) } : {}),
    next: next ? civilText(next) : null,
  };
}

/**
 * The fields the tracker's commands work by (core/bases/roles.ts): the status, the due date, the assignee, the owner's
 * attention, the priority. In a base made from a tracker template they keep their type and name and are not deleted
 * (review of G25): `buba:task-take` and `buba:task-done` would answer `not-tracker` without them.
 */
export function trackerField(fields: readonly FieldSchema[], field: FieldSchema): boolean {
  const roles = trackerRoles(fields);
  return [roles.status, roles.due, roles.assignee, roles.attention, roles.priority].some(
    (f) => !!f && f.id === field.id,
  );
}
