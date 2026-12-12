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
import { roleTypeRefusal } from '../../../core/bases/base-role.ts';
import { t as tr } from '../../../core/i18n/dict/bases-roles.ts';
import { Notice, TFile, TFolder } from 'obsidian';
import {
  fullProp,
  isStampType,
  menuType,
  noteKey,
  STAMP_PROPS,
  typeLabel,
  type FieldSchema,
  type FieldType,
  type MenuType,
  type SelectOption,
  type StampType,
} from '../../../core/bases/fields.ts';
import { toStatusOptions } from '../../../core/bases/status.ts';
import {
  bothSides,
  convertedValue,
  hasOptions,
  inPortions,
  MASS_PORTION,
  patchOptionRename,
  planEdits,
  removedField,
  removedValue,
  renamedField,
  renamedValue,
  retypedField,
  sameValue,
  undoEdits,
  valuesMet,
  type RowEdit,
} from '../../../core/bases/mass-edit.ts';
import { labelsField, tagsMoved } from '../../../core/bases/labels.ts';
import { TAGS_KEY, TAGS_PROP, tagList } from '../../../core/bases/tags.ts';
import { asList, isEmpty } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as ts } from '../../../core/i18n/dict/bases-stamps.ts';
import { stampConvertible } from '../../../core/bases/stamps.ts';
import { layoutRenamed, layoutWithout } from '../../../core/bases/page.ts';
import { endKeyFor } from '../../../core/bases/date-value.ts';
import { basePaths, DELETED, fieldPath } from '../../../core/bases/paths.ts';
import { baseAndViews } from '../backup.ts';
import { rowTemplates } from '../row-templates.ts';
import { filesShowing, removePropInFile, stampPropInFile, unstampPropInFile } from '../yaml.ts';
import { recordFixed } from '../../files/undo.ts';
import type { Db } from './db.ts';
import { fence, historyOf, undo as undoStep, undoNotice, type Change } from './history.ts';
import { progressNotice } from './progress.ts';
import { showUndoNotice } from '../../undo-notice.ts';
import { receiptAfterHumanEdit, rowProperties, rowRevertGuard } from '../row-receipt-restore.ts';

/** How long the notice with «Undo» stays after a mass edit. */
const DONE_NOTICE_MS = 15_000;
/** Pause between portions: the window draws and answers. */
const PAUSE_MS = 16;

let held = 0;
const waiting = new Set<() => void>();

/** Whether views hold their full redraws: a mass edit is writing rows. */
export const redrawsHeld = (): boolean => held > 0;

/** Runs `redraw` once the mass edit is over (once per caller, however often asked). */
export function redrawWhenReleased(redraw: () => void): void {
  waiting.add(redraw);
}

function holdRedraws(): () => void {
  held++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held--;
    if (held) return;
    const runs = [...waiting];
    waiting.clear();
    for (const run of runs) {
      try {
        run();
      } catch (error) {
        console.error('Buba: view not redrawn after a mass edit', error);
      }
    }
  };
}

let running = false;

/** A mass edit: the rows it writes, the field before and after, its words and what follows the field. */
export interface MassEdit {
  edits: RowEdit<TFile>[];
  /** The field as it is and as the edit leaves it (same id; the property may change: values into tags). */
  field?: { before: FieldSchema; after: FieldSchema };
  /** The two names this option rename owns in the schema. */
  rename?: readonly [string, string];
  /** «Renaming … k of n». */
  progress: (done: number, total: number) => string;
  /** «… in n rows», the notice at the end. */
  done: (count: number) => string;
  /** After the rows and the field are written: the color rules, the `.base` file. */
  then?: () => void | Promise<void>;
  /** The same, undone. */
  undoThen?: () => void | Promise<void>;
  /**
   * Made by the module itself at start (tags into «Labels», «Repeat» into templates): only its notice's «Undo»
   * takes it back — it is not on the module's undo stack, or the person's first Ctrl+Z in a view would undo an edit
   * they never made.
   */
  startup?: boolean;
  /** The values already shown ahead (`Store.showAhead`), when the edit shows them before it starts. */
  shown?: Shown;
}

type Shown = ReturnType<Db['store']['showAhead']>;

const pause = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, PAUSE_MS));

/**
 * Writes the rows of `edits` in portions between the field `first` (both sides) and `last` (as it ends); views
 * redraw once at the end. Returns what was written and what Obsidian refused.
 */
async function apply(
  db: Db,
  edits: readonly RowEdit<TFile>[],
  field: { first: FieldSchema; last: FieldSchema } | null,
  text: (done: number, total: number) => string,
  then: (() => void | Promise<void>) | undefined,
  shown?: Shown,
  reverting = false,
  claims?: ReadonlyMap<TFile, unknown>,
  requireComplete = false,
  compareValues = false,
): Promise<{ done: RowEdit<TFile>[]; failed: RowEdit<TFile>[] }> {
  db.store.refuse(db.baseId, 'structure-write');
  const release = holdRedraws();
  const progress = progressNotice(text);
  const guards = new Map(
    (reverting ? edits : []).map((e) => [
      e,
      claims
        ? rowRevertGuard(db.store, e.row, e.before, claims.get(e.row))
        : rowRevertGuard(db.store, e.row, e.before),
    ]),
  );
  //                                                                                 
  const ahead = shown ?? db.store.showAhead(edits);
  try {
    if (field) await db.store.saveField(db.baseId, field.first);
    const run = await inPortions(
      edits,
      MASS_PORTION,
      async (e) => {
        let ok = false;
        try {
          // An option renamed, a type changed: the module rewrites values it already had — no edit of the row, its
          // «Last edited» stays (G22), as Notion's after an option is renamed.
          await db.store.writeMany(e.row, e.after, {
            stamp: false,
            ...(reverting
              ? { guard: guards.get(e) }
              : compareValues
                ? {
                    guard: (actual: Record<string, unknown>) =>
                      Object.entries(e.before).every(([key, before]) => sameValue(actual[key], before)),
                  }
                : {}),
            ...(reverting ? { author: { ...db.store.author?.(), via: 'revert' as const } } : {}),
          });
          ok = true;
        } catch (error) {
          console.error(`Buba: mass edit of ${e.row.path} not written`, error);
          throw error;
        } finally {
          ahead.done(e.row, ok);
        }
      },
      (handled, total) => progress.step(handled, total),
      pause,
    );
    if (requireComplete && run.failed.length) return run;
    if (field) await db.store.saveField(db.baseId, field.last);
    await then?.();
    return run;
  } finally {
    ahead.rest();
    progress.close();
    release();
  }
}

/** The notice at the end: what was done with «Undo», then what was skipped or failed, a line each. */
function doneNotice(
  lines: readonly string[],
  failed: number,
  undo: (() => void) | null,
  /** «Undo» after the last line, not the first: it takes back every line (the edits made at start, F8). */
  undoLast = false,
): Notice {
  const body = createFragment((f) => {
    let head = f.createDiv();
    head.createSpan({ text: lines[0] ?? '' });
    for (const line of lines.slice(1)) {
      const row = f.createDiv();
      row.createSpan({ text: line });
      if (undoLast) head = row;
    }
    if (failed) f.createDiv({ text: t('massFailed', { count: failed }) });
    if (!undo) return;
    head.createSpan({ text: ' ' });
    const a = head.createEl('a', { cls: 'buba-base-notice-undo', text: t('undoAction'), href: '#' });
    a.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      notice.hide();
      undo();
    });
  });
  const notice = undo ? showUndoNotice(body, DONE_NOTICE_MS) : new Notice(body, DONE_NOTICE_MS);
  return notice;
}

/** The field's two writes of an edit from `from` to `to`: both sides first when the property stays, as it ends last. */
function sidesOf(from: FieldSchema, to: FieldSchema): { first: FieldSchema; last: FieldSchema } {
  return from.prop === to.prop ? { first: bothSides(from, to), last: to } : { first: from, last: to };
}

/** Whether a mass edit is running: another one waits, with a notice. */
export const massBusy = (): boolean => running;

/** A mass edit's rows, field and words, and the rows it wrote: what its undo and redo replay. */
interface Done {
  db: Db;
  edit: MassEdit;
  rows: RowEdit<TFile>[];
  claims?: Map<TFile, unknown>;
  /** A rename can be retried with both names still available after a refused row or schema write. */
  pendingRename?: { phase: 'rows' | 'rules'; written: RowEdit<TFile>[] };
}

/** A failed write clears the overlay before Obsidian indexes the note again. Read the
 * physical value before deciding to skip that row or to retire an option used elsewhere. */
async function storedOptionValues(db: Db, key: string): Promise<Map<TFile, unknown>> {
  const values = new Map<TFile, unknown>();
  const rows = db.store.rows(db.baseId);
  for (let at = 0; at < rows.length; at += MASS_PORTION) {
    await Promise.all(
      rows.slice(at, at + MASS_PORTION).map(async (row) => {
        const fm = rowProperties(await db.app.vault.cachedRead(row));
        if (!fm) throw new Error(t('optionRenameConflict'));
        values.set(row, fm[key]);
      }),
    );
  }
  return values;
}

/** Replay an option rename against the current field. Both names remain valid until all owned
 * rows are durable and no independent row still needs the name that would be removed. */
async function replayRename(
  d: Done,
  back: boolean,
  source: FieldSchema,
  target: FieldSchema,
  names: readonly string[],
) {
  const { db } = d;
  const key = noteKey(source.prop)!;
  const stage = bothSides(source, target);
  const removed = names.filter(
    (name) => source.options?.some((o) => o.name === name) && !target.options?.some((o) => o.name === name),
  );
  const conflict = () => new Error(t('optionRenameConflict'));
  const field = (expected: FieldSchema, next: FieldSchema) => {
    const result = patchOptionRename(db.schema(source.prop), expected, next, names);
    if (!result) throw conflict();
    return result;
  };
  const assertRows = (values: Map<TFile, unknown>, edits: RowEdit<TFile>[]) => {
    const planned = new Map(edits.map((e) => [e.row, e.after[key]]));
    for (const [row, stored] of values) {
      const value = planned.has(row) ? planned.get(row) : stored;
      if (removed.some((name) => asList(value).includes(name))) throw conflict();
    }
  };
  const written = d.pendingRename?.written ?? [];
  const completed = new Set(written.map((e) => e.row));
  const values = await storedOptionValues(db, key);
  const plan = undoEdits(
    d.rows.filter((e) => !completed.has(e.row)),
    (row) => (values.has(row) ? { [key]: values.get(row) } : null),
  );
  const release = holdRedraws();
  try {
    if (!d.pendingRename) {
      field(source, target); // Catch an ownership conflict before the first row is touched.
      assertRows(values, plan.edits);
      await db.store.saveField(db.baseId, field(source, stage), undefined, true);
      d.pendingRename = { phase: 'rows', written };
    }
    if (d.pendingRename.phase === 'rows') {
      field(stage, target);
      assertRows(values, plan.edits);
      const run = await apply(
        db,
        plan.edits,
        null,
        (n, total) => t(back ? 'massUndoProgress' : 'massRedoProgress', { done: n, total }),
        undefined,
        undefined,
        true,
        d.claims,
      );
      written.push(...run.done);
      if (run.failed.length) throw new Error(t('massFailed', { count: run.failed.length }));
      if (removed.length) assertRows(await storedOptionValues(db, key), []);
      await db.store.saveField(db.baseId, field(stage, target), undefined, true);
      d.pendingRename.phase = 'rules';
    }
    await (back ? d.edit.undoThen : d.edit.then)?.();
    delete d.pendingRename;
    return { rows: written, skipped: plan.skipped.length, failed: 0 };
  } finally {
    release();
  }
}

/**
 * Replays edits backwards (`back`) or forwards, for the rows still as the last run left them; the rest are skipped
 * and counted. Returns the rows written, the next replay's. The caller holds the lock.
 */
async function replay(
  d: Done,
  back: boolean,
): Promise<{ rows: RowEdit<TFile>[]; skipped: number; failed: number }> {
  const f = d.edit.field;
  if (f && d.edit.rename)
    return replayRename(d, back, back ? f.after : f.before, back ? f.before : f.after, d.edit.rename);
  // An aside can move back before the type change is undone. Its old-path overlay is no longer authoritative.
  const stored = new Map<TFile, Record<string, unknown> | null>();
  if (f && f.before.type !== f.after.type)
    for (let at = 0; at < d.rows.length; at += MASS_PORTION)
      await Promise.all(
        d.rows.slice(at, at + MASS_PORTION).map(async ({ row }) => {
          if (d.db.app.vault.getFileByPath(row.path) === row)
            stored.set(row, rowProperties(await d.db.app.vault.cachedRead(row)));
        }),
      );
  const plan = undoEdits(d.rows, (row) =>
    d.db.app.vault.getFileByPath(row.path) === row
      ? stored.has(row)
        ? stored.get(row)!
        : d.db.store.frontmatter(row)
      : null,
  );
  const run = await apply(
    d.db,
    plan.edits,
    f ? (back ? sidesOf(f.after, f.before) : sidesOf(f.before, f.after)) : null,
    (n, total) => t(back ? 'massUndoProgress' : 'massRedoProgress', { done: n, total }),
    back ? d.edit.undoThen : d.edit.then,
    undefined,
    true,
    d.claims,
  );
  return { rows: run.done, skipped: plan.skipped.length, failed: run.failed.length };
}

/**
 * One step of the module's undo for mass edits done together (one edit, or a person renamed in every base), and
 * the «Undo» of their notice: Ctrl+Z and the notice undo the same once. `after` / `afterUndo` — what follows the
 * rows (a person's file renamed back).
 */
function recordMass(
  done: Done[],
  extra?: { redo: () => Promise<void>; undo: () => Promise<void> },
  quiet = false,
  onStack = true,
): { undo: () => void; notice: (n: Notice) => void } {
  for (const d of done)
    d.claims = new Map(
      d.rows.map((e) => [e.row, receiptAfterHumanEdit(d.db.store, e.row, Object.keys(e.after))]),
    );
  let undone = false;
  /** The notice of the edit, with its «Undo». */
  let shown: Notice | null = null;
  const run = async (back: boolean): Promise<void> => {
    if (running) throw new Error(t('massBusy'));
    for (const { db } of done) db.store.refuse(db.baseId, 'structure-write');
    running = true;
    try {
      let count = 0;
      let skipped = 0;
      let failed = 0;
      if (back) await extra?.undo();
      for (const d of back ? [...done].reverse() : done) {
        const r = await replay(d, back);
        d.rows = r.rows;
        count += r.rows.length;
        skipped += r.skipped;
        failed += r.failed;
      }
      if (!back) await extra?.redo();
      undone = back;
      // Undone by Ctrl+Z: the notice's «Undo» would do nothing now, so the notice goes rather than look alive.
      if (back) shown?.hide();
      if (quiet) return;
      const lines = [t(back ? 'massUndone' : 'massRedone', { count })];
      if (skipped) lines.push(t('massSkipped', { count: skipped }));
      doneNotice(lines, failed, null);
    } finally {
      running = false;
    }
  };
  const change: Change = { kind: 'run', undo: () => run(true), redo: () => run(false) };
  const history = historyOf(done[0]?.db.store);
  if (onStack) history.record(change);
  const undo = () => {
    if (undone) return;
    if (!onStack) {
      run(true).catch((error: unknown) => {
        console.error('Buba: mass edit not undone', error);
        new Notice(error instanceof Error ? error.message : String(error));
      });
      return;
    }
    // The last step: the module's undo, so Ctrl+Shift+Z redoes it. Steps came after it: undone here, and gone
    // from the stack, so Ctrl+Z does not undo it a second time.
    if (history.isLast(change)) return void undoStep(history);
    run(true)
      .then(() => history.forget(change))
      .catch((error: unknown) => {
        console.error('Buba: mass edit not undone', error);
        new Notice(error instanceof Error ? error.message : String(error));
      });
  };
  return { undo, notice: (n: Notice) => void (shown = n) };
}

/** The edits made at start while `oneStartupNotice` runs: told by one notice, undone by its one «Undo». */
let gathered: { parts: Done[]; lines: string[]; failed: number } | null = null;

/**
 * Runs `moves` — the module's own edits at start (tags into «Labels», «Repeat» into templates), each base its own —
 * and tells them in one notice whose «Undo» takes them all back: a demo opened for the first time showed a notice
 * per base (G02 review F8).
 */
export async function oneStartupNotice(moves: () => Promise<void>, signal?: AbortSignal): Promise<void> {
  const mine: { parts: Done[]; lines: string[]; failed: number } = { parts: [], lines: [], failed: 0 };
  gathered = mine;
  try {
    await moves();
  } finally {
    if (gathered === mine) gathered = null;
    if (!signal?.aborted && mine.parts.length) {
      const step = recordMass(mine.parts, undefined, false, false);
      step.notice(doneNotice(mine.lines, mine.failed, step.undo, true));
    }
  }
}

/**
 * Runs a mass edit: the field with both sides, the rows in portions, the field as it ends, then `then`. A step goes
 * on the module's undo stack and a stop on Buba's; the notice at the end undoes it. `false` — another mass edit is
 * running.
 */
export async function runMassEdit(db: Db, edit: MassEdit, requireComplete = false): Promise<boolean> {
  if (db.structureRefused()) {
    edit.shown?.rest();
    return false;
  }
  if (running) {
    edit.shown?.rest();
    new Notice(t('massBusy'));
    return false;
  }
  running = true;
  let run: { done: RowEdit<TFile>[]; failed: RowEdit<TFile>[] };
  const f = edit.field;
  try {
    // Both sides only when the field keeps its property: values moved into tags change it, and their old
    // property is written away row by row.
    run = await apply(
      db,
      edit.edits,
      f ? sidesOf(f.before, f.after) : null,
      edit.progress,
      edit.then,
      edit.shown,
      false,
      undefined,
      requireComplete,
      !!f && f.before.type !== f.after.type,
    );
  } finally {
    running = false;
  }
  // No row changed (an option no row holds, a type no value converts to): the field alone, no notice — but still
  // the last step, so Ctrl+Z takes back the field and not the step before it.
  if (!edit.edits.length) {
    if (f && JSON.stringify(f.before) !== JSON.stringify(f.after))
      recordMass([{ db, edit, rows: [] }], undefined, true, !edit.startup);
    return true;
  }
  if (edit.startup && gathered) {
    gathered.parts.push({ db, edit, rows: run.done });
    // A line a base: two alike lines said nothing of where.
    gathered.lines.push(`${db.baseName()}: ${edit.done(run.done.length)}`);
    gathered.failed += run.failed.length;
    return true;
  }
  if (!edit.startup) recordFixed(db.app);
  // A failed CLI option update leaves both names available. Undo/redo covers just the
  // rows actually written and the schema stage they reached. View rules still use the old name.
  const incomplete = requireComplete && run.failed.length > 0;
  const recorded =
    incomplete && f
      ? {
          ...edit,
          field: { before: f.before, after: sidesOf(f.before, f.after).first },
          then: undefined,
          undoThen: undefined,
        }
      : edit;
  const step = recordMass([{ db, edit: recorded, rows: run.done }], undefined, false, !edit.startup);
  step.notice(doneNotice([edit.done(run.done.length)], run.failed.length, step.undo));
  if (incomplete)
    throw new Error(
      `Option update wrote ${run.done.length} of ${edit.edits.length} rows. Failed rows: ${run.failed.length}. Previous options are still available.`,
    );
  return true;
}

// ---------- the edits ----------

/**
 * The field as it is now, a copy: the menus hold the store's own option objects and change them in place (the
 * option editor's name), and the undo must restore the field as it was.
 */
const fieldNow = (db: Db, prop: string): FieldSchema => structuredClone(db.schema(prop));

/** The rows of the base set aside in its `deleted/<rowId>/<rowId>.md` (row-delete.ts), with their frontmatter. */
function asideRows(db: Db): { row: TFile; fm: Record<string, unknown> }[] {
  const dir = db.app.vault.getAbstractFileByPath(`${basePaths(db.baseId, db.store.root).dir}/${DELETED}`);
  if (!(dir instanceof TFolder)) return [];
  const out: { row: TFile; fm: Record<string, unknown> }[] = [];
  for (const folder of dir.children) {
    if (!(folder instanceof TFolder)) continue;
    const row = db.app.vault.getAbstractFileByPath(`${folder.path}/${folder.name}.md`);
    if (row instanceof TFile) out.push({ row, fm: db.store.frontmatter(row) });
  }
  return out;
}

/** The rows of the base with their frontmatter, for `planEdits`. */
function rowsOf(db: Db): { row: TFile; fm: Record<string, unknown> }[] {
  return db.store.rows(db.baseId).map((row) => ({ row, fm: db.store.frontmatter(row) }));
}

/**
 * The edit of option `from` renamed to `to` in the field and in every row; `to` an option already — `from` merged
 * into it. Conditional color rules comparing with the old name follow (spec addendum, item 4). `person` — a person
 * renamed (people-settings.ts): the words say «renamed» even when the field holds the new name already.
 */
function optionRenamed(
  db: Db,
  prop: string,
  key: string,
  from: string,
  to: string,
  person = false,
): MassEdit {
  const before = fieldNow(db, prop);
  const merge = !!before.options?.some((o) => o.name === to);
  const merged = merge && !person;
  const edits = planEdits(rowsOf(db), (fm) => {
    const next = renamedValue(fm[key], from, to);
    return next === undefined ? null : { [key]: next };
  });
  return {
    edits,
    field: { before, after: renamedField(before, from, to) },
    ...(person ? {} : { rename: [from, to] as const }),
    progress: (done, total) =>
      t(merged ? 'massMergeProgress' : 'massRenameProgress', { from, to, done, total }),
    done: (count) => t(merged ? 'massMerged' : 'massRenamed', { from, to, count }),
    then: () => db.view.renameInRules({ prop, from, to, what: 'value' }),
    // A merge cannot split its rules back: they stay with the option merged into.
    undoThen: merge ? undefined : () => db.view.renameInRules({ prop, from: to, to: from, what: 'value' }),
  };
}

/** Option `from` renamed to `to` in the field and in every row (`optionRenamed`). */
export function renameOption(
  db: Db,
  prop: string,
  from: string,
  to: string,
  requireComplete = false,
): Promise<boolean> {
  const key = noteKey(prop);
  if (!key || from === to) return Promise.resolve(false);
  return runMassEdit(db, optionRenamed(db, prop, key, from, to), requireComplete);
}

/* 
                                                                                                                    
                                                                                                                
                                                                                                                  
                                                             
 */
export async function renamePersonValues(
  fields: readonly { db: Db; prop: string }[],
  from: string,
  to: string,
  file: { save: () => Promise<void>; undo: () => Promise<void> },
): Promise<boolean> {
  if (running) {
    new Notice(t('massBusy'));
    return false;
  }
  running = true;
  const done: Done[] = [];
  let count = 0;
  let failed = 0;
  try {
    for (const { db, prop } of fields) {
      const key = noteKey(prop);
      if (!key) continue;
      const edit = optionRenamed(db, prop, key, from, to, true);
      const f = edit.field!;
      const run = await apply(db, edit.edits, sidesOf(f.before, f.after), edit.progress, edit.then);
      done.push({ db, edit, rows: run.done });
      count += run.done.length;
      failed += run.failed.length;
    }
    await file.save();
  } finally {
    running = false;
  }
  const app = fields[0]?.db.app;
  if (app && count) recordFixed(app);
  const step = recordMass(done, { undo: file.undo, redo: file.save });
  step.notice(doneNotice([t('massRenamed', { from, to, count })], failed, step.undo));
  return true;
}

/** Option `name` deleted: rows lose it first, then the field. */
export function deleteOption(db: Db, prop: string, name: string, requireComplete = false): Promise<boolean> {
  const key = noteKey(prop);
  if (!key) return Promise.resolve(false);
  const before = fieldNow(db, prop);
  const edits = planEdits(rowsOf(db), (fm) => {
    const next = removedValue(fm[key], name);
    return next === undefined ? null : { [key]: next };
  });
  return runMassEdit(
    db,
    {
      edits,
      field: { before, after: removedField(before, name) },
      progress: (done, total) => t('massDeleteProgress', { name, done, total }),
      done: (count) => t('massDeleted', { name, count }),
    },
    requireComplete,
  );
}

/**
 * The field's type changed, its values converted as Notion converts them (core `convertedValue`): a select-like
 * type gets the values met in the rows as options. `options` — the old options in the new type's form.
 */
export function changeType(
  db: Db,
  prop: string,
  type: FieldType,
  options: readonly SelectOption[] | undefined,
  /** Presentation and type flags saved in the same undoable schema change. */
  settings: Pick<FieldSchema, 'people' | 'showLabel'> = {},
): Promise<boolean> {
  const key = noteKey(prop);
  if (!key) return Promise.resolve(false);
  const before = fieldNow(db, prop);
  // A stamp's values are the module's (G22): never converted from or into a person's values.
  if (isStampType(type) || isStampType(before.type)) return Promise.resolve(false);
  const rows = [...rowsOf(db), ...asideRows(db)];
  const edits = planEdits(rows, (fm) => {
    const next = convertedValue(fm[key], before.type, type);
    return next === undefined ? null : { [key]: next };
  });
  const after = new Map(edits.map((e) => [e.row, e.after[key]]));
  const met = hasOptions(type)
    ? valuesMet(rows.map(({ row, fm }) => (after.has(row) ? after.get(row) : fm[key])))
    : [];
  const field = retypedField(before, type, options, met);
  if (settings.people === true) field.people = true;
  else if (settings.people === false) delete field.people;
  if (settings.showLabel) field.showLabel = true;
  const name = db.displayName(prop);
  return runMassEdit(db, {
    edits,
    field: { before, after: field },
    progress: (done, total) => t('massTypeProgress', { field: name, done, total }),
    done: (count) => t('massRetyped', { field: name, count }),
  });
}

/**
 * A type picked in the field menu (`MENU_TYPES`): «People» keeps a select or multi-select as it is and marks it
 * (the vault's people are its options; the names met in the rows join the people), any other type converts the
 * values (`changeType`). Leaving «People» for a select-like type gives the field the vault's people as its options.
 */
export async function retype(
  db: Db,
  prop: string,
  type: MenuType,
  property: 'new' | 'existing' = 'existing',
): Promise<boolean> {
  if (db.structureRefused()) return false;
  const cur = fieldNow(db, prop);
  if (menuType(cur) === type) return false;
  //                                                                                              
  const refused =
    roleTypeRefusal(db.store.base(db.baseId), cur) ??
    (cur.type === 'uid' || type === 'uid' ? tr('uidTypeFixed') : null);
  if (refused) {
    new Notice(refused);
    return false;
  }
  const reverse = db.reverseOf(cur);
  if (reverse && db.structureRefused(reverse.baseId)) return false;
  // A stamp is made as one and stays one (G22): a property's values never turn into the module's times, and
  // the times never into a person's values.
  if (isStampType(type) || isStampType(cur.type)) {
    new Notice(ts('stampTypeFixed'));
    return false;
  }
  //                                                                                                          
  if (type === 'mark' || menuType(cur) === 'mark') {
    new Notice(ts('stampTypeFixed'));
    return false;
  }
  if (type === 'people') {
    if (cur.type !== 'select' && cur.type !== 'multi') {
      const copied = cur.options?.map((o) => ({ name: o.name, color: o.color }));
      // One step of the undo: the values and the mark go back together.
      if (!(await changeType(db, prop, 'multi', copied, { people: true }))) return false;
    }
    const now = fieldNow(db, prop);
    const key = noteKey(prop);
    const met = key ? valuesMet([...rowsOf(db), ...asideRows(db)].map(({ fm }) => fm[key])) : [];
    const color = (name: string) => now.options?.find((o) => o.name === name)?.color;
    await db.store.people?.ensure(
      [...(now.options ?? []).map((o) => o.name), ...met].map((name) => ({ name, color: color(name) })),
    );
    if (!now.people) db.saveSchema(prop, { ...now, people: true });
    return true;
  }
  let options: SelectOption[] | undefined;
  if (type === 'status') options = toStatusOptions(cur.options);
  else if (type === 'select' || type === 'multi')
    options = cur.options?.map((o) => ({ name: o.name, color: o.color }));
  if (cur.people && type === cur.type) {
    // The people become the field's own options; the flag goes. No value changes: a field setting.
    const plain: FieldSchema = { ...cur, options: options ?? cur.options };
    delete plain.people;
    db.saveSchema(prop, plain);
    return true;
  }
  // Leaving «People» for another type: the flag goes with the values, and comes back with them on Ctrl+Z.
  return changeType(db, prop, type, options, {
    people: cur.people ? false : undefined,
    showLabel: property === 'new' && type === 'status',
  });
}

/**
 * A property's values moved into Obsidian's tags (the field becomes «Tags», stage 5): each row's values join its
 * tags and the property goes, in one write; the field moves to `tags` under the property's name, the views
 * follow.
 */
export function moveToTags(db: Db, prop: string, field: FieldSchema): Promise<boolean> {
  const key = noteKey(prop);
  if (!key) return Promise.resolve(false);
  const before = fieldNow(db, prop);
  const edits = planEdits(rowsOf(db), (fm) =>
    isEmpty(fm[key])
      ? null
      : { [TAGS_KEY]: tagList([...tagList(fm[TAGS_KEY]), ...tagList(fm[key])]), [key]: null },
  );
  const name = db.displayName(prop);
  return runMassEdit(db, {
    edits,
    field: { before, after: field },
    progress: (done, total) => t('massTagsProgress', { field: name, done, total }),
    done: (count) => t('massToTags', { field: name, count }),
    then: () => db.view.renamePropInFile(prop, TAGS_PROP),
    undoThen: () => db.view.renamePropInFile(TAGS_PROP, prop),
  });
}

/**
 * «Created» or «Last edited» picked as the type of a property (G22): made in its place only for a plain property
 * (`stampConvertible`: no options, no relation, rollup or formula — what they hold or link would be lost for good)
 * while no row, no row set aside and no row template holds a value of it — a person's values never turn into the
 * module's times. The stamp takes the property's name, its column and place in every view, its sorts and group, in
 * the same rewrite of each `.base` file (core `stampPropInBase`; a view changed in memory first is read again from
 * the file and lost the column, review r2); the empty property goes. One step of the module's undo, and «Undo» in
 * its notice. The stamp's property, or `null` (with a notice) when refused.
 */
export async function stampInstead(db: Db, prop: string, type: StampType): Promise<string | null> {
  const key = noteKey(prop);
  const cur = fieldNow(db, prop);
  if (!key || isStampType(cur.type) || db.structureRefused()) return null;
  const name = db.displayName(prop);
  if (!stampConvertible(cur)) {
    new Notice(ts('stampOnlyPlain', { name, type: typeLabel(type) }));
    return null;
  }
  const held =
    [...rowsOf(db), ...asideRows(db)].some(({ fm }) => !isEmpty(fm[key])) ||
    rowTemplates(db.app, db.store, db.baseId).some(
      (tpl) => !isEmpty(db.app.metadataCache.getFileCache(tpl.file)?.frontmatter?.[key]),
    );
  if (held) {
    new Notice(ts('stampOnlyEmpty', { name, type: typeLabel(type) }));
    return null;
  }
  const stamp = STAMP_PROPS[type];
  if (db.store.field(db.baseId, stamp)) {
    new Notice(ts('stampOnlyOne', { name: db.displayName(stamp) }));
    return null;
  }
  const olds = db.store.fields(db.baseId).filter((f) => f.prop === prop);
  const own = db.store.baseFile(db.baseId);
  const files = [...(own ? [own] : [])];
  for (const f of await filesShowing(db.app, db.baseId, db.store.root)) if (f !== own) files.push(f);
  const layoutBefore = db.pageLayout();
  const layoutAfter = layoutRenamed(layoutBefore, prop, stamp);
  const texts = new Map<string, { before: string; after: string }>();
  let field: FieldSchema = { id: '', prop: stamp, type, label: name };
  const forward = async (): Promise<void> => {
    field = await db.store.saveField(db.baseId, field);
    for (const f of files) texts.set(f.path, await stampPropInFile(db.app, f, prop, stamp));
    if (layoutAfter !== layoutBefore) await db.setPageLayout(layoutAfter);
    for (const f of olds) await db.store.deleteField(db.baseId, f.id);
  };
  const back = async (): Promise<void> => {
    for (const f of olds) await db.store.saveField(db.baseId, f);
    for (const f of files) {
      const text = texts.get(f.path);
      if (text) await unstampPropInFile(db.app, f, text, prop, stamp);
    }
    if (layoutAfter !== layoutBefore && JSON.stringify(db.pageLayout()) === JSON.stringify(layoutAfter))
      await db.setPageLayout(layoutBefore);
    await db.store.deleteField(db.baseId, field.id);
  };
  await forward();
  const change: Change = { kind: 'run', undo: back, redo: forward };
  const history = historyOf(db.store);
  history.record(change);
  undoNotice(ts('stampMade', { name, type: typeLabel(type) }), async () => {
    if (history.isLast(change)) return undoStep(history);
    history.forget(change);
    await back();
  });
  return stamp;
}

/**
 * Types whose copy would not stand on its own: the title, tags (one key per note), files (a row's own copies), a stamp
 * (one key per row the module writes, G22).
 */
const NOT_DUPLICATED = new Set<FieldType>([
  'title',
  'tags',
  'files',
  'formula',
  'file',
  'created',
  'edited',
  'uid',
]);

/** Whether «Duplicate property» is offered: a note property of this base, the base not locked, not the other side of
 * a two-way relation (its values are never stored), not a type whose copy would share what it holds. */
export function canDuplicateProperty(db: Db, prop: string): boolean {
  if (!prop.startsWith('note.') || !noteKey(prop) || db.structureLocked()) return false;
  const s = db.schema(prop);
  return !s.reverseOf && !NOT_DUPLICATED.has(s.type);
}

/**
 * «Duplicate property», as at the end of Notion's column menu (audit 31.10): a copy right after it, «Name 2», with
 * its settings — type, options, format, icon, what a new row gets — and every row's value, written as a mass edit
 * (portions, progress, the notice's «Undo»). A date's end comes along under the copy's own end key. The copy of a
 * relation is one-way: the other base shows the original only. Ctrl+Z takes back the values and the copy itself.
 */
export async function duplicateProperty(db: Db, prop: string): Promise<boolean> {
  const key = noteKey(prop);
  if (!key || !canDuplicateProperty(db, prop) || db.structureRefused()) return false;
  if (running) {
    new Notice(t('massBusy'));
    return false;
  }
  const from = fieldNow(db, prop);
  const made = db.createProp(db.displayName(prop), false);
  if (!made) return false;
  const madeKey = noteKey(made)!;
  const copy: FieldSchema = { ...structuredClone(from), id: db.schema(made).id, prop: made };
  // Its name is its key; its place in hidden lists and its end are its own.
  delete copy.label;
  delete copy.archived;
  delete copy.end;
  let endKey: string | null = null;
  if (from.type === 'date' && from.end) {
    const taken = new Set(db.knownProps().map((p) => p.slice(p.indexOf('.') + 1)));
    endKey = endKeyFor(
      madeKey,
      (name) => t('dateEndProp', { name }),
      (k) => taken.has(k),
    );
    copy.end = endKey;
  }
  const fromEnd = from.end;
  const edits = planEdits(rowsOf(db), (fm) => {
    const out: Record<string, unknown> = {};
    if (!isEmpty(fm[key])) out[madeKey] = structuredClone(fm[key]);
    if (endKey && fromEnd && !isEmpty(fm[fromEnd])) out[endKey] = structuredClone(fm[fromEnd]);
    return Object.keys(out).length ? out : null;
  });
  // The copy's values are shown before the view draws its column: not an empty column filled a moment later.
  const shown = db.store.showAhead(edits);
  /** The copy right after the original in the view, as Notion places it; hidden there when the original is. */
  const device = db.view.deviceOrder ?? db.view;
  const place = (): void => {
    const order = device.getOrder().filter((p) => fullProp(p) !== made);
    const at = order.findIndex((p) => fullProp(p) === prop);
    if (at < 0) return;
    order.splice(at + 1, 0, made);
    device.setOrder(order);
  };
  place();
  const name = db.displayName(prop);
  return runMassEdit(db, {
    edits,
    field: { before: copy, after: copy },
    progress: (done, total) => t('massDuplicateProgress', { field: name, done, total }),
    done: (count) => t('massDuplicated', { field: name, count }),
    then: place,
    shown,
    // Undone, the copy goes too: its values first, then its place in the view and its field.
    undoThen: async () => {
      device.setOrder(device.getOrder().filter((p) => fullProp(p) !== made));
      await db.store.deleteField(db.baseId, copy.id);
    },
  });
}

/**
 * A property deleted for good (C8, D7: a confirmation instead of a trash of properties): its values leave every
 * row in portions, then its field, its places in the views of the `.base` file and on the page. A relation that
 * shows in another base is turned off there first, as «Show in …» off does. No «Undo»: the person confirmed
 * that it cannot be undone, and the module's undo gets a fence (history.ts `fence`).
 */
export async function deleteProperty(db: Db, prop: string): Promise<boolean> {
  if (db.structureRefused()) return false;
  const reverse = db.reverseOf(db.schema(prop));
  if (reverse && db.structureRefused(reverse.baseId)) return false;
  const key = noteKey(prop);
  if (!key) return false;
  if (running) {
    new Notice(t('massBusy'));
    return false;
  }
  // The values are copied first (platform/bases/backup.ts): without a copy nothing is deleted.
  const backups = db.store.backups;
  if (!backups) return false;
  const name = db.displayName(prop);
  const fields = db.store.fields(db.baseId).filter((f) => f.prop === prop);
  // «Created», «Last edited» (G22): a view over the row's own stamp — the field goes, `buba-created` and
  // `buba-edited` stay in every row (they are the only record of the time; the field can be added again).
  const stamp = fields.some((f) => isStampType(f.type));
  running = true;
  let run: { done: RowEdit<TFile>[]; failed: RowEdit<TFile>[] };
  const backup = backups.start('delete-property', t('backupDeleteProperty', { name, base: db.baseName() }));
  try {
    //                                                                                                             
    //                                                                    
    const sides = fields.flatMap((f) => {
      const other = f.type === 'relation' && !f.reverseOf ? db.reverseOf(f) : null;
      const view = other ? db.store.baseFile(other.baseId)?.path : undefined;
      return other ? [fieldPath(other.baseId, other.field.id, db.store.root), ...(view ? [view] : [])] : [];
    });
    // Of the rows, only those that hold the property (S3-5: a copy of the whole base each time was megabytes).
    const holding = new Set(
      stamp
        ? []
        : [...rowsOf(db), ...asideRows(db)]
            .filter(({ fm }) => Object.hasOwn(fm, key))
            .map(({ row }) => row.path),
    );
    // The store's own root: the tracker keeps its collections in another folder than Bases (G02).
    const { dir, rows } = basePaths(db.baseId, db.store.root);
    const isRow = (path: string) => path.startsWith(`${rows}/`) || path.startsWith(`${dir}/${DELETED}/`);
    try {
      await backup.keep([
        ...(await baseAndViews(db.app, db.baseId, db.store.root)).filter(
          (path) => !isRow(path) || holding.has(path),
        ),
        ...sides,
      ]);
    } catch (error) {
      new Notice(t('backupFailed', { label: name, error: String(error) }), 0);
      throw error;
    }
    if (fields.some((f) => f.type === 'relation' && !f.reverseOf && db.reverseOf(f)))
      await db.setTwoWay(prop, false);
    for (const f of fields) {
      const other = db.reverseOf(f);
      if (other && db.structureRefused(other.baseId)) return false;
    }
    //                                                                                                  
    const aside = asideRows(db);
    const edits = stamp
      ? []
      : planEdits([...rowsOf(db), ...aside], (fm) => (Object.hasOwn(fm, key) ? { [key]: null } : null));
    run = await apply(
      db,
      edits,
      null,
      (done, total) => t('massDeleteProgress', { name, done, total }),
      async () => {
        // The open view's own copy first, as a rename does (view.ts `renamePropInFile`), then the file and the
        // page; the field goes last: its removal is what redraws the views and pages, the property gone everywhere.
        db.view.removeViewPropertySettings?.(prop);
        const order = db.view.getOrder();
        if (order.some((p) => fullProp(p) === prop))
          db.view.setOrder(order.filter((p) => fullProp(p) !== prop));
        db.view.setDisplayName(prop, null);
        const file = db.store.baseFile(db.baseId);
        if (file) await removePropInFile(db.app, file, prop);
        // The base's other views — placed on pages, tabs of row pages — lose it too, and its row templates (D-6)
        // no longer give it to new rows: a template's value would bring the deleted property back.
        for (const other of await filesShowing(db.app, db.baseId, db.store.root))
          if (other !== file) await removePropInFile(db.app, other, prop);
        for (const tpl of stamp ? [] : rowTemplates(db.app, db.store, db.baseId))
          if (Object.hasOwn(db.app.metadataCache.getFileCache(tpl.file)?.frontmatter ?? {}, key))
            await db.app.fileManager.processFrontMatter(tpl.file, (fm: Record<string, unknown>) => {
              delete fm[key];
            });
        const layout = db.pageLayout();
        const next = layoutWithout(layout, prop);
        if (next !== layout) await db.setPageLayout(next);
        for (const f of fields) await db.store.deleteField(db.baseId, f.id);
      },
    );
  } finally {
    running = false;
    await backup.finish();
  }
  // The person confirmed it cannot be undone: Ctrl+Z does not go past it to undo the values before it.
  recordFixed(db.app);
  fence(t('propDeletedNoUndo', { name }), historyOf(db.store));
  const asides = new Set(asideRows(db).map((r) => r.row));
  const live = run.done.filter((e) => !asides.has(e.row)).length;
  if (stamp) doneNotice([ts('stampDeleted', { name })], 0, null);
  else doneNotice([t('propDeleted', { name, count: live }), t('propDeletedKept')], run.failed.length, null);
  return true;
}

/* 
                                                                                                                
                                                                                                                    
                                                
 */
export function moveFromTags(db: Db, key: string, startup = false): Promise<boolean> {
  const before = fieldNow(db, TAGS_PROP);
  const edits = planEdits(rowsOf(db), (fm) => tagsMoved(fm, key));
  const after = new Map(edits.map((e) => [e.row, e.after[key]]));
  const met = valuesMet(rowsOf(db).map(({ row, fm }) => (after.has(row) ? after.get(row) : fm[key])));
  const field = labelsField(before, key, met);
  return runMassEdit(db, {
    startup,
    edits,
    field: { before, after: field },
    progress: (done, total) => t('massLabelsProgress', { field: key, done, total }),
    done: (count) => t('massFromTags', { field: key, count }),
    then: () => db.view.renamePropInFile(TAGS_PROP, field.prop),
    undoThen: () => db.view.renamePropInFile(field.prop, TAGS_PROP),
  });
}
