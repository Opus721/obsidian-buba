//                                                                                                             
//                                                                                                               
//                                                                                                                
//                                                                                                                
//                                                

export interface SelectMods {
  /** Ctrl (Cmd) or the row's checkbox: the row is added or taken away, the others stay. */
  toggle?: boolean;
  /** Shift: every row from the anchor to this one, in the order shown. */
  range?: boolean;
}

/** A row's place in the order shown; −1 — not shown. */
export type IndexOf = (path: string) => number;

export class RowSelection {
  #paths = new Set<string>();
  /** The row a range starts from: the last one chosen alone or with Ctrl. */
  #anchor: string | null = null;
  /** The anchor's place, when the click that made it said it (−1 — found by `indexOf`). */
  #anchorAt = -1;
  /** Bumped on every change of the chosen rows: a cheap «did anything change» for the callers. */
  #version = 0;
  /** The last Shift range, by places in its order, and the version it left the chosen rows at. */
  #range: {
    order: readonly string[];
    from: number;
    to: number;
    version: number;
    /** How many places of the range each note has: a note grouped twice leaves only with its last place (G02). */
    places: Map<string, number>;
  } | null = null;

  get size(): number {
    return this.#paths.size;
  }

  /** Changes whenever the chosen rows change. */
  get version(): number {
    return this.#version;
  }

  /** The row a Shift range starts from; `null` — none. */
  get anchor(): string | null {
    return this.#anchor;
  }

  has(path: string): boolean {
    return this.#paths.has(path);
  }

  /** The chosen rows in the order shown, each note once (grouped by a list, it is shown twice); rows no longer shown are left out. */
  ordered(order: readonly string[]): string[] {
    const once = new Set<string>();
    return order.filter((p) => this.#paths.has(p) && !once.has(p) && !!once.add(p));
  }

  /**
   * A click on `path` with `mods`; `order` — the rows in the order shown, `indexOf` — a row's place in it (by
   * default searched in `order`). Returns whether anything changed.
   */
  click(
    path: string,
    order: readonly string[],
    mods: SelectMods = {},
    indexOf: IndexOf = (p) => order.indexOf(p),
    /** The place of the row clicked, when the caller knows it: a note grouped twice is in the order twice. */
    at?: number,
  ): boolean {
    const here = at !== undefined && order[at] === path ? at : -1;
    if (mods.range && this.#anchor !== null) {
      const anchorAt = this.#anchorAt;
      const a = anchorAt > -1 && order[anchorAt] === this.#anchor ? anchorAt : indexOf(this.#anchor);
      const b = here > -1 ? here : indexOf(path);
      if (a > -1 && b > -1) {
        const [from, to] = a < b ? [a, b] : [b, a];
        // A range adds to what Ctrl chose before, as in Notion and file managers; the anchor stays.
        if (mods.toggle) {
          let added = false;
          for (let i = from; i <= to; i++) {
            const p = order[i]!;
            if (this.#paths.has(p)) continue;
            this.#paths.add(p);
            added = true;
          }
          return added && this.#bump();
        }
        // The range before it, from the same anchor over the same order and nothing chosen since (Shift+↑ held):
        // only the rows at its ends change.
        const last = this.#range;
        let places: Map<string, number>;
        if (last && last.order === order && last.version === this.#version) {
          if (last.from === from && last.to === to) return false;
          places = last.places;
          for (let i = last.from; i <= last.to; i++)
            if (i < from || i > to) {
              const p = order[i]!;
              const n = (places.get(p) ?? 1) - 1;
              if (n > 0) places.set(p, n);
              else {
                places.delete(p);
                this.#paths.delete(p);
              }
            }
          for (let i = from; i <= to; i++)
            if (i < last.from || i > last.to) {
              const p = order[i]!;
              places.set(p, (places.get(p) ?? 0) + 1);
              this.#paths.add(p);
            }
        } else {
          places = new Map();
          for (let i = from; i <= to; i++) places.set(order[i]!, (places.get(order[i]!) ?? 0) + 1);
          if (this.#paths.size === places.size && [...places.keys()].every((p) => this.#paths.has(p))) {
            this.#range = { order, from, to, version: this.#version, places };
            return false;
          }
          this.#paths = new Set(places.keys());
        }
        this.#bump();
        this.#range = { order, from, to, version: this.#version, places };
        return true;
      }
    }
    this.#anchor = path;
    this.#anchorAt = here;
    if (mods.toggle || mods.range) {
      if (this.#paths.has(path)) this.#paths.delete(path);
      else this.#paths.add(path);
      return this.#bump();
    }
    if (this.#paths.size === 1 && this.#paths.has(path)) return false;
    this.#paths.clear();
    this.#paths.add(path);
    return this.#bump();
  }

  /** Every row shown. */
  all(order: readonly string[]): boolean {
    const next = new Set(order);
    this.#anchor = order[0] ?? null;
    this.#anchorAt = order.length ? 0 : -1;
    if (next.size === this.#paths.size && [...this.#paths].every((p) => next.has(p))) return false;
    this.#paths = next;
    return this.#bump();
  }

  clear(): boolean {
    if (!this.#paths.size) return false;
    this.#paths.clear();
    this.#anchor = null;
    this.#anchorAt = -1;
    return this.#bump();
  }

  /** Rows that are gone from the view are no longer chosen (deleted, moved, filtered out). */
  keep(order: readonly string[]): boolean {
    if (!this.#paths.size) return false;
    const shown = new Set(order);
    let changed = false;
    for (const p of [...this.#paths])
      if (!shown.has(p)) {
        this.#paths.delete(p);
        changed = true;
      }
    if (this.#anchor !== null && !shown.has(this.#anchor)) this.#anchor = null;
    return changed && this.#bump();
  }

  /** A row renamed (moved to another folder): it stays chosen under its new path. */
  rename(from: string, to: string): void {
    if (this.#paths.delete(from)) {
      this.#paths.add(to);
      this.#bump();
    }
    if (this.#anchor === from) this.#anchor = to;
  }

  #bump(): true {
    this.#version++;
    return true;
  }
}
