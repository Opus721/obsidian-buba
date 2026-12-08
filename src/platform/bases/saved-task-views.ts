// Vault-wide task views. Keep the original JSON for writes: another tab, device, or newer build may
// have changed settings outside the one property being edited.
import type { App, EventRef, TAbstractFile } from 'obsidian';
import { parseConditions } from '../../core/bases/conditional.ts';
import { parseGroupPrefs } from '../../core/bases/groups.ts';
import { newId } from '../../core/bases/ids.ts';
import { jsonText } from '../../core/bases/late-json.ts';
import { isScreen, SCREENS } from '../../core/bases/screens.ts';
import { parseTaskFilterTree, type TaskView } from '../../core/bases/task-views.ts';
import { JOURNAL_DIR } from '../../core/storage/types.ts';

import { refuseBaseAt } from './read-only.ts';
import { RowFormatLatches } from './row-format.ts';

export const TASK_VIEWS_PATH = `${JOURNAL_DIR}/task-views.json`;

type Raw = Record<string, unknown>;
type Document = Raw & { version: 1; views: unknown[] };
type Patch = Partial<Omit<TaskView, 'id'>>;

class TaskViewConflict extends Error {
  override name = 'TaskViewConflict';
}

export interface TaskViewsSnapshot {
  selectedId: string;
  views: TaskView[];
}

function object(value: unknown): value is Raw {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function document(raw: unknown): raw is Document {
  return object(raw) && raw.version === 1 && Array.isArray(raw.views);
}

function empty(): Document {
  // A fresh vault starts with an explicit empty selection. Existing v1 documents retain
  // their original semantics: a missing bases key on mine follows all task bases.
  return { version: 1, views: [{ id: 'mine', preset: 'mine', bases: [] }] };
}

function sortRule(raw: unknown): NonNullable<TaskView['sort']> | null {
  if (!object(raw) || typeof raw.prop !== 'string' || !raw.prop) return null;
  const direction = raw.direction;
  return direction === 'ASC' || direction === 'DESC' ? { prop: raw.prop, direction } : null;
}

function readView(raw: unknown): TaskView | null {
  if (!object(raw) || typeof raw.id !== 'string' || !raw.id || raw.id === 'all') return null;
  const preset = raw.preset ?? (isScreen(raw.id) ? raw.id : undefined);
  if (preset !== 'all' && !isScreen(preset)) return null;
  const view: TaskView = { id: raw.id, preset };
  if (typeof raw.name === 'string' && raw.name.trim()) view.name = raw.name.trim();
  for (const key of ['desktop', 'phone', 'bases'] as const) {
    const list = raw[key];
    if (Array.isArray(list))
      view[key] = [...new Set(list.filter((v): v is string => typeof v === 'string' && !!v))];
  }
  if (Array.isArray(raw.filters)) view.filters = parseConditions(raw.filters);
  const tree = parseTaskFilterTree(raw.filterTree);
  if (tree) view.filterTree = tree;
  if (typeof raw.group === 'string' && raw.group) view.group = raw.group;
  if (object(raw.groupPrefs))
    view.groupPrefs = Object.fromEntries(
      Object.entries(raw.groupPrefs)
        .filter(([, prefs]) => object(prefs))
        .map(([key, prefs]) => [key, parseGroupPrefs(prefs)]),
    );
  const sort = sortRule(raw.sort);
  if (sort) view.sort = sort;
  if (Array.isArray(raw.sorts)) view.sorts = raw.sorts.map(sortRule).filter((s) => s !== null);
  if (raw.listDensity === 'medium' || raw.listDensity === 'compact' || raw.listDensity === 'spacious')
    view.listDensity = raw.listDensity;
  for (const key of ['listHoverReveal', 'phoneTwoLines', 'groupLines'] as const)
    if (typeof raw[key] === 'boolean') view[key] = raw[key];
  if (raw.subitemsShow === 'nested' || raw.subitemsShow === 'flat' || raw.subitemsShow === 'off')
    view.subitemsShow = raw.subitemsShow;
  if (raw.subitemsInclude === 'parents' || raw.subitemsInclude === 'all' || raw.subitemsInclude === 'subs')
    view.subitemsInclude = raw.subitemsInclude;
  if (typeof raw.listPin === 'string' || raw.listPin === false) view.listPin = raw.listPin;
  if (raw.openIn === 'page' || raw.openIn === 'center') view.openIn = raw.openIn;
  return view;
}

function snapshot(doc: Document): TaskViewsSnapshot {
  const views = new Map<string, TaskView>(SCREENS.map((id) => [id, { id, preset: id }]));
  for (const raw of doc.views) {
    const view = readView(raw);
    if (view) views.set(view.id, view);
  }
  return {
    selectedId: typeof doc.selectedId === 'string' && views.has(doc.selectedId) ? doc.selectedId : 'mine',
    views: [...views.values()],
  };
}

/** Resolve on the current on-disk document. Never resurrect a custom view removed on a second device. */
function entry(doc: Document, id: string): Raw {
  const matches = doc.views.filter((v): v is Raw => object(v) && v.id === id);
  if (matches.length === 1 && readView(matches[0])) return matches[0]!;
  if (matches.length || !isScreen(id)) throw new Error('Buba: missing or unreadable task view');
  const view = { id, preset: id };
  doc.views.push(view);
  return view;
}

function viewName(value: string): string {
  const name = value.trim();
  if (!name) throw new Error('Buba: empty task view name');
  return name;
}

export class SavedTaskViews {
  readonly #app: App;
  readonly #listeners = new Set<() => void>();
  #snapshot = snapshot(empty());
  #latestRead: Promise<void> | null = null;
  #published = 0;
  #writes = Promise.resolve();
  #revision = 0;
  #disposed = false;

  constructor(app: App) {
    this.#app = app;
  }

  snapshot(): TaskViewsSnapshot {
    return structuredClone(this.#snapshot);
  }

  mineSources(): readonly string[] | undefined {
    return this.#snapshot.views.find((view) => view.id === 'mine')?.bases;
  }

  ready(): Promise<void> {
    if (!this.#latestRead) return this.#reload();
    return this.#settled();
  }

  watch(register: (ref: EventRef) => void): void {
    const { vault } = this.#app;
    const changed = (file: TAbstractFile) => {
      if (file.path === TASK_VIEWS_PATH || file.path === JOURNAL_DIR) void this.#reload();
    };
    register(vault.on('create', changed));
    register(vault.on('modify', changed));
    register(vault.on('delete', changed));
    register(
      vault.on('rename', (file, old) => {
        if (old === TASK_VIEWS_PATH || old === JOURNAL_DIR) void this.#reload();
        else changed(file);
      }),
    );
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  dispose(): void {
    this.#disposed = true;
    this.#revision++;
    this.#listeners.clear();
  }

  async #settled(): Promise<void> {
    let read: Promise<void> | null;
    do {
      read = this.#latestRead;
      await read;
    } while (read !== this.#latestRead);
  }

  #reload(): Promise<void> {
    const revision = ++this.#revision;
    // Install the promise before publishing can run listeners that call ready() themselves.
    this.#latestRead = Promise.resolve().then(() => this.#read(revision));
    return this.#settled();
  }

  async #read(revision: number): Promise<void> {
    if (this.#disposed) return;
    const { vault } = this.#app;
    const file = vault.getFileByPath(TASK_VIEWS_PATH);
    let doc = empty();
    if (file) {
      try {
        const read = jsonText(await vault.read(file));
        // Sync can create a file empty or cut it short before its next modify event.
        if (!read.ok || !document(read.value)) return;
        doc = read.value;
      } catch (error) {
        console.error('Buba: task views could not be read', error);
        return;
      }
    }
    this.#publish(doc, revision);
  }

  #publish(doc: Document, revision: number): void {
    if (this.#disposed || revision <= this.#published) return;
    this.#published = revision;
    const next = snapshot(doc);
    if (JSON.stringify(next) === JSON.stringify(this.#snapshot)) return;
    this.#snapshot = next;
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        console.error('Buba: task view listener failed', error);
      }
    }
  }

  select(id: string): Promise<void> {
    return this.#write((doc) => {
      const current = snapshot(doc);
      const selected = current.views.some((view) => view.id === id) ? id : 'mine';
      if (current.selectedId !== selected) doc.selectedId = selected;
    });
  }

  async create(name: string, sourceId?: string): Promise<string> {
    const id = newId();
    const title = viewName(name);
    await this.#write((doc) => {
      if (doc.views.some((raw) => object(raw) && raw.id === id))
        throw new Error('Buba: duplicate task view id');
      const source = sourceId ?? snapshot(doc).selectedId;
      const from = source === 'all' ? { preset: 'all' } : entry(doc, source);
      doc.views.push({ ...from, id, name: title });
      doc.selectedId = id;
    });
    return id;
  }

  async rename(id: string, name: string): Promise<void> {
    await this.update(id, { name: viewName(name) });
  }

  async remove(id: string): Promise<void> {
    if (isScreen(id)) throw new Error('Buba: built-in task views cannot be removed');
    await this.#write((doc) => {
      // A second tab may already have removed the view. Do not touch any replacement or unrelated entries.
      if (!doc.views.some((raw) => object(raw) && raw.id === id)) return;
      const view = entry(doc, id);
      doc.views.splice(doc.views.indexOf(view), 1);
      if (doc.selectedId === id) doc.selectedId = 'mine';
    });
  }

  async update(id: string, patch: Patch, expected?: Partial<TaskView>): Promise<void> {
    const changes = structuredClone(patch);
    const old = structuredClone(expected);
    try {
      await this.#write((doc) => {
        const raw = entry(doc, id);
        const prior = readView(raw)!;
        const wanted = old ? readView({ ...prior, ...old, id }) : null;
        for (const key of [
          'name',
          'preset',
          'desktop',
          'phone',
          'bases',
          'filters',
          'filterTree',
          'sort',
          'group',
          'groupPrefs',
          'sorts',
          'listDensity',
          'listHoverReveal',
          'phoneTwoLines',
          'groupLines',
          'subitemsShow',
          'subitemsInclude',
          'listPin',
          'openIn',
        ] as const) {
          if (!Object.hasOwn(changes, key)) continue;
          if (
            old &&
            Object.hasOwn(old, key) &&
            (!wanted || JSON.stringify(prior[key]) !== JSON.stringify(wanted[key]))
          )
            throw new TaskViewConflict('Buba: task view changed while editing');
          if (changes[key] === undefined) delete raw[key];
          else raw[key] = changes[key];
        }
        if (!readView(raw)) throw new Error('Buba: invalid task view');
      });
    } catch (error) {
      if (error instanceof TaskViewConflict) await this.#reload();
      throw error;
    }
  }

  #write(change: (doc: Document) => void): Promise<void> {
    const write = this.#writes.then(async () => {
      await this.ready();
      if (this.#disposed) throw new Error('Buba: task view store closed');
      await RowFormatLatches.of(this.#app).commitReady();
      const guard = (): void => {
        if (this.#disposed) throw new Error('Buba: task view store closed');
        refuseBaseAt(this.#app, TASK_VIEWS_PATH, 'view-write');
      };
      const { vault } = this.#app;
      let confirmed: { doc: Document; revision: number } | undefined;
      const apply = (doc: Document): string | undefined => {
        guard();
        const before = JSON.stringify(doc);
        change(doc);
        confirmed = { doc, revision: ++this.#revision };
        return JSON.stringify(doc) === before ? undefined : `${JSON.stringify(doc, null, 2)}\n`;
      };
      const patch = (text: string): string => {
        const read = jsonText(text);
        if (!read.ok || !document(read.value)) throw new Error('Buba: unreadable task views');
        return apply(read.value) ?? text;
      };
      const existing = vault.getFileByPath(TASK_VIEWS_PATH);
      if (existing) await vault.process(existing, patch);
      else {
        const fresh = empty();
        const initial = apply(fresh);
        if (initial === undefined) return;
        if (!vault.getFolderByPath(JOURNAL_DIR)) {
          try {
            await vault.createFolder(JOURNAL_DIR);
          } catch (error) {
            if (!vault.getFolderByPath(JOURNAL_DIR)) throw error;
          }
        }
        guard();
        confirmed = { doc: fresh, revision: ++this.#revision };
        try {
          await vault.create(TASK_VIEWS_PATH, initial);
        } catch (error) {
          const raced = vault.getFileByPath(TASK_VIEWS_PATH);
          if (!raced) throw error;
          await vault.process(raced, patch);
        }
      }
      // A following Sync read may be incomplete. Keep the successful write until a newer valid read arrives.
      if (confirmed) this.#publish(confirmed.doc, confirmed.revision);
      await this.#reload();
    });
    this.#writes = write.catch(() => {});
    return write;
  }
}
