// Values the module has just written to a row, shown until Obsidian's metadata cache reports the note again
// (review 2A, N8). While Obsidian indexes a vault the cache can lag behind the file for minutes; the cell must
// show the new value at once, or the person types it again. Right after a write the cache has no entry for the
// note at all until it reads the file again: the last frontmatter it had stands in for it, never an empty one —
// an empty one made the next write of the same row (a paste of several columns) remember «nothing was there»,
// and its Ctrl+Z deleted the old values (review b1, S1); the title flashed «Untitled» after a drop.

/** A written frontmatter change: `undefined` removes the key. */
export type Changes = Record<string, unknown>;

interface Pending {
  changes: Map<string, unknown>;
  /** Writes started and not finished. */
  writing: number;
  /** The frontmatter the merged one was made from, and the merged one: the same object while nothing changed. */
  from?: object;
  merged?: Record<string, unknown>;
}

export class WriteOverlay {
  readonly #rows = new Map<string, Pending>();
  /** The last frontmatter the cache had for a note: what stands in while it has none. */
  readonly #known = new Map<string, Record<string, unknown>>();
  /** A number for each note that changes whenever what `current` gives for it may have (G40). */
  readonly #versions = new Map<string, number>();

  #bump(path: string): void {
    this.#versions.set(path, (this.#versions.get(path) ?? 0) + 1);
  }

  /**
   * The note's version: changes on every write that begins or ends, on every report of the cache and on a rename or
   * delete. A value worked out from a note's frontmatter (its place in the manual order, a column's values under a
   * sum) is kept while the version stays, so a redraw of 50 000 rows does not read every note again (G40).
   */
  version(path: string): number {
    return this.#versions.get(path) ?? 0;
  }

  /** A write to the note at `path` begins: its changes are shown from now on. */
  begin(path: string, changes: Changes): void {
    this.#bump(path);
    let p = this.#rows.get(path);
    if (!p) this.#rows.set(path, (p = { changes: new Map(), writing: 0 }));
    for (const [k, v] of Object.entries(changes)) p.changes.set(k, v);
    p.writing++;
    p.merged = undefined;
  }

  /** The write ended; a failed one is not shown any more (the cell goes back to what the note says). */
  end(path: string, ok: boolean): void {
    this.#bump(path);
    const p = this.#rows.get(path);
    if (!p) return;
    p.writing--;
    if (!ok) this.#rows.delete(path);
  }

  /**
   * The metadata cache reported the note: once every write to it has ended, the cache has the values and the
   * overlay goes. A report while a write is still running keeps it.
   */
  reported(path: string): boolean {
    this.#bump(path);
    const p = this.#rows.get(path);
    if (!p || p.writing > 0) return false;
    this.#rows.delete(path);
    return true;
  }

  /** Renamed or deleted note. */
  moved(from: string, to?: string): void {
    this.#bump(from);
    if (to) this.#bump(to);
    const known = this.#known.get(from);
    this.#known.delete(from);
    if (to && known) this.#known.set(to, known);
    const p = this.#rows.get(from);
    if (!p) return;
    this.#rows.delete(from);
    if (to) this.#rows.set(to, p);
  }

  /**
   * The frontmatter to show from what the cache has now: `null` — no entry for the note (just written, not read
   * again yet), and the last one it had stands in; `empty` — a note it never had. The pending changes over it.
   */
  current<T extends Record<string, unknown>>(path: string, fm: T | null, empty: T): T {
    if (fm) {
      if (this.#known.get(path) !== fm) this.#known.set(path, fm);
      return this.view(path, fm);
    }
    return this.view(path, (this.#known.get(path) as T | undefined) ?? empty);
  }

  has(path: string): boolean {
    return this.#rows.has(path);
  }

  /** The frontmatter to show: the cache's with the pending changes over it; the same object until either changes. */
  view<T extends Record<string, unknown>>(path: string, fm: T): T {
    const p = this.#rows.get(path);
    if (!p) return fm;
    if (p.merged && p.from === fm) return p.merged as T;
    const merged: Record<string, unknown> = { ...fm };
    for (const [k, v] of p.changes) {
      if (v === undefined) delete merged[k];
      else merged[k] = v;
    }
    p.from = fm;
    p.merged = merged;
    return merged as T;
  }
}
