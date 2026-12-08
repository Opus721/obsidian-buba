//                                                                                                           
// the prototype (`__buba-bases/<name>/` rows and files, and every `.base` file pointing at them), this module
// says what to write, the platform writes it. Nothing is deleted: the prototype folder stays as the copy made
//                                                                                                             
// and dates written in the rows, never file times — so a run cut short and started again, or the same
// prototype migrated on a phone and a computer, writes the same files. `base.json` is written first with
// `migrating: true` and again without it last: a base with `migratedFrom` and no `migrating` is done and
// skipped; one still `migrating`, or one «Restore» kept (`migrateAgain`), is planned again, its moved `.base` files
// read back from their backups.
import { parsePriority, statusFromSelect } from './status.ts';
import { t } from '../i18n/dict/bases.ts';
import { baseJson, type BaseInfo } from './base.ts';
import { createdOf, knownTime, SEED_TIME } from './created.ts';
import {
  fieldJson,
  fullProp,
  isFieldType,
  mergeOptions,
  NUMBER_FORMATS,
  optionsFrom,
  type FieldSchema,
  type FieldType,
  type NumberFormat,
  type SelectOption,
} from './fields.ts';
import { seededId } from './ids.ts';
import { linkLabel, parseLink, rewriteLinks } from './links.ts';
import {
  basePaths,
  fieldPath,
  freeName,
  PROTOTYPE_DIR,
  PROTOTYPE_VIEW_TYPE,
  rowFilesDir,
  rowPath,
  rowsFilter,
  safeName,
  VIEW_TYPE,
} from './paths.ts';
import {
  ALIASES_KEY,
  CREATED_KEY,
  EDITED_KEY,
  firstEdited,
  ICON_KEY,
  ID_KEY,
  SERVICE_KEYS,
  TITLE_KEY,
  type Frontmatter,
} from './row.ts';
import { asList } from './values.ts';

export interface ProtoRow {
  /** `__buba-bases/<base>/<title>.md` */
  path: string;
  /** File time on this device: differs between devices, so it never seeds an id. */
  ctime?: number;
  frontmatter: Frontmatter;
  /** Text after the frontmatter. */
  body: string;
  /** The whole note as written; its links are rewritten in place, so values keep their YAML form. */
  text?: string;
}

export interface ProtoFile {
  /** Any other file under `__buba-bases/<base>/`. */
  path: string;
  ctime?: number;
}

export interface ProtoBaseFile {
  path: string;
  yaml: Record<string, unknown>;
}

export interface MigrationInput {
  /** Prototype base folders, `__buba-bases/<name>`. */
  folders: string[];
  rows: ProtoRow[];
  files: ProtoFile[];
  /** `.base` files whose filters name a prototype folder, wherever they are (also already moved ones). */
  baseFiles: ProtoBaseFile[];
  /**
   * Bases already in `__buba-data/bases` that came from a prototype folder. `migrating`: a run stopped before
   * it finished this base. `rows`: titles and ids of its rows, so links from other bases find them.
   */
  migrated: {
    id: string;
    migratedFrom: string;
    migrating?: boolean;
    /**
     * «Restore» of the move kept this base (`BaseInfo.migrateAgain`): planned again, and its `base.json` keeps what
     * the person set in it meanwhile (name, icon, place…) — `info`, as it is now.
     */
    again?: boolean;
    info?: BaseInfo;
    rows?: { title: string; id: string }[];
  }[];
  /**
   * Backups (`<base>/migration/<name>.base.bak`) of `.base` files a stopped run already moved and rewrote:
   * `path` is where the moved file is, `yaml` the prototype text. Used when the original is not found.
   */
  backups?: ProtoBaseFile[];
}

export { createdOf, SEED_TIME } from './created.ts';

export type MigrationOp =
  | { kind: 'folder'; path: string }
  | { kind: 'copy'; from: string; to: string }
  /**
   * A row: `text` is the prototype note with its links rewritten, written as is; then `set` (title, aliases,
   * id, creation time) is merged into its frontmatter. `frontmatter` and `body` are the result, for checks.
   */
  | { kind: 'row'; path: string; frontmatter: Frontmatter; body: string; text: string; set: Frontmatter }
  /** A file of the base; an existing one is kept (a stopped run wrote it already) unless `overwrite`. */
  | { kind: 'text'; path: string; text: string; overwrite?: boolean }
  /**
   * A `.base` file: the old one (`from`, `null` for a new file) is backed up as text to `backup` unless that
   * exists, moved to `to` (its name kept, so `![[Name.base]]` embeds keep resolving) and rewritten to `yaml`
   * — unless the file at `to` no longer names the prototype folder: then it was rewritten already and is kept.
   */
  | { kind: 'base'; from: string | null; to: string; backup: string | null; yaml: Record<string, unknown> };

export interface MigrationBase {
  folder: string;
  name: string;
  id: string;
  rows: number;
  files: number;
  fields: number;
  ops: MigrationOp[];
}

export interface MigrationPlan {
  bases: MigrationBase[];
}

const byPath = <T extends { path: string }>(a: T, b: T) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const dirOf = (path: string) => path.split('/').slice(0, -1).join('/');
const nameOf = (path: string) => path.split('/').pop() ?? path;
const stem = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);
const extOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '');

/** Folder of the prototype base a path lies in: `__buba-bases/<name>`, or `null`. */
export function protoFolderOf(path: string): string | null {
  if (!path.startsWith(`${PROTOTYPE_DIR}/`)) return null;
  const name = path.slice(PROTOTYPE_DIR.length + 1).split('/')[0];
  return name ? `${PROTOTYPE_DIR}/${name}` : null;
}

/** Prototype folders a `.base` file points at through `file.inFolder("__buba-bases/<name>")`. */
export function baseFileFolders(yaml: unknown): string[] {
  const out = new Set<string>();
  const re = /inFolder\(\s*"(__buba-bases\/[^"/]+)\/?"\s*\)/g;
  walkStrings(yaml, (s) => {
    for (const m of s.matchAll(re)) out.add(m[1]!);
    return s;
  });
  return [...out];
}

/** Deep copy of a YAML value with every string passed through `map`. */
function walkStrings(value: unknown, map: (s: string) => string): unknown {
  if (typeof value === 'string') return map(value);
  if (Array.isArray(value)) return value.map((v) => walkStrings(v, map));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walkStrings(v, map)]));
  return value;
}

/** `file.name` in a formula or filter is the row title now; `this.file.name` and `x.file.name` are left alone. */
export function replaceFileName(expression: string): string {
  let out = '';
  let at = 0;
  for (const m of expression.matchAll(/file\.name\b/g)) {
    const before = m.index > 0 ? expression[m.index - 1]! : '';
    if (/[\w.$]/.test(before)) continue;
    out += expression.slice(at, m.index) + 'note["title"]';
    at = m.index + m[0].length;
  }
  return out + expression.slice(at);
}

/** A view `order`, `sort` or `groupBy` entry with the prototype's title column (`file.name`) renamed. */
const renameProp = (prop: string) => (prop === 'file.name' ? 'title' : prop);
const renameFullProp = (prop: string) => (fullProp(prop) === 'file.name' ? 'note.title' : prop);

interface Target {
  kind: 'row' | 'file';
  path: string;
}

interface Resolver {
  resolve(link: string): Target | null;
}

function resolver(rows: ProtoRow[], files: ProtoFile[]): Resolver {
  const exact = new Map<string, Target>();
  const byName = new Map<string, Target | null>();
  const add = (key: string, target: Target, map: Map<string, Target | null>) =>
    map.set(key, map.has(key) ? null : target);
  for (const r of rows) {
    exact.set(r.path, { kind: 'row', path: r.path });
    exact.set(r.path.slice(0, -3), { kind: 'row', path: r.path });
    add(stem(nameOf(r.path)), { kind: 'row', path: r.path }, byName);
  }
  for (const f of files) {
    exact.set(f.path, { kind: 'file', path: f.path });
    add(nameOf(f.path), { kind: 'file', path: f.path }, byName);
  }
  return {
    resolve(link) {
      const clean = link.replace(/^\/+/, '').trim();
      return exact.get(clean) ?? (clean.includes('/') ? null : (byName.get(clean) ?? null));
    },
  };
}

/** Whether a value is empty for type inference. */
const blank = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

/* 
                                                                                                            
                                                                                                     
 */
export function inferField(
  name: string,
  values: unknown[],
  resolve: (link: string) => Target | null,
): { type: FieldType; options?: SelectOption[]; format?: NumberFormat; targetFolder?: string } {
  const present = values.filter((v) => !blank(v));
  if (!present.length) return { type: 'text' };
  if (present.every((v) => typeof v === 'number'))
    return { type: 'number', format: name.includes('%') ? 'percent' : 'plain' };
  if (present.every((v) => typeof v === 'boolean')) return { type: 'checkbox' };
  const flat = present.flatMap((v) => asList(v));
  const links = flat.map(parseLink).filter((l) => l !== null);
  if (links.length && links.length === flat.length) {
    const first = resolve(links[0]!.path);
    if (first?.kind === 'file') return { type: 'files' };
    if (first?.kind === 'row') return { type: 'relation', targetFolder: dirOf(first.path) };
    return { type: 'relation' };
  }
  const texts = flat.filter((v): v is string => typeof v === 'string');
  if (texts.length === flat.length) {
    if (texts.every((s) => /^https?:\/\//.test(s))) return { type: 'url' };
    if (texts.every((s) => /^\d{4}-\d{2}-\d{2}/.test(s))) return { type: 'date' };
    const distinct = [...new Set(texts)];
    const short = texts.every((s) => s.length <= 40);
    const multi = present.some((v) => Array.isArray(v));
    if (short && distinct.length <= Math.max(3, Math.min(24, Math.ceil(texts.length * 0.5))))
      return { type: multi ? 'multi' : 'select', options: optionsFrom(distinct) };
    if (multi) return { type: 'multi', options: optionsFrom(distinct) };
  }
  return { type: 'text' };
}

interface SavedField {
  type?: FieldType;
  options?: SelectOption[];
  target?: string;
  format?: NumberFormat;
  icon?: string;
}

function savedField(raw: unknown): SavedField | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const data = raw as Record<string, unknown>;
  const out: SavedField = {};
  if (isFieldType(data.type)) out.type = data.type;
  if (Array.isArray(data.options))
    out.options = data.options
      .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
      .filter((o) => typeof o.name === 'string')
      .map((o) => ({ name: o.name as string, color: typeof o.color === 'string' ? o.color : 'gray' }));
  if (typeof data.target === 'string' && data.target) out.target = data.target;
  if ((NUMBER_FORMATS as readonly unknown[]).includes(data.format)) out.format = data.format as NumberFormat;
  if (typeof data.icon === 'string' && data.icon) out.icon = data.icon;
  return out;
}

/*                                                                     */
const VIEW_KEYS: Record<string, string> = {
  bubaLayout: 'layout',
  bubaCover: 'cardCover',
  bubaBoardBy: 'boardBy',
  bubaColorColumns: 'colorColumns',
};

function rewriteView(view: unknown, folder: string, rowsDir: string): unknown {
  if (!view || typeof view !== 'object' || Array.isArray(view)) return view;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(view as Record<string, unknown>)) {
    const name = VIEW_KEYS[key] ?? key;
    if (key === 'type') out.type = value === PROTOTYPE_VIEW_TYPE ? VIEW_TYPE : value;
    else if (key === 'order' && Array.isArray(value))
      out.order = (value as unknown[]).map((p) => (typeof p === 'string' ? renameProp(p) : p));
    else if (key === 'sort' && Array.isArray(value))
      out.sort = value.map((s: unknown) =>
        s && typeof s === 'object' && typeof (s as { property?: unknown }).property === 'string'
          ? { ...s, property: renameProp((s as { property: string }).property) }
          : s,
      );
    else if (key === 'groupBy' && value && typeof value === 'object')
      out.groupBy =
        typeof (value as { property?: unknown }).property === 'string'
          ? { ...value, property: renameProp((value as { property: string }).property) }
          : value;
    else if ((key === 'columnSize' || key === 'summaries') && value && typeof value === 'object')
      out[key] = Object.fromEntries(Object.entries(value).map(([p, v]) => [renameFullProp(p), v]));
    else if (key === 'filters') out.filters = rewriteFilter(value, folder, rowsDir);
    else if (key === 'bubaLayout') out[name] = value === 'cards' ? 'list' : value;
    else if (key === 'bubaCover' || key === 'bubaBoardBy')
      out[name] = typeof value === 'string' ? renameFullProp(value) : value;
    else out[name] = value;
  }
  return out;
}

function rewriteFilter(filter: unknown, folder: string, rowsDir: string): unknown {
  return walkStrings(filter, (s) =>
    replaceFileName(s.split(`inFolder("${folder}")`).join(`inFolder("${rowsDir}")`)),
  );
}

/** The `.base` YAML of a migrated base: rows folder, title property, module view type, no schema inside. */
export function rewriteBaseYaml(
  yaml: Record<string, unknown>,
  folder: string,
  baseId: string,
): Record<string, unknown> {
  const rowsDir = basePaths(baseId).rows;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(yaml)) {
    if (key === 'filters') out.filters = rewriteFilter(value, folder, rowsDir);
    else if (key === 'formulas' && value && typeof value === 'object')
      out.formulas = Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, typeof v === 'string' ? replaceFileName(v) : v]),
      );
    else if (key === 'properties' && value && typeof value === 'object') {
      const props: Record<string, unknown> = {};
      for (const [prop, config] of Object.entries(value)) {
        const rest =
          config && typeof config === 'object'
            ? Object.fromEntries(
                Object.entries(config as Record<string, unknown>).filter(([k]) => k !== 'buba'),
              )
            : {};
        if (Object.keys(rest).length) props[renameFullProp(fullProp(prop))] = rest;
      }
      if (Object.keys(props).length) out.properties = props;
    } else if (key === 'views' && Array.isArray(value))
      out.views = value.map((view) => rewriteView(view, folder, rowsDir));
    else out[key] = value;
  }
  if (!('filters' in out)) out.filters = { and: [rowsFilter(baseId)] };
  return out;
}

/** The migration plan: what to write for every prototype base not migrated yet. */
export function planMigration(input: MigrationInput): MigrationPlan {
  const rows = [...input.rows].sort(byPath);
  const files = [...input.files].sort(byPath);
  const folders = [...new Set(input.folders)].sort();
  const known = new Map(input.migrated.map((m) => [m.migratedFrom, m]));
  const done = new Set(input.migrated.filter((m) => !m.migrating && !m.again).map((m) => m.migratedFrom));
  const res = resolver(rows, files);
  const rowTitle = (path: string) => stem(nameOf(path));
  const created = new Map(rows.map((r) => [r.path, createdOf(r.frontmatter)]));
  const earliest = (list: ProtoRow[]) => {
    const times = list
      .map((r) => created.get(r.path))
      .filter((n): n is number => n !== null && n !== undefined);
    return times.length ? Math.min(...times) : null;
  };

  // Ids of every prototype base and row, migrated or not: links between bases need both sides. Seeded by
  // paths and dates written in the rows: the same on every device that migrates the same prototype.
  const baseIds = new Map<string, string>();
  for (const folder of folders)
    baseIds.set(
      folder,
      known.get(folder)?.id ??
        seededId(earliest(rows.filter((r) => dirOf(r.path) === folder)) ?? SEED_TIME, `base:${folder}`),
    );
  const rowIds = new Map<string, string>();
  for (const r of rows) {
    // A base migrated already keeps the ids its rows got, whatever rule named them.
    const folder = dirOf(r.path);
    const existing = known.get(folder)?.rows?.filter((x) => x.title === rowTitle(r.path));
    rowIds.set(
      r.path,
      existing?.length === 1 ? existing[0]!.id : seededId(created.get(r.path) ?? SEED_TIME, `row:${r.path}`),
    );
  }

  // Each file goes to the folder of the first row of its own base linking to it, else to `files/_unlinked/`.
  const owner = new Map<string, string>();
  for (const r of rows) {
    const texts: string[] = [r.body];
    walkStrings(r.frontmatter, (s) => (texts.push(s), s));
    for (const text of texts)
      rewriteLinks(text, (path) => {
        const target = res.resolve(path);
        if (
          target?.kind === 'file' &&
          !owner.has(target.path) &&
          protoFolderOf(target.path) === protoFolderOf(r.path)
        )
          owner.set(target.path, r.path);
        return null;
      });
  }
  const fileTargets = new Map<string, string>();
  const takenIn = new Map<string, Set<string>>();
  // A file whose name is allowed as it is keeps it; a name that had to change («X..pdf» → «X.pdf») takes what is
  // left («X 2.pdf») — never the other way round, whatever the order of the paths (review 5B, R5B-3).
  const keeps = (path: string) => {
    const name = nameOf(path);
    const ext = extOf(name);
    return safeName(stem(name), 'file') + (ext ? `.${ext}` : '') === name;
  };
  const ordered = [...files.filter((f) => keeps(f.path)), ...files.filter((f) => !keeps(f.path))];
  for (const f of ordered) {
    const folder = protoFolderOf(f.path);
    if (!folder) continue;
    const baseId = baseIds.get(folder)!;
    const ownerRow = owner.get(f.path);
    let dir: string;
    if (ownerRow) dir = rowFilesDir(baseId, rowIds.get(ownerRow)!);
    else {
      const rel = f.path
        .slice(folder.length + 1)
        .split('/')
        .slice(0, -1);
      dir = [basePaths(baseId).files, '_unlinked', ...rel].join('/');
    }
    const taken = takenIn.get(dir) ?? new Set<string>();
    takenIn.set(dir, taken);
    const name = nameOf(f.path);
    const free = freeName(safeName(stem(name), 'file'), extOf(name), (n) => taken.has(n.toLowerCase()));
    taken.add(free.toLowerCase());
    fileTargets.set(f.path, `${dir}/${free}`);
  }

  const relink = (text: string) =>
    rewriteLinks(text, (path, label) => {
      const target = res.resolve(path);
      if (!target) return null;
      if (target.kind === 'row') {
        const id = rowIds.get(target.path)!;
        return [id, label ?? linkLabel(rowTitle(target.path))];
      }
      const to = fileTargets.get(target.path);
      return to ? [to, label ?? nameOf(target.path)] : null;
    });

  const plan: MigrationPlan = { bases: [] };
  for (const folder of folders) {
    if (done.has(folder)) continue;
    const baseId = baseIds.get(folder)!;
    const paths = basePaths(baseId);
    const name = folder.slice(PROTOTYPE_DIR.length + 1);
    const ownRows = rows.filter((r) => dirOf(r.path) === folder);
    const ownFiles = files.filter((f) => protoFolderOf(f.path) === folder);
    const found = input.baseFiles.filter((b) => baseFileFolders(b.yaml).includes(folder));
    // A `.base` a stopped run moved and rewrote no longer names the prototype: its backup stands in for it.
    const names = new Set(found.map((b) => nameOf(b.path).toLowerCase()));
    const restored = (input.backups ?? []).filter(
      (b) =>
        dirOf(b.path) === paths.dir &&
        baseFileFolders(b.yaml).includes(folder) &&
        !names.has(nameOf(b.path).toLowerCase()),
    );
    const ownBaseFiles = [...found, ...restored].sort(byPath);
    const created0 = earliest(ownRows);
    // A base «Restore» kept is moved into again with what the person set in it since: only the marks of the move go.
    const kept = known.get(folder);
    const was: Partial<BaseInfo> = kept?.again && kept.info ? { ...kept.info } : {};
    delete was.migrating;
    delete was.migrateAgain;
    const info: BaseInfo = { ...was, id: baseId, name: was.name ?? name, migratedFrom: folder };
    if (created0 !== null && !was.created) info.created = new Date(created0).toISOString();
    const ops: MigrationOp[] = [];
    const folderOps = new Set<string>([paths.dir, paths.rows, paths.schema]);
    for (const f of ownFiles) folderOps.add(dirOf(fileTargets.get(f.path)!));
    for (const path of [...folderOps].sort()) ops.push({ kind: 'folder', path });
    // First: the base is known as being migrated, so a stopped run is finished, not planned from scratch.
    ops.push({
      kind: 'text',
      path: paths.json,
      // A kept base keeps its mark (F3b): a move stopped anywhere after this step is resumed as the move into a
      // kept base, with what the person set in it, and the last step writes it without either mark.
      text: baseJson({ ...info, migrating: true, ...(kept?.again ? { migrateAgain: true } : {}) }),
      overwrite: true,
    });
    for (const f of ownFiles) ops.push({ kind: 'copy', from: f.path, to: fileTargets.get(f.path)! });

    // Rows: same values under the same keys, links rewritten, title from the file name.
    for (const r of ownRows) {
      const id = rowIds.get(r.path)!;
      const title = rowTitle(r.path);
      const time = created.get(r.path) ?? null;
      const createdAt = time !== null ? new Date(time).toISOString() : null;
      // «Last edited» (G22): the row's own when it has one, else its «Created» — the line is there from now on. It is
      // the first line, as in a new row (G02 R2, `newRowFrontmatter`).
      const edited = r.frontmatter[EDITED_KEY];
      const set: Frontmatter = {
        [EDITED_KEY]:
          typeof edited === 'string' && knownTime(edited) !== null
            ? edited
            : firstEdited(createdAt !== null ? { [CREATED_KEY]: createdAt } : {}),
        [ID_KEY]: id,
      };
      if (createdAt !== null) set[CREATED_KEY] = createdAt;
      set[TITLE_KEY] = title;
      set[ALIASES_KEY] = [title];
      const fm: Frontmatter = { ...set };
      for (const [key, value] of Object.entries(r.frontmatter))
        if (key === ICON_KEY || !SERVICE_KEYS.has(key)) fm[key] = walkStrings(value, relink);
      ops.push({
        kind: 'row',
        path: rowPath(baseId, id),
        frontmatter: fm,
        body: relink(r.body),
        text: relink(r.text ?? r.body),
        set,
      });
    }

    // Fields: every property the views, the saved prototype schema, the formulas or the rows name.
    const saved = new Map<string, SavedField>();
    const labels = new Map<string, string>();
    const props = new Set<string>();
    for (const b of ownBaseFiles) {
      const properties = b.yaml.properties;
      if (properties && typeof properties === 'object')
        for (const [p, config] of Object.entries(properties as Record<string, unknown>)) {
          const full = renameFullProp(fullProp(p));
          if (full.startsWith('file.')) continue;
          props.add(full);
          const c = (config ?? {}) as Record<string, unknown>;
          const s = savedField(c.buba);
          if (s && !saved.has(full)) saved.set(full, s);
          if (typeof c.displayName === 'string' && c.displayName && !labels.has(full))
            labels.set(full, c.displayName);
        }
      const formulas = b.yaml.formulas;
      if (formulas && typeof formulas === 'object')
        for (const f of Object.keys(formulas)) props.add(`formula.${f}`);
      if (Array.isArray(b.yaml.views))
        for (const v of b.yaml.views as unknown[]) {
          const order = (v as { order?: unknown } | null)?.order;
          if (Array.isArray(order))
            for (const p of order) if (typeof p === 'string') props.add(renameFullProp(fullProp(p)));
        }
    }
    for (const r of ownRows)
      for (const key of Object.keys(r.frontmatter)) if (!SERVICE_KEYS.has(key)) props.add(`note.${key}`);
    props.delete('note.title');

    const fields: FieldSchema[] = [];
    for (const prop of [...props].sort()) {
      if (!prop.startsWith('note.') && !prop.startsWith('formula.')) continue;
      const fieldId = seededId(0, `field:${baseId}:${prop}`);
      const s = saved.get(prop);
      const label = labels.get(prop);
      if (prop.startsWith('formula.')) {
        const field: FieldSchema = { id: fieldId, prop, type: 'formula' };
        if (label) field.label = label;
        if (s?.format) field.format = s.format;
        if (s?.icon) field.icon = s.icon;
        fields.push(field);
        continue;
      }
      const key = prop.slice('note.'.length);
      const values = ownRows.map((r) => r.frontmatter[key]);
      const inferred = inferField(key, values, (link) => res.resolve(link));
      const type: FieldType = s?.type ?? inferred.type;
      const field: FieldSchema = { id: fieldId, prop, type };
      if (label) field.label = label;
      if (s?.icon) field.icon = s.icon;
      const format = s?.format ?? (type === inferred.type ? inferred.format : undefined);
      if (type === 'number' && format) field.format = format;
      if (type === 'select' || type === 'multi') {
        const seen = values.flatMap((v) => asList(v)).filter((v): v is string => typeof v === 'string');
        field.options = mergeOptions(s?.options ?? (s?.type ? undefined : inferred.options), [
          ...new Set(seen),
        ]);
        // A status or a priority, when the options clearly say so (stage 4); anything unclear stays a select.
        if (type === 'select') {
          const status = statusFromSelect(field.options);
          if (status) {
            field.type = 'status';
            field.options = status;
          } else if (field.options.length >= 2 && field.options.every((o) => parsePriority(o.name))) {
            field.type = 'priority';
            delete field.options;
          }
        }
      }
      if (type === 'relation') {
        const targetFolder = s?.target
          ? s.target.includes('/')
            ? s.target
            : `${PROTOTYPE_DIR}/${s.target}`
          : inferred.targetFolder;
        const target = targetFolder ? baseIds.get(targetFolder) : undefined;
        if (target) field.target = target;
      }
      fields.push(field);
    }
    for (const f of fields) ops.push({ kind: 'text', path: fieldPath(baseId, f.id), text: fieldJson(f) });

    // `.base` files: moved into the base folder with their names, rewritten; a backup of each kept as text.
    const takenBase = new Set<string>();
    const takenBackup = new Set<string>();
    if (!ownBaseFiles.length) {
      const fileName = `${safeName(name, baseId)}.base`;
      const yaml: Record<string, unknown> = {
        filters: { and: [rowsFilter(baseId)] },
        views: [
          {
            type: VIEW_TYPE,
            name: t('defaultViewName'),
            order: ['title', ...fields.filter((f) => f.prop.startsWith('note.')).map((f) => f.prop.slice(5))],
          },
        ],
      };
      ops.push({ kind: 'base', from: null, to: `${paths.dir}/${fileName}`, backup: null, yaml });
    }
    for (const b of ownBaseFiles) {
      const inside = dirOf(b.path) === paths.dir;
      const fileName = inside
        ? nameOf(b.path)
        : freeName(stem(nameOf(b.path)), 'base', (n) => takenBase.has(n.toLowerCase()));
      takenBase.add(fileName.toLowerCase());
      const backupName = freeName(stem(fileName), 'base.bak', (n) => takenBackup.has(n));
      takenBackup.add(backupName);
      ops.push({
        kind: 'base',
        from: b.path,
        to: `${paths.dir}/${fileName}`,
        backup: inside ? null : `${paths.dir}/migration/${backupName}`,
        yaml: rewriteBaseYaml(b.yaml, folder, baseId),
      });
    }

    ops.push({ kind: 'text', path: paths.json, text: baseJson(info), overwrite: true });
    plan.bases.push({
      folder,
      name,
      id: baseId,
      rows: ownRows.length,
      files: ownFiles.length,
      fields: fields.length,
      ops,
    });
  }
  return plan;
}
