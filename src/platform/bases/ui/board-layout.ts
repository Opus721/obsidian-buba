// Board layout, as in Notion with Linear's readability: columns by any property, swimlanes by another one, both
//                                                                                                             
// virtual list of cards (only cards near the screen are in the page; their heights follow the drawn cards). A card is
// dragged with the mouse, or on a phone with a finger after a long press (touch-drag.ts), to another column or
// lane, which writes both values. Cards come in
// two layouts — "Compact" (properties inline, wrapping) and a Linear-like one (title with the properties ordered
// before it at the right, the rest below) — with the page icon, text wrapping and size S/M/L as options.
import { Menu, Notice, Platform, setIcon, type TFile } from 'obsidian';
import { sidebarEdge } from '../../../core/bases/swipe.ts';
import { TITLE_PROP } from '../../../core/bases/fields.ts';
import { moveItem } from '../../../core/bases/order.ts';
import { dropAt, RANK_KEY, rankOf } from '../../../core/bases/rank.ts';
import { HeightEstimate, ItemHeights } from '../../../core/bases/virtual.ts';
import { OTHER_GROUP, toggleGroup } from '../../../core/bases/groups.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { rowTitlePlaceholder } from './db.ts';
import {
  baseViewport,
  verticalViewport,
  headerStrip,
  makeBaseScroller,
  watchBasePan,
} from './scroll-axis.ts';
import { watchBaseViewEdges } from './view-scroll-edges.ts';
import { revealOffset, scrollBox } from './created-row.ts';
import type { Entry } from '../api.ts';
import { RowMenus, type RowMenuAt } from '../../row-menus.ts';
import { editValue, fitRelationsIn, renderValue, setOptionColor } from './cells.ts';
import type { CardLayout, CardSize, GroupData, ViewCtx } from './ctx.ts';
import { makeSortable, trackDrag } from './drag.ts';
import { historyOf } from './history.ts';
import {
  aimAside,
  DRAG_SLOP_PX,
  dropBefore,
  cardEdgeScroll,
  TouchDrag,
  type TouchDragSession,
} from './touch-drag.ts';
import './touch-drag.css';
import { isA } from '../../dom.ts';
import { pressFill } from '../../ui/press.ts';
import { filesOf, hasPreview, isImage, PICTURE_EVENT, renderThumb } from './files.ts';
import { menuRow, popHeader, Popover } from './popover.ts';
import { fitLabelsIn, isLabelRow, opensOnClick } from './rows-layout.ts';
import { applyTint } from './rules.ts';
import { VirtualList } from './virtual-list.ts';
import { BoardLaneMotion } from './board-lane-motion.ts';
import { foldButton, foldMark } from '../../ui/fold-mark.ts';
import { childCountButton, renderChildLinks } from './card-subitems.ts';
import { openChildRows } from './child-rows.ts';
import { openRelationPicker } from './relation-picker.ts';
import { milestoneField, milestoneOwnerField } from './milestone-ui.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';
import { relationFocusTarget } from './relation-page.ts';
import { searchEmptyState } from './search-empty.ts';

export interface BoardOptions {
  layout: CardLayout;
  size: CardSize;
  icon: boolean;
  wrap: boolean;
  cover: string | null;
  colored: boolean;
  /** A line beside each swimlane head; its visible-card count is always shown. */
  laneLines: boolean;
  /**
   * Sub-items on the board, as Notion's (B13): `card` — parents with their sub-items listed on the card; `flat` —
   * parents with the number of their sub-items; `off` — every row a card of its own.
   */
  subItems: 'card' | 'flat' | 'off';
}

/** The sub-items of a row on the board (`subItems` other than `off`). */
export type SubItemsOf = (file: TFile) => TFile[];

export interface BoardData {
  prop: string;
  laneProp: string | null;
  columns: GroupData[];
  /** One lane with key `''` and no header when the board has no swimlanes. */
  lanes: GroupData[];
  /** Cards of a lane in a column, in the view's sort order. */
  cell(lane: GroupData, column: GroupData): Entry[];
  /** Sub-items of a card's row, when the board shows them (`card`, `flat`). */
  subItemsOf?: SubItemsOf;
  parentOf?: (file: TFile) => TFile | null;
}

export function boardAdd(parent: HTMLElement, create: () => void, standalone = false): void {
  const add = parent.createDiv({
    cls: 'buba-base-board-add' + (standalone ? ' mod-standalone' : ''),
    attr: { role: 'button', tabindex: '0' },
  });
  setIcon(add.createSpan({ cls: 'buba-base-add-icon' }), 'plus');
  add.createSpan({ text: t('newRow') });
  add.addEventListener('click', create);
  pressByKeys(add);
}

/** The rows the board draws: those in a column it shows (a column can be hidden, its rows are then not on the board). */
export function shownRows(columns: readonly GroupData[]): Set<string> {
  const paths = new Set<string>();
  for (const c of columns) for (const e of c.entries) paths.add(e.file.path);
  return paths;
}

/* 
                                                                                                                    
                                                               
 */
export function laneCount(lane: GroupData, shown: ReadonlySet<string>): number {
  const paths = new Set<string>();
  for (const e of lane.entries) if (shown.has(e.file.path)) paths.add(e.file.path);
  return paths.size;
}

/** Card height before it has been measured, by size. */
const CARD_ESTIMATE: Record<CardSize, number> = { s: 64, m: 76, l: 92 };

interface Cell {
  lane: GroupData;
  column: GroupData;
  /** Position of the column: cells off screen sideways are left empty. */
  index: number;
  /** The lane's row of cells. */
  row: HTMLElement;
  /** The cell and its cards, made the first time it is on screen: a board of 100 × 100 cells makes a few. */
  el: HTMLElement | null;
  list: VirtualList | null;
  entries: Entry[];
  /** The cards changed since the cell was last filled. */
  stale: boolean;
  /** Cards are drawn: the cell is on screen (or was, at the last update). */
  live: boolean;
  /** The cell's element is made: it is on screen (or was, at the last update). */
  furnished: boolean;
  /** Its height while it is not drawn (`#holdLanes`); `null` — to be worked out. */
  held: number | null;
  /** Unmeasured cards retain their offsets when their column is virtualized sideways and shown again. */
  estimate?: number;
}

type BoardPosition = Pick<Cell, 'column' | 'lane'>;

/** A first letter or timestamp bucket has no value to assign; a card can keep that axis while moving on the other. */
function acceptsMove(from: BoardPosition, to: BoardPosition): boolean {
  const accepts = (a: GroupData, b: GroupData) =>
    b.key !== OTHER_GROUP && (a.key === b.key || (!a.fixed && !b.fixed));
  return accepts(from.column, to.column) && accepts(from.lane, to.lane);
}

/** A press here edits or follows a link rather than drags the card. */
const NO_DRAG = 'input, textarea, a, button, .buba-base-check, .buba-base-rel[tabindex]';
/** Parts of a card with a tap of their own (a checkbox, a value, a sub-item, a link): a press there lights no card. */
const CARD_OWN_TAPS =
  'input, button, a, .buba-base-check, .buba-base-card-prop.is-editable, .buba-base-card-subitem';

/** A card's drag by the mouse or the finger (`BoardLayout.#cardDrag`). */
type CardDrag = TouchDragSession;

/** A cell's 8 px top and bottom padding and «New» before they are measured (view.css). */
const DEFAULT_CELL_PADDING = 16;
const DEFAULT_ADD_HEIGHT = 26;
const PHONE_ADD_HEIGHT = 44;

/** Pixels beside the visible part of the board within which columns are drawn too, for a smooth side scroll. */
const SIDE_OVERSCAN = 400;

export class BoardLayout {
  readonly scroller: HTMLElement;
  readonly #ctx: ViewCtx;
  readonly #opts: BoardOptions;
  readonly #props: string[];
  readonly #board: HTMLElement;
  #heads?: HTMLElement;
  #data: BoardData | null = null;
  #canAdd = false;
  #shape = '';
  #cells: Cell[] = [];
  /** Card menus: a right click, or a long press on a phone, where WebKit sends no `contextmenu` (stage 7). */
  readonly #menus = new RowMenus();
  /** The cell a card is being dragged from: kept while it is off screen. */
  #dragFrom: Cell | null = null;
  /** A phone's finger drags (G30a): `null` elsewhere. */
  readonly #touch: TouchDrag | null = null;
  /*                                                                   */
  #pressOff: (() => void) | null = null;
  readonly #axisOff?: () => void;
  readonly #edges: ReturnType<typeof watchBaseViewEdges>;
  #counts = new Map<string, HTMLElement>();
  readonly #heights = new Map<string, number>();
  readonly #estimate: HeightEstimate;
  #followChildren: ((view: DOMRect, top: number, bottom: number) => void) | null = null;
  #relationsClose: (() => void) | null = null;
  #contactSheet: Popover | null = null;
  readonly #lanes = new Map<
    string,
    {
      motion: BoardLaneMotion;
      head: HTMLElement | null;
      button: HTMLButtonElement | null;
      caret: HTMLElement | null;
    }
  >();
  /** A confirmed config change awaiting the paced data redraw; older data must not reverse its motion. */
  readonly #pendingFolds = new Map<string, boolean>();
  #viewport: [number, number, boolean] | null = null;
  #emptySearch: { text: string; canCreate: boolean; left: number; el: HTMLElement } | null = null;

  constructor(ctx: ViewCtx, root: HTMLElement, opts: BoardOptions, props: string[]) {
    this.#ctx = ctx;
    this.#opts = opts;
    this.#props = props;
    this.#estimate = new HeightEstimate(CARD_ESTIMATE[opts.size] + (opts.cover ? 140 : 0));
    this.scroller = makeBaseScroller(root, 'board', Platform.isMobile);
    this.#board = this.scroller.createDiv({
      cls:
        `buba-base-board mod-size-${opts.size}` +
        (opts.colored ? ' is-colored' : '') +
        (opts.laneLines ? '' : ' no-lane-lines'),
    });
    this.#edges = watchBaseViewEdges(this.scroller, this.#board, root);
    this.#menus.attach(
      this.#board,
      (at) => this.#cardMenu(at),
      '.buba-base-card[data-buba-open]',
      DRAG_SLOP_PX,
    );
    if (Platform.isMobile) {
      this.#touch = this.#touchDrag();
      this.#axisOff = watchBasePan(this.scroller, Platform.isPhone);
    }
    if (Platform.isPhone) {
      this.#pressOff = pressFill(
        baseViewport(this.scroller),
        '.buba-base-card[data-buba-open]',
        CARD_OWN_TAPS,
        this.scroller.win,
        0,
      );
      //                                                                                                             
      // taller, so the card is drawn and measured again.
      this.#board.addEventListener(PICTURE_EVENT, (ev) => {
        const card = isA(ev.target, HTMLElement) ? ev.target.closest<HTMLElement>('.buba-base-card') : null;
        const path = card?.dataset.bubaOpen;
        const cell = path ? this.#cells.find((c) => c.el?.contains(card)) : undefined;
        if (path) cell?.list?.invalidate(`k\u0001${path}`);
      });
    }
  }

  /**
   * A card's menu with «Move on the board…» — another column or lane (a right click, a long press on a phone);
   * its own name, as the row menu's «Move to…» below it takes the row to another base (audit 31.10). While a finger
   * holds the card it may still drag it: the long press's menu waits for the release (`released`, touch-drag.ts).
   */
  #cardMenu(at: RowMenuAt, released = false): void {
    const card = at.row;
    if (!released && this.#touch?.holds(card)) return;
    const file = this.#ctx.app.vault.getFileByPath(card.dataset.bubaOpen ?? '');
    const cell = this.#cells.find((c) => c.el?.contains(card));
    if (!file || !cell) return;
    this.#ctx.rowMenu(at, file, (m) => {
      if (!this.#moveChoices(cell).length) return;
      m.addItem((i) =>
        i
          .setTitle(t('cardMoveTo'))
          .setIcon('move')
          .onClick(() => this.#moveSheet(cell, card, file)),
      );
    });
  }

  /**
   * Cards in reading order — lane by lane, column by column, each cell top to bottom; a folded lane's cards are
   * not shown. The row window's ↑ ↓ go through them (Notion's peek).
   */
  order(): string[] {
    return this.cardOrder().paths;
  }

  /** A note may occur in multiple cells. Shift starts and ends at the copy the user clicked. */
  cardOrder(card?: HTMLElement): { paths: string[]; at: number } {
    const paths: string[] = [];
    let at = -1;
    const data = this.#data;
    const cell = card?.closest<HTMLElement>('.buba-base-column');
    if (data)
      for (const lane of data.lanes) {
        if (data.laneProp !== null && this.#collapsed(lane)) continue;
        for (const column of data.columns) {
          const target = cell?.dataset.lane === lane.key && cell.dataset.column === column.key;
          for (const { file } of data.cell(lane, column)) {
            if (target && file.path === card?.dataset.bubaOpen) at = paths.length;
            paths.push(file.path);
          }
        }
      }
    return { paths, at };
  }

  /** Materialize only the target cell. Both its column and its cards can be virtualized. */
  revealCreated(path: string): HTMLElement | null {
    const data = this.#data;
    if (!data) return null;
    const cell = this.#cells.find(
      (c) =>
        (data.laneProp === null || !this.#collapsed(c.lane)) &&
        c.column.entries.some((e) => e.file.path === path) &&
        c.lane.entries.some((e) => e.file.path === path),
    );
    if (!cell) return null;
    if (!cell.furnished) this.#furnish(cell);
    if (!cell.live || cell.stale) {
      cell.live = true;
      this.#fill(cell);
    }
    const i = cell.entries.findIndex((e) => e.file.path === path);
    if (i < 0) return null;
    const sc = this.scroller;
    const view = sc.getBoundingClientRect();
    const col = cell.el!.getBoundingClientRect();
    sc.scrollLeft += revealOffset(col.left, col.right, view.left, view.left + sc.clientWidth);
    const box = scrollBox(sc);
    const frame = box.getBoundingClientRect();
    const head = box === verticalViewport(sc) ? (this.#heads?.offsetHeight ?? 0) : 0;
    const from = Math.max(0, frame.top) + head;
    const to = Math.min(sc.win.innerHeight, frame.top + box.clientHeight);
    const list = cell.list!;
    const start = list.content.getBoundingClientRect().top;
    box.scrollTop += revealOffset(start + list.offsetOf(i), start + list.offsetOf(i + 1), from, to);
    list.update(from, to);
    const card = list.element(`k\u0001${path}`)?.querySelector<HTMLElement>('.buba-base-card');
    if (!card) return null;
    const rect = card.getBoundingClientRect();
    box.scrollTop += revealOffset(rect.top, rect.bottom, from, to);
    return card;
  }

  setData(data: BoardData, emptySearch: string | null = null): void {
    // Columns derived from the results can disappear during #build and clamp the horizontal position.
    const searchLeft = emptySearch !== null && !this.#emptySearch ? this.scroller.scrollLeft : 0;
    if (this.#data?.laneProp !== data.laneProp) this.#pendingFolds.clear();
    if (data.laneProp !== null && this.#pendingFolds.size) {
      const confirmed = this.#ctx.groupPrefs(data.laneProp).collapsed;
      data = {
        ...data,
        lanes: data.lanes.map((lane) => {
          const pending = this.#pendingFolds.get(lane.key);
          if (pending === undefined) return lane;
          const saved = confirmed.includes(lane.key);
          if (lane.collapsed === pending || saved !== pending) this.#pendingFolds.delete(lane.key);
          return lane.collapsed === saved ? lane : { ...lane, collapsed: saved };
        }),
      };
    }
    this.#data = data;
    this.#canAdd = !!this.#ctx.db.baseId && !this.#ctx.db.baseLocked();
    const shape = JSON.stringify([
      data.prop,
      data.laneProp,
      this.#canAdd,
      data.columns.map((c) => c.key),
      data.lanes.map((l) => l.key),
    ]);
    if (shape !== this.#shape) {
      this.#shape = shape;
      this.#build(data);
    }
    for (const c of data.columns) this.#counts.get(`c\u0001${c.key}`)?.setText(String(c.entries.length));
    const shown = shownRows(data.columns);
    for (const l of data.lanes) this.#counts.get(`l\u0001${l.key}`)?.setText(String(laneCount(l, shown)));
    const byKey = new Map(data.columns.map((c) => [c.key, c]));
    const lanes = new Map(data.lanes.map((l) => [l.key, l]));
    for (const cell of this.#cells) {
      cell.column = byKey.get(cell.column.key) ?? cell.column;
      cell.lane = lanes.get(cell.lane.key) ?? cell.lane;
      // Cards of a cell are worked out when it comes on screen: a board of many columns and lanes stays light.
      cell.stale = true;
      cell.held = null;
      if (cell.live) this.#fill(cell);
    }
    this.#holdLanes();
    for (const lane of data.lanes) {
      const drawn = this.#lanes.get(lane.key);
      const head = drawn?.head;
      if (head && (head.dataset.color ?? '') !== (lane.color ?? '')) {
        head.setCssProps({ '--buba-base-pill': '' });
        setOptionColor(head, lane.color ?? '');
        const label = head.querySelector<HTMLElement>('.buba-base-group-label');
        if (label) {
          label.empty();
          lane.label(label);
        }
      }
      const open = data.laneProp === null || !this.#collapsed(lane);
      drawn?.button?.setAttribute('aria-expanded', String(open));
      drawn?.caret?.toggleClass('is-folded', !open);
      drawn?.motion.setOpen(open);
    }
    this.#showSearchState(emptySearch, searchLeft);
    this.#edges.update();
  }

  #showSearchState(text: string | null, searchLeft: number): void {
    const previous = this.#emptySearch;
    if (text === null) {
      if (!previous) return;
      previous.el.remove();
      this.#emptySearch = null;
      this.#board.show();
      this.#heads?.show();
      this.scroller.scrollLeft = previous.left;
      return;
    }
    const canCreate = this.#canAdd;
    if (previous?.text === text && previous.canCreate === canCreate) return;
    previous?.el.remove();
    const el = searchEmptyState(this.#ctx, text, canCreate);
    this.#board.hide();
    this.#heads?.hide();
    this.scroller.append(el);
    this.#emptySearch = { text, canCreate, left: previous?.left ?? searchLeft, el };
  }

  /**
   * Draws the cards of the cells on screen, vertically (`top`–`bottom`, window coordinates) and sideways (the
   * board's scroll); cells off screen are emptied. Columns have one width, so the visible ones are found from
   * the column heads.
   */
  update(top: number, bottom: number, keep = false): void {
    this.#viewport = [top, bottom, keep];
    if (this.#emptySearch) return;
    const view = baseViewport(this.scroller).getBoundingClientRect();
    // Not laid out yet (a tab being switched): every rect is empty and would count as on screen.
    if (!view.width) return;
    const heads = this.#heads?.children;
    const visible = new Set<number>();
    if (heads)
      for (let i = 0; i < heads.length; i++) {
        const r = heads[i]!.getBoundingClientRect();
        if (r.right >= view.left - SIDE_OVERSCAN && r.left <= view.right + SIDE_OVERSCAN) visible.add(i);
      }
    const retiring: Cell[] = [];
    const lanesOn = new Map<string, boolean>();
    for (const cell of this.#cells) {
      let laneOn = lanesOn.get(cell.lane.key);
      if (laneOn === undefined) {
        const r = cell.row.getBoundingClientRect();
        laneOn = r.bottom >= top - SIDE_OVERSCAN && r.top <= bottom + SIDE_OVERSCAN;
        lanesOn.set(cell.lane.key, laneOn);
      }
      const closed = this.#data?.laneProp !== null && this.#collapsed(cell.lane);
      const on =
        laneOn && visible.has(cell.index) && (!closed || this.#lanes.get(cell.lane.key)?.motion.running);
      if (on) {
        if (!cell.furnished) this.#furnish(cell);
        if (!cell.live || cell.stale) {
          cell.live = true;
          this.#fill(cell);
        }
        cell.list!.update(top, bottom, keep);
      } else if (cell.furnished && cell !== this.#dragFrom) {
        // Off screen the cell goes away whole: scrolling a board of 100 × 100 cells keeps a screenful of them.
        this.#measureChrome(cell);
        cell.furnished = false;
        retiring.push(cell);
      }
    }
    // Keep the old columns in the grid until every lane has reserved their height. Layout reads between
    // removal and reservation otherwise let the WebView clamp a deeply scrolled board (or its note) to zero.
    this.#holdLanes();
    for (const cell of retiring) {
      cell.list?.clear();
      cell.el?.remove();
      cell.el = null;
      cell.list = null;
      cell.live = false;
    }
    this.#followChildren?.(view, top, bottom);
  }

  /** What a cell has besides its cards, measured once before an open cell goes off screen. */
  #cellPadding: number | null = null;
  #addHeight: number | null = null;

  #measureChrome(cell: Cell): void {
    const el = cell.el;
    if (!el || (this.#cellPadding !== null && this.#addHeight !== null)) return;
    if (this.#cellPadding === null) {
      const style = el.win.getComputedStyle(el);
      this.#cellPadding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    }
    if (this.#addHeight === null) {
      const height = el.querySelector<HTMLElement>(':scope > .buba-base-board-add')?.offsetHeight;
      if (height) this.#addHeight = height;
    }
  }

  /* 
                                                                                                                      
                                                                                                                      
                                                                                                                  
                                                                                                                   
                                                                                                                   
   */
  #holdLanes(): void {
    const data = this.#data;
    if (!data) return;
    const padding = this.#cellPadding ?? DEFAULT_CELL_PADDING;
    const addHeight = this.#addHeight ?? (Platform.isPhone ? PHONE_ADD_HEIGHT : DEFAULT_ADD_HEIGHT);
    const need = new Map<HTMLElement, number>();
    for (const cell of this.#cells) {
      // Fully closed lanes need no virtual geometry until they open. Keep only their lightweight cell slots.
      if (
        data.laneProp !== null &&
        this.#collapsed(cell.lane) &&
        !this.#lanes.get(cell.lane.key)?.motion.running
      )
        continue;
      need.set(cell.row, need.get(cell.row) ?? 0);
      if (cell.furnished) {
        // Measured afresh when it goes: its cards may change meanwhile.
        cell.held = null;
        continue;
      }
      if (cell.held === null) {
        const canAdd = this.#canAdd && cell.column.key !== OTHER_GROUP && cell.lane.key !== OTHER_GROUP;
        const est = cell.estimate ?? this.#estimate.value;
        let h = padding + (canAdd ? addHeight : 0);
        for (const e of data.cell(cell.lane, cell.column)) h += this.#heights.get(e.file.path) ?? est;
        cell.held = Math.ceil(h);
      }
      if (cell.held > need.get(cell.row)!) need.set(cell.row, cell.held);
    }
    for (const [row, h] of need) {
      const next = h ? `${h}px` : '';
      if (this.#heldRows.get(row) === next) continue;
      this.#heldRows.set(row, next);
      row.setCssStyles({ minHeight: next });
    }
  }
  readonly #heldRows = new WeakMap<HTMLElement, string>();

  #collapsed(lane: GroupData): boolean {
    return this.#pendingFolds.get(lane.key) ?? lane.collapsed;
  }

  #toggleLane(prop: string, key: string): void {
    const lane = this.#lanes.get(key);
    if (!lane) return;
    const open = !lane.motion.open;
    this.#pendingFolds.set(key, !open);
    this.#holdLanes();
    lane.button?.setAttribute('aria-expanded', String(open));
    lane.caret?.toggleClass('is-folded', !open);
    lane.motion.setOpen(open);
    try {
      this.#ctx.toggleCollapsed(prop, key);
    } finally {
      // Config writes are synchronous, while their redraw is paced. A refused write reads back the old value.
      const saved = this.#ctx.groupPrefs(prop).collapsed.includes(key);
      if (saved !== !open) {
        this.#pendingFolds.set(key, saved);
        lane.button?.setAttribute('aria-expanded', String(!saved));
        lane.caret?.toggleClass('is-folded', saved);
        lane.motion.setOpen(!saved);
      }
    }
  }

  destroy(): void {
    this.#contactSheet?.close();
    for (const lane of this.#lanes.values()) lane.motion.stop();
    this.#lanes.clear();
    this.#pendingFolds.clear();
    const root = this.#followChildren ? this.scroller.closest<HTMLElement>('.buba-base') : null;
    this.#relationsClose?.();
    // The viewer can give focus back to its button just before this board is replaced.
    const doc = this.scroller.ownerDocument;
    const removingFocus = root && baseViewport(this.scroller).contains(doc.activeElement);
    this.#menus.stop();
    this.#touch?.stop();
    this.#pressOff?.();
    this.#axisOff?.();
    this.#edges.stop();
    for (const c of this.#cells) c.list?.clear();
    baseViewport(this.scroller).remove();
    if (removingFocus && root.isConnected && doc.activeElement === doc.body)
      root.focus({ preventScroll: true });
  }

  // ---------- skeleton ----------

  #build(data: BoardData): void {
    const active = this.scroller.ownerDocument.activeElement as HTMLElement | null;
    const focusedLane = active && this.#board.contains(active) ? active.dataset.laneKey : undefined;
    // A data refresh can replace every card while the child viewer still belongs to this board.
    if (!this.#followChildren) this.#relationsClose?.();
    for (const lane of this.#lanes.values()) lane.motion.stop();
    this.#lanes.clear();
    const ctx = this.#ctx;
    for (const c of this.#cells) c.list?.clear();
    this.#cells = [];
    this.#counts.clear();
    this.#board.empty();
    // One backdrop per column, shared by every lane. It follows the board, including cells that are not mounted.
    const tracks = this.#opts.colored
      ? null
      : this.#board.createDiv({ cls: 'buba-base-board-tracks', attr: { 'aria-hidden': 'true' } });
    this.#heads?.remove();
    const strip = headerStrip(this.scroller);
    const heads = (strip ?? this.#board).createDiv({ cls: 'buba-base-board-heads' });
    this.#heads = heads;
    if (strip) {
      heads.addClass('mod-size-' + this.#opts.size);
      this.#board.setCssProps({ '--buba-board-cols': String(data.columns.length) });
    }
    for (const col of data.columns) {
      tracks?.createDiv({ cls: 'buba-base-board-track' });
      const other = col.key === OTHER_GROUP;
      const head = heads.createDiv({ cls: 'buba-base-column-head' + (other ? ' is-other' : '') });
      head.dataset.key = col.key;
      if (col.color) setOptionColor(head, col.color);
      col.label(head.createDiv({ cls: 'buba-base-column-label' }));
      this.#counts.set(
        `c\u0001${col.key}`,
        head.createSpan({ cls: 'buba-base-group-count', text: String(col.entries.length) }),
      );
      if (other || ctx.locked()) continue;
      const more = head.createSpan({
        cls: 'buba-base-column-more buba-base-no-drag',
        attr: { 'aria-label': t('groupActions') },
      });
      setIcon(more, 'more-horizontal');
      more.addEventListener('click', (e) => this.#columnMenu(e, data.prop, col.key));
    }
    if (!ctx.locked())
      makeSortable(heads, {
        touchPans: true,
        item: '.buba-base-column-head:not(.is-other)',
        axis: 'x',
        onDrop: (from, to) => {
          const prefs = ctx.groupPrefs(data.prop);
          const keys = moveItem(
            data.columns.map((c) => c.key),
            from,
            to,
          );
          ctx.setGroupPrefs(data.prop, { ...prefs, order: keys });
        },
      });
    if (this.#canAdd && (!data.columns.length || !data.lanes.length))
      boardAdd(this.#board, () => void ctx.newRow({}), true);
    const lanesOn = data.laneProp !== null;
    const shown = shownRows(data.columns);
    for (const lane of data.lanes) {
      const laneEl = this.#board.createDiv({ cls: 'buba-base-lane' + (lanesOn ? ' has-head' : '') });
      const head = lanesOn ? laneEl.createDiv({ cls: 'buba-base-lane-head' }) : null;
      let button: HTMLButtonElement | null = null;
      let caret: HTMLElement | null = null;
      if (head) {
        if (lane.color) setOptionColor(head, lane.color);
        button = foldButton(head, 'buba-base-lane-inner', !lane.collapsed);
        button.dataset.laneKey = lane.key;
        caret = foldMark(button, !lane.collapsed, 'buba-base-caret');
        lane.label(button.createSpan({ cls: 'buba-base-group-label' }));
        this.#counts.set(
          `l\u0001${lane.key}`,
          button.createSpan({ cls: 'buba-base-group-count', text: String(laneCount(lane, shown)) }),
        );
        head.createDiv({ cls: 'buba-base-lane-line' });
        head.addEventListener('click', () => this.#toggleLane(data.laneProp!, lane.key));
      }
      const clip = laneEl.createDiv({ cls: 'buba-base-lane-clip' });
      const row = clip.createDiv({ cls: 'buba-base-lane-row' });
      this.#lanes.set(lane.key, {
        head,
        caret,
        button,
        motion: new BoardLaneMotion(clip, row, !lanesOn || !lane.collapsed, () => {
          if (this.#viewport) this.update(...this.#viewport);
        }),
      });
      data.columns.forEach((column, index) => {
        this.#cells.push({
          lane,
          column,
          index,
          row,
          el: null,
          list: null,
          entries: [],
          stale: true,
          live: false,
          furnished: false,
          held: null,
        });
      });
    }
    if (focusedLane !== undefined) this.#lanes.get(focusedLane)?.button?.focus({ preventScroll: true });
  }

  /**
   * The cell itself, in its column's place of the lane's grid, with its "New" button; the gathered "Others"
   * groups have no value to give a new row.
   */
  #furnish(cell: Cell): void {
    cell.furnished = true;
    const { column } = cell;
    const el = cell.row.createDiv({ cls: 'buba-base-column' });
    el.setCssProps({ '--buba-base-col-at': String(cell.index + 1) });
    el.dataset.lane = cell.lane.key;
    el.dataset.column = column.key;
    if (column.color) setOptionColor(el, column.color);
    cell.el = el;
    cell.list = new VirtualList(el.createDiv({ cls: 'buba-base-column-list' }));
    if (!this.#canAdd || column.key === OTHER_GROUP || cell.lane.key === OTHER_GROUP) return;
    boardAdd(el, () => void this.#ctx.newRow({ ...cell.lane.values, ...cell.column.values }));
  }

  #columnMenu(e: MouseEvent, prop: string, key: string): void {
    e.stopPropagation();
    const ctx = this.#ctx;
    if (ctx.locked()) {
      new Notice(t('viewLockedNotice'));
      return;
    }
    const prefs = ctx.groupPrefs(prop);
    const m = new Menu();
    m.addItem((i) =>
      i
        .setTitle(t('hideGroup'))
        .setIcon('eye-off')
        .onClick(() => ctx.setGroupPrefs(prop, toggleGroup(prefs, 'hidden', key))),
    );
    m.showAtMouseEvent(e);
  }

  // ---------- cards ----------

  #fill(cell: Cell): void {
    const data = this.#data!;
    const entries = data.cell(cell.lane, cell.column);
    cell.entries = entries;
    cell.stale = false;
    const est = (cell.estimate ??= this.#estimate.value);
    const heights = new ItemHeights(entries.map((e) => this.#heights.get(e.file.path) ?? est));
    const key = (i: number) => `k\u0001${entries[i]!.file.path}`;
    cell.list!.set({
      heights,
      measure: true,
      key,
      version: (i) => this.#ctx.rowVersion(entries[i]!),
      render: (i) => this.#ctx.db.withRowReads(() => this.#card(cell, entries[i]!, key(i))),
      measured: (i, h) => {
        this.#heights.set(entries[i]!.file.path, h);
        this.#estimate.add(h);
      },
      resized: () => this.#ctx.requestUpdate(),
    });
  }

  #card(cell: Cell, e: Entry, key: string): HTMLElement {
    const ctx = this.#ctx;
    const o = this.#opts;
    const file = e.file;
    // The slot is the virtual item; its bottom padding is the gap between cards, counted in its height.
    const slot = createDiv({ cls: 'buba-base-card-slot' });
    const card = slot.createDiv({
      cls:
        `buba-base-card mod-${o.layout}` + (o.wrap ? ' is-wrapped' : '') + (o.colored ? '' : ' is-neutral'),
      attr: { 'data-buba-open': file.path },
    });
    applyTint(card, ctx.rowTint(e));
    // A virtual column can retire while a finger is still down. A compatibility click
    // on the detached card no longer traverses the board viewport, including clicks on its properties.
    if (Platform.isMobile)
      card.addEventListener(
        'click',
        (event) => {
          if (this.#board.contains(card)) return;
          event.preventDefault();
          event.stopImmediatePropagation();
        },
        true,
      );
    card.addEventListener('click', () => {
      if (this.#menus.click()) ctx.openRow(file);
    });
    card.addEventListener('pointerdown', (ev) => this.#dragCard(ev, cell, card, file, key));
    if (o.cover) {
      // The first picture, or a video's frame, a PDF's page — Buba's device preview (files.ts).
      const img = filesOf(ctx.db, file, o.cover).find((f) => isImage(f) || hasPreview(f));
      if (img) renderThumb(ctx.app, card, img, 'buba-base-card-cover').removeAttribute('aria-label');
    }
    const body = card.createDiv({ cls: 'buba-base-card-body' });
    const parent = this.#data?.parentOf?.(file);
    if (parent) this.#subItemLink(body, parent, 'corner-left-up');
    const head = body.createDiv({ cls: 'buba-base-card-head' });
    const title = head.createDiv({ cls: 'buba-base-card-title' });
    renderValue(ctx.db, title, file, TITLE_PROP, { icon: o.icon, outside: ctx.outsideFilter(file) });
    if (o.layout === 'linear') {
      const order = this.#props;
      const at = order.indexOf(TITLE_PROP);
      const left = at >= 0 ? order.slice(0, at) : [];
      const rest = at >= 0 ? order.slice(at + 1) : order.filter((p) => p !== TITLE_PROP);
      const right = head.createDiv({ cls: 'buba-base-card-icons' });
      this.#cardProps(right, cell, e, left, key);
      if (!right.childElementCount) right.remove();
      const line = body.createDiv({ cls: 'buba-base-card-props' });
      this.#cardProps(line, cell, e, rest, key);
      if (!line.childElementCount) line.remove();
    } else {
      const line = body.createDiv({ cls: 'buba-base-card-props' });
      this.#cardProps(line, cell, e, this.#props, key);
      if (!line.childElementCount) line.remove();
    }
    this.#subItems(body, file);
    return slot;
  }

  #cardProps(parent: HTMLElement, cell: Cell, e: Entry, props: readonly string[], key: string): void {
    for (const prop of props) if (prop !== TITLE_PROP) this.#prop(parent, cell, e, prop, key);
    if (Platform.isPhone) return;
    // Keep adjacent unlabelled task marks together when the properties wrap, with each value keeping its own action.
    const marks = ':is([data-type="status"], [data-type="priority"]):not(:has(.buba-base-status-label))';
    for (const first of parent.querySelectorAll<HTMLElement>(':scope > ' + marks)) {
      if (first.parentElement !== parent) continue;
      const second = first.nextElementSibling;
      if (!second?.matches(marks) || first.dataset.type === second.getAttribute('data-type')) continue;
      const pair = createDiv({ cls: 'buba-base-card-mark-pair' });
      first.before(pair);
      pair.append(first, second);
    }
  }

  /** A parent's sub-items on its card (B13): their number «↳ 12», or each one, opened by a click. */
  #subItems(body: HTMLElement, file: TFile): void {
    const children = this.#data?.subItemsOf?.(file) ?? [];
    if (!children.length) return;
    const open = (anchor: HTMLElement) => this.#openRelations(anchor, file, null);
    if (this.#opts.subItems === 'flat') {
      childCountButton(body, children.length, open);
      return;
    }
    renderChildLinks(
      body,
      children.length,
      (index) => {
        const child = children[index]!;
        return {
          title: this.#ctx.db.title(child) || rowTitlePlaceholder(child),
          icon: this.#ctx.db.rowIcon(child),
          path: child.path,
          open: () => this.#ctx.openRow(child),
        };
      },
      open,
    );
  }

  #subItemLink(body: HTMLElement, file: TFile, icon: string): void {
    const row = body.createEl('button', {
      cls: 'buba-base-card-subitem',
      attr: { type: 'button', 'data-buba-open': file.path },
    });
    setIcon(row.createSpan({ cls: 'buba-base-card-subicon' }), icon);
    row.createSpan({
      cls: 'buba-base-card-subtitle',
      text: this.#ctx.db.title(file) || rowTitlePlaceholder(file),
    });
    row.addEventListener('click', (event) => {
      event.stopPropagation();
      this.#ctx.openRow(file);
    });
  }

  /** A value on a card, edited in place by a click (spec addendum item 2); its label is the tooltip. */
  #prop(parent: HTMLElement, cell: Cell, e: Entry, p: string, key: string): void {
    const ctx = this.#ctx;
    const v = createDiv({ cls: 'buba-base-card-prop' });
    const { type } = ctx.db.schema(p);
    const openRelation = (anchor: HTMLElement, revealPath?: string) =>
      this.#openRelations(anchor, e.file, p, revealPath);
    const openValue = (anchor: HTMLElement) => ctx.editAt(anchor, e.file, p, cell.list!, key);
    if (!renderValue(ctx.db, v, e.file, p, { card: true, openRelation, openValue })) {
      if (type !== 'relation') return;
      v.createSpan({ cls: 'buba-base-empty', text: t('empty') });
    }
    v.setAttr('aria-label', ctx.db.displayName(p));
    v.dataset.prop = p;
    v.dataset.type = type;
    parent.appendChild(v);
    if (isLabelRow(ctx, p)) {
      v.addClass('mod-labels');
      fitLabelsIn(v, openValue);
    }
    if (fitRelationsIn(ctx.db, v, e.file, p, openRelation, this.#opts.wrap)) v.addClass('mod-relations');
    if (!opensOnClick(type)) return;
    const check = v.querySelector<HTMLInputElement>('input.buba-base-check');
    v.addClass('is-editable');
    // These compact controls have the same value editor under the card's «Edit property» action.
    if (
      Platform.isPhone &&
      p.startsWith('note.') &&
      ['number', 'select', 'multi'].includes(type) &&
      !ctx.db.baseLocked()
    )
      v.dataset.bubaCardEditMenu = p;
    // Only a validated, single external contact has this anchor. PR chips and row links have their own actions.
    const contact = Platform.isPhone ? v.querySelector<HTMLAnchorElement>('a.buba-base-url') : null;
    if (contact) {
      if (!ctx.db.baseLocked()) {
        contact.setAttrs({ role: 'button', 'aria-haspopup': 'dialog' });
        pressByKeys(contact);
      }
      v.addEventListener(
        'click',
        (event) => {
          if (v.hasClass('is-editing')) return;
          if (ctx.db.baseLocked()) {
            if (contact.contains(event.target as Node)) return;
            event.stopPropagation();
            contact.click();
            return;
          }
          // Capture before the anchor's own click (which normally opens the address without opening the card).
          event.preventDefault();
          event.stopPropagation();
          this.#openContact(contact, cell, e.file, p, key);
        },
        true,
      );
    }
    if (check) v.addClass('has-check');
    if (type === 'relation' || type === 'rollup' || type === 'formula') {
      v.setAttrs({ role: 'group', tabindex: '0', 'aria-haspopup': 'dialog' });
      pressByKeys(v);
    }
    v.addEventListener('click', (ev) => {
      if (check && ev.target === check) return;
      ev.stopPropagation();
      if (v.hasClass('is-editing')) return;
      if (check && type === 'checkbox') {
        if (!ctx.db.rowRefused()) check.click();
        return;
      }
      if (type === 'relation') openRelation(v);
      else openValue(v);
    });
  }

  #openContact(link: HTMLAnchorElement, origin: Cell, file: TFile, prop: string, key: string): void {
    this.#contactSheet?.close();
    const ctx = this.#ctx;
    const schema = ctx.db.schema(prop);
    const current = () => {
      const now = ctx.db.schema(prop);
      if (
        ctx.app.vault.getFileByPath(file.path) !== file ||
        now.id !== schema.id ||
        now.type !== schema.type ||
        now.many
      )
        return;
      // A card may be redrawn while the sheet is open, including in more than one lane or column.
      const list = this.#cells.find(
        (cell) => cell.column.key === origin.column.key && cell.lane.key === origin.lane.key,
      )?.list;
      const field = [
        ...(list?.element(key)?.querySelectorAll<HTMLElement>('.buba-base-card-prop') ?? []),
      ].find((el) => el.dataset.prop === prop && el.dataset.type === schema.type);
      if (list && field?.isConnected) return { list, field };
    };
    const pop = new Popover(ctx.app, link, 'buba-base-menu', undefined, this.#board);
    pop.el.setAttrs({ role: 'dialog', 'aria-modal': 'true', 'aria-label': ctx.db.displayName(prop) });
    this.#contactSheet = pop;
    pop.onClose = () => {
      this.#contactSheet = null;
      pop.backTo = current()?.field.querySelector('a.buba-base-url') ?? null;
    };
    menuRow(
      pop.el,
      { icon: 'external-link', label: t('openContactLink'), href: link.getAttribute('href')! },
      () => pop.close(),
    );
    menuRow(
      pop.el,
      { icon: 'pencil', label: t(schema.type === 'phone' ? 'editPhoneNumber' : 'editAddress') },
      () => {
        pop.close();
        const target = current();
        if (target && !ctx.db.baseLocked()) ctx.editAt(target.field, file, prop, target.list, key);
      },
    );
  }

  /** The card may redraw while its linked rows are open. Return to its current field, without freezing row updates. */
  #openRelations(anchor: HTMLElement, file: TFile, prop: string | null, revealPath?: string): void {
    this.#relationsClose?.();
    const cell = anchor.closest<HTMLElement>('.buba-base-column');
    const lane = cell?.dataset.lane;
    const column = cell?.dataset.column;
    const db = this.#ctx.db;
    const currentCard = () => {
      // A multi-valued group can draw this same file in several columns or lanes.
      const copies = [...this.#board.querySelectorAll<HTMLElement>('.buba-base-card')].filter(
        (node) => node.dataset.bubaOpen === file.path,
      );
      return (
        copies.find((node) => {
          const at = node.closest<HTMLElement>('.buba-base-column');
          return at?.dataset.lane === lane && at?.dataset.column === column;
        }) ?? copies[0]
      );
    };
    const childTarget = (card: HTMLElement | undefined) =>
      card?.querySelector<HTMLElement>('.buba-base-card-subcount:not([hidden])') ??
      card?.querySelector<HTMLElement>('.buba-base-card-subitems [data-buba-open]:not([hidden])') ??
      card;
    let childFocus: HTMLElement | null = null;
    const closed = (panel?: HTMLElement) => {
      this.#relationsClose = null;
      this.#followChildren = null;
      this.scroller.win.requestAnimationFrame(() => {
        if (!this.scroller.isConnected) return;
        const now = this.scroller.ownerDocument.activeElement;
        if (anchor.isConnected && !anchor.hidden && now === anchor) return;
        const root = this.scroller.closest<HTMLElement>('.buba-base');
        // Popover's native fallback may already have returned focus to the view when its old anchor vanished.
        if (
          now &&
          now !== this.scroller.ownerDocument.body &&
          now !== anchor &&
          now !== root &&
          !panel?.contains(now)
        )
          return;
        const card = !prop && !db.app.vault.getFileByPath(file.path) ? undefined : currentCard();
        const field =
          card &&
          [...card.querySelectorAll<HTMLElement>('.buba-base-card-prop')].find(
            (node) => node.dataset.prop === prop,
          );
        const target =
          (!prop && childFocus?.isConnected && db.app.vault.getFileByPath(file.path) ? childFocus : null) ??
          (prop ? field && (relationFocusTarget(field, anchor) ?? field) : childTarget(card)) ??
          root;
        if (target && target === card) target.tabIndex = -1;
        target?.focus({ preventScroll: true });
      });
    };
    if (prop) {
      const schema = db.schema(prop);
      if (milestoneField(schema) || milestoneOwnerField(db, file, schema)) {
        editValue(db, anchor, file, prop, () => closed());
        return;
      }
      this.#relationsClose = openRelationPicker(
        db,
        anchor,
        file,
        prop,
        () => closed(),
        undefined,
        revealPath,
      );
    } else {
      const parent = db.subitemsField();
      const reverse = parent && db.reverseOf(parent);
      const panel = openChildRows(db, anchor, file, {
        owner: this.#board,
        field: reverse?.field,
        rows: () => db.childRows(file),
        statusEditable: true,
        closed,
      });
      this.#relationsClose = panel.close;
      this.#followChildren = (view, top, bottom) => {
        const card = currentCard();
        const target = childTarget(card);
        const rect = target?.getBoundingClientRect();
        if (
          target &&
          rect &&
          rect.width &&
          rect.bottom > top &&
          rect.top < bottom &&
          rect.right > view.left &&
          rect.left < view.right
        ) {
          if (card === target) target.tabIndex = -1;
          childFocus = target;
          panel.move(target, target);
        } else {
          // The source can be outside the virtual window. Keep the viewer on the same visible board
          // until the source card returns, without focusing an offscreen occurrence on dismissal.
          childFocus = this.scroller.closest<HTMLElement>('.buba-base') ?? this.scroller;
          panel.move(this.scroller, childFocus);
        }
      };
    }
  }

  #moveChoices(from: Cell) {
    const data = this.#data;
    if (!data || this.#ctx.db.baseLocked() || !this.#cells.includes(from)) return [];
    const sections = [
      { prop: data.prop, axis: 'column' as const, groups: data.columns },
      ...(data.laneProp ? [{ prop: data.laneProp, axis: 'lane' as const, groups: data.lanes }] : []),
    ];
    return sections
      .map(({ prop, axis, groups }) => ({
        prop,
        axis,
        groups: groups.filter((g) => acceptsMove(from, { column: from.column, lane: from.lane, [axis]: g })),
      }))
      .filter(({ axis, groups }) => groups.some((g) => g.key !== from[axis].key));
  }

  /** Context menu alternative to dragging, with the same writable destinations. */
  #moveSheet(from: Cell, card: HTMLElement, file: TFile): void {
    const choices = this.#moveChoices(from);
    if (!choices.length) return;
    const pop = new Popover(this.#ctx.app, card, 'buba-base-menu', 260);
    popHeader(pop.el, t('cardMoveTo'));
    for (const { prop, axis, groups } of choices) {
      pop.el.createDiv({ cls: 'buba-base-pop-section', text: this.#ctx.db.displayName(prop) });
      for (const g of groups) {
        const current = g.key === from[axis].key;
        const row = menuRow(pop.el, { label: '', checked: current }, () => {
          pop.close();
          if (current) return;
          const column = axis === 'column' ? g.key : from.column.key;
          const lane = axis === 'lane' ? g.key : from.lane.key;
          const to = this.#cells.find((c) => c.column.key === column && c.lane.key === lane);
          if (to) void this.#move(file, from, to);
        });
        const label = row.querySelector<HTMLElement>('.buba-base-pop-label');
        if (label) g.label(label);
      }
    }
  }

  // ---------- dragging a card ----------

  #dragCard(down: PointerEvent, from: Cell, card: HTMLElement, file: TFile, key: string): void {
    if ((down.target as HTMLElement).closest(NO_DRAG)) return;
    // A finger lifts a card by a long press first (touch-drag.ts): a plain touch scrolls the board.
    if (down.pointerType === 'touch') return;
    // A locked base: cards stay where they are (audit item 14).
    if (this.#ctx.db.baseLocked()) return;
    let drag: CardDrag | null = null;
    trackDrag(down, {
      start: (e) => {
        drag = this.#cardDrag(from, card, file, key, false);
        drag?.start(e.clientX, e.clientY);
      },
      move: (e) => drag?.move(e.clientX, e.clientY),
      end: (e) => drag?.end(!!e),
    });
  }

  /**
   * A phone: a long press lifts a card, the finger drags it as the mouse does, a release without a move opens its
   * menu (G30a, touch-drag.ts). The card under the finger, unless the base is locked or the touch is on a field.
   */
  #touchDrag(): TouchDrag {
    return new TouchDrag(
      this.#board,
      {
        pressSlop: DRAG_SLOP_PX,
        cancelHoldForPan: () => this.#menus.cancelPress(),
        itemAt: (target, x) => {
          if (Platform.isPhone && sidebarEdge(x, this.scroller.win.innerWidth)) return null;
          if (target.closest(NO_DRAG) || this.#ctx.db.baseLocked()) return null;
          const card = target.closest<HTMLElement>('.buba-base-card[data-buba-open]');
          return card && this.#board.contains(card) ? card : null;
        },
        lift: (card) => {
          const at = this.#cardAt(card);
          return at ? this.#cardDrag(at.cell, card, at.file, at.key, true) : null;
        },
        menu: (card, x, y) => this.#cardMenu({ x, y, row: card }, true),
      },
      baseViewport(this.scroller),
    );
  }

  /** The cell, file and list key of a drawn card. */
  #cardAt(card: HTMLElement): { cell: Cell; file: TFile; key: string } | null {
    const path = card.dataset.bubaOpen ?? '';
    const file = this.#ctx.app.vault.getFileByPath(path);
    const cell = this.#cells.find((c) => c.el?.contains(card));
    return file && cell ? { cell, file, key: `k\u0001${path}` } : null;
  }

  /**
   * A card's drag, by the mouse or the finger: its ghost follows the point, the column under it shows where the card
   * would go, and the board scrolls near its edges. Made when the drag begins (the mouse moved, a finger lifted the
   * card): the card stays drawn until `end`, which writes the move when `drop` is true. A finger (`touch`) off the
   * board still aims at the nearest column; a mouse let go there cancels.
   */
  #cardDrag(from: Cell, card: HTMLElement, file: TFile, key: string, touch: boolean): CardDrag | null {
    if (!this.#data || !from.list) return null;
    const list = from.list;
    this.#dragFrom = from;
    list.pin(key);
    let ghost: HTMLElement | null = null;
    let target: HTMLElement | null = null;
    let hovered: HTMLElement | null = null;
    //                                                                                                       
    //                                                                 
    let bar: HTMLElement | null = null;
    /** The card the bar stands above (`null` — the end of the column): the place in the manual order (A5). */
    let before: string | null = null;
    const placeBar = (col: HTMLElement | null, y: number) => {
      if (!col) return void bar?.remove();
      const slots = [...col.querySelectorAll<HTMLElement>('.buba-base-card-slot')]
        .filter((slot) => !slot.contains(card))
        .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
      const box = col.getBoundingClientRect();
      const colList = col.querySelector<HTMLElement>('.buba-base-column-list');
      // Between two cards: the middle of the gap under the card above (its slot ends with an 8 px gap).
      const rects = slots.map((slot) => slot.getBoundingClientRect());
      const atIndex = dropBefore(y, rects);
      before = slots[atIndex]?.querySelector<HTMLElement>('.buba-base-card')?.dataset.bubaOpen ?? null;
      let at: number;
      if (rects[atIndex]) at = rects[atIndex].top - 4;
      else if (rects.length) at = rects[rects.length - 1]!.bottom - 4;
      else at = (colList ?? col).getBoundingClientRect().top + 2;
      bar ??= createDiv({ cls: 'buba-base-drop-bar' });
      if (bar.parentElement !== col) col.appendChild(bar);
      bar.setCssProps({ '--buba-base-drop-y': `${at - box.top}px` });
    };
    let dx = 0;
    let dy = 0;
    let raf = 0;
    let last: { x: number; y: number } | null = null;
    /** The column at the point and the bar in it; again after a scroll, as the board moved under the point. */
    const aim = () => {
      if (!last) return;
      const { x, y } = last;
      const view = baseViewport(this.scroller).getBoundingClientRect();
      // The column heads stick to the top: what scrolled under them is not seen and takes no card.
      const heads = this.#heads?.getBoundingClientRect().bottom ?? view.top;
      const floor = Math.max(heads, view.top);
      const hit = card.doc.elementFromPoint(x, y);
      const col = hit?.closest<HTMLElement>('.buba-base-column') ?? null;
      let next: HTMLElement | null = null;
      if (col && this.#board.contains(col) && y >= floor) next = col;
      else if (!hit?.closest('.buba-base-board-heads, .buba-base-lane-head')) {
        // Over no column — the gap between two, the scrollbar at the edge, or a finger off the board: the nearest.
        const cols = [...this.#board.querySelectorAll<HTMLElement>('.buba-base-column')];
        const rects = cols.map((c) => c.getBoundingClientRect());
        next = cols[aimAside(x, y, rects, view, floor, touch)] ?? null;
      }
      if (next !== hovered) {
        hovered = next;
        const cell = next && this.#cells.find((c) => c.el === next);
        target?.removeClass('is-drop');
        target = cell && acceptsMove(from, cell) ? next : null;
        target?.addClass('is-drop');
      }
      placeBar(target, Math.min(Math.max(y, floor), view.bottom));
    };
    let touchStartX: number | undefined;
    const autoscroll = () => {
      raf = 0;
      if (!last) return;
      const s = cardEdgeScroll(
        last.x,
        last.y,
        baseViewport(this.scroller).getBoundingClientRect(),
        touchStartX,
      );
      if (!s.x && !s.y) return;
      this.scroller.scrollBy(s.x, 0);
      scrollBox(this.scroller).scrollBy(0, s.y);
      aim();
      raf = window.requestAnimationFrame(autoscroll);
    };
    let started = false;
    return {
      start: (x, y) => {
        if (touch) touchStartX = x;
        started = true;
        const r = card.getBoundingClientRect();
        dx = x - r.left;
        dy = y - r.top;
        ghost = card.cloneNode(true) as HTMLElement;
        ghost.addClass('buba-base-card-ghost');
        ghost.setCssProps({ '--buba-base-ghost-w': `${r.width}px` });
        card.doc.body.appendChild(ghost);
        card.doc.body.addClass('buba-base-dragging');
        card.addClass('is-dragging');
        // Let the active card drag own movement until the finger releases it.
        this.scroller.addClass('buba-touch-carrying');
      },
      move: (x, y) => {
        last = { x, y };
        ghost?.setCssProps({
          '--buba-base-ghost-x': `${x - dx}px`,
          '--buba-base-ghost-y': `${y - dy}px`,
        });
        aim();
        if (!raf) raf = window.requestAnimationFrame(autoscroll);
      },
      end: (drop) => {
        this.#dragFrom = null;
        list.unpin(key);
        // A finger lifted the card and let go in place: the card stays as drawn, as its menu opens at it (Obsidian
        // closes a menu whose row is gone).
        if (!started) return;
        window.cancelAnimationFrame(raf);
        ghost?.remove();
        bar?.remove();
        card.doc.body.removeClass('buba-base-dragging');
        card.removeClass('is-dragging');
        this.scroller.removeClass('buba-touch-carrying');
        target?.removeClass('is-drop');
        list.invalidate(key);
        const to = drop && target ? this.#cells.find((c) => c.el === target) : undefined;
        if (to && acceptsMove(from, to)) {
          void this.#move(file, from, to, before);
          // Only a drop into another column needs horizontal reveal. Reordering within a partially
          // visible column preserves exactly where the person left the board.
          if (Platform.isPhone && to.column.key !== from.column.key) this.#showColumn(to.index);
        }
        this.#ctx.requestUpdate();
      },
    };
  }

  /** Scrolls the board sideways to the column at `index`, as a flick to it would. */
  #showColumn(index: number): void {
    const head = this.#heads?.children[index];
    if (!head) return;
    const view = baseViewport(this.scroller).getBoundingClientRect();
    const r = head.getBoundingClientRect();
    if (r.left >= view.left && r.right <= view.right) return;
    const pad = parseFloat(getComputedStyle(this.scroller).paddingLeft) || 0;
    this.scroller.scrollTo({ left: this.scroller.scrollLeft + r.left - view.left - pad, behavior: 'smooth' });
  }

  /**
   * A card moved to another cell, its values of the column and the lane written; dropped above `before` (`null` — at
   * the end; `undefined` — no place, «Move to…») in a view without a sort, it keeps that place: its manual order
   * key (A5, `buba-rank`) between its new neighbours. One step of undo.
   */
  async #move(file: TFile, from: Cell, to: Cell, before?: string | null): Promise<void> {
    const data = this.#data;
    const ctx = this.#ctx;
    const db = ctx.db;
    if (
      !data ||
      db.baseLocked() ||
      !this.#cells.includes(from) ||
      !this.#cells.includes(to) ||
      !acceptsMove(from, to)
    )
      return;
    const store = db.store;
    const keyOf = (f: TFile) => rankOf(store.frontmatter(f)[RANK_KEY], f.basename);
    const moved = to.column.key !== from.column.key || to.lane.key !== from.lane.key;
    const keys =
      before !== undefined && ctx.manualOrder()
        ? dropAt(
            to.entries.map((e) => ({ path: e.file.path, key: keyOf(e.file) })),
            { path: file.path, key: keyOf(file) },
            before,
          )
        : null;
    if (!moved && !keys) {
      // In its own column of a sorted view the sort keeps the order, as a list says (A5).
      if (before !== undefined && !ctx.manualOrder() && to.entries.length > 1)
        new Notice(t('sortedNoReorder'));
      return;
    }
    // The new places of the cards are shown at once, before the column's value is written: the board drew the card
    //                                                                                                            
    const ranks = [...(keys ?? [])].flatMap(([path, key]) => {
      const row = ctx.app.vault.getFileByPath(path);
      return row ? [{ row, after: { [RANK_KEY]: key } }] : [];
    });
    // What each note holds now, not the key shown ahead: the undo takes the cards back to it.
    const was = new Map(ranks.map(({ row }) => [row.path, store.frontmatter(row)[RANK_KEY]]));
    const ahead = ranks.length ? store.showAhead(ranks) : null;
    try {
      await historyOf(db.store).batch(async (step) => {
        if (to.column.key !== from.column.key)
          await db.moveToGroup(file, data.prop, from.column.key, to.column.key, to.column.sample, step);
        if (data.laneProp && to.lane.key !== from.lane.key)
          await db.moveToGroup(file, data.laneProp, from.lane.key, to.lane.key, to.lane.sample, step);
        for (const [path, key] of keys ?? []) {
          const f = ctx.app.vault.getFileByPath(path);
          if (!f) continue;
          let ok = false;
          try {
            await store.write(f, RANK_KEY, key);
            ok = true;
          } finally {
            ahead?.done(f, ok);
          }
          step.record({ kind: 'key', store, file: f, key: RANK_KEY, before: was.get(f.path), after: key });
        }
      });
      if (keys) ctx.redraw();
    } catch (error) {
      new Notice(t('moveFailed', { error: String(error) }));
    } finally {
      ahead?.rest();
    }
  }
}
