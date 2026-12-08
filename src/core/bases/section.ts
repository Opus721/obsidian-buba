//                                                                                                             
// names its parent in its frontmatter, a base in `base.json`. Only a page can hold items. The order of the
// children of each parent is a list of ids in `__buba-data/pages/order/<parent>.json`; Sync keeps the last write
// of such a file, so the order is a wish, never the list of items: an item the order does not name (made on
// another device, its order not yet arrived) goes to the end, by creation time; an id the order names that is
// not a child there is skipped. A parent that is missing, not a page, or a loop puts the item at the top: no
// item is ever lost from the tree.
import type { SectionEntry } from './pages.ts';

export interface SectionNode {
  entry: SectionEntry;
  /** The parent the tree puts it in (`null`: the top), which can differ from the written one. */
  parent: string | null;
  children: SectionNode[];
}

/** Order lists by parent key: `null` is the top. */
export type Orders = ReadonlyMap<string | null, readonly string[]>;

/** The parent each item is shown in: written parents that exist and are pages, loops cut at their oldest id. */
export function effectiveParents(entries: readonly SectionEntry[]): Map<string, string | null> {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const parent = new Map<string, string | null>();
  for (const e of entries) {
    const p = e.parent && e.parent !== e.id ? byId.get(e.parent) : undefined;
    parent.set(e.id, p && p.kind === 'page' ? p.id : null);
  }
  // A loop (A in B, B in A) has no way to the top: its smallest id goes to the top, the same on every device.
  for (const e of entries) {
    const seen: string[] = [];
    let at: string | null = e.id;
    while (at !== null && !seen.includes(at)) {
      seen.push(at);
      at = parent.get(at) ?? null;
    }
    if (at === null) continue;
    const loop = seen.slice(seen.indexOf(at));
    const cut = [...loop].sort()[0]!;
    parent.set(cut, null);
  }
  return parent;
}

/** Items without a place in the order: oldest first, then by title, then by id. */
function unordered(a: SectionEntry, b: SectionEntry): number {
  const ta = a.created ?? Number.MAX_SAFE_INTEGER;
  const tb = b.created ?? Number.MAX_SAFE_INTEGER;
  if (ta !== tb) return ta - tb;
  return a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** `children` in the order of `order`: named ones first as named, then the rest (see `unordered`). */
export function orderChildren<T extends { entry: SectionEntry }>(
  children: readonly T[],
  order: readonly string[] | undefined,
): T[] {
  const place = new Map<string, number>();
  (order ?? []).forEach((id, at) => {
    if (!place.has(id)) place.set(id, at);
  });
  const named = children.filter((c) => place.has(c.entry.id));
  const rest = children.filter((c) => !place.has(c.entry.id));
  named.sort((a, b) => place.get(a.entry.id)! - place.get(b.entry.id)!);
  rest.sort((a, b) => unordered(a.entry, b.entry));
  return [...named, ...rest];
}

/** The section's tree: top items, each with its children, in their order. */
export function buildSection(entries: readonly SectionEntry[], orders: Orders): SectionNode[] {
  const parents = effectiveParents(entries);
  const nodes = new Map<string, SectionNode>();
  for (const entry of entries)
    nodes.set(entry.id, { entry, parent: parents.get(entry.id) ?? null, children: [] });
  const top: SectionNode[] = [];
  for (const node of nodes.values()) {
    if (node.parent === null) top.push(node);
    else nodes.get(node.parent)!.children.push(node);
  }
  const sort = (list: SectionNode[], parent: string | null): SectionNode[] => {
    const sorted = orderChildren(list, orders.get(parent));
    for (const n of sorted) n.children = sort(n.children, n.entry.id);
    return sorted;
  };
  return sort(top, null);
}

/** Every node of the tree, parents before children, in display order. */
export function flatten(nodes: readonly SectionNode[]): SectionNode[] {
  const out: SectionNode[] = [];
  const walk = (list: readonly SectionNode[]) => {
    for (const n of list) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

/** A node and everything under it. */
export function subtree(node: SectionNode): SectionNode[] {
  return flatten([node]);
}

/** The node with `id`, or `null`. */
export function findNode(nodes: readonly SectionNode[], id: string): SectionNode | null {
  return flatten(nodes).find((n) => n.entry.id === id) ?? null;
}

/** Whether `id` is `ancestor` or lies anywhere under it. */
export function isInside(nodes: readonly SectionNode[], id: string, ancestor: string): boolean {
  const node = findNode(nodes, ancestor);
  return !!node && subtree(node).some((n) => n.entry.id === id);
}

/** Where a dragged item goes: into a page (as its last child), or before or after an item. */
export type Drop =
  { kind: 'inside'; target: string } | { kind: 'before'; target: string } | { kind: 'after'; target: string };

/** A move: the item's new parent, and the new order lists to write (the old and the new parent). */
export interface Move {
  id: string;
  parent: string | null;
  /** Order lists to write, by parent key (`null`: the top). */
  orders: Map<string | null, string[]>;
}

/**
 * A move of `id` by `drop`, or `null` when it is not possible: into itself or its own child, into a base, or
 * where it already is. The new lists hold the shown order (the written one with unknown items in place), so a
 * written list always names every child it orders.
 */
export function planMove(nodes: readonly SectionNode[], id: string, drop: Drop): Move | null {
  const node = findNode(nodes, id);
  const target = findNode(nodes, drop.target);
  if (!node || !target || drop.target === id) return null;
  if (isInside(nodes, drop.target, id)) return null;
  let parent: string | null;
  let siblings: readonly SectionNode[];
  if (drop.kind === 'inside') {
    if (target.entry.kind !== 'page') return null;
    parent = target.entry.id;
    siblings = target.children;
  } else {
    parent = target.parent;
    siblings = parent === null ? nodes : (findNode(nodes, parent)?.children ?? []);
  }
  const list = siblings.map((n) => n.entry.id).filter((x) => x !== id);
  let at = list.length;
  if (drop.kind !== 'inside') {
    at = list.indexOf(drop.target);
    if (drop.kind === 'after') at += 1;
  }
  list.splice(at, 0, id);
  const orders = new Map<string | null, string[]>([[parent, list]]);
  if (node.parent !== parent) {
    const old = node.parent === null ? nodes : (findNode(nodes, node.parent)?.children ?? []);
    orders.set(
      node.parent,
      old.map((n) => n.entry.id).filter((x) => x !== id),
    );
  } else {
    const before = siblings.map((n) => n.entry.id);
    if (before.length === list.length && before.every((x, i) => x === list[i])) return null;
  }
  return { id, parent, orders };
}

/** An order file's JSON to a list of ids: an array of strings, or `{ order: [...] }`; anything else is empty. */
export function parseOrder(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { order?: unknown }).order)
      ? (raw as { order: unknown[] }).order
      : [];
  const out: string[] = [];
  for (const x of list) if (typeof x === 'string' && x && !out.includes(x)) out.push(x);
  return out;
}

export const orderJson = (ids: readonly string[]): string => `${JSON.stringify({ order: ids }, null, 2)}\n`;
