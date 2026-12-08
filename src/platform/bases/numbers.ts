//                                                                                                                   
// device that holds the numbering gives reserves, numbers rows that have none, and makes a row's file show the number
// the log gives it. Another device asks for a reserve with an empty `num.want` the first time it opens such a base.
// The holder gives the agents' service its reserve too once it sees `svc.on` (`grantsDue`); the device that applies an
//                                                                                                             
// What the numbers are is the core's (core/bases/log/numbers.ts); this reads and writes the log and the notes.
import type { TFile } from 'obsidian';
import { rowPath } from '../../core/bases/paths.ts';
import type { FieldSchema } from '../../core/bases/fields.ts';
import {
  applyNumberLine,
  foldNumbers,
  grantsDue,
  handoverFrom,
  awaitedNumber,
  movedLine,
  nextNumber,
  NUMBER_KEY,
  numberChanges,
  numberText,
  parseNumberText,
  rowOfNumber,
  serviceNumber,
  unnumbered,
  type NumberState,
} from '../../core/bases/log/numbers.ts';
import { CREATED_KEY } from '../../core/bases/row.ts';
import { t } from '../../core/i18n/dict/bases-roles.ts';
import type { BaseLogs } from './log.ts';
import type { BasesStore } from './store.ts';

/** The kind of the copy made before the holder numbers rows that had none (backup.ts `START_KINDS`). */
export const NUMBERS_KIND = 'numbers';

export class RowNumbers {
  readonly #logs: BaseLogs;
  /** Work on a base's numbers one at a time: two rows made at once never read the same reserve. */
  readonly #queues = new Map<string, Promise<unknown>>();

  constructor(logs: BaseLogs) {
    this.#logs = logs;
  }

  get device(): string {
    return this.#logs.device;
  }

  /** The «ID» field of a base, when it has one. */
  field(store: BasesStore, baseId: string): FieldSchema | undefined {
    return store.fields(baseId).find((f) => f.type === 'uid');
  }

  /** Whether a base numbers its rows: it has «ID» and is no base of a newer Buba. */
  on(store: BasesStore, baseId: string): boolean {
    return !!this.field(store, baseId) && !store.newer(baseId);
  }

  #run<T>(baseId: string, job: () => Promise<T>): Promise<T> {
    const run = (this.#queues.get(baseId) ?? Promise.resolve()).then(job, job);
    this.#queues.set(
      baseId,
      run.catch(() => undefined),
    );
    return run;
  }

  /** The numbers as last folded, by the log's version: folded again only when other lines came. */
  readonly #folded = new Map<string, { version: number; state: NumberState }>();

  /** The numbers of a base now. Shared: changed only by `#add`, inside `#run`. */
  async state(baseId: string): Promise<NumberState> {
    // Only the lines of the numbers: a few per row, not the history.
    const lines = await this.#logs.numberLines(baseId);
    const version = this.#logs.version(baseId);
    const known = this.#folded.get(baseId);
    if (known?.version === version) return known.state;
    const state = foldNumbers(lines);
    this.#folded.set(baseId, { version, state });
    return state;
  }

  /** Writes a line of the numbers and applies it to the state known, so the next row does not fold the log again. */
  #add(baseId: string, action: Parameters<BaseLogs['add']>[1]): void {
    const before = this.#logs.version(baseId);
    const line = this.#logs.add(baseId, action);
    const known = this.#folded.get(baseId);
    if (known?.version === before && this.#logs.version(baseId) === before + 1) {
      applyNumberLine(known.state, line);
      known.version = before + 1;
    } else this.#folded.delete(baseId);
  }

  /**
   * The number of a row about to be made, written to the log at once: the keys go into the note's first write.
   * `null` — this device has no number to give now; the holder gives one when it sees the row.
   */
  take(
    store: BasesStore,
    baseId: string,
    rowId: string,
    fm: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const field = this.field(store, baseId);
    if (!field || store.newer(baseId)) return Promise.resolve(null);
    return this.#run(baseId, async () => {
      let state: NumberState;
      try {
        state = await this.state(baseId);
      } catch (error) {
        //                                                                                                    
        //                                                    
        console.error(`Buba: numbers of base ${baseId} not read`, error);
        return null;
      }
      const n = nextNumber(state, this.device);
      if (n === null) return null;
      this.#add(baseId, { op: 'num.assign', row: rowId, n });
      //                                                                                                          
      //                                                                          
      await this.#logs.flush(baseId).catch(() => undefined);
      return numberChanges(fm, field, n);
    });
  }

  /**
   * Whether a row an operation of the agents' service makes may take the number the service put in, read now without
   * writing (`serviceNumber`): `ok`; `none` — made as any row; `wait` — the holder's grant has not come here yet.
   * `svc` — the service's device id (the pair's); none — the one the log names.
   */
  async serviceVerdict(
    store: BasesStore,
    baseId: string,
    rowId: string,
    n: number,
    svc?: string | null,
  ): Promise<'ok' | 'none' | 'wait'> {
    if (!this.on(store, baseId)) return 'none';
    const state = await this.state(baseId);
    const id = svc ?? state.service;
    return id ? serviceNumber(state, id, rowId, n) : n <= state.max ? 'none' : 'wait';
  }

  /* 
                                                                                                                        
                                                                                                                       
                                                                    
   */
  given(store: BasesStore, baseId: string, rowId: string, n: number, svc?: string | null): Promise<boolean> {
    if (!this.field(store, baseId) || store.newer(baseId)) return Promise.resolve(false);
    return this.#run(baseId, async () => {
      let state: NumberState;
      try {
        state = await this.state(baseId);
      } catch (error) {
        console.error(`Buba: numbers of base ${baseId} not read`, error);
        return false;
      }
      const id = svc ?? state.service;
      if (!id || serviceNumber(state, id, rowId, n) !== 'ok') return false;
      // A repeat of the operation finds its number assigned already: no second line.
      if (state.owner.get(n) !== rowId) {
        this.#add(baseId, { op: 'num.assign', row: rowId, n });
        await this.#logs.flush(baseId).catch(() => undefined);
      }
      return true;
    });
  }

  /* 
                                                                                                                 
                                                                                                                      
                                                                       
   */
  moved(store: BasesStore, baseId: string, rowId: string, was: number): Promise<void> {
    if (!this.field(store, baseId) || store.newer(baseId)) return Promise.resolve();
    return this.#run(baseId, async () => {
      const state = await this.state(baseId);
      const now = state.numbers.get(rowId);
      if (now === was) return;
      if (state.moved.get(rowId)?.was === was) return;
      this.#add(baseId, { op: 'num.moved', row: rowId, was, ...(now === undefined ? {} : { now }) });
    });
  }

  /* 
                                                                                                                   
                                                                                                                               
                                                                                    
   */
  hold(store: BasesStore, baseId: string, first = false): Promise<void> {
    return this.#run(baseId, async () => {
      if (!this.on(store, baseId)) return;
      const state = await this.state(baseId);
      if (state.holder === this.device || (first && state.holder !== null)) return;
      //                                                                                                         
      //                                                                                             
      if (first && store.rows(baseId).some((f) => store.frontmatter(f)[NUMBER_KEY] !== undefined)) return;
      const from = state.holder === null && state.max === 0 ? 1 : handoverFrom(state);
      this.#add(baseId, { op: 'num.hold', from });
    });
  }

  /**
   * What this device owes a base's numbers now. Another device: ask for a reserve once. The holder: give the reserves
   * due, number the rows without one (oldest first, with a copy when it writes more than one), and make each row's
   * file show its number.
   */
  duties(store: BasesStore, baseId: string): Promise<void> {
    return this.#run(baseId, async () => {
      const field = this.field(store, baseId);
      if (!field || store.newer(baseId)) return;
      const state = await this.state(baseId);
      if (state.holder !== this.device) {
        if (!state.devices.has(this.device)) this.#add(baseId, { op: 'num.want' });
        return;
      }
      let max = state.max;
      for (const g of grantsDue(state)) {
        this.#add(baseId, { op: 'num.grant', ...g });
        max = Math.max(max, g.b);
      }
      const files = new Map(store.rows(baseId).map((f) => [f.basename, f]));
      // A stamp that is not text or a number (a list, a map) sorts as a row without one.
      const created = (f: TFile): string => {
        const v: unknown = store.frontmatter(f)[CREATED_KEY];
        return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
      };
      // A row whose note already shows a number of another device's reserve waits for that device's log.
      const fresh = unnumbered(state, [...files.keys()])
        // A note the cache has not read yet (just brought by Sync) may hold a number already: it waits too.
        .filter((row) => !!store.app.metadataCache.getFileCache(files.get(row)!))
        .filter((row) => !awaitedNumber(state, store.frontmatter(files.get(row)!)[NUMBER_KEY]))
        .sort((a, b) => {
          const x = created(files.get(a)!);
          const y = created(files.get(b)!);
          return x < y ? -1 : x > y ? 1 : a < b ? -1 : 1;
        });
      //                                                                                                         
      //                                                                                             
      const held = !!store.backups?.held(NUMBERS_KIND);
      if (held) fresh.length = 0;
      const numbers = new Map(state.numbers);
      for (const row of fresh) {
        numbers.set(row, ++max);
        // A row told another number (the service's, lost or not given): the agent hears of the new one.
        const moved = movedLine(state, row, max);
        this.#add(baseId, { op: 'num.assign', row, n: max });
        if (moved) this.#add(baseId, moved);
      }
      // Rows whose file does not show the number the log gives them: given just now, lost to another row, or a
      // device that wrote the note before it saw the log.
      const stale = [...files].filter(([row, f]) => {
        const n = numbers.get(row);
        // A note the cache has not read (just brought by Sync, a cache rebuilt) is not judged by empty properties.
        if (n === undefined || !store.app.metadataCache.getFileCache(f)) return false;
        const fm = store.frontmatter(f);
        if (fm[NUMBER_KEY] !== n) return true;
        // New letters (the old ones kept as an address in `prefixPast`): the alias follows them.
        const aliases = Array.isArray(fm.aliases) ? fm.aliases : [fm.aliases];
        return !!field.prefix && !aliases.includes(numberText(field.prefix, n));
      });
      // The numbers given on disk before any note shows them (review of the fixes, 7): a session that ends now never
      // gives them again.
      if (fresh.length) await this.#logs.flush(baseId).catch(() => undefined);
      if (!stale.length) return;
      const write = async (keep: (paths: string[]) => Promise<void>) => {
        await keep(stale.map(([, f]) => f.path));
        for (const [row, f] of stale) await store.writeNumber(f, field, numbers.get(row)!);
      };
      if (stale.length > 1 && store.backups) {
        if (store.backups.held(NUMBERS_KIND)) return;
        await store.backups.around(
          NUMBERS_KIND,
          t('backupNumbers', { base: store.baseName(baseId) }),
          [],
          (b) => write((paths) => b.keep(paths)),
        );
      } else await write(async () => {});
    });
  }

  /* 
                                                                                                                    
                                                                                                      
   */
  async find(store: BasesStore, text: string): Promise<TFile | null> {
    const wanted = parseNumberText(text);
    if (!wanted) return null;
    const bases = store
      .bases()
      .map((b) => ({ baseId: b.id, field: this.field(store, b.id) }))
      .filter(
        ({ field }) => field && (field.prefix === wanted.prefix || field.prefixPast?.includes(wanted.prefix)),
      )
      // The letters of now before the letters of before.
      .sort((a, b) => Number(b.field!.prefix === wanted.prefix) - Number(a.field!.prefix === wanted.prefix));
    for (const { baseId } of bases) {
      const row = rowOfNumber(await this.state(baseId), wanted.n);
      if (!row) continue;
      // The row moved to another base keeps its id: the old number stays its address there.
      for (const at of [
        baseId,
        ...store
          .bases()
          .map((b) => b.id)
          .filter((id) => id !== baseId),
      ]) {
        const file = store.app.vault.getFileByPath(rowPath(at, row, store.root));
        if (file) return file;
      }
    }
    // The log of the number not here yet (Sync brings the note before it): the row whose note holds the number.
    // The letters change, the numbers do not: old letters lead to the same number.
    for (const { baseId } of bases) {
      const file = store.rows(baseId).find((f) => store.frontmatter(f)[NUMBER_KEY] === wanted.n);
      if (file) return file;
    }
    return null;
  }
}
