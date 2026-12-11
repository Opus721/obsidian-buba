//                                                                                                                      
// name, a row by id, number or title, and the rows of `rows` — the filters of `buba:rows` (`rowFilter`, reused, not
// copied) and the new ones: parent, project, label, the whole title, «changed after» and «status not changed since» by
// the base's history; in the tracker's order, with a limit and a place to go on from. A row's version `rev` is worked
// out here too. No `obsidian` import.
import type { BaseInfo } from '../base.ts';
import { knownTime } from '../created.ts';
import { civilToday } from '../dates.ts';
import type { FieldSchema } from '../fields.ts';
import type { OrderedLine } from '../log/fold.ts';
import { foldNumbers, NUMBER_KEY, parseNumberText, rowOfNumber } from '../log/numbers.ts';
import { dueDateField, trackerRoles } from '../roles.ts';
import { EDITED_KEY } from '../row.ts';
import { cleanTag } from '../tags.ts';
import { asList, plainText } from '../values.ts';
import { historyEntries, type HistoryEntry } from '../log/history.ts';
import { foldSearchText } from '../base-pick.ts';
import { stableJson } from '../../link/canonical.ts';
import { fromB64u, sha256Hex, toB64u, utf8 } from '../../link/sign.ts';
import { CliError } from '../../cli/answer.ts';
import {
  fieldName,
  findBase,
  findRow,
  rowFilter,
  sortRows,
  textMatch,
  type RowAccess,
  type RowsOf,
} from '../../cli/base-values.ts';
import { checkBase, checkRow, parseRows, type RowsQuery } from '../../cli/bases.ts';
import type { Params } from '../../cli/input.ts';
import { asRefusal, refuse } from './errors.ts';
import type { BasesInput, OpsInput, RowInput, RowsInput } from './types.ts';
import { seenBases, type OpsWorld, type WorldRow } from './world.ts';

/** A row as one call holds it: its base, its id and title. */
export interface RowAt {
  baseId: string;
  id: string;
  title: string;
}

const fold = (s: string) => s.trim().toLocaleLowerCase();

/**
 * What one call sees of the world, each read once: the bases (only the open ones in the service), their rows, the
 * lines of their logs. A row or a base outside it is not found, its title is never said.
 */
export class Seen {
  readonly world: OpsWorld;
  readonly bases: readonly BaseInfo[];
  readonly #ids: ReadonlySet<string>;
  readonly #rows = new Map<string, readonly WorldRow[]>();
  readonly #byId = new Map<string, Map<string, WorldRow>>();
  readonly #direct = new Map<string, Map<string, WorldRow | null>>();
  readonly #lines = new Map<string, Promise<readonly OrderedLine[]>>();
  readonly #byRow = new Map<string, Promise<Map<string, OrderedLine[]>>>();
  readonly #entries = new Map<string, Map<string, readonly HistoryEntry[]>>();

  constructor(world: OpsWorld) {
    this.world = world;
    this.bases = seenBases(world);
    this.#ids = new Set(this.bases.map((b) => b.id));
  }

  sees(baseId: string): boolean {
    return this.#ids.has(baseId);
  }

  base(baseId: string): BaseInfo | undefined {
    return this.sees(baseId) ? this.bases.find((b) => b.id === baseId) : undefined;
  }

  fields(baseId: string): readonly FieldSchema[] {
    return this.sees(baseId) ? this.world.fields(baseId) : [];
  }

  rows(baseId: string): readonly WorldRow[] {
    if (!this.sees(baseId)) return [];
    let rows = this.#rows.get(baseId);
    if (!rows) {
      const current = this.world.rows(baseId);
      const direct = this.#direct.get(baseId);
      if (!direct?.size) rows = current;
      else {
        const included = new Set<string>();
        const kept: WorldRow[] = [];
        for (const row of current) {
          const firstOccurrence = !included.has(row.id);
          included.add(row.id);
          const first =
            direct.has(row.id) && (firstOccurrence || direct.get(row.id) === null) ? direct.get(row.id) : row;
          if (first) kept.push(first);
        }
        for (const [id, row] of direct) if (row && !included.has(id)) kept.push(row);
        rows = kept;
      }
      this.#rows.set(baseId, rows);
    }
    return rows;
  }

  /** A known ID uses the world's index; an already materialized row list keeps its call-local snapshot. */
  row(baseId: string, rowId: string): RowAt | null {
    if (!this.sees(baseId)) return null;
    let byId = this.#byId.get(baseId);
    if (!byId && !this.#rows.has(baseId) && this.world.rowById) {
      let known = this.#direct.get(baseId);
      if (!known) {
        known = new Map<string, WorldRow | null>();
        this.#direct.set(baseId, known);
      }
      if (!known.has(rowId)) {
        const found = this.world.rowById(baseId, rowId);
        known.set(rowId, found?.id === rowId ? { id: found.id, title: found.title } : null);
      }
      const row = known.get(rowId);
      return row ? { baseId, id: row.id, title: row.title } : null;
    }
    if (!byId) {
      byId = new Map();
      for (const r of this.rows(baseId)) if (!byId.has(r.id)) byId.set(r.id, r);
      this.#byId.set(baseId, byId);
    }
    const row = byId.get(rowId);
    return row ? { baseId, id: row.id, title: row.title } : null;
  }

  /** Rows of a base for the values that name them (`storedValue`, `rowFilter`): none of a base not seen. */
  readonly rowsOf: RowsOf = (baseId) => this.rows(baseId);

  /** The lines of a base's log; none — a base not seen. */
  lines(baseId: string): Promise<readonly OrderedLine[]> {
    if (!this.sees(baseId)) return Promise.resolve([]);
    let lines = this.#lines.get(baseId);
    if (!lines) this.#lines.set(baseId, (lines = this.world.lines(baseId)));
    return lines;
  }

  /** The lines of one row of a base, in the log's order; none — a base not seen. */
  async linesOf(baseId: string, rowId: string): Promise<readonly OrderedLine[]> {
    if (this.world.rowLines) return this.sees(baseId) ? this.world.rowLines(baseId, rowId) : [];
    return (await this.rowLines(baseId)).get(rowId) ?? [];
  }

  /** The lines of a base's log about numbers (all of them where the world does not keep those apart). */
  numberLines(baseId: string): Promise<readonly OrderedLine[]> {
    if (this.world.numberLines)
      return Promise.resolve(this.sees(baseId) ? this.world.numberLines(baseId) : []);
    return this.lines(baseId);
  }

  /** The lines of a base's log by row, in the log's order. */
  rowLines(baseId: string): Promise<Map<string, OrderedLine[]>> {
    let map = this.#byRow.get(baseId);
    if (!map)
      this.#byRow.set(
        baseId,
        (map = this.lines(baseId).then((lines) => {
          const out = new Map<string, OrderedLine[]>();
          for (const l of lines) {
            if (!('row' in l.line)) continue;
            const list = out.get(l.line.row) ?? [];
            list.push(l);
            out.set(l.line.row, list);
          }
          return out;
        })),
      );
    return map;
  }

  /**
   * The history of a row as a person reads it (`historyEntries`): the same change seen in the file by several devices
   * is one, a change seen in the file that an authored line explains is none. What `rev` and «status not changed
   * since» read, so they count what the history shows.
   */
  async entries(baseId: string, rowId: string): Promise<readonly HistoryEntry[]> {
    const lines = await this.linesOf(baseId, rowId);
    let byRow = this.#entries.get(baseId);
    if (!byRow) this.#entries.set(baseId, (byRow = new Map<string, readonly HistoryEntry[]>()));
    let entries = byRow.get(rowId);
    if (!entries) byRow.set(rowId, (entries = historyEntries(lines)));
    return entries;
  }
}

/** The base the agent names, among the bases seen: its id, its name, a tracker word. */
export function seenBase(seen: Seen, ref: string): BaseInfo {
  return findBase(seen.bases, ref);
}

/** The «ID» field of a base: its rows' numbers. */
export const uidField = (fields: readonly FieldSchema[]): FieldSchema | undefined =>
  fields.find((f) => f.type === 'uid');

/* 
                                                                                                                     
                                                                                                                    
                                                                                                                 
 */
export async function rowByNumber(seen: Seen, text: string): Promise<RowAt | null> {
  const wanted = parseNumberText(text);
  if (!wanted) return null;
  const bases = seen.bases
    .map((b) => ({ baseId: b.id, field: uidField(seen.fields(b.id)) }))
    .filter(
      ({ field }) => field && (field.prefix === wanted.prefix || field.prefixPast?.includes(wanted.prefix)),
    )
    .sort((a, b) => Number(b.field!.prefix === wanted.prefix) - Number(a.field!.prefix === wanted.prefix));
  for (const { baseId } of bases) {
    const rowId = rowOfNumber(foldNumbers(await seen.numberLines(baseId)), wanted.n);
    if (!rowId) continue;
    for (const at of [baseId, ...seen.bases.map((b) => b.id).filter((id) => id !== baseId)]) {
      const row = seen.row(at, rowId);
      if (row) return row;
    }
  }
  for (const { baseId } of bases) {
    const row = seen.rows(baseId).find((r) => seen.world.frontmatter(baseId, r.id)[NUMBER_KEY] === wanted.n);
    if (row) return { baseId, id: row.id, title: row.title };
  }
  return null;
}

/**
 * The row the agent names: by its number in `base` or every base seen, by id, by title (two of one title give
 * `ambiguous` with their ids). A row of a base not seen is not found.
 */
export async function seenRow(seen: Seen, input: RowInput): Promise<RowAt> {
  const bases = input.base ? [seenBase(seen, input.base)] : seen.bases;
  const ref = input.row;
  if ('title' in ref && parseNumberText(ref.title)) {
    const row = await rowByNumber(seen, ref.title);
    if (row && bases.some((b) => b.id === row.baseId)) return row;
  }
  if ('id' in ref) {
    for (const base of bases) {
      const row = seen.row(base.id, ref.id);
      if (row) return row;
    }
    throw new CliError('no-row', ref.id);
  }
  return findRow(
    bases.flatMap((b) => seen.rows(b.id).map((r) => ({ baseId: b.id, id: r.id, title: r.title }))),
    ref,
  );
}

/* 
                                                                                                                    
                                                                                                                     
                                                                                     
 */
export async function revOf(seen: Seen, base: BaseInfo, rowId: string): Promise<string | null> {
  let latest: number | null = null;
  if (base.history === true)
    for (const { line } of await seen.entries(base.id, rowId)) {
      if (!line.op.startsWith('row.')) continue;
      const ms = Date.parse(line.at);
      if (!Number.isNaN(ms) && (latest === null || ms > latest)) latest = ms;
    }
  const edited = knownTime(seen.world.frontmatter(base.id, rowId)[EDITED_KEY]);
  if (edited !== null && (latest === null || edited > latest)) latest = edited;
  return latest === null ? null : new Date(latest).toISOString();
}

// ---------- input ----------

const ROWS_KEYS = [
  'base',
  'text',
  'where',
  'status',
  'assignee',
  'attention',
  'due',
  'parent',
  'project',
  'label',
  'title',
  'changedAfter',
  'statusSince',
  'limit',
  'cursor',
] as const;

/** An input with only the keys an operation takes: a typo must not silently drop a filter. */
export function onlyKeys(input: OpsInput, keys: readonly string[]): void {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw refuse('validation', 'the input is a JSON object');
  for (const key of Object.keys(input))
    if (!keys.includes(key)) throw refuse('validation', `no key "${key}"; keys: ${keys.join(', ')}`);
}

/** A text of the input as a command's flag gives it: `true` is a bare flag; a number of `limit` as its digits. */
export function flag(input: OpsInput, key: string): string | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  if (value === true || (typeof value === 'number' && Number.isFinite(value))) return String(value);
  throw refuse('validation', `"${key}" is text`);
}

/** A row named by a filter: text; `null` and `""` — rows with none. */
function rowRef(input: OpsInput, key: string): string | null | undefined {
  const value = input[key];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') throw refuse('validation', `"${key}" is a row: its id, number or title`);
  return value.trim() || null;
}

/** A moment of the input: `YYYY-MM-DD` (its local start for date filters, UTC for revisions) or an ISO time with its zone, as the log's time. */
export function moment(input: OpsInput, key: string): string | null {
  const text = flag(input, key)?.trim();
  if (!text) return null;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(text);
  const localDay = key === 'changedAfter' || key === 'statusSince';
  const ms = day ? Date.parse(`${text}T00:00:00${localDay ? '' : 'Z'}`) : zoned ? Date.parse(text) : NaN;
  if (Number.isNaN(ms)) throw refuse('validation', `${key} is YYYY-MM-DD or an ISO time with its zone`);
  return new Date(ms).toISOString();
}

// A page carries two note names and a query digest. The token remains one opaque CLI argument.
const CURSOR = /^\d{1,9}:[A-Za-z0-9_-]{1,4096}$/;
const restartCursor = () =>
  refuse('validation', 'cursor does not belong to this query or version; start again without cursor');

/** The input of `rows`: the command's filters read as `buba:rows` reads them, then the new ones. */
export function parseRowsInput(input: OpsInput): RowsInput {
  try {
    onlyKeys(input, ROWS_KEYS);
    const where = input.where;
    const params: Params = {
      base: flag(input, 'base'),
      text: flag(input, 'text'),
      where:
        where === undefined || where === null
          ? undefined
          : typeof where === 'string'
            ? where
            : typeof where === 'object' && !Array.isArray(where)
              ? JSON.stringify(where)
              : '[]',
      status: flag(input, 'status'),
      assignee: flag(input, 'assignee'),
      attention: flag(input, 'attention'),
      due: flag(input, 'due'),
      limit: flag(input, 'limit'),
    };
    const query = parseRows(params);
    const cursor = flag(input, 'cursor')?.trim() || null;
    if (cursor !== null && !CURSOR.test(cursor)) throw restartCursor();
    const out: RowsInput = {
      ...query,
      parent: rowRef(input, 'parent'),
      project: rowRef(input, 'project'),
      label: flag(input, 'label')?.trim() || null,
      title: flag(input, 'title')?.trim() || null,
      changedAfter: moment(input, 'changedAfter'),
      statusSince: moment(input, 'statusSince'),
      cursor,
    };
    if (
      out.base === null &&
      (out.parent !== undefined ||
        out.project !== undefined ||
        out.label !== null ||
        out.statusSince !== null)
    )
      throw refuse('validation', 'base is needed with parent, project, label or statusSince');
    return out;
  } catch (error) {
    throw asRefusal(error);
  }
}

/** The input of `row`: the row by id, number or title; the base it is in, if the agent names one. */
export function parseRowInput(input: OpsInput): RowInput {
  try {
    onlyKeys(input, ['row', 'base']);
    return { row: checkRow(flag(input, 'row')), base: checkBase(flag(input, 'base')) };
  } catch (error) {
    throw asRefusal(error);
  }
}

/** The input of `bases`: one base, or every base seen. */
export function parseBasesInput(input: OpsInput): BasesInput {
  onlyKeys(input, ['base']);
  return { base: checkBase(flag(input, 'base')) };
}

/** The input of `whoami`: nothing. */
export function parseWhoamiInput(input: OpsInput): void {
  onlyKeys(input, []);
}

// ---------- rows ----------

/** What the filters read of a row: its shown values (`Reading.access`). */
export type AccessOf = (row: RowAt) => RowAccess;

/** The rows `rows` gives: this page of them in order, how many match in all, where the next page starts. */
export interface FoundRows {
  rows: RowAt[];
  count: number;
  next: string | null;
}

const noFilter = (where: Record<string, unknown>): RowsQuery => ({
  base: null,
  text: null,
  where,
  status: null,
  assignee: null,
  attention: null,
  due: null,
  limit: 1,
});

/*                                                                                                                 */
export function partField(
  base: BaseInfo,
  fields: readonly FieldSchema[],
  part: string,
): FieldSchema | undefined {
  const id = base.role?.fields[part] ?? (part === 'parent' ? base.subitems : undefined);
  return id ? fields.find((f) => f.id === id) : undefined;
}

/**
 * The test of a relation filter (parent, project): the row it names among its base's rows — by number first, then as
 * `where=` finds a row by id or title; `null` — rows that link to none.
 */
async function relationTest(
  seen: Seen,
  base: BaseInfo,
  fields: readonly FieldSchema[],
  part: 'parent' | 'project',
  ref: string | null,
  today: ReturnType<typeof civilToday>,
): Promise<(row: RowAccess) => boolean> {
  const field = partField(base, fields, part);
  if (!field || field.type !== 'relation' || !field.target)
    throw new CliError('not-tracker', `the base has no ${part} field`);
  let want: string | null = ref;
  if (ref !== null && parseNumberText(ref)) {
    const row = await rowByNumber(seen, ref);
    if (row && row.baseId === field.target) want = row.id;
  }
  const query = noFilter({ [fieldName(field)]: want });
  return rowFilter(query, fields, trackerRoles(fields), today, seen.rowsOf);
}

/**
 * The test of `label`: an option of a select or a multi-select (not a person, not the assignee or the owner's
 * attention, which have filters of their own) or a tag of a tags field. A word no such field has is refused with the
 * options, as `where=` refuses an option that is not there.
 */
function labelTest(fields: readonly FieldSchema[], label: string): (row: RowAccess) => boolean {
  const roles = trackerRoles(fields);
  const own = new Set([roles.assignee?.id, roles.attention?.id, roles.status?.id]);
  const menus = fields.filter(
    (f) => (f.type === 'select' || f.type === 'multi') && !f.people && !own.has(f.id),
  );
  const tags = fields.filter((f) => f.type === 'tags');
  const want = fold(label);
  const tag = fold(cleanTag(label) ?? label);
  const named = menus.filter((f) => f.options?.some((o) => fold(o.name) === want));
  if (!named.length && !tags.length)
    throw new CliError(
      'bad-value',
      `label "${label}" is no option here; options: ${[...new Set(menus.flatMap((f) => (f.options ?? []).map((o) => o.name)))].join(', ') || 'none'}`,
    );
  return (row) =>
    named.some((f) => asList(row.value(f)).some((v) => fold(plainText(v)) === want)) ||
    tags.some((f) => asList(row.value(f)).some((v) => fold(plainText(v)) === tag));
}

/**
 * When the status of a row last changed by the base's history (`historyEntries`: a change another device saw in the
 * file later is the same change, not a new one): its latest change of the status field, else its making (a row made
 * with its status); `null` — no line about it, its status as it was when the history began.
 */
function statusTime(entries: readonly HistoryEntry[], statusId: string): string | null {
  let at: string | null = null;
  for (const { line } of entries)
    if ((line.op === 'row.set' && line.f === statusId) || line.op === 'row.new')
      if (at === null || line.at > at) at = line.at;
  return at;
}

/**
 * The rows of `rows` in the tracker's order (due date, priority, title), base by base: every filter given narrows
 * them. `text` also looks in the page text of the rows the other filters left, read only for them.
 */
export async function findRows(seen: Seen, query: RowsInput, access: AccessOf): Promise<FoundRows> {
  try {
    const bases = query.base ? [seenBase(seen, query.base)] : seen.bases;
    const scope = () =>
      rowsScope(
        query,
        bases.map((b) => b.id),
      );
    const previous = query.cursor ? readCursor(query.cursor, await scope()) : null;
    const today = civilToday(new Date(seen.world.now()));
    const found: RowAt[] = [];
    for (const base of bases) {
      const fields = seen.fields(base.id);
      const roles = trackerRoles(fields);
      if (query.due)
        roles.due = dueDateField(fields, {
          roleId: base.role?.fields.due,
          dateProp: roles.repeat?.dateField,
          fallback: !!base.template,
        });
      const tests: ((row: RowAccess) => boolean)[] = [rowFilter(query, fields, roles, today, seen.rowsOf)];
      if (query.parent !== undefined)
        tests.push(await relationTest(seen, base, fields, 'parent', query.parent, today));
      if (query.project !== undefined)
        tests.push(await relationTest(seen, base, fields, 'project', query.project, today));
      if (query.label !== null) tests.push(labelTest(fields, query.label));
      if (query.title !== null) {
        const title = foldSearchText(query.title);
        tests.push((row) => foldSearchText(row.title) === title);
      }
      let statusId: string | null = null;
      if (query.statusSince !== null) {
        if (base.history !== true)
          throw refuse('validation', `the base «${base.name}» keeps no history: statusSince reads it`);
        const status = partField(base, fields, 'status') ?? roles.status;
        if (!status) throw new CliError('not-tracker', 'the base has no status field');
        statusId = status.id;
      }
      const here: (RowAccess & { at: RowAt })[] = [];
      for (const r of seen.rows(base.id)) {
        const at: RowAt = { baseId: base.id, id: r.id, title: r.title };
        const row = access(at);
        if (!tests.every((test) => test(row))) continue;
        if (query.changedAfter !== null) {
          const rev = await revOf(seen, base, r.id);
          if (rev === null || rev <= query.changedAfter) continue;
        }
        if (statusId !== null) {
          const changed = statusTime(await seen.entries(base.id, r.id), statusId);
          if (changed !== null && changed > query.statusSince!) continue;
        }
        if (query.text && !textMatch(row, fields, query.text)) {
          const body = (await seen.world.text(base.id, r.id)).body ?? '';
          if (!foldSearchText(body).includes(foldSearchText(query.text))) continue;
        }
        here.push({ ...row, at });
      }
      found.push(...sortRows(here, roles).map((r) => r.at));
    }
    const start = cursorStart(found, previous);
    const rows = found.slice(start, start + query.limit);
    const end = start + rows.length;
    const next =
      end < found.length ? cursorText(end, rows.at(-1)!, previous?.scope ?? (await scope())) : null;
    return { rows, count: found.length, next };
  } catch (error) {
    throw asRefusal(error);
  }
}

// The scope excludes the page size. The same query may request fewer rows on the next page.
function rowsScope(query: RowsInput, baseIds: string[]): Promise<string> {
  const { cursor, limit, ...filters } = query;
  const where = Object.entries(query.where)
    .map(([name, value]) => {
      const any = Array.isArray(value) ? value : [value];
      return stableJson([fold(name), [...new Set(any.map(stableJson))].sort()]);
    })
    .sort();
  return sha256Hex(
    stableJson({
      ...filters,
      base: query.base ? baseIds[0] : null,
      baseIds,
      where,
      text: query.text && foldSearchText(query.text),
      title: query.title && foldSearchText(query.title),
      label: query.label && fold(query.label),
    }),
  );
}

interface PageCursor {
  end: number;
  scope: string;
  baseId: string;
  id: string;
}

function cursorText(end: number, last: RowAt, scope: string): string {
  return `${end}:${toB64u(utf8(JSON.stringify([2, scope, last.baseId, last.id])))}`;
}

function readCursor(cursor: string, scope: string): PageCursor {
  const [position, encoded] = cursor.split(':');
  const bytes = fromB64u(encoded ?? '');
  if (!bytes) throw restartCursor();
  try {
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (
      Array.isArray(data) &&
      data.length === 4 &&
      data[0] === 2 &&
      data[1] === scope &&
      typeof data[2] === 'string' &&
      typeof data[3] === 'string'
    )
      return { end: Number(position), scope, baseId: data[2], id: data[3] };
  } catch {
    // An old cursor encodes only a raw row id. It cannot identify the query or distinguish namesakes.
  }
  throw restartCursor();
}

/** Continue after the same row even if new rows precede it or another base has a row of the same id. */
function cursorStart(found: readonly RowAt[], cursor: PageCursor | null): number {
  if (!cursor) return 0;
  const same = (r: RowAt | undefined) => r?.baseId === cursor.baseId && r.id === cursor.id;
  if (same(found[cursor.end - 1])) return cursor.end;
  const index = found.findIndex(same);
  if (index < 0)
    throw refuse(
      'validation',
      'the previous page no longer ends at a matching row; start again without cursor',
    );
  return index + 1;
}
