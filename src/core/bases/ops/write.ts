//                                                                                                                
// `row-text`, `row-comment`, `comment-edit` — on the world the commands and the service both give (`OpsWorld`). Each
// reads its input, refuses what may not be done and answers with a plan (`plan.ts`): data that says what changes,
// with the value the call saw beside each field. Nothing here writes: the commands' executor writes the plan at
//                                                                                                   
//
//                                                                                                                  
// plan's `oid` and the `oid` of the log lines it makes. A repeat with the same key and input answers as before and
// plans nothing; with another input it is refused (`idem-mismatch`). A command may leave the key out: one is made.
// A call may carry the row's version `rev` (§3.2): a field it changes that changed after it is refused (`stale`).
// Values are checked by type and options before anything is planned (`storedValue`, shared with the commands); text
// that looks like a key is refused (`secret-like`); refusals carry no key and no page text. Answers are in English
//                                                         
import type { BaseInfo } from '../base.ts';
import { civilToday } from '../dates.ts';
import { civilText } from '../days.ts';
import { noteKey, propName, type FieldSchema } from '../fields.ts';
import { newId, seededId, textHash } from '../ids.ts';
import { logValue, sameLogValue, TITLE_FIELD as TITLE_FIELD_ID } from '../log/line.ts';
import { parseNumberText } from '../log/numbers.ts';
import { parseLink, rowLink } from '../links.ts';
import { repeatOnDone } from '../repeat.ts';
import { roleOptions, trackerRoles } from '../roles.ts';
import { newRowValues, TITLE_KEY } from '../row.ts';
import { groupOf, statusOption } from '../status.ts';
import { asList, plainText } from '../values.ts';
import { COMMENT_MAX } from '../../comments/comments.ts';
import { strings as roleWords } from '../../i18n/dict/bases-roles.ts';
import { CliError } from '../../cli/answer.ts';
import {
  checkNoLoop,
  fieldName,
  findField,
  findRow,
  storedValue,
  taskState,
  TITLE_FIELD,
} from '../../cli/base-values.ts';
import { checkBase, checkRow, checkValues, oneLine } from '../../cli/bases.ts';
import { COMMENT_KINDS, type CommentKind, type FileComment } from '../../storage/types.ts';
import { authorName, mayGiveVerdict, mayWrite, ownComment, writableBase } from './access.ts';
import { asRefusal, refuse } from './errors.ts';
import {
  flag,
  moment,
  onlyKeys,
  partField,
  revOf,
  rowByNumber,
  seenBase,
  seenRow,
  Seen,
  type RowAt,
} from './find.ts';
import {
  OP_BYTES_MAX,
  PLAN_VERSION,
  planBytes,
  planValue,
  type OpsPlan,
  type PlanRepeat,
  type PlanStep,
  type SetStep,
} from './plan.ts';
import { Reading } from './read.ts';
import { secretPlace } from './secrets.ts';
import { countPiece, editText, TEXT_HOWS, TEXT_MAX, type TextHow } from './text.ts';
import { type OpName, type OpsAnswer, type OpsCaller, type OpsInput } from './types.ts';
import type { OpsWorld } from './world.ts';
import { resolveMilestoneBinding, readMilestoneValue } from '../milestone-model.ts';
import { MILESTONE_KEY, readMilestoneMarker, sameMilestoneRef } from '../milestone.ts';
import { rowFormat } from '../row-format.ts';

/*                                                       */
export const WRITE_OPS = [
  'row-new',
  'row-set',
  'task-take',
  'row-link',
  'row-pr',
  'row-duplicate',
  'row-text',
  'row-comment',
  'comment-edit',
] as const satisfies readonly OpName[];
export type WriteOp = (typeof WRITE_OPS)[number];

export const isWriteOp = (name: OpName): name is WriteOp => (WRITE_OPS as readonly string[]).includes(name);

/*                                                 */
export const IDEM = /^[A-Za-z0-9_-]{8,64}$/;

/** The links `row-link` adds or takes away, by the part of the role (or the «For development» field) they go to. */
export const LINK_KINDS = ['blocks', 'blockedBy', 'related', 'parent', 'project'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/** The keys each writing operation takes. The caller's role is not one: the key or `as=` gives it. */
const KEYS: Readonly<Record<WriteOp, readonly string[]>> = {
  'row-new': ['base', 'title', 'values', 'text', 'template', 'idem'],
  'row-set': ['row', 'base', 'title', 'values', 'rev', 'idem'],
  'task-take': ['row', 'base', 'rev', 'idem'],
  'row-link': ['row', 'base', 'link', 'to', 'drop', 'rev', 'idem'],
  'row-pr': ['row', 'base', 'pr', 'branch', 'rev', 'idem'],
  'row-duplicate': ['row', 'base', 'of', 'rev', 'idem'],
  'row-text': ['row', 'base', 'how', 'text', 'piece', 'hash', 'rev', 'idem'],
  'row-comment': ['row', 'base', 'text', 'kind', 'thread', 'idem'],
  'comment-edit': ['row', 'base', 'comment', 'text', 'idem'],
};

/** A call made before with a key: what its input was (`WriteResult.print`) and what it answered. */
export interface Remembered {
  print: string;
  answer: OpsAnswer;
}

/* 
                                                                                                                   
                                                                                                                
 */
export interface OpsMemory {
  recall(idem: string, print: string): Remembered | null | Promise<Remembered | null>;
}

/** What a writing call gives: its answer and its plan (`null` — nothing to change). */
export interface WriteResult {
  answer: OpsAnswer;
  plan: OpsPlan | null;
  /** The input's fingerprint: the caller remembers it with the answer once the plan is written (`OpsMemory`). */
  print: string;
  /** A repeat of a call made before: its answer, nothing planned. */
  repeat?: true;
}

/** One writing call: the world it reads, what it has seen, who calls, its key and input. */
interface Call {
  world: OpsWorld;
  seen: Seen;
  reading: Reading;
  caller: OpsCaller;
  oid: string;
  input: OpsInput;
}

type Planned = { answer: OpsAnswer; plan: OpsPlan | null };

// ---------- the key, the fingerprint, the repeat ----------

/** JSON with the keys of every object sorted: equal inputs, equal texts. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

/** The fingerprint of a call's input: the operation, the role, every key but `idem`. */
export function inputPrint(name: WriteOp | 'task-done', caller: OpsCaller, input: OpsInput): string {
  const { idem: _idem, ...rest } = input;
  return textHash(canonical({ op: name, role: caller.role?.trim().toLowerCase() || null, input: rest }));
}

/* 
                                                                                                                
                                                                                                    
 */
function operationKey(input: OpsInput, caller: OpsCaller, now: number): string {
  const raw = input.idem;
  if (raw === undefined || raw === null || raw === '') {
    if (caller.via === 'cmd') return `c${newId(now)}`;
    throw refuse(
      'validation',
      'idem is needed: a key of 8 to 64 letters, digits, _ and - for each writing call',
    );
  }
  if (typeof raw !== 'string' || !IDEM.test(raw))
    throw refuse('validation', 'idem is a key of 8 to 64 letters, digits, _ and -');
  return raw;
}

/** The row as an answer names it: id, base, title, number. Never a path. */
function rowSummary(call: Call, row: RowAt): OpsAnswer {
  const info = call.seen.base(row.baseId);
  const number = call.reading.number(row);
  return {
    id: row.id,
    ...(number ? { number } : {}),
    base: { id: row.baseId, name: info?.name ?? row.baseId },
    title: row.title,
  };
}

/** Older log lines and synced comments retain the operation key but lack the original input fingerprint. */
async function checkUnused(call: Call, baseIds: readonly string[], row: RowAt | null): Promise<void> {
  for (const baseId of new Set(baseIds))
    for (const { line } of await call.seen.lines(baseId))
      if ('oid' in line && line.oid === call.oid) throw refuse('idem-unverified');
  if (row && call.world.comments(row.baseId, row.id).some((c) => c.idem === call.oid))
    throw refuse('idem-unverified');
}

// ---------- reading the input ----------

/** The row the call names, among the rows it sees. */
async function namedRow(call: Call): Promise<RowAt> {
  return seenRow(call.seen, {
    row: checkRow(flag(call.input, 'row')),
    base: checkBase(flag(call.input, 'base')),
  });
}

/** `values`: field name → value, a JSON object or its text (a command's flag). */
function valuesOf(input: OpsInput): Record<string, unknown> {
  const raw = input.values;
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'string') return checkValues(raw);
  if (typeof raw === 'object' && !Array.isArray(raw)) return checkValues(JSON.stringify(raw));
  throw refuse('validation', 'values is a JSON object: field name → value');
}

/** A text of the input, as given; `undefined` — not given. */
function textOf(input: OpsInput, key: string): string | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw refuse('validation', `"${key}" is text`);
  return value;
}

/** A yes of the input: `true`, `"true"`, a bare flag. */
function yes(input: OpsInput, key: string): boolean {
  const value = input[key];
  if (value === undefined || value === null || value === false || value === 'false') return false;
  if (value === true || value === 'true') return true;
  throw refuse('validation', `"${key}" is true or false`);
}

/** A row of a base the call names by number, id or title. */
async function rowIn(call: Call, baseId: string, ref: string, key: string): Promise<RowAt> {
  if (parseNumberText(ref)) {
    const row = await rowByNumber(call.seen, ref);
    if (row && row.baseId === baseId) return row;
  }
  const rows = call.seen.rows(baseId).map((r) => ({ baseId, id: r.id, title: r.title }));
  return findRow(rows, { title: ref }, (id) => `give the id: ${key}=${id}`);
}

/** The names of a word of «For development» in every language of the dictionary, lower case. */
function devNames(key: keyof (typeof roleWords)['en']): Set<string> {
  const names = new Set<string>();
  for (const dict of Object.values(roleWords)) {
    const word = (dict as Partial<Record<string, unknown>>)[key];
    if (typeof word === 'string' && word) names.add(word.toLocaleLowerCase());
  }
  return names;
}

/** A field of «For development» by one of its names in any language of the dictionary («PR», «Branch»…). */
function devField(
  fields: readonly FieldSchema[],
  key: keyof (typeof roleWords)['en'],
): FieldSchema | undefined {
  const names = devNames(key);
  return fields.find(
    (f) =>
      !f.archived &&
      [f.label, propName(f.prop), noteKey(f.prop)].some((x) => !!x && names.has(x.toLocaleLowerCase())),
  );
}

// ---------- values ----------

/** The changes of `values` by field, every one checked before anything is planned; the title apart. */
async function valueChanges(
  call: Call,
  baseId: string,
  values: Record<string, unknown>,
  rowId: string | null,
): Promise<{ title: string | null; changes: Map<FieldSchema, unknown> }> {
  const fields = call.seen.fields(baseId);
  let title: string | null = null;
  const changes = new Map<FieldSchema, unknown>();
  const entries = Object.entries(values).map(([name, value]) => ({ field: findField(fields, name), value }));
  const source = resolveMilestoneBinding(
    { bases: () => call.seen.bases, fields: (base) => call.seen.fields(base) },
    baseId,
  );
  if (
    rowId &&
    source.kind === 'ready' &&
    source.binding.side === 'task' &&
    entries.some(
      ({ field }) => field.id === source.binding.field.id || field.id === source.binding.projectField?.id,
    )
  )
    await call.world.prepareMilestoneRow?.(baseId, rowId);
  // Resolve the ordinary Project first even when the input object names Milestone before it. This is lookup
  // narrowing only: the closed planner and the final native authorizer independently prove the full relation.
  for (const { field, value } of entries.filter(({ field }) => !field.milestone)) {
    const stored = storedValue(field, value, call.seen.rowsOf);
    if (field === TITLE_FIELD) title = typeof stored === 'string' ? stored : '';
    else changes.set(field, stored);
    if (rowId && field.type === 'relation' && field.target === baseId && !field.reverseOf)
      noLoop(call, field, rowId, stored);
  }
  for (const { field, value } of entries.filter(({ field }) => !!field.milestone)) {
    if (field.milestone?.side === 'project') {
      storedValue(field, value, call.seen.rowsOf);
      throw refuse('read-only', 'The project milestone property is computed');
    }
    const context = resolveMilestoneBinding(
      { bases: () => call.seen.bases, fields: (base) => call.seen.fields(base) },
      baseId,
    );
    if (context.kind !== 'ready' || context.binding.side !== 'task' || field.id !== context.binding.field.id)
      throw refuse('unavailable', 'The milestone binding is unavailable');
    const binding = context.binding,
      projectKey = noteKey(binding.projectField!.prop)!;
    const fm = rowId ? call.world.frontmatter(baseId, rowId) : {};
    const resolve = (path: string, target: string) => {
      const to = call.world.resolve(path, { baseId, rowId: rowId ?? '' });
      return to && 'rowId' in to && to.baseId === target && call.seen.row(to.baseId, to.rowId) ? to : null;
    };
    const changedProject = [...changes].find(([field]) => field.id === binding.projectField!.id);
    const project = readMilestoneValue(
      changedProject ? changedProject[1] : fm[projectKey],
      binding.projectsBase,
      resolve,
    );
    const currentProject = readMilestoneValue(fm[projectKey], binding.projectsBase, resolve);
    const currentStage = readMilestoneValue(fm[noteKey(binding.field.prop)!], binding.catalogBase, resolve);
    const empty =
      value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
    if (empty) {
      changes.set(field, storedValue(field, value, call.seen.rowsOf));
      continue;
    }
    if (project.kind !== 'value') throw refuse('unavailable', 'The milestone project is unavailable');
    const allRows = call.seen.rows(binding.catalogBase);
    const references = asList(value).map(
      (raw) => parseLink(raw)?.path ?? (typeof raw === 'string' ? raw.trim() : ''),
    );
    const ids = new Set(references.filter((reference) => allRows.some((row) => row.id === reference)));
    const names = references
      .filter((reference) => !ids.has(reference))
      .map((reference) => reference.trim().toLocaleLowerCase());
    let unknown = false;
    const candidates = allRows.filter(
      (row) => ids.has(row.id) || names.includes(row.title.trim().toLocaleLowerCase()),
    );
    const eligible = await Promise.all(
      candidates.map(async (row) => {
        const matches = ids.has(row.id) || names.includes(row.title.trim().toLocaleLowerCase());
        if (!matches) return false;
        await call.world.prepareMilestoneRow?.(binding.catalogBase, row.id);
        const stageFm = call.world.frontmatter(binding.catalogBase, row.id),
          format = rowFormat(stageFm);
        if (
          format === 'unreadable' ||
          (typeof format === 'number' && format > 4) ||
          call.world.rowFormatHeld?.(binding.catalogBase, row.id) !== false
        ) {
          if (matches) unknown = true;
          return false;
        }
        const evidence = call.world.milestoneEvidence?.(binding.catalogBase, row.id);
        const marker = readMilestoneMarker(stageFm[MILESTONE_KEY]);
        if (call.world.kind === 'service') {
          if (!evidence) {
            if (matches) unknown = true;
            return false;
          }
          return (
            sameMilestoneRef(evidence.owner, project.ref) &&
            (!evidence.archived ||
              (currentStage.kind === 'value' &&
                currentStage.ref.rowId === row.id &&
                currentProject.kind === 'value' &&
                sameMilestoneRef(currentProject.ref, project.ref)))
          );
        }
        if (!marker) {
          if (matches && Object.hasOwn(stageFm, MILESTONE_KEY)) unknown = true;
          return false;
        }
        if (format !== 4) {
          if (matches) unknown = true;
          return false;
        }
        const owner = readMilestoneValue(
          stageFm[noteKey(binding.ownerField.prop)!],
          binding.projectsBase,
          (path, target) => {
            const to = call.world.resolve(path, { baseId: binding.catalogBase, rowId: row.id });
            return to && 'rowId' in to && to.baseId === target && call.seen.row(to.baseId, to.rowId)
              ? to
              : null;
          },
        );
        if (owner.kind !== 'value') {
          if (matches) unknown = true;
          return false;
        }
        return (
          sameMilestoneRef(owner.ref, project.ref) &&
          (!marker.archived ||
            (currentStage.kind === 'value' &&
              currentStage.ref.rowId === row.id &&
              currentProject.kind === 'value' &&
              sameMilestoneRef(currentProject.ref, project.ref)))
        );
      }),
    );
    const rows = candidates.filter((_, index) => eligible[index]);
    if (unknown) throw refuse('unavailable', 'The milestone state is unavailable');
    if ([...ids].some((id) => !rows.some((row) => row.id === id)))
      throw refuse('validation', 'The selected milestone is not available for this project');
    changes.set(
      field,
      storedValue(field, value, (target) =>
        target === binding.catalogBase ? rows : call.seen.rowsOf(target),
      ),
    );
  }
  return { title, changes };
}

/**
 * A row's link to its own base does not lead to itself or a row under it (review 9, R9-6): each row's first link
 * through the field is its parent, as the commands check it.
 */
function noLoop(call: Call, field: FieldSchema, rowId: string, stored: unknown): void {
  const key = noteKey(field.prop);
  if (!key || !field.target) return;
  const parents = new Map<string, string | null>();
  for (const r of call.seen.rows(field.target)) {
    const first = asList(call.world.frontmatter(field.target, r.id)[key])[0];
    const to =
      typeof first === 'string' ? call.world.resolve(first, { baseId: field.target, rowId: r.id }) : null;
    parents.set(r.id, to && 'rowId' in to ? to.rowId : null);
  }
  checkNoLoop(
    field,
    rowId,
    asList(stored).map((v) => parseLink(v)?.path ?? ''),
    parents,
  );
}

/** The value of a field a link list holds that leads to `rowId`, as the note holds it. */
function linksTo(call: Call, row: RowAt, value: unknown, rowId: string): string[] {
  return asList(value).filter((v): v is string => {
    if (typeof v !== 'string') return false;
    const to = call.world.resolve(v, { baseId: row.baseId, rowId: row.id });
    return (to && 'rowId' in to ? to.rowId : parseLink(v)?.path) === rowId;
  });
}

/**
 * The `set` steps of changes to a row: a field whose value is already the new one has none. A status put into
 * «Done» on a repeating task is the repeat's write instead (`repeatOnDone`, as every place that marks it done): the
 * status back to its default, the due date to the next time.
 */
function setSteps(
  call: Call,
  row: RowAt,
  title: string | null,
  changes: ReadonlyMap<FieldSchema, unknown>,
): { steps: SetStep[]; repeat?: PlanRepeat; repeated?: { status: string | null; due: string } } {
  const fields = call.seen.fields(row.baseId);
  const fm = call.world.frontmatter(row.baseId, row.id);
  const now = new Map<string, unknown>();
  const byKey = new Map<string, FieldSchema>();
  for (const [field, value] of changes) {
    const key = noteKey(field.prop);
    if (!key) continue;
    now.set(key, value);
    byKey.set(key, field);
  }
  const after = { ...fm, ...Object.fromEntries(now) };
  const today = civilToday(new Date(call.world.now()));
  let repeat: PlanRepeat | undefined;
  let repeated: { status: string | null; due: string } | undefined;
  for (const [key, field] of byKey) {
    if (field.type !== 'status') continue;
    const done = repeatOnDone(
      fields,
      field,
      fm[key],
      now.get(key),
      after,
      today,
      call.seen.base(row.baseId)?.role?.fields.due,
    );
    if (!done) continue;
    now.set(key, done.status);
    now.set(done.dueKey, done.due);
    const due = fields.find((f) => f.id === done.dueId);
    if (due) byKey.set(done.dueKey, due);
    repeat = { done: civilText(today), next: done.due };
    const range = done.end;
    if (range && due) {
      const end = fields.find((f) => f.prop === `note.${range.key}`);
      if (range.value === undefined)
        throw refuse('validation', 'the existing date range cannot be moved safely');
      if (call.world.kind === 'vault') {
        repeat.range = {
          field: due.id,
          endKey: range.key,
          wasStart: fm[done.dueKey] ?? null,
          wasEnd: fm[range.key] ?? null,
          nextEnd: range.value,
        };
      } else if (!end) {
        throw refuse('validation', 'the bound date range must be moved together on the device');
      }
      if (end) {
        now.set(range.key, range.value);
        byKey.set(range.key, end);
      }
    }
    repeated = { status: done.status, due: done.due };
    break;
  }
  const steps: SetStep[] = [];
  for (const [key, field] of byKey) {
    const was = planValue(fm[key]);
    const value = now.get(key) ?? null;
    if (!sameLogValue(was, logValue(value))) steps.push({ k: 'set', f: field.id, was, now: value });
  }
  if (title !== null && title !== row.title) {
    const was = planValue(fm[TITLE_KEY]);
    if (!sameLogValue(was, logValue(title))) steps.push({ k: 'set', f: TITLE_FIELD_ID, was, now: title });
  }
  return { steps, ...(repeat ? { repeat, repeated } : {}) };
}

/* 
                                                                                                                    
                                                                                                                  
                                                                            
 */
async function checkRev(call: Call, row: RowAt, fieldIds: readonly string[], text = false): Promise<void> {
  const rev = moment(call.input, 'rev');
  if (rev === null || (!fieldIds.length && !text)) return;
  const info = call.seen.base(row.baseId)!;
  const revNow = await revOf(call.seen, info, row.id);
  if (info.history !== true) {
    if (revNow !== null && revNow > rev)
      throw refuse('stale', `the row changed after ${rev}`, { rev: revNow });
    return;
  }
  for (const { line } of await call.seen.linesOf(row.baseId, row.id)) {
    if (line.at <= rev) continue;
    if (text && line.op === 'row.text') {
      const now = await call.world.text(row.baseId, row.id);
      throw refuse('stale', `the text changed after ${rev}`, {
        field: 'text',
        textHash: now.hash,
        rev: revNow,
      });
    }
    if (line.op !== 'row.set' || !fieldIds.includes(line.f)) continue;
    if (line.f === TITLE_FIELD_ID)
      throw refuse('stale', `title changed after ${rev}`, { field: 'title', now: row.title, rev: revNow });
    const field = call.seen.fields(row.baseId).find((f) => f.id === line.f);
    if (!field) continue;
    const name = fieldName(field);
    throw refuse('stale', `${name} changed after ${rev}`, {
      field: name,
      now: call.reading.access(row).value(field),
      rev: revNow,
    });
  }
}

/** The fields a list of steps changes, by id. */
const stepFields = (steps: readonly PlanStep[]): string[] =>
  steps.flatMap((s) => (s.k === 'set' || s.k === 'add' || s.k === 'drop' ? [s.f] : []));

/** A plan of the call: `null` when it has no step. */
function planOf(
  call: Call,
  op: WriteOp,
  baseId: string,
  rowId: string,
  steps: PlanStep[],
  repeat?: PlanRepeat,
): OpsPlan | null {
  if (!steps.length) return null;
  return {
    v: PLAN_VERSION,
    oid: call.oid,
    op,
    role: call.caller.role?.trim() || null,
    via: call.caller.via,
    base: baseId,
    row: rowId,
    do: steps,
    ...(repeat ? { repeat } : {}),
  };
}

/** The base of a row an operation changes, checked. */
function writable(call: Call, baseId: string): BaseInfo {
  const info = call.seen.base(baseId)!;
  writableBase(info, call.seen.fields(baseId));
  return info;
}

// ---------- the operations ----------

/* 
                                                                                                                    
                                                                                                           
 */
async function rowNew(call: Call): Promise<Planned> {
  const baseRef = checkBase(flag(call.input, 'base'));
  if (baseRef === null) throw refuse('validation', 'base is needed: its name or id');
  const base = seenBase(call.seen, baseRef);
  writable(call, base.id);
  await checkUnused(call, [base.id], null);
  const template = textOf(call.input, 'template')?.trim() || null;
  if (template !== null && call.caller.via !== 'cmd')
    throw refuse('validation', 'the service makes rows without a template: leave template out');
  const fields = call.seen.fields(base.id);
  const { title: given, changes } = await valueChanges(call, base.id, valuesOf(call.input), null);
  const title = given ?? oneLine(textOf(call.input, 'title') ?? '');
  const text = textOf(call.input, 'text')?.trim() || null;
  if (text !== null && text.length > TEXT_MAX)
    throw refuse('too-large', `the text is ${text.length} characters, at most ${TEXT_MAX}`);
  const values: Record<string, unknown> = {};
  const givenKeys: Record<string, unknown> = {};
  for (const [field, value] of changes) {
    values[field.id] = value;
    givenKeys[noteKey(field.prop)!] = value;
  }
  const defaults: Record<string, unknown> = {};
  const today = civilText(civilToday(new Date(call.world.now())));
  for (const [key, value] of Object.entries(newRowValues(fields, givenKeys, today))) {
    const field = fields.find((f) => !f.archived && noteKey(f.prop) === key);
    if (!field) continue;
    if (key in givenKeys) values[field.id] = value;
    else defaults[field.id] = value;
  }
  const id = seededId(call.world.now(), call.oid);
  const plan = planOf(call, 'row-new', base.id, id, [
    { k: 'new', title, values, defaults, text, ...(template !== null ? { template } : {}) },
  ])!;
  return {
    answer: {
      oid: call.oid,
      created: true,
      changed: true,
      row: { id, base: { id: base.id, name: base.name }, title },
    },
    plan,
  };
}

/** `row-set`: fields and the title by name. */
async function rowSet(call: Call): Promise<Planned> {
  const row = await namedRow(call);
  writable(call, row.baseId);
  await checkUnused(call, [row.baseId], row);
  const titleFlag = textOf(call.input, 'title');
  const { title, changes } = await valueChanges(call, row.baseId, valuesOf(call.input), row.id);
  if (titleFlag === undefined && title === null && !changes.size)
    throw refuse('validation', 'title or values is needed');
  const set = setSteps(call, row, titleFlag !== undefined ? oneLine(titleFlag) : title, changes);
  const ids = [
    ...[...changes.keys()].map((f) => f.id),
    ...(titleFlag !== undefined || title !== null ? [TITLE_FIELD_ID] : []),
  ];
  await checkRev(call, row, ids);
  return {
    answer: {
      oid: call.oid,
      changed: set.steps.length > 0,
      row: rowSummary(call, row),
      ...(set.repeated ? { repeated: set.repeated } : {}),
    },
    plan: planOf(call, 'row-set', row.baseId, row.id, set.steps, set.repeat),
  };
}

/** The local command's intent stays the same when a repeating task reopens or the status option is renamed. */
async function taskDone(call: Call): Promise<Planned> {
  const row = await namedRow(call);
  const base = writable(call, row.baseId);
  await checkUnused(call, [row.baseId], row);
  const status = trackerRoles(call.seen.fields(row.baseId), base.role?.fields).status;
  const done = status && roleOptions.done(status);
  if (!status || !done) throw new CliError('not-tracker', 'the base has no status with a "Done" option');
  const value = call.world.frontmatter(row.baseId, row.id)[noteKey(status.prop)!];
  const state = taskState(status, value);
  const answer = { oid: call.oid, changed: false, row: rowSummary(call, row) };
  if (state === 'cancelled')
    return {
      answer: {
        ...answer,
        cancelled: true,
        note: `The task is cancelled (${String(value)}), not done; to close it as done, set the status with buba:row-set`,
      },
      plan: null,
    };
  if (state === 'done') return { answer, plan: null };
  const set = setSteps(call, row, null, new Map([[status, done.name]]));
  return {
    answer: { ...answer, changed: set.steps.length > 0, ...(set.repeated ? { repeated: set.repeated } : {}) },
    plan: planOf(call, 'row-set', row.baseId, row.id, set.steps, set.repeat),
  };
}

/**
 * `task-take` (linear-parity P6): the assignee becomes the caller's role and the status the first «In progress»
 * option. A cancelled task is not reopened (`cancelled`); a task in work with another assignee is refused with its
 * name (`taken`).
 */
async function taskTake(call: Call): Promise<Planned> {
  const row = await namedRow(call);
  writable(call, row.baseId);
  await checkUnused(call, [row.baseId], row);
  const roles = trackerRoles(call.seen.fields(row.baseId));
  const status = roles.status;
  const progress = status && roleOptions.progress(status);
  if (!status || !progress)
    throw new CliError('not-tracker', 'the base has no status with an "In progress" option');
  const assignee = roles.assignee;
  // A «People» assignee takes the agent's role (D-4); an older select takes its «Agent» option.
  const agent = assignee?.people ? authorName(call.caller) : assignee && roleOptions.agent(assignee)?.name;
  if (!assignee || !agent)
    throw new CliError('not-tracker', 'the base has no assignee field with an agent option');
  const fm = call.world.frontmatter(row.baseId, row.id);
  const statusNow = fm[noteKey(status.prop)!];
  if (taskState(status, statusNow) === 'cancelled')
    throw new CliError(
      'cancelled',
      `${row.title || row.id} (${String(statusNow)}); to reopen it, set the status with buba:row-set`,
    );
  const holder = asList(fm[noteKey(assignee.prop)!])
    .map((v) => plainText(v).trim())
    .find((v) => v !== '');
  const inWork = groupOf(statusOption(status.options, statusNow)) === 'progress';
  if (inWork && holder !== undefined && holder.toLocaleLowerCase() !== agent.toLocaleLowerCase())
    throw refuse('taken', `${row.title || row.id} is in work by ${holder}`, { by: holder });
  const changes = new Map<FieldSchema, unknown>([
    [status, progress.name],
    [assignee, agent],
  ]);
  const set = setSteps(call, row, null, changes);
  await checkRev(call, row, [status.id, assignee.id]);
  return {
    answer: { oid: call.oid, changed: set.steps.length > 0, row: rowSummary(call, row) },
    plan: planOf(call, 'task-take', row.baseId, row.id, set.steps),
  };
}

/** The field a kind of link goes to in a base: the role's part, the parent of sub-items, «Related to». */
function linkField(info: BaseInfo, fields: readonly FieldSchema[], kind: LinkKind): FieldSchema | undefined {
  const field = kind === 'related' ? devField(fields, 'roleRelated') : partField(info, fields, kind);
  return field?.type === 'relation' && field.target ? field : undefined;
}

/**
 * `row-link`: a link added or taken away — «blocks», «blocked by», «related to», the parent, the project. «Blocked
 * by» is the other side of «Blocks»: its link is written into «Blocks» of the row that blocks, which the plan then
 * changes. A field that holds one row is set; a list gets the link added or taken away, whatever else it holds.
 */
async function linkRow(call: Call): Promise<Planned> {
  const row = await namedRow(call);
  const info = writable(call, row.baseId);
  const kind = flag(call.input, 'link')?.trim();
  if (!kind || !(LINK_KINDS as readonly string[]).includes(kind))
    throw refuse('validation', `link is one of ${LINK_KINDS.join(', ')}`);
  const field = linkField(info, call.seen.fields(row.baseId), kind as LinkKind);
  if (!field) throw new CliError('not-tracker', `the base has no field for the link ${kind}`);
  const ref = flag(call.input, 'to')?.trim();
  if (!ref) throw refuse('validation', 'to is needed: the row to link, by id, number or title');
  const drop = yes(call.input, 'drop');
  // The row that holds the link, the field it is in, the row the link leads to.
  let holder = row;
  let forward = field;
  let target: RowAt;
  if (field.reverseOf) {
    const fwd = call.seen.fields(field.target!).find((f) => f.id === field.reverseOf);
    if (!fwd || fwd.type !== 'relation')
      throw new CliError('not-tracker', `the base has no field for the link ${kind}`);
    holder = await rowIn(call, field.target!, ref, 'to');
    writable(call, holder.baseId);
    forward = fwd;
    target = row;
  } else target = await rowIn(call, field.target!, ref, 'to');
  await checkUnused(call, [row.baseId, holder.baseId], row);
  if (holder.id === target.id && holder.baseId === target.baseId)
    throw new CliError('bad-value', `${fieldName(forward)}: a row cannot be linked to itself`);
  const key = noteKey(forward.prop)!;
  const current = call.world.frontmatter(holder.baseId, holder.id)[key];
  const there = linksTo(call, holder, current, target.id);
  const link = rowLink(target.id, target.title);
  let steps: PlanStep[] = [];
  if (forward.limit === 'one') {
    if (!drop && !there.length) {
      if (forward.target === holder.baseId) noLoop(call, forward, holder.id, link);
      steps = setSteps(call, holder, null, new Map([[forward, link]])).steps;
    } else if (drop && there.length) steps = setSteps(call, holder, null, new Map([[forward, null]])).steps;
  } else if (!drop && !there.length) {
    if (forward.target === holder.baseId && kind === 'parent') noLoop(call, forward, holder.id, [link]);
    steps = [{ k: 'add', f: forward.id, items: [link] }];
  } else if (drop && there.length) steps = [{ k: 'drop', f: forward.id, items: there }];
  // The version is the named row's: a link written into another row is added whatever changed there.
  if (holder === row) await checkRev(call, row, stepFields(steps));
  return {
    answer: {
      oid: call.oid,
      changed: steps.length > 0,
      row: rowSummary(call, row),
      link: {
        kind,
        to: rowSummary(call, field.reverseOf ? holder : target),
        ...(drop ? { drop: true } : {}),
      },
    },
    plan: planOf(call, 'row-link', holder.baseId, holder.id, steps),
  };
}

/** `row-pr`: a link added to «PR» (kept with the ones there), «Branch» set. */
async function rowPr(call: Call): Promise<Planned> {
  const row = await namedRow(call);
  writable(call, row.baseId);
  await checkUnused(call, [row.baseId], row);
  const fields = call.seen.fields(row.baseId);
  const pr = flag(call.input, 'pr')?.trim() || null;
  const branch = textOf(call.input, 'branch');
  if (pr === null && branch === undefined) throw refuse('validation', 'pr or branch is needed');
  const steps: PlanStep[] = [];
  const fm = call.world.frontmatter(row.baseId, row.id);
  if (pr !== null) {
    const field = devField(fields, 'rolePr');
    if (!field || field.type !== 'url') throw new CliError('not-tracker', 'the base has no field «PR»');
    if (!/^https?:\/\/\S+$/.test(pr))
      throw new CliError('bad-value', `${fieldName(field)}: a link https://… is needed`);
    const key = noteKey(field.prop)!;
    const now = asList(fm[key]).map((v) => plainText(v).trim());
    if (field.many) {
      if (!now.includes(pr)) steps.push({ k: 'add', f: field.id, items: [pr] });
    } else steps.push(...setSteps(call, row, null, new Map([[field, pr]])).steps);
  }
  if (branch !== undefined) {
    const field = devField(fields, 'roleBranch');
    if (!field || field.type !== 'text') throw new CliError('not-tracker', 'the base has no field «Branch»');
    steps.push(
      ...setSteps(call, row, null, new Map([[field, storedValue(field, branch, call.seen.rowsOf)]])).steps,
    );
  }
  await checkRev(call, row, stepFields(steps));
  return {
    answer: { oid: call.oid, changed: steps.length > 0, row: rowSummary(call, row) },
    plan: planOf(call, 'row-pr', row.baseId, row.id, steps),
  };
}

/* 
                                                                                                                 
                                                                                                                           
                          
 */
export function duplicateOption(status: FieldSchema | null | undefined): { name: string } | undefined {
  const options = status?.options ?? [];
  const names = new Set(['duplicate', ...devNames('roleDuplicateOf'), ...devNames('roleDuplicates')]);
  return (
    options.find((o) => o.name.toLocaleLowerCase() === 'duplicate') ??
    options.find((o) => names.has(o.name.trim().toLocaleLowerCase()))
  );
}

/** `row-duplicate` (linear-parity P6): «Duplicate of» and the status «Duplicate» in one change. */
async function rowDuplicate(call: Call): Promise<Planned> {
  const row = await namedRow(call);
  writable(call, row.baseId);
  await checkUnused(call, [row.baseId], row);
  const fields = call.seen.fields(row.baseId);
  const field = devField(fields, 'roleDuplicateOf');
  if (!field || field.type !== 'relation' || field.reverseOf || field.target !== row.baseId)
    throw new CliError('not-tracker', 'the base has no field «Duplicate of»');
  const status = trackerRoles(fields).status;
  const option = duplicateOption(status);
  if (!status || !option) throw new CliError('not-tracker', 'the base has no status «Duplicate»');
  const ref = flag(call.input, 'of')?.trim();
  if (!ref) throw refuse('validation', 'of is needed: the row this one repeats, by id, number or title');
  const of = await rowIn(call, row.baseId, ref, 'of');
  if (of.id === row.id) throw new CliError('bad-value', 'a row is no duplicate of itself');
  const link = rowLink(of.id, of.title);
  const changes = new Map<FieldSchema, unknown>([
    [field, field.limit === 'one' ? link : [link]],
    [status, option.name],
  ]);
  noLoop(call, field, row.id, link);
  const set = setSteps(call, row, null, changes);
  await checkRev(call, row, [field.id, status.id]);
  return {
    answer: {
      oid: call.oid,
      changed: set.steps.length > 0,
      row: rowSummary(call, row),
      of: rowSummary(call, of),
    },
    plan: planOf(call, 'row-duplicate', row.baseId, row.id, set.steps),
  };
}

/**
 * `row-text` (linear-parity P5): the whole text, with the fingerprint of the text read (`textHash` of `row`); a
 * piece at the start; a piece replaced, found exactly once. The text of a page the world has only by its
 * fingerprint is changed only whole or at the start.
 */
async function rowText(call: Call): Promise<Planned> {
  const row = await namedRow(call);
  writable(call, row.baseId);
  await checkUnused(call, [row.baseId], row);
  const how = flag(call.input, 'how')?.trim();
  if (!how || !(TEXT_HOWS as readonly string[]).includes(how))
    throw refuse('validation', `how is one of ${TEXT_HOWS.join(', ')}`);
  const text = textOf(call.input, 'text');
  if (text === undefined) throw refuse('validation', 'text is needed');
  if (how === 'start' && !text.trim()) throw refuse('validation', 'text is empty');
  const now = await call.world.text(row.baseId, row.id);
  let was = now.hash;
  let piece: string | undefined;
  if (how === 'whole') {
    const hash = flag(call.input, 'hash')?.trim();
    if (!hash)
      throw refuse(
        'validation',
        'hash is needed: the textHash of the text read (row), whole text replaces it',
      );
    if (hash !== now.hash)
      throw refuse('stale', 'the text changed since it was read', { field: 'text', textHash: now.hash });
    was = hash;
  } else if (how === 'replace') {
    piece = textOf(call.input, 'piece');
    if (!piece)
      throw refuse('validation', 'piece is needed: the text to replace, found in the page exactly once');
    if (now.body === null)
      throw refuse(
        'too-large',
        `the page is ${now.length} characters: only whole text or a start is written here`,
      );
    const found = countPiece(now.body, piece);
    if (found !== 1)
      throw refuse(
        'text-anchor',
        found ? 'the piece is in the page more than once' : 'the piece is not in the page',
        {
          found,
        },
      );
  }
  await checkRev(call, row, [], true);
  const edit = { how: how as TextHow, text, ...(piece !== undefined ? { piece } : {}), was };
  const after = now.body === null ? null : editText(now.body, edit);
  const body = after && 'body' in after ? after.body : null;
  if (body !== null && body.length > TEXT_MAX)
    throw refuse('too-large', `the text would be ${body.length} characters, at most ${TEXT_MAX}`);
  const changed = body === null || body !== now.body;
  return {
    answer: {
      oid: call.oid,
      changed,
      row: rowSummary(call, row),
      ...(body !== null ? { textHash: textHash(body), textLength: body.length } : {}),
    },
    plan: changed ? planOf(call, 'row-text', row.baseId, row.id, [{ k: 'text', ...edit }]) : null,
  };
}

/** The text of a comment: trimmed, not empty, at most `COMMENT_MAX` characters, as the comment field takes it. */
function commentText(input: OpsInput): string {
  const text = textOf(input, 'text')?.trim();
  if (!text) throw new CliError('bad-text');
  if (text.length > COMMENT_MAX)
    throw new CliError('too-long', `${text.length} characters, at most ${COMMENT_MAX}`);
  return text;
}

/** A comment of the row by its id: the id of any version of it. */
function commentOf(call: Call, row: RowAt, id: string, missing: 'no-comment' | 'no-thread'): FileComment {
  const found = call.world.comments(row.baseId, row.id).find((c) => c.id === id || c.first === id);
  if (!found) throw new CliError(missing, id);
  return found;
}

/** `row-comment`: a comment of the agent, of a kind, an answer in a thread; a verdict only from the reviewer. */
async function rowComment(call: Call): Promise<Planned> {
  const row = await namedRow(call);
  await checkUnused(call, [], row);
  const text = commentText(call.input);
  const kindText = flag(call.input, 'kind')?.trim() || null;
  if (kindText !== null && !(COMMENT_KINDS as readonly string[]).includes(kindText))
    throw refuse('validation', `kind is one of ${COMMENT_KINDS.join(', ')}`);
  const kind = kindText as CommentKind | null;
  if (kind === 'verdict') mayGiveVerdict(call.caller);
  const threadId = flag(call.input, 'thread')?.trim() || null;
  let thread: string | undefined;
  if (threadId !== null) {
    const first = commentOf(call, row, threadId, 'no-thread');
    thread = first.thread ?? first.first ?? first.id;
  }
  const step: PlanStep = { k: 'comment', text, ...(kind ? { kind } : {}), ...(thread ? { thread } : {}) };
  return {
    answer: {
      oid: call.oid,
      changed: true,
      row: rowSummary(call, row),
      comment: {
        text,
        role: authorName(call.caller),
        ...(kind ? { kind } : {}),
        ...(thread ? { thread } : {}),
      },
    },
    plan: planOf(call, 'row-comment', row.baseId, row.id, [step]),
  };
}

/** `comment-edit`: the caller's own comment gets a new text; anyone else's is refused (`not-author`). */
async function commentEdit(call: Call): Promise<Planned> {
  const row = await namedRow(call);
  await checkUnused(call, [], row);
  const id = flag(call.input, 'comment')?.trim();
  if (!id) throw refuse('validation', 'comment is needed: its id');
  const comment = commentOf(call, row, id, 'no-comment');
  ownComment(call.caller, comment);
  const text = commentText(call.input);
  const first = comment.first ?? comment.id;
  const changed = text !== comment.text;
  return {
    answer: { oid: call.oid, changed, row: rowSummary(call, row), comment: { id: first, text } },
    plan: changed
      ? planOf(call, 'comment-edit', row.baseId, row.id, [{ k: 'comment-edit', id: comment.id, first, text }])
      : null,
  };
}

const PLANNERS: Readonly<Record<WriteOp, (call: Call) => Promise<Planned>>> = {
  'row-new': rowNew,
  'row-set': rowSet,
  'task-take': taskTake,
  'row-link': linkRow,
  'row-pr': rowPr,
  'row-duplicate': rowDuplicate,
  'row-text': rowText,
  'row-comment': rowComment,
  'comment-edit': commentEdit,
};

/**
 * A writing operation by name: its answer and its plan. The input is checked first — its keys, the caller's right
 * to write, the operation key, a repeat, text that looks like a key — then the row, the values and the version. Every
 * refusal is an `OpsError`. `memory` — the calls remembered by their key (the service's); without it a repeat is
 * refused when its key is present in the log or comments and its input cannot be verified.
 */
export async function callWrite(
  name: OpName | 'task-done',
  world: OpsWorld,
  caller: OpsCaller,
  input: OpsInput,
  memory?: OpsMemory,
): Promise<WriteResult> {
  try {
    if ((name === 'task-done' && caller.via !== 'cmd') || (name !== 'task-done' && !isWriteOp(name)))
      throw refuse('not-found', `${name} is not a writing operation`);
    onlyKeys(input, name === 'task-done' ? ['row', 'base', 'idem'] : KEYS[name]);
    mayWrite(world, caller);
    const oid = operationKey(input, caller, world.now());
    const print = inputPrint(name, caller, input);
    const known = await memory?.recall(oid, print);
    if (known) {
      if (known.print !== print) throw refuse('idem-mismatch', oid);
      return { answer: known.answer, plan: null, print, repeat: true };
    }
    const { idem: _idem, ...rest } = input;
    const secret = secretPlace(rest);
    if (secret)
      throw refuse('secret-like', secret.place || 'the input', { field: secret.place, kind: secret.kind });
    const seen = new Seen(world);
    const call: Call = { world, seen, reading: new Reading(seen), caller, oid, input };
    const out = await (name === 'task-done' ? taskDone(call) : PLANNERS[name](call));
    // One operation fits one answer of the service: a larger one would hold back every operation behind it.
    if (out.plan && planBytes(out.plan) > OP_BYTES_MAX)
      throw refuse(
        'too-large',
        `the change is ${planBytes(out.plan)} bytes, at most ${OP_BYTES_MAX}: write it in parts`,
      );
    return { ...out, print };
  } catch (error) {
    throw asRefusal(error);
  }
}
