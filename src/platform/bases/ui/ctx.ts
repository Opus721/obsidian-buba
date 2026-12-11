// What the layouts (rows-layout.ts: table and list; board-layout.ts) need from the view (view.ts): data access,
// the view settings, row actions and in-place editing. The layouts draw; the view owns Bases and the settings.
import type { App, Menu, TFile } from 'obsidian';
import type { RowCreation } from '../../../core/bases/row-creation.ts';
import type { GroupPrefs } from '../../../core/bases/groups.ts';
import type { Entry } from '../api.ts';
import type { RowMenuAt } from '../../row-menus.ts';
import type { Carry } from './rows-layout.ts';
import type { Db } from './db.ts';
import type { VirtualList } from './virtual-list.ts';

/** One group of rows as drawn: a table or list section, a board column or a swimlane. */
export interface GroupData {
  key: string;
  /** Draws the group's name (a colored pill for an option, "No value"…). */
  label(el: HTMLElement): void;
  entries: Entry[];
  /** Option color of the group (select groups), for colored columns. */
  color?: string;
  /** Values a row created in this group gets. */
  values: Record<string, unknown>;
  /** The stored value of this group, written when a card is moved into it. */
  sample: unknown;
  /** Color of the straight line beside the group's rows (list and table, the view's «Lines between groups»). */
  line?: string;
  /** A group with no one value to give (a text by its first letter): a card dropped there keeps its own. */
  fixed?: boolean;
  collapsed: boolean;
  /** The property the group's fold is kept for (a second-level group's own); the view's group property when absent. */
  prop?: string;
  /** Second-level groups (stage 6: a task list by when, then by project or area): drawn under this group. */
  children?: GroupData[];
  /** A second-level group. */
  sub?: boolean;
}

/** A row or card colored by a conditional color rule: a background tint or an accent stripe. */
export interface RowTint {
  css: string;
  target: 'background' | 'accent';
}

export type CardLayout = 'compact' | 'linear';
export type CardSize = 's' | 'm' | 'l';
/** Spacing of list rows: «Compact», «Medium» (the default), «Spacious» (A11). */
export type ListDensity = 'compact' | 'medium' | 'spacious';

/**
 * Where a list row was dropped (rows-touch.ts, row-select.ts): before or after a row — `g`, the group that copy of it
 * is drawn in (a row of several values is drawn in each of their groups) — or at the end of a group (its header, its
 * «New» line). `g` is `null` in a view not grouped.
 */
/** Why a positional target receives no insertion line. */
export type RowPosition = 'allowed' | 'context' | 'unavailable';

export type RowDrop =
  { kind: 'row'; path: string; g: GroupData | null; after: boolean } | { kind: 'group'; g: GroupData };

export interface ViewCtx {
  readonly app: App;
  readonly db: Db;
  /** Shown properties in order, the title among them. */
  shown(): string[];
  /** Whether the toolbar's search narrows the rows now. */
  searching(): boolean;
  /*                                                                                               */
  searchText(): string;
  /** Clears the toolbar's search and closes its bar (the empty search's «Clear search»). */
  clearSearch(): void;
  /** Columns of a table frozen at its left edge while it scrolls sideways; 0 — none. */
  frozenColumns(): number;
  locked(): boolean;
  width(prop: string): number;
  /** List rows with properties in fixed-width columns (stage 6). */
  alignColumns(): boolean;
  /*                                                                           */
  listPin?(): string | false | null;
  setListPin?(pin: string | false | null): void;
  /** A list's even column width set by hand; `null` — by its longest value. */
  listWidth?(prop: string): number | null;
  relationCountProps?(): string[];
  setListWidth?(prop: string, width: number | null): void;
  /** On a phone, list rows in two lines — the title, then the properties — instead of one (stage 6). */
  phoneTwoLines(): boolean;
  setWidth(prop: string, width: number): void;
  setShownOrder(order: string[]): void;
  openRow(file: TFile): void;
  /** The row's menu (right click, a long press); `extra` adds the layout's own items after «Open». */
  rowMenu(at: RowMenuAt, file: TFile, extra?: (menu: Menu) => void): void;
  /** Resolve a status group before starting an inline title. Esc leaves the view without a new row. */
  chooseCreationValues?(values: Record<string, unknown>): Promise<Record<string, unknown> | null> | undefined;
  creationTitle(values: Record<string, unknown>, anchor?: TFile): string;
  /**
   * A new row with `values`. `edit` — in a table or a list its title is edited in place at once, the page is not
   * opened (A2); `after` — placed under that row in a view without a sort (Enter in a title).
   */
  newRow(
    values: Record<string, unknown>,
    opts?: { after?: TFile; append?: GroupData; edit?: boolean; draft?: RowCreation; carry?: Carry },
  ): Promise<void>;
  /** Committing a new inline title by keyboard should reveal it after the sort. */
  revealCreation?(file: TFile, writing?: Promise<void>): void;
  /** A view without a sort: rows and cards stand in their manual order (A5, `buba-rank`) and keep where dropped. */
  manualOrder(): boolean;
  /** A new sub-item of `parent` with the values of the group it is made in (E3); `after` — as in newRow. */
  newSubitem(
    parent: TFile,
    values: Record<string, unknown>,
    opts?: { after?: TFile; draft?: RowCreation; carry?: Carry },
  ): Promise<void>;
  /** Whether a row is chosen (row-select.ts). */
  isSelected(path: string): boolean;
  /** The row's checkbox in its margin: adds or takes it away; Shift — the range. */
  toggleSelected(path: string, range: boolean): void;
  /** The header's checkbox: every row, or none. */
  toggleAllSelected(): void;
  /** A press on a row's grip: the chosen rows (or this one) are dragged. */
  canCarryRow?(path: string): boolean;
  canCreateNext?(file: TFile, child: boolean): boolean;
  dragRows(e: PointerEvent, path: string): void;
  /**
   * A list row a finger dropped on a phone (G30b): its new group and place, one step of undo. `from` — the group of
   * the copy carried, whose value the row leaves; `null` in a view not grouped.
   */
  dropRow(path: string, from: GroupData | null, at: RowDrop): void;
  /**
   * Whether a row carried from its copy in group `from` has a place in group `to` (row-select.ts `goes`): not in a
   * group that takes none, nor in its own group of a sorted view.
   */
  rowGoes(from: GroupData | null, to: GroupData, path?: string): boolean;
  rowPosition(path: string, from: GroupData | null, anchor: string, to: GroupData | null): RowPosition;
  /** A row starts to be carried from group `from`: a sorted view says why the row keeps its place (`tellSorted`). */
  rowCarried(from: GroupData | null): void;
  /** Spacing of list rows (A11). */
  listHoverReveal(): boolean;
  listDensity(): ListDensity;
  /** A row made in this view that its filter does not take (shown with a hint until the view is reopened). */
  outsideFilter(file: TFile): boolean;
  /** Changes whenever the row must be drawn again. */
  rowVersion(entry: Entry): string;
  /** Conditional color of a row or card, `null` when no rule matches. */
  rowTint(entry: Entry): RowTint | null;
  /** Changes on every data update: summaries and counts. */
  dataEpoch(): number;
  /** Edits a value in place at `el`; the drawn item `key` of `list` stays in the page until the edit ends. */
  editAt(el: HTMLElement, file: TFile, prop: string, list: VirtualList, key: string): void;
  fieldMenu(anchor: HTMLElement, prop: string): void;
  /** A new property: at `anchor` (the table header's «+») a window with its name and type first. */
  createProperty(anchor?: HTMLElement): void;
  summaryKey(prop: string): string | null;
  setSummaryKey(prop: string, key: string | null): void;
  summary(entries: Entry[], prop: string, key: string): string;
  toggleCollapsed(prop: string, key: string): void;
  groupPrefs(prop: string): GroupPrefs;
  setGroupPrefs(prop: string, prefs: GroupPrefs): void;
  /** Shows or hides the sub-items of a row (bases with sub-items on). */
  toggleItem(path: string, open?: boolean, deferDraw?: boolean): void;
  /** Resolve an explicit view decision against the row's initial disclosure state. */
  itemOpen?(path: string, initial: boolean): boolean;
  /** Asks for a redraw of what is on screen (after a scroll, a resize, a measured height). */
  requestUpdate(): void;
  /** Draws the view again from its rows: after the module's own write, which Bases may report before it is read. */
  redraw(): void;
  /** The keyboard cursor's look on a row just drawn (G20, cell-nav.ts). */
  markRow(el: HTMLElement, key: string): void;
}
