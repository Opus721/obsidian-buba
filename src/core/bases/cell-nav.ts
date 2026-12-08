// The keyboard cursor of a table or list view (G20, as Notion's selected cell): a cell — a row by its id and a
// column by its property — or, in a list and while rows are chosen, a row. A row's id is the row drawn, not its
// note: grouped by a list property, one note stands in several groups, and ↓ goes through each of them. It is the view's state, not the page's
// focus: a virtual list removes the cells scrolled away, and the cursor stays. Shift+arrows stretch a rectangle of
// cells from the anchor. When rows go (deleted, filtered out, a group folded) the cursor takes the row that came to
// its place, else the one before; a column gone — the nearest one by its old place. No DOM, no `obsidian`.

/** A cell by its places: the row in the order shown, the column among the columns shown. */
export interface Cell {
  row: number;
  col: number;
}

/** A rectangle of cells, both ends included. */
export interface Rect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export type Move =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  /** The first and the last cell of the row (Home, End). */
  | 'home'
  | 'end'
  /** The first and the last row (Ctrl+Home, Ctrl+End). */
  | 'top'
  | 'bottom'
  /** A screen up or down (PageUp, PageDown). */
  | 'pageUp'
  | 'pageDown'
  /** The next and the previous cell, on to the next row at the end of one (Tab, Shift+Tab). */
  | 'next'
  | 'prev';

const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/**
 * The cell `move` leads to from `at` in a table of `rows` × `cols`; `page` — rows a screen holds. At an edge the
 * cursor stays: it never wraps round to the other side.
 */
export function moveCell(at: Cell, move: Move, rows: number, cols: number, page = 1): Cell {
  if (rows <= 0 || cols <= 0) return { row: 0, col: 0 };
  const row = clamp(at.row, 0, rows - 1);
  const col = clamp(at.col, 0, cols - 1);
  const step = Math.max(1, Math.floor(page));
  switch (move) {
    case 'up':
      return { row: Math.max(0, row - 1), col };
    case 'down':
      return { row: Math.min(rows - 1, row + 1), col };
    case 'left':
      return { row, col: Math.max(0, col - 1) };
    case 'right':
      return { row, col: Math.min(cols - 1, col + 1) };
    case 'home':
      return { row, col: 0 };
    case 'end':
      return { row, col: cols - 1 };
    case 'top':
      return { row: 0, col };
    case 'bottom':
      return { row: rows - 1, col };
    case 'pageUp':
      return { row: Math.max(0, row - step), col };
    case 'pageDown':
      return { row: Math.min(rows - 1, row + step), col };
    case 'next':
      if (col < cols - 1) return { row, col: col + 1 };
      return row < rows - 1 ? { row: row + 1, col: 0 } : { row, col };
    case 'prev':
      if (col > 0) return { row, col: col - 1 };
      return row > 0 ? { row: row - 1, col: cols - 1 } : { row, col };
  }
}

/** The rectangle between two cells. */
export function rectOf(a: Cell, b: Cell): Rect {
  return {
    top: Math.min(a.row, b.row),
    bottom: Math.max(a.row, b.row),
    left: Math.min(a.col, b.col),
    right: Math.max(a.col, b.col),
  };
}

export function inRect(r: Rect, row: number, col: number): boolean {
  return row >= r.top && row <= r.bottom && col >= r.left && col <= r.right;
}

/** The rows shown, as the cursor reads them: their number, a row's id by place and a place by id (−1 — not shown). */
export interface RowOrder {
  readonly length: number;
  readonly at: (i: number) => string | undefined;
  readonly indexOf: (path: string) => number;
  /** The note of a row by place, when a row's id is not its note (a row drawn: its group and its note). */
  readonly noteAt?: (i: number) => string | undefined;
  /** The first row of a note; −1 — not shown. */
  readonly indexOfNote?: (note: string) => number;
}

/** An order of an array, its places searched: for tests and small views. */
export function orderOf(paths: readonly string[]): RowOrder {
  const index = new Map(paths.map((p, i) => [p, i]));
  return { length: paths.length, at: (i) => paths[i], indexOf: (p) => index.get(p) ?? -1 };
}

interface Point {
  path: string;
  prop: string;
}

/** A place and the note on it when last resolved: a row whose id changed (its group did) is found by its note. */
interface Placed extends Point {
  note?: string | undefined;
}

/** Where the cursor stands now, by places, after `CellCursor.resolve`. */
export interface Resolved {
  head: Cell;
  /** The other corner of a rectangle; the head itself when the cursor is one cell. */
  anchor: Cell;
  rect: Rect;
}

export class CellCursor {
  #head: Placed | null = null;
  #anchor: Placed | null = null;
  /** Places the cursor stood at when last resolved: where it goes when its row or column is gone. */
  #last: Cell = { row: 0, col: 0 };
  #lastAnchor: Cell = { row: 0, col: 0 };
  /** A row the cursor is on, to be drawn anew under another key (`rename`). */
  #renamed: { from: string; to: string } | null = null;

  /** The cell of the cursor; `null` — no cursor. */
  get head(): Readonly<Point> | null {
    return this.#head;
  }

  /** The other corner of the rectangle; `null` — one cell. */
  get anchor(): Readonly<Point> | null {
    return this.#anchor;
  }

  /** Whether the cursor covers more than one cell. */
  get isRange(): boolean {
    return (
      this.#anchor !== null &&
      !!this.#head &&
      (this.#anchor.path !== this.#head.path || this.#anchor.prop !== this.#head.prop)
    );
  }

  /** The cursor on a cell; `extend` — the rectangle's other corner stays where it was (Shift). */
  place(path: string, prop: string, extend = false): void {
    if (extend && this.#head) this.#anchor ??= { ...this.#head };
    else this.#anchor = null;
    this.#head = { path, prop };
  }

  /** The rectangle collapses to the cursor's own cell. */
  collapse(): void {
    this.#anchor = null;
  }

  clear(): void {
    this.#head = null;
    this.#anchor = null;
  }

  /**
   * The row the cursor is on (`from`) is to be drawn anew as `to` — dropped into another group, its key names the
   * group (row-select.ts): once `to` is drawn the cursor stands on it, not on the row that came to its old place.
   */
  rename(from: string, to: string): void {
    if (this.#head?.path === from || this.#anchor?.path === from) this.#renamed = { from, to };
  }

  /**
   * The cursor's places in `rows` × `cols` now. A row gone: its note's row (it changed group), else the row now at
   * its place, else the last one; a column
   * gone: the column now at its place, else the last one; the anchor's row gone — one cell. The cursor then names
   * the cells it stands on. `null` — no cursor, or nothing shown (the cursor is gone then).
   */
  resolve(rows: RowOrder, cols: readonly string[]): Resolved | null {
    if (!this.#head) return null;
    const renamed = this.#renamed;
    if (renamed && rows.indexOf(renamed.to) > -1) {
      if (this.#head.path === renamed.from) this.#head = { ...this.#head, path: renamed.to };
      if (this.#anchor?.path === renamed.from) this.#anchor = { ...this.#anchor, path: renamed.to };
      this.#renamed = null;
    } else if (renamed && rows.indexOf(renamed.from) < 0) this.#renamed = null;
    if (!rows.length || !cols.length) {
      this.clear();
      return null;
    }
    // A row's id gone: the same note's row, if it is still shown (a row that changed group, review b1).
    const rowOf = (p: Placed): number => {
      const at = rows.indexOf(p.path);
      return at < 0 && p.note !== undefined && rows.indexOfNote ? rows.indexOfNote(p.note) : at;
    };
    const find = (p: Placed, last: Cell): Cell => {
      const at = rowOf(p);
      const c = cols.indexOf(p.prop);
      return {
        row: at > -1 ? at : clamp(last.row, 0, rows.length - 1),
        col: c > -1 ? c : clamp(last.col, 0, cols.length - 1),
      };
    };
    const placed = (at: Cell): Placed => {
      const p: Placed = { path: rows.at(at.row)!, prop: cols[at.col]! };
      const note = rows.noteAt?.(at.row);
      if (note !== undefined) p.note = note;
      return p;
    };
    const head = find(this.#head, this.#last);
    this.#head = placed(head);
    this.#last = head;
    let anchor = head;
    if (this.#anchor) {
      if (rowOf(this.#anchor) < 0) this.#anchor = null;
      else {
        anchor = find(this.#anchor, this.#lastAnchor);
        this.#anchor = placed(anchor);
        this.#lastAnchor = anchor;
      }
    }
    return { head, anchor, rect: rectOf(head, anchor) };
  }

  /**
   * Moves the cursor by `move`; `extend` — Shift: the head moves, the anchor stays. Returns where it stands, `null`
   * when there is no cursor or nothing to stand on.
   */
  move(move: Move, rows: RowOrder, cols: readonly string[], page = 1, extend = false): Resolved | null {
    const now = this.resolve(rows, cols);
    if (!now) return null;
    const to = moveCell(now.head, move, rows.length, cols.length, page);
    this.place(rows.at(to.row)!, cols[to.col]!, extend);
    return this.resolve(rows, cols);
  }
}

/** An element of an event's path as the cursor reads it: its classes and its data (no DOM here). */
interface PathItem {
  readonly classList?: { contains(name: string): boolean };
  readonly dataset?: Readonly<Record<string, string | undefined>>;
}

/** A row and a cell an event went through: the row drawn (its id and its note) and the cell's property. */
export interface Hit {
  key: string;
  path: string;
  prop: string | null;
}

/**
 * The row and the cell of an event by its path (`composedPath()`, the innermost first), not by its target: a click
 * on a value whose cell's editor took the place of the value it was on has a target no longer in the page (review
 * b1, S2), and the cursor stayed on a cell far away — Delete then cleared that one.
 */
export function hitOf(path: readonly unknown[]): Hit | null {
  let prop: string | null = null;
  for (const item of path) {
    const { classList, dataset } = (item ?? {}) as PathItem;
    if (!classList || !dataset) continue;
    if (prop === null && classList.contains('buba-base-cell') && dataset.prop !== undefined)
      prop = dataset.prop;
    if (classList.contains('buba-base-row') || classList.contains('buba-base-list-row')) {
      const key = dataset.vkey;
      const open = dataset.bubaOpen;
      return key && open ? { key, path: open, prop } : null;
    }
  }
  return null;
}

/** The rows a view draws, by key and by note: what the cursor walks and what a write goes to. */
export interface DrawnRows {
  /** The rows by key, in the order shown: what the cursor walks. */
  readonly rows: RowOrder;
  /** Their notes, place by place (a note grouped twice is here twice). */
  readonly paths: readonly string[];
  pathOf(key: string): string | null;
  /** The first row drawn of a note. */
  keyOf(path: string): string | null;
  /** The place of a note: its last row drawn (the place a choice of rows by path finds); −1 — not shown. */
  indexOfPath(path: string): number;
}

/**
 * The rows drawn from their keys and notes, made once per data change: a note grouped by a list property stands in
 * each of its groups (review b1), and the cursor goes by the row drawn, so ↓ does not jump back to its first place.
 */
export function drawnRows(items: readonly { key: string; path: string }[]): DrawnRows {
  const keys = items.map((r) => r.key);
  const paths = items.map((r) => r.path);
  const byKey = new Map(keys.map((k, i) => [k, i]));
  const byPath = new Map(paths.map((p, i) => [p, i]));
  const first = new Map<string, string>();
  for (const r of items) if (!first.has(r.path)) first.set(r.path, r.key);
  return {
    rows: {
      length: keys.length,
      at: (i) => keys[i],
      indexOf: (k) => byKey.get(k) ?? -1,
      noteAt: (i) => paths[i],
      indexOfNote: (p) => {
        const k = first.get(p);
        return k === undefined ? -1 : (byKey.get(k) ?? -1);
      },
    },
    paths,
    pathOf: (k) => {
      const i = byKey.get(k);
      return i === undefined ? null : paths[i]!;
    },
    keyOf: (p) => first.get(p) ?? null,
    indexOfPath: (p) => byPath.get(p) ?? -1,
  };
}
