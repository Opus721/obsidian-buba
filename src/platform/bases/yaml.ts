// Reading and writing `.base` files directly, for what the Bases API does not offer: the views of a base that
// is not open (a row of another base opened through a relation) and adding a view of the module's type.
import {
  parseYaml,
  stringifyYaml,
  type App,
  type TextFileView,
  TFile,
  type TAbstractFile,
  type Plugin,
} from 'obsidian';
import { sameValue } from '../../core/bases/backup.ts';
import { fullProp } from '../../core/bases/fields.ts';
import { BASES_DIR, collectionRoots, showsBase } from '../../core/bases/paths.ts';
import { baseRefusalAt, refuseBaseAt, NewerBase } from './read-only.ts';
import { RowFormatLatches } from './row-format.ts';
import { fileCardPaths } from '../canvas-cards.ts';
import { removePropInBase, renamePropInBase, stampPropInBase } from '../../core/bases/rename-prop.ts';
import {
  duplicatedView,
  movedView,
  renamedView,
  viewPlace,
  withoutView,
  type ViewAt,
} from '../../core/bases/view-list.ts';

/** What a `.base` file says about its first view and its property labels. */
export interface BaseOutline {
  order: string[];
  labels: Record<string, string>;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The native text views of these `.base` files. Deferred tabs have not read their file yet. */
export function openBaseViews(app: App, paths: ReadonlySet<string>): TextFileView[] {
  const open: TextFileView[] = [];
  if (!paths.size) return open;
  for (const leaf of app.workspace.getLeavesOfType?.('bases') ?? []) {
    const view = leaf.view as Partial<TextFileView>;
    if (
      !leaf.isDeferred &&
      view.file &&
      paths.has(view.file.path) &&
      typeof view.getViewData === 'function' &&
      typeof view.setViewData === 'function'
    )
      open.push(view as TextFileView);
  }
  return open;
}

/** The native view can serialize the same YAML with different formatting. Unreadable YAML requires exact bytes. */
export function sameBaseContent(first: string, second: string): boolean {
  if (first === second) return true;
  try {
    return sameValue(parseYaml(first), parseYaml(second));
  } catch {
    return false;
  }
}

export async function readBaseOutline(app: App, file: TFile | null): Promise<BaseOutline> {
  const out: BaseOutline = { order: [], labels: {} };
  if (!file) return out;
  let yaml: Record<string, unknown>;
  try {
    yaml = asObject(parseYaml(await app.vault.cachedRead(file)));
  } catch (error) {
    console.error(`Buba: ${file.path} is not YAML`, error);
    return out;
  }
  for (const [prop, config] of Object.entries(asObject(yaml.properties))) {
    const name = asObject(config).displayName;
    if (typeof name === 'string' && name) out.labels[fullProp(prop)] = name;
  }
  const views = Array.isArray(yaml.views) ? (yaml.views as unknown[]) : [];
  const order = asObject(views[0]).order;
  if (Array.isArray(order)) out.order = order.filter((p): p is string => typeof p === 'string').map(fullProp);
  return out;
}

/** The filters of a `.base` file that hold for its first view: the file's own and the view's (a page tab). */
export async function firstViewFilters(app: App, file: TFile | null): Promise<unknown[]> {
  if (!file) return [];
  const yaml = asObject(parseYaml(await app.vault.cachedRead(file)));
  const views = Array.isArray(yaml.views) ? (yaml.views as unknown[]) : [];
  return [yaml.filters, asObject(views[0]).filters].filter((f) => f !== undefined);
}

/**
 * Appends a view to a `.base` file; with `copyOrderOf`, the new view shows the same properties as that one, as
 * in Notion. Bases re-read the file by themselves.
 */
export async function addView(
  app: App,
  file: TFile,
  view: { type: string; name: string },
  copyOrderOf?: ViewAt,
): Promise<void> {
  await processBase(app, file, (text) => {
    const yaml = asObject(parseYaml(text));
    const views = Array.isArray(yaml.views) ? (yaml.views as unknown[]) : [];
    const all = views.map(asObject);
    const current = copyOrderOf ? all[viewPlace(all, copyOrderOf)] : undefined;
    const next: Record<string, unknown> = { ...view };
    if (Array.isArray(current?.order)) next.order = [...(current.order as unknown[])];
    yaml.views = [...views, next];
    return stringifyYaml(yaml);
  });
}

/** Changes the list of views of a `.base` file; Bases re-read the file by themselves. */
async function editViews(
  app: App,
  file: TFile,
  edit: (views: Record<string, unknown>[]) => Record<string, unknown>[],
): Promise<void> {
  await processBase(app, file, (text) => {
    const yaml = asObject(parseYaml(text));
    const views = (Array.isArray(yaml.views) ? (yaml.views as unknown[]) : []).map(asObject);
    yaml.views = edit(views);
    return stringifyYaml(yaml);
  });
}

/* 
                                                                                                               
                            
 */
async function processBase(app: App, file: TFile, edit: (text: string) => string): Promise<void> {
  const formats = RowFormatLatches.of(app);
  await formats.commitReady();
  const text = await app.vault.read(file);
  currentFormat(formats, file.path);
  refuseBaseAt(app, file.path, 'view-write', text);
  await app.vault.process(file, (text) => {
    currentFormat(formats, file.path);
    refuseBaseAt(app, file.path, 'view-write', text);
    return edit(text);
  });
}

function currentFormat(formats: RowFormatLatches, path: string): void {
  if (!formats.beforeCommit()) throw new NewerBase(path);
}

/** Updates only the base-wide filter, using the latest content inside the vault transaction. */
export async function editBaseFilter(
  app: App,
  file: TFile,
  edit: (current: unknown) => unknown,
): Promise<void> {
  await processBase(app, file, (text) => {
    const yaml = asObject(parseYaml(text));
    if (!Array.isArray(yaml.views)) throw new Error(file.path);
    const filters = edit(yaml.filters);
    return JSON.stringify(filters) === JSON.stringify(yaml.filters)
      ? text
      : stringifyYaml({ ...yaml, filters });
  });
}

/** A free view name: `name`, else `name 2`, `name 3`… */
export function freeViewName(names: readonly string[], name: string): string {
  let out = name;
  for (let n = 2; names.includes(out); n++) out = `${name} ${n}`;
  return out;
}

type TabView = Record<string, unknown>;
export type TabAction = 'rename' | 'duplicate' | 'delete';

export interface TabChange {
  at: number;
  before: TabView[];
  after: TabView[];
  oldNames: unknown[];
  newNames: unknown[];
  select: string;
}

/** A tab's edited name and its menu action are committed against the same current view, in one file edit. */
export async function changeTab(
  app: App,
  file: TFile,
  at: ViewAt,
  name: string,
  action: TabAction,
  copyLabel: (name: string) => string,
  allowed: () => boolean,
): Promise<TabChange | null> {
  let change: TabChange | null = null;
  await processBase(app, file, (text) => {
    const yaml = asObject(parseYaml(text));
    if (
      !Array.isArray(yaml.views) ||
      !allowed() ||
      app.vault.getFileByPath(file.path) !== file ||
      openBaseViews(app, new Set([file.path])).some((v) => !sameBaseContent(v.getViewData(), text))
    )
      return text;
    const views = yaml.views.map(asObject);
    const view = views[viewPlace(views, at)];
    if (!view || (view.locked === true && (action !== 'duplicate' || name !== at.name))) return text;
    const names = views.map((v) => v.name);
    if (name !== at.name && names.includes(name)) return text;
    const renamed = { ...view, name };
    let after: TabView[];
    let select: string;
    if (action === 'duplicate') {
      select = freeViewName(
        names.filter((n): n is string => typeof n === 'string').concat(name),
        copyLabel(name),
      );
      after = [renamed, { ...renamed, name: select }];
    } else if (action === 'delete') {
      if (views.length < 2) return text;
      select = String(views[at.index === 0 ? 1 : 0]!.name);
      after = [];
    } else {
      if (name === at.name) return text;
      select = name;
      after = [renamed];
    }
    views.splice(at.index, 1, ...after);
    change = {
      at: at.index,
      before: [view],
      after,
      oldNames: names,
      newNames: views.map((v) => v.name),
      select,
    };
    return stringifyYaml({ ...yaml, views });
  });
  return change;
}

/** Replay just the affected tabs. A changed position, renamed tab, edited copy or stale editor refuses the replay. */
export async function replayTab(
  app: App,
  file: TFile,
  change: TabChange,
  undo: boolean,
  allowed: () => boolean,
): Promise<boolean> {
  let applied = false;
  await processBase(app, file, (text) => {
    if (
      !allowed() ||
      app.vault.getFileByPath(file.path) !== file ||
      openBaseViews(app, new Set([file.path])).some((v) => !sameBaseContent(v.getViewData(), text))
    )
      return text;
    const yaml = asObject(parseYaml(text));
    if (!Array.isArray(yaml.views)) return text;
    const views = yaml.views.map(asObject);
    const expected = undo ? change.after : change.before;
    const next = undo ? change.before : change.after;
    if (
      !sameValue(
        views.map((v) => v.name),
        undo ? change.newNames : change.oldNames,
      ) ||
      !sameValue(views.slice(change.at, change.at + expected.length), expected)
    )
      return text;
    views.splice(change.at, expected.length, ...next);
    applied = true;
    return stringifyYaml({ ...yaml, views });
  });
  return applied;
}

/** Renames the view at `at` of a `.base` file. */
export async function renameView(app: App, file: TFile, at: ViewAt, to: string): Promise<void> {
  await editViews(app, file, (views) => renamedView(views, at, to));
}

/** Copies the view at `at` with all its settings right after it, under a new name (Notion's "Duplicate view"). */
export async function duplicateView(app: App, file: TFile, at: ViewAt, copyName: string): Promise<void> {
  await editViews(app, file, (views) => duplicatedView(views, at, copyName));
}

/** Deletes the view at `at`; the last view of a file is never deleted. */
export async function deleteView(app: App, file: TFile, at: ViewAt): Promise<void> {
  await editViews(app, file, (views) => withoutView(views, at));
}

/**
 * Rewrites one setting in every view of a `.base` file (conditional color rules after an option or a property
 * was renamed); a view whose setting `edit` leaves equal is written as it was.
 */
export async function editViewSetting(
  app: App,
  file: TFile,
  key: string,
  edit: (value: unknown) => unknown,
): Promise<void> {
  await editViews(app, file, (views) =>
    views.map((v) => {
      if (v[key] === undefined) return v;
      const next = edit(v[key]);
      const out = { ...v };
      if (next === null || next === undefined) delete out[key];
      else out[key] = next;
      return out;
    }),
  );
}

/**
 * Renames a property everywhere a `.base` file names it, in one rewrite (`core/bases/rename-prop.ts`): every
 * view's order, sorts, group, widths, board columns and colour rules, and the file's label.
 */
export async function renamePropInFile(app: App, file: TFile, from: string, to: string): Promise<void> {
  await processBase(app, file, (text) =>
    stringifyYaml(renamePropInBase(asObject(parseYaml(text)), from, to)),
  );
}

type FileReads<T> = WeakMap<TFile, { mtime: number; size: number; read: Promise<T> }>;

interface ViewFiles {
  files?: Set<TFile>;
  canvases?: Set<TFile>;
  cards: FileReads<readonly string[]>;
  canvasRevision: number;
  texts: FileReads<string>;
}

const viewFiles = new WeakMap<App, ViewFiles>();

/** Discover boards and views lazily. Sync can replace a file without changing its size or mtime. */
export function watchViewFiles(plugin: Plugin): void {
  const { app } = plugin;
  const index: ViewFiles = { texts: new WeakMap(), cards: new WeakMap(), canvasRevision: 0 };
  viewFiles.set(app, index);
  plugin.register(() => viewFiles.delete(app));
  const changed = (file: TAbstractFile): void => {
    if (!(file instanceof TFile)) return;
    index.texts.delete(file);
    if (file.extension.toLowerCase() === 'canvas' || index.canvases?.has(file)) {
      index.cards.delete(file);
      index.canvasRevision++;
    }
  };
  plugin.registerEvent(app.vault.on('modify', changed));
  plugin.registerEvent(
    app.vault.on('create', (file) => {
      changed(file);
      if (file instanceof TFile && file.extension === 'base') index.files?.add(file);
      if (file instanceof TFile && file.extension.toLowerCase() === 'canvas') index.canvases?.add(file);
    }),
  );
  plugin.registerEvent(
    app.vault.on('delete', (file) => {
      changed(file);
      if (file instanceof TFile) {
        index.files?.delete(file);
        index.canvases?.delete(file);
      } else {
        index.files = undefined;
        index.canvases = undefined;
      }
    }),
  );
  plugin.registerEvent(
    app.vault.on('rename', (file, oldPath) => {
      changed(file);
      if (!(file instanceof TFile)) index.canvases = undefined;
      else if (file.extension.toLowerCase() === 'canvas') index.canvases?.add(file);
      else index.canvases?.delete(file);
      if (!(file instanceof TFile) || file.extension === 'base' || oldPath.endsWith('.base')) {
        index.files = undefined;
      }
    }),
  );
}

/** Row attachment checks discover saved boards on demand and follow vault create, rename and delete events. */
export function canvasFiles(app: App) {
  const index = viewFiles.get(app);
  const find = () => app.vault.getFiles().filter((file) => file.extension.toLowerCase() === 'canvas');
  const files = index ? (index.canvases ??= new Set(find())) : find();
  const revision = index?.canvasRevision;
  return {
    files,
    current: () =>
      !index ||
      (viewFiles.get(app) === index && index.canvases === files && index.canvasRevision === revision),
  };
}

export function canvasCardPaths(app: App, file: TFile): Promise<readonly string[]> {
  return cachedFileRead(file, viewFiles.get(app)?.cards, () =>
    app.vault.cachedRead(file).then(fileCardPaths),
  );
}

/** Only cache while vault events are observed. A failed read must be retried on the next operation. */
function cachedFileRead<T>(file: TFile, cache: FileReads<T> | undefined, load: () => Promise<T>): Promise<T> {
  if (!cache) return load();
  const { mtime, size } = file.stat;
  const known = cache.get(file);
  if (known && known.mtime === mtime && known.size === size) return known.read;
  const read = load();
  cache.set(file, { mtime, size, read });
  void read.catch(() => {
    if (cache.get(file)?.read === read) cache.delete(file);
  });
  return read;
}

/**
 * Every `.base` file of the bases folder that shows the rows of `baseId` (core `showsBase`): the base's own file,
 * its views placed on pages (`tabs/here-…`, E6) and the tabs of row pages of other bases (C4). Copies kept for a
 * migration are not views. `root` — the collection root of the base (engine.md E6): Bases' by default; the `.base`
 * files are looked for in every registered root, a tab of a Bases row page can show a tracker's collection.
 */
export async function filesShowing(app: App, baseId: string, root: string = BASES_DIR): Promise<TFile[]> {
  const roots = collectionRoots().map((r) => `${r.root}/`);
  const out: TFile[] = [];
  const index = viewFiles.get(app);
  const files = index
    ? (index.files ??= new Set(app.vault.getFiles().filter((f) => f.extension === 'base')))
    : app.vault.getFiles();
  for (const f of files) {
    if (f.extension !== 'base' || !roots.some((r) => f.path.startsWith(r)) || f.path.includes('/migration/'))
      continue;
    // A view kept in a base of a newer Buba (a tab of its row page) is that Buba's: not followed by this one.
    const text = await cachedFileRead(f, index?.texts, () => app.vault.cachedRead(f));
    if (baseRefusalAt(app, f.path, 'view-write', text)) continue;
    if (showsBase(text, baseId, root)) out.push(f);
  }
  return out;
}

/* 
                                                                                                                   
                                                                                                                       
 */
export async function renamePropInFiles(
  app: App,
  baseId: string,
  from: string,
  to: string,
  first: TFile | null = null,
  root: string = BASES_DIR,
): Promise<void> {
  const files = await filesShowing(app, baseId, root);
  if (first) await renamePropInFile(app, first, from, to);
  for (const f of files) if (f !== first) await renamePropInFile(app, f, from, to);
}

/**
 * An empty property turned into the stamp `to` in a `.base` file, in one rewrite (core `stampPropInBase`): the file's
 * text before and after, for the step's undo.
 */
export async function stampPropInFile(
  app: App,
  file: TFile,
  from: string,
  to: string,
): Promise<{ before: string; after: string }> {
  let before = '';
  let after = '';
  await processBase(app, file, (text) => {
    before = text;
    return (after = stringifyYaml(stampPropInBase(asObject(parseYaml(text)), from, to)));
  });
  return { before, after };
}

/**
 * `stampPropInFile` undone: the file as it was when nothing changed it since; else the stamp named back to the
 * property wherever the file names it now (what was dropped with it is not guessed back).
 */
export async function unstampPropInFile(
  app: App,
  file: TFile,
  text: { before: string; after: string },
  from: string,
  to: string,
): Promise<void> {
  await processBase(app, file, (cur) =>
    cur === text.after ? text.before : stringifyYaml(renamePropInBase(asObject(parseYaml(cur)), to, from)),
  );
}

/** A deleted property leaves every view of a `.base` file in one rewrite (C8, core `removePropInBase`). */
export async function removePropInFile(app: App, file: TFile, prop: string): Promise<void> {
  await processBase(app, file, (text) => stringifyYaml(removePropInBase(asObject(parseYaml(text)), prop)));
}

/**
 * Shows a property in the first view of a `.base` file that lists its columns (a new reverse side of a two-way
 * relation appears in the other base, as in Notion). Views without an order show every property already.
 */
export async function showInFirstView(app: App, file: TFile, prop: string): Promise<void> {
  await editViews(app, file, (views) => {
    const i = views.findIndex((v) => Array.isArray(v.order));
    const v = views[i];
    if (!v) return views;
    //                                                                                                      
    const full = (p: unknown) =>
      typeof p === 'string' && !/^(note|formula|file)\./.test(p) ? `note.${p}` : p;
    const order = v.order as unknown[];
    if (order.some((p) => full(p) === full(prop))) return views;
    return views.map((x, j) => (j === i ? { ...x, order: [...order, prop] } : x));
  });
}

/** Where a property stands among the columns of each view of a `.base` file: view name → column index. */
export async function columnPlaces(app: App, file: TFile, prop: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  let yaml: Record<string, unknown>;
  try {
    yaml = asObject(parseYaml(await app.vault.read(file)));
  } catch {
    return out;
  }
  const views = Array.isArray(yaml.views) ? (yaml.views as unknown[]).map(asObject) : [];
  for (const v of views) {
    if (typeof v.name !== 'string' || !Array.isArray(v.order)) continue;
    const at = (v.order as unknown[]).findIndex(
      (p) => typeof p === 'string' && fullProp(p) === fullProp(prop),
    );
    if (at >= 0) out[v.name] = at;
  }
  return out;
}

/**
 * Puts a property back among the columns of the views it stood in (`columnPlaces`), at its old index; with no
 * places, at the end of the first view's columns.
 */
export async function showInViewsAt(
  app: App,
  file: TFile,
  prop: string,
  places: Record<string, number>,
): Promise<void> {
  if (!Object.keys(places).length) return showInFirstView(app, file, prop);
  await editViews(app, file, (views) =>
    views.map((v) => {
      const at = typeof v.name === 'string' ? places[v.name] : undefined;
      if (at === undefined || !Array.isArray(v.order)) return v;
      const order = v.order as unknown[];
      if (order.some((p) => typeof p === 'string' && fullProp(p) === fullProp(prop))) return v;
      const next = [...order];
      next.splice(Math.min(at, next.length), 0, prop);
      return { ...v, order: next };
    }),
  );
}

/** Removes a property from the columns of every view of a `.base` file (the other side of a relation turned off). */
export async function hideInViews(app: App, file: TFile, prop: string): Promise<void> {
  const full = (p: unknown) => (typeof p === 'string' && !/^(note|formula|file)\./.test(p) ? `note.${p}` : p);
  await editViews(app, file, (views) =>
    views.map((v) =>
      Array.isArray(v.order)
        ? { ...v, order: (v.order as unknown[]).filter((p) => full(p) !== full(prop)) }
        : v,
    ),
  );
}

/** A `.base` file read as YAML; broken or not YAML — empty. */
export async function readBaseYaml(app: App, file: TFile): Promise<Record<string, unknown>> {
  try {
    return asObject(parseYaml(await app.vault.read(file)));
  } catch (error) {
    console.error(`Buba: ${file.path} is not YAML`, error);
    return {};
  }
}

/** Writes a `.base` file: over the file, or a new one at a path (its folder made when missing). */
export async function writeBaseYaml(
  app: App,
  to: TFile | string,
  yaml: Record<string, unknown>,
): Promise<void> {
  if (typeof to !== 'string') return void (await processBase(app, to, () => stringifyYaml(yaml)));
  await createBaseYaml(app, to, yaml);
}

export async function createBaseYaml(app: App, to: string, yaml: Record<string, unknown>): Promise<TFile> {
  const formats = RowFormatLatches.of(app);
  await formats.commitReady();
  currentFormat(formats, to);
  refuseBaseAt(app, to, 'view-write', stringifyYaml(yaml));
  const dir = to.split('/').slice(0, -1).join('/');
  if (dir && !app.vault.getAbstractFileByPath(dir)) {
    try {
      await app.vault.createFolder(dir);
    } catch {
      // made in parallel
    }
  }
  currentFormat(formats, to);
  refuseBaseAt(app, to, 'view-write', stringifyYaml(yaml));
  return app.vault.create(to, stringifyYaml(yaml));
}

/** Moves the view at `at` to a new place among the tabs. */
export async function moveView(app: App, file: TFile, at: ViewAt, to: number): Promise<void> {
  await editViews(app, file, (views) => movedView(views, at, to));
}

/**
 * A `.base` file the module keeps (a tab of a row page): created from `fresh()` when missing; otherwise its
 * filters are set again by `refilter` when they differ, and the views the person set up stay as they are.
 */
export async function keepBaseFile(
  app: App,
  path: string,
  fresh: () => Record<string, unknown>,
  refilter: (yaml: Record<string, unknown>) => Record<string, unknown>,
): Promise<TFile> {
  const formats = RowFormatLatches.of(app);
  await formats.commitReady();
  currentFormat(formats, path);
  const found = app.vault.getFileByPath(path);
  if (!found) {
    const text = stringifyYaml(fresh());
    currentFormat(formats, path);
    refuseBaseAt(app, path, 'view-write', text);
    const dir = path.split('/').slice(0, -1).join('/');
    if (dir && !app.vault.getAbstractFileByPath(dir)) {
      try {
        await app.vault.createFolder(dir);
      } catch {
        // made in parallel
      }
    }
    currentFormat(formats, path);
    refuseBaseAt(app, path, 'view-write', text);
    return app.vault.create(path, text);
  }
  let yaml: Record<string, unknown> = {};
  try {
    yaml = asObject(parseYaml(await app.vault.cachedRead(found)));
  } catch {
    // broken by hand: written again below
  }
  const next = refilter(yaml);
  currentFormat(formats, path);
  if (JSON.stringify(next.filters) !== JSON.stringify(yaml.filters) || !Array.isArray(yaml.views))
    await processBase(app, found, () =>
      stringifyYaml(Array.isArray(next.views) ? next : { ...fresh(), ...next, views: fresh().views }),
    );
  return found;
}
