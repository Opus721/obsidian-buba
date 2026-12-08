// The views of a `.base` file, addressed by place, never by name (review 2A, N3): two views may share a name —
// Obsidian's own view menu, a hand edit or a Sync merge of two devices' files allow it — and an action on one
// of them must never touch the other. A place is checked against the name seen when the action began: a file
// changed meanwhile (a view added or moved elsewhere) leaves the views as they are rather than hit another one.

/** A view of the list: its place and the name it had when the action began. */
export interface ViewAt {
  index: number;
  name: string;
}

type View = Record<string, unknown>;

/** The place of `at` if the view there still has its name, else -1. */
export function viewPlace(views: readonly View[], at: ViewAt): number {
  return views[at.index]?.name === at.name ? at.index : -1;
}

/** The view at `at` renamed to `to`; no other view changes. */
export function renamedView(views: readonly View[], at: ViewAt, to: string): View[] {
  const i = viewPlace(views, at);
  return views.map((v, k) => (k === i ? { ...v, name: to } : v));
}

/** A copy of the view at `at`, with all its settings, right after it under `copyName`. */
export function duplicatedView(views: readonly View[], at: ViewAt, copyName: string): View[] {
  const i = viewPlace(views, at);
  if (i < 0) return [...views];
  const copy = structuredClone({ ...views[i]!, name: copyName });
  return [...views.slice(0, i + 1), copy, ...views.slice(i + 1)];
}

/** Without the view at `at`; the last view is never deleted. */
export function withoutView(views: readonly View[], at: ViewAt): View[] {
  const i = viewPlace(views, at);
  if (i < 0 || views.length < 2) return [...views];
  return views.filter((_, k) => k !== i);
}

/** The view at `at` moved to place `to` among the others. */
export function movedView(views: readonly View[], at: ViewAt, to: number): View[] {
  const i = viewPlace(views, at);
  const out = [...views];
  if (i < 0) return out;
  const [v] = out.splice(i, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, v!);
  return out;
}

/**
 * The place of the view Obsidian shows for `current`: Bases select a view by name and take the first one of
 * that name (`query.getViewConfig`), so a later view of the same name is never the one shown.
 */
export function shownPlace(names: readonly string[], current: string): number {
  const i = names.indexOf(current);
  return i < 0 ? 0 : i;
}

/** The view at `index` can be shown by its name: no view before it has the same name. */
export function reachable(names: readonly string[], index: number): boolean {
  return names.indexOf(names[index]!) === index;
}
