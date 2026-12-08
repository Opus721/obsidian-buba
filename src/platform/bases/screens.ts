//                                                                                                             
// (core/bases/screens.ts), read from the notes once and kept, a row read again when its note changes, a base read
// again when its fields change. The Tasks entry and its view follow these changes.
import { TFile, type App, type EventRef } from 'obsidian';
import type { BaseInfo } from '../../core/bases/base.ts';
import { createdOf } from '../../core/bases/created.ts';
import { locateIn } from '../../core/bases/paths.ts';
import {
  meNames,
  screenFields,
  taskFact,
  type ScreenFields,
  type TaskFact,
} from '../../core/bases/screens.ts';
import { SavedTaskViews } from './saved-task-views.ts';
import type { BasesStore } from './store.ts';

/** Changes of many rows at once (a sync, a mass edit) are told once after this quiet time. */
const QUIET_MS = 150;

interface BaseFacts {
  fields: ScreenFields;
  me: string[];
  rows: Map<string, TaskFact>;
}

export class TaskScreens {
  readonly app: App;
  readonly store: BasesStore;
  readonly savedViews: SavedTaskViews;
  readonly #bases = new Map<string, BaseFacts>();
  readonly #listeners = new Set<() => void>();
  #timer: number | null = null;

  constructor(app: App, store: BasesStore, savedViews = new SavedTaskViews(app)) {
    this.app = app;
    this.store = store;
    this.savedViews = savedViews;
  }

  /** Follows the vault and the store; the undo of `store.onChange` and of the people's goes to `own`. */
  watch(register: (ref: EventRef) => void, own: (off: () => void) => void): void {
    const { metadataCache, vault } = this.app;
    this.savedViews.watch(register);
    own(() => this.savedViews.dispose());
    register(metadataCache.on('changed', (file) => this.#row(file)));
    register(vault.on('delete', (file) => this.#gone(file.path)));
    register(
      vault.on('rename', (file, old) => {
        this.#gone(old);
        if (file instanceof TFile) this.#row(file);
      }),
    );
    own(this.store.onChange((baseId) => this.#base(baseId)));
    own(this.store.onRowWrite((file) => this.#row(file)));
    const people = this.store.people;
    if (people) own(people.onChange(() => this.#reset()));
    own(() => {
      if (this.#timer !== null) window.clearTimeout(this.#timer);
    });
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The bases the screens read: those with the role «Tasks». */
  taskBases(): BaseInfo[] {
    return this.store.bases().filter((b) => screenFields(b, []) !== null);
  }

  /** Bases made from the template «Tasks» whose role is not on: the empty screen offers to turn it on. */
  roleless(): BaseInfo[] {
    return this.store.bases().filter((b) => b.template === 'tasks' && !b.role);
  }

  /** Read note metadata only for sources the caller includes. A changed schema invalidates that source. */
  facts(sources: Iterable<string> = this.taskBases().map((base) => base.id)): TaskFact[] {
    const facts: TaskFact[] = [];
    for (const id of sources) {
      const base = this.#bases.get(id) ?? this.#readBase(id);
      if (!base) continue;
      this.#bases.set(id, base);
      for (const fact of base.rows.values()) facts.push(fact);
    }
    return facts;
  }

  #readBase(baseId: string): BaseFacts | null {
    const fields = screenFields(this.store.base(baseId), this.store.fields(baseId));
    if (!fields) return null;
    const me = meNames(fields, this.store.people?.me().name ?? null);
    const base: BaseFacts = { fields, me, rows: new Map() };
    for (const file of this.store.rows(baseId)) base.rows.set(file.path, this.#fact(baseId, base, file));
    return base;
  }

  #fact(baseId: string, base: BaseFacts, file: TFile): TaskFact {
    const fm = this.store.frontmatter(file);
    const created = createdOf(fm) ?? file.stat.ctime;
    return taskFact(
      { path: file.path, baseId, title: this.store.title(file), created },
      fm,
      base.fields,
      base.me,
    );
  }

  #row(file: TFile): void {
    const at = locateIn(this.store.root, file.path);
    if (at?.kind !== 'row') return;
    const base = this.#bases.get(at.baseId);
    if (!base) return;
    base.rows.set(file.path, this.#fact(at.baseId, base, file));
    this.#changed();
  }

  #gone(path: string): void {
    for (const base of this.#bases.values()) if (base.rows.delete(path)) return this.#changed();
  }

  #base(baseId: string): void {
    this.#bases.delete(baseId);
    this.#changed();
  }

  #reset(): void {
    this.#bases.clear();
    this.#changed();
  }

  #changed(): void {
    if (this.#timer !== null) return;
    this.#timer = window.setTimeout(() => {
      this.#timer = null;
      for (const listener of this.#listeners) {
        try {
          listener();
        } catch (error) {
          console.error('Buba: screens listener failed', error);
        }
      }
    }, QUIET_MS);
  }
}
