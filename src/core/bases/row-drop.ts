// List rows dropped in a view (G30b — a finger on a phone; a mouse by the row's grip): what the drop changes — the
// group the rows move into and their place in the manual order — decided from plain data, as a mouse's drop of a card
// on a board (`dropAt`). Groups are named by the drawn copy, not by the row: a row with several values (options,
// relations) is drawn once in each of their groups, and the copy carried says which value it leaves (review of B3,
// S1). The view writes the plan as one step of undo (row-select.ts `RowsController`).
import { READ_ONLY_TYPES, type FieldType } from './fields.ts';
import { OTHER_GROUP } from './groups.ts';
import { dropAt, placeRows, type Ranked } from './rank.ts';

/**
 * Where rows were dropped: before or after a row of the view — `group`, the group that copy of it is drawn in — or at
 * the end of a group (over its header, its «New» line). A group is `null` when the view is not grouped: the end of a
 * group is then the end of the view's one list, its trailing «New».
 */
export type RowDropAt =
  | { kind: 'row'; path: string; group: string | null; after: boolean }
  | { kind: 'group'; group: string | null };

export interface RowDropInput {
  /** The rows as shown, in order, with their keys in the manual order (a row of several groups is in it once each). */
  order: readonly Ranked[];
  /** The rows dropped: the one carried first, then the other chosen ones. */
  moved: readonly string[];
  /** The group of the copy carried; `null` — the view is not grouped. */
  from: string | null;
  at: RowDropAt;
  /** A group's rows, in order — a folded group's too. */
  groupRows(group: string): readonly Ranked[];
  /** The group takes no row from another: «Others», a group of many values, a property no one writes. */
  closed?(group: string): boolean;
  /** The view has no sort: the drop sets the rows' place. */
  manual: boolean;
}

export interface RowDropPlan {
  /** The group the rows move into; `null` — they stay in their own. */
  into: string | null;
  /** New keys of the manual order, by path; empty — the order stays. */
  keys: [string, string][];
  /** What the drop tells: a sorted view sets the rows' place itself. */
  notice: 'sortedNoReorder' | 'sortedGroupOnly' | null;
}

const NOTHING: RowDropPlan = { into: null, keys: [], notice: null };

/**
 * A group no row may be dropped into from another, as on the board: «Others», a group of many values (a text by its
 * first letter) — no one value to give — and a property no one writes (a rollup, a formula, a file's own): the drop
 * would write nothing and say that it moved the row (review of B3, M1). `type` — the group property's.
 */
export function closedGroup(g: { key: string; fixed?: boolean }, type: FieldType): boolean {
  return g.key === OTHER_GROUP || !!g.fixed || READ_ONLY_TYPES.includes(type);
}

export function planRowDrop(input: RowDropInput): RowDropPlan {
  const { at, from } = input;
  const moved = [...new Set(input.moved)];
  const me = moved[0];
  if (me === undefined) return NOTHING;
  const to = at.group;
  // Onto its own copy: nothing. Onto its copy in another group it goes there, as onto any row of that group.
  const ontoSelf = at.kind === 'row' && moved.length === 1 && at.path === me;
  if (ontoSelf && to === from) return NOTHING;
  // A group of many values, «Others», a rollup: a row dropped there would have no one value to take, as on the board.
  if (to !== null && to !== from && input.closed?.(to)) return NOTHING;
  const into = to !== null && to !== from ? to : null;
  if (!input.manual) return { into, keys: [], notice: into ? 'sortedGroupOnly' : 'sortedNoReorder' };
  if (ontoSelf) return { into, keys: [], notice: null };
  // Their place among the rows of the group they go to (all the view's rows when not grouped), as a card in a column.
  const rows = once(to !== null ? input.groupRows(to) : input.order);
  if (moved.length === 1) {
    let before: string | null = null;
    if (at.kind === 'row') {
      const i = rows.findIndex((r) => r.path === at.path);
      before = i < 0 ? null : at.after ? (rows[i + 1]?.path ?? null) : at.path;
    }
    // The row dragged is drawn, so it is in the order.
    const row = input.order.find((r) => r.path === me) ?? { path: me, key: me };
    const keys = dropAt(rows, row, before);
    return { into, keys: keys ? [...keys] : [], notice: null };
  }
  // Several rows: those from elsewhere join the group's end first, then all go to the place, in their own order.
  const list = [...rows];
  for (const p of moved)
    if (!list.some((r) => r.path === p))
      list.push(input.order.find((r) => r.path === p) ?? { path: p, key: p });
  let index = list.length;
  if (at.kind === 'row') {
    const i = list.findIndex((r) => r.path === at.path);
    if (i >= 0) index = at.after ? i + 1 : i;
  }
  return { into, keys: [...placeRows(list, moved, index)], notice: null };
}

/** Each row once, at its first place. */
function once(rows: readonly Ranked[]): Ranked[] {
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.path) && !!seen.add(r.path));
}
