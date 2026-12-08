//                                                                                                               
//                                                                                                                 
//                                                                                                             
//                                                                                                                
//                                                                                                              
//                                                                                                              
//                                                                                                                
//                                                                                                         
//                                                                                                          
//                                                                                                            
//                                                                                                         
import { relatedToThis } from './filters.ts';
import { noteKey, type FieldSchema } from './fields.ts';
import { basePaths, rowsFilter } from './paths.ts';

/* 
                                                                                                                     
                                                                         
 */
export const OPEN_MODES = ['center', 'page'] as const;
export type OpenMode = (typeof OPEN_MODES)[number];

export const STRUCTURES = ['simple', 'tabbed'] as const;
export type PageStructure = (typeof STRUCTURES)[number];

/** The page text. Always present, once; first unless moved. */
export interface ContentTab {
  id: 'content';
  kind: 'content';
}

/** A view of another base: its rows whose property `key` links to this page. */
export interface BaseTab {
  id: string;
  kind: 'base';
  /** Permanent id of the other base. */
  base: string;
  /** Frontmatter key in the other base's rows that links to this page (a relation to this base). */
  key: string;
  /** The tab's own name; absent — the other base's name at the time it is drawn. */
  name?: string;
}

export type PageTab = ContentTab | BaseTab;

export interface PropGroup {
  id: string;
  name: string;
  /** Bases property ids, in order. */
  props: string[];
  collapsed?: boolean;
}

/** Whether names of pinned properties are visible in a single row. Tooltips are available in either mode. */
export const PINNED_LABELS = ['shown', 'hidden'] as const;
export type PinnedLabels = (typeof PINNED_LABELS)[number];

export interface PageLayout {
  /** Properties pinned under the title, in order. */
  heading: string[];
  pinnedLayout: 'row' | 'wrap';
  /** Grouped or individual pinned labels in either layout. */
  pinnedTagDisplay: 'grouped' | 'individual';
  /*                                                                                             */
  labels: boolean;
  pinnedLabels: PinnedLabels;
  structure: PageStructure;
  tabs: PageTab[];
  /**
   * The block «Properties» (the properties not pinned) is collapsed on every page of the base (D3). A stored
   * `panel` of earlier builds (a right column) is dropped: there is no column any more.
   */
  propsCollapsed: boolean;
  /** The person's order of the properties in no group (dragged by their handle); the rest follow in base order. */
  order: string[];
  groups: PropGroup[];
  /** Properties the person hid from the page (service fields are hidden anyway). */
  hidden: string[];
  /** Buba comments on top of the page ("Page discussions"). */
  discussion: boolean;
  /*                                                                                                             */
  history: boolean;
  /*                                                                                           */
  propIcons: boolean;
  fullWidth: boolean;
  /** How a row opened from a link (not from a view) opens: the mode last chosen in a view of this base. */
  openIn: OpenMode;
}

export const TABS_MAX = 20;
export const GROUPS_MAX = 30;
const ID = /^[0-9a-z]{1,32}$/;
const CONTENT: ContentTab = { id: 'content', kind: 'content' };

export const DEFAULT_LAYOUT: Readonly<PageLayout> = {
  heading: [],
  pinnedLayout: 'row',
  pinnedTagDisplay: 'grouped',
  labels: true,
  pinnedLabels: 'shown',
  structure: 'simple',
  tabs: [CONTENT],
  propsCollapsed: false,
  order: [],
  groups: [],
  hidden: [],
  discussion: true,
  history: true,
  propIcons: false,
  fullWidth: false,
  openIn: 'center',
};

const strings = (v: unknown, max = 500): string[] =>
  Array.isArray(v)
    ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= max))]
    : [];

const text = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

function parseTab(raw: unknown): PageTab | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === 'content') return CONTENT;
  if (r.kind !== 'base') return null;
  if (typeof r.id !== 'string' || !ID.test(r.id) || r.id === 'content') return null;
  if (typeof r.base !== 'string' || !ID.test(r.base)) return null;
  const key = text(r.key, 200);
  if (!key) return null;
  const tab: BaseTab = { id: r.id, kind: 'base', base: r.base, key };
  const name = text(r.name, 100);
  if (name) tab.name = name;
  return tab;
}

function parseGroup(raw: unknown): PropGroup | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !ID.test(r.id)) return null;
  const group: PropGroup = { id: r.id, name: text(r.name, 100) ?? '', props: strings(r.props) };
  if (r.collapsed === true) group.collapsed = true;
  return group;
}

/** The page layout from `base.json`; absent or broken parts take the defaults. */
export function parseLayout(raw: unknown): PageLayout {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const tabs: PageTab[] = [];
  const seen = new Set<string>();
  for (const t of Array.isArray(r.tabs) ? r.tabs : []) {
    const tab = parseTab(t);
    if (!tab || seen.has(tab.id)) continue;
    seen.add(tab.id);
    tabs.push(tab);
    if (tabs.length >= TABS_MAX) break;
  }
  if (!seen.has('content')) tabs.unshift(CONTENT);
  const groups: PropGroup[] = [];
  const inGroup = new Set<string>();
  for (const g of Array.isArray(r.groups) ? r.groups : []) {
    const group = parseGroup(g);
    if (!group || groups.some((x) => x.id === group.id)) continue;
    // A property sits in one group only: the first that names it.
    group.props = group.props.filter((p) => !inGroup.has(p));
    group.props.forEach((p) => inGroup.add(p));
    groups.push(group);
    if (groups.length >= GROUPS_MAX) break;
  }
  const bool = (key: 'propsCollapsed' | 'discussion' | 'history' | 'propIcons' | 'fullWidth'): boolean => {
    const v = r[key];
    return typeof v === 'boolean' ? v : DEFAULT_LAYOUT[key];
  };
  // Older layouts tied wrapping to hidden captions, including hover and the original boolean setting.
  const labels =
    r.pinnedLabels === 'shown' ||
    (r.pinnedLabels !== 'hidden' && r.pinnedLabels !== 'hover' && r.labels !== false);
  const legacyPinnedLayout = labels ? 'row' : 'wrap';
  const pinnedLayout =
    r.pinnedLayout === 'row' || r.pinnedLayout === 'wrap' ? r.pinnedLayout : legacyPinnedLayout;
  return {
    heading: strings(r.heading),
    pinnedLayout,
    pinnedTagDisplay: r.pinnedTagDisplay === 'individual' ? 'individual' : DEFAULT_LAYOUT.pinnedTagDisplay,
    labels,
    pinnedLabels: labels ? 'shown' : 'hidden',
    structure: r.structure === 'tabbed' ? 'tabbed' : 'simple',
    tabs,
    propsCollapsed: bool('propsCollapsed'),
    order: strings(r.order),
    groups,
    hidden: strings(r.hidden),
    discussion: bool('discussion'),
    history: bool('history'),
    propIcons: bool('propIcons'),
    fullWidth: bool('fullWidth'),
    openIn: openModeOf(r.openIn) ?? 'center',
  };
}

/**
 * A stored place to open rows: `center` or `page`; the removed `side` (D2) is `center`; anything else `null`.
 */
export function openModeOf(v: unknown): OpenMode | null {
  if (v === 'side') return 'center';
  return (OPEN_MODES as readonly unknown[]).includes(v) ? (v as OpenMode) : null;
}

/** The layout as stored: only what differs from the defaults; the defaults alone are `null` (no key). */
export function layoutData(layout: PageLayout): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (layout.heading.length) out.heading = layout.heading;
  // An unmarked hidden-caption layout is legacy wrapping. Keep an explicit row even though it is the default.
  if (layout.pinnedLayout !== DEFAULT_LAYOUT.pinnedLayout || layout.pinnedLabels === 'hidden')
    out.pinnedLayout = layout.pinnedLayout;
  if (layout.pinnedTagDisplay !== DEFAULT_LAYOUT.pinnedTagDisplay)
    out.pinnedTagDisplay = layout.pinnedTagDisplay;
  // «labels» stays for earlier builds: they read «hidden» as their «off».
  if (layout.pinnedLabels === 'hidden') {
    out.labels = false;
    out.pinnedLabels = 'hidden';
  }
  if (layout.structure !== 'simple') out.structure = layout.structure;
  if (layout.tabs.length > 1 || layout.tabs[0]?.kind !== 'content')
    out.tabs = layout.tabs.map((t) => (t.kind === 'content' ? { kind: 'content' } : { ...t }));
  if (layout.propsCollapsed) out.propsCollapsed = true;
  if (layout.order.length) out.order = layout.order;
  if (layout.groups.length)
    out.groups = layout.groups.map((g) => ({
      id: g.id,
      name: g.name,
      props: g.props,
      ...(g.collapsed ? { collapsed: true } : {}),
    }));
  if (layout.hidden.length) out.hidden = layout.hidden;
  for (const key of ['discussion', 'history', 'propIcons', 'fullWidth'] as const)
    if (layout[key] !== DEFAULT_LAYOUT[key]) out[key] = layout[key];
  if (layout.openIn !== 'center') out.openIn = layout.openIn;
  return Object.keys(out).length ? out : null;
}

/** The layout with the pinned properties' labels in `mode`; `labels` follows (it is what earlier builds read). */
export function withPinnedLabels(layout: PageLayout, mode: PinnedLabels): PageLayout {
  return { ...layout, pinnedLabels: mode, labels: mode === 'shown' };
}

/** Where the properties of a page go: pinned under the title, then the groups of «Properties»; hidden nowhere. */
export interface PagePlacement {
  heading: string[];
  groups: { group: PropGroup | null; props: string[] }[];
}

/**
 * Places the page's properties (`props`: user properties in the base's order, service fields already left out):
 * pinned ones that exist, then each group's existing properties, then the rest in a group without a name.
 */
export function placeProps(layout: PageLayout, props: readonly string[]): PagePlacement {
  const exists = new Set(props);
  const hidden = new Set(layout.hidden);
  const heading = layout.heading.filter((p) => exists.has(p) && !hidden.has(p));
  const used = new Set(heading);
  const groups: PagePlacement['groups'] = [];
  for (const g of layout.groups) {
    const list = g.props.filter((p) => exists.has(p) && !hidden.has(p) && !used.has(p));
    list.forEach((p) => used.add(p));
    groups.push({ group: g, props: list });
  }
  const free = props.filter((p) => !used.has(p) && !hidden.has(p));
  // The person's order first (`order`), the rest after it in the base's order.
  const ordered = new Set(layout.order);
  const rest = [...layout.order.filter((p) => free.includes(p)), ...free.filter((p) => !ordered.has(p))];
  if (rest.length || !groups.length) groups.unshift({ group: null, props: rest });
  return { heading, groups };
}

/** Path of a tab's own `.base` file in this base's folder. */
export const tabPath = (baseId: string, tabId: string): string =>
  `${basePaths(baseId).dir}/tabs/${tabId}.base`;

/** The filter of a tab: the other base's rows whose `key` links to the page the tab is drawn on (`this`). */
export function tabFilters(tab: BaseTab): { and: string[] } {
  return { and: [rowsFilter(tab.base), relatedToThis(tab.key)] };
}

/**
 * The tab's `.base` file as first written: its filter and one view of Buba's type showing the title and the
 * other base's first properties. Later the person changes the view; only the filter is rewritten (`withTabFilters`).
 */
export function tabBaseYaml(
  tab: BaseTab,
  viewType: string,
  name: string,
  order: readonly string[],
): Record<string, unknown> {
  return {
    filters: tabFilters(tab),
    views: [{ type: viewType, name, order: ['title', ...order.filter((p) => p !== 'title').slice(0, 5)] }],
  };
}

/** A tab file read back: its views kept, its filter set again (the key or the base may have been changed). */
export function withTabFilters(yaml: Record<string, unknown>, tab: BaseTab): Record<string, unknown> {
  return { ...yaml, filters: tabFilters(tab) };
}

/** A relation that can become a tab: rows of `base` that link to this base through `key`. */
export interface TabOffer {
  base: string;
  key: string;
  /** The relation field in that base. */
  prop: string;
}

/**
 * Tabs to offer first: relations of other bases (and of this one) whose target is this base — their rows link
 * here. Fields come as `[baseId, fields]`; tabs already on the page are left out.
 */
export function tabOffers(
  thisBase: string,
  bases: readonly (readonly [string, readonly FieldSchema[]])[],
  existing: readonly PageTab[],
): TabOffer[] {
  const out: TabOffer[] = [];
  for (const [base, fields] of bases)
    for (const f of fields) {
      if (f.type !== 'relation' || f.reverseOf || f.target !== thisBase) continue;
      const key = noteKey(f.prop);
      if (!key) continue;
      if (existing.some((t) => t.kind === 'base' && t.base === base && t.key === key)) continue;
      out.push({ base, key, prop: f.prop });
    }
  return out;
}

/** Old tabs sometimes point at the computed side of a relation. Only the reciprocal field ID is evidence
 * of the stored side. Text and list properties are also valid intentional links. */
export function tabBinding(
  pageBase: string,
  tab: Pick<BaseTab, 'base' | 'key'>,
  fields: (base: string) => readonly FieldSchema[],
): 'valid' | 'manual' | TabOffer {
  const field = fields(tab.base).find((f) => noteKey(f.prop) === tab.key);
  if (!field) return 'manual';
  // A people field stores names, even when it allows several people. A tab would write row links there.
  if (field.type !== 'relation')
    return field.type === 'text' || (field.type === 'multi' && !field.people) ? 'valid' : 'manual';
  if (!field.reverseOf) return field.target === pageBase ? 'valid' : 'manual';
  if (tab.base !== pageBase || !field.target) return 'manual';
  const matches = fields(field.target).filter(
    (f) =>
      f.id === field.reverseOf &&
      f.type === 'relation' &&
      !f.reverseOf &&
      f.target === pageBase &&
      noteKey(f.prop),
  );
  if (matches.length !== 1) return 'manual';
  const forward = matches[0]!;
  return { base: field.target, key: noteKey(forward.prop)!, prop: forward.prop };
}

/** Retarget only the previously generated scope; user rules and every view setting stay in place. */
export function retargetTabFilter(filters: unknown, before: BaseTab, after: BaseTab): unknown {
  const previous = tabFilters(before).and;
  const next = tabFilters(after).and;
  // Only affirmative AND branches may carry the mandatory row folder and related-to-this conditions.
  const replace = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const i = previous.indexOf(node);
      return i < 0 ? node : next[i];
    }
    if (node && typeof node === 'object' && 'and' in node && Array.isArray(node.and))
      return { ...node, and: node.and.map(replace) };
    return node;
  };
  const patched = replace(filters);
  const contains = (node: unknown, term: string): boolean =>
    node === term ||
    !!(
      node &&
      typeof node === 'object' &&
      'and' in node &&
      Array.isArray(node.and) &&
      node.and.some((n: unknown) => contains(n, term))
    );
  const missing = next.filter((term) => !contains(patched, term));
  return missing.length ? { and: [...missing, ...(patched == null ? [] : [patched])] } : patched;
}

/** A free id for a tab (`t…`) or a group (`g…`): short and Latin, a tab's id names its file. */
export function freshId(
  prefix: 't' | 'g',
  taken: (id: string) => boolean,
  random: () => number = Math.random,
): string {
  for (;;) {
    const id = `${prefix}${Math.floor(random() * 36 ** 6)
      .toString(36)
      .padStart(6, '0')}`;
    if (!taken(id)) return id;
  }
}

// ---------- edits of the layout (the "Customize page" panel and the page itself) ----------

/** Where a property stands on the page: pinned under the title, in a panel group (`null`: no group), hidden. */
export type Place = { kind: 'heading' } | { kind: 'group'; id: string | null } | { kind: 'hidden' };

export function placeOf(layout: PageLayout, prop: string): Place {
  if (layout.hidden.includes(prop)) return { kind: 'hidden' };
  if (layout.heading.includes(prop)) return { kind: 'heading' };
  const group = layout.groups.find((g) => g.props.includes(prop));
  return { kind: 'group', id: group?.id ?? null };
}

/** Moves a property to a place (at the end, or at `index` among the place's own list). */
export function setPlace(layout: PageLayout, prop: string, place: Place, index?: number): PageLayout {
  const without = (list: readonly string[]) => list.filter((p) => p !== prop);
  const put = (list: readonly string[]) => {
    const out = without(list);
    out.splice(index === undefined ? out.length : Math.max(0, Math.min(index, out.length)), 0, prop);
    return out;
  };
  const target = place.kind === 'group' ? place.id : null;
  const groups = layout.groups.map((g) => ({
    ...g,
    props: place.kind === 'group' && g.id === target ? put(g.props) : without(g.props),
  }));
  return {
    ...layout,
    heading: place.kind === 'heading' ? put(layout.heading) : without(layout.heading),
    hidden: place.kind === 'hidden' ? put(layout.hidden) : without(layout.hidden),
    groups,
  };
}

/** Moves an existing panel property before a visible neighbour (null appends). Group identities survive renames. */
export function moveGroupProperty(
  layout: PageLayout,
  props: readonly string[],
  prop: string,
  target: string | null,
  before: string | null,
): PageLayout {
  if (!props.includes(prop) || placeOf(layout, prop).kind !== 'group' || before === prop) return layout;
  if (target !== null && !layout.groups.some((group) => group.id === target)) return layout;
  const placed = placeProps(layout, props);
  const shown = placed.groups.find(({ group }) => (group?.id ?? null) === target)?.props ?? [];
  const others = shown.filter((key) => key !== prop);
  const at = before === null ? others.length : others.indexOf(before);
  if (at < 0) return layout;
  if (shown[at] === prop) return layout;
  const place = { kind: 'group', id: target } as const;
  if (target === null) {
    others.splice(at, 0, prop);
    const next = setPlace(layout, prop, place);
    return { ...next, order: [...others, ...layout.order.filter((p) => !others.includes(p))] };
  }
  const stored = layout.groups.find((group) => group.id === target)!.props.filter((key) => key !== prop);
  return setPlace(layout, prop, place, before === null ? stored.length : stored.indexOf(before));
}

/** Moves an item of a place's list (the heading, a group) from one index to another. */
export function reorderPlace(layout: PageLayout, place: Place, from: number, to: number): PageLayout {
  const move = (list: readonly string[]) => {
    const out = [...list];
    if (from < 0 || from >= out.length) return out;
    const [item] = out.splice(from, 1);
    out.splice(Math.max(0, Math.min(to, out.length)), 0, item!);
    return out;
  };
  if (place.kind === 'heading') return { ...layout, heading: move(layout.heading) };
  if (place.kind === 'hidden') return { ...layout, hidden: move(layout.hidden) };
  return {
    ...layout,
    groups: layout.groups.map((g) => (g.id === place.id ? { ...g, props: move(g.props) } : g)),
  };
}

/**
 * Moves a property of the group without a name: `shown` is that group's list as the page draws it (`placeProps`);
 * the new order is kept in `order`.
 */
export function reorderFree(
  layout: PageLayout,
  shown: readonly string[],
  from: number,
  to: number,
): PageLayout {
  if (from < 0 || from >= shown.length) return layout;
  const out = [...shown];
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, item!);
  return { ...layout, order: out };
}

/**
 * The layout with property `from` named `to` at the same places (a stamp made in place of an empty property, G22);
 * `layout` itself if it had none.
 */
export function layoutRenamed(layout: PageLayout, from: string, to: string): PageLayout {
  const named = (list: readonly string[]) => list.includes(from);
  if (
    !named(layout.heading) &&
    !named(layout.order) &&
    !named(layout.hidden) &&
    !layout.groups.some((g) => named(g.props))
  )
    return layout;
  const swap = (list: readonly string[]) => list.map((p) => (p === from ? to : p));
  return {
    ...layout,
    heading: swap(layout.heading),
    order: swap(layout.order),
    hidden: swap(layout.hidden),
    groups: layout.groups.map((g) => (named(g.props) ? { ...g, props: swap(g.props) } : g)),
  };
}

/** The layout without a deleted property (C8): not pinned, in no group, not hidden; `layout` itself if it had none. */
export function layoutWithout(layout: PageLayout, prop: string): PageLayout {
  const named = (list: readonly string[]) => list.includes(prop);
  if (
    !named(layout.heading) &&
    !named(layout.order) &&
    !named(layout.hidden) &&
    !layout.groups.some((g) => named(g.props))
  )
    return layout;
  const drop = (list: readonly string[]) => list.filter((p) => p !== prop);
  return {
    ...layout,
    heading: drop(layout.heading),
    order: drop(layout.order),
    hidden: drop(layout.hidden),
    groups: layout.groups.map((g) => (named(g.props) ? { ...g, props: drop(g.props) } : g)),
  };
}

export function addGroup(layout: PageLayout, id: string, name: string): PageLayout {
  if (layout.groups.length >= GROUPS_MAX || layout.groups.some((g) => g.id === id)) return layout;
  return { ...layout, groups: [...layout.groups, { id, name: name.trim().slice(0, 100), props: [] }] };
}

/** Renames, collapses or expands a group. */
export function editGroup(
  layout: PageLayout,
  id: string,
  edit: { name?: string; collapsed?: boolean },
): PageLayout {
  return {
    ...layout,
    groups: layout.groups.map((g) => {
      if (g.id !== id) return g;
      const next: PropGroup = { ...g };
      if (edit.name !== undefined) next.name = edit.name.trim().slice(0, 100);
      if (edit.collapsed === true) next.collapsed = true;
      else if (edit.collapsed === false) delete next.collapsed;
      return next;
    }),
  };
}

/** Deletes a group; its properties stay on the page, in no group. */
export function deleteGroup(layout: PageLayout, id: string): PageLayout {
  return { ...layout, groups: layout.groups.filter((g) => g.id !== id) };
}

/** Adds a tab of another base at the end; the page becomes tabbed. */
export function addTab(layout: PageLayout, tab: BaseTab): PageLayout {
  if (layout.tabs.length >= TABS_MAX || layout.tabs.some((t) => t.id === tab.id)) return layout;
  return { ...layout, structure: 'tabbed', tabs: [...layout.tabs, tab] };
}

/** Removes a tab of another base ("Content" stays); the last one gone, the page is simple again. */
export function removeTab(layout: PageLayout, id: string): PageLayout {
  if (id === 'content') return layout;
  const tabs = layout.tabs.filter((t) => t.id !== id);
  return { ...layout, tabs, structure: tabs.length > 1 ? layout.structure : 'simple' };
}

export function renameTab(layout: PageLayout, id: string, name: string): PageLayout {
  const clean = name.trim().slice(0, 100);
  return {
    ...layout,
    tabs: layout.tabs.map((t) => {
      if (t.id !== id || t.kind !== 'base') return t;
      const next: BaseTab = { ...t };
      if (clean) next.name = clean;
      else delete next.name;
      return next;
    }),
  };
}

export function moveTab(layout: PageLayout, from: number, to: number): PageLayout {
  const tabs = [...layout.tabs];
  if (from < 0 || from >= tabs.length) return layout;
  const [tab] = tabs.splice(from, 1);
  tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, tab!);
  return { ...layout, tabs };
}
