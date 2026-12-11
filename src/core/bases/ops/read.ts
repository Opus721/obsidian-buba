//                                                                                                                   
// both give (`OpsWorld`). A value is shown as `buba:*` shows it (`shownValue`), a row has the shape `buba:row` has had:
// number, blockers with their status, values, history, text, discussion — and now the place a comment on the margin is
// written to (P7), the acceptance, the version `rev` and the text's fingerprint. No answer carries a file path; in the
// service nothing of a base not open to agents is said, not even the title of a row a link leads to. Answers are in
//                                                                 
import { roleKind } from '../base-role.ts';
import type { BaseInfo } from '../base.ts';
import { isStampType, noteKey, TITLE_PROP, type FieldSchema } from '../fields.ts';
import { isId } from '../ids.ts';
import { acceptance, historyEntries, type HistoryEntry } from '../log/history.ts';
import { commentSourceForRead } from '../../storage/comment-source.ts';
import { QUOTE_MAX } from '../../storage/journal.ts';
import { TITLE_FIELD as TITLE_FIELD_ID, type LogLine, type LogValue } from '../log/line.ts';
import { NUMBER_KEY, numberText } from '../log/numbers.ts';
import { ribbonValue } from '../log/ribbon.ts';
import { parseLink } from '../links.ts';
import { computeRollup, doneField, rollupRows, rowIsDone } from '../rollup.ts';
import { trackerRoles } from '../roles.ts';
import { stampValue } from '../stamps.ts';
import { groupOf, parsePriority, statusOption } from '../status.ts';
import { asList, isEmpty } from '../values.ts';
import { fieldInfo, fieldName, shownValue, TITLE_FIELD, type RowAccess } from '../../cli/base-values.ts';
import { asRefusal, refuse } from './errors.ts';
import {
  findRows,
  parseBasesInput,
  parseRowInput,
  parseRowsInput,
  parseWhoamiInput,
  revOf,
  seenBase,
  seenRow,
  Seen,
  uidField,
  type RowAt,
} from './find.ts';
import type {
  BlockerOut,
  CommentOut,
  HistoryOut,
  LinkedOut,
  OpName,
  OpsAnswer,
  OpsCaller,
  OpsInput,
  RowsInput,
} from './types.ts';
import { agentsOpen, type OpsWorld } from './world.ts';
import { MilestoneReading } from './milestone-read.ts';

/** How many lines of a row's history `row` gives, the newest. */
export const HISTORY_SHOWN = 30;

/** The name of an agent that named no role, as the commands sign it. */
const AGENT = 'Agent';

/** A clipped value of links in the history: only that it was cut, no text of it (`Reading.logValue`). */
export const CLIPPED = '…';

const lastPart = (text: string): string => text.split('/').pop() ?? text;

/** The field of a base by its property, as the store finds it: the oldest of the fields not archived. */
function byProp(fields: readonly FieldSchema[], prop: string): FieldSchema | undefined {
  let found: FieldSchema | undefined;
  for (const f of fields) if (!f.archived && f.prop === prop && (!found || f.id < found.id)) found = f;
  return found;
}

/**
 * One call's reading of the world: links, the other side of relations and rollups, each worked out once — what the
 * commands' own reading did on the vault (`src/cli/bases-run.ts`), on any world.
 */
export class Reading {
  readonly seen: Seen;
  readonly milestones: MilestoneReading;
  /** Reverse relation field id → row id → the rows that link to it. */
  readonly #reverse = new Map<string, Map<string, RowAt[]>>();

  constructor(seen: Seen) {
    this.seen = seen;
    this.milestones = new MilestoneReading(seen);
  }

  get #world(): OpsWorld {
    return this.seen.world;
  }

  /**
   * Where a link of a row's value leads, as the agent reads it: a row seen by its id and title; a row of a base not
   * seen, or one the service does not know, by its id alone; another note by its name — with its path only when the
   * world gives one (the computer's commands, as `buba:*` answered before); the service never does.
   */
  linked(link: string, from: RowAt): LinkedOut {
    const target = this.#world.resolve(link, { baseId: from.baseId, rowId: from.id });
    if (target && 'rowId' in target) {
      const row = this.seen.row(target.baseId, target.rowId);
      return row ? { id: row.id, title: row.title } : { title: target.rowId };
    }
    if (target) return { title: lastPart(target.note), ...(target.path ? { path: target.path } : {}) };
    const parsed = parseLink(link);
    const path = parsed?.path ?? link.trim();
    // A link to a row the world does not know: its label may be a title the owner did not open to agents.
    if (isId(path) || this.#world.kind === 'service') return { title: lastPart(path) };
    return { title: lastPart(parsed?.label ?? path) };
  }

  /** The row a link leads to, when it is a row seen. */
  #row(link: unknown, from: RowAt): RowAt | null {
    if (typeof link !== 'string') return null;
    const target = this.#world.resolve(link, { baseId: from.baseId, rowId: from.id });
    return target && 'rowId' in target ? this.seen.row(target.baseId, target.rowId) : null;
  }

  /** Rows of the other base whose forward field links to `row` (the field's values are never stored). */
  reverse(field: FieldSchema, row: RowAt): RowAt[] {
    let map = this.#reverse.get(field.id);
    if (!map) {
      map = new Map<string, RowAt[]>();
      this.#reverse.set(field.id, map);
      const fwd =
        field.target && field.reverseOf
          ? this.seen.fields(field.target).find((f) => f.id === field.reverseOf)
          : undefined;
      const key = fwd ? noteKey(fwd.prop) : null;
      if (field.target && key)
        for (const r of this.seen.rows(field.target)) {
          const src: RowAt = { baseId: field.target, id: r.id, title: r.title };
          for (const v of asList(this.#world.frontmatter(field.target, r.id)[key])) {
            const dest = this.#row(v, src);
            if (!dest) continue;
            const list = map.get(dest.id) ?? [];
            if (!list.some((x) => x.id === src.id)) list.push(src);
            map.set(dest.id, list);
          }
        }
    }
    return map.get(row.id) ?? [];
  }

  /** The rows a relation field of a row leads to: its links, or for the other side the rows linking here. */
  related(row: RowAt, field: FieldSchema): RowAt[] {
    if (field.reverseOf) return this.reverse(field, row);
    const key = noteKey(field.prop);
    if (!key) return [];
    return asList(this.#world.frontmatter(row.baseId, row.id)[key])
      .map((v) => this.#row(v, row))
      .filter((r): r is RowAt => !!r);
  }

  /** A rollup as the agent reads it: a number (a percent as a share of 1), a date, or the values listed. */
  rollup(row: RowAt, field: FieldSchema): unknown {
    const cfg = field.rollup;
    const relation = cfg ? byProp(this.seen.fields(row.baseId), cfg.relation) : undefined;
    if (!cfg || !relation?.target) return null;
    const target = relation.target;
    const targetFields = this.seen.fields(target);
    const prop = cfg.prop === TITLE_PROP ? TITLE_FIELD : byProp(targetFields, cfg.prop);
    const key = noteKey(cfg.prop);
    // Only the open rows (G23), by the same rule as the view: the first status field of the related base.
    const status = doneField(targetFields);
    const fm = (r: RowAt) => this.#world.frontmatter(r.baseId, r.id);
    const rows = rollupRows(this.related(row, relation), field.openOnly, (r) => rowIsDone(status, fm(r)));
    // «Created», «Last edited» of the related rows as the view reads them (G02): not the bare stamp.
    const stamp = isStampType(prop?.type) ? prop.type : null;
    const values = rows.map((r) =>
      cfg.prop === TITLE_PROP
        ? r.title
        : stamp
          ? stampValue(stamp, fm(r), r.id)
          : key
            ? fm(r)[key]
            : undefined,
    );
    const out = computeRollup(cfg.fn, values, { group: cfg.group, options: prop?.options, only: cfg.only });
    if (out.kind === 'none') return null;
    if (out.kind === 'number') return out.percent ? Math.round(out.value * 1000) / 1000 : out.value;
    if (out.kind === 'date') return out.value;
    const source = rows[0] ?? row;
    return prop ? shownValue(prop, out.values, (link) => this.linked(link, source)) : out.values;
  }

  /** What the filters and the answer read of a row: shown values, each worked out once. */
  access(row: RowAt): RowAccess {
    const shown = new Map<FieldSchema, unknown>();
    const fm = this.#world.frontmatter(row.baseId, row.id);
    return {
      title: row.title,
      value: (field) => {
        if (field === TITLE_FIELD) return row.title;
        if (shown.has(field)) return shown.get(field);
        let value: unknown;
        if (field.type === 'rollup')
          value =
            this.milestones.semantic(row.baseId, field) && !this.milestones.usable(row, field)
              ? null
              : this.rollup(row, field);
        else if (this.milestones.semantic(row.baseId, field)) value = this.milestones.value(row, field);
        // «Created», «Last edited» (G22): as the view shows them.
        else if (isStampType(field.type)) value = stampValue(field.type, fm, row.id);
        else if (field.type === 'relation' && field.reverseOf) {
          const rows = this.reverse(field, row).map((r) => ({ id: r.id, title: r.title }));
          value = rows.length ? rows : null;
        } else {
          const key = noteKey(field.prop);
          value = key ? shownValue(field, fm[key], (link) => this.linked(link, row)) : null;
        }
        shown.set(field, value);
        return value;
      },
    };
  }

  /** The number of a row as it is said, `DEV-12`; `null` — its base has no «ID» or the row no number yet. */
  number(row: RowAt): string | null {
    const field = uidField(this.seen.fields(row.baseId));
    const n = field ? this.#world.frontmatter(row.baseId, row.id)[NUMBER_KEY] : undefined;
    if (!field || typeof n !== 'number' || !Number.isSafeInteger(n)) return null;
    return field.prefix ? numberText(field.prefix, n) : String(n);
  }

  /* 
                                                                                                                      
                                                                                   
   */
  blockers(row: RowAt): { blocked?: boolean; blockedBy?: BlockerOut[] } {
    const info = this.seen.base(row.baseId);
    const id = info?.role && info.template === 'tasks' ? info.role.fields.blockedBy : undefined;
    const field = id ? this.seen.fields(row.baseId).find((f) => f.id === id) : undefined;
    if (!field) return {};
    const rows = this.related(row, field);
    if (!rows.length) return {};
    const blockers = rows.map((r) => {
      const status = trackerRoles(this.seen.fields(r.baseId)).status;
      const key = status ? noteKey(status.prop) : null;
      const option =
        status && key
          ? statusOption(status.options, this.#world.frontmatter(r.baseId, r.id)[key])
          : undefined;
      const number = this.number(r);
      return {
        id: r.id,
        ...(number ? { number } : {}),
        title: r.title,
        status: option?.name ?? null,
        done: !!option && groupOf(option) === 'done',
      };
    });
    return { blocked: blockers.some((b) => !b.done), blockedBy: blockers };
  }

  /** A value of the log as the agent reads it: as the ribbon says it, without the interface's words. */
  logValue(v: LogValue, field: FieldSchema | undefined, from: RowAt, fieldId = field?.id): string {
    if (fieldId && this.milestones.semantic(from.baseId, fieldId)) {
      if (v === null) return '—';
      if (!field?.target || !this.seen.sees(field.target)) return CLIPPED;
      return (
        (Array.isArray(v) ? v : [v])
          .map((value) => {
            if (typeof value !== 'string' || !parseLink(value)) return CLIPPED;
            const found = this.#world.resolve(value, { baseId: from.baseId, rowId: from.id });
            return found && 'rowId' in found && found.baseId === field.target
              ? (this.seen.row(found.baseId, found.rowId)?.title ?? CLIPPED)
              : CLIPPED;
          })
          .join(', ') || '—'
      );
    }
    if (v === null) return '—';
    if (typeof v === 'boolean') return String(v);
    if (field?.type === 'priority' && (typeof v === 'string' || typeof v === 'number'))
      return parsePriority(v) ?? String(v);
    if (typeof v === 'string' && parseLink(v)) return this.linked(v, from).title;
    if (Array.isArray(v)) return v.map((x) => this.logValue(x as LogValue, field, from)).join(', ') || '—';
    // A clipped value of links (a relation or files over the line's limit, or of a field deleted since) is the start of
    // its JSON, `[[<id>|<title>]]` raw: the titles of rows of a closed base would go out. Only that it was cut is said.
    if (typeof v === 'object' && (!field || field.type === 'relation' || field.type === 'files'))
      return CLIPPED;
    return ribbonValue(v, field);
  }
}

/** The status field of a base whose «Done» is acceptance: the role's, else the first status field. */
function statusField(base: BaseInfo, fields: readonly FieldSchema[]): FieldSchema | undefined {
  const id = base.role?.fields.status;
  return fields.find((f) => (id ? f.id === id : f.type === 'status'));
}

/** The vault's owner: the person marked «Me». */
const meId = (world: OpsWorld): string | undefined => world.people().find((p) => p.me)?.id;

/* 
                                                                                                                      
                                                                                                                    
                                            
 */
async function historyOut(reading: Reading, base: BaseInfo, row: RowAt): Promise<Record<string, unknown>> {
  if (base.history !== true) return {};
  const seen = reading.seen;
  const fields = seen.fields(base.id);
  const entries = historyEntries(await seen.linesOf(base.id, row.id));
  const status = statusField(base, fields);
  const me = meId(seen.world);
  const key = status ? noteKey(status.prop) : null;
  const accepted: LogLine | null =
    status && me && key
      ? acceptance(entries, status, me, seen.world.frontmatter(base.id, row.id)[key])
      : null;
  const people = seen.world.people();
  const items: HistoryOut[] = [];
  for (const entry of entries) {
    const item = historyItem(
      reading,
      fields,
      row,
      entry,
      accepted,
      (id) => people.find((p) => p.id === id)?.name ?? id,
    );
    if (item) items.push(item);
  }
  const shown = items.slice(-HISTORY_SHOWN);
  return {
    history: shown,
    ...(items.length > shown.length ? { historyBefore: items.length - shown.length } : {}),
    ...(status ? { accepted: accepted ? { at: accepted.at } : null } : {}),
  };
}

/** One line of the history as the agent reads it; `null` — a line that is no change of the row (its number). */
function historyItem(
  reading: Reading,
  fields: readonly FieldSchema[],
  row: RowAt,
  entry: HistoryEntry,
  accepted: LogLine | null,
  name: (id: string) => string,
): HistoryOut | null {
  const l = entry.line;
  const fieldOf = (id: string) => (id === TITLE_FIELD_ID ? undefined : fields.find((f) => f.id === id));
  const fieldText = (id: string) => {
    if (id === TITLE_FIELD_ID) return 'title';
    const field = fieldOf(id);
    return field ? fieldName(field) : 'a deleted field';
  };
  const head = { at: l.at };
  switch (l.op) {
    case 'row.new':
    case 'row.text':
    case 'row.back':
    case 'row.del':
      return {
        ...head,
        by: l.by ? name(l.by) : null,
        via: l.via,
        change:
          l.op === 'row.new' ? 'new' : l.op === 'row.text' ? 'text' : l.op === 'row.back' ? 'back' : 'del',
        ...(l.op === 'row.del' && l.to ? { to: l.to } : {}),
      };
    case 'row.repair':
      return {
        ...head,
        by: null,
        via: 'auto',
        change: 'repair',
        field: fieldText(l.f),
        was: reading.logValue(l.bad, fieldOf(l.f), row, l.f),
        now: reading.logValue(l.now, fieldOf(l.f), row, l.f),
      };
    case 'row.set': {
      // Seen in the file: no author, whatever device saw it.
      const by = l.by && l.via !== 'file' ? name(l.by) : null;
      return {
        ...head,
        by,
        via: l.via,
        change: 'set',
        field: fieldText(l.f),
        was: reading.logValue(l.was, fieldOf(l.f), row, l.f),
        now: reading.logValue(l.now, fieldOf(l.f), row, l.f),
        ...(entry.outside ? { outside: true as const } : {}),
        ...(entry.concurrent ? { concurrent: true as const } : {}),
        ...(accepted && accepted.at === l.at && accepted.dev === l.dev ? { accepted: true as const } : {}),
      };
    }
    default:
      return null;
  }
}

/** The discussion of a row (P7): every comment, a comment on the margin with the place it is written to. */
function commentsOut(world: OpsWorld, row: RowAt): CommentOut[] {
  return world.comments(row.baseId, row.id).map((c) => ({
    id: c.id,
    text: c.text,
    at: c.at,
    device: c.device,
    done: !!c.done,
    ...(c.by ? { by: c.by } : {}),
    ...(c.role ? { role: c.role } : {}),
    ...(c.person ? { person: c.person } : {}),
    ...(world.kind === 'vault' && c.files?.length ? { files: [...c.files] } : {}),
    ...(c.source ? { source: commentSourceForRead(c.source)! } : {}),
    ...(c.provenanceUnknown ? { provenanceUnknown: true as const } : {}),
    ...(c.kind ? { kind: c.kind } : {}),
    ...(c.thread ? { thread: c.thread } : {}),
    ...(c.quote ? { quote: c.source ? c.quote.slice(0, QUOTE_MAX) : c.quote } : {}),
    ...((c.replaces && c.edited) || c.source?.editedAt ? { edited: c.edited ?? c.source?.editedAt } : {}),
  }));
}

/**
 * A row as the answer gives it, in the shape of `buba:row` and `buba:rows`: the short one — values not empty and the
 * number of open comments; `full` — every value, the history, the text and every comment, the acceptance, `rev` and
 * the text's fingerprint and length. The text of a page the service has only by its fingerprint is `null`.
 */
export async function rowOut(reading: Reading, row: RowAt, full: boolean): Promise<OpsAnswer> {
  const seen = reading.seen;
  const world = seen.world;
  const info = seen.base(row.baseId)!;
  const milestones = await reading.milestones.prepareRow(row);
  const access = reading.access(row);
  const values: Record<string, unknown> = {};
  for (const field of seen.fields(row.baseId)) {
    if (field.prop === TITLE_PROP) continue; // The row's title is already a top-level field.
    const value = access.value(field);
    if (full || !(isEmpty(value) || value === false))
      Object.defineProperty(values, fieldName(field), {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
  }
  const base = { id: info.id, name: info.name };
  const number = reading.number(row);
  const marks = {
    ...(number ? { number } : {}),
    ...reading.blockers(row),
    ...(milestones ? { milestones } : {}),
  };
  if (!full)
    return {
      id: row.id,
      ...marks,
      base,
      title: row.title,
      values,
      comments: world.comments(row.baseId, row.id).filter((c) => !c.done).length,
    };
  const text = await world.text(row.baseId, row.id);
  return {
    id: row.id,
    ...marks,
    base,
    title: row.title,
    values,
    ...(await historyOut(reading, info, row)),
    rev: await revOf(seen, info, row.id),
    text: text.body === null ? null : text.body.trim(),
    textHash: text.hash,
    textLength: text.length,
    comments: commentsOut(world, row),
  };
}

// ---------- the operations ----------

/** `whoami`: the role, the key's term, the build, the bases open to agents. */
export function whoami(world: OpsWorld, caller: OpsCaller, input: OpsInput = {}): OpsAnswer {
  parseWhoamiInput(input);
  const seen = new Seen(world);
  return {
    role: caller.role ?? AGENT,
    via: caller.via,
    expires: caller.expires ?? null,
    build: world.build,
    bases: seen.bases.filter(agentsOpen).map((b) => ({ id: b.id, name: b.name })),
  };
}

/** A base's role as `bases` says it: its kind, «For development», its parts by field name. */
function roleOut(info: BaseInfo, fields: readonly FieldSchema[]): Record<string, unknown> | null {
  const kind = roleKind(info);
  if (!kind || !info.role) return null;
  const parts: Record<string, string> = {};
  for (const [part, id] of Object.entries(info.role.fields)) {
    const field = fields.find((f) => f.id === id);
    if (field) parts[part] = fieldName(field);
  }
  return { kind, ...(info.role.dev ? { dev: true } : {}), fields: parts };
}

/**
 * `bases`: the bases the caller sees with their fields and options — what the agent may write — whether each is open
 * to agents, its role's fields and the letters of its numbers.
 */
export function bases(world: OpsWorld, _caller: OpsCaller, input: OpsInput = {}): OpsAnswer {
  try {
    const call = parseBasesInput(input);
    const seen = new Seen(world);
    const milestones = new MilestoneReading(seen);
    const list = call.base ? [seenBase(seen, call.base)] : seen.bases;
    // A relation to a base not seen names it by id.
    const name = (id: string) => seen.base(id)?.name ?? id;
    return {
      count: list.length,
      bases: list.map((b) => {
        const fields = seen.fields(b.id);
        const title = fields.find((field) => field.prop === TITLE_PROP) ?? TITLE_FIELD;
        const role = roleOut(b, fields);
        const uid = uidField(fields);
        return {
          id: b.id,
          name: b.name,
          ...(b.template ? { template: b.template } : {}),
          ...(b.migrating ? { migrating: true } : {}),
          ...(b.locked
            ? { locked: true, ...(b.lockScope === 'structure' ? { lockScope: b.lockScope } : {}) }
            : {}),
          ...(b.parent ? { parent: b.parent } : {}),
          agents: agentsOpen(b),
          ...(role ? { role } : {}),
          ...(uid?.prefix
            ? { prefix: uid.prefix, ...(uid.prefixPast?.length ? { prefixPast: uid.prefixPast } : {}) }
            : {}),
          rows: seen.rows(b.id).length,
          fields: [title, ...fields.filter((f) => f.prop !== TITLE_PROP)].map((f) =>
            fieldInfo(f, name, milestones.fieldScope(b.id, f)),
          ),
        };
      }),
    };
  } catch (error) {
    throw asRefusal(error);
  }
}

/**
 * `rows`: the rows of the query in the tracker's order, the short shape of each; `count` — how many match in all,
 * `more` — how many are left after this page, `next` — where the next page starts.
 */
export async function rows(world: OpsWorld, _caller: OpsCaller, input: OpsInput = {}): Promise<OpsAnswer> {
  return rowsAnswer(world, parseRowsInput(input));
}

/** `rows` of a query already read: the commands' `buba:rows` reads its flags as it always has, then answers here. */
export async function rowsAnswer(world: OpsWorld, query: RowsInput): Promise<OpsAnswer> {
  const seen = new Seen(world);
  const reading = new Reading(seen);
  try {
    await reading.milestones.prepareQuery(query);
    const found = await findRows(seen, query, (row) => reading.access(row));
    const out = await Promise.all(found.rows.map((r) => rowOut(reading, r, false)));
    const shownTo = found.next === null ? found.count : Number(found.next.split(':')[0]);
    return {
      count: found.count,
      rows: out,
      ...(found.count > shownTo ? { more: found.count - shownTo } : {}),
      ...(found.next !== null ? { next: found.next } : {}),
    };
  } catch (error) {
    throw asRefusal(error);
  }
}

/** `row`: one row in full. */
export async function row(world: OpsWorld, _caller: OpsCaller, input: OpsInput): Promise<OpsAnswer> {
  try {
    const call = parseRowInput(input);
    const seen = new Seen(world);
    return { row: await rowOut(new Reading(seen), await seenRow(seen, call), true) };
  } catch (error) {
    throw asRefusal(error);
  }
}

/* 
                                                                                                                   
                                    
 */
export async function callRead(
  name: OpName,
  world: OpsWorld,
  caller: OpsCaller,
  input: OpsInput,
): Promise<OpsAnswer> {
  switch (name) {
    case 'whoami':
      return whoami(world, caller, input);
    case 'bases':
      return bases(world, caller, input);
    case 'rows':
      return rows(world, caller, input);
    case 'row':
      return row(world, caller, input);
    default:
      throw refuse('not-found', `${name} is not a reading operation of this world`);
  }
}
