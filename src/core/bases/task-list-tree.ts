import { arrange, flatRows, nest, type SubitemsMode } from './subitems.ts';

/** Organize only eligible rows. A matching branch travels with its root across groups and keeps each
 * copy of a multi-value group. A parent missing from the projection is never pulled into My Tasks. */
export function taskListTree<T>(
  sections: readonly T[][],
  key: (row: T) => string,
  parent: (row: T) => string | null,
  mode: SubitemsMode,
  open: (path: string) => boolean,
) {
  const rows = new Map<string, T>();
  for (const section of sections) for (const row of section) rows.set(key(row), row);
  const parents = new Map<string, string | null>();
  const children = new Map<string, T[]>();
  for (const [path, row] of rows) {
    const p = parent(row);
    parents.set(path, p);
    if (!p || p === path || !rows.has(p)) continue;
    let list = children.get(p);
    if (!list) children.set(p, (list = []));
    list.push(row);
  }
  const parentPath = (row: T) => parents.get(key(row)) ?? null;
  const parentRow = (row: T) => rows.get(parentPath(row) ?? '') ?? null;
  const childRows = (row: T) => children.get(key(row)) ?? [];
  let groups = [...sections];
  if (mode.show === 'nested') {
    const branches = new Map<string, T[]>();
    let branch: T[] = [];
    for (const n of nest([...rows.values()], key, parentPath, () => true)) {
      if (!n.depth) branches.set(key(n.item), (branch = []));
      branch.push(n.item);
    }
    groups = groups.map((section) =>
      section.flatMap((row) => {
        const branch = branches.get(key(row));
        if (!branch) return [];
        if (mode.include === 'parents' && parentPath(row)) return [];
        if (mode.include === 'subs' && !branch.some((e) => parentPath(e))) return [];
        return branch;
      }),
    );
  } else if (mode.show === 'flat') {
    groups = groups.map((section) =>
      flatRows(section, (row) => (parentPath(row) ? row : null), mode.include),
    );
  }
  return {
    groups,
    arrange: (section: T[]) =>
      arrange(
        mode.show === 'nested' && mode.include === 'subs'
          ? section.filter((row) => parentPath(row))
          : section,
        {
          keyOf: key,
          parentOf: parentRow,
          childrenOf: childRows,
          isOpen: open,
          // An orphan whose parent is outside the query still matches "sub-items only".
          // The ordinary arrangement supplies any ancestors present among the eligible rows.
          mode: mode.show === 'nested' && mode.include === 'subs' ? { ...mode, include: 'all' } : mode,
        },
      ),
  };
}
