//                                                                                                           
// row links to, and the other way round — which rows link to a row. A link is stored in one row only
// (`[[<rowId>|Title]]` in the source's frontmatter); the reverse side is read here, never written into files.
// The index lives in memory and as a cache on the device (src/platform/bases/relations.ts); it is updated row by
// row from metadata changes and built again from the notes when the cache is lost. No `obsidian` import.
import { isId } from './ids.ts';
import { parseLink } from './links.ts';
import { rowPath } from './paths.ts';
import { asList } from './values.ts';

/** A relation field as the index reads it: its base, its property and the base it links to. */
export interface RelationField {
  baseId: string;
  /** `note.<key>`. */
  prop: string;
  target: string;
}

/** Targets of one row: relation property → target row paths, in the order written. */
export type RowLinks = Record<string, string[]>;

/** A row of the cache: path, version stamp of the note when it was read, its links. */
export type IndexedRow = [path: string, stamp: string, links: RowLinks];

export interface IndexSnapshot {
  /** Which relation fields the rows were read with: another set means building anew. */
  fields: string;
  rows: IndexedRow[];
}

/** Key of the relation fields the index was built with. */
export function fieldsKey(fields: readonly RelationField[]): string {
  return JSON.stringify(
    fields
      .map((f) => [f.baseId, f.prop, f.target])
      .sort((a, b) => a.join('\u0001').localeCompare(b.join('\u0001'))),
  );
}

/**
 * The target paths of the relation values of one row. A link to a row id (`[[0000…|Title]]`) is the row note
 * of the target base, without asking anyone; any other link (a note name, a path from Notion) goes to
 * `resolve`, which may say `null` (a link to nothing).
 */
export function linksOf(
  frontmatter: Record<string, unknown> | undefined,
  fields: readonly RelationField[],
  resolve: (link: string, target: string) => string | null,
): RowLinks {
  const out: RowLinks = {};
  if (!frontmatter) return out;
  for (const f of fields) {
    const key = f.prop.startsWith('note.') ? f.prop.slice(5) : f.prop;
    const targets: string[] = [];
    for (const v of asList(frontmatter[key])) {
      const link = parseLink(v)?.path ?? (typeof v === 'string' ? v.trim() : '');
      if (!link) continue;
      const path = isId(link) ? rowPath(f.target, link) : resolve(link, f.target);
      if (path && !targets.includes(path)) targets.push(path);
    }
    if (targets.length) out[f.prop] = targets;
  }
  return out;
}

const sideKey = (baseId: string, prop: string) => `${baseId}\u0001${prop}`;

export class RelationIndex {
  /** Source row → its links. */
  readonly #forward = new Map<string, { baseId: string; stamp: string; links: RowLinks }>();
  /** Target row → base and property of the source → source rows. */
  readonly #reverse = new Map<string, Map<string, Set<string>>>();
  /** A number per row that changes whenever what the index says about it, or about its neighbours, changes. */
  readonly #versions = new Map<string, number>();
  #fields = '';
  #tick = 0;

  get size(): number {
    return this.#forward.size;
  }

  get fields(): string {
    return this.#fields;
  }

  /** Starts anew for these relation fields. */
  reset(fields: string): void {
    this.#forward.clear();
    this.#reverse.clear();
    this.#fields = fields;
    this.#tick++;
  }

  /** Stamp the row was read with; `undefined` when it is not in the index. */
  stamp(path: string): string | undefined {
    return this.#forward.get(path)?.stamp;
  }

  /** A cache receipt for the same links changes persistence, not the values exposed to neighbouring rows. */
  restamp(path: string, stamp: string): void {
    const row = this.#forward.get(path);
    if (row) row.stamp = stamp;
  }

  /** Paths of every row in the index. */
  paths(): string[] {
    return [...this.#forward.keys()];
  }

  /**
   * Puts a row's links in place of what it had. Returns the rows whose shown values may change: the row, the
   * rows it linked and links to (their reverse side), and the rows linking to it (their rollups read its values).
   */
  setRow(path: string, baseId: string, links: RowLinks, stamp = ''): string[] {
    const old = this.#forward.get(path);
    const touched = new Set<string>([path]);
    if (old) this.#unlink(path, old.baseId, old.links, touched);
    this.#forward.set(path, { baseId, stamp, links });
    for (const [prop, targets] of Object.entries(links))
      for (const target of targets) {
        let sides = this.#reverse.get(target);
        if (!sides) this.#reverse.set(target, (sides = new Map<string, Set<string>>()));
        let set = sides.get(sideKey(baseId, prop));
        if (!set) sides.set(sideKey(baseId, prop), (set = new Set<string>()));
        set.add(path);
        touched.add(target);
      }
    for (const sources of this.#reverse.get(path)?.values() ?? []) for (const s of sources) touched.add(s);
    return this.#bump(touched);
  }

  /** A row is gone. Rows linking to it keep their links (to nothing) until they change. */
  removeRow(path: string): string[] {
    const old = this.#forward.get(path);
    const touched = new Set<string>([path]);
    if (old) this.#unlink(path, old.baseId, old.links, touched);
    this.#forward.delete(path);
    for (const sources of this.#reverse.get(path)?.values() ?? []) for (const s of sources) touched.add(s);
    return this.#bump(touched);
  }

  /**
   * A row's values changed without its links changing (or a row of a base without relations changed): the row,
   * the rows linking to it and the rows it links to, whose rollups read its values.
   */
  touch(path: string): string[] {
    const touched = new Set<string>([path]);
    for (const sources of this.#reverse.get(path)?.values() ?? []) for (const s of sources) touched.add(s);
    // And the rows it links to: their back side lists it by title, and their rollups over that back side read
    // its values (a project's progress reads its tasks' statuses).
    for (const targets of Object.values(this.#forward.get(path)?.links ?? {}))
      for (const t of targets) touched.add(t);
    return this.#bump(touched);
  }

  /** Whether a row's links are these (no change to apply). */
  same(path: string, links: RowLinks, baseId?: string): boolean {
    const row = this.#forward.get(path);
    if (!row || (baseId !== undefined && row.baseId !== baseId)) return false;
    const old = row.links;
    const a = Object.keys(old);
    const b = Object.keys(links);
    return a.length === b.length && a.every((k) => old[k]!.join('\u0001') === links[k]?.join('\u0001'));
  }

  /** A row note moved: its own links and the links to it follow the path. */
  renameRow(from: string, to: string): string[] {
    const touched = new Set<string>([from, to]);
    const own = this.#forward.get(from);
    if (own) {
      this.#unlink(from, own.baseId, own.links, touched);
      this.#forward.delete(from);
    }
    const incoming = this.#reverse.get(from);
    if (incoming) {
      this.#reverse.delete(from);
      this.#reverse.set(to, incoming);
      for (const sources of incoming.values())
        for (const s of sources) {
          touched.add(s);
          const row = this.#forward.get(s);
          if (!row) continue;
          for (const prop of Object.keys(row.links))
            row.links[prop] = row.links[prop]!.map((t) => (t === from ? to : t));
        }
    }
    if (own) for (const p of this.setRow(to, own.baseId, own.links, own.stamp)) touched.add(p);
    return this.#bump(touched);
  }

  #unlink(path: string, baseId: string, links: RowLinks, touched: Set<string>): void {
    for (const [prop, targets] of Object.entries(links))
      for (const target of targets) {
        touched.add(target);
        const sides = this.#reverse.get(target);
        const set = sides?.get(sideKey(baseId, prop));
        if (!set) continue;
        set.delete(path);
        if (!set.size) sides!.delete(sideKey(baseId, prop));
        if (!sides!.size) this.#reverse.delete(target);
      }
  }

  #bump(paths: Set<string>): string[] {
    this.#tick++;
    for (const p of paths) this.#versions.set(p, this.#tick);
    return [...paths];
  }

  /** Rows a row links to through a relation property. */
  forward(path: string, prop: string): string[] {
    return this.#forward.get(path)?.links[prop] ?? [];
  }

  /** Rows of `baseId` whose property `prop` links to this row: the reverse side of a relation. */
  reverse(path: string, baseId: string, prop: string): string[] {
    return [...(this.#reverse.get(path)?.get(sideKey(baseId, prop)) ?? [])];
  }

  /** Every row linking to this one, by any relation. */
  linkedFrom(path: string): string[] {
    const out = new Set<string>();
    for (const set of this.#reverse.get(path)?.values() ?? []) for (const s of set) out.add(s);
    return [...out];
  }

  /** Changes whenever the row's relations or a neighbour's values change: part of a drawn row's version. */
  version(path: string): number {
    return this.#versions.get(path) ?? 0;
  }

  snapshot(): IndexSnapshot {
    return {
      fields: this.#fields,
      rows: [...this.#forward].map(([path, r]) => [path, r.stamp, r.links] as IndexedRow),
    };
  }

  /** Fills an empty index from a cache; rows of another field set are not read. */
  load(snapshot: IndexSnapshot, baseOf: (path: string) => string | null): void {
    this.reset(snapshot.fields);
    for (const [path, stamp, links] of snapshot.rows) {
      const baseId = baseOf(path);
      if (baseId) this.setRow(path, baseId, links, stamp);
    }
  }
}

/** Whether a cache snapshot is well formed (it comes from IndexedDB, which another build may have written). */
export function isSnapshot(value: unknown): value is IndexSnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.fields === 'string' &&
    Array.isArray(v.rows) &&
    v.rows.every(
      (r) =>
        Array.isArray(r) &&
        typeof r[0] === 'string' &&
        typeof r[1] === 'string' &&
        !!r[2] &&
        typeof r[2] === 'object' &&
        Object.values(r[2] as object).every((t) => Array.isArray(t) && t.every((x) => typeof x === 'string')),
    )
  );
}
