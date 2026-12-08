// Row model of the Buba tree, without the obsidian import: from subfolders, counts and expanded paths it
// builds a flat list of visible rows in display order. The tree view renders markup from it.
import { movedPath } from '../../core/layout/view-state.ts';
import { ROOT, nameOf } from '../../platform/files/file-index.ts';
import type { FolderTime } from '../../platform/files/folder-times.ts';

/** Where the model takes folders from; the file index (`FileIndex`) fits as is. */
export interface TreeFolders {
  /** Direct subfolders, by name. */
  subfolders(folder: string): readonly string[];
  /** The folder's own files, not nested ones. */
  count(folder: string): number;
}

/** A folder row in the tree. */
export interface FolderRow {
  path: string;
  name: string;
  /** 0 is a folder in the vault root. */
  depth: number;
  hasChildren: boolean;
  /** Only for a folder with subfolders. */
  expanded: boolean;
  count: number;
}

/**
 * Tree folder order, like the "Sort order" of Obsidian's file explorer (`sortOrder`, app.js 1.14.4), with its
 * names: by name A to Z and Z to A, by modified time and by created time, new to old and (`…Reverse`) old to
 * new. Z to A is A to Z reversed (Obsidian negates the A to Z comparison), so numbers in names still compare
 * by value and `img10` comes before `img2`. Obsidian's explorer keeps folders by name in every order; the tree
 * has only folders, so the dates apply to them, as the system file manager sorts folders by "Date created".
 */
export const FOLDER_ORDERS = [
  'alphabetical',
  'alphabeticalReverse',
  'byModifiedTime',
  'byModifiedTimeReverse',
  'byCreatedTime',
  'byCreatedTimeReverse',
] as const;
export type FolderOrder = (typeof FOLDER_ORDERS)[number];

/** Folder times for the date orders; `undefined` while a folder's time is not known. */
export type FolderTimeOf = (path: string) => FolderTime | undefined;

/** Whether `order` sorts by a date and needs folder times. */
export function isDateOrder(order: FolderOrder): boolean {
  return order !== 'alphabetical' && order !== 'alphabeticalReverse';
}

/**
 * Sibling folders, given by name, in `order`. Equal dates keep the name order; folders whose time is not
 * known yet go after the dated ones, by name.
 */
export function ordered(byName: readonly string[], order: FolderOrder, time?: FolderTimeOf): string[] {
  if (order === 'alphabetical') return [...byName];
  if (order === 'alphabeticalReverse') return [...byName].reverse();
  const key = order.startsWith('byModified') ? 'mtime' : 'ctime';
  const sign = order.endsWith('Reverse') ? 1 : -1;
  const dated = byName.map((path) => ({ path, at: time?.(path)?.[key] }));
  return dated
    .sort((a, b) => {
      if (a.at === undefined || b.at === undefined)
        return (a.at === undefined ? 1 : 0) - (b.at === undefined ? 1 : 0);
      return sign * (a.at - b.at);
    })
    .map(({ path }) => path);
}

/**
 * Visible rows: the folders in `root` (the vault root, or a pinned folder, which is not a row itself) and, under
 * each expanded one, its subfolders, in `order` at every level; the date orders read folder times from `time`.
 */
export function treeRows(
  folders: TreeFolders,
  expanded: ReadonlySet<string>,
  order: FolderOrder = 'alphabetical',
  time?: FolderTimeOf,
  root: string = ROOT,
): FolderRow[] {
  const rows: FolderRow[] = [];
  const walk = (folder: string, depth: number): void => {
    for (const path of ordered(folders.subfolders(folder), order, time)) {
      const hasChildren = folders.subfolders(path).length > 0;
      const open = hasChildren && expanded.has(path);
      rows.push({ path, name: nameOf(path), depth, hasChildren, expanded: open, count: folders.count(path) });
      if (open) walk(path, depth + 1);
    }
  };
  walk(root, 0);
  return rows;
}

/**
 * Each row's parent row, by index in `rows` (-1 for a row of the view's root): the drawn window of a long tree
 * (`rowWindow`) starts inside folders whose own rows are scrolled away, and their blocks are drawn around it.
 */
export function rowParents(rows: readonly FolderRow[]): Int32Array {
  const parents = new Int32Array(rows.length);
  const open: number[] = [];
  rows.forEach((row, at) => {
    open.length = row.depth;
    parents[at] = row.depth === 0 ? -1 : (open[row.depth - 1] ?? -1);
    open[row.depth] = at;
  });
  return parents;
}

/** The index after the last row inside row `at` (its subfolders, at any depth, while expanded). */
export function subtreeEnd(rows: readonly FolderRow[], at: number): number {
  const depth = rows[at]?.depth ?? 0;
  let end = at + 1;
  while (end < rows.length && rows[end]!.depth > depth) end++;
  return end;
}

/**
 * The rows a long tree draws, as Obsidian's file explorer draws only what is on screen (its virtual list): the
 * field shows the folder rows from `from` to `to` px (from the first row's top), each row `pitch` px high; the
 * window takes those rows and `spare` more above and below. A field that shows none of them (above or below the
 * folders) still draws the nearest `spare` ones.
 */
export function rowWindow(
  count: number,
  pitch: number,
  from: number,
  to: number,
  spare: number,
): { start: number; end: number; first: number; last: number } {
  const step = pitch > 0 ? pitch : 1;
  const first = Math.min(count, Math.max(0, Math.floor(from / step)));
  const last = Math.min(count, Math.max(first, Math.ceil(to / step)));
  return { first, last, start: Math.max(0, first - spare), end: Math.min(count, last + spare) };
}

/** Expands all parents of folder `path` so its row is visible; the folder itself stays as it was. */
export function expandParents(expanded: ReadonlySet<string>, path: string): Set<string> {
  const out = new Set(expanded);
  for (let at = path.indexOf('/'); at > 0; at = path.indexOf('/', at + 1)) out.add(path.slice(0, at));
  return out;
}

/** Expands every folder with subfolders, at all levels inside `root` (the vault root or a pinned folder). */
export function expandAll(folders: TreeFolders, root: string = ROOT): Set<string> {
  const out = new Set<string>();
  const walk = (folder: string): void => {
    for (const path of folders.subfolders(folder)) {
      if (folders.subfolders(path).length === 0) continue;
      out.add(path);
      walk(path);
    }
  };
  walk(root);
  return out;
}

/** Nothing expanded. */
export function collapseAll(): Set<string> {
  return new Set();
}

/** `oldPath` became `newPath` (renamed or moved): it and the expanded folders inside follow. */
export function renameExpanded(expanded: ReadonlySet<string>, oldPath: string, newPath: string): Set<string> {
  const out = new Set<string>();
  for (const path of expanded) out.add(movedPath(path, oldPath, newPath));
  return out;
}

/** Order from the leaf state `{ sortOrder }`; missing, broken or unknown gives A to Z. */
export function orderFromState(state: unknown): FolderOrder {
  const order =
    typeof state === 'object' && state !== null ? (state as { sortOrder?: unknown }).sortOrder : null;
  return FOLDER_ORDERS.find((each) => each === order) ?? 'alphabetical';
}

/** Expanded folders from the leaf state `{ expanded: string[] }`; broken or foreign state expands nothing. */
export function expandedFromState(state: unknown): Set<string> {
  const list =
    typeof state === 'object' && state !== null ? (state as { expanded?: unknown }).expanded : null;
  if (!Array.isArray(list)) return new Set();
  return new Set(list.filter((path): path is string => typeof path === 'string' && path !== ''));
}

/** Whether `path` lies inside `root` (the vault root holds every folder); `root` itself is not inside. */
function inside(path: string, root: string): boolean {
  return root === ROOT || path.startsWith(`${root}/`);
}

/* 
                                                                                                                    
                                                 
 */
export function collapseInside(expanded: ReadonlySet<string>, root: string = ROOT): Set<string> {
  return new Set([...expanded].filter((path) => !inside(path, root)));
}

/*                                                                                                                 */
export function expandInside(
  expanded: ReadonlySet<string>,
  folders: TreeFolders,
  root: string = ROOT,
): Set<string> {
  return new Set([...expanded, ...expandAll(folders, root)]);
}

/** Whether a folder with subfolders inside `root` is expanded: then "…" offers "Collapse all folders". */
export function anyExpandedInside(
  expanded: ReadonlySet<string>,
  folders: TreeFolders,
  root: string = ROOT,
): boolean {
  return treeRows(folders, expanded, 'alphabetical', undefined, root).some((row) => row.expanded);
}

//                                                                                          

/** The tree's own tabs. */
export const OWN_TABS = ['all', 'folders', 'tags'] as const;
export type OwnTab = (typeof OWN_TABS)[number];

/**
 * The saved choice "the first module tab": the bases branch kept `show: 'modules'` before there were tabs, and the
 * module's tab registers after the tree opens.
 */
export const MODULE_TAB = '@module';

/**
 * The tab from the leaf state: `tab`, else the bases branch's `show` (`modules` → the first module tab, `own` and
 * `all` → "All"); missing or broken gives "All".
 */
export function tabFromState(state: unknown): string {
  const raw = typeof state === 'object' && state !== null ? (state as { tab?: unknown; show?: unknown }) : {};
  if (typeof raw.tab === 'string' && raw.tab !== '') return raw.tab;
  return raw.show === 'modules' ? MODULE_TAB : 'all';
}

/**
 * The tab shown for the saved choice `wanted` among the registered `tabs`: `wanted` when it is there, the first
 * tab that is not the tree's own for `MODULE_TAB`, else "All". The caller keeps an unknown choice: a module tab
 * registered later with that id opens then.
 */
export function shownTab(wanted: string, tabs: readonly { id: string }[]): string {
  if (wanted === MODULE_TAB)
    return tabs.find((tab) => !(OWN_TABS as readonly string[]).includes(tab.id))?.id ?? 'all';
  return tabs.some((tab) => tab.id === wanted) ? wanted : 'all';
}

/** The leaf state's field: "All" writes nothing, so old layouts read the same. */
export function tabFields(wanted: string): Record<string, unknown> {
  return wanted === 'all' ? {} : { tab: wanted };
}
