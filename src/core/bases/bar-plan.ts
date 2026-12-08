//                                                                                                                 
//                                                                                                                   
//                                                                                               
//
// 0. Everything.
// 1. «Results» and the sort and filter shortcuts go; «View settings» becomes a circle — the door:
//    its menu has filter, sort, group and property visibility first, as on a phone, and «Results» under «Actions».
// 2. The tabs leave the active view alone, its name cut with «…», and «⌄» — every view, «Manage view», «New view». The
//    base's icon and lock, «+ view», «⋯», quick add and templates go; «⋯» and «Create» wait in the door too.
// 3. The active view is a circle with its layout's icon, its name in the tooltip.
// 4. «⌄» goes too: the active view's circle opens its menu — every view, «Manage view», «New view». Only a header
//    narrower than any pane's — a base embedded in a narrow note, whose bar loses the header's end padding to the
//    embed's own button — comes to it: there stage 3 put «⌄» under «View settings» (live pass 15.11).
//
// The current view, search, «View settings» and «+ row» are always shown. A part that goes, goes whole: no button is
// cut, squeezed or scrolled out of the bar. No `obsidian` import: the widths come measured from the page (view.ts
// `#measureBar`), once per change of what the bar holds, not on every redraw.

export type BarFit = 0 | 1 | 2 | 3 | 4;
export const BAR_FITS: readonly BarFit[] = [0, 1, 2, 3, 4];

/** Spare room a fuller stage needs before the bar widens back to it, px: a pane dragged by fractions of a pixel round
 * a stage's edge never flips the bar to and fro. Narrowing is at once. */
export const BAR_SLACK = 16;

/** Least room of the active view's name at stage 2, px: a few letters and «…». A shorter name keeps its own. */
export const NAME_MIN = 40;

/**
 * The bar's parts as drawn at stage 0, px. A part's width includes the gap before it (the margin it stands off its
 * neighbour by); 0 — not shown (a lock hides it, the module does not offer it).
 */
export interface BarMeasure {
  /*                                                                         */
  circle: number;
  /** Gap inside a group (between tabs, before «⌄»). */
  gap: number;
  /** Gap between groups. */
  pair: number;
  /** The base's icon and lock before the tabs, their gaps included. */
  lead: number;
  /** The active tab less its name: icon, padding, the lock of a locked view. */
  tabChrome: number;
  /** The active view's whole name. */
  name: number;
  /** Number of views: «⌄» is needed beside the tabs only with two and more. */
  views: number;
  /** «+ view»; 0 under a structure lock. */
  addView: number;
  results: number;
  /** Sort and filter together; 0 in a locked view. */
  segments: number;
  /** «View settings» as stage 0 draws it (a segment, or a circle in a locked view); 0 under a structure lock. */
  settings: number;
  search: number;
  /** «⋯». */
  more: number;
  /** «Create» whole: «+», quick add, templates. */
  create: number;
  /** «Create» with «+» alone. */
  plus: number;
  /** What else the bar shows (Obsidian's own new items): kept at every stage. */
  other: number;
}

/** Width each stage needs, px, stage 0 first; never more at a later stage than at the one before. */
export function barNeeds(m: BarMeasure): [number, number, number, number, number] {
  const more = m.views > 1 ? m.circle + (m.addView ? m.pair : 0) : 0;
  // The strip's gap before its end, and the end's own padding while it sticks to the strip's edge (stages 0 and 1); the
  // strip keeps `pair` before the next group to call a tab whole (view.ts `#checkTabs` — its «cramped» test).
  const tabs = m.lead + m.tabChrome + m.name + 2 * m.gap + more + m.addView + m.pair;
  const view = m.tabChrome + Math.min(m.name, NAME_MIN) + m.gap + m.circle;
  const circle = m.circle + m.gap + m.circle;
  const door = m.pair + m.circle;
  const right0 = m.results + m.segments + m.settings + m.search + m.more + m.create + m.other;
  const right1 = door + m.search + m.more + m.create + m.other;
  const right2 = door + m.search + m.plus + m.other;
  const needs: [number, number, number, number, number] = [
    tabs + right0,
    tabs + right1,
    view + right2,
    circle + right2,
    m.circle + right2,
  ];
  for (let s = 1; s < needs.length; s++) needs[s] = Math.min(needs[s]!, needs[s - 1]!);
  return needs;
}

/**
 * The stage for `room` px of the bar: the fullest that fits, stage 4 when none does. `was` — the stage shown: a
 * narrower bar takes a later stage at once, a wider one goes back only with `BAR_SLACK` to spare.
 */
export function planBar(room: number, needs: readonly number[], was: BarFit | null = null): BarFit {
  let fit: BarFit = 4;
  for (const s of BAR_FITS)
    if (needs[s]! <= room) {
      fit = s;
      break;
    }
  if (was === null || fit >= was) return fit;
  for (let s = fit; s < was; s++) if (needs[s]! + BAR_SLACK <= room) return s;
  return was;
}

/** What the bar can do; a part that goes at some stage is reached from the door or «⌄». */
export type BarAction =
  | 'view'
  | 'otherViews'
  | 'addView'
  | 'baseIcon'
  | 'baseLock'
  | 'results'
  | 'sort'
  | 'filter'
  | 'settings'
  | 'search'
  | 'more'
  | 'newRow'
  | 'quickAdd'
  | 'templates';

export interface BarState {
  /** The view's own lock (`locked: true`): sort and filter are not shown. */
  viewLocked: boolean;
  /** The view cannot be written (a structure lock, a base of a newer Buba): no settings, no «+ view». */
  structure: boolean;
  /** Rows cannot be written: no creation. */
  baseLocked: boolean;
  /** A base of a newer Buba: its lock says why and does not open. */
  newer: boolean;
  /** The module offers quick add, row templates; Obsidian shows «Results» here. */
  quickAdd: boolean;
  templates: boolean;
  results: boolean;
}

/** The parts that go, by the first stage they are gone at. */
const GONE_AT: Partial<Record<BarAction, BarFit>> = {
  results: 1,
  sort: 1,
  filter: 1,
  otherViews: 2,
  addView: 2,
  baseIcon: 2,
  baseLock: 2,
  more: 2,
  quickAdd: 2,
  templates: 2,
};

/** What the bar does at stage 0, its locks as they are: each one a button. */
export function barActions(s: BarState): Set<BarAction> {
  const all = new Set<BarAction>(['view', 'otherViews', 'search', 'more', 'newRow']);
  if (s.results) all.add('results');
  // A newer base's lock only says why; under a structure lock the base's icon does not open.
  if (!s.newer) all.add('baseLock');
  if (!s.viewLocked && !s.structure) for (const a of ['sort', 'filter'] as const) all.add(a);
  if (!s.structure) {
    all.add('settings');
    all.add('addView');
    all.add('baseIcon');
  }
  if (!s.baseLocked) {
    if (s.quickAdd) all.add('quickAdd');
    if (s.templates) all.add('templates');
  }
  return all;
}

/** The buttons shown at `fit`. The door is shown from stage 1 under a structure lock too: «Results» lives there. */
export function barShown(fit: BarFit, s: BarState): Set<BarAction> {
  const shown = new Set([...barActions(s)].filter((a) => (GONE_AT[a] ?? BAR_FITS.length) > fit));
  if (fit >= 1) shown.add('settings');
  return shown;
}

/**
 * Where what `fit` hides waits: `door` — the menu of «View settings»; `views` — the menu of «⌄» (every view, «New
 * view», «Manage view» with both locks). Under a structure lock the door holds only what may be done: «Results», «⋯»,
 * creation and, from stage 2, the base's lock (it may still be opened).
 */
export function barFolded(fit: BarFit, s: BarState): { door: Set<BarAction>; views: Set<BarAction> } {
  const door = new Set<BarAction>();
  const views = new Set<BarAction>();
  if (fit < 1) return { door, views };
  const offered = barActions(s);
  // Its own rows: sort and filter, and the base's icon among the base's settings.
  for (const a of ['sort', 'filter', 'baseIcon'] as const) if (offered.has(a)) door.add(a);
  if (offered.has('results')) door.add('results');
  if (fit >= 2) {
    door.add('more');
    if (offered.has('quickAdd')) door.add('quickAdd');
    if (offered.has('templates')) door.add('templates');
    views.add('otherViews');
    if (!s.structure) {
      views.add('addView');
      views.add('baseLock');
    } else if (!s.newer) door.add('baseLock');
  }
  return { door, views };
}
