//                                                                                                             
// and list then show each row's sub-items under it, with a disclosure arrow, and the board keeps rows flat.
// The order is the view's: a parent where the view puts it, its sub-items right after it in the view's order.
// A row whose parent the view does not show (filtered out, another group) stands on its own. No `obsidian`
// import.

export interface Nested<T> {
  item: T;
  /** 0 for a top-level row. */
  depth: number;
  /** Whether it has sub-items among the shown rows. */
  hasChildren: boolean;
  /** Whether its sub-items are shown. */
  open: boolean;
}

/** Deeper than this, sub-items are shown at this depth: a guard against hand-made deep chains. */
export const MAX_DEPTH = 8;

/**
 * Rows in nested order. `parentOf` gives the key of a row's parent (`null` — none); `isOpen` says whether a
 * row's sub-items are shown. A cycle (A is the parent of B and B of A) is cut where it would repeat a row.
 */
export function nest<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  parentOf: (item: T) => string | null,
  isOpen: (key: string) => boolean,
): Nested<T>[] {
  const byKey = new Map<string, T>();
  for (const it of items) byKey.set(keyOf(it), it);
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const it of items) {
    const p = parentOf(it);
    if (p && p !== keyOf(it) && byKey.has(p)) {
      let list = children.get(p);
      if (!list) children.set(p, (list = []));
      list.push(it);
    } else roots.push(it);
  }
  const out: Nested<T>[] = [];
  const placed = new Set<string>();
  const walk = (it: T, depth: number): void => {
    const key = keyOf(it);
    if (placed.has(key)) return;
    placed.add(key);
    const kids = children.get(key) ?? [];
    const open = kids.length > 0 && isOpen(key);
    out.push({ item: it, depth: Math.min(depth, MAX_DEPTH), hasChildren: kids.length > 0, open });
    if (open) for (const k of kids) walk(k, depth + 1);
    // Closed: the sub-items are hidden, and so are theirs.
    else for (const k of kids) hide(k);
  };
  const hide = (it: T): void => {
    const key = keyOf(it);
    if (placed.has(key)) return;
    placed.add(key);
    for (const k of children.get(key) ?? []) hide(k);
  };
  for (const r of roots) walk(r, 0);
  // Rows only reachable through a cycle: shown at the top level, so none is lost.
  for (const it of items) if (!placed.has(keyOf(it))) walk(it, 0);
  return out;
}

/**
 * Every row under `root` through `parentOf` (children, theirs…), loops cut: a row's parent picker leaves them
 * out, so no pick makes a cycle (review 4, NEW-8).
 */
export function descendantsOf<K>(root: K, parents: ReadonlyMap<K, K | null>): Set<K> {
  const children = new Map<K, K[]>();
  for (const [child, parent] of parents) {
    if (parent === null || parent === child) continue;
    let list = children.get(parent);
    if (!list) children.set(parent, (list = []));
    list.push(child);
  }
  const out = new Set<K>();
  const stack = [...(children.get(root) ?? [])];
  while (stack.length) {
    const k = stack.pop()!;
    if (k === root || out.has(k)) continue;
    out.add(k);
    stack.push(...(children.get(k) ?? []));
  }
  return out;
}

//                                                                                              
//                                                                                                              
//                                                                                                                      
//                                                                                                                  
//                                                                                                 

export type SubitemsShow = 'nested' | 'flat' | 'off';
export type SubitemsInclude = 'parents' | 'all' | 'subs';
export interface SubitemsMode {
  show: SubitemsShow;
  include: SubitemsInclude;
}

export const SUBITEMS_SHOW: readonly SubitemsShow[] = ['nested', 'flat', 'off'];
export const SUBITEMS_INCLUDE: readonly SubitemsInclude[] = ['parents', 'all', 'subs'];

/**
 * The default: nested, parents and sub-items — every row the filter takes is shown, as before the setting; the owner
 * picks «Parents only» where sub-items would litter the list (C08).
 */
export const DEFAULT_SUBITEMS: SubitemsMode = { show: 'nested', include: 'all' };

/** The mode as stored in `base.json` (`subitemsShow`, `subitemsInclude`); anything else reads as the default. */
export function subitemsMode(show: unknown, include: unknown): SubitemsMode {
  return {
    show: (SUBITEMS_SHOW as readonly unknown[]).includes(show)
      ? (show as SubitemsShow)
      : DEFAULT_SUBITEMS.show,
    include: (SUBITEMS_INCLUDE as readonly unknown[]).includes(include)
      ? (include as SubitemsInclude)
      : DEFAULT_SUBITEMS.include,
  };
}

export interface Arranged<T> extends Nested<T> {
  /** Shown only to put the rows the filter takes in their place: drawn grey. */
  context: boolean;
  /** Number of direct sub-items. In a nested view, these are the children of this visible branch. */
  count: number;
  /** The direct children counted on this branch, including while the branch is collapsed. */
  children?: readonly T[];
  /** A flat list or off: no arrow, no indent. */
  flat: boolean;
}

export interface ArrangeOpts<T> {
  keyOf: (item: T) => string;
  /** The parent of any row of the base, the filter's or not; `null` — none. */
  parentOf: (item: T) => T | null;
  /** Every sub-item of a row, the filter's or not, in their order. */
  childrenOf: (item: T) => T[];
  isOpen: (key: string) => boolean;
  /** An explicit local decision takes precedence over a contextual ancestor's initial open state. */
  explicitOpen?: (key: string) => boolean | undefined;
  mode: SubitemsMode;
}

/** The rows a flat list keeps, by «Filter applies to»: parents only — rows without a parent; sub-items only — with one. */
export function flatRows<T>(
  items: readonly T[],
  parentOf: (item: T) => T | null,
  include: SubitemsInclude,
): T[] {
  if (include === 'all') return [...items];
  return items.filter((it) => (parentOf(it) === null) === (include === 'parents'));
}

/**
 * The rows of a table or list with sub-items, in the view's order, as the mode says. `items` — the rows the view's
 * filter takes, sorted. Nested: a parent where the view puts it, its sub-items after it; a grey parent stands where
 * its first shown sub-item would. Flat: the rows as they are (`flatRows` has filtered them), each with its number of
 * sub-items. Off: the rows as they are.
 */
export function arrange<T>(items: readonly T[], o: ArrangeOpts<T>): Arranged<T>[] {
  const { keyOf, parentOf, childrenOf, mode } = o;
  if (mode.show !== 'nested')
    return items.map((item) => ({
      item,
      depth: 0,
      hasChildren: false,
      open: false,
      context: false,
      count: mode.show === 'flat' ? childrenOf(item).length : 0,
      flat: true,
    }));
  const pos = new Map<string, number>();
  items.forEach((it, i) => pos.set(keyOf(it), i));
  /** The rows shown, by key: the filter's own, and the grey ones. Insertion order breaks ties of order. */
  const shown = new Map<string, { item: T; context: boolean; seq: number }>();
  const put = (item: T, context: boolean): boolean => {
    const k = keyOf(item);
    if (shown.has(k)) return false;
    shown.set(k, { item, context, seq: shown.size });
    return true;
  };
  /** Ancestors of a row up to the top, grey; a cycle or a row already shown stops the walk. */
  const ancestors = (it: T): void => {
    const seen = new Set<string>([keyOf(it)]);
    for (let p = parentOf(it); p && !seen.has(keyOf(p)); p = parentOf(p)) {
      seen.add(keyOf(p));
      if (!put(p, true)) break;
    }
  };
  if (mode.include === 'all') {
    for (const it of items) put(it, false);
    for (const it of items) ancestors(it);
  } else if (mode.include === 'subs') {
    const subs = items.filter((it) => parentOf(it) !== null);
    for (const it of subs) put(it, false);
    for (const it of subs) ancestors(it);
  } else {
    // Parents only: each parent the filter takes with every sub-item under it; the filter's own are not grey.
    const stack = items.filter((it) => parentOf(it) === null).reverse();
    for (const r of stack) put(r, false);
    while (stack.length) {
      const it = stack.pop()!;
      for (const c of childrenOf(it)) if (put(c, !pos.has(keyOf(c)))) stack.push(c);
    }
  }
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const [k, s] of shown) {
    const p = parentOf(s.item);
    const pk = p ? keyOf(p) : null;
    if (pk && pk !== k && shown.has(pk)) {
      let list = children.get(pk);
      if (!list) children.set(pk, (list = []));
      list.push(k);
    } else roots.push(k);
  }
  // A row's place: the view's for its own rows; a grey row's — that of its first shown sub-item.
  const rank = new Map<string, number>();
  const rankOf = (k: string, guard: Set<string>): number => {
    const known = rank.get(k);
    if (known !== undefined) return known;
    let r = pos.has(k) && !shown.get(k)!.context ? pos.get(k)! : Infinity;
    if (r === Infinity && !guard.has(k)) {
      guard.add(k);
      for (const c of children.get(k) ?? []) r = Math.min(r, rankOf(c, guard));
    }
    rank.set(k, r);
    return r;
  };
  const order = (keys: string[]): string[] =>
    keys
      .map((k) => ({ k, r: rankOf(k, new Set()), s: shown.get(k)!.seq }))
      .sort((a, b) => a.r - b.r || a.s - b.s)
      .map((x) => x.k);
  const out: Arranged<T>[] = [];
  const placed = new Set<string>();
  const hide = (k: string): void => {
    if (placed.has(k)) return;
    placed.add(k);
    for (const c of children.get(k) ?? []) hide(c);
  };
  const walk = (k: string, depth: number): void => {
    if (placed.has(k)) return;
    placed.add(k);
    const s = shown.get(k)!;
    const kids = order(children.get(k) ?? []);
    // A grey ancestor starts open to reveal matches; a real local close takes priority over that initial state.
    const open =
      kids.length > 0 && (o.explicitOpen?.(k) ?? ((s.context && mode.include !== 'parents') || o.isOpen(k)));
    out.push({
      item: s.item,
      depth: Math.min(depth, MAX_DEPTH),
      hasChildren: kids.length > 0,
      open,
      context: s.context,
      count: kids.length,
      ...(kids.length ? { children: kids.map((key) => shown.get(key)!.item) } : {}),
      flat: false,
    });
    if (open) for (const c of kids) walk(c, depth + 1);
    else for (const c of kids) hide(c);
  };
  for (const r of order(roots)) walk(r, 0);
  // Rows only reachable through a cycle: at the top level, so none is lost.
  for (const k of order([...shown.keys()].filter((k) => !placed.has(k)))) walk(k, 0);
  return out;
}

/** A row of the arranged list, or the «New sub-item» line that ends an open parent's sub-items (E3, C88). */
export type ArrangedLine<T> = { kind: 'row'; n: Arranged<T> } | { kind: 'add'; parent: T; depth: number };

/** The arranged rows with a «New sub-item» line after the last sub-item of each open parent, at its sub-items' depth. */
export function withAddLines<T>(rows: readonly Arranged<T>[]): ArrangedLine<T>[] {
  const out: ArrangedLine<T>[] = [];
  const open: Arranged<T>[] = [];
  const close = (depth: number): void => {
    while (open.length && open[open.length - 1]!.depth >= depth) {
      const p = open.pop()!;
      out.push({ kind: 'add', parent: p.item, depth: Math.min(p.depth + 1, MAX_DEPTH) });
    }
  };
  for (const n of rows) {
    close(n.depth);
    out.push({ kind: 'row', n });
    if (n.open && !n.flat) open.push(n);
  }
  close(0);
  return out;
}

/**
 * The values a new sub-item gets, made under `parent` in a group (E3; manager's decision 30.10): the parent's values of
 * the view's group properties, then the group's own values — except a date: a group of dates means something relative
 * («Overdue», «Today»…), its value only stands for it, so the sub-item takes the parent's date when the parent has one.
 * `isDate(key)` — whether the note property `key` is a date.
 */
export function subitemValues(
  groupValues: Readonly<Record<string, unknown>>,
  parentValues: Readonly<Record<string, unknown>>,
  isDate: (key: string) => boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...parentValues };
  const has = (v: unknown) => v !== undefined && v !== null && v !== '';
  for (const [key, value] of Object.entries(groupValues))
    if (!(isDate(key) && has(parentValues[key]))) out[key] = value;
  return out;
}
