import type { TFile } from 'obsidian';
import { sameValue } from '../../../core/bases/backup.ts';
import { StepGone } from '../../../core/bases/history.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { DropChanged } from '../drop-view-sort.ts';
import { AppendTailFull, type BasesStore } from '../store.ts';
import { duplicateRow } from '../row-duplicate.ts';
import {
  byRank,
  compactAppendTail,
  isRank,
  placeRows,
  rankOf,
  type Ranked,
} from '../../../core/bases/rank.ts';
import { historyOf, signalOrderUndo, type Change, type ChangeRecorder } from './history.ts';

export interface DropRank {
  file: TFile;
  path: string;
  before: unknown;
  after: unknown;
}

export class PartialDrop extends Error {
  constructor(error: unknown, recovery: unknown) {
    super(t('rowDropPartial'), { cause: new AggregateError([error, recovery]) });
  }
}

/** Undo changes only rank fields. A failed write is compensated only while its exact value is still present. */
export async function writeDropRanks(
  store: BasesStore,
  rows: readonly DropRank[],
  rowGuard: () => void,
  current: () => void,
  manual: () => Promise<boolean>,
  options?: { partOfCreation: true },
): Promise<Extract<Change, { kind: 'run' }>[]> {
  if (!rows.length) return [];
  const stack = historyOf(store);
  let recovery: (() => Promise<void>) | null = null;
  const superseded = new Set<DropRank>();
  const find = (r: DropRank) => {
    if (r.file.path !== r.path || store.app.vault.getFileByPath(r.path) !== r.file) throw new DropChanged();
  };
  const read = async (r: DropRank) => {
    find(r);
    return store.readRowRank(r.file);
  };
  const source = (r: DropRank, back: boolean) => (back ? r.after : r.before);
  const write = (r: DropRank, back: boolean, active?: () => void) =>
    store.compareRowRank(r.file, r.path, source(r, back), source(r, !back), () => {
      rowGuard();
      find(r);
      active?.();
    });
  async function run(back: boolean, active?: () => void): Promise<void> {
    rowGuard();
    active?.();
    await Promise.all(
      rows.map(async (r) => {
        if (superseded.has(r)) return;
        const present = store.app.vault.getFileByPath(r.path) === r.file && r.file.path === r.path;
        if (present && sameValue(await read(r), source(r, back))) return;
        // A later edit took ownership of this neighbour. Undo/redo of the creation still owns its new file.
        if (!active && options?.partOfCreation) superseded.add(r);
        else throw new DropChanged();
      }),
    );
    rowGuard();
    active?.();
    if (active && !(await manual())) throw new DropChanged();
    const touched: DropRank[] = [];
    try {
      for (const r of rows) {
        if (superseded.has(r)) continue;
        rowGuard();
        active?.();
        touched.push(r);
        await write(r, back, active);
      }
      if (active && !(await manual())) throw new DropChanged();
    } catch (error) {
      const restore = async () => {
        const errors: unknown[] = [];
        for (const r of [...touched].reverse()) {
          try {
            if (sameValue(await read(r), source(r, !back))) await write(r, !back);
          } catch (err) {
            errors.push(err);
          }
        }
        if (errors.length) throw new AggregateError(errors);
      };
      try {
        await restore();
      } catch (restoreError) {
        recovery = async () => {
          await restore();
          recovery = null;
          signalOrderUndo();
        };
        if (active)
          stack.record({
            kind: 'run',
            undo: async () => {
              await recovery?.();
              // Recovery consumes this failed action; it is never offered as Redo.
              throw new StepGone(t('rowDropRecovered'));
            },
            redo: async () => {
              throw new StepGone(t('rowDropChanged'));
            },
          });
        throw new PartialDrop(error, restoreError);
      }
      throw error;
    } finally {
      signalOrderUndo();
    }
  }
  await run(false, current);
  const change: Change = {
    kind: 'run',
    undo: async () => {
      await recovery?.();
      await run(true);
    },
    redo: async () => {
      await recovery?.();
      await run(false);
    },
  };
  if (!options?.partOfCreation) stack.record(change);
  return [change];
}

/** Only a visible filename/rank beyond the last representable key needs a repair. Rank CAS and its
 * compensation are the same as a positional drop's; the enclosing creation owns the undo step. */
export async function createAtTableEnd(
  store: BasesStore,
  baseId: string,
  create: (record: (file: TFile) => void) => Promise<TFile>,
  step: ChangeRecorder,
  manual: () => boolean,
): Promise<TFile> {
  let recorded = false;
  const run = async (position?: Extract<Change, { kind: 'run' }>) => {
    const record = (file: TFile) => {
      if (recorded) return;
      recorded = true;
      step.record({ kind: 'create', app: store.app, store, file, position });
    };
    const file = await create(record);
    record(file);
    return file;
  };
  try {
    return await run();
  } catch (error) {
    if (recorded || !(error instanceof AppendTailFull)) throw error;
    // Rank is shared between views. Include cached neighbours before the visible edge only in this rare
    //                                                                                          
    const visible = new Set(error.rows.filter((file) => store.app.vault.getFileByPath(file.path) === file));
    const files = new Map(store.rows(baseId).map((file) => [file.path, file]));
    if ([...visible].some((file) => files.get(file.path) !== file)) throw error;
    const before = new Map<string, unknown>();
    const candidates: Ranked[] = [];
    let edge = '';
    await store.readAppendRanks(files.values(), (file, raw) => {
      before.set(file.path, raw);
      const key = rankOf(raw, file.basename);
      candidates.push({ path: file.path, key });
      if (visible.has(file) && key > edge) edge = key;
    });
    const ranks = candidates.filter((row) => row.key <= edge);
    const keys = compactAppendTail(ranks);
    if (!keys.size) throw error;
    const rows = [...keys].map(([path, after]) => {
      const file = files.get(path)!;
      return { file, path, before: before.get(path), after };
    });
    const guard = () => store.refuse(baseId, 'row-write');
    const current = () => {
      if (!manual()) throw new DropChanged();
    };
    const [repair] = await writeDropRanks(store, rows, guard, current, async () => manual(), {
      partOfCreation: true,
    });
    try {
      current();
      return await run(repair);
    } catch (failure) {
      if (recorded) throw failure;
      try {
        await repair!.undo();
      } catch (recovery) {
        step.record(repair!);
        throw new PartialDrop(failure, recovery);
      }
      throw failure;
    }
  }
}

/** A row page and My Tasks have no single persisted view order. Place each copy in its source base,
 * including neighbours hidden by an aggregate filter. Legacy filename or tied ranks may require a local repair. */
export async function duplicateInSourceOrder(
  store: BasesStore,
  original: TFile,
  step: ChangeRecorder,
): Promise<TFile> {
  const baseId = store.baseIdOf(original.path);
  if (!baseId) throw new DropChanged();
  const filePath = original.path;
  const guard = () => {
    if (original.path !== filePath || store.app.vault.getFileByPath(filePath) !== original)
      throw new DropChanged();
    store.refuse(baseId, 'row-write');
  };
  guard();
  const neighbours = new Map<string, { file: TFile; before: unknown }>();
  const candidates: Ranked[] = [];
  await store.readAppendRanks(store.rows(baseId), (file, before) => {
    neighbours.set(file.path, { file, before });
    candidates.push({ path: file.path, key: rankOf(before, file.basename) });
  });
  const ordered = byRank(
    candidates,
    (row) => row.key,
    (row) => row.path,
  );
  const at = ordered.findIndex((row) => row.path === filePath);
  if (at < 0) throw new DropChanged();
  // An empty path cannot belong to a vault file. placeRows puts this new row before the next existing neighbour.
  const insert = (order: Ranked[]) => placeRows([...order, { path: '', key: '' }], [''], at + 1);
  let plan = insert(ordered);
  // An imported maximum-length rank at the very end cannot grow another digit. Make room in the
  // same suffix used by table append and include that repair in the copy's Undo.
  if ([...plan.values()].some((key) => !isRank(key))) {
    const tail = compactAppendTail(ordered);
    plan = new Map([
      ...tail,
      ...insert(ordered.map((row) => ({ ...row, key: tail.get(row.path) ?? row.key }))),
    ]);
  }
  const rank = plan.get('');
  plan.delete('');
  if (!isRank(rank) || [...plan.values()].some((k) => !isRank(k))) throw new DropChanged();
  const changes = [...plan].map(([path, after]) => ({ ...neighbours.get(path)!, path, after }));
  const [repair] = await writeDropRanks(store, changes, guard, guard, async () => true, {
    partOfCreation: true,
  });
  let recorded = false;
  try {
    guard();
    return await duplicateRow(store.app, store, original, {
      rank,
      onCreated: (file) => {
        step.record({ kind: 'create', app: store.app, store, file, position: repair });
        recorded = true;
      },
    });
  } catch (failure) {
    if (!recorded && repair) {
      try {
        await repair.undo();
      } catch (recovery) {
        step.record(repair);
        throw new PartialDrop(failure, recovery);
      }
    }
    throw failure;
  }
}
