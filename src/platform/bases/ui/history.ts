//                                                                                                    
//                                                                                                               
//                                                                                                              
//                                                                                                            
//                                                                                                               
//                                                                                                                                       
//                                                                                                                   
//                                                                                                                    
import { Notice, type App, type Scope, type TFile } from 'obsidian';
import { History, StepGone, type Recorder, type Step } from '../../../core/bases/history.ts';
import { BASES_DIR, rowPath } from '../../../core/bases/paths.ts';
import { asList } from '../../../core/bases/values.ts';
import { RANK_KEY } from '../../../core/bases/rank.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as tk } from '../../../core/i18n/dict/bases-keys.ts';
import { progressNotice } from './progress.ts';
import { showUndoNotice } from '../../undo-notice.ts';
import type { BasesStore } from '../store.ts';
import type { Db } from './db.ts';
import {
  bringBackAll,
  bringFileBack,
  setAside,
  setFileAside,
  toTrash,
  trashFileAside,
  type SetAside,
} from './row-delete.ts';
import { relocate } from './row-move.ts';
import { receiptAfterHumanEdit, rowRevertGuard } from '../row-receipt-restore.ts';
import { noteKey } from '../../../core/bases/fields.ts';

export type Change =
  /** A value or the title, written through `Db.write` (so a reverse relation, the title's links follow). */
  | {
      kind: 'value';
      db: Db;
      file: TFile;
      prop: string;
      before: unknown;
      after: unknown;
      receipt?: unknown;
      current?: (replay?: boolean, actual?: Readonly<Record<string, unknown>>) => boolean;
      replayed?: 'undo' | 'redo';
      /** Values committed together by one native row write. */
      transaction?: object;
    }
  /** A module's own key of a row written as is (the manual order, `buba-rank`). */
  | {
      kind: 'key';
      store: BasesStore;
      file: TFile;
      key: string;
      before: unknown;
      after: unknown;
      receipt?: unknown;
    }
  /** A row made: undone, it is set aside as a deleted row is. */
  | {
      kind: 'create';
      app: App;
      store: BasesStore;
      file: TFile;
      aside?: SetAside;
      position?: Extract<Change, { kind: 'run' }>;
    }
  /** Rows deleted (set aside in their base's `deleted/`, row-delete.ts). */
  | { kind: 'delete'; app: App; store: BasesStore; asides: SetAside[] }
  /**
   * A row's own file taken out of a «Files» field: set aside at `aside` while out, its place `at`. Brought back
   * beside its place (its name taken meanwhile), `relink` points the step's old value at where it came back.
   * `added` — a file the step copied into the row (an upload): undone, it goes aside; redone, it comes back.
   */
  | {
      kind: 'file';
      app: App;
      baseId: string;
      /** The collection root of the row (engine.md E6): absent — Bases'. */
      root?: string;
      at: string;
      aside: string;
      out: boolean;
      added?: true;
      relink?: (from: string, to: string) => void;
    }
  /** A row moved to another base. */
  | { kind: 'move'; app: App; store: BasesStore; file: TFile; from: string; to: string }
  /* 
                                                                                                                  
                                                                                                                    
   */
  | { kind: 'run'; undo: () => Promise<void>; redo: () => Promise<void> }
  /** What cannot be undone (a property deleted for good): Ctrl+Z stops here and says so, never past it. */
  | { kind: 'fence'; text: string };

/** Ctrl+Z at a fence: nothing is undone, the notice says why. */
class Fenced extends Error {}

/** Rows set aside that no step can bring back any more go to the trash. */
function dropped(step: Step<Change>, side: 'undo' | 'redo'): void {
  for (const c of step) {
    // A deletion that can no longer be undone; a creation undone that can no longer be redone.
    if (c.kind === 'delete' && side === 'undo') void toTrash(c.app, c.asides);
    if (c.kind === 'create' && side === 'redo' && c.aside) void toTrash(c.app, [c.aside]);
    // A file taken out that can no longer be put back.
    if (c.kind === 'file' && c.out) void trashFileAside(c.app, c.aside);
  }
}

/** The Bases module's stack: the one of the collection root `__buba-data/bases`. */
export const history = new History<Change>({ limit: 100, dropped });

/** The stacks of the other modules, by their collection root. */
const stacks = new Map<string, History<Change>>();

/**
 * The undo stack of the module a store belongs to, by its collection root: Bases' `history` for theirs (and for a
 * store that names none), its own for every other root, made on the first ask.
 */
export function historyOf(store: Pick<BasesStore, 'root'> | null | undefined): History<Change> {
  const root = store?.root ?? BASES_DIR;
  if (root === BASES_DIR) return history;
  let stack = stacks.get(root);
  if (!stack) stacks.set(root, (stack = new History<Change>({ limit: 100, dropped })));
  return stack;
}

/** The stack holding `change`, else Bases'. */
function stackOf(change: Change): History<Change> {
  for (const stack of [history, ...stacks.values()]) if (stack.whereIs(change) !== null) return stack;
  return history;
}

/** Views to redraw when an undo or redo moves a row in the manual order. */
const orderListeners = new Set<() => void>();

/**
 * Calls `listener` when an undo or redo writes a row's place in the manual order (`buba-rank`). Bases does not
 * report a change of that key as a data update, so without it the row stayed where it was dropped after Ctrl+Z
 * (audit 31.10): the drop itself redraws its view, the undo had nothing to redraw.
 */
export function onOrderUndone(listener: () => void): () => void {
  orderListeners.add(listener);
  return () => orderListeners.delete(listener);
}

export function signalOrderUndo(): void {
  for (const redraw of orderListeners) redraw();
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Where a write's change goes: the action's step (`history.batch`), a step of its own, or nowhere (an undo). */
export type ChangeRecorder = Recorder<Change>;

/** Records a value written through `Db.write`, unless nothing changed: into `step`, by default a step of its own. */
export function recordValue(
  db: Db,
  file: TFile,
  prop: string,
  before: unknown,
  after: unknown,
  step: ChangeRecorder = historyOf(db.store),
  current?: (replay?: boolean, actual?: Readonly<Record<string, unknown>>) => boolean,
  transaction?: object,
): void {
  if (!same(before, after) || current)
    step.record({
      kind: 'value',
      db,
      file,
      prop,
      before,
      after,
      receipt: receiptAfterHumanEdit(db.store, file, [noteKey(prop) ?? prop]),
      ...(current ? { current } : {}),
      ...(transaction ? { transaction } : {}),
    });
}

/* 
                                                                                                               
                                                                                                               
                                                                                         
 */
function rowGone(c: Change): boolean {
  if (c.kind === 'value') return c.db.app.vault.getAbstractFileByPath(c.file.path) !== c.file;
  if (c.kind === 'key') return c.store.app.vault.getAbstractFileByPath(c.file.path) !== c.file;
  if (c.kind === 'move' || (c.kind === 'create' && !c.aside))
    return c.app.vault.getAbstractFileByPath(c.file.path) !== c.file;
  return false;
}

/** History returns the same step on a retry. Keep the durable prefix until the complete step changes sides. */
const completed = new WeakMap<readonly Change[], number>();

/**
 * Applies the changes of a step that still have their rows; none has — the step can never be done. A long one (a
 * paste of hundreds of cells) shows its progress, as the paste did.
 */
async function applyStep(changes: readonly Change[], back: boolean): Promise<void> {
  const resumed = completed.get(changes) ?? 0;
  let applied = resumed;
  let done = 0;
  const progress = progressNotice((n, total) =>
    tk(back ? 'undoProgress' : 'redoProgress', { done: n, total }),
  );
  const order = back ? [...changes].reverse() : changes;
  try {
    for (let i = 0; i < order.length;) {
      const c = order[i]!;
      // A row's values one after another (a paste, Delete over cells): one rewrite of its note, not one a value
      // (review b1). Each value ends as it was before the first of them, or after the last.
      let j = i + 1;
      if (c.kind === 'value') while (j < order.length && sameRow(order[j]!, c)) j++;
      done += j - i;
      progress.step(done, changes.length);
      // A guarded date range also validates its already restored boundaries on retry.
      if (j <= resumed && !order.slice(i, j).some((d) => d.kind === 'value' && d.current)) {
        i = j;
        continue;
      }
      if (!rowGone(c)) {
        if (c.kind === 'value' && (j - i > 1 || c.current)) {
          const group = order.slice(i, j) as Extract<Change, { kind: 'value' }>[];
          const guarded = group.some((value) => value.current);
          const direction = back ? 'undo' : 'redo';
          const replayed = guarded && group.every((value) => value.replayed === direction);
          await c.db.writeRow(
            c.file,
            order.slice(i, j).map((v) => {
              const d = v as typeof c;
              return [d.prop, back ? d.before : d.after] as const;
            }),
            history.silent,
            Object.fromEntries(
              order
                .slice(i, j)
                .reverse()
                .map((v) => {
                  const d = v as typeof c;
                  return [d.prop, replayed ? (back ? d.before : d.after) : back ? d.after : d.before];
                }),
            ),
            c.receipt,
            guarded
              ? (replay, actual) => group.every((value) => !value.current || value.current(replay, actual))
              : undefined,
          );
          if (guarded) for (const value of group) value.replayed = direction;
        } else await apply(c, back);
        applied += j - i;
        if (j > resumed) completed.set(changes, j);
      }
      i = j;
    }
  } finally {
    progress.close();
  }
  completed.delete(changes);
  if (!applied && changes.length) throw new StepGone(t('rowsNotBack'));
}

/** A value of the same row of the same base as `c`. */
function sameRow(d: Change, c: Extract<Change, { kind: 'value' }>): boolean {
  return (
    d.kind === 'value' &&
    d.file === c.file &&
    d.db === c.db &&
    (c.transaction ? d.transaction === c.transaction : !d.transaction && !!c.current && !!d.current)
  );
}

async function apply(c: Change, back: boolean): Promise<void> {
  switch (c.kind) {
    case 'value':
      if (c.current)
        return c.db.writeRow(
          c.file,
          [[c.prop, back ? c.before : c.after]],
          history.silent,
          { [c.prop]: back ? c.after : c.before },
          c.receipt,
          c.current,
        );
      // The undo's own write: not a new step.
      await c.db.write(
        c.file,
        c.prop,
        back ? c.before : c.after,
        history.silent,
        { [c.prop]: back ? c.after : c.before },
        c.receipt,
      );
      return;
    case 'key':
      await c.store.write(c.file, c.key, back ? c.before : c.after, {
        author: { ...c.store.author?.(), via: 'revert' },
        guard: rowRevertGuard(c.store, c.file, { [c.key]: back ? c.after : c.before }, c.receipt),
      });
      if (c.key === RANK_KEY) signalOrderUndo();
      return;
    case 'create':
      if (c.position) await (back ? c.position.undo() : c.position.redo());
      try {
        if (back) c.aside = await setAside(c.app, c.store, c.file);
        else if (c.aside) {
          await bringBackAll(c.app, [c.aside]);
          c.aside = undefined;
        }
      } catch (error) {
        if (c.position) await (back ? c.position.redo() : c.position.undo());
        throw error;
      }
      return;
    case 'delete':
      if (back) await bringBackAll(c.app, c.asides);
      else
        for (const [i, a] of c.asides.entries()) {
          // Redone: the row brought back goes aside again.
          const file = c.app.vault.getFileByPath(rowPath(a.baseId, a.rowId, a.root));
          if (file) c.asides[i] = await setAside(c.app, c.store, file);
        }
      return;
    case 'move':
      await relocate(c.app, c.store, c.file, back ? c.from : c.to);
      return;
    case 'file': {
      // Each side once: a step half done before (its value refused after the file came back) is tried again whole.
      if (c.added ? !back : back) {
        if (!c.out) return;
        const at = await bringFileBack(c.app, c.aside, c.at);
        if (at === null) throw new StepGone(t('fileNotBack'));
        if (at !== c.at) {
          c.relink?.(c.at, at);
          c.at = at;
        }
        c.out = false;
      } else {
        if (c.out) return;
        const file = c.app.vault.getFileByPath(c.at);
        if (!file) return;
        c.aside = await setFileAside(c.app, c.baseId, file, c.root);
        c.out = true;
      }
      return;
    }
    case 'run':
      await (back ? c.undo() : c.redo());
      return;
    case 'fence':
      throw new Fenced(c.text);
  }
}

/* 
                                                                                                                    
                                                                                                                 
                                                                        
 */
export function fence(text: string, stack: History<Change> = history): void {
  stack.record({ kind: 'fence', text });
}

/**
 * A write Ctrl+Z and Ctrl+Shift+Z do not run under (a paste being written, clipboard.ts): its step is not on the
 * stack yet, and Ctrl+Z would take back the step before it. `true` — it said so, nothing is done.
 */
let held: ((stack: History<Change>) => boolean) | null = null;

export function holdUndoWhile(busy: (stack: History<Change>) => boolean): void {
  held = busy;
}

const fail = (error: unknown) => {
  if (error instanceof Fenced || error instanceof StepGone) {
    new Notice(error.message);
    return;
  }
  console.error('Buba: undo or redo failed', error);
  new Notice(t('undoFailed', { error: error instanceof Error ? error.message : String(error) }));
};

/**
 * Takes back the last step of `stack` (Bases' by default); a notice says when there is nothing to take back.
 * Resolves when it is done.
 */
export function undo(stack: History<Change> = history): Promise<void> {
  if (held?.(stack)) return Promise.resolve();
  return stack
    .undo((step) => applyStep(step, true))
    .then((done) => {
      if (!done && !stack.canUndo) new Notice(t('nothingToUndo'));
    }, fail);
}

export function redo(stack: History<Change> = history): Promise<void> {
  if (held?.(stack)) return Promise.resolve();
  return stack
    .redo((step) => applyStep(step, false))
    .then((done) => {
      if (!done && !stack.canRedo) new Notice(t('nothingToRedo'));
    }, fail);
}

/** Runs `run` as one step of `stack` and gives back its changes, for its notice's «Undo» (`takeBack`). */
export async function asStep(
  run: (step: ChangeRecorder) => Promise<void>,
  stack: History<Change> = history,
): Promise<Change[]> {
  const mine: Change[] = [];
  await stack.batch((step) =>
    run({
      record: (c) => {
        mine.push(c);
        step.record(c);
      },
    }),
  );
  return mine;
}

/* 
                                                                                                        
                                                                                                               
                                                                                                                  
                                                     
 */
export async function takeBack(changes: readonly Change[]): Promise<void> {
  const first = changes[0];
  if (!first) return;
  const stack = stackOf(first);
  const where = stack.whereIs(first);
  if (where === 'redo') return;
  if (where === 'last') return undo(stack);
  //                                                                                                              
  //                                                        
  const all = stack.changes();
  const at = all.indexOf(first);
  const after = (at >= 0 ? all.slice(at + 1) : all).filter((x) => !changes.includes(x));
  if (where === 'undo') stack.forget(first);
  //                                                                                                              
  //                                                                                                             
  //                                                                              
  try {
    for (const c of [...changes].reverse()) {
      if (rowGone(c)) continue;
      if (c.kind === 'value') await takeValueBack(c, after);
      else if (c.kind === 'key') {
        if (same(c.store.frontmatter(c.file)[c.key], c.after)) await apply(c, true);
      } else await apply(c, true);
    }
  } catch (error) {
    fail(error);
  }
}

/* 
                                                                                                                 
                                                                                                               
                                                                                                        
 */
async function takeValueBack(c: Extract<Change, { kind: 'value' }>, after: readonly Change[]): Promise<void> {
  const now = c.db.raw(c.file, c.prop);
  const later = after.filter(
    (l): l is Extract<Change, { kind: 'value' }> =>
      l !== c && l.kind === 'value' && l.file === c.file && l.prop === c.prop,
  );
  if (same(now, c.after)) {
    await apply(c, true);
    return;
  }
  if (!Array.isArray(c.before) && !Array.isArray(c.after)) {
    // Changed since: left as it is; a later step that started from this one starts from what was before it.
    for (const l of later) if (same(l.before, c.after)) l.before = c.before;
    return;
  }
  const without = listWithout(c.before, c.after);
  for (const l of later) {
    l.before = without(l.before);
    l.after = without(l.after);
  }
  const next = without(now);
  if (!same(next, asList(now))) await c.db.write(c.file, c.prop, next, history.silent);
}

/**
 * A list with a change from `before` to `after` taken back and the rest kept: the items it added go, the items it
 * took come back once, at the end.
 */
function listWithout(before: unknown, after: unknown): (value: unknown) => unknown[] {
  const key = (v: unknown) => JSON.stringify(v ?? null);
  const was = asList(before);
  const became = asList(after);
  const added = new Set(became.map(key).filter((k) => !was.some((v) => key(v) === k)));
  const taken = was.filter((v) => !became.some((w) => key(w) === key(v)));
  return (value) => {
    const kept = asList(value).filter((v) => !added.has(key(v)));
    return [...kept, ...taken.filter((v) => !kept.some((w) => key(w) === key(v)))];
  };
}

/** How long notices with «Undo» stay. */
const UNDO_NOTICE_MS = 6000;

/** A notice with «Undo» that runs `undo` once; it stays `ms`. */
export function undoNotice(text: string, undo: () => Promise<void>, ms = UNDO_NOTICE_MS): void {
  const body = createFragment((f) => {
    f.createSpan({ text: `${text} ` });
    const a = f.createEl('a', { cls: 'buba-base-notice-undo', text: t('undoAction'), href: '#' });
    a.addEventListener('click', (e) => {
      e.preventDefault();
      notice.hide();
      undo().catch((error: unknown) => console.error('Buba: not undone', error));
    });
  });
  const notice = showUndoNotice(body, ms);
}

/** Whether the focus is in a text — an input, a text area, the editor: its own Ctrl+Z, Ctrl+A work there. */
export function inText(): boolean {
  // `instanceOf`, not `instanceof`: in a pop-out window the focused element is of that window's classes.
  const el = activeDocument.activeElement;
  if (!el?.instanceOf(HTMLElement)) return false;
  //                                                                                                             
  //                       
  if (el.instanceOf(HTMLInputElement)) return !NOT_TEXT.has(el.type);
  return el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

/** Whether the focus is among a page's comments (their list, «All discussions», the comments panel). */
export function inComments(): boolean {
  const el = activeDocument.activeElement;
  return !!el?.instanceOf(HTMLElement) && !!el.closest('.buba-threads, .buba-discussions, .buba-comments');
}

/** Inputs that take no typing: keys pressed on them are the view's. */
const NOT_TEXT = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'image',
  'range',
  'color',
  'file',
]);

/**
 * Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y in `scope`: the module's undo and redo, unless the focus is in a text (the key
 * then goes on to the text). `selectAll` — Ctrl+A chooses rows there.
 */
export function bindHistoryKeys(
  scope: Scope,
  selectAll?: () => boolean,
  stack: History<Change> = history,
): () => void {
  const key = (run: (stack: History<Change>) => Promise<void>) => () => {
    // Comments are not on this stack: Ctrl+Z among them is not an undo of the bases (G02 review F5).
    if (inText() || inComments()) return true;
    void run(stack);
    return false;
  };
  // A letter in capitals: Obsidian matches it by the key code on any layout; 'z' matched only a typed «z», and
  //                                                                                    
  const keys = [
    scope.register(['Mod'], 'Z', key(undo)),
    scope.register(['Mod', 'Shift'], 'Z', key(redo)),
    scope.register(['Mod'], 'Y', key(redo)),
  ];
  if (selectAll)
    keys.push(
      scope.register(['Mod'], 'A', () => {
        if (inText()) return true;
        return !selectAll();
      }),
    );
  return () => {
    for (const handler of keys) if (handler) scope.unregister(handler);
  };
}
