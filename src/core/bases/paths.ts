//                                                                                                 
// `schema/<fieldId>.json`, `rows/<rowId>.md` and `files/<rowId>/…`. Folder names are Latin, the same on
// Windows, macOS, iOS and in Sync. The base id names the folder for good: renaming a base changes `base.json`.
import { JOURNAL_DIR } from '../storage/types.ts';

/** All bases. A plain folder inside Buba's data folder, so Obsidian and its Bases still read it. */
export const BASES_DIR = `${JOURNAL_DIR}/bases`;
/*                                                                                                  */
export const PROTOTYPE_DIR = '__buba-bases';
/** View type of the prototype; the module's own is `buba-base`. */
export const PROTOTYPE_VIEW_TYPE = 'buba-db';
export const VIEW_TYPE = 'buba-base';
/*                                                                                                               */
export const BASE_DRAWN_EVENT = 'buba-base-drawn';

export interface BasePaths {
  dir: string;
  json: string;
  schema: string;
  rows: string;
  files: string;
}

/* 
                                                                                                                   
                                                                                                                      
 */
export function basePaths(baseId: string, root: string = BASES_DIR): BasePaths {
  const dir = `${root}/${baseId}`;
  return {
    dir,
    json: `${dir}/base.json`,
    schema: `${dir}/schema`,
    rows: `${dir}/rows`,
    files: `${dir}/files`,
  };
}

export const rowPath = (baseId: string, rowId: string, root: string = BASES_DIR): string =>
  `${basePaths(baseId, root).rows}/${rowId}.md`;
export const rowFilesDir = (baseId: string, rowId: string, root: string = BASES_DIR): string =>
  `${basePaths(baseId, root).files}/${rowId}`;
/** The folder of the deleted rows of a base, inside its folder. */
export const DELETED = 'deleted';
/**
 * Where a deleted row waits, note and files, while its «Undo» is offered (src/bases/row-delete.ts): out of
 * `rows/`, so every view drops it at once; then it goes to the trash.
 */
export const deletedDir = (baseId: string, rowId: string, root: string = BASES_DIR): string =>
  `${basePaths(baseId, root).dir}/${DELETED}/${rowId}`;
export const fieldPath = (baseId: string, fieldId: string, root: string = BASES_DIR): string =>
  `${basePaths(baseId, root).schema}/${fieldId}.json`;

export type PathKind = 'dir' | 'json' | 'schema' | 'row' | 'files' | 'base' | 'tab' | 'log' | 'other';

export interface Located {
  baseId: string;
  kind: PathKind;
  /** Row id for a row note and for a file under `files/<rowId>/`. */
  rowId?: string;
  /** Field id for a schema file. */
  fieldId?: string;
}

/**
 * What a vault path is inside the bases folder, or `null` outside it. Only the Bases module's folder, whatever other
 * roots are registered: the row page of Bases must never take a tracker's row for its own (engine.md risk R1).
 */
export function locate(path: string): Located | null {
  return locateIn(BASES_DIR, path);
}

/** What a vault path is inside the collection root `root` (`<root>/<collection>/…`), or `null` outside it. */
export function locateIn(root: string, path: string): Located | null {
  if (!path.startsWith(`${root}/`)) return null;
  const parts = path.slice(root.length + 1).split('/');
  const baseId = parts[0];
  if (!baseId) return null;
  if (parts.length === 1) return { baseId, kind: 'dir' };
  const [second, third] = [parts[1]!, parts[2]];
  if (parts.length === 2) {
    if (second === 'base.json') return { baseId, kind: 'json' };
    if (second.endsWith('.base')) return { baseId, kind: 'base' };
    if (second === 'log') return { baseId, kind: 'log' };
    return { baseId, kind: 'other' };
  }
  if (second === 'rows' && parts.length === 3 && third?.endsWith('.md'))
    return { baseId, kind: 'row', rowId: third.slice(0, -3) };
  if (second === 'schema' && parts.length === 3 && third?.endsWith('.json'))
    return { baseId, kind: 'schema', fieldId: third.slice(0, -5) };
  if (second === 'files' && third) return { baseId, kind: 'files', rowId: third };
  //                                                                 
  if (second === 'log') return { baseId, kind: 'log' };
  // A tab of the row page: a view of another base, kept in this base's folder (core/bases/page.ts).
  if (second === 'tabs' && parts.length === 3 && third?.endsWith('.base')) return { baseId, kind: 'tab' };
  return { baseId, kind: 'other' };
}

/** A collection root a module registers: its folder and, when the root holds more than collections, their names. */
export interface CollectionRoot {
  root: string;
  /** Names of the collection folders; `undefined` — every folder of the root is one (Bases). */
  collections?: readonly string[];
}

/** A path located in one of the registered roots, with that root. */
export interface LocatedIn extends Located {
  root: string;
}

/** The registered roots: Bases' always; another module adds its own at start (`src/platform/bases/engine.ts`). */
const roots = new Map<string, CollectionRoot>([[BASES_DIR, { root: BASES_DIR }]]);

const inside = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

/**
 * Registers a module's collection root for the shared places — the relation index, the comments' journal,
 * adoption of copied rows, the `.base` index (engine.md E1). A root inside another root, or holding one, is refused:
 * a path would belong to two modules. Returns the undo; Bases' own root stays.
 */
export function registerRoot(entry: CollectionRoot): () => void {
  const root = entry.root.replace(/\/+$/, '');
  if (!root || root.startsWith('/'))
    throw new Error(`collection root «${entry.root}»: a vault path is needed`);
  if (root === BASES_DIR) throw new Error(`collection root «${root}» belongs to Bases`);
  if (roots.has(root)) throw new Error(`collection root «${root}» is registered already`);
  for (const other of roots.keys())
    if (inside(root, other) || inside(other, root))
      throw new Error(`collection root «${root}» overlaps «${other}»`);
  const saved: CollectionRoot = entry.collections ? { root, collections: [...entry.collections] } : { root };
  roots.set(root, saved);
  return () => {
    if (roots.get(root) === saved) roots.delete(root);
  };
}

/** The registered roots, Bases' first. */
export function collectionRoots(): CollectionRoot[] {
  return [...roots.values()];
}

/** What a vault path is in any registered root, or `null`: outside them, or in a root's folder that is no collection. */
export function locateAny(path: string): LocatedIn | null {
  for (const entry of roots.values()) {
    const at = locateIn(entry.root, path);
    if (!at) continue;
    if (entry.collections && !entry.collections.includes(at.baseId)) return null;
    return { ...at, root: entry.root };
  }
  return null;
}

/* 
                                                                                                                 
                                                                                                                      
                                                                                                    
 */
export function movedRowFiles(path: string, collections: readonly string[]): string[] {
  const at = locateAny(path);
  if (at?.kind !== 'files' || !at.rowId) return [];
  const rest = path.slice(`${at.root}/${at.baseId}/files/${at.rowId}`.length);
  return collections.filter((c) => c !== at.baseId).map((c) => `${at.root}/${c}/files/${at.rowId}${rest}`);
}

/** Bases filter that selects the rows of a base. */
export const rowsFilter = (baseId: string, root: string = BASES_DIR): string =>
  `file.inFolder("${basePaths(baseId, root).rows}")`;

/**
 * Whether the text of a `.base` file shows the rows of `baseId` — its filter names the base's `rows` folder, as
 * `rowsFilter` writes it (plain or escaped in YAML). The base's own file, its views placed on pages
 * (`tabs/here-…`) and the tabs of row pages of other bases that show it.
 */
export function showsBase(text: string, baseId: string, root: string = BASES_DIR): boolean {
  const rows = basePaths(baseId, root).rows;
  return text.includes(`inFolder("${rows}")`) || text.includes(`inFolder(\\"${rows}\\")`);
}

/** Characters Windows, macOS, iOS or Android refuse in a file name, and Obsidian's link characters; control characters apart. */
const UNSAFE = /[\\/:*?"<>|#^[\]]/g;

/** A file name part safe on every system: unsafe characters become spaces, no dot or space at the ends. */
export function safeName(name: string, fallback: string): string {
  const clean = [...name]
    .map((ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('')
    .replace(UNSAFE, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  return clean || fallback;
}

/**
 * The name a base takes when Obsidian renames its `.base` file to `basename` (the title in the view's header, which
 * is how a phone renames a base): Notion has one name for a database. `null` — the file already carries the base's
 * name, made safe (`baseFileName`): the module's own rename writes the name before it renames the file.
 */
export function nameFromBaseFile(name: string, basename: string, baseId: string): string | null {
  const next = basename.trim();
  return !next || next === safeName(name, baseId) ? null : next;
}

/** `name.ext`, else `name 2.ext`, `name 3.ext`… — the first that `taken` says is free. */
export function freeName(base: string, ext: string, taken: (name: string) => boolean): string {
  const dot = ext ? `.${ext}` : '';
  let name = `${base}${dot}`;
  for (let n = 2; taken(name); n++) name = `${base} ${n}${dot}`;
  return name;
}
