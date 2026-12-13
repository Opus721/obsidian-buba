// Data of one base as a view sees it: field descriptions from the schema files (never guessed from rows),
// values from the row notes, labels and column order from the view. A row of another base (opened through a
// relation) gets a `Db` of its own base with a read-only stand-in for the view (src/bases/foreign.ts).
import type { FieldHost } from './menus.ts';
import { Notice, TFile, type App } from 'obsidian';
import {
  fieldLabel,
  fullProp,
  isMarkField,
  isStampType,
  MARK_PROP,
  markOfColor,
  markOptionColor,
  noteKey,
  propName,
  STAMP_PROPS,
  TITLE_PROP,
  typeLabel,
  type FieldSchema,
  type StampType,
} from '../../../core/bases/fields.ts';
import { stampValue } from '../../../core/bases/stamps.ts';
import { movedValue } from '../../../core/bases/groups.ts';
import { canAddField, FIELDS_LIMIT, withinLimits } from '../../../core/bases/limits.ts';
import { fileLink, parseLink, rowLink } from '../../../core/bases/links.ts';
import { layoutData, parseLayout, type PageLayout } from '../../../core/bases/page.ts';
import { basePaths, locateAny, locateIn } from '../../../core/bases/paths.ts';
import { isId } from '../../../core/bases/ids.ts';
import { ICON_KEY, newRowValues, SERVICE_KEYS } from '../../../core/bases/row.ts';
import { historyOf, recordValue, takeBack, undoNotice, type Change, type ChangeRecorder } from './history.ts';
import { isSilent } from '../../../core/bases/history.ts';
import {
  computeRollup,
  doneField,
  readableProp,
  rollupRaw,
  rollupRows,
  rowIsDone,
  type RollupValue,
} from '../../../core/bases/rollup.ts';
import { tagList, TAGS_KEY, TAGS_PROP } from '../../../core/bases/tags.ts';
import { asList, isEmpty, textValues } from '../../../core/bases/values.ts';
import { subitemsMode, type SubitemsMode } from '../../../core/bases/subitems.ts';
import { rowComments } from './comments.ts';
import type { BaseAction } from '../../../core/bases/access.ts';
import { lockNotice, told } from './refused.ts';
import { moveToTags } from './mass-edit.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as ts } from '../../../core/i18n/dict/bases-stamps.ts';
import type { PasteGuard } from './paste-target.ts';
import { writeRepeatDone } from '../repeat-done.ts';
import { MARKS, type FileComment, type FileMarks } from '../../../core/storage/types.ts';
import { markName } from '../../../core/marks/mark.ts';
import { MilestoneRefused } from '../milestone-native.ts';
import { WriteRefused, type AppendPosition, type BasesStore } from '../store.ts';
import { receiptAfterHumanEdit, rowRevertGuard } from '../row-receipt-restore.ts';
import { suggestPrefix } from '../../../core/bases/base-role.ts';
import { NUMBER_KEY, numberText, storedRowNumber } from '../../../core/bases/log/numbers.ts';
import { t as tr } from '../../../core/i18n/dict/bases-roles.ts';
import { holdNumbers, vaultPrefixes } from '../role.ts';
import type { PersonKind } from '../../../core/bases/people.ts';
import { columnPlaces, hideInViews, showInFirstView, showInViewsAt } from '../yaml.ts';
import { endKeyFor } from '../../../core/bases/date-value.ts';

class SubitemCycle extends Error {}

/** Display label for an empty title. The stored title remains empty until an edit. */
export function rowTitlePlaceholder(file: TFile): string {
  const managed = isId(file.basename) && locateAny(file.path)?.kind === 'row';
  return t(managed ? 'newPage' : 'untitled');
}

/** What `Db` needs from a view: labels, column order and computed values. */
export interface ViewAccess {
  displayName(prop: string): string;
  setDisplayName(prop: string, name: string | null): void;
  getOrder(): string[];
  /** Visibility commands use the current device. Schema maintenance uses the native order above. */
  deviceOrder?: Pick<ViewAccess, 'getOrder' | 'setOrder'>;
  removeViewPropertySettings?(prop: string): void;
  setOrder(order: string[]): void;
  /** Properties the `.base` file names (labels, view orders), formulas and file properties among them. */
  declaredProps(): string[];
  /** Text of a computed property (formula, file property) of a row; `''` when there is none. */
  computed(file: TFile, prop: string): string;
  /** An option was renamed: conditional color rules of every view follow it. */
  renameInRules(edit: { prop: string; from: string; to: string; what: 'value' | 'prop' }): void;
  /* 
                                                                                                                 
                                                                            
   */
  renamePropInFile(from: string, to: string): void | Promise<void>;
  /**
   * Whether a property made on a row page shows in this view at once: a table's columns do, a board's cards and a
   * list's rows do not, as in Notion (audit 31.10). Absent — it does.
   */
  showsNewProps?(): boolean;
  /*                                                                                       */
  gone?(): boolean;
  /** Identity/generation of the shown view, unaffected by a row/schema redraw; changes on navigation. */
  valuePickerScope?(): number;
  /** Only a live view of this exact database supplies view-specific property actions. */
  fieldHost?(originRoot?: HTMLElement): FieldHost | undefined;
  /** A related row projection has no file-backed schema writer. */
  schemaPreviewOnly?: boolean;
}

/** How a status is flipped without its list (engine.md E5): the checkbox, a swipe, the «Mark done» command. */
export type TransitionKind = 'checkbox' | 'swipe' | 'complete';

/** The row a quick transition is asked for: its status property and the value it has. */
export interface TransitionRow {
  db: Db;
  file: TFile;
  prop: string;
  value: unknown;
}

/**
 * What only a module knows about its rows, asked by the shared cells (engine.md E5). Each module gives its own for
 * its store (`setRowHooks`); a store without them gets the engine's defaults, the rules Bases have always had.
 */
export interface RowHooks {
  /**
   * The status a quick flip writes. `null` — none is the obvious one: the status list opens for the person to choose.
   * Absent — the Bases rule (`toggledStatus`: the first «Done», back to the default), and nothing when it has none.
   */
  quickTransition?: (row: TransitionRow, kind: TransitionKind) => string | null;
  /*                                                                                                         */
  countsTasks?: (db: Db, baseId: string) => boolean;
}

/** Each module's row hooks, by its store: never shared between modules (engine.md E7). */
const rowHooks = new WeakMap<BasesStore, RowHooks>();

/** Gives the rows of `store` the module's hooks; answers the undo. */
export function setRowHooks(store: BasesStore, hooks: RowHooks): () => void {
  rowHooks.set(store, hooks);
  return () => {
    if (rowHooks.get(store) === hooks) rowHooks.delete(store);
  };
}

/** Titles in natural order: numbers inside compare as numbers. */
const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** How long «Repeated: …» with its «Undo» stays. */
const REPEAT_NOTICE_MS = 10_000;

/**
 * Repeating tasks marked done in one go («Edit property» of several rows, `oneRepeatNotice`): one notice for all of
 * them, with one «Undo» — each row gave a notice of its own (review 11). One task alone keeps its own text.
 */
let repeatBatch: { note: string; change: Change }[] | null = null;

/** Runs `run` (one step of several rows) with one notice for the repeating tasks it marks done. */
export async function oneRepeatNotice<T>(run: () => Promise<T>): Promise<T> {
  if (repeatBatch) return run();
  const all: { note: string; change: Change }[] = (repeatBatch = []);
  try {
    return await run();
  } finally {
    repeatBatch = null;
    if (all.length)
      showRepeatNotes(
        all.map((r) => r.note),
        () => takeBack(all.map((r) => r.change)),
      );
  }
}

/**
 * Runs `run` (one step) and gives back the notes of the repeating tasks it marked done instead of showing their
 * notices: the caller shows one notice for the whole step — a row dropped into «Done» on a phone gave two, the
 * repeat's and the drop's (review of B3, M2). A run that fails shows them as `oneRepeatNotice` does.
 */
export async function withRepeatNotes<T>(run: () => Promise<T>): Promise<{ result: T; notes: string[] }> {
  if (repeatBatch) return { result: await run(), notes: [] };
  const all: { note: string; change: Change }[] = (repeatBatch = []);
  let done = false;
  try {
    const result = await run();
    done = true;
    return { result, notes: all.map((r) => r.note) };
  } finally {
    repeatBatch = null;
    if (!done && all.length)
      showRepeatNotes(
        all.map((r) => r.note),
        () => takeBack(all.map((r) => r.change)),
      );
  }
}

/** «Repeated: …» (or «N repeating tasks…») with an «Undo» that runs `undo`. */
export function showRepeatNotes(notes: readonly string[], undo: () => Promise<void>): void {
  const text = notes.length === 1 ? notes[0]! : t('repeatDoneMany', { count: notes.length });
  undoNotice(text, undo, REPEAT_NOTICE_MS);
}

function repeatNotice(note: string, change: Change): void {
  if (repeatBatch) repeatBatch.push({ note, change });
  else undoNotice(note, () => takeBack([change]), REPEAT_NOTICE_MS);
}

export class Db {
  readonly app: App;
  readonly store: BasesStore;
  readonly baseId: string;
  readonly #rowsFolder: string;
  #rowReads: {
    notes: Map<TFile, Record<string, unknown>>;
    fields: Map<string, FieldSchema | undefined>;
    done?: Map<TFile, boolean | null>;
  } | null = null;
  readonly view: ViewAccess;
  readonly openRow: (file: TFile) => void;

  constructor(app: App, store: BasesStore, baseId: string, view: ViewAccess, openRow: (file: TFile) => void) {
    this.app = app;
    this.store = store;
    this.baseId = baseId;
    this.#rowsFolder = basePaths(baseId, store.root).rows;
    this.view = view;
    this.openRow = openRow;
  }

  /** The hooks of the module this base belongs to (`setRowHooks`); none — the engine's defaults. */
  get hooks(): RowHooks {
    return rowHooks.get(this.store) ?? {};
  }

  /** Field of a property: its schema file, else the title, a formula, a file property or plain text. */
  schema(prop: string): FieldSchema {
    const saved = this.baseId ? this.#field(this.baseId, prop) : undefined;
    if (prop === TITLE_PROP) return { ...saved, id: saved?.id ?? '', prop, type: 'title' };
    if (saved) return saved;
    if (prop.startsWith('formula.')) return { id: '', prop, type: 'formula' };
    if (prop.startsWith('file.')) return { id: '', prop, type: 'file' };
    // The end of a date with an end (E5): a date as its start is, shown the same way.
    const start = this.startOf(prop);
    if (start)
      return {
        id: '',
        prop,
        type: 'date',
        dateFormat: start.dateFormat,
        timeFormat: start.timeFormat,
        highlightNearDates: start.highlightNearDates,
      };
    return { id: '', prop, type: 'text' };
  }

  /** The date field whose end property `prop` is (FieldSchema.end), if any. */
  startOf(prop: string): FieldSchema | null {
    if (!this.baseId || !prop.startsWith('note.')) return null;
    const key = prop.slice(5);
    return this.store.fields(this.baseId).find((f) => f.type === 'date' && f.end === key) ?? null;
  }

  /** Writes a field's description to its schema file; label changes also go to the `.base` file. */
  saveSchema(prop: string, field: FieldSchema): void {
    if (!this.baseId || this.structureRefused()) return;
    void told(this.store.saveField(this.baseId, { ...field, prop }), `field ${prop}`);
  }

  /** A date end is usable only after its binding has reached the schema file. */
  async ensureDateEnd(prop: string, expected?: Pick<FieldSchema, 'id' | 'type'>): Promise<string> {
    try {
      const actual = this.schema(prop);
      if (expected && (actual.id !== expected.id || actual.type !== expected.type))
        throw new Error('Date field changed while its editor was open');
      return await this.store.ensureDateEnd(this.baseId, this.schema(prop), () => {
        const taken = new Set(this.knownProps().map((p) => p.slice(p.indexOf('.') + 1)));
        for (const field of this.store.fields(this.baseId)) if (field.end) taken.add(field.end);
        for (const row of this.store.rows(this.baseId))
          for (const key of Object.keys(this.store.frontmatter(row))) taken.add(key);
        return endKeyFor(
          noteKey(prop)!,
          (name) => t('dateEndProp', { name }),
          (key) => taken.has(key),
        );
      });
    } catch (error) {
      console.error(`Buba: date end binding not saved for ${prop}`, error);
      new Notice(t('saveFailed'));
      throw error;
    }
  }

  baseName(): string {
    return this.store.baseName(this.baseId);
  }

  /** Row editors and row controls remain available under a structure lock. */
  baseLocked(baseId = this.baseId): boolean {
    return !!this.store.refusal(baseId, 'row-write');
  }

  structureLocked(baseId = this.baseId): boolean {
    return !!this.store.refusal(baseId, 'structure-write');
  }

  lockedNotice(baseId = this.baseId): string {
    return lockNotice(this.store.refusal(baseId, 'structure-write'));
  }

  async setBaseLocked(on: boolean): Promise<void> {
    if (!this.view.gone?.()) await this.store.setLocked(this.baseId, on);
  }

  /**
   * The rows an editor opened on `file` writes: the file alone, or every chosen row in «Edit property» of several
   * (`allRows`, row-select.ts). A parent is not picked among the rows under any of them.
   */
  editedWith(file: TFile): readonly TFile[] {
    return [file];
  }

  rowRefused(baseId = this.baseId): boolean {
    return this.#refused(baseId, 'row-write');
  }

  structureRefused(baseId = this.baseId): boolean {
    return this.#refused(baseId, 'structure-write');
  }

  #refused(baseId: string, action: BaseAction): boolean {
    if (this.view.gone?.()) return true;
    const refusal = this.store.refusal(baseId, action);
    if (!refusal) return false;
    new Notice(lockNotice(refusal));
    return true;
  }

  /** Folder of the rows of this base. */
  rowsFolder(): string {
    return this.#rowsFolder;
  }

  /** Share reads while a synchronous filter, sort or layout pass prepares rows. Writes and later frames read afresh. */
  withRowReads<T>(read: () => T): T {
    const previous = this.#rowReads;
    this.#rowReads = { notes: new Map(), fields: new Map() };
    try {
      return read();
    } finally {
      this.#rowReads = previous;
    }
  }

  frontmatter(file: TFile): Record<string, unknown> {
    const notes = this.#rowReads?.notes;
    const cached = notes?.get(file);
    if (cached) return cached;
    const fm = this.store.frontmatter(file);
    notes?.set(file, fm);
    return fm;
  }

  /** Only this base shares field lookups. A related row may use the same property with another schema. */
  #field(baseId: string, prop: string): FieldSchema | undefined {
    const fields = baseId === this.baseId ? this.#rowReads?.fields : null;
    if (fields?.has(prop)) return fields.get(prop);
    const field = this.store.field(baseId, prop);
    fields?.set(prop, field);
    return field;
  }

  /**
   * Value of a note property of a row of this base or another one. The reverse side of a relation and a rollup
   * are not in the note: they come from the relation index (links of the rows that link here, a summary of the
   * related rows), so sorting, grouping and conditional color read them as any value. Bases' own computed
   * properties have none.
   */
  raw(file: TFile, prop: string): unknown {
    const key = noteKey(prop);
    if (key === null) return undefined;
    const baseId = this.#baseOf(file);
    const field = baseId ? this.#field(baseId, prop) : undefined;
    if (field?.type === 'rollup') return rollupRaw(this.rollup(file, field));
    if (field?.type === 'relation' && field.reverseOf) return this.#reverseLinks(file, field);
    // «Created», «Last edited» (G22): the row's stamp in this device's wall clock, with its fallbacks.
    if (isStampType(field?.type)) return stampValue(field.type, this.frontmatter(file), file.basename);
    //                                                                                                     
    if (field && isMarkField(field)) return this.#markValue(file, field);
    const fm = this.frontmatter(file);
    return field?.type === 'uid' ? storedRowNumber(fm, key) : fm[key];
  }

  /** The row file's mark as the «Mark» field shows it: its option's name; none — empty. */
  #markValue(file: TFile, field: FieldSchema): string | null {
    const mark = (rowComments() as Partial<FileMarks> | undefined)?.mark?.(file.path) ?? null;
    if (!mark) return null;
    return field.options?.find((o) => markOfColor(o.color) === mark)?.name ?? markName(mark);
  }

  /* 
                                                                                                                   
                                                                                                       
   */
  async #writeMark(
    file: TFile,
    field: FieldSchema,
    value: unknown,
    step?: ChangeRecorder,
    stored?: (value: unknown) => void,
    paste?: PasteGuard,
  ): Promise<void> {
    const marks = rowComments() as Partial<FileMarks> | undefined;
    if (!marks?.setMark) {
      new Notice(t('writeFailed', { name: this.displayName(field.prop), row: this.displayTitle(file) }));
      if (paste) throw new WriteRefused();
      return;
    }
    const name = textValues(value)[0] ?? '';
    const mark = name ? markOfColor(field.options?.find((o) => o.name === name)?.color) : null;
    if (name && !mark) {
      if (paste) throw new WriteRefused();
      return;
    }
    const before = this.raw(file, field.prop);
    try {
      await marks.setMark(
        [file.path],
        mark,
        paste
          ? () => {
              if (!paste([field.prop], this.store.frontmatter(file))) throw new WriteRefused();
            }
          : undefined,
      );
    } catch (error) {
      console.error(`Buba: mark not written to ${file.path}`, error);
      new Notice(t('writeFailed', { name: this.displayName(field.prop), row: this.displayTitle(file) }));
      throw error;
    }
    stored?.(value);
    recordValue(this, file, field.prop, before, value, step);
  }

  /** `raw` of each row of a column, kept per row while its note's version stays (`rawOfRows`); the last used last. */
  readonly #rawKept = new Map<string, Map<string, { v: number; value: unknown }>>();
  /** How many rows' values a column keeps at most (`rawOfRows`): past it only the rows of the last sum stay. */
  static keptMax = 100_000;
  /** How many columns' values are kept at most: the least recently summed goes first. */
  static readonly keptColumns = 16;

  /** How many rows' values are kept, all columns together. */
  get keptRows(): number {
    let n = 0;
    for (const rows of this.#rawKept.values()) n += rows.size;
    return n;
  }

  /** A note deleted or renamed away (store.ts `onGone`): its values are not kept. */
  forgetRow(path: string): void {
    for (const rows of this.#rawKept.values()) rows.delete(path);
  }

  /**
   * `raw` of `prop` for each of `files`, for a calculation under a column (summary.ts): a value of this base's own
   * row is kept while its note's version stays (store.ts `rowVersion`), so a redraw after one edit reads one note,
   * not 50 000 (G40: a sum under 50 000 rows took 650 ms on each edit). A rollup and a reverse relation depend on
   * other rows and are read each time, as a row of another base.
   */
  rawOfRows(files: readonly TFile[], prop: string): unknown[] {
    const field = this.baseId ? this.store.field(this.baseId, prop) : undefined;
    const kept =
      noteKey(prop) !== null && field?.type !== 'rollup' && !(field?.type === 'relation' && field.reverseOf);
    if (!kept) return files.map((f) => this.raw(f, prop));
    const slot = `${prop}\u0001${field?.type ?? ''}`;
    const rows = this.#rawKept.get(slot) ?? new Map<string, { v: number; value: unknown }>();
    this.#rawKept.delete(slot);
    this.#rawKept.set(slot, rows);
    if (this.#rawKept.size > Db.keptColumns) this.#rawKept.delete(this.#rawKept.keys().next().value!);
    const own = this.rowsFolder();
    const values = files.map((f) => {
      if (f.parent?.path !== own) return this.raw(f, prop);
      const v = this.store.rowVersion(f.path);
      const at = rows.get(f.path);
      if (at && at.v === v) return at.value;
      const value = this.raw(f, prop);
      rows.set(f.path, { v, value });
      return value;
    });
    if (rows.size > Db.keptMax) {
      const shown = new Set(files.map((f) => f.path));
      for (const p of [...rows.keys()]) if (!shown.has(p)) rows.delete(p);
    }
    return values;
  }

  /** The base a row note belongs to: this one for its own rows, else by its folder. */
  #baseOf(file: TFile): string | null {
    return file.parent?.path === this.rowsFolder() ? this.baseId : this.store.baseIdOf(file.path);
  }

  /** Schema of a property in the base a row belongs to: a row of another base reads that base's fields. */
  schemaOf(file: TFile, prop: string): FieldSchema {
    const baseId = this.#baseOf(file);
    if (!baseId || baseId === this.baseId) return this.schema(prop);
    return this.store.field(baseId, prop) ?? { id: '', prop, type: prop === TITLE_PROP ? 'title' : 'text' };
  }

  /**
   * The forward side of a reverse relation field: the base whose rows hold the links and their field. `null`
   * when the field is not a reverse one or its forward field is gone.
   */
  forwardOf(field: FieldSchema): { baseId: string; field: FieldSchema } | null {
    if (field.type !== 'relation' || !field.reverseOf || !field.target) return null;
    const fwd = this.store.fieldById(field.target, field.reverseOf);
    return fwd && fwd.type === 'relation' ? { baseId: field.target, field: fwd } : null;
  }

  /** The reverse field of a forward relation field, in its target base, if the relation is two-way. */
  reverseOf(field: FieldSchema): { baseId: string; field: FieldSchema } | null {
    if (field.type !== 'relation' || field.reverseOf || !field.target) return null;
    const own = this.store.fields(field.target).find((f) => f.reverseOf === field.id);
    return own ? { baseId: field.target, field: own } : null;
  }

  /**
   * Rows a relation property of a row leads to, in order: the forward links as written (through the index
   * when it is built, else resolved one by one), or for a reverse field the rows linking here, by title.
   */
  related(file: TFile, prop: string): TFile[] {
    const index = this.store.relations;
    const baseId = this.#baseOf(file);
    if (!index || !baseId) return this.#related(file, prop, baseId);
    return index.memo(file.path, `related\u0001${baseId}\u0001${prop}`, () =>
      this.#related(file, prop, baseId),
    );
  }

  #related(file: TFile, prop: string, baseId: string | null): TFile[] {
    const field = baseId ? this.store.field(baseId, prop) : undefined;
    if (!field || field.type !== 'relation') return [];
    const index = this.store.relations;
    const files = (paths: readonly string[]): TFile[] =>
      paths.map((p) => this.app.vault.getFileByPath(p)).filter((f): f is TFile => !!f);
    if (field.reverseOf) {
      const fwd = this.forwardOf(field);
      if (!fwd || !index) return [];
      const rows = files(index.index.reverse(file.path, fwd.baseId, fwd.field.prop));
      return rows
        .map((f) => [this.store.title(f), f] as const)
        .sort((a, b) => naturalCollator.compare(a[0], b[0]))
        .map(([, f]) => f);
    }
    if (index?.built && field.target && !field.reverseOf) {
      const paths = index.index.forward(file.path, prop);
      // A row the index has not read yet (just made): its links straight from the note.
      if (paths.length || index.index.stamp(file.path) !== undefined) return files(paths);
    }
    const out: TFile[] = [];
    for (const v of asList(this.frontmatter(file)[noteKey(prop) ?? ''])) {
      const path = parseLink(v)?.path ?? (typeof v === 'string' ? v : '');
      const f = path ? this.resolve(path, file.path) : null;
      if (f && !out.includes(f)) out.push(f);
    }
    return out;
  }

  #reverseLinks(file: TFile, field: FieldSchema): string[] {
    return this.related(file, field.prop).map((f) => this.rowLink(f));
  }

  /** The summary of a rollup field for a row: the related rows' values of the chosen property. */
  rollup(file: TFile, field: FieldSchema): RollupValue {
    const cfg = field.rollup;
    if (!cfg) return { kind: 'none' };
    const index = this.store.relations;
    if (!index) return this.#rollup(file, field);
    return index.memo(
      file.path,
      `rollup\u0001${field.id}\u0001${field.prop}\u0001${JSON.stringify(cfg)}\u0001${field.openOnly ? 1 : 0}`,
      () => this.#rollup(file, field),
    );
  }

  #rollup(file: TFile, field: FieldSchema): RollupValue {
    const cfg = field.rollup;
    if (!cfg) return { kind: 'none' };
    const baseId = this.#baseOf(file);
    const rel = baseId ? this.store.field(baseId, cfg.relation) : undefined;
    if (!rel || rel.type !== 'relation') return { kind: 'none' };
    //                                                                                                       
    // sum of nothing shown as 0.
    if (!readableProp(cfg.prop) && cfg.fn !== 'count') return { kind: 'none' };
    const target = this.rollupTarget(field, baseId);
    // Only the open rows (G23): the status of each row's own base, looked up once per base.
    const status = new Map<string | null, FieldSchema | null>();
    const rows = rollupRows(this.related(file, cfg.relation), field.openOnly, (r) => {
      const base = this.#baseOf(r);
      if (!status.has(base)) status.set(base, base ? doneField(this.store.fields(base)) : null);
      return rowIsDone(status.get(base)!, this.frontmatter(r));
    });
    const values = rows.map((r) => {
      if (cfg.prop === TITLE_PROP) return this.store.title(r);
      // A rollup of a rollup is not followed: two rollups reading each other would never end.
      if (target?.type === 'rollup') return undefined;
      return this.raw(r, cfg.prop);
    });
    return computeRollup(cfg.fn, values, { group: cfg.group, options: target?.options, only: cfg.only });
  }

  readonly #others = new Map<string, Db>();

  /**
   * A `Db` of another base for reading and drawing its rows (the relation picker's chosen properties and
   * filter): labels from its schema, no view of its own.
   */
  other(baseId: string): Db {
    if (baseId === this.baseId) return this;
    let db = this.#others.get(baseId);
    if (!db) {
      const view: ViewAccess = {
        schemaPreviewOnly: true,
        gone: this.view.gone?.bind(this.view),
        displayName: () => '',
        setDisplayName: () => {},
        getOrder: () => [],
        setOrder: () => {},
        declaredProps: () => [],
        computed: () => '',
        renameInRules: () => {},
        renamePropInFile: () => {},
      };
      db = new Db(this.app, this.store, baseId, view, this.openRow);
      this.#others.set(baseId, db);
    }
    return db;
  }

  /* 
                                                                                                                  
                                                                                                                  
   */
  blockers(file: TFile): TFile[] {
    const baseId = this.#baseOf(file);
    const info = baseId ? this.store.base(baseId) : undefined;
    const id = info?.role && info.template === 'tasks' ? info.role.fields.blockedBy : undefined;
    const field = id && baseId ? this.store.fieldById(baseId, id) : undefined;
    if (!field) return [];
    return this.related(file, field.prop).filter((f) => this.rowDone(f) !== true);
  }

  /** The number of a row as it is said, `DEV-12`; `null` — its base has no «ID» or the row no number yet. */
  rowNumber(file: TFile): string | null {
    const baseId = this.#baseOf(file);
    const field = baseId ? this.store.fields(baseId).find((f) => f.type === 'uid') : undefined;
    const n = field ? storedRowNumber(this.frontmatter(file), noteKey(field.prop)) : undefined;
    if (!field || typeof n !== 'number' || !Number.isSafeInteger(n)) return null;
    return field.prefix ? numberText(field.prefix, n) : String(n);
  }

  /**
   * Whether a row is done, for "overdue": its base's first status field is in "Done"; `null` when the base has
   * no status field (then a past date alone is overdue).
   */
  rowDone(file: TFile): boolean | null {
    const done = this.#rowReads ? (this.#rowReads.done ??= new Map<TFile, boolean | null>()) : null;
    const cached = done?.get(file);
    if (cached !== undefined) return cached;
    const baseId = this.#baseOf(file);
    const status = baseId ? doneField(this.store.fields(baseId)) : null;
    const result = status ? rowIsDone(status, this.frontmatter(file)) : null;
    done?.set(file, result);
    return result;
  }

  /**
   * A relation shown on both sides, as Notion's "Show on <base>": the other base gets a field with the rows that
   * link to each of its rows; nothing is written into its notes. Off keeps that field archived, out of every
   * view, with its column places (review 4, NEW-3): on again brings back the same field — id, name, columns and
   * the rollups built on it. No values are lost either way: the links live in this base.
   */
  async setTwoWay(prop: string, on: boolean): Promise<void> {
    const field = this.schema(prop);
    if (field.type !== 'relation' || !field.target || field.reverseOf || !field.id) return;
    const existing = this.reverseOf(field);
    const target = field.target;
    // The other side is a field of the target base: a locked one, or one of a newer Buba, is not written.
    if (this.structureRefused() || (target !== this.baseId && this.structureRefused(target))) return;
    const file = this.store.baseFile(target);
    if (!on) {
      if (!existing) return;
      const rev = existing.field;
      const places = file ? await columnPlaces(this.app, file, rev.prop) : {};
      await this.store.saveField(target, { ...rev, archived: places });
      if (target === this.baseId)
        this.view.setOrder(this.view.getOrder().filter((p) => fullProp(p) !== rev.prop));
      else if (file) await hideInViews(this.app, file, rev.prop);
      return;
    }
    if (existing) return;
    const kept = this.store.archivedFields(target).find((f) => f.reverseOf === field.id);
    if (kept) {
      const places = kept.archived ?? {};
      const back: FieldSchema = { ...kept };
      delete back.archived;
      // Its name taken meanwhile by another property: a free one (rollups over the old name then need a pick).
      if (this.store.field(target, back.prop)) back.prop = this.#freeProp(target, propName(back.prop));
      await this.store.saveField(target, back);
      if (target === this.baseId) {
        const order = this.view.getOrder();
        const at = Math.min(Object.values(places)[0] ?? order.length, order.length);
        this.view.setOrder([...order.slice(0, at), back.prop, ...order.slice(at)]);
      } else if (file) await showInViewsAt(this.app, file, back.prop, places);
      return;
    }
    const name =
      target === this.baseId ? t('relatedFrom', { name: this.displayName(prop) }) : this.baseName();
    const reverse = this.#freeProp(target, name);
    await this.store.saveField(target, {
      prop: reverse,
      type: 'relation',
      target: this.baseId,
      reverseOf: field.id,
    });
    if (target === this.baseId) {
      const device = this.view.deviceOrder ?? this.view;
      device.setOrder([...device.getOrder(), reverse]);
    } else if (file) await showInFirstView(this.app, file, reverse);
  }

  /** `note.<name>`, else `note.<name> 2`… — a property free in `baseId`. */
  #freeProp(baseId: string, name: string): string {
    const taken = new Set(this.other(baseId).knownProps());
    let out = `note.${name}`;
    for (let n = 2; taken.has(out); n++) out = `note.${name} ${n}`;
    return out;
  }

  /** Rollups of `baseId` built on its relation `prop`: what goes empty when that relation is turned off. */
  rollupsOn(baseId: string, prop: string): FieldSchema[] {
    return this.store.fields(baseId).filter((f) => f.type === 'rollup' && f.rollup?.relation === prop);
  }

  /** The base a relation field's rows are in: its target, or for a reverse field the base of its forward one. */
  relatedBase(field: FieldSchema): string | null {
    if (field.type !== 'relation') return null;
    return (field.reverseOf ? this.forwardOf(field)?.baseId : field.target) ?? null;
  }

  /** The field a rollup sums up, in the related base; `undefined` for the title or a field that is gone. */
  rollupTarget(field: FieldSchema, baseId: string | null = this.baseId): FieldSchema | undefined {
    const cfg = field.rollup;
    const rel = cfg && baseId ? this.store.field(baseId, cfg.relation) : undefined;
    const target = rel ? this.relatedBase(rel) : null;
    return cfg && target ? this.store.field(target, cfg.prop) : undefined;
  }

  /** A number that changes when a row's relations or its related rows change: part of a drawn row's version. */
  relVersion(file: TFile): number {
    return this.store.relations?.index.version(file.path) ?? 0;
  }

  title(file: TFile): string {
    return this.store.title(file);
  }

  /** Human-facing title, including the source page of a related embed. Its link still targets the stable file path. */
  displayTitle(file: TFile): string {
    return this.title(file) || (locateAny(file.path)?.kind === 'row' ? t('untitled') : file.basename);
  }

  displayName(prop: string): string {
    const saved = this.store.field(this.baseId, prop);
    if (saved?.label) return fieldLabel(saved);
    const shown = this.view.displayName(prop);
    if (saved?.type === 'uid')
      return fieldLabel({
        ...saved,
        label: shown && shown !== prop && shown !== propName(prop) ? shown : undefined,
      });
    if (prop === TITLE_PROP && (!shown || shown === 'title')) return t('typeTitle');
    return shown && shown !== prop ? shown : propName(prop);
  }

  resolve(link: string, source = '', field?: FieldSchema | null): TFile | null {
    if (field?.type === 'relation') {
      const note = /\.md$/i.test(link) ? link : `${link}.md`;
      // A vault path names a specific note. A short row link belongs to this field's target base.
      if (link.includes('/') || link.includes('\\'))
        return this.app.vault.getFileByPath(note.replaceAll('\\', '/'));
      const target = this.relatedBase(field);
      return target
        ? this.app.vault.getFileByPath(`${basePaths(target, this.store.root).rows}/${note}`)
        : null;
    }
    return this.app.metadataCache.getFirstLinkpathDest(link, source);
  }

  /**
   * One key for every way a link to a note is written (`[[id|Title]]`, a full path): the note's shortest link
   * text — a row's id, as `[[id|Title]]` says; `null` when the link leads nowhere (review 2A, N10).
   */
  linkKey(path: string, source = ''): string | null {
    const file = this.resolve(path, source);
    return file ? this.app.metadataCache.fileToLinktext(file, '', true) : null;
  }

  /** The link a moved card or a new row in a relation group gets: `[[id|Title]]` for a row, else as stored. */
  canonicalLink(value: unknown, source = ''): unknown {
    const path = parseLink(value)?.path;
    const file = path ? this.resolve(path, source) : null;
    return file && locateIn(this.store.root, file.path)?.kind === 'row' ? this.rowLink(file) : value;
  }

  /** Properties offered in lists: not the row icon, aliases and the other service keys. */
  isUserProp(prop: string): boolean {
    const key = noteKey(prop);
    if (key === null || key === 'title' || !SERVICE_KEYS.has(key)) return true;
    // A stamp the base shows as a field (G22): `buba-created` is a service key, its field is the person's.
    return isStampType(this.store.field(this.baseId, prop)?.type);
  }

  /**
   * All properties of the base, not only the visible ones: the fields of the schema, what the `.base` names,
   * and the title. For the row page, the property lists and the check of a new property name.
   */
  knownProps(): string[] {
    const out = new Set<string>([TITLE_PROP]);
    for (const f of this.store.fields(this.baseId)) out.add(f.prop);
    for (const p of this.view.getOrder()) out.add(fullProp(p));
    for (const p of this.view.declaredProps()) out.add(fullProp(p));
    return [...out].filter((p) => this.isUserProp(p) && p !== 'file.name');
  }

  /**
   * A new text property shown at once in this view (`show`): named `name` (the «+» window, as in Notion) or "New
   * property", then "… 2", "… 3" when taken; `null` at the limit.
   */
  createProp(name?: string, show = true, onWrite?: (write: Promise<unknown>) => void): string | null {
    if (this.structureRefused()) return null;
    if (!canAddField(this.store.fields(this.baseId).length)) {
      new Notice(t('fieldsLimit', { count: FIELDS_LIMIT }));
      return null;
    }
    const taken = new Set(this.knownProps());
    const own = (name ?? '')
      .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    let key = own || t('newProperty');
    // A key the module writes itself (`aliases`, `icon`, `buba-id`…) is no field's: a column «aliases» of a CSV
    // became a hidden field (review 11) — it takes «aliases 2».
    for (let n = 2; taken.has(`note.${key}`) || SERVICE_KEYS.has(key); n++)
      key = own ? `${own} ${n}` : t('newPropertyNumbered', { n });
    const prop = `note.${key}`;
    return this.#finishNewField(
      prop,
      this.store.saveField(this.baseId, { prop, type: 'text' }),
      show,
      onWrite,
    );
  }

  /**
   * «Created» or «Last edited» (G22): a field over the row key the module writes, named `name` or by its type. One
   * of each per base — its property is the key; `null` (with a notice) when the base has it already, or at the limit.
   */
  createStamp(
    type: StampType,
    name?: string,
    show = true,
    onWrite?: (write: Promise<unknown>) => void,
  ): string | null {
    if (this.structureRefused()) return null;
    const prop = STAMP_PROPS[type];
    const had = this.store.field(this.baseId, prop);
    if (had) {
      new Notice(ts('stampOnlyOne', { name: this.displayName(prop) }));
      return null;
    }
    if (!canAddField(this.store.fields(this.baseId).length)) {
      new Notice(t('fieldsLimit', { count: FIELDS_LIMIT }));
      return null;
    }
    const label = (name ?? '').replace(/\s+/g, ' ').trim() || typeLabel(type);
    return this.#finishNewField(
      prop,
      this.store.saveField(this.baseId, { id: '', prop, type, label }),
      show,
      onWrite,
    );
  }

  /* 
                                                                                                                   
                                                                                             
   */
  createMark(name?: string, show = true, onWrite?: (write: Promise<unknown>) => void): string | null {
    if (this.structureRefused()) return null;
    if (this.store.field(this.baseId, MARK_PROP)) {
      new Notice(ts('stampOnlyOne', { name: this.displayName(MARK_PROP) }));
      return null;
    }
    if (!canAddField(this.store.fields(this.baseId).length)) {
      new Notice(t('fieldsLimit', { count: FIELDS_LIMIT }));
      return null;
    }
    const label = (name ?? '').replace(/\s+/g, ' ').trim() || t('typeMark');
    const options = MARKS.map((mark) => ({ name: markName(mark), color: markOptionColor(mark) }));
    return this.#finishNewField(
      MARK_PROP,
      this.store.saveField(this.baseId, { id: '', prop: MARK_PROP, type: 'select', label, options }),
      show,
      onWrite,
    );
  }

  /* 
                                                                                                               
                                                                                                               
   */
  createNumber(name?: string, show = true, onWrite?: (write: Promise<unknown>) => void): string | null {
    if (this.structureRefused()) return null;
    if (this.store.fields(this.baseId).some((f) => f.type === 'uid')) {
      new Notice(tr('uidOne'));
      return null;
    }
    if (!canAddField(this.store.fields(this.baseId).length)) {
      new Notice(t('fieldsLimit', { count: FIELDS_LIMIT }));
      return null;
    }
    const prop = `note.${NUMBER_KEY}`;
    const label = (name ?? '').replace(/\s+/g, ' ').trim() || tr('roleNumber');
    const prefix = suggestPrefix(this.baseName(), vaultPrefixes(this.store));
    const store = this.store;
    const baseId = this.baseId;
    const saved = store.saveField(baseId, { id: '', prop, type: 'uid', label, prefix }).then(() =>
      holdNumbers(store, baseId).catch(() => {
        new Notice(tr('uidCreatedAssignFailed', { name: label }));
      }),
    );
    return this.#finishNewField(prop, saved, show, onWrite);
  }

  /** Group placement needs the actual result of writing the field before it can refer to its key. */
  #finishNewField(
    prop: string,
    write: Promise<unknown>,
    show: boolean,
    onWrite?: (write: Promise<unknown>) => void,
  ): string {
    const reveal = () => {
      const device = this.view.deviceOrder ?? this.view;
      if (show && !device.getOrder().includes(prop)) device.setOrder([...device.getOrder(), prop]);
    };
    if (onWrite)
      onWrite(
        write.then(() => {
          try {
            reveal();
          } catch {
            new Notice(t('pagePropertyShowFailed', { name: this.displayName(prop) }));
          }
        }),
      );
    else {
      void told(write, `field ${prop}`);
      reveal();
    }
    return prop;
  }

  /** Whether any row of this base has a value for the property. */
  hasValues(prop: string): boolean {
    return this.store.rows(this.baseId).some((f) => !isEmpty(this.raw(f, prop)));
  }

  /**
   * Renames a property. An empty one (just created) gets the new key outright; a filled one keeps its key in
   * the notes and formulas and changes only its label. Returns the property the field lives under now.
   */
  renameProp(prop: string, name: string): string {
    if (this.structureRefused()) return prop;
    const clean = name
      .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean || clean === this.displayName(prop)) return prop;
    const field = this.schema(prop);
    const next = `note.${clean}`;
    if (
      prop === TITLE_PROP ||
      // Stamps and the file mark are bound to their reserved keys even in an empty table.
      isMarkField(field) ||
      isStampType(field.type) ||
      field.type === 'uid' ||
      !prop.startsWith('note.') ||
      this.hasValues(prop) ||
      this.knownProps().includes(next) ||
      SERVICE_KEYS.has(clean)
    ) {
      this.saveSchema(prop, { ...field, label: clean === propName(prop) ? undefined : clean });
      this.view.setDisplayName(prop, null);
      return prop;
    }
    this.saveSchema(next, { ...field, prop: next, label: undefined });
    // Order, sorts, group, widths and colour rules of every view in one rewrite of the `.base` (review 2B, C-1).
    void Promise.resolve(this.view.renamePropInFile(prop, next)).catch((error: unknown) =>
      console.error('Buba: property not renamed in the .base files', error),
    );
    return next;
  }

  /**
   * Makes a property the "Tags" field (stage 5): the field moves to Obsidian's own `tags` key under the
   * property's name as its label, and the values move there as tags. `null` when the base has another `tags`
   * property already (that one is the tags field then).
   */
  async toTags(prop: string): Promise<string | null> {
    if (this.structureRefused()) return null;
    const field = this.schema(prop);
    const tagsField = (f: FieldSchema): FieldSchema => {
      const next: FieldSchema = { ...f, prop: TAGS_PROP, type: 'tags' };
      for (const key of ['options', 'default', 'display', 'showLabel', 'rollup', 'target', 'limit'] as const)
        delete next[key];
      return next;
    };
    if (prop === TAGS_PROP) {
      this.saveSchema(prop, tagsField(field));
      return prop;
    }
    const key = noteKey(prop);
    if (!key || this.knownProps().includes(TAGS_PROP)) {
      new Notice(t('tagsTaken'));
      return null;
    }
    const label = this.displayName(prop);
    // A mass edit (src/bases/mass-edit.ts): in portions, with progress and «Undo».
    const moved = await moveToTags(this, prop, {
      ...tagsField(field),
      label: label === TAGS_KEY ? undefined : label,
    });
    return moved ? TAGS_PROP : null;
  }

  /*                                                                                             */
  rowIcons(): boolean {
    return this.store.base(this.baseId)?.rowIcons !== false;
  }

  async setRowIcons(on: boolean): Promise<void> {
    if (this.structureRefused()) return;
    const info = this.store.base(this.baseId);
    if (!info) return;
    const next = { ...info };
    if (on) delete next.rowIcons;
    else next.rowIcons = false;
    await this.store.saveBase(next);
  }

  /** The "Parent" field of sub-items when the base has them on (base.json `subitems`), else `null`. */
  subitemsField(): FieldSchema | null {
    const id = this.store.base(this.baseId)?.subitems;
    const f = id ? this.store.fieldById(this.baseId, id) : undefined;
    return f && f.type === 'relation' && f.target === this.baseId && !f.reverseOf ? f : null;
  }

  /** Only the configured reverse of this task base's own Parent can disclose a branch in a list. */
  taskSubitemsProp(): string | null {
    if (this.store.base(this.baseId)?.template !== 'tasks') return null;
    const parent = this.subitemsField();
    if (!parent) return null;
    const field = this.reverseOf(parent)?.field;
    return field?.type === 'relation' && field.target === this.baseId ? field.prop : null;
  }

  /**
   * Off keeps the Parent field and its values, remembering its id for the next enable. A remembered
   * Parent can be restored even if an older base never had its reverse field. Without a remembered id,
   * reuse an existing pair or make the usual Parent and Sub-items fields.
   */
  async setSubitems(on: boolean): Promise<boolean> {
    if (this.structureRefused()) return false;
    const info = this.store.base(this.baseId);
    if (!info) return false;
    if (on && info.subitems) {
      if (this.subitemsField()) return true;
      new Notice(t('subitemsParentUnavailable'));
      return false;
    }
    if (!on && !info.subitems) return true;

    const remembered = Object.hasOwn(info, 'subitemsParentHint');
    const hint = info.subitemsParentHint;
    if (remembered && (typeof hint !== 'string' || !hint.trim())) {
      new Notice(t('subitemsParentHintUnreadable'));
      return false;
    }
    if (!on) {
      const next = { ...info, subitemsParentHint: info.subitems };
      delete next.subitems;
      await this.store.saveBase(next);
      return true;
    }
    if (typeof hint === 'string') {
      const field = this.store.fieldById(this.baseId, hint);
      if (
        !field ||
        field.id !== hint ||
        field.type !== 'relation' ||
        field.target !== this.baseId ||
        field.limit !== 'one' ||
        field.reverseOf ||
        field.archived
      ) {
        new Notice(t('subitemsParentUnavailable'));
        return false;
      }
      const next = { ...info, subitems: hint };
      delete next.subitemsParentHint;
      await this.store.saveBase(next);
      return true;
    }
    const fields = this.store.fields(this.baseId);
    let parent = fields.find(
      (f) =>
        f.type === 'relation' &&
        f.target === this.baseId &&
        !f.reverseOf &&
        f.limit === 'one' &&
        fields.some((r) => r.reverseOf === f.id),
    );
    const free = (name: string): string => {
      const taken = new Set(this.knownProps());
      let prop = `note.${name}`;
      for (let n = 2; taken.has(prop); n++) prop = `note.${name} ${n}`;
      return prop;
    };
    if (!parent) {
      const parentProp = free(t('parentItem'));
      parent = await this.store.saveField(this.baseId, {
        prop: parentProp,
        type: 'relation',
        target: this.baseId,
        limit: 'one',
      });
      const subProp = free(t('subItems'));
      await this.store.saveField(this.baseId, {
        prop: subProp,
        type: 'relation',
        target: this.baseId,
        reverseOf: parent.id,
      });
      const device = this.view.deviceOrder ?? this.view;
      device.setOrder([...device.getOrder(), parentProp, subProp]);
    }
    await this.store.saveBase({ ...this.store.base(this.baseId)!, subitems: parent.id });
    return true;
  }

  /** How the table and the list show sub-items (E4): base.json `subitemsShow` and `subitemsInclude`. */
  subitemsMode(): SubitemsMode {
    const info = this.store.base(this.baseId);
    return subitemsMode(info?.subitemsShow ?? 'nested', info?.subitemsInclude ?? 'all');
  }

  async setSubitemsMode(mode: SubitemsMode): Promise<void> {
    if (this.structureRefused()) return;
    const info = this.store.base(this.baseId);
    if (!info) return;
    const next = { ...info };
    if (mode.show === 'nested') delete next.subitemsShow;
    else next.subitemsShow = mode.show;
    if (mode.include === 'all') delete next.subitemsInclude;
    else next.subitemsInclude = mode.include;
    await this.store.saveBase(next);
  }

  #ownRow(file: TFile): boolean {
    return file.extension === 'md' && file.parent?.path === this.rowsFolder();
  }

  /** The parent of a row of this base through «Parent» of sub-items; `null` — none, or sub-items are off. */
  parentRow(file: TFile): TFile | null {
    const parent = this.subitemsField();
    if (!parent || !this.#ownRow(file)) return null;
    const row = this.related(file, parent.prop)[0];
    return row && row.path !== file.path && this.#ownRow(row) ? row : null;
  }

  /** The sub-items of a row of this base, every one of them, by title (the relation index's reverse side). */
  childRows(file: TFile): TFile[] {
    const parent = this.subitemsField();
    const index = this.store.relations;
    if (!parent || !index || !this.#ownRow(file)) return [];
    const files = index.index
      .reverse(file.path, this.baseId, parent.prop)
      .map((p) => this.app.vault.getFileByPath(p))
      .filter((f): f is TFile => !!f && f.path !== file.path && this.#ownRow(f));
    return files.sort((a, b) => naturalCollator.compare(this.title(a), this.title(b)));
  }

  /** The base's own icon (base.json `icon`): a Lucide id with a color, or an emoji that came from Notion. */
  baseIcon(): string | undefined {
    return this.store.base(this.baseId)?.icon;
  }

  async setBaseIcon(value: string | null): Promise<void> {
    if (this.structureRefused()) return;
    const info = this.store.base(this.baseId);
    if (!info) return;
    const next = { ...info };
    if (value) next.icon = value;
    else delete next.icon;
    await this.store.saveBase(next);
  }

  /*                                                                                   */
  pageLayout(): PageLayout {
    return parseLayout(this.store.base(this.baseId)?.page);
  }

  async setPageLayout(layout: PageLayout): Promise<void> {
    if (this.structureRefused()) return;
    await this.store.savePage(this.baseId, layoutData(layout) ?? undefined);
  }

  rowIcon(file: TFile): unknown {
    return this.store.rowIcon(file);
  }

  async setRowIcon(file: TFile, value: string | null): Promise<void> {
    await this.store.write(file, ICON_KEY, value);
  }

  /** Whether a name of the vault's people list is a person or an agent (engine.md E15); not in it — a person. */
  personKind(name: string): PersonKind {
    return this.store.people?.find(name)?.kind ?? 'person';
  }

  optionColor(prop: string, value: string): string {
    return this.schema(prop).options?.find((o) => o.name === value)?.color ?? 'gray';
  }

  /** A picker stays open during a write. Confirm the actual stored choices, including any applied limit. */
  async writePickerValues(
    file: TFile,
    prop: string,
    opened: FieldSchema,
    values: string[],
    edit?: (actual: string[]) => string[],
    step?: ChangeRecorder,
  ): Promise<string[] | undefined> {
    const current = this.schemaOf(file, prop);
    if (current.type !== opened.type || current.id !== opened.id || !!current.people !== !!opened.people)
      return;
    const encoded = (choices: string[]) =>
      current.type === 'select' ? (choices[0] ?? null) : choices.length ? choices : null;
    const decoded = current.type === 'tags' ? tagList : textValues;
    const next = encoded(values);
    let saved: string[] | undefined;
    try {
      await this.#write(file, prop, next, {
        step,
        update:
          edit &&
          ((actual) => {
            const schema = this.schemaOf(file, prop);
            if (schema.type !== opened.type || schema.id !== opened.id || !!schema.people !== !!opened.people)
              throw new WriteRefused();
            const result = withinLimits(schema.type, encoded(edit(decoded(actual))));
            if (result.refused) throw new WriteRefused();
            if (result.cut) new Notice(t('valueCut'));
            return result.value;
          }),
        stored: (value) => {
          saved = current.type === 'tags' ? tagList(value) : textValues(value);
        },
      });
    } catch (error) {
      // The file may already be committed if writing undo history failed afterwards.
      if (!saved) throw error;
    }
    return saved;
  }

  /** Writes a value; Ctrl+Z takes it back — as a step of its own, or in `step`, the step of the action it is part of. */
  write(
    file: TFile,
    prop: string,
    value: unknown,
    step?: ChangeRecorder,
    expected?: Readonly<Record<string, unknown>>,
    receipt?: unknown,
  ): Promise<void> {
    return this.#write(file, prop, value, { step, expected, receipt });
  }

  async #write(
    file: TFile,
    prop: string,
    value: unknown,
    {
      step,
      expected,
      receipt,
      stored,
      update,
      paste,
    }: {
      step?: ChangeRecorder;
      expected?: Readonly<Record<string, unknown>>;
      receipt?: unknown;
      paste?: PasteGuard;
      stored?: (value: unknown) => void;
      update?: (actual: unknown) => unknown;
    },
  ): Promise<void> {
    const key = noteKey(prop);
    if (key === null) return;
    // A locked base takes no edit, wherever it comes from: a cell, a card dragged, the row page, a swipe.
    const baseId = this.#baseOf(file);
    if (baseId && this.rowRefused(baseId)) {
      if (paste) throw new WriteRefused();
      return;
    }
    if (paste && !paste([prop], this.store.frontmatter(file))) throw new WriteRefused();
    const field = this.schemaOf(file, prop);
    if (field.type === 'rollup') return;
    // A stamp is the module's own (G22): nothing a person or a paste writes reaches it.
    if (isStampType(field.type)) return;
    // A reverse relation writes the rows of its forward base: a locked one, or one of a newer Buba, takes no edit.
    const fwdBase = field.type === 'relation' && field.reverseOf ? this.forwardOf(field)?.baseId : undefined;
    if (fwdBase && fwdBase !== baseId && this.rowRefused(fwdBase)) return;
    if (isMarkField(field)) return this.#writeMark(file, field, value, step, stored, paste);
    //                                                                                                          
    // for its digits is refused — the module cannot be broken by a paste.
    const fit = withinLimits(key === 'title' ? 'title' : field.type, value);
    if (fit.refused) {
      new Notice(t('valueTooLarge'));
      return;
    }
    if (fit.cut) new Notice(t('valueCut'));
    value = fit.value;
    // Ctrl+Z takes it back (history.ts): what was there, read before the write.
    const before = this.raw(file, prop);
    let written:
      { before: Readonly<Record<string, unknown>>; after: Readonly<Record<string, unknown>> } | undefined;
    const options = {
      ...(paste ? { guard: (fm: Readonly<Record<string, unknown>>) => paste([prop], fm) } : {}),
      onWritten: (before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>) => {
        written = { before, after };
      },
      ...(isSilent(step)
        ? {
            author: { ...this.store.author?.(), via: 'revert' as const },
            guard: rowRevertGuard(
              this.store,
              file,
              Object.fromEntries(
                Object.entries(expected ?? { [prop]: before }).map(([p, v]) => [noteKey(p) ?? p, v]),
              ),
              receipt,
            ),
          }
        : {}),
    };
    try {
      if (field.type === 'relation' && field.reverseOf) {
        await this.#writeReverse(file, field, value, step);
        return;
      }
      // A repeating task marked done has its own «Undo» in its notice (the status, the date and the comment). An
      // undo's or a redo's write puts «done» back as it was: no repeat, no comment (review b1).
      if (
        field.type === 'status' &&
        !isSilent(step) &&
        (await this.#repeatDone(file, field, key, value, step, paste))
      )
        return;
      if (key === 'title') await this.store.setTitle(file, typeof value === 'string' ? value : '', options);
      else await this.store.write(file, key, value, options, update);
      if (written) stored?.(written.after[key]);
      await this.#recordNativeWrite(file, [{ prop, before, value }], written, step);
    } catch (error) {
      //                                                                                                            
      //                                                                                                      
      //                                                         
      if (paste && error instanceof WriteRefused) throw error;
      console.error(`Buba: ${prop} not written to ${file.path}`, error);
      if (error instanceof SubitemCycle) new Notice(t('subitemsCycle'));
      else if (error instanceof MilestoneRefused && error.reason === 'binding')
        new Notice(t('milestoneChangeRefused'));
      else new Notice(t('writeFailed', { name: this.displayName(prop), row: this.displayTitle(file) }));
      throw error;
    }
  }

  /** A related page tab adds its forward link and disclosed filter values to the same existing note.
   * Refuse a changed link, schema or field value inside Obsidian's frontmatter transaction. */
  async writePageTabLink(
    file: TFile,
    values: Record<string, unknown>,
    expected: Readonly<Record<string, unknown>>,
    allowed: () => boolean,
  ): Promise<void> {
    let written:
      { before: Readonly<Record<string, unknown>>; after: Readonly<Record<string, unknown>> } | undefined;
    await this.store.writeMany(file, values, {
      guard: (actual) =>
        allowed() &&
        Object.entries(expected).every(
          ([key, value]) => JSON.stringify(actual[key] ?? null) === JSON.stringify(value ?? null),
        ),
      onWritten: (before, after) => {
        written = { before, after };
      },
    });
    const changes = Object.entries(values).map(([key, value]) => ({
      prop: `note.${key}`,
      before: expected[key],
      value,
    }));
    try {
      await this.#recordNativeWrite(file, changes, written);
    } catch (error) {
      console.warn('Buba: linked record saved; undo history failed', error);
      new Notice(t('pageTabHistoryFailed'));
    }
  }

  async #recordNativeWrite(
    file: TFile,
    requested: readonly { prop: string; before: unknown; value: unknown }[],
    written:
      { before: Readonly<Record<string, unknown>>; after: Readonly<Record<string, unknown>> } | undefined,
    step?: ChangeRecorder,
    current?: (replay?: boolean, actual?: Readonly<Record<string, unknown>>) => boolean,
  ): Promise<void> {
    const fields = this.store.fields(this.#baseOf(file) ?? this.baseId);
    const milestone = fields.find((field) => field.milestone?.side === 'task');
    const key = milestone && noteKey(milestone.prop);
    const implicit =
      key &&
      written &&
      !requested.some((value) => value.prop === milestone.prop) &&
      JSON.stringify(written.before[key] ?? null) !== JSON.stringify(written.after[key] ?? null);
    // A guarded range owns both halves in history, including an unchanged boundary. A complete no-op owns no step.
    if (
      current &&
      !implicit &&
      !requested.some(
        (value) =>
          JSON.stringify((written ? written.before[noteKey(value.prop)!] : value.before) ?? null) !==
          JSON.stringify((written ? written.after[noteKey(value.prop)!] : value.value) ?? null),
      )
    )
      return;
    const transaction = {};
    await historyOf(this.store).batch(async (recorder) => {
      for (const value of requested)
        recordValue(
          this,
          file,
          value.prop,
          written ? written.before[noteKey(value.prop)!] : value.before,
          written ? written.after[noteKey(value.prop)!] : value.value,
          recorder,
          current,
          transaction,
        );
      if (implicit && written)
        recordValue(
          this,
          file,
          milestone.prop,
          written.before[key],
          written.after[key],
          recorder,
          undefined,
          transaction,
        );
    }, step);
  }

  /**
   * Writes several values of one row in one rewrite of its note (a paste of a row of cells, Delete over them); Ctrl+Z
   * takes each back. What was there is read for every one of them before any is written (review b1, S1). The title,
   * a reverse relation and a status (a repeating task's «done») go through `write`, one after another. A property
   * named twice takes its last value. Ctrl+Z and Ctrl+Y of such a row write it back the same way (history.ts).
   */
  async writeRow(
    file: TFile,
    values: readonly (readonly [string, unknown])[],
    step?: ChangeRecorder,
    expected?: Readonly<Record<string, unknown>>,
    receipt?: unknown,
    scope?:
      ((replay?: boolean, actual?: Readonly<Record<string, unknown>>) => boolean) | { paste: PasteGuard },
  ): Promise<void> {
    const current = typeof scope === 'function' ? scope : undefined;
    const paste = typeof scope === 'object' ? scope.paste : undefined;
    const baseId = this.#baseOf(file);
    const replayRefusal =
      baseId && current && isSilent(step) ? this.store.refusal(baseId, 'row-write') : null;
    if (replayRefusal) throw new Error(lockNotice(replayRefusal));
    if (baseId && this.rowRefused(baseId)) {
      // A compared range writer must stop its queue on a refusal, rather than treating a no-op as success.
      if (expected || paste) throw new Error('Row write refused');
      return;
    }
    // Check ownership before routing to status/title/relation writers or silently skipping a rollup.
    if (
      current &&
      (!current(isSilent(step), this.store.frontmatter(file)) ||
        values.some(([prop]) => noteKey(prop) === 'title' || this.schemaOf(file, prop).type !== 'date'))
    ) {
      const message = t('dateRangeChanged');
      if (!isSilent(step)) new Notice(message);
      throw new Error(message);
    }
    if (
      paste &&
      !paste(
        values.map(([prop]) => prop),
        this.store.frontmatter(file),
      )
    )
      throw new WriteRefused();
    const plain: Record<string, unknown> = {};
    const done: { prop: string; before: unknown; value: unknown }[] = [];
    const own: (readonly [string, unknown])[] = [];
    // A property named twice (a date's end, also a column pasted): written once, recorded once, the last value.
    for (const [prop, value] of new Map(values)) {
      const key = noteKey(prop);
      if (key === null) continue;
      const field = this.schemaOf(file, prop);
      if (field.type === 'rollup') continue;
      if (
        key === 'title' ||
        field.type === 'status' ||
        isMarkField(field) ||
        (field.type === 'relation' && field.reverseOf)
      ) {
        own.push([prop, value]);
        continue;
      }
      done.push({ prop, before: this.raw(file, prop), value });
      plain[key] = value;
    }
    let ownPaste = paste;
    if (done.length) {
      let written:
        { before: Readonly<Record<string, unknown>>; after: Readonly<Record<string, unknown>> } | undefined;
      try {
        await this.store.writeMany(file, plain, {
          onWritten: (before, after) => {
            written = { before, after };
          },
          ...(paste
            ? {
                guard: (actual: Readonly<Record<string, unknown>>) =>
                  paste(
                    done.map((d) => d.prop),
                    actual,
                  ),
              }
            : {}),
          ...(isSilent(step) || expected || current
            ? {
                ...(isSilent(step) ? { author: { ...this.store.author?.(), via: 'revert' as const } } : {}),
                guard: (actual) =>
                  (!current || current(isSilent(step), actual)) &&
                  rowRevertGuard(
                    this.store,
                    file,
                    Object.fromEntries(
                      done.map((d) => [noteKey(d.prop)!, expected ? expected[d.prop] : d.before]),
                    ),
                    receipt,
                  )(actual),
              }
            : {}),
        });
      } catch (error) {
        if (paste && error instanceof WriteRefused) throw error;
        console.error(`Buba: ${done.map((d) => d.prop).join(', ')} not written to ${file.path}`, error);
        if (current) {
          const message =
            error instanceof WriteRefused
              ? t('dateRangeChanged')
              : t('writeFailed', {
                  name: this.displayName(done[0]!.prop),
                  row: this.displayTitle(file),
                });
          if (!isSilent(step)) new Notice(message);
          throw new Error(message);
        }
        if (!current || !isSilent(step))
          new Notice(
            t('writeFailed', {
              name: this.displayName(done[0]!.prop),
              row: this.displayTitle(file),
            }),
          );
        throw error;
      }
      await this.#recordNativeWrite(file, done, written, step, current);
      if (paste && written && own.length) {
        const committed = written.after;
        const after = Object.fromEntries(Object.keys(plain).map((key) => [key, committed[key]]));
        ownPaste = (props, actual) => paste(props, actual, after);
      }
    }
    for (const [prop, value] of own)
      await this.#write(file, prop, value, {
        step,
        expected: expected ? { [prop]: expected[prop] } : undefined,
        receipt,
        paste: ownPaste,
      });
  }

  /** `write` from a control that does not wait for it (a checkbox, a menu, a swipe): a refusal is told by `write`. */
  put(file: TFile, prop: string, value: unknown): void {
    this.write(file, prop, value).catch(() => undefined);
  }

  /**
   * A repeating task marked done (stage 6, core/bases/repeat.ts): the status goes back to its default and the
   * due date to the next time, in one write; a Buba comment on the row keeps the history ("Repeated: done on…").
   * Returns `false` for an ordinary status write.
   */
  async #repeatDone(
    file: TFile,
    field: FieldSchema,
    key: string,
    value: unknown,
    step: ChangeRecorder = historyOf(this.store),
    paste?: PasteGuard,
  ): Promise<boolean> {
    const baseId = this.#baseOf(file);
    if (!baseId) return false;
    const done = await writeRepeatDone(
      this.store,
      rowComments(),
      file,
      baseId,
      field,
      key,
      value,
      undefined,
      paste,
    );
    if (!done) return false;
    //                                                                                                             
    //                                                                                                           
    //                                                                    
    const after = done.after;
    let comment: Promise<FileComment | null> = done.comment;
    const receipt = receiptAfterHumanEdit(this.store, file, Object.keys(after));
    const replayGuard = (expected: Record<string, unknown>) => {
      const matches = rowRevertGuard(this.store, file, expected, receipt);
      return (actual: Readonly<Record<string, unknown>>) => done.bindingCurrent() && matches(actual);
    };
    const change: Change = {
      kind: 'run',
      undo: async () => {
        const fm = this.store.frontmatter(file);
        const back = Object.fromEntries(
          Object.entries(done.before).filter(
            ([k]) => JSON.stringify(fm[k] ?? null) === JSON.stringify(after[k] ?? null),
          ),
        );
        if (done.range && Object.keys(back).length !== Object.keys(after).length)
          throw new Error(t('dateRangeChanged'));
        if (Object.keys(back).length)
          await this.store.writeMany(file, back, {
            author: { ...this.store.author?.(), via: 'revert' },
            guard: replayGuard(Object.fromEntries(Object.keys(back).map((k) => [k, after[k]]))),
          });
        const c = await comment;
        if (c) await rowComments()?.removeComment(file.path, c.id);
      },
      redo: async () => {
        await this.store.writeMany(file, after, {
          author: { ...this.store.author?.(), via: 'revert' },
          guard: replayGuard(done.before),
        });
        comment =
          rowComments()
            ?.addComment(file.path, done.note)
            .catch(() => null) ?? Promise.resolve(null);
      },
    };
    step.record(change);
    repeatNotice(done.note, change);
    return true;
  }

  /**
   * Edits the reverse side of a relation (spec, stage 4): the links live in the other rows, so a row added here
   * gets a link to this one in its forward field, and a row removed loses it. A forward field limited to one
   * link has it replaced.
   */
  async #writeReverse(file: TFile, field: FieldSchema, value: unknown, step?: ChangeRecorder): Promise<void> {
    const fwd = this.forwardOf(field);
    if (!fwd) return;
    const want: TFile[] = [];
    for (const v of asList(value)) {
      const path = parseLink(v)?.path ?? (typeof v === 'string' ? v : '');
      const f = path ? this.resolve(path, file.path) : null;
      if (f && !want.includes(f)) want.push(f);
    }
    const have = this.related(file, field.prop);
    const key = noteKey(fwd.field.prop);
    if (!key) return;
    const link = this.rowLink(file);
    const leadsHere = (v: unknown, source: TFile) => {
      const path = parseLink(v)?.path;
      return !!path && this.resolve(path, source.path) === file;
    };
    const gone = have.filter((f) => !want.includes(f));
    const added = want.filter((f) => !have.includes(f));
    if (added.length && fwd.baseId === this.baseId && fwd.field.id === this.subitemsField()?.id) {
      // A reverse edit points each new child's Parent at file. Check before removing or adding any links.
      const ancestors = new Set<TFile>();
      for (let row: TFile | null = file; row && !ancestors.has(row); row = this.parentRow(row))
        ancestors.add(row);
      if (added.some((child) => ancestors.has(child))) throw new SubitemCycle();
    }
    // The forward rows own these links. Recording their native preimages also restores a displaced parent.
    const other = this.other(fwd.baseId);
    await historyOf(this.store).batch(async (recorder) => {
      for (const src of gone) {
        const left = asList(this.store.frontmatter(src)[key]).filter((v) => !leadsHere(v, src));
        await other.write(
          src,
          fwd.field.prop,
          fwd.field.limit === 'one' ? (left[0] ?? null) : left,
          recorder,
        );
      }
      for (const src of added) {
        const cur = asList(this.store.frontmatter(src)[key]).filter((v) => !leadsHere(v, src));
        await other.write(src, fwd.field.prop, fwd.field.limit === 'one' ? link : [...cur, link], recorder);
      }
    }, step);
    // The row the person edited is edited too, as in Notion (G22): its «Last edited», though its note holds no link.
    if (gone.length || added.length) await this.store.stampEdited(file);
  }

  /** Moves a row from one group of a property to another (a card dragged on the board): writes the new value. */
  async moveToGroup(
    file: TFile,
    prop: string,
    from: string,
    to: string,
    sample: unknown,
    step?: ChangeRecorder,
    linkKey?: (path: string) => string | null,
  ): Promise<void> {
    if (noteKey(prop) === null) return;
    const next = movedValue(
      this.raw(file, prop),
      this.schema(prop).type,
      from,
      to,
      sample,
      linkKey ?? ((p) => this.linkKey(p, file.path)),
    );
    await this.write(file, prop, next, step);
  }

  /** Link to a row of any base: `[[<rowId>|Title]]`. */
  /** `[[id|Title]]`; `title` for a row just made, whose title the metadata cache has not read yet. */
  rowLink(file: TFile, title?: string): string {
    return rowLink(file.basename, title || this.title(file) || t('untitled'));
  }

  /** Link to a file of a "Files" field. */
  fileLink(file: TFile): string {
    return fileLink(file.path, file.name);
  }

  /** A new row in this base or in another one (relation "Create"). */
  async createRow(
    title: string,
    values: Record<string, unknown> = {},
    baseId = this.baseId,
    from: {
      body?: string;
      id?: string;
      append?: AppendPosition;
      showOnCreate?: boolean;
      titleAtWrite?: () => string;
      onCreated?: (file: TFile, resume: () => Promise<TFile>) => void;
    } = {},
  ): Promise<TFile> {
    return this.store.createRow(baseId, title, newRowValues(this.store.fields(baseId), values), from);
  }

  /** Rows of a base, by title. */
  rowsOf(baseId: string): TFile[] {
    const titled = this.store.rows(baseId).map((f) => [this.store.title(f), f] as const);
    //                                                                                         
    titled.sort((a, b) => naturalCollator.compare(a[0], b[0]));
    return titled.map(([, f]) => f);
  }

  /** All bases, for "Related to". */
  bases(): { id: string; name: string }[] {
    return this.store.bases().map((b) => ({ id: b.id, name: b.name }));
  }

  /** Folder of the files of a row (any base). */
  filesFolder(row: TFile): string {
    return this.store.filesDir(this.store.baseIdOf(row.path) ?? this.baseId, row);
  }

  /** Label of a field for a row of another base. */
  labelOf(field: FieldSchema): string {
    return fieldLabel(field);
  }
}

/** Whether a file is a row of some base. */
export function isRow(store: BasesStore, file: TFile): boolean {
  return (
    file.extension === 'md' &&
    file.parent?.path === basePaths(store.baseIdOf(file.path) ?? '', store.root).rows
  );
}

/** A `TFile` from an abstract file, or `null`. */
export const asFile = (file: unknown): TFile | null => (file instanceof TFile ? file : null);
