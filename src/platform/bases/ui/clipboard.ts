// Ctrl+C, Ctrl+V and Delete over the cells of a table view (G20, core/bases/paste.ts): what goes to the clipboard,
// and the writes of a paste or a clearing — through the module's undo stack as one step, with «Undo» in their
//                                                                                                                
// through the row writers. If a destination changes, the paste stops; completed writes form one undo step.
import { Notice, type TFile } from 'obsidian';
import { noteKey, nextColor, READ_ONLY_TYPES, type FieldType } from '../../../core/bases/fields.ts';
import { canAddOption } from '../../../core/bases/limits.ts';
import {
  emptyValue,
  pastePlan,
  pasteRefusal,
  parseTsv,
  tsvText,
  COPY_ROWS_MAX,
  type PasteColumn,
} from '../../../core/bases/paste.ts';
import type { Cell, Rect } from '../../../core/bases/cell-nav.ts';
import { t } from '../../../core/i18n/dict/bases-keys.ts';
import { relationLinks } from './csv-import.ts';
import { oneRepeatNotice, type Db } from './db.ts';
import { asStep, history, historyOf, holdUndoWhile, takeBack, undoNotice, type Change } from './history.ts';
import type { History } from '../../../core/bases/history.ts';
import { pasteTarget, type PasteRows } from './paste-target.ts';
import { progressNotice } from './progress.ts';

/** Types a paste or Delete never writes, beside the read-only ones: files (their own panel) and a repeat. */
const NOT_PASTED: readonly FieldType[] = ['files', 'repeat'];

/** Whether a cell of `prop` is written by a paste or cleared by Delete: not the title, a computed value or files. */
export function writable(db: Db, prop: string): boolean {
  const s = db.schema(prop);
  if (noteKey(prop) === null || s.reverseOf) return false;
  return !READ_ONLY_TYPES.includes(s.type) && !NOT_PASTED.includes(s.type);
}

/** The columns of a paste as the reading of a pasted text sees them; `null` — a column it does not write. */
export function pasteColumns(db: Db, props: readonly string[]): PasteColumn[] {
  return props.map((p) => {
    if (!writable(db, p)) return null;
    const s = db.schema(p);
    return {
      key: noteKey(p)!,
      name: db.displayName(p),
      type: s.type,
      options: s.options,
      format: s.format,
      limit: s.limit,
      people: s.people,
      ...(s.type === 'date' && s.end ? { end: s.end } : {}),
    };
  });
}

/** The text of cells for the clipboard: rows by line breaks, columns by tabs, each cell as a spreadsheet takes it. */
export function copyText(
  files: readonly TFile[],
  props: readonly string[],
  text: (file: TFile, prop: string) => string,
): string {
  if (files.length > COPY_ROWS_MAX) new Notice(t('copyCut', { max: COPY_ROWS_MAX, total: files.length }));
  return tsvText(files.slice(0, COPY_ROWS_MAX).map((f) => props.map((p) => text(f, p))));
}

/** One sentence after another, each a whole phrase of the dictionary. */
const sentences = (...parts: (string | null)[]): string => parts.filter(Boolean).join(' ');

/**
 * Pastes `text` from `start`: right and down over `rows` × `props`, or into every cell of `fill` when it is one
 * value. One step of undo; options a select gets are added to its field first and are not undone (as «Rows from
 * CSV» adds them), the notice says so. Resolves when written.
 */
export async function pasteText(
  db: Db,
  input: string | (() => Promise<string>),
  rows: PasteRows,
  props: readonly string[],
  start: Cell,
  fill: Rect | null,
  shown?: (path: string, prop?: string) => boolean,
): Promise<void> {
  const stack = historyOf(db.store);
  if (pasteRunning(stack) || db.rowRefused()) return;
  running.add(stack);
  try {
    props = [...props];
    start = { ...start };
    fill = fill && { ...fill };
    const rowCount = rows.length;
    const target = pasteTarget(db, rows, props, start, fill, shown);
    const columns = pasteColumns(db, props);
    const text = typeof input === 'string' ? input : await input();
    await applyPaste(db, text, rowCount, props, start, fill, target, columns);
  } finally {
    running.delete(stack);
  }
}

async function applyPaste(
  db: Db,
  text: string,
  rowCount: number,
  props: readonly string[],
  start: Cell,
  fill: Rect | null,
  target: ReturnType<typeof pasteTarget>,
  columns: PasteColumn[],
): Promise<void> {
  if (db.rowRefused()) return;
  const table = parseTsv(text);
  if (!table.length) return;
  const refusal = pasteRefusal(table);
  if (refusal) {
    const key = refusal.kind === 'rows' ? 'pasteTooManyRows' : 'pasteTooLong';
    new Notice(t(key, { count: refusal.count, max: refusal.max }), 0);
    return;
  }
  const plan = pastePlan(table, start, rowCount, columns, relationLinks(db), fill);
  if (plan.newOptions.size && db.structureRefused()) return;
  if (!plan.writes.length) {
    new Notice(
      sentences(
        plan.readOnly && !plan.notFit && !plan.cut ? t('pasteNothing') : null,
        plan.notFit ? t('pasteNotFit', { count: plan.notFit }) : null,
        plan.cut ? t('pasteCut', { count: plan.cut }) : null,
      ),
    );
    return;
  }
  // Each row's cells in one rewrite of its note, what was there read for all of them first (review b1, S1).
  // A date's end goes with it, unless its end's own column is pasted too: that value stands, written once.
  const byRow = new Map<number, Map<string, unknown>>();
  const ends = new Map<number, Map<string, unknown>>();
  const counts = new Map<TFile, number>();
  for (const w of plan.writes) {
    const prop = props[w.col];
    const column = columns[w.col];
    const file = target.targets.get(w.row);
    if (file) counts.set(file, (counts.get(file) ?? 0) + 1);
    if (!prop) continue;
    let values = byRow.get(w.row);
    if (!values) byRow.set(w.row, (values = new Map<string, unknown>()));
    values.set(prop, w.value);
    if (column?.end && w.end !== undefined) {
      let end = ends.get(w.row);
      if (!end) ends.set(w.row, (end = new Map<string, unknown>()));
      end.set(`note.${column.end}`, w.end);
    }
  }
  for (const [row, end] of ends) {
    const values = byRow.get(row)!;
    for (const [prop, value] of end) if (!values.has(prop)) values.set(prop, value);
  }
  // A grouped view can show the same file more than once. Resolve its writes in displayed order, once.
  const writes = new Map<TFile, Map<string, unknown>>();
  for (const [row, values] of byRow) {
    const file = target.targets.get(row);
    if (!file || !target.guards.get(file)!([...values.keys()], db.frontmatter(file))) {
      new Notice(t('pasteChanged'));
      return;
    }
    const merged = writes.get(file);
    if (merged) for (const [prop, value] of values) merged.set(prop, value);
    else writes.set(file, values);
  }
  // New options first, as the CSV import adds them: a value of an option the field does not have is no value.
  let added = 0;
  for (const [key, names] of plan.newOptions) {
    const prop = `note.${key}`;
    const field = db.schema(prop);
    const owner = [...writes.keys()].find((file) => writes.get(file)!.has(prop));
    if (!owner || !target.guards.get(owner)!([prop], db.frontmatter(owner))) {
      new Notice(sentences(t('pasteChanged'), added ? t('pasteNewOptions', { count: added }) : null));
      return;
    }
    // A people field takes the vault's people only (pastePlan): a pasted name makes no person.
    if (field.people) continue;
    const options = [...(field.options ?? [])];
    for (const name of names) {
      if (!canAddOption(options.length)) break;
      options.push({ name, color: nextColor(options, name) });
    }
    const next = { ...field, options };
    target.fields.set(prop, structuredClone(next));
    try {
      await db.store.saveField(db.baseId, next);
      added += options.length - (field.options?.length ?? 0);
    } catch {
      new Notice(sentences(t('pasteChanged'), added ? t('pasteNewOptions', { count: added }) : null));
      return;
    }
  }
  const progress = progressNotice((done, total) => t('pasteProgress', { done, total }));
  let done = 0;
  let stopped = false;
  const changes = await oneRepeatNotice(() =>
    asStep(async (step) => {
      try {
        if (added)
          step.record({
            kind: 'run',
            undo: async () => void new Notice(t('pasteUndone', { count: added })),
            redo: async () => undefined,
          });
        for (const [file, values] of writes) {
          const guard = target.guards.get(file)!;
          try {
            await db.writeRow(file, [...values], step, undefined, undefined, { paste: guard });
          } catch {
            stopped = true;
            break;
          }
          done += counts.get(file)!;
          progress.step(done, plan.writes.length);
        }
      } finally {
        progress.close();
      }
    }, historyOf(db.store)),
  );
  notice(
    sentences(
      stopped ? t('pasteChanged') : t('pasted', { count: plan.writes.length }),
      plan.readOnly ? t('pasteReadOnly', { count: plan.readOnly }) : null,
      plan.notFit ? t('pasteNotFit', { count: plan.notFit }) : null,
      plan.cut ? t('pasteCut', { count: plan.cut }) : null,
      added ? t('pasteNewOptions', { count: added }) : null,
    ),
    changes,
  );
}

/**
 * The undo stacks a paste is being written into: a second Ctrl+V, Ctrl+Z or Ctrl+Shift+Z in that module waits for
 * its end (cell-nav.ts, history.ts); another module's are not held (G02).
 */
const running = new Set<History<Change>>();

/** Whether a paste is being written into `stack` (Bases' by default); `true` — the notice saying so is shown. */
export function pasteRunning(stack: History<Change> = history): boolean {
  const busy = running.has(stack);
  if (busy) new Notice(t('pasteRunning'));
  return busy;
}
holdUndoWhile(pasteRunning);

/**
 * Delete over cells: each writable one that holds a value is emptied, as one step of undo — a row's cells in one
 * rewrite of its note. Several cells get a notice with «Undo»; the title and computed values are left as they are.
 */
export async function clearCells(db: Db, cells: readonly { file: TFile; prop: string }[]): Promise<void> {
  const todo = cells.filter(({ file, prop }) => writable(db, prop) && !isEmpty(db.raw(file, prop)));
  if (!todo.length || db.rowRefused()) return;
  const byRow = new Map<TFile, [string, unknown][]>();
  for (const { file, prop } of todo) {
    const s = db.schema(prop);
    let values = byRow.get(file);
    if (!values) byRow.set(file, (values = []));
    values.push([prop, emptyValue({ type: s.type, limit: s.limit })]);
    // A date's end goes with it: an end left alone would come back with the next start.
    if (s.type === 'date' && s.end && !isEmpty(db.raw(file, `note.${s.end}`)))
      values.push([`note.${s.end}`, null]);
  }
  const changes = await asStep(async (step) => {
    for (const [file, values] of byRow) await db.writeRow(file, values, step).catch(() => undefined);
  }, historyOf(db.store));
  if (todo.length > 1) notice(t('cellsCleared', { count: todo.length }), changes);
}

/** A value an emptied cell already has. */
function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length);
}

function notice(text: string, changes: readonly Change[]): void {
  if (changes.length) undoNotice(text, () => takeBack(changes));
  else new Notice(text);
}
