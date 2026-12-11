//                                                                                                                
// that no longer exists (deleted on another device, or by hand in the explorer), a file in the folder of a row that
// is there which nothing leads to (the attachment of a deleted comment, G60), and schema files no field stands on —
// unreadable, a second file for a property that has an older one, the other side of a two-way relation whose own
// side is gone, a rollup over a relation that is gone. Nothing is deleted here: the menu lists these with their
// sizes and the person confirms; they go to the trash.
import { parseField, type FieldSchema } from './fields.ts';
import { locateAny } from './paths.ts';

export interface BaseSize {
  rows: number;
  /** Every file in the base folder, rows and service files included. */
  files: number;
  bytes: number;
}

export interface SchemaFile {
  fieldId: string;
  /** Parsed JSON; `undefined` when the file is not JSON. */
  raw: unknown;
  bytes: number;
}

export interface FilesDir {
  rowId: string;
  files: number;
  bytes: number;
}

export type OrphanReason =
  'noRow' | 'noLink' | 'unreadable' | 'duplicate' | 'noForward' | 'noRelation' | 'stray';

export interface Orphan {
  /**
   * `files` — a row's files folder, `file` — one file in the folder of a row that is there, `schema` — a field's
   * schema file, `stray` — a file or folder in the bases folder that belongs to no base (an empty `.base` Obsidian
   * made from a link to a deleted base; review 5, N4).
   */
  kind: 'files' | 'file' | 'schema' | 'stray';
  /** For a row's file and a stray file or folder: its vault path. */
  path?: string;
  /** Row id or field id. */
  id: string;
  reason: OrphanReason;
  files: number;
  bytes: number;
  /** Exact schema contents at the time the cleanup list was presented. */
  schemaText?: string;
  /** For a schema file that is readable: its property. */
  prop?: string;
}

/**
 * Orphans of one base. `rowIds`: rows there now; `fieldsOf`: the fields of any base by id (a reverse side
 * names a field of the target base). A schema file is kept while anything reads it.
 */
export function findOrphans(
  rowIds: ReadonlySet<string>,
  filesDirs: readonly FilesDir[],
  schema: readonly SchemaFile[],
  fieldById: (baseId: string, fieldId: string) => FieldSchema | undefined,
  baseId: string,
): Orphan[] {
  const out: Orphan[] = [];
  for (const d of filesDirs)
    if (!rowIds.has(d.rowId))
      out.push({ kind: 'files', id: d.rowId, reason: 'noRow', files: d.files, bytes: d.bytes });
  const parsed = schema.map((s) => ({ s, field: parseField(s.raw) }));
  // The field of a property is the one with the oldest id (store.ts `field`): any other file is a duplicate.
  // An archived reverse side (fields.ts `archived`) is not a field in use: it never wins and is never a duplicate.
  const winner = new Map<string, string>();
  for (const { s, field } of parsed) {
    if (!field || field.archived) continue;
    const cur = winner.get(field.prop);
    if (cur === undefined || s.fieldId < cur) winner.set(field.prop, s.fieldId);
  }
  // A rollup over an archived reverse side waits for it to come back: not an orphan.
  const props = new Set([
    ...winner.keys(),
    ...parsed.flatMap(({ field }) => (field?.archived ? [field.prop] : [])),
  ]);
  for (const { s, field } of parsed) {
    const base = { kind: 'schema' as const, id: s.fieldId, files: 1, bytes: s.bytes };
    if (!field) {
      out.push({ ...base, reason: 'unreadable' });
      continue;
    }
    const at = { ...base, prop: field.prop };
    if (!field.archived && winner.get(field.prop) !== s.fieldId) out.push({ ...at, reason: 'duplicate' });
    else if (field.type === 'relation' && field.reverseOf) {
      const forward = field.target ? fieldById(field.target, field.reverseOf) : undefined;
      if (!forward || forward.type !== 'relation' || forward.target !== baseId)
        out.push({ ...at, reason: 'noForward' });
    } else if (field.type === 'rollup' && field.rollup && !props.has(field.rollup.relation))
      out.push({ ...at, reason: 'noRelation' });
  }
  return out;
}

/** A file inside the files folder of a row (`files/<rowId>/…`, at any depth). */
export interface RowFile {
  rowId: string;
  path: string;
  bytes: number;
  /** Last change, milliseconds; a file changed within `LOST_FRESH_MS` is not called lost. */
  mtime?: number;
}

/**
 * How long a new or changed file of a row is left alone: a comment's attachment is saved into the row's folder when
 * it is attached, and the comment that leads to it is written only when it is sent.
 */
export const LOST_FRESH_MS = 10 * 60_000;

/**
 * Where a file of a row's folder sits, whatever collection the row is in: `<rowId>/<path inside the folder>`. A
 * comment keeps its attachment's full path, and the folder goes with a row moved to another collection under its id
 * (paths.ts `movedRowFiles`), so a link is matched by this key, not by the full path; `null` outside a files folder.
 */
function rowFileKey(path: string): string | null {
  const at = locateAny(path);
  if (at?.kind !== 'files' || !at.rowId) return null;
  return path.slice(`${at.root}/${at.baseId}/files/`.length);
}

/**
 * Files in the folders of rows that are there which nothing leads to: no value of a row, no link or embed of any note,
 * no comment of the row — done ones and the answers included (G60: the attachment of a deleted comment stays in the
 * row's folder; it is kept, and listed here), and not changed within `LOST_FRESH_MS` of `now`. `linked` — the vault
 * paths something leads to, a link's path as written included (a link to where a moved row's file was before). The folder of a row that
 * is gone is listed whole (`findOrphans`), so its files are not listed again here.
 */
export function findLostFiles(
  rowIds: ReadonlySet<string>,
  files: readonly RowFile[],
  linked: Iterable<string>,
  now: number = Date.now(),
): Orphan[] {
  const keys = new Set<string>();
  for (const path of linked) {
    const key = rowFileKey(path);
    if (key) keys.add(key);
  }
  const out: Orphan[] = [];
  for (const f of files) {
    if (!rowIds.has(f.rowId)) continue;
    if (f.mtime !== undefined && now - f.mtime < LOST_FRESH_MS) continue;
    const key = rowFileKey(f.path);
    if (!key || keys.has(key)) continue;
    out.push({ kind: 'file', id: f.path, path: f.path, reason: 'noLink', files: 1, bytes: f.bytes });
  }
  return out;
}

/** Total of a list of orphans. */
export function orphansSize(list: readonly Orphan[]): { files: number; bytes: number } {
  return list.reduce((a, o) => ({ files: a.files + o.files, bytes: a.bytes + o.bytes }), {
    files: 0,
    bytes: 0,
  });
}
