//                                                                                                              
// Obsidian Bases. Filters, sorts, formulas and summaries are computed by Bases; the view groups, shows and edits. Only
//                                                                                                                   
//                                                                                                                    
// 11). A module registers it under its own view type over its own collection root (Bases: `buba-base` over
// `__buba-data/bases`) and gives it its hooks for what only the module knows: opening a row page, quick add,
// the row templates menu and the menu of a base inline on a page.
import { t as tr } from '../../../core/i18n/dict/bases-roles.ts';
import { ChoiceModal } from './confirm.ts';
import { openRoleWindow } from './role-window.ts';
import { importCsv } from './csv-import.ts';
import { scopeRowsScan } from './scoped-scan.ts';
import { Menu, Notice, Platform, setIcon, type App, type QueryController, type TFile } from 'obsidian';
import { RedrawPace, windowClock } from '../../../core/layout/redraw-pace.ts';
import { drawingChanged, ValueIds } from '../../../core/bases/drawn-key.ts';
import { sameValue } from '../../../core/bases/backup.ts';
import { StepGone } from '../../../core/bases/history.ts';
import {
  fullProp,
  isDateLike,
  isStampType,
  MARK_PROP,
  noteKey,
  TITLE_PROP,
  READ_ONLY_TYPES,
  type FieldSchema,
  type FieldType,
} from '../../../core/bases/fields.ts';
import { keysInFilter, type LinkWriter } from '../../../core/bases/filters.ts';
import {
  scopedConditions,
  withScopedConditions,
  hereYaml,
  herePath,
  isHerePath,
  relatedHereOf,
  retargetEmbeds,
  withRelatedHere,
} from '../../../core/bases/embed-here.ts';
import { newId } from '../../../core/bases/ids.ts';
import { initialRowTitle, type RowCreation } from '../../../core/bases/row-creation.ts';
import { creationDefaults } from '../../../core/bases/creation-defaults.ts';
import { rowLink } from '../../../core/bases/links.ts';
import {
  arrangeGroups,
  prefsWhileSearching,
  BOARD_GROUPS_MAX,
  boardFromBoardBy,
  datePeriodKey,
  datePeriodStart,
  datePeriodLabel,
  dateBucketLabel,
  letterKey,
  statusGroupKey,
  statusGroupOrder,
  statusGroupSample,
  bucketDate,
  DATE_BUCKETS,
  dateBucket,
  capGroups,
  OTHER_GROUP,
  defaultGroupOrder,
  groupPrefsData,
  groupRows,
  movedValue,
  NO_VALUE,
  parseGroupPrefs,
  toggleGroup,
  valueKeys,
  type GroupPrefs,
} from '../../../core/bases/groups.ts';
import { optionColorCss, optionColorName } from '../../../core/bases/colors.ts';
import {
  firstMatch,
  hitColor,
  parseRules,
  rulesData,
  type ColorRule,
} from '../../../core/bases/conditional.ts';
import {
  blindRaw,
  countRules,
  matchFilter,
  ownGroup,
  usesOp,
  exprType,
  splitFilter,
  unifyFilter,
  parseFilter,
  type FieldInfo,
  type FilterGroup,
  type FilterNode,
} from '../../../core/bases/filter-tree.ts';
import { needsOwnSort, sortKey, sortRows } from '../../../core/bases/own-sort.ts';
import {
  groupLabel,
  parsePriority,
  priorityLabel,
  statusLook,
  statusOption,
  type StatusGroup,
} from '../../../core/bases/status.ts';
import { arrange, flatRows, subitemValues, type SubitemsInclude } from '../../../core/bases/subitems.ts';
import { ItemDisclosure, itemDisclosureKey } from '../../../core/bases/item-disclosure.ts';
import { civilToday, parseCivil, weekStart, type CivilDate } from '../../../core/bases/dates.ts';
import { INDEXING_NOTE_ROWS, overRowsLimit, ROWS_SOFT_LIMIT } from '../../../core/bases/limits.ts';
import { obsidianIndexing } from '../environment.ts';
import { parseLink } from '../../../core/bases/links.ts';
import {
  listPropertyOrder,
  moveItem,
  phoneListPropertyOrder,
  shownProps,
} from '../../../core/bases/order.ts';
import { reachable, shownPlace, type ViewAt } from '../../../core/bases/view-list.ts';
import { openModeOf, type OpenMode } from '../../../core/bases/page.ts';
import { BASE_DRAWN_EVENT, BASES_DIR, locateIn, rowsFilter, VIEW_TYPE } from '../../../core/bases/paths.ts';
import { formatMaybeNumber, formatNumber, intlLanguage, plainText } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { BasesHostView, valueText, type Entry, type ScrollPlace } from '../api.ts';
import { keepFieldAboveKeyboard } from './keyboard.ts';
import type { BasesStore } from '../store.ts';
import { renameBase } from '../section.ts';
import { rowActionsMenu } from './row-actions-menu.ts';
import type { RowMenuAt } from '../../row-menus.ts';
import {
  addView,
  changeTab,
  createBaseYaml,
  replayTab,
  type TabAction,
  freeViewName,
  moveView,
  readBaseYaml,
  renamePropInFiles,
  renameView,
  writeBaseYaml,
} from '../yaml.ts';
import { BoardLayout, boardAdd, type BoardData } from './board-layout.ts';
import { openFormulaEditor } from './formula-edit.ts';
import { editValue, onDatesChange, optionLabel, pill, showDate } from './cells.ts';
import { exportText } from './export.ts';
import { badgeKey, onRowComments } from './comments.ts';
import type {
  CardLayout,
  CardSize,
  GroupData,
  ListDensity,
  RowDrop,
  RowPosition,
  RowTint,
  ViewCtx,
} from './ctx.ts';
import { Db, type ViewAccess } from './db.ts';
import { makeSortable } from './drag.ts';
import { redrawsHeld, redrawWhenReleased } from './mass-edit.ts';
import { openIconPicker, renderIcon } from './icon.ts';
import {
  createProperty,
  openNewProperty,
  LAYOUTS,
  openFieldMenu,
  openViewSettings,
  type GroupListItem,
  type Layout,
  type MenuHost,
} from './menus.ts';
import { openFilterPanel, type FilterParent } from './filter-panel.ts';
import { menuRow, Popover, popHeader } from './popover.ts';
import { openResultsMenu, type ResultsMenu } from './results-menu.ts';
import type { TaskDraftHost } from './task-draft-host.ts';
import { createAtTableEnd } from './drop-executor.ts';
import { historyOf, onOrderUndone, type Change } from './history.ts';
import { duplicateRow } from '../row-duplicate.ts';
import { RowsController, viewGrouping } from './row-select.ts';
import {
  appendMobileToolbarActions,
  availableResultsItem,
  clickNative,
  mountMobileToolbar,
  refocusListSearch,
  openMobileTemplates,
  openMobileViews,
  openMobileSelectionActions,
  unmountMobileToolbar,
} from './mobile-toolbar.ts';
import { isRank, keyAfter, RANK_KEY, RankOrder, rankOf } from '../../../core/bases/rank.ts';
import {
  carryTitle,
  dropCarry,
  ownsCarry,
  type Carry,
  RowsLayout,
  takeCarry,
  TITLE_COLUMN_MIN,
  type NestedEntry,
} from './rows-layout.ts';
import { priorityMark, statusMark } from './status-cell.ts';
import { renameInRules } from './rules.ts';
import type { VirtualList } from './virtual-list.ts';
import { defaultTemplate, rowFromTemplate, type RowTemplate } from '../row-templates.ts';
import {
  createdInPage,
  returningToPage,
  isCreatedRow,
  savingPageTitle,
  scrollBox,
  type CreatedRow,
} from './created-row.ts';
import './created-row.css';
import { baseViewport, verticalViewport } from './scroll-axis.ts';
import { watchPhoneTableKeyboard } from './table-keyboard.ts';
import './view.css';
import { told } from './refused.ts';
import { rule } from '../../ui/rule.ts';
import { asSegments, barTarget } from '../../ui/bar-button.ts';
import {
  barFolded,
  barNeeds,
  planBar,
  type BarFit,
  type BarMeasure,
  type BarState,
} from '../../../core/bases/bar-plan.ts';

const WIDTH: Partial<Record<FieldType, number>> = {
  title: 280,
  status: 140,
  priority: 110,
  rollup: 140,
  number: 120,
  select: 140,
  multi: 180,
  relation: 180,
  files: 200,
  date: 130,
  checkbox: 70,
  url: 180,
  email: 200,
  phone: 160,
  formula: 140,
};

/** Least time between two redraws of a view while Obsidian indexes the vault. */
const INDEXING_REDRAW_MS = 2_000;

/** Types a board can be split into columns by: values a moved card can write. */
const BOARD_TYPES: readonly FieldType[] = [
  'select',
  'multi',
  'tags',
  'checkbox',
  'text',
  'number',
  'date',
  'url',
  'relation',
  'status',
  'priority',
];

/** Views and properties whose board was capped at `BOARD_GROUPS_MAX` groups: said once. */
const toldCapped = new Set<string>();

/** Bases whose size warning was shown in this session: once per base. */
/** Views already told that Obsidian's filter names a computed property (key: base, view, properties). */
const warnedBlind = new Set<string>();
/**
 * The manual order of each base's rows, kept for all its views between their redraws (`#manualOrder`, G40): per
 * store, the bases last shown, a deleted or renamed note dropped from each.
 */
const rankOrders = new WeakMap<BasesStore, Map<string, RankOrder>>();
/** How many bases' manual orders are kept: the least recently shown goes first. */
const RANK_BASES_KEPT = 4;

function rankOrderOf(store: BasesStore, baseId: string): RankOrder {
  let bases = rankOrders.get(store);
  if (!bases) {
    const kept = new Map<string, RankOrder>();
    rankOrders.set(store, (bases = kept));
    store.onGone((path) => {
      for (const order of kept.values()) order.forget(path);
    });
  }
  const order = bases.get(baseId) ?? new RankOrder();
  bases.delete(baseId);
  bases.set(baseId, order);
  if (bases.size > RANK_BASES_KEPT) bases.delete(bases.keys().next().value!);
  return order;
}
const warnedLarge = new Set<string>();
/** How often a view checks whether Obsidian has finished indexing, while it says it has not. */
const INDEXING_CHECK_MS = 1000;
/** Let Bases' normal 50 ms notify arrive before asking for a missing final projection. */
const INDEXED_DRAW_RETRY_MS = 100;

/** How a row page opens from a view: the view's data for the window, and where it was opened from. */
export interface RowOpenOpts {
  /** The view's own data, for the window: labels and property order of that view. */
  db?: Db;
  props?: () => string[];
  focusTitle?: boolean;
  /** A full page in a new tab (the middle button, «Open in new tab»). */
  newTab?: boolean;
  /** Rows of the view it was opened from, in the view's order: the window's ↑ ↓ go through them. */
  siblings?: () => string[];
  /** The window in the center closed on this row (↑ ↓ may have gone on from the one it opened with). */
  closed?: (file: TFile) => void;
  /** Opened by Space: Space closes the window again (G02 review UI3). */
  spaceCloses?: boolean;
}

/** What the templates menu beside «New» needs from a view. */
export interface TemplatesHost {
  app: App;
  store: BasesStore;
  baseId: string;
  refused(): boolean;
  /** A new row: from `template`, or empty (`null`). */
  newRow(template: RowTemplate | null): void;
  /** Optional single-line task creation, evaluated when the menu opens. */
  quickAdd?(): void;
  canQuickAdd?(): boolean;
}

/** What a quick add window gets: the view's base, and the values its filters give a new row. */
export interface QuickAddHost {
  app: App;
  store: BasesStore;
  db: Db;
  /** The new row is kept in sight in the view, as one made by «New». */
  made: (file: TFile) => void;
  preset: Record<string, unknown>;
}

/** What only the module knows, given to its view (engine.md E5): no branch of the view names a module. */
export interface ViewHooks {
  /** Opens a row's page in `mode`: the module's own page (Bases: `src/bases/row-open.ts`). */
  openRow: (app: App, file: TFile, mode: OpenMode, opts?: RowOpenOpts) => Promise<void>;
  /**
   * Opens a file a view links to: a row of this view's base through `own.open`, a row of another collection where
   * its module says, anything else as a file.
   */
  openAnyRow: (
    app: App,
    file: TFile,
    own: { db: Db; open: (file: TFile) => void | Promise<void> },
  ) => Promise<void>;
  /** Quick add beside «New», for the bases `shows` answers (Bases: a base made from «Tasks», stage 6). */
  quickAdd?: { shows: (store: BasesStore, baseId: string) => boolean; open: (host: QuickAddHost) => void };
  taskDraft?: { shows(store: BasesStore, baseId: string): boolean; open(host: TaskDraftHost): Promise<void> };
  /** The arrow beside «New»: the base's row templates (Bases D-6). */
  templatesButton?: (host: TemplatesHost, after: HTMLElement) => void;
  /** «…» of a base inline on a page: open it, make it a sub-page (Bases E7); `more` adds the view's own items. */
  embedMenu?: (app: App, anchor: HTMLElement, baseId: string, more?: (pop: Popover) => void) => void;
}

export interface ViewDeps {
  store: BasesStore;
  /** Whether the module is on (Settings → Buba): off, the view says so instead of drawing. */
  enabled: () => boolean;
  /** The view type the module registers with Bases (engine.md E4): `buba-base` for Bases, the default. */
  viewType?: string;
  /** The collection root of the view's bases: the store's root, the default (Bases: `__buba-data/bases`). */
  root?: string;
  hooks: ViewHooks;
  /* 
                                                                                                                     
                                                                     
   */
  gone?: () => boolean;
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* 
                                                                                                                      
                                                                                                                      
                                                                                                                   
                                                                                                                    
                                                                                                                     
                                                                                                                          
                                                                           
 */
export function resultCountText(text: string, drawn: number | null = null): string | null {
  const first = /^\s*(\d[\d\s\u00a0\u202f]*?)\s*[^\d\s]/.exec(text);
  if (first) return t('resultCount', { count: drawn ?? Number(first[1]!.replace(/\D/g, '')) });
  const inside = /\d(?:[\d,.\u00a0\u202f ]*\d)?/.exec(text);
  const said = drawn === null ? '' : new Intl.NumberFormat(intlLanguage()).format(drawn);
  //                                                                                                               
  if (!inside) return drawn !== null && /:\s*$/.test(text) ? `${text.trimEnd()} ${said}` : null;
  if (drawn === null) return text;
  return text.slice(0, inside.index) + said + text.slice(inside.index + inside[0].length);
}

/** Each of Obsidian's result counts: the count of the view that has the header now, and the watch on its text. */
const resultCounts = new WeakMap<HTMLElement, { drawn: () => number | null; watch: MutationObserver }>();

/**
 * Says Obsidian's result count `el` with the rows `drawn` — again whenever Obsidian writes it anew. The header is
 * the leaf's, shared by the views Bases builds one after another: the last view to call this owns the count.
 * Returns what stops the watch.
 */
export function sayResultCount(el: HTMLElement, drawn: () => number | null): () => void {
  const say = () => {
    const want = resultCountText(el.textContent ?? '', resultCounts.get(el)?.drawn() ?? null);
    if (want !== null && want !== el.textContent) el.setText(want);
  };
  let held = resultCounts.get(el);
  if (held) held.drawn = drawn;
  else {
    const watch = new MutationObserver(say);
    watch.observe(el, { childList: true, characterData: true, subtree: true });
    resultCounts.set(el, (held = { drawn, watch }));
  }
  say();
  const mine = held;
  return () => {
    if (mine.drawn !== drawn) return;
    mine.watch.disconnect();
    resultCounts.delete(el);
  };
}

/** Obsidian's elements that show the count of a base's results: the search row's and the toolbar's «Results». */
const RESULT_COUNTS = [
  '.bases-search-row .document-search-count',
  '.bases-toolbar-results-menu .text-button-label',
];

/** How long a row just made waits for Bases to take it before it counts as left out by the filter. */
const KEPT_WAIT_MS = 1500;
/**
 * How far off the screen a view is «away»: farther than the list draws beyond the screen (virtual-list.ts, 600 px),
 * so a view drawn there once has nothing more to draw until it comes nearer.
 */
const AWAY_PX = 800;

/* 
                                                                                                                   
                                                                                                                  
                                                                                                                    
                                                                                        
 */
const HEADER_HOST = 'buba-base-host';

/* 
                                                                                                                      
                                                                                                                   
                                                                                                     
 */
export function tabsRoom(tabs: HTMLElement): number {
  const bar = tabs.parentElement;
  if (!bar) return tabs.clientWidth;
  const left = tabs.getBoundingClientRect().left;
  let next = tabs.nextElementSibling as HTMLElement | null;
  while (next && next.offsetParent === null) next = next.nextElementSibling as HTMLElement | null;
  const style = bar.ownerDocument.defaultView?.getComputedStyle(bar);
  const gap = next ? parseFloat(style?.columnGap ?? '') || 0 : 0;
  // The next item's margin is the gap between the groups, not the strip's room: counted, a tab that ran ~8 px past the
  // strip was taken as fitting, and the strip scrolled under «+» (C12, live pass 15.11).
  const margin = next
    ? parseFloat(bar.ownerDocument.defaultView?.getComputedStyle(next).marginInlineStart ?? '') || 0
    : 0;
  const end = next
    ? next.getBoundingClientRect().left - gap - margin
    : bar.getBoundingClientRect().right - (parseFloat(style?.paddingRight ?? '') || 0);
  return Math.max(tabs.clientWidth, Math.floor(end - left));
}

const disclosureViews = new WeakMap<App, Set<BubaBaseView>>();

export class BubaBaseView extends BasesHostView implements MenuHost, ViewCtx {
  type: string = VIEW_TYPE;
  db: Db;
  readonly #deps: ViewDeps;
  /** The collection root of this view's bases (`ViewDeps.root`). */
  readonly #base: string;
  readonly #root: HTMLElement;
  /** Chosen rows, the view's keys and dragging rows (row-select.ts). */
  readonly #rows: RowsController;
  /** A new row whose title is to be edited in place once it is drawn (A2), and since when it waits. */
  #editNew: { path: string; since: number; carry?: Carry; next: (file: TFile) => Promise<void> } | null =
    null;
  #editRequest = 0;
  /** Table writes can finish after unload; their own titles still save, without reopening the row. */
  #closed = false;
  readonly #localCreates = new WeakMap<
    RowCreation,
    {
      file?: TFile;
      resume?: () => Promise<TFile>;
      recorded: boolean;
      change?: Change;
      initialized: boolean;
      placed: boolean;
      linked: boolean;
      baseId: string;
      filter: string;
      title: string;
      values: Record<string, unknown>;
      body: string;
      template: RowTemplate | null;
      rank: string | null;
    }
  >();
  readonly #localCreatingPaths = new Set<string>();
  #layout: RowsLayout | BoardLayout | null = null;
  /** A scroll place back or forward gave (`restoreScrollPlace`), until the rows it is for are drawn. */
  #beforeSearch: { context: string; place: ReturnType<RowsLayout['searchPlace']> } | null = null;
  #placeToRestore: (ScrollPlace & { until: number }) | null = null;
  /**
   * The place of a layout just replaced by one of the same kind, put back once the new one has its rows: made
   * empty, it cannot scroll yet — a card dropped where it rewrote the manual order drew the board anew at its start.
   */
  #keptPlace: ScrollPlace | null = null;
  /** The view the rows on screen are of: Bases keeps this view object when another view of the same kind is chosen. */
  #drawnView: string | null = null;
  /** The view renamed here, old name and new: the same view, its place stays. */
  #renamed: [string, string] | null = null;
  #shape = '';
  #layoutEpoch = 0;
  #cancelUpdate: (() => void) | null = null;
  /** Rows the own filter hides, for the notes bar drawn again while Obsidian indexes. */
  #hidden = 0;
  #indexingCheck = 0;
  /** A redraw was slowed while Obsidian indexed: one more is drawn when it is done. */
  #heldForIndexing = false;
  /** When the view was last drawn (0 — never yet). */
  #drawnAt = 0;
  /** The view's setup when it was last drawn (`#setup`). */
  #drawnSetup: string | null = null;
  #dataOnlyDraw = false;
  #nativeRevision = 0;
  #waitingRevision: number | null = null;
  #indexedDrawRetry = 0;
  #indexIdleSeen = false;
  #indexedRefreshIssued = false;
  /* 
                                                                                                                  
                                                                                                                  
                                                                                                                     
                                                                                  
   */
  #paceOf: RedrawPace | null = null;
  get #pace(): RedrawPace {
    return (this.#paceOf ??= new RedrawPace({
      clock: windowClock(window),
      visible: () => this.#onScreen,
      floor: () => (this.#dataOnlyDraw && obsidianIndexing(this.app) ? INDEXING_REDRAW_MS : 0),
      draw: () => this.#render(),
    }));
  }
  /** The view has a size: a background tab, or a closed sidebar, has none. */
  #onScreen = true;
  /** Bumped when field descriptions change: every row is drawn anew. */
  #epoch = 0;
  #dataEpoch = 0;
  /** A row's frontmatter as a number that changes with its values (`rowVersion`). */
  readonly #shownValues = new ValueIds();
  #computed: string[] = [];
  readonly #owner = Math.random().toString(36).slice(2);
  readonly #resultsButtons = new WeakSet<HTMLElement>();
  readonly #searchControls = new WeakSet<HTMLElement>();
  #resultsPopup: ResultsMenu | null = null;
  #byPath = new Map<string, Entry>();
  #fieldToEdit: string | null = null;
  #unsubscribe: (() => void) | null = null;
  #tabsShape = '';
  /** Width of the tab strip at the last check: the active tab is brought into sight when it changes. */
  #tabsWidth = -1;
  #resize: ResizeObserver | null = null;
  /* 
                                                                                                                      
                                                                                                                 
                                                                                                                       
   */
  #fit: BarFit | null = null;
  #barNeeds: readonly number[] | null = null;
  #barKey = '';
  #barObserver: ResizeObserver | null = null;
  #barWatched: HTMLElement | null = null;
  #barMigrated: (() => void) | null = null;
  /** Bumped by Obsidian's `css-change` (font, theme, snippet): the bar's parts are measured again. */
  #cssEpoch = 0;
  /** Conditional color rules of this view and the day they are checked against, read on every redraw. */
  #rules: ColorRule[] = [];
  #today: CivilDate = civilToday();

  readonly #restoreScan: () => void;

  constructor(controller: QueryController, containerEl: HTMLElement, deps: ViewDeps) {
    super(controller);
    this.#deps = deps;
    this.type = deps.viewType ?? VIEW_TYPE;
    this.#base = (deps.root ?? deps.store.root).replace(/\/+$/, '');
    this.#restoreScan = scopeRowsScan(controller, this.app, this.#base);
    const access: ViewAccess = {
      displayName: (prop) => this.displayName(prop),
      setDisplayName: (prop, name) => this.setDisplayName(prop, name),
      getOrder: () => this.getOrder(),
      deviceOrder: {
        getOrder: () => (this.layout() === 'list' ? this.#shownForLayout() : this.getOrder()),
        setOrder: (order) => {
          this.#writeColumnOrder(order, this.layout() === 'list' && Platform.isPhone);
        },
      },
      removeViewPropertySettings: (prop) => {
        const counts = this.relationCountProps();
        if (counts.includes(prop))
          this.set(
            'relationCountProps',
            counts.filter((p) => p !== prop),
          );
        const order = this.get('phonePropertyOrder');
        if (Array.isArray(order) && order.some((p) => typeof p === 'string' && fullProp(p) === prop))
          this.set(
            'phonePropertyOrder',
            order.filter((p) => typeof p === 'string' && fullProp(p) !== prop),
          );
      },
      setOrder: (order) => this.setOrder(order),
      declaredProps: () => [
        ...this.declaredProps(),
        ...this.allProperties.filter((p) => !p.startsWith('note.')),
      ],
      computed: (file, prop) => this.#byPath.get(file.path)?.text(prop) ?? '',
      showsNewProps: () => this.layout() === 'table',
      gone: () => !!deps.gone?.(),
      valuePickerScope: () => this.#valuePickerScope(),
      fieldHost: (originRoot) =>
        !this.#closed &&
        !deps.gone?.() &&
        (!originRoot || originRoot === this.#root) &&
        this.#baseId() === this.db.baseId
          ? this
          : undefined,
      renameInRules: (edit) => renameInRules(this.app, this.baseFile(), edit),
      renamePropInFile: (from, to) => {
        // This view's own copy first: Obsidian keeps the view in memory and writes it back to the file, and a
        // column added a moment ago is still in that pending write — a rename made only in the file was lost
        // (stage 5: a new property renamed at once kept its old column).
        const order = this.getOrder();
        const same = (p: string) => fullProp(p) === fullProp(from);
        if (order.some(same)) this.setOrder(order.map((p) => (same(p) ? to : p)));
        const counts = this.relationCountProps();
        if (counts.some(same))
          this.set(
            'relationCountProps',
            counts.map((p) => (same(p) ? fullProp(to) : p)),
          );
        const phone = this.get('phonePropertyOrder');
        if (Array.isArray(phone)) {
          const properties = phone.filter((p): p is string => typeof p === 'string');
          if (properties.some(same))
            this.set(
              'phonePropertyOrder',
              properties.map((p) => (same(p) ? to : p)),
            );
        }
        // Then every `.base` file showing the base: its own, views on pages, tabs of row pages (S3-5).
        return renamePropInFiles(this.app, this.db.baseId, from, to, this.baseFile(), this.#base);
      },
    };
    this.db = new Db(this.app, deps.store, this.#baseId(), access, (f) => this.openRow(f));
    // Its store's collection root: the commands «Undo in base» / «Redo in base» take the stack its Ctrl+Z takes.
    this.#root = containerEl.createDiv({ cls: 'buba-base', attr: { 'data-buba-root': deps.store.root } });
    this.#rows = new RowsController({
      app: this.app,
      db: this.db,
      store: deps.store,
      root: this.#root,
      order: () => this.#layout?.order() ?? [],
      boardOrder: (card) => (this.#layout instanceof BoardLayout ? this.#layout.cardOrder(card) : undefined),
      manual: () => !this.getSort().length,
      dropView: () => this.rowDropView(),
      activeDropView: () => this.config,
      sortDrop: () => {
        const target = this.rowDropView();
        if (!target || !this.config) return undefined;
        const sort = structuredClone(this.getSort());
        return {
          target,
          config: this.config,
          sort,
          labels: sort.map(({ property }) => this.displayName(property)),
          state: JSON.stringify([
            this.filters('view'),
            this.filters('base'),
            this.groupBy(),
            this.groupDirection(),
            this.get('bubaFilter'),
            this.get('groupPrefs'),
            this.layout(),
            this.searchText(),
          ]),
        };
      },
      openDropSort: (done) => this.#openDropSort(done),
      onDropViewChanged: (changed) => this.onRowDropViewChanged(changed),
      sortLocked: () => this.locked(),
      selectionChanged: () => this.#refreshMobileToolbar(),
      nested: () => !!this.db.subitemsField() && this.db.subitemsMode().show === 'nested',
      dropContextRows: (group) =>
        this.#layout instanceof RowsLayout ? this.#layout.dropContextRows(group) : [],
      dropContextGroups: (path) =>
        this.#layout instanceof RowsLayout ? this.#layout.dropContextGroups(path) : undefined,
      dropDepth: (path, group) =>
        this.#layout instanceof RowsLayout ? this.#layout.dropDepth(path, group) : null,
      scroller: () => (this.#layout instanceof RowsLayout ? baseViewport(this.#layout.scroller) : null),
      current: () => !this.#deps.gone?.() && this.#root.isConnected,

      groupAt: (vkey) => (this.#layout instanceof RowsLayout ? this.#layout.groupAt(vkey) : null),
      groupsOf: (path) => (this.#layout instanceof RowsLayout ? this.#layout.groupsOf(path) : []),
      grouping: (g) =>
        viewGrouping(g, this.groupBy() ? fullProp(this.groupBy()!) : null, (p) => this.db.schema(p).type),
      shown: () => this.shown(),
      redraw: () => this.redraw(),
      duplicate: (files) => void this.duplicateRows(files),
      layout: () => (this.#layout instanceof RowsLayout ? this.#layout : null),
      indexOf: (path) =>
        this.#layout instanceof RowsLayout
          ? this.#layout.indexOf(path)
          : (this.#layout?.order().indexOf(path) ?? -1),
      // Space opens the window in the center even where the view opens rows on a full page (G20, as Linear's peek).
      peek: (file, closed) => this.openRow(file, { mode: 'center', closed, spaceCloses: true }),
      open: (file) => this.openRow(file),
      cellText: (file, prop) =>
        exportText(this.db, file, prop) ?? this.#byPath.get(file.path)?.text(prop) ?? '',
    });
  }

  /** The base this view shows: the folder of its `.base` file, else the rows folder its filter names. */
  #baseId(): string {
    const file = this.baseFile();
    // A tab of a row page lives in the page's base folder but shows another base: that one is in its filter.
    const where = file ? locateIn(this.#base, file.path) : null;
    if (where && where.kind !== 'tab') return where.baseId;
    const text = JSON.stringify(this.filters('base') ?? '');
    return new RegExp(`${escapeRe(this.#base)}/([0-9a-z]+)/rows`).exec(text)?.[1] ?? '';
  }

  /** Bases' recompute of the data, held while Obsidian indexes and the drawn view waits for the end (R5B-2). */
  #notify: { flush(): boolean; off(): void } | null = null;
  #notifyPoll = 0;

  override onload(): void {
    this.register(this.#watchDisclosure());
    this.#notify = this.holdNotify(() => {
      // A view Bases has replaced holds nothing: its wrapper may still sit under the new view's.
      if (!this.#notify) return false;
      const hold = obsidianIndexing(this.app) && this.#sameSetup();
      // Indexing can end without a `resolved` after it: the held recompute is made once it is over anyway.
      if (hold && !this.#notifyPoll)
        this.#notifyPoll = window.setInterval(() => {
          if (obsidianIndexing(this.app)) return;
          window.clearInterval(this.#notifyPoll);
          this.#notifyPoll = 0;
          this.#notify?.flush();
        }, INDEXING_CHECK_MS);
      return hold;
    });
    this.register(() => {
      window.clearInterval(this.#notifyPoll);
      this.#notify?.flush();
      this.#notify?.off();
      this.#notify = null;
    });
    this.#decorateHeader();
    this.#rows.attach((el, type, fn, capture) =>
      this.registerDomEvent(el, type as keyof HTMLElementEventMap, fn, { capture: !!capture }),
    );
    this.register(
      onDatesChange(() => {
        this.#epoch++;
        this.#rerender();
      }),
    );
    this.#unsubscribe = this.#deps.store.onChange((baseId) => {
      const file = this.baseFile();
      if (baseId !== this.db.baseId && (!file || locateIn(this.#base, file.path)?.baseId !== baseId)) return;
      this.#epoch++;
      this.#rerender();
    });
    // Relations and rollups follow the relation index: a link made in another base, a related row's status.
    const relations = this.#deps.store.relations;
    if (relations)
      this.register(
        relations.onChange((paths) => {
          if (!paths) this.#epoch++;
          if (!paths || paths.some((p) => this.#byPath.has(p))) this.#dataChanged();
        }),
      );
    // A comment added or marked done on a row redraws that row's mark (its version includes the mark). A base with
    //                                                                                                               
    this.register(
      onRowComments((paths) => {
        const dir = `${this.db.rowsFolder()}/`;
        if (!paths.some((p) => p.startsWith(dir))) return;
        if (this.db.store.field(this.db.baseId, MARK_PROP)) this.#dataChanged();
        else this.requestUpdate();
      }),
    );
    // Indexing done: one redraw with everything Obsidian has read, at once rather than after the slowed gap.
    this.registerEvent(
      this.app.metadataCache.on('resolved', () => {
        if (obsidianIndexing(this.app)) return;
        // Bases' held recompute: its data update draws the view.
        const flushed = this.#notify?.flush() ?? false;
        if (!this.#heldForIndexing || flushed) {
          this.#heldForIndexing = false;
          return;
        }
        this.#heldForIndexing = false;
        this.#rerender(true);
        this.#pace.retime();
        this.#joinUpdate();
      }),
    );
    // A changed row is drawn again at once from its new frontmatter: Bases reports the change only after its own
    // query (~0.2 s on 50 000 rows); its order and groups follow with that report.
    this.registerEvent(
      this.app.metadataCache.on('changed', (file) => {
        // While Obsidian indexes, `changed` is its first read of a row, not an edit: drawn once indexing ends.
        if (file.parent?.path === this.db.rowsFolder() && !obsidianIndexing(this.app)) this.requestUpdate();
      }),
    );
    // A note deleted or renamed away: the values kept for the sums under the columns drop it.
    this.register(
      this.#deps.store.onGone((path) => {
        this.db.forgetRow(path);
        this.#rows.checkDropContext();
      }),
    );
    // A value the module has just written is drawn at once, even while the cache is behind (indexing).
    this.register(
      this.#deps.store.onRowWrite((file) => {
        if (file.parent?.path === this.db.rowsFolder()) this.requestUpdate();
      }),
    );
    // Ctrl+Z or Ctrl+Shift+Z of a drag in the manual order: the rows stand in their order again (audit 31.10).
    this.register(onOrderUndone(() => this.redraw()));
    //                                                                                                             
    //                                                                                                         
    this.registerEvent(
      this.app.workspace.on('css-change', () => {
        this.#shape = '';
        this.#cssEpoch++;
        this.#composeBar();
        this.redraw();
      }),
    );
    this.#listenScroll();
    this.#resize = new ResizeObserver(([entry]) => {
      // Off screen and back (a tab chosen, a sidebar opened): the size says so. A change owed meanwhile is drawn
      // once now; nothing is laid out while there is no size.
      const box = entry?.contentRect;
      // An inline Bases view has no height until its first draw.
      this.#onScreen =
        !!box &&
        box.width > 0 &&
        (box.height > 0 || (!this.#drawnAt && !!this.#root.closest('.internal-embed, .block-language-base')));
      if (!this.#onScreen) return;
      this.#pace.shown();
      // Moved to a pop-out window (or back): its document's scrolls are listened to from now on.
      this.#listenScroll();
      this.requestUpdate();
    });
    this.#resize.observe(this.#root);
    if (Platform.isMobile && this.embedKind() === 'own')
      this.register(watchPhoneTableKeyboard(this.#root.ownerDocument));
    // A phone: a cell or a list's value being typed in low in the rows went under the keyboard, out of sight (audit
    // 31.10); the rows keep it above the keyboard, as a row's page does (R7-2).
    if (Platform.isMobile)
      this.register(
        // Only a row/document page reserves bottom padding. In a base the focused field scrolls
        // normally; changing an inherited page variable here would restyle every visible row.
        keepFieldAboveKeyboard(
          this.#root,
          () => (this.#layout ? scrollBox(this.#layout.scroller) : null),
          false,
        ),
      );
  }

  override onunload(): void {
    this.#restoreScan();
    this.#closed = true;
    this.#stopReveal?.();
    this.#finishPendingCreation();
    dropCarry(this.#root);
    this.#clearIndexedDraw();
    this.#resultsPopup?.close();
    this.#paceOf?.stop();
    window.clearTimeout(this.#indexingCheck);
    window.clearTimeout(this.#waitTimer);
    this.#waitTimer = 0;
    this.#cancelUpdate?.();
    window.cancelAnimationFrame(this.#tabsFrame);
    this.#resize?.disconnect();
    this.#unsubscribe?.();
    this.#layout?.destroy();
    this.#layout = null;
    this.#rows.destroy();
    const h = this.headerEl();
    this.#unwatchBar();
    if (h && h.dataset.bubaBaseOwner === this.#owner) {
      unmountMobileToolbar(h);
      // A native Base shown next in this leaf gets its header back as Obsidian drew it.
      delete h.dataset.bubaFit;
      h.parentElement?.querySelector(':scope > .buba-base-document-heading')?.remove();
      h.removeClass('buba-base-header');
      h.removeClass('has-buba-list-search');
      h.parentElement?.removeClass(HEADER_HOST);
      h.removeClass('is-buba-locked');
      h.removeClass('is-buba-base-locked');
      h.removeClass('is-buba-structure-locked');
      h.closest('.workspace-leaf-content')?.classList.remove('is-buba-base-title-locked');
      h.querySelectorAll(
        '.buba-base-tabs, .buba-base-tool, .buba-base-new-group, .buba-base-results-icon, .buba-base-own-badge',
      ).forEach((e) => e.remove());
      // Obsidian's «Filter» keeps its own count: a native Base next in this leaf showed the module's (live pass 15.11).
      h.querySelector('.bases-toolbar-filter-menu')?.removeClasses(['has-buba-count', 'is-on']);
      delete h.dataset.bubaBaseOwner;
    }
    this.#root.remove();
  }

  onDataUpdated(): void {
    const complete = !obsidianIndexing(this.app);
    this.#valuePickerScope();
    // A view with a limit of «Results»: the rows come uncut, the limit is applied after the view's own filter.
    if (this.takeWholeResult()) return;
    if (complete && !obsidianIndexing(this.app)) this.#nativeRevision++;
    // Another base or another view in this tab: no search left from the one before (S2-2).
    this.scopeSearch();
    this.#rows.checkDropContext();
    for (const listener of this.#configListeners) listener();
    this.#decorateHeader();
    void this.#deps.store.ready().then(() => this.#dataChanged());
  }

  /**
   * The rows' data changed (Bases' report, the relation index). While Obsidian indexes the vault it reports a
   * change for nearly every file it reads: a view drawn once is drawn again only when indexing is done, so its
   * sort, groups and summaries by rollups are computed once, not every few seconds all through it (review 5, N2).
   * A change of what the person set on the view (sort, groups, filters, the view shown) is drawn at once.
   */
  #dataChanged(): void {
    const sameSetup = this.#sameSetup();
    const indexing = obsidianIndexing(this.app);
    if (indexing && this.#waitingRevision !== null) this.#waitForProjection();
    if (indexing && sameSetup) {
      this.#heldForIndexing = true;
      return;
    }
    this.#rerender(sameSetup);
  }

  /** What the person set on the view: Bases report a change of it as a data update too. */
  #setup(config = this.configKey()): string | null {
    if (config === null) return null;
    return JSON.stringify([
      this.currentViewName(),
      this.getSort(),
      this.groupBy(),
      this.groupDirection(),
      this.getOrder(),
      this.filters('base'),
      this.filters('view'),
      this.get('bubaFilter'),
      config,
      this.searchText(),
    ]);
  }

  #sameSetup(): boolean {
    const setup = this.#setup();
    return !!this.#drawnAt && setup !== null && setup === this.#drawnSetup;
  }

  #clearIndexedDraw(): void {
    window.clearTimeout(this.#indexedDrawRetry);
    this.#indexedDrawRetry = 0;
    this.#waitingRevision = null;
    this.#indexIdleSeen = false;
    this.#indexedRefreshIssued = false;
  }

  #waitForProjection(): void {
    this.#waitingRevision = this.#nativeRevision;
    this.#indexIdleSeen = false;
    this.#indexedRefreshIssued = false;
    this.#retryIndexedDraw();
  }

  #retryIndexedDraw(): void {
    if (this.#indexedDrawRetry || this.#waitingRevision === null || this.#indexedRefreshIssued) return;
    this.#indexedDrawRetry = window.setTimeout(() => {
      this.#indexedDrawRetry = 0;
      if (this.#deps.gone?.() || !this.#root.isConnected || !this.canRefreshData()) {
        this.#clearIndexedDraw();
        return;
      }
      if (!this.#onScreen) {
        this.#rerender(true); // keep it owed for the existing shown() path, without polling a hidden view
        return;
      }
      if (obsidianIndexing(this.app)) {
        this.#waitForProjection();
        return;
      }
      if (this.#waitingRevision !== null && this.#nativeRevision > this.#waitingRevision) return;
      if (!this.#indexIdleSeen) this.#indexIdleSeen = true;
      else {
        // Issuing a query is not receiving its final projection. Keep the invalidation until that draw.
        this.#indexedRefreshIssued = true;
        try {
          this.refreshData();
        } catch (error) {
          console.error('Buba: final indexed view data could not be read', error);
        }
        return;
      }
      this.#retryIndexedDraw();
    }, INDEXED_DRAW_RETRY_MS);
  }

  /** A redraw after a data or base change, at the view's pace (`#pace`). */
  #rerender(dataOnly = false): void {
    // A mass edit writes thousands of rows: one redraw once it is over (src/bases/mass-edit.ts).
    if (redrawsHeld()) {
      redrawWhenReleased(this.#afterMassEdit);
      return;
    }
    // While Obsidian indexes the vault, Bases reports a change for nearly every file it reads: an open big view
    // redraws at most every `INDEXING_REDRAW_MS` (the pace's floor), so it does not slow the indexing it waits for
    // (review 5, N2); once indexing is done it is drawn again at once (`resolved`). A burst of changes (a renamed
    // row's 1 000 backlinks rewritten, a sync) is one redraw once it is quiet (review 5) — the pace's rule.
    if (obsidianIndexing(this.app)) this.#heldForIndexing = true;
    // A direct/UI/config invalidation upgrades a coalesced data frame, never the reverse.
    this.#dataOnlyDraw = dataOnly && (!this.#pace.owed() || this.#dataOnlyDraw);
    this.#pace.ask();
    this.#joinUpdate();
  }

  readonly #afterMassEdit = (): void => {
    if (this.#root.isConnected) this.#rerender();
  };

  /** Draws what is on screen, once per frame. */
  redraw(): void {
    this.#epoch++;
    this.#rerender();
  }

  requestUpdate(): void {
    this.#scrollOnly = false;
    // A draw comes in the next frame: the rows on screen are updated by it (`#joinUpdate`).
    if (this.#paceOf?.drawsNextFrame()) {
      this.#updateOwed = true;
      this.#joinUpdate();
      return;
    }
    this.#scheduleUpdate(() => this.#update());
  }

  /* 
                                                                                                                     
                                                                                                                      
                                                                                                                    
                
   */
  #requestScrollUpdate(): void {
    if (this.#cancelUpdate) return;
    this.#scrollOnly = true;
    this.#scheduleUpdate(() => this.#update());
  }

  /* 
                                                                                                                     
                                                                                                                   
                                                                                                                   
                                                                                                                 
                                                                                                                   
                         
   */
  #joinUpdate(): void {
    const draws = this.#paceOf?.drawsNextFrame() ?? false;
    if (draws && (this.#updateOwed || (this.#cancelUpdate && !this.#scrollOnly))) {
      this.#cancelUpdate?.();
      this.#cancelUpdate = null;
      this.#updateOwed = true;
    } else if (!draws && this.#updateOwed) {
      this.#updateOwed = false;
      this.requestUpdate();
    }
  }

  /**
   * The rows on screen of new data, put in the next frame (`#draw`, `plain`): an update owed now is that one, and
   * the chosen rows' look follows the rows drawn.
   */
  #updateNextFrame(): void {
    this.#updateOwed = false;
    this.#scrollOnly = false;
    this.#scheduleUpdate(
      () => {
        this.#update(true);
        this.#rows.sync();
      },
      Platform.isPhone && this.#layout instanceof RowsLayout && this.#layout.kind === 'list',
    );
  }

  /** On phone lists, mount newly revealed children between frames. The browser can process input
   * between creating their controls and laying them out; all changed rows still appear together. */
  #scheduleUpdate(run: () => void, betweenFrames = false): void {
    if (this.#cancelUpdate) return;
    const update = () => {
      this.#cancelUpdate = null;
      run();
    };
    if (betweenFrames) {
      const timer = window.setTimeout(update, 0);
      this.#cancelUpdate = () => window.clearTimeout(timer);
    } else {
      const frame = window.requestAnimationFrame(update);
      this.#cancelUpdate = () => window.cancelAnimationFrame(frame);
    }
  }

  /** An update of the rows on screen goes with the draw of the next frame (`#joinUpdate`). */
  #updateOwed = false;

  /** The frame asked for is a scroll's only (`#requestScrollUpdate`). */
  #scrollOnly = false;
  /** The view was last drawn far off the screen: drawn so again, nothing changes. */
  #wasAway = false;

  /* 
                                                                                                                     
                                                                                                                      
                                                                                                                   
                                                                                                                      
   */
  #update(tabsLater = false): void {
    // Off screen: the size observer asks for this frame again when the view is shown.
    if (this.#deps.gone?.() || !this.#onScreen) return;
    const scrollOnly = this.#scrollOnly;
    this.#scrollOnly = false;
    if (!scrollOnly) {
      // This pass is the one owed, and the one a frame waits for.
      this.#updateOwed = false;
      this.#cancelUpdate?.();
      this.#cancelUpdate = null;
      if (tabsLater && this.#tabsWidth >= 0) this.#checkTabsSoon();
      else this.#checkTabs();
    }
    const layout = this.#layout;
    if (!layout || !layout.scroller.isConnected) return;
    const r = baseViewport(layout.scroller).getBoundingClientRect();
    const win = layout.scroller.win ?? window;
    const away = r.bottom < -AWAY_PX || r.top > win.innerHeight + AWAY_PX;
    if (scrollOnly && away && this.#wasAway) return;
    this.#wasAway = away;
    const top = Math.max(r.top, 0);
    const bottom = Math.min(r.bottom, win.innerHeight);
    // A mass edit writes thousands of rows: what is drawn stays until its one redraw at the end (RI-11).
    const hold = redrawsHeld();
    if (layout instanceof RowsLayout) layout.update(top, Math.max(top, bottom), hold, scrollOnly);
    else layout.update(top, Math.max(top, bottom), hold);
  }

  // ---------- header: view tabs and buttons, as in Notion ----------

  #pickerScopeKey = '';
  #pickerScopeVersion = 0;

  #valuePickerScope(): number {
    const key = JSON.stringify([
      this.baseFile()?.path,
      this.currentViewName(),
      this.#shownPlace(),
      this.layout(),
    ]);
    if (key !== this.#pickerScopeKey) {
      this.#pickerScopeKey = key;
      this.#pickerScopeVersion++;
    }
    return this.#pickerScopeVersion;
  }

  /** The layout of the view at `index`: a tab's icon. */
  #layoutOf(index: number): Layout {
    const v = index === this.#shownPlace() ? this.get('layout') : this.viewSetting(index, 'layout');
    return v === 'board' || v === 'list' ? v : 'table';
  }

  /*                                                                                                       */
  #shownPlace(): number {
    return shownPlace(this.viewNames(), this.currentViewName());
  }

  /**
   * Whether the view the leaf asks for is in the file: a view removed by a hand edit or another device leaves
   * Obsidian's "View not found", and a click on the first tab must then open it, not its menu.
   */
  #shownExists(): boolean {
    return this.viewNames().includes(this.currentViewName());
  }

  /** The view shown, addressed by place for the actions on it. */
  #shownAt(): ViewAt {
    const index = this.#shownPlace();
    return { index, name: this.viewNames()[index] ?? this.currentViewName() };
  }

  /* 
                                                                                                                
                                                                                             
   */
  async #selectAt(index: number): Promise<void> {
    const names = this.viewNames();
    const name = names[index];
    if (name === undefined || (index === this.#shownPlace() && this.#shownExists())) return;
    if (reachable(names, index)) {
      this.selectView(name);
      return;
    }
    const file = this.baseFile();
    if (!file || this.locked()) {
      new Notice(t('viewNameTwice', { name }));
      return;
    }
    const free = freeViewName(names, name);
    await renameView(this.app, file, { index, name }, free);
    new Notice(t('viewRenamedTwice', { name, next: free }));
    await this.#selectWhenReady(free);
  }

  /** Share the base's icon and H1 with embeds. Rename only in the base itself. */
  #baseHeading(header: HTMLElement, embedded: boolean, visible: boolean): void {
    const parent = header.parentElement;
    if (!parent) return;
    let heading = parent.querySelector<HTMLElement>(':scope > .buba-base-document-heading');
    if (!visible) {
      heading?.remove();
      return;
    }
    if (!heading) {
      heading = createDiv({ cls: 'buba-base-document-heading' });
      parent.insertBefore(heading, header);
    }
    const icon = this.db.baseIcon();
    const shape = JSON.stringify([
      this.#owner,
      embedded,
      this.db.baseName(),
      icon,
      this.db.structureLocked(),
    ]);
    if (heading.dataset.shape === shape) return;
    heading.toggleClass('buba-base-embed-heading', embedded);
    heading.dataset.shape = shape;
    heading.empty();
    const mark = heading.createEl('button', {
      cls: 'buba-base-document-icon clickable-icon',
      attr: { type: 'button', 'aria-label': t('baseIcon') },
    });
    renderIcon(mark, icon, 'database');
    mark.disabled = this.db.structureLocked();
    mark.addEventListener('click', () => {
      if (this.db.structureLocked()) return;
      openIconPicker(
        this.app,
        mark,
        this.db.baseIcon(),
        (value) => void told(this.db.setBaseIcon(value), 'base icon'),
      );
    });
    const name = this.db.baseName();
    const title = heading.createEl('h1', {
      cls: 'buba-base-document-name',
      text: name,
      attr: { title: name },
    });
    if (embedded || this.db.structureLocked() || !this.db.store.base(this.db.baseId)) return;
    title.setAttr('contenteditable', 'plaintext-only');
    title.setAttr('aria-label', t('itemRename'));
    const baseId = this.db.baseId;
    title.addEventListener('keydown', (event) => {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') title.setText(name);
      title.blur();
    });
    title.addEventListener('blur', () => {
      const next = title.textContent?.trim();
      if (!title.isConnected || this.#deps.gone?.() || this.db.baseId !== baseId) return;
      if (!next || next === name || this.db.structureLocked() || this.db.baseName() !== name) {
        title.setText(this.db.baseName());
        return;
      }
      title.setAttr('contenteditable', 'false');
      void told(renameBase(this.db.store, baseId, next), 'rename base').finally(() => {
        if (!title.isConnected) return;
        title.setText(this.db.baseName());
        if (!this.db.structureLocked()) title.setAttr('contenteditable', 'plaintext-only');
      });
    });
  }

  #decorateHeader(): void {
    const h = this.headerEl();
    if (!h) return;
    // The header is the leaf's, shared by the views Bases builds one after another: buttons another view made
    // would act on that view (its settings, its "New"), so they are made again by this one.
    if (h.dataset.bubaBaseOwner !== this.#owner || !this.#deps.enabled()) {
      unmountMobileToolbar(h);
      h.querySelectorAll(
        '.buba-base-tabs, .buba-base-tool, .buba-base-new-group, .buba-base-results-icon, .buba-base-own-badge',
      ).forEach((e) => e.remove());
      h.querySelector('.bases-toolbar-filter-menu')?.removeClasses(['has-buba-count', 'is-on']);
    }
    // Module off: no tabs, no settings, no "New" — the view only says so and writes nothing.
    if (!this.#deps.enabled()) {
      this.#resultsPopup?.close();
      this.#unwatchBar();
      delete h.dataset.bubaFit;
      h.parentElement?.querySelector(':scope > .buba-base-document-heading')?.remove();
      h.removeClass('buba-base-header');
      h.removeClass('has-buba-list-search');
      h.parentElement?.removeClass(HEADER_HOST);
      h.removeClass('is-buba-locked');
      h.removeClass('is-buba-base-locked');
      h.removeClass('is-buba-structure-locked');
      h.closest('.workspace-leaf-content')?.classList.remove('is-buba-base-title-locked');
      delete h.dataset.bubaBaseOwner;
      return;
    }
    h.addClass('buba-base-header');
    h.toggleClass('has-buba-list-search', this.layout() === 'list');
    h.parentElement?.addClass(HEADER_HOST);
    const locked = this.locked();
    if (!locked) this.#localFolds.clear();
    h.toggleClass('is-buba-locked', locked);
    h.toggleClass('is-buba-base-locked', this.db.baseLocked());
    h.toggleClass('is-buba-structure-locked', this.viewStructureLocked());
    const leaf = h.closest('.workspace-leaf-content.buba-base-own-tab');
    leaf?.classList.toggle('is-buba-base-title-locked', this.db.structureLocked());
    h.toggleClass('is-buba-base-newer', this.db.store.newer(this.db.baseId));
    h.dataset.bubaBaseOwner = this.#owner;
    const bar = h.querySelector<HTMLElement>('.bases-toolbar') ?? h;
    // Obsidian's toolbar buttons show only their icon here: their label becomes the tooltip.
    for (const item of bar.querySelectorAll<HTMLElement>('.bases-toolbar-item')) {
      const label = item.querySelector('.text-button-label')?.textContent?.trim();
      if (label && !item.getAttribute('aria-label')) item.setAttribute('aria-label', label);
    }
    let tabs = h.querySelector<HTMLElement>('.buba-base-tabs');
    if (!tabs) {
      tabs = createDiv({ cls: 'buba-base-tabs' });
      bar.prepend(tabs);
      const strip = tabs;
      strip.addEventListener('scroll', () => this.#tabEdges(strip), { passive: true });
      this.#tabsShape = '';
      makeSortable(tabs, {
        canDrag: () => !this.locked(),
        item: '.buba-base-tab:not(.mod-add):not(.mod-more)',
        axis: 'x',
        onDrop: (from, to) => {
          const file = this.baseFile();
          const name = this.viewNames()[from];
          if (file && name !== undefined && !this.locked())
            void told(moveView(this.app, file, { index: from, name }, to), 'move view');
        },
      });
    }
    // No tab is active while the leaf asks for a view the file no longer has (Obsidian says "not found").
    const current = this.#shownExists() ? this.#shownPlace() : -1;
    const names = this.viewNames();
    const embedded = this.embedKind() !== 'own';
    // Never expose a local view's storage key while the base metadata loads.
    const headingVisible = !embedded || (this.showBaseTitle() && !!this.db.store.base(this.db.baseId)?.name);
    this.#baseHeading(h, embedded, headingVisible);
    const baseIcon = headingVisible ? undefined : this.db.baseIcon();
    const shape = JSON.stringify([
      names,
      current,
      names.map((_, i) => this.#layoutOf(i)),
      this.locked(),
      baseIcon ?? '',
      this.db.store.refusal(this.db.baseId, 'structure-write'),
      this.viewStructureLocked(),
    ]);
    if (shape !== this.#tabsShape) {
      // Rebuilt only when something on the tabs changed: a click on a tab is never lost to a redraw.
      this.#tabsShape = shape;
      this.#tabsWidth = -1;
      tabs.empty();
      // Keep the compact icon beside the tabs only while the heading is hidden.
      if (baseIcon) {
        const b = tabs.createSpan({ cls: 'buba-base-base-icon', attr: { 'aria-label': t('baseIcon') } });
        renderIcon(b, baseIcon);
        if (!this.db.structureLocked())
          b.addEventListener('click', () => {
            openIconPicker(
              this.app,
              b,
              this.db.baseIcon(),
              (v) => void told(this.db.setBaseIcon(v), 'base icon'),
            );
          });
      }
      const baseLocked = this.db.structureLocked();
      // A base of a newer Buba stays closed here: the lock says why (data safety).
      const newer = this.db.store.newer(this.db.baseId);
      const lock = tabs.createSpan({
        cls: 'buba-base-base-lock clickable-icon' + (baseLocked ? ' is-locked' : ''),
        attr: {
          'aria-label': newer ? t('newerBaseNotice') : baseLocked ? t('unlockBase') : t('lockBase'),
        },
        title: baseLocked ? this.db.lockedNotice() : t('lockBase'),
      });
      setIcon(lock, baseLocked ? 'lock' : 'lock-open');
      if (!newer)
        lock.addEventListener(
          'click',
          () => void told(this.db.setBaseLocked(!this.db.structureLocked()), 'base lock'),
        );
      names.forEach((name, index) => {
        const active = index === current;
        //                                                                                                        
        const tab = tabs.createDiv({ cls: 'buba-tab has-icon buba-base-tab' + (active ? ' is-active' : '') });
        tab.dataset.view = name;
        tab.dataset.index = String(index);
        const layout = LAYOUTS.find((l) => l.id === this.#layoutOf(index))!;
        setIcon(tab.createSpan({ cls: 'buba-tab-icon buba-base-tab-icon' }), layout.icon);
        tab.createSpan({ cls: 'buba-tab-text buba-base-tab-name', text: name });
        if (active && this.get('locked') === true)
          setIcon(tab.createSpan({ cls: 'buba-base-tab-lock' }), 'lock');
        const open = () => {
          if (index === this.#shownPlace() && this.#shownExists()) {
            //                                                                                              
            if ((this.#fit ?? 0) >= 4) this.#openMobileViews(tab);
            else if (!this.viewStructureLocked()) this.#tabMenu(tab, name);
          } else void this.#selectAt(index);
        };
        tab.addEventListener('click', open);
        // At stage 4 the active view's circle is a button of the bar (`#applyFit`): Enter and Space open it.
        tab.addEventListener('keydown', (e) => {
          if (tab.tabIndex !== 0 || e.target !== tab || e.isComposing) return;
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          open();
        });
        tab.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          // A right-click does not open a view that must first be renamed (a second view of one name): the
          // rename writes the base, and only a deliberate click on the tab asks for it (review 3, D1).
          if (index !== this.#shownPlace() && !reachable(this.viewNames(), index)) return;
          open();
        });
      });
      // "More" and "+" stay at the right edge while the tabs scroll: in a narrow note every view stays reachable.
      const end = tabs.createDiv({ cls: 'buba-base-tabs-end' });
      //                                                                      
      //                                                                                            
      const more = barTarget(
        end.createDiv({
          cls: 'buba-base-tab mod-more buba-bar-button',
          attr: { 'aria-label': t('moreViews') },
        }),
      );
      setIcon(more, 'chevron-down');
      //                                                                                                          
      more.addEventListener('click', () =>
        (this.#fit ?? 0) >= 2 ? this.#openMobileViews(more) : this.#viewsMenu(more),
      );
      const add = barTarget(
        end.createDiv({
          cls: 'buba-base-tab mod-add buba-bar-button',
          attr: { 'aria-label': t('newView') },
        }),
      );
      setIcon(add, 'plus');
      add.addEventListener('click', () => this.#addViewMenu(add));
      window.requestAnimationFrame(() => {
        this.#checkTabs();
        const active = tabs.querySelector<HTMLElement>('.buba-base-tab.is-active');
        if (active) revealTab(tabs, active);
      });
    }

    this.#wireResults(bar);
    if (!Platform.isPhone && this.layout() === 'list') this.#wireOpenSearch(bar, h);
    this.#resultsPopup?.refresh();
    // Obsidian's «Filter» button opens the module's panel (block B, B1): one filter of the view as in Notion, read
    // from and written to Bases' own filter. Obsidian's window stays a link inside the panel. The badge counts the
    // rules of the view and of all views, in place of Obsidian's count of its part alone.
    const filterItem = bar.querySelector<HTMLElement>('.bases-toolbar-filter-menu');
    // The header outlives a view (Bases swaps views under one toolbar, a plugin reload makes a new one): one
    // listener per view and button, gone with the view.
    if (filterItem && !this.#filterButtons.has(filterItem)) {
      this.#filterButtons.add(filterItem);
      this.registerDomEvent(
        filterItem,
        'click',
        (evt) => {
          if (this.#nativeFilter && !this.viewStructureLocked()) return;
          evt.preventDefault();
          evt.stopImmediatePropagation();
          this.openFilter(this.#barAnchor('.bases-toolbar-filter-menu') ?? filterItem);
        },
        { capture: true },
      );
    }
    // «Sort» opens the view settings page that lists the base's own properties (G02 review F4).
    const sortItem = bar.querySelector<HTMLElement>('.bases-toolbar-sort-menu');
    if (sortItem && !this.#filterButtons.has(sortItem)) {
      this.#filterButtons.add(sortItem);
      this.registerDomEvent(
        sortItem,
        'click',
        (evt) => {
          evt.preventDefault();
          evt.stopImmediatePropagation();
          if (!this.viewStructureLocked())
            openViewSettings(this, this.#barAnchor('.bases-toolbar-sort-menu') ?? sortItem, 'sort');
        },
        { capture: true },
      );
    }
    this.#sayCounts();
    const rules = this.filterCount();
    let badge = filterItem?.querySelector<HTMLElement>('.buba-base-own-badge') ?? null;
    filterItem?.toggleClass('has-buba-count', rules > 0);
    //                                                                                              
    filterItem?.toggleClass('is-on', rules > 0);
    if (!rules || !filterItem) badge?.remove();
    else {
      badge ??= (filterItem.querySelector('.text-icon-button') ?? filterItem).createSpan({
        cls: 'buba-base-own-badge',
      });
      badge.setText(String(rules));
      badge.setAttribute('aria-label', t('filterCount', { count: rules }));
    }
    if (!h.querySelector('.buba-base-tool')) {
      //                                                                                                        
      const settings = barTarget(
        createDiv({
          cls: 'buba-base-tool buba-base-tool-btn',
          attr: { 'aria-label': t('viewSettings') },
        }),
      );
      const search = bar.querySelector(':scope > .bases-toolbar-search');
      if (search) search.before(settings);
      else bar.append(settings);
      setIcon(settings, 'sliders-horizontal');
      // A click `barTarget` makes of Enter or Space has no pointer's count: the menu then takes the focus.
      settings.addEventListener('click', (evt) => this.#openSettingsDoor(settings, evt.detail === 0));
      // Every view has a base role. An inline base also has its placement actions here.
      const more = barTarget(
        bar.createDiv({
          cls: 'buba-base-tool buba-base-tool-btn buba-base-more',
          attr: { 'aria-label': t('more') },
        }),
      );
      setIcon(more, 'more-horizontal');
      more.addEventListener('click', () => this.#moreMenu(more));
      //                                                                                                        
      // toolbar wraps its segments together, never the arrow alone on the next line (review 11, phone).
      const group = bar.createDiv({ cls: 'buba-base-new-group' });
      const nw = barTarget(
        group.createDiv({
          cls: 'buba-base-tool buba-base-new-btn mod-plus',
          attr: { 'aria-label': t('newRowButton'), role: 'button' },
        }),
        { keepLook: true },
      );
      setIcon(nw, 'plus');
      nw.addEventListener('click', () => void this.newRow());
      // «New ▾»: the base's row templates (D-6).
      this.#deps.hooks.templatesButton?.(
        {
          app: this.app,
          store: this.#deps.store,
          baseId: this.db.baseId,
          refused: () => this.db.rowRefused(),
          newRow: (template) => void this.newRow({}, { template }),
          quickAdd: () => this.quickAdd(),
          canQuickAdd: () => !!this.#deps.hooks.quickAdd?.shows(this.#deps.store, this.db.baseId),
        },
        nw,
      );
    }
    this.#shapeToolbar(bar);
    if (Platform.isPhone) this.#mobileToolbar(bar, rules);
    else {
      unmountMobileToolbar(h);
      this.#watchBar(h);
      this.#composeBar();
      this.#markDoor(h);
    }
  }

  #refreshMobileToolbar(): void {
    const header = this.headerEl();
    if (!Platform.isPhone || !this.#deps.enabled() || header?.dataset.bubaBaseOwner !== this.#owner) return;
    this.#mobileToolbar(header.querySelector<HTMLElement>('.bases-toolbar') ?? header, this.filterCount());
  }

  #mobileSelectionView: { file: TFile | null; name: string } | null = null;

  #mobileToolbar(bar: HTMLElement, filterCount: number): void {
    const file = this.baseFile();
    const name = this.currentViewName();
    const previous = this.#mobileSelectionView;
    this.#mobileSelectionView = { file, name };
    if (previous && (previous.file !== file || previous.name !== name) && this.#rows.phoneSelection)
      this.#rows.setPhoneSelection(false);
    const layout = LAYOUTS.find((l) => l.id === this.layout());
    mountMobileToolbar(bar, {
      viewName: name,
      viewIcon: layout?.icon,
      lock: this.#mobileLock(),
      filterCount,
      canCreate: !!this.db.baseId && !this.db.baseLocked(),
      openViews: (anchor) => this.#openMobileViews(anchor),
      openSettings: (anchor) => this.#openSettingsDoor(anchor),
      newRow: () => void this.newRow(),
      onCreateShown: () => {
        if (this.#layout instanceof RowsLayout) this.#layout.phoneCreateShown();
      },
      selection: this.#rows.phoneSelection
        ? {
            count: this.#rows.selection.size,
            done: () => this.#rows.setPhoneSelection(false),
            openActions: (anchor) => this.#mobileSelectionActions(anchor),
          }
        : undefined,
    });
  }

  #mobileLock(): Parameters<typeof mountMobileToolbar>[1]['lock'] {
    const baseLock = this.db.store.refusal(this.db.baseId, 'structure-write');
    if (baseLock === 'newer-format') return { locked: true, label: this.db.lockedNotice() };
    if (baseLock)
      return {
        locked: true,
        label: t('unlockBase'),
        toggle: () => void told(this.db.setBaseLocked(false), 'base lock'),
      };
    if (this.viewStructureLocked()) return { locked: true, label: t('viewReadOnlyNotice') };
    const locked = this.get('locked') === true;
    return { locked, label: t(locked ? 'unlockView' : 'lockView'), toggle: () => this.setLocked(!locked) };
  }

  #mobileSelectionActions(anchor: HTMLElement): void {
    const actions = [{ icon: 'list-checks', label: t('chooseAllRows'), run: () => this.#rows.toggleAll() }];
    const files = this.#rows.chosenFiles();
    if (files.length && !this.db.baseLocked())
      actions.push(
        { icon: 'pencil', label: t('editPropertyOfAll'), run: () => this.#rows.editMenu(anchor) },
        {
          icon: 'copy',
          label: t('itemDuplicate'),
          run: () => void this.duplicateRows(this.#rows.chosenFiles()),
        },
        { icon: 'folder-input', label: t('moveTo'), run: () => this.#rows.moveChosen() },
        { icon: 'trash-2', label: t('deleteChosen'), run: () => this.#rows.deleteChosen() },
      );
    openMobileSelectionActions(this.app, anchor, actions);
  }

  #openMobileViews(anchor: HTMLElement): void {
    const names = this.viewNames();
    const current = this.#shownExists() ? this.#shownPlace() : -1;
    const file = this.baseFile();
    const valid = () => !this.#deps.gone?.() && this.#deps.enabled() && this.baseFile() === file;
    const selected = names[current];
    openMobileViews(
      this.app,
      anchor,
      names.map((name, index) => ({
        label: name,
        icon: LAYOUTS.find((l) => l.id === this.#layoutOf(index))!.icon,
        selected: index === current,
        select: () => {
          if (valid() && this.viewNames()[index] === name) void this.#selectAt(index);
        },
      })),
      {
        add:
          file && !this.viewStructureLocked()
            ? () => {
                if (valid()) this.#addViewMenu(anchor);
              }
            : undefined,
        // A phone's view actions also carry the command to lock the whole base.
        manage:
          selected && (Platform.isPhone || !this.viewStructureLocked())
            ? () => {
                if (valid() && this.currentViewName() === selected) this.#tabMenu(anchor, selected);
              }
            : undefined,
      },
    );
  }

  /* 
                                                                                                                   
                                                                                                                       
                                                                                                                              
                                                                                                                    
                       
   */
  #openSettingsDoor(anchor: HTMLElement, byKeys = false): void {
    const h = this.headerEl();
    const bar = h?.querySelector<HTMLElement>('.bases-toolbar') ?? h;
    if (!bar) return;
    const phone = Platform.isPhone;
    const fit: BarFit = phone ? 3 : (this.#fit ?? 0);
    const state = this.#barState(bar);
    const folded = barFolded(fit, state).door;
    const actions = (pop: Popover, body: HTMLElement): void => {
      appendMobileToolbarActions(pop, body, {
        bar,
        anchor,
        results: folded.has('results') ? () => this.#openResults(anchor) : undefined,
        selectionOn: this.#rows.phoneSelection,
        selectRows: phone ? () => this.#rows.setPhoneSelection(!this.#rows.phoneSelection) : undefined,
        more: folded.has('more') ? () => this.#moreMenu(anchor) : undefined,
        quickAdd: folded.has('quickAdd') ? () => this.quickAdd() : undefined,
        templates: folded.has('templates') ? () => openMobileTemplates(bar, anchor) : undefined,
      });
      // A structure lock may still be opened (core/bases/access.ts `lock-change`): its button went with the tabs.
      if (!phone && folded.has('baseLock'))
        menuRow(body, { icon: 'lock-open', label: t('unlockBase') }, () => {
          pop.close();
          void told(this.db.setBaseLocked(false), 'base lock');
        });
    };
    let pop: Popover;
    if (this.viewStructureLocked() && !phone) {
      if (fit < 1) return;
      pop = new Popover(this.app, anchor, 'buba-base-menu buba-base-settings', 320);
      popHeader(pop.el, t('viewSettings'));
      actions(pop, pop.el);
    } else
      pop = openViewSettings(this, anchor, undefined, undefined, undefined, fit >= 1 ? actions : undefined);
    // Opened by keys: the focus on its first row; Esc closes it and gives the focus back to the door.
    if (byKeys) {
      pop.backTo = anchor;
      pop.el.querySelector<HTMLElement>('.buba-base-pop-row[tabindex="0"]')?.focus({ preventScroll: true });
    }
  }

  #openResults(anchor: HTMLElement): boolean {
    const header = this.headerEl();
    const owned = () =>
      header?.dataset.bubaBaseOwner === this.#owner && this.#deps.enabled() && !this.#deps.gone?.();
    if (!owned()) return false;
    const results = this.resultsBinding();
    if (!results) return false;
    if (this.#resultsPopup) return true;
    const current = () => owned() && results.current();
    this.#resultsPopup = openResultsMenu(
      this.app,
      anchor,
      // «Show all (N)»: the rows of this view, not Bases' count before the view's own filter.
      { ...results, current, total: () => this.#viewRowCount ?? results.total() },
      () => this.exportCsv(),
      () => {
        this.#resultsPopup = null;
      },
    );
    return true;
  }

  /** Keep the native input and selection when Find is activated again. An ordinary pointer down would
   * blur (and close) an empty search before Obsidian's click handler then reopens it. */
  #wireOpenSearch(bar: HTMLElement, header: HTMLElement): void {
    const control = bar.querySelector<HTMLElement>('.bases-toolbar-search');
    if (!control || this.#searchControls.has(control)) return;
    this.#searchControls.add(control);
    const focusOpen = (event: MouseEvent | KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        header.dataset.bubaBaseOwner !== this.#owner ||
        !header.hasClass('has-buba-list-search')
      )
        return;
      const search = header.nextElementSibling;
      if (search?.matches('.bases-search-row')) refocusListSearch(event, search as HTMLElement);
    };
    for (const event of ['pointerdown', 'click', 'keydown'] as const)
      this.registerDomEvent(control, event, focusOpen, { capture: true });
  }

  #wireResults(bar: HTMLElement): void {
    const button = bar.querySelector<HTMLElement>('.bases-toolbar-results-menu .text-icon-button');
    if (!button || this.#resultsButtons.has(button)) return;
    this.#resultsButtons.add(button);
    const open = (event: MouseEvent | KeyboardEvent) => {
      if (event.defaultPrevented || button.matches('.is-disabled, [aria-disabled="true"]')) return;
      if ('key' in event) {
        if (event.isComposing || (event.key !== 'Enter' && event.key !== ' ')) return;
      }
      if (!this.#openResults(button)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    this.registerDomEvent(button, 'click', open, { capture: true });
    this.registerDomEvent(button, 'keydown', open, { capture: true });
  }

  /* 
                                                                                                   
                                                                                                                    
                                                                                                                  
                                                                 
   */
  #shapeToolbar(bar: HTMLElement): void {
    const one = (cls: string) => bar.querySelector<HTMLElement>(cls);
    const resultsIcon = one('.bases-toolbar-results-menu .text-button-icon');
    if (resultsIcon && !resultsIcon.querySelector('.buba-base-results-icon')) {
      // Compact the three strokes of «Results» on the same 24-unit grid and stroke as the other toolbar icons.
      // Keep Obsidian's icon for the native toolbar when Buba's view is no longer active.
      const icon = resultsIcon.createSvg('svg', {
        cls: ['svg-icon', 'buba-base-results-icon'],
        prepend: true,
        attr: {
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 2,
          'stroke-linecap': 'round',
          'aria-hidden': 'true',
        },
      });
      for (const d of ['M4 5h16', 'M4 12h10', 'M4 19h12']) icon.createSvg('path', { attr: { d } });
    }
    const items = [
      one('.bases-toolbar-sort-menu'),
      one('.bases-toolbar-filter-menu'),
      one('.buba-base-tool-btn:not(.buba-base-more)'),
    ];
    // The same buttons, lock and screen as the bar was shaped for: its shape stands. Reading the buttons' style made
    // the browser work out the whole page's style on every data redraw — a checkbox ticked on a phone paid ~30 ms of
    //                              
    const shapedFor = [...items, this.locked(), this.viewStructureLocked(), Platform.isPhone, this.#fit];
    const was = this.#toolbarShapedFor;
    if (was && was.length === shapedFor.length && was.every((v, i) => v === shapedFor[i])) return;
    this.#toolbarShapedFor = shapedFor;
    // Only what is shown is a segment: a phone hides Obsidian's buttons (they are in its «Display»), a locked view
    //                                                                                                             
    // a header not in sight yet answers the same.
    const segs = items.filter(
      (el): el is HTMLElement => !!el && el.win.getComputedStyle(el).display !== 'none',
    );
    asSegments(segs);
    for (const cls of [
      '.bases-toolbar-results-menu',
      '.bases-toolbar-search',
      '.buba-base-tool-btn.buba-base-more',
    ])
      one(cls)?.addClass('buba-bar-button');
  }

  /** The buttons, the lock and the screen `#shapeToolbar` last shaped the bar for. */
  #toolbarShapedFor: unknown[] | null = null;

  /** What the bar holds and may do, for its stages and its door (core/bases/bar-plan.ts). */
  #barState(bar: HTMLElement): BarState {
    const creates = !!this.db.baseId;
    return {
      viewLocked: this.get('locked') === true,
      structure: this.viewStructureLocked(),
      baseLocked: this.db.baseLocked(),
      newer: this.db.store.newer(this.db.baseId),
      quickAdd: creates && !!this.#deps.hooks.quickAdd?.shows(this.db.store, this.db.baseId),
      templates: creates && !!bar.querySelector('.buba-base-new-more'),
      results: !!bar.querySelector('.bases-toolbar-results-menu'),
    };
  }

  /*                                                                                                               */
  #barAnchor(cls: string): HTMLElement | null {
    const el = this.headerEl()?.querySelector<HTMLElement>(cls);
    if (el?.isShown()) return el;
    const door = this.#settingsButton();
    // A phone's row hides itself while searching or choosing rows: its door is there all the same (C9, as before).
    if (Platform.isPhone) return door?.isConnected ? door : null;
    return door?.isShown() ? door : null;
  }

  /* 
                                                                                                                 
                                                                                                                      
   */
  #watchBar(h: HTMLElement): void {
    if (this.#barObserver && this.#barWatched === h) return;
    this.#unwatchBar();
    const win = h.win as Window & { ResizeObserver: typeof ResizeObserver };
    const observer = new win.ResizeObserver(([entry]) => {
      // The header outlives a view: another view of the leaf, or none, owns it now.
      if (this.#barObserver !== observer || this.#deps.gone?.() || !this.#deps.enabled()) return;
      if (h.dataset.bubaBaseOwner !== this.#owner) return;
      // Zoomed: the same parts draw on other pixels and are measured again.
      if (this.#barDpr !== h.win.devicePixelRatio) this.#barNeeds = null;
      this.#fitBar(h, entry?.contentRect.width ?? 0);
    });
    observer.observe(h);
    this.#barObserver = observer;
    this.#barWatched = h;
    this.#barMigrated = this.#root.onWindowMigrated(() => {
      this.#unwatchBar();
      const header = this.headerEl();
      if (!header || header.dataset.bubaBaseOwner !== this.#owner || !this.#deps.enabled()) return;
      this.#watchBar(header);
      this.#composeBar();
    });
  }

  #unwatchBar(): void {
    this.#barObserver?.disconnect();
    this.#barObserver = null;
    this.#barWatched = null;
    this.#barMigrated?.();
    this.#barMigrated = null;
    this.#fit = null;
    this.#barNeeds = null;
    this.#barKey = '';
  }

  /**
   * What the bar holds — its tabs, locks, the parts of «Create», Obsidian's items, the font, the zoom. Changed, the
   * parts are measured again and the stage set for the header's width; unchanged (a data update), nothing is read.
   */
  #composeBar(): void {
    const h = this.headerEl();
    if (Platform.isPhone || !h || h.dataset.bubaBaseOwner !== this.#owner || !this.#deps.enabled()) return;
    const bar = h.querySelector<HTMLElement>('.bases-toolbar') ?? h;
    const key = JSON.stringify([
      this.#tabsShape,
      this.#barState(bar),
      !!bar.querySelector('.buba-base-quick-btn'),
      bar.childElementCount,
      this.#cssEpoch,
      h.win.devicePixelRatio,
    ]);
    if (key === this.#barKey) return;
    this.#barKey = key;
    this.#barNeeds = null;
    const style = h.win.getComputedStyle(h);
    const room = h.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    this.#fitBar(h, room);
  }

  /** The stage for `room` px of the header's content; nothing while it is not in sight (no width yet). */
  #fitBar(h: HTMLElement, room: number): void {
    if (!(room > 0)) return;
    const bar = h.querySelector<HTMLElement>('.bases-toolbar') ?? h;
    this.#barNeeds ??= this.#measureBar(h, bar);
    this.#applyFit(h, bar, planBar(room, this.#barNeeds, this.#fit));
  }

  /** The bar was measured: its tabs and the door's shape are worked out again whatever stage it takes. */
  #barMeasured = false;
  #barDpr = 0;

  /**
   * The widths each stage needs (`barNeeds`): stage 0 for a moment — every part as it stands — read in one go, then
   * the stage that fits is set in the same task, so the full bar is never drawn.
   */
  #measureBar(h: HTMLElement, bar: HTMLElement): readonly number[] {
    h.dataset.bubaFit = '0';
    this.#fit = 0;
    this.#shapeToolbar(bar);
    const tabs = bar.querySelector<HTMLElement>(':scope > .buba-base-tabs');
    // A cramped strip hides the base's icon: measured as it stands with room.
    tabs?.removeClass('is-cramped');
    const win = h.win;
    const style = win.getComputedStyle(h);
    const px = (name: string, or: number) => parseFloat(style.getPropertyValue(name)) || or;
    const gap = px('--buba-gap', 4);
    const width = (el: Element | null | undefined): number =>
      el?.instanceOf(HTMLElement) && el.isShown() ? el.getBoundingClientRect().width : 0;
    const part = (el: Element | null | undefined): number =>
      width(el) && el ? width(el) + (parseFloat(win.getComputedStyle(el).marginInlineStart) || 0) : 0;
    const one = (cls: string) => bar.querySelector<HTMLElement>(`:scope > ${cls}`);
    const active = tabs?.querySelector<HTMLElement>('.buba-base-tab.is-active');
    const name = active?.querySelector<HTMLElement>('.buba-base-tab-name');
    const known = [
      '.buba-base-tabs',
      '.bases-toolbar-results-menu',
      '.bases-toolbar-sort-menu',
      '.bases-toolbar-filter-menu',
      // The desktop CSS hides these native items, so they belong to neither segments nor other.
      '.bases-toolbar-group-menu',
      '.bases-toolbar-properties-menu',
      '.bases-toolbar-search',
      '.buba-base-tool-btn',
      '.buba-base-new-group',
    ].join(', ');
    const group = one('.buba-base-new-group');
    const m: BarMeasure = {
      circle: px('--buba-hit-bar', 28),
      gap,
      pair: px('--buba-gap-pair', 8),
      lead: [
        ...(tabs?.querySelectorAll(':scope > .buba-base-base-icon, :scope > .buba-base-base-lock') ?? []),
      ].reduce((w, el) => w + (width(el) ? width(el) + gap : 0), 0),
      tabChrome: active ? width(active) - width(name) : 0,
      name: name?.scrollWidth ?? 0,
      views: this.viewNames().length,
      addView: width(tabs?.querySelector('.buba-base-tab.mod-add')),
      results: part(one('.bases-toolbar-results-menu')),
      segments: part(one('.bases-toolbar-sort-menu')) + part(one('.bases-toolbar-filter-menu')),
      settings: part(one('.buba-base-tool-btn:not(.buba-base-more)')),
      search: part(one('.bases-toolbar-search')),
      more: part(one('.buba-base-tool-btn.buba-base-more')),
      create: part(group),
      plus: group
        ? part(group) - width(group) + width(group.querySelector('.buba-base-new-btn.mod-plus'))
        : 0,
      other: [...bar.children].filter((el) => !el.matches(known)).reduce((w, el) => w + part(el), 0),
    };
    this.#barDpr = win.devicePixelRatio;
    this.#barMeasured = true;
    return barNeeds(m);
  }

  /** Shows stage `fit`: the door's shape, the tabs, the tooltip of a cut name, the door's mark, the focus. */
  #applyFit(h: HTMLElement, bar: HTMLElement, fit: BarFit): void {
    const changed = h.dataset.bubaFit !== String(fit);
    this.#fit = fit;
    if (!changed && !this.#barMeasured) return;
    this.#barMeasured = false;
    const focused = h.ownerDocument.activeElement;
    if (changed) h.dataset.bubaFit = String(fit);
    // A segment of the pill, or a circle alone (`asSegments`).
    this.#shapeToolbar(bar);
    // The strip's own fitting of whole tabs works at stages 0 and 1, by the room it has now.
    if (fit <= 1) {
      this.#tabsWidth = -1;
      this.#checkTabs();
    }
    const tab = h.querySelector<HTMLElement>('.buba-base-tab.is-active');
    if (fit >= 2) tab?.setAttribute('aria-label', tab.dataset.view ?? '');
    else tab?.removeAttribute('aria-label');
    // Stage 4: the view's circle stands for «⌄», reached by Tab as «⌄» was.
    if (fit >= 4) {
      tab?.setAttribute('role', 'button');
      if (tab) tab.tabIndex = 0;
    } else {
      tab?.removeAttribute('role');
      tab?.removeAttribute('tabindex');
    }
    this.#markDoor(h);
    // A button gone with the stage gives the focus to the door, not to the page.
    if (focused?.instanceOf(HTMLElement) && h.contains(focused) && !focused.isShown())
      this.#settingsButton()?.focus({ preventScroll: true });
  }

  /* 
                                                                                                                    
                                                                                                                        
   */
  #markDoor(h: HTMLElement): void {
    const door = h.querySelector<HTMLElement>('.buba-base-tool-btn:not(.buba-base-more)');
    if (!door) return;
    const folded = (this.#fit ?? 0) >= 1;
    const filters = this.filterCount();
    door.toggleClass('is-on', folded && (filters > 0 || this.getSort().length > 0 || !!this.groupBy()));
    const label =
      folded && filters
        ? `${t('viewSettings')} — ${t('filterCount', { count: filters })}`
        : t('viewSettings');
    if (door.getAttribute('aria-label') !== label) door.setAttribute('aria-label', label);
  }

  #settingsButton(): HTMLElement | null {
    const h = this.headerEl();
    return (
      (Platform.isPhone ? h?.querySelector<HTMLElement>('.buba-mobile-settings') : null) ??
      h?.querySelector<HTMLElement>('.buba-base-tool-btn') ??
      null
    );
  }

  /** The frame `#checkTabsSoon` asked for; 0 — none. */
  #tabsFrame = 0;

  /** `#checkTabs` with the next frame, once however often asked. */
  #checkTabsSoon(): void {
    if (this.#tabsFrame) return;
    this.#tabsFrame = window.requestAnimationFrame(() => {
      this.#tabsFrame = 0;
      if (!this.#deps.gone?.()) this.#checkTabs();
    });
  }

  /**
   * "More" shows only while the tabs do not fit; then the strip shows the active tab and the tabs before and
   * after it that fit whole — a tab is never cut at the edge (review 6B, R6-10) — and "More" lists every view.
   * A strip too narrow even for the active tab (a narrow embed) shows only it, its name cut with an ellipsis.
   */
  #checkTabs(): void {
    const tabs = this.headerEl()?.querySelector<HTMLElement>('.buba-base-tabs');
    //                                                                                  
    if (!tabs || (this.#fit ?? 0) >= 2) return;
    // The phone toolbar replaces this strip. Measuring its hidden tabs still forces layout of the visible rows.
    if (Platform.isPhone && tabs.parentElement?.hasClass('has-buba-mobile-toolbar')) return;
    const width = tabsRoom(tabs);
    // Measured again only when the strip changes width or its tabs are made anew (`#tabsWidth` reset).
    if (width === this.#tabsWidth) return;
    const active = tabs.querySelector<HTMLElement>('.buba-base-tab.is-active');
    const end = tabs.querySelector<HTMLElement>('.buba-base-tabs-end');
    // Cramped: the active tab with "More" and "+" does not fit. Measured with every tab shown.
    if (tabs.hasClass('is-cramped')) tabs.removeClass('is-cramped');
    const views = [...tabs.querySelectorAll<HTMLElement>('.buba-base-tab:not(.mod-more):not(.mod-add)')];
    for (const v of views) v.removeClass('is-left-out');
    //                                                                                                         
    //                                                                 
    const gap = 2;
    const lead = [
      ...tabs.querySelectorAll<HTMLElement>(':scope > .buba-base-base-icon, :scope > .buba-base-base-lock'),
    ].reduce((w, el) => w + el.offsetWidth + gap, 0);
    //                                                                                                          
    //                                         
    const shown = tabs.hasClass('is-overflowing');
    if (!shown) tabs.addClass('is-overflowing');
    const endWidth = end?.offsetWidth ?? 0;
    if (!shown) tabs.removeClass('is-overflowing');
    const cramped = !!active && width > 0 && lead + active.scrollWidth + endWidth + 8 > width;
    tabs.toggleClass('is-cramped', cramped);
    const over = cramped || tabs.scrollWidth > width + 1;
    if (over !== tabs.hasClass('is-overflowing')) tabs.toggleClass('is-overflowing', over);
    // A cramped strip does not scroll: an offset left from before faded the lock at its left edge.
    if (cramped) tabs.scrollLeft = 0;
    if (over && !cramped) {
      // Room for whole tabs beside the active one, "More" and "+" now shown: from the first view on, until one
      // does not fit — the rest wait in "More".
      let room = width - endWidth - lead - (active ? active.offsetWidth + gap : 0);
      let full = false;
      for (const v of views) {
        if (v === active) continue;
        const need = v.offsetWidth + gap;
        if (!full && need <= room) room -= need;
        else {
          full = true;
          v.addClass('is-left-out');
        }
      }
      // Whole pixels counted, fractions drawn: at 125 % the tabs left in came out ~3 px wider than the room, the
      //                                                                                                          
      // scroll, the last tab left in waits in «More» too.
      const kept = views.filter((v) => v !== active && !v.hasClass('is-left-out'));
      while (kept.length && tabs.scrollWidth > tabs.clientWidth + 1) kept.pop()!.addClass('is-left-out');
      tabs.scrollLeft = 0;
    }
    this.#tabsWidth = width;
    this.#tabEdges(tabs);
  }

  /** Fades at the edges of the strip where tabs are scrolled out of sight. */
  #tabEdges(tabs: HTMLElement): void {
    const left = tabs.scrollLeft > 1;
    const right = tabs.scrollLeft + tabs.clientWidth < tabs.scrollWidth - 1 && !tabs.hasClass('is-cramped');
    if (left !== tabs.hasClass('can-left')) tabs.toggleClass('can-left', left);
    if (right !== tabs.hasClass('can-right')) tabs.toggleClass('can-right', right);
  }

  /** Every view of the base, for tabs that do not fit. */
  #viewsMenu(anchor: HTMLElement): void {
    const pop = new Popover(this.app, anchor, 'buba-base-menu', 220);
    const current = this.#shownPlace();
    this.viewNames().forEach((name, index) => {
      const layout = LAYOUTS.find((l) => l.id === this.#layoutOf(index))!;
      menuRow(pop.el, { icon: layout.icon, label: name, checked: index === current }, () => {
        pop.close();
        void this.#selectAt(index);
      });
    });
  }

  /** Embed actions and the base role. Only hosts without a reachable Results menu need a separate CSV row. */
  #moreMenu(anchor: HTMLElement): void {
    const header = this.headerEl();
    const bar = header?.querySelector<HTMLElement>('.bases-toolbar') ?? header;
    const results = availableResultsItem(bar, Platform.isPhone || (this.#fit ?? 0) >= 1);
    const actions = (pop: Popover): void => {
      if (!this.db.baseLocked() && this.viewStructureLocked())
        menuRow(pop.el, { icon: 'file-spreadsheet', label: t('csvImport') }, (row) => {
          const win = row.win;
          pop.close();
          importCsv(this.db, win);
        });
      //                                                                                         
      menuRow(pop.el, { icon: 'list-checks', label: tr('roleMenu') }, () => {
        pop.close();
        openRoleWindow(this.app, this.db.store, this.db.baseId);
      });
      if (!results)
        menuRow(pop.el, { icon: 'file-down', label: t('exportCsv') }, () => {
          pop.close();
          void this.exportCsv();
        });
    };
    const kind = this.embedKind();
    const embedMenu = this.#deps.hooks.embedMenu;
    if (embedMenu && (kind === 'file' || kind === 'here')) {
      embedMenu(this.app, anchor, this.db.baseId, actions);
      return;
    }
    actions(new Popover(this.app, anchor, 'buba-base-menu', 240));
  }

  /**
   * The same table and delivery as Obsidian Results: newer hosts export through the vault adapter (including
   * the phone's share sheet), older hosts such as 1.13.7 download a Blob named after the view.
   */
  async exportCsv(): Promise<void> {
    const file = `${this.currentViewName() || this.baseFile()?.basename || 'base'}.csv`;
    try {
      const table = this.exportTable() as { toCSV?: () => string } | undefined;
      const adapter = this.app.vault.adapter as {
        exportTextFile?: (text: string, name: string) => Promise<void>;
      };
      if (typeof table?.toCSV !== 'function') throw new Error('no CSV table in this Obsidian');
      const csv = table.toCSV();
      if (typeof adapter.exportTextFile === 'function') {
        await adapter.exportTextFile(csv, file);
        return;
      }
      const doc = this.headerEl()?.ownerDocument ?? activeDocument;
      const link = doc.createElement('a');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/plain' }));
      try {
        link.href = url;
        link.download = file;
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      console.error(e);
      new Notice(t('exportCsvFailed', { file }));
    }
  }

  /** "+" next to the tabs: a new view of the chosen layout, selected at once. */
  #addViewMenu(anchor: HTMLElement): void {
    if (this.viewStructureLocked()) return;
    const pop = new Popover(this.app, anchor, 'buba-base-menu', 220);
    pop.el.createDiv({ cls: 'buba-base-pop-section', text: t('newView') });
    for (const l of LAYOUTS)
      menuRow(pop.el, { icon: l.icon, label: l.label() }, () => {
        pop.close();
        void this.#addView(l.id);
      });
  }

  /** A new view of this module, written to the `.base` file with the properties of the current one. */
  async #addView(layout: Layout): Promise<void> {
    if (this.viewStructureLocked()) return;
    const file = this.baseFile();
    if (!file) return;
    const label = LAYOUTS.find((l) => l.id === layout)!.label();
    const name = freeViewName(this.viewNames(), label);
    try {
      await addView(
        this.app,
        file,
        { type: this.type, name, ...(layout === 'table' ? {} : { layout }) },
        this.#shownAt(),
      );
    } catch (e) {
      new Notice(t('addViewFailed', { error: String(e) }));
      return;
    }
    await this.#selectWhenReady(name);
  }

  async #selectWhenReady(name: string): Promise<void> {
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => window.setTimeout(r, 100));
      if (this.viewNames().includes(name)) {
        this.selectView(name);
        return;
      }
    }
  }

  /** The menu of the current tab: rename, settings, duplicate, lock, delete — as in Notion. */
  #tabMenu(anchor: HTMLElement, name: string): void {
    const pop = new Popover(this.app, anchor, 'buba-base-menu buba-base-tab-menu', 240);
    const structureLocked = this.viewStructureLocked();
    const input = pop.el.createEl('input', { cls: 'buba-base-picker-input', value: name });
    input.disabled = this.locked();
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        pop.close();
      }
    });
    pop.onClose = () => {
      const next = input.value.trim();
      if (next && next !== name) void told(this.#changeTab('rename', next, { file, at }), 'rename view');
    };
    if (structureLocked) {
      const note = pop.el.createDiv({ cls: 'buba-base-pop-hint buba-base-locked-hint' });
      setIcon(note.createSpan(), 'lock');
      note.createSpan({ text: this.db.lockedNotice() });
    }
    menuRow(pop.el, { icon: 'sliders-horizontal', label: t('editView') }, () => {
      pop.close();
      const btn = this.#settingsButton();
      if (btn) this.#openSettingsDoor(btn);
    });
    menuRow(pop.el, { icon: 'copy', label: t('duplicateView'), disabled: structureLocked }, () => {
      pop.onClose = undefined;
      pop.close();
      void told(this.#changeTab('duplicate', input.value.trim() || name, { file, at }), 'duplicate view');
    });
    const file = this.baseFile();
    const names = this.viewNames();
    const at = this.#shownAt();
    if (Platform.isPhone && file && at.name === name && names[at.index] === name && names.length > 1) {
      const move = (to: number): void => {
        const current = this.#shownAt();
        if (
          pop.isClosed ||
          this.locked() ||
          this.baseFile() !== file ||
          current.name !== at.name ||
          current.index !== at.index
        )
          return;
        const renamed = input.value.trim() || name;
        // If the name was edited too, finish that write before addressing the same view by its new name.
        pop.onClose = undefined;
        pop.close();
        void told(
          (async () => {
            if (renamed !== name) await this.renameView(renamed);
            const from = this.#shownAt();
            if (
              this.baseFile() === file &&
              !this.locked() &&
              from.name === renamed &&
              from.index === at.index
            )
              await moveView(this.app, file, from, to);
          })(),
          'move view',
        );
      };
      menuRow(
        pop.el,
        { icon: 'arrow-up', label: t('moveViewUp'), disabled: this.locked() || at.index === 0 },
        () => move(at.index - 1),
      );
      menuRow(
        pop.el,
        {
          icon: 'arrow-down',
          label: t('moveViewDown'),
          disabled: this.locked() || at.index >= names.length - 1,
        },
        () => move(at.index + 1),
      );
    }
    menuRow(
      pop.el,
      {
        icon: this.locked() ? 'lock-open' : 'lock',
        label: this.locked() ? t('unlockView') : t('lockView'),
        disabled: structureLocked,
      },
      () => {
        pop.close();
        this.setLocked(!this.locked());
      },
    );
    // The whole base, not only this view: cells, «New», dragging and field settings (audit item 14).
    const baseLocked = this.db.structureLocked();
    menuRow(
      pop.el,
      { icon: baseLocked ? 'lock-open' : 'lock', label: baseLocked ? t('unlockBase') : t('lockBase') },
      () => {
        pop.close();
        void told(this.db.setBaseLocked(!baseLocked), 'base lock');
      },
    );
    if (this.viewNames().length > 1 && !this.locked()) {
      let armed = false;
      rule(pop.el);
      const del = menuRow(pop.el, { icon: 'trash-2', label: t('deleteView'), danger: true }, () => {
        if (!armed) {
          armed = true;
          del.querySelector('.buba-base-pop-label')?.setText(t('deleteViewConfirm'));
          return;
        }
        pop.onClose = undefined;
        pop.close();
        void told(this.#changeTab('delete', input.value.trim() || name, { file, at }), 'delete view');
      });
    }
  }

  renameView(next: string): Promise<void> {
    return this.#changeTab('rename', next);
  }

  duplicateView(): Promise<void> {
    return this.#changeTab('duplicate');
  }

  deleteView(): Promise<void> {
    return this.#changeTab('delete');
  }

  async #changeTab(
    action: TabAction,
    value?: string,
    captured?: { file: TFile | null; at: ViewAt },
  ): Promise<void> {
    if (this.viewStructureLocked()) return void new Notice(this.db.lockedNotice());
    const file = captured ? captured.file : this.baseFile();
    const at = captured?.at ?? this.#shownAt();
    const name = value || at.name;
    if (!file || (this.locked() && (action !== 'duplicate' || name !== at.name))) return;
    if ((action === 'rename' && name === at.name) || (action === 'delete' && this.viewNames().length < 2))
      return;
    if (name !== at.name && this.viewNames().includes(name)) {
      new Notice(t('viewNameTaken', { name }));
      return;
    }
    const path = file.path;
    const baseId = this.db.baseId;
    const allowed = () =>
      !this.#deps.gone?.() && file.path === path && !this.db.store.refusal(baseId, 'view-write');
    const change = await changeTab(
      this.app,
      file,
      at,
      name,
      action,
      (n) => t('viewCopy', { name: n }),
      () => allowed() && this.baseFile() === file && sameValue(this.#shownAt(), at),
    );
    if (!change) return void new Notice(t('saveFailed'));
    if (name !== at.name) this.#renamed = [at.name, name];
    const replay = async (undo: boolean) => {
      if (!allowed() || !(await replayTab(this.app, file, change, undo, allowed)))
        throw new StepGone(t('viewUndoChanged'));
      if (this.baseFile() === file && [at.name, name, change.select].includes(this.currentViewName()))
        await this.#selectWhenReady(undo ? at.name : change.select);
    };
    historyOf(this.#deps.store).record({ kind: 'run', undo: () => replay(true), redo: () => replay(false) });
    if (this.baseFile() === file) await this.#selectWhenReady(change.select);
  }

  // ---------- settings kept by this view ----------

  layout(): Layout {
    const v = this.get('layout');
    return v === 'board' || v === 'list' ? v : 'table';
  }

  setLayout(l: Layout): void {
    this.#editViewOptions(['layout'], () => this.set('layout', l === 'table' ? null : l));
  }

  protected override sortChanged(before: ReturnType<BasesHostView['getSort']>): void {
    this.#rememberViewChange(before, structuredClone(this.getSort()), (file, at, from, to) =>
      this.replaySort(file, at, from, to),
    );
  }

  #editViewOptions(keys: readonly string[], edit: () => void): void {
    const before = this.viewOptions(keys);
    edit();
    this.#rememberViewChange(before, this.viewOptions(keys), (file, at, from, to) =>
      this.replayViewOptions(file, at, from, to),
    );
  }

  override setGroupBy(prop: string | null, direction: 'ASC' | 'DESC' = 'ASC'): void {
    this.#editViewOptions(['groupBy'], () => super.setGroupBy(prop, direction));
  }

  #rememberViewChange<State>(
    before: State,
    after: State,
    write: (file: TFile, at: ViewAt, expected: State, next: State) => Promise<boolean>,
  ): void {
    const file = this.baseFile();
    if (!file || sameValue(before, after)) return;
    const at = this.#shownAt();
    const replay = async (from: State, to: State): Promise<void> => {
      if (
        this.#deps.gone?.() ||
        this.db.store.refusal(this.db.baseId, 'view-write') ||
        !(await write(file, at, from, to))
      )
        throw new StepGone(t('viewUndoChanged'));
    };
    historyOf(this.#deps.store).record({
      kind: 'run',
      undo: () => replay(after, before),
      redo: () => replay(before, after),
    });
  }

  viewStructureLocked(): boolean {
    return !!this.db.store.refusal(this.db.baseId, 'view-write') || super.writesRefused();
  }

  locked(): boolean {
    return this.get('locked') === true || this.viewStructureLocked();
  }

  protected override writesRefused(): boolean {
    return !!this.#deps.gone?.() || this.locked();
  }

  setLocked(on: boolean): void {
    if (this.viewStructureLocked()) return void new Notice(this.db.lockedNotice());
    this.changeViewLock(on);
  }

  /**
   * Where the view is shown, by the page around it (Bases' `this` cannot tell: a base open in its tab takes the
   * active note as `this`): embedded in a note from the base's own file (`file`), from the embed's own file made for
   * «related to this page» (`here`), in a base block written in the note (`block`), or as itself — its tab, a tab of
   * a row page.
   */
  embedKind(): 'file' | 'here' | 'block' | 'own' {
    if (this.#root.closest('.block-language-base')) return 'block';
    const base = this.baseFile();
    if (!base || !this.#root.closest('.internal-embed')) return 'own';
    if (isHerePath(base.path)) return 'here';
    return locateIn(this.#base, base.path)?.kind === 'base' ? 'file' : 'own';
  }

  /** «Related to this page» of an embed's own file: the relation key, `null` for any link, `undefined` — off. */
  relatedHere(): string | null | undefined {
    return this.embedKind() === 'here' ? relatedHereOf(this.filters('base')) : undefined;
  }

  /**
   * «Related to this page», as a tab of a row page does it (core/bases/embed-here.ts): an embed of the base's own
   * file gets a file of its own — the shown view, the base's filter and the condition — and the note's embed of this
   * view points at it; an embed already on its own file changes its condition.
   */
  async setRelatedHere(key: string | null | undefined): Promise<void> {
    const file = this.baseFile();
    const kind = this.embedKind();
    if (!file || this.locked()) return;
    if (kind === 'here') {
      const yaml = await readBaseYaml(this.app, file);
      await writeBaseYaml(this.app, file, { ...yaml, filters: withRelatedHere(yaml.filters, key) });
      return;
    }
    const note = this.thisFile();
    if (kind !== 'file' || key === undefined || !note || note.extension !== 'md') return;
    const at = this.#shownAt();
    const yaml = await readBaseYaml(this.app, file);
    const path = herePath(this.db.baseId, newId(Date.now()));
    const first = this.viewNames()[0];
    const retarget = (text: string) =>
      retargetEmbeds(
        text,
        (link, sub) =>
          this.app.metadataCache.getFirstLinkpathDest(link, note.path)?.path === file.path &&
          (sub ? sub === at.name : at.name === first),
        path,
      );
    const { vault } = this.app;
    if (!retarget(await vault.read(note)).count) return;
    const content = hereYaml(yaml, at.index, this.db.baseId, key);
    const made = await createBaseYaml(this.app, path, content);
    let linked = false;
    try {
      let matched = false;
      await vault.process(note, (text) => {
        if (this.locked() || this.baseFile() !== file || !sameValue(this.#shownAt(), at)) return text;
        const result = retarget(text);
        matched = result.count > 0;
        return result.text;
      });
      linked = matched;
    } finally {
      // A vanished embed must not leave a generated view. Preserve a changed or linked file.
      if (
        !linked &&
        vault.getFileByPath(path) === made &&
        !this.locked() &&
        !Object.values(this.app.metadataCache.resolvedLinks).some((targets) => targets[path]) &&
        !(await vault.read(note)).includes(path) &&
        sameValue(await readBaseYaml(this.app, made), content)
      )
        await this.app.fileManager.trashFile(made);
    }
  }

  #firstOfType(type: FieldType): string | null {
    const order = this.getOrder().map(fullProp);
    const fields = this.#deps.store.fields(this.db.baseId).filter((f) => f.type === type);
    return order.find((p) => fields.some((f) => f.prop === p)) ?? fields[0]?.prop ?? null;
  }

  cover(): string | null {
    const v = this.get('cardCover');
    if (v === '') return null;
    if (typeof v === 'string') return fullProp(v);
    return this.#firstOfType('files');
  }

  setCover(prop: string | null): void {
    this.set('cardCover', prop ?? '');
  }

  /** Properties a board can be split by: note properties whose values a moved card can write. */
  boardProps(): string[] {
    return this.db
      .knownProps()
      .filter((p) => p !== TITLE_PROP && noteKey(p) !== null && BOARD_TYPES.includes(this.db.schema(p).type));
  }

  /**
   * The columns of a board: the view's grouping, as Notion (B8); none set — the first status or select property,
   * shown without being written. A board from before B8 reads its `boardBy` until it is moved (`#moveBoardBy`).
   */
  boardProp(): string | null {
    const legacy = this.get('boardBy');
    if (typeof legacy === 'string' && legacy) return fullProp(legacy);
    const g = this.groupBy();
    if (g) return fullProp(g);
    return this.#firstOfType('status') ?? this.#firstOfType('select');
  }

  /** The swimlanes of a board: the view's sub-grouping (before B8: its grouping, beside `boardBy`). */
  laneProp(): string | null {
    const legacy = this.get('boardBy');
    const g = typeof legacy === 'string' && legacy ? this.groupBy() : this.subGroupBy();
    if (!g) return null;
    const p = fullProp(g);
    return p === this.boardProp() ? null : p;
  }

  /** A board written before B8: `boardBy` becomes the grouping and the old grouping the sub-grouping, once. */
  #moveBoardBy(): void {
    if (this.locked() || this.db.baseLocked()) return;
    const g = this.groupBy();
    const moved = boardFromBoardBy({
      boardBy: this.get('boardBy'),
      groupBy: g ? { property: g } : null,
      subGroupBy: this.get('subGroupBy'),
    });
    if (!moved) return;
    const direction =
      this.groupBy() && fullProp(this.groupBy()!) === fullProp(moved.groupBy) ? this.groupDirection() : 'ASC';
    super.setGroupBy(moved.groupBy, direction);
    this.set('subGroupBy', moved.subGroupBy ?? '');
    this.set('boardBy', null);
  }

  /** How a board shows sub-items (B13): parents with the count (the default, as the owner's Notion board), listed, off. */
  boardSubItems(): 'card' | 'flat' | 'off' {
    const v = this.get('boardSubItems');
    return v === 'card' || v === 'off' ? v : 'flat';
  }

  setBoardSubItems(mode: 'card' | 'flat' | 'off'): void {
    this.set('boardSubItems', mode === 'flat' ? null : mode);
  }

  /** Existing boards show root cards with their child count until another inclusion is chosen. */
  boardSubItemsInclude(): SubitemsInclude {
    const value = this.get('boardSubItemsInclude');
    return value === 'all' || value === 'subs' ? value : 'parents';
  }

  setBoardSubItemsInclude(value: SubitemsInclude): void {
    this.set('boardSubItemsInclude', value === 'parents' ? null : value);
  }

  /** Straight lines beside the rows of each group of a list or table (B12): off unless the person turns them on. */
  groupLines(): boolean {
    return this.get('groupLines') === true;
  }

  setGroupLines(on: boolean): void {
    this.set('groupLines', on ? true : null);
  }

  showBaseTitle(): boolean {
    return this.get('showBaseTitle') !== false;
  }

  setShowBaseTitle(on: boolean): void {
    if (this.locked() || this.embedKind() === 'own') return;
    this.set('showBaseTitle', on ? null : false);
    const header = this.headerEl();
    if (header?.dataset.bubaBaseOwner === this.#owner) this.#decorateHeader();
  }

  verticalLines(): boolean {
    return this.get('verticalLines') !== false;
  }

  setVerticalLines(on: boolean): void {
    this.set('verticalLines', on ? null : false);
  }

  colorColumns(): boolean {
    return this.get('colorColumns') !== false;
  }

  setColorColumns(on: boolean): void {
    this.set('colorColumns', on ? null : false);
  }

  /** Swimlanes drawn with a line and a count, as in Linear; off: the lane name alone. */
  /** A second grouping of a table or list (stage 6): each group split again by this property. */
  subGroupBy(): string | null {
    const v = this.get('subGroupBy');
    return typeof v === 'string' && v ? fullProp(v) : null;
  }

  setSubGroupBy(prop: string | null): void {
    this.#editViewOptions(['subGroupBy'], () => this.set('subGroupBy', prop ?? ''));
  }

  /* 
                                                                                                                    
                                                                                                                     
   */
  alignColumns(): boolean {
    return !Platform.isPhone || this.get('alignColumns') === true;
  }

  /* 
                                                                                                                   
                                                                                                                   
   */
  listPin(): string | false | null {
    const v = this.get('listPin');
    if (v === false) return false;
    return typeof v === 'string' && v ? fullProp(v) : null;
  }

  setListPin(pin: string | false | null): void {
    this.set('listPin', pin === null ? null : pin);
  }

  /*                                                                                                      */
  listWidth(prop: string): number | null {
    const sizes = this.get('listWidths') as Record<string, unknown> | undefined;
    const w = sizes?.[prop];
    return typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : null;
  }

  setListWidth(prop: string, width: number | null): void {
    const sizes = { ...((this.get('listWidths') as Record<string, number> | undefined) ?? {}) };
    if (width === null) delete sizes[prop];
    else sizes[prop] = Math.round(width);
    this.set('listWidths', Object.keys(sizes).length ? sizes : null);
  }

  #shownForLayout(layout = this.layout()): string[] {
    if (layout !== 'list' || !Platform.isPhone) return this.shown();
    return this.phoneShown();
  }

  phoneShown(): string[] {
    return phoneListPropertyOrder(this.phonePropertyOrder() ?? this.shown(), (p) => this.db.schema(p).type);
  }

  listAvailableProps(): string[] {
    // The native dataset can contain ordinary note fields without a Buba schema, even when hidden on desktop.
    const native = this.allProperties.map(fullProp).filter((p) => p !== 'file.name' && this.db.isUserProp(p));
    return [...new Set([...this.db.knownProps(), ...native])];
  }

  relationCountProps(): string[] {
    const value = this.get('relationCountProps');
    return Array.isArray(value) ? value.filter((p): p is string => typeof p === 'string').map(fullProp) : [];
  }

  setRelationCount(prop: string, on: boolean): void {
    if (this.locked() || this.db.schema(prop).type !== 'relation') return;
    const counts = new Set(this.relationCountProps());
    if (on) counts.add(prop);
    else counts.delete(prop);
    this.set('relationCountProps', counts.size ? [...counts] : null);
  }

  phonePropertyOrder(): string[] | null {
    const value = this.get('phonePropertyOrder');
    if (!Array.isArray(value)) return null;
    const known = new Set(this.listAvailableProps());
    return [...new Set(value.filter((p): p is string => typeof p === 'string').map(fullProp))].filter(
      (p) => p === TITLE_PROP || known.has(p),
    );
  }

  setPhonePropertyOrder(order: string[]): void {
    // A native list without an order discovers ordinary note fields from its rows. Capture the
    // desktop selection as well so a property revealed or created on the phone stays phone-only.
    const keys = this.getOrder().length ? ['phonePropertyOrder'] : ['order', 'phonePropertyOrder'];
    this.#editViewOptions(keys, () => this.#writeColumnOrder(order, true));
  }

  phoneTwoLines(): boolean {
    return this.get('phoneTwoLines') === true;
  }

  setPhoneTwoLines(on: boolean): void {
    this.set('phoneTwoLines', on ? true : null);
  }

  setAlignColumns(on: boolean): void {
    this.set('alignColumns', on ? true : null);
  }

  /** Columns of the table frozen at its left edge (Notion's «Freeze up to column», audit 31.10); 0 — none. */
  frozenColumns(): number {
    const v = this.get('frozenColumns');
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  }

  setFrozenColumns(n: number): void {
    this.set('frozenColumns', n > 0 ? n : null);
  }

  fitsFrozen(n: number): boolean {
    return this.#layout instanceof RowsLayout && this.#layout.fitsFrozen(n);
  }

  laneLines(): boolean {
    return this.get('laneLines') === true;
  }

  setLaneLines(on: boolean): void {
    this.set('laneLines', on);
  }

  readonly #configListeners = new Set<() => void>();

  onConfigChange(listener: () => void): () => void {
    this.#configListeners.add(listener);
    return () => this.#configListeners.delete(listener);
  }

  colorRules(): ColorRule[] {
    return parseRules(this.get('colorRules'));
  }

  setColorRules(rules: ColorRule[]): void {
    this.set('colorRules', rulesData(rules));
  }

  /** The color of a row or card by the view's conditional color rules: the first matching rule wins. */
  rowTint(entry: Entry): RowTint | null {
    if (!this.#rules.length) return null;
    const file = entry.file;
    const hit = firstMatch(
      this.#rules,
      (p) => {
        const s = this.db.schema(p);
        return {
          raw: p === TITLE_PROP ? this.db.title(file) : this.db.raw(file, p),
          type: s.type,
          options: s.options,
        };
      },
      this.#today,
      { rowDone: this.db.rowDone(file), language: intlLanguage() },
    );
    if (!hit) return null;
    const color = hitColor(hit, (p, v) => this.db.optionColor(p, v));
    const css = optionColorCss(color) ?? (optionColorName(color) ? 'var(--text-faint)' : null);
    return css ? { css, target: hit.rule.target } : null;
  }

  cardLayout(): CardLayout {
    return this.get('cardLayout') === 'linear' ? 'linear' : 'compact';
  }

  setCardLayout(v: CardLayout): void {
    this.set('cardLayout', v === 'compact' ? null : v);
  }

  cardSize(): CardSize {
    const v = this.get('cardSize');
    return v === 's' || v === 'l' ? v : 'm';
  }

  setCardSize(v: CardSize): void {
    this.set('cardSize', v === 'm' ? null : v);
  }

  cardIcon(): boolean {
    return this.get('cardIcon') !== false;
  }

  setCardIcon(on: boolean): void {
    this.set('cardIcon', on ? null : false);
  }

  wrapText(): boolean {
    return this.get('wrapText') === true;
  }

  listHoverReveal(): boolean {
    return this.get('listHoverReveal') !== false;
  }

  setListHoverReveal(on: boolean): void {
    this.set('listHoverReveal', on ? null : false);
  }

  /** Spacing of list rows (A11); only a change from «Medium» is kept. */
  listDensity(): ListDensity {
    const v = this.get('listDensity');
    return v === 'compact' || v === 'spacious' ? v : 'medium';
  }

  setListDensity(v: ListDensity): void {
    this.set('listDensity', v === 'medium' ? null : v);
  }

  isSelected(path: string): boolean {
    return this.#rows.selection.has(path);
  }

  toggleSelected(path: string, range: boolean): void {
    this.#rows.choose(path, { toggle: true, range });
  }

  toggleAllSelected(): void {
    this.#rows.toggleAll();
  }

  #openDropSort(done: (removed: boolean) => void): (() => void) | null {
    const target = this.rowDropView();
    // «Sort», or the door it waits behind (a phone's, a narrow computer header's).
    const anchor = this.#barAnchor('.bases-toolbar-sort-menu');
    if (!anchor?.isConnected || !target || this.locked()) return null;
    const config = this.config;
    const same = () => {
      const active = this.rowDropView();
      return (
        active?.file === target.file &&
        active.path === target.path &&
        active.name === target.name &&
        this.config === config &&
        !this.locked() &&
        !this.#deps.gone?.()
      );
    };
    let removed = false;
    const menu = openViewSettings(
      this,
      anchor,
      'sort',
      undefined,
      () => {
        if (same() && !this.getSort().length) removed = true;
      },
      undefined,
      same,
    );
    const cleanup = menu.onClose;
    menu.onClose = () => {
      cleanup?.();
      // Wait until the menu's own cleanup and focus return have finished.
      queueMicrotask(() => done(removed));
    };
    return () => menu.close();
  }

  dragRows(e: PointerEvent, path: string): void {
    this.#rows.drag(e, path);
  }

  dropRow(path: string, from: GroupData | null, at: RowDrop): void {
    void this.#rows.dropRow(path, from, at);
  }

  rowGoes(from: GroupData | null, to: GroupData): boolean {
    return this.#rows.goes(from, to);
  }

  rowPosition(path: string, from: GroupData | null, anchor: string, to: GroupData | null): RowPosition {
    return this.#rows.position(path, from, anchor, to);
  }

  rowCarried(from: GroupData | null): void {
    this.#rows.tellSorted(from);
  }

  setWrapText(on: boolean): void {
    this.set('wrapText', on ? true : null);
  }

  readonly #localFolds = new Map<string, GroupPrefs['collapsed']>();

  groupPrefs(prop: string): GroupPrefs {
    const all = this.get('groupPrefs');
    const map = all && typeof all === 'object' ? (all as Record<string, unknown>) : {};
    const saved = parseGroupPrefs(map[prop]);
    const collapsed = this.locked() ? this.#localFolds.get(this.#foldKey(prop)) : undefined;
    return collapsed ? { ...saved, collapsed } : saved;
  }

  #foldKey(prop: string): string {
    return JSON.stringify([this.currentViewName(), prop]);
  }

  setGroupPrefs(prop: string, prefs: GroupPrefs): void {
    const all = this.get('groupPrefs');
    const map = { ...(all && typeof all === 'object' ? (all as Record<string, unknown>) : {}) };
    const data = groupPrefsData(prefs);
    if (data) map[prop] = data;
    else delete map[prop];
    this.set('groupPrefs', Object.keys(map).length ? map : null);
  }

  toggleCollapsed(prop: string, key: string): void {
    const next = toggleGroup(this.groupPrefs(prop), 'collapsed', key);
    if (!this.locked()) {
      this.setGroupPrefs(prop, next);
      return;
    }
    this.#localFolds.set(this.#foldKey(prop), next.collapsed);
    this.redraw();
  }

  editFieldLater(prop: string): void {
    this.#fieldToEdit = prop;
    // If the view does not re-render by itself, open a little later.
    window.setTimeout(() => this.#openPendingField(), 400);
  }

  #openPendingField(): void {
    const prop = this.#fieldToEdit;
    if (!prop) return;
    this.#fieldToEdit = null;
    const head = [...this.#root.querySelectorAll<HTMLElement>('.buba-base-hcell')].find(
      (c) => c.dataset.prop === prop,
    );
    const anchor = head ?? this.#settingsButton() ?? this.#root;
    openFieldMenu(this, anchor, prop, true);
  }

  fieldMenu(anchor: HTMLElement, prop: string): void {
    openFieldMenu(this, anchor, prop);
  }

  createProperty(anchor?: HTMLElement): void {
    if (anchor) openNewProperty(this, anchor);
    else createProperty(this);
  }

  /** Shown properties in order, the title among them. */
  shown(): string[] {
    const order = this.getOrder();
    const shown = shownProps(order.length ? order : this.allProperties.map(String), (p) =>
      this.db.isUserProp(p),
    );
    return this.#orderForView(shown);
  }

  setShownOrder(order: string[]): void {
    // An older list without a phone override displayed the desktop order. Keep that phone layout
    // before the first desktop edit, even if the phone has never opened this view.
    const keys =
      this.layout() === 'list' && !Array.isArray(this.get('phonePropertyOrder'))
        ? ['order', 'phonePropertyOrder']
        : ['order'];
    this.#editViewOptions(keys, () => this.#writeColumnOrder(order, false));
  }

  /** Schema changes already own their history step; only an explicit visibility edit adds a view step. */
  #writeColumnOrder(order: string[], phone: boolean): void {
    if (phone) {
      if (!this.getOrder().length) this.setOrder(this.shown());
      this.set('phonePropertyOrder', order);
    } else {
      if (this.layout() === 'list' && !Array.isArray(this.get('phonePropertyOrder')))
        this.set('phonePropertyOrder', this.phoneShown());
      this.setOrder(this.#orderForView(order));
    }
  }

  #orderForView(order: string[]): string[] {
    return this.layout() === 'list' ? listPropertyOrder(order, (p) => this.db.schema(p).type) : order;
  }

  width(prop: string): number {
    const sizes = (this.get('columnSize') as Record<string, number> | undefined) ?? {};
    const width = sizes[prop] ?? WIDTH[this.db.schema(prop).type] ?? 200;
    //                                                                                                          
    return prop === TITLE_PROP ? Math.max(TITLE_COLUMN_MIN, width) : width;
  }

  setWidth(prop: string, width: number): void {
    const sizes = { ...((this.get('columnSize') as Record<string, number> | undefined) ?? {}) };
    sizes[prop] = width;
    this.set('columnSize', sizes);
  }

  // ---------- rows ----------

  /**
   * A row of this base opens its page where this view says (a window, the side, a full page), with this view's
   * fields in the window; a row of another base where its base says.
   */
  openRow(
    file: TFile,
    opts: {
      focusTitle?: boolean;
      newTab?: boolean;
      mode?: OpenMode;
      closed?: (file: TFile) => void;
      failed?: () => void;
      spaceCloses?: boolean;
    } = {},
  ): void {
    const { mode, failed, ...rest } = opts;
    const props = () => {
      const vis = this.shown();
      const rest = this.db.knownProps().filter((p) => !vis.includes(p) && !p.startsWith('file.'));
      return [...vis, ...rest];
    };
    const hooks = this.#deps.hooks;
    void hooks
      .openAnyRow(this.app, file, {
        db: this.db,
        open: (f) =>
          hooks.openRow(this.app, f, mode ?? this.openRowsIn(), {
            db: this.db,
            props,
            siblings: () => this.#layout?.order() ?? [...this.#byPath.keys()],
            ...rest,
          }),
      })
      .catch((error: unknown) => {
        failed?.();
        new Notice(t('pageTabFailed', { error: String(error) }));
      });
  }

  /** Where rows open from this view: its own choice, else the base's (the place last chosen). */
  openRowsIn(): OpenMode {
    // A view saved with the removed «side» opens rows in the window in the center (D2).
    return openModeOf(this.get('openRowsIn')) ?? this.db.pageLayout().openIn;
  }

  /** The view keeps the choice; the base records it for rows opened from links (base.json `page.openIn`). */
  setOpenRowsIn(mode: OpenMode): void {
    this.set('openRowsIn', mode);
    const layout = this.db.pageLayout();
    if (layout.openIn !== mode) void told(this.db.setPageLayout({ ...layout, openIn: mode }), 'page layout');
  }

  /**
   * Values from the view filter like `Status == "Waiting"`: a new row gets them at once, else it would vanish
   * from the view it was created in (as in Notion).
   */
  /** Quick add of a task (stage 6) into this base; the row keeps what this view's filter gives a new row. */
  quickAdd(values: Record<string, unknown> = {}): void {
    if (!this.db.baseId || !this.#deps.enabled() || this.db.rowRefused()) return;
    const choices = new Map<string, string[]>();
    const preset = this.#creationValues(values, choices);
    if (choices.size) {
      void this.#pickCreationStatus(values, choices).then((picked) => {
        if (picked) this.quickAdd(picked);
      });
      return;
    }
    this.#deps.hooks.quickAdd?.open({
      app: this.app,
      store: this.#deps.store,
      db: this.db,
      made: (file) => this.#keep(file),
      preset,
    });
  }

  /** Use the group's current membership or the toolbar's visible rows. An ordinary unfiltered table
   * can open before Bases has supplied any entries. Only there is the whole rows folder its scope. */
  #tableAppendRows(baseId: string, group?: GroupData): TFile[] | undefined {
    const entries = group?.entries ?? this.shownRows() ?? this.#ownFilter(this.entries());
    if (!entries.length && !this.groupBy() && !this.filterCount()) {
      const folder = rowsFilter(baseId, this.#base);
      const filter = this.filters('base');
      if (filter === folder || JSON.stringify(filter) === JSON.stringify({ and: [folder] })) return undefined;
    }
    return entries.map((entry) => entry.file);
  }

  #creationValues(values: Record<string, unknown>, choices?: Map<string, string[]>): Record<string, unknown> {
    const defaults = creationDefaults([parseFilter(this.filters('base'), this.fieldOf), this.filterTree()], {
      schema: (prop) => this.db.schema(prop),
      links: this.#links(),
      me: this.db.store.people?.me().name,
      status: this.get('bubaCreateStatus'),
      selected: values,
      chooseStatus: (key, names) => choices?.set(key, names),
    });
    return { ...values, ...defaults };
  }

  chooseCreationValues(values: Record<string, unknown>): Promise<Record<string, unknown> | null> | undefined {
    const choices = new Map<string, string[]>();
    this.#creationValues(values, choices);
    return choices.size ? this.#pickCreationStatus(values, choices) : undefined;
  }

  async #pickCreationStatus(
    values: Record<string, unknown>,
    choices: Map<string, string[]>,
  ): Promise<Record<string, unknown> | null> {
    const result = { ...values };
    const base = this.db.baseId;
    const filter = this.#filterKey();
    for (const [key, names] of choices) {
      const prop = `note.${key}`;
      const answer = await new Promise<string | null>((resolve) => {
        new ChoiceModal(
          this.app,
          this.db.displayName(prop),
          [t('chooseOption')],
          names.map((name) => ({ text: name, value: name })),
          resolve,
        ).open();
      });
      if (
        !answer ||
        this.#closed ||
        this.db.baseId !== base ||
        this.#filterKey() !== filter ||
        this.db.rowRefused() ||
        !this.db.schema(prop).options?.some((option) => option.name === answer)
      )
        return null;
      const currentChoices = new Map<string, string[]>();
      const defaults = this.#creationValues(result, currentChoices);
      if (defaults[key] !== answer && !currentChoices.get(key)?.includes(answer)) return null;
      result[key] = answer;
    }
    return result;
  }

  /** The immediate title editor and the note's first write use the same title. */
  creationTitle(
    values: Record<string, unknown>,
    preset: unknown = this.#creationValues(values).title,
    template = defaultTemplate(this.app, this.#deps.store, this.db.baseId),
  ): string {
    return initialRowTitle(values.title, preset, template?.name);
  }

  /**
   * A new row. `template` — from it, or the base's default template when none is named (`null` — an empty row);
   * `edit` and `after` — see ViewCtx.newRow.
   */
  async newRow(
    values: Record<string, unknown> = {},
    opts: {
      after?: TFile;
      append?: GroupData;
      edit?: boolean;
      template?: RowTemplate | null;
      carry?: Carry;
      draft?: RowCreation;
      parent?: TFile;
    } = {},
  ): Promise<void> {
    if (!this.db.baseId || !this.#deps.enabled() || this.db.rowRefused()) {
      if (opts.draft) throw new Error(t('newRowFailed', { error: t('baseLockedNotice') }));
      if (opts.carry) dropCarry(this.#root, opts.carry);
      return;
    }
    const choices = new Map<string, string[]>();
    const all = this.#creationValues(values, choices);
    if (choices.size) {
      const carry = opts.carry;
      if (carry) dropCarry(this.#root, carry);
      const picked = await this.#pickCreationStatus(values, choices);
      if (picked) await this.newRow(picked, { ...opts, carry: undefined });
      return;
    }
    const opening = !opts.draft && (!opts.edit || Platform.isPhone) ? ++this.#openRequest : 0;
    if (opts.parent) {
      const prop = this.db.subitemsField()?.prop;
      const key = prop ? noteKey(prop) : null;
      if (key) all[key] = this.db.rowLink(opts.parent);
    }
    const preset = all.title;
    delete all.title;
    const tpl =
      opts.template === undefined
        ? defaultTemplate(this.app, this.#deps.store, this.db.baseId)
        : opts.template;
    const title = this.creationTitle(values, preset, tpl);
    const related = this.relatedHere();
    const links: Record<string, unknown> = {};
    const text = related === null ? this.#linkHere(links) : '';
    Object.assign(all, links);
    if (opts.draft) {
      await this.#createInlineRow(opts.draft, title, all, text, tpl, opts.after);
      return;
    }
    // The click owns its title through file creation and the later Bases projection.
    // An Enter that was waiting for its preceding write can reach here after a newer click.
    const carry = opts.carry;
    const originFilter = carry ? this.#filterKey() : null;
    const foreground = opts.edit && !Platform.isPhone && (!carry || ownsCarry(this.#root, carry));
    const request = foreground ? ++this.#editRequest : 0;
    if (foreground) this.#finishPendingCreation();
    const ownsEdit = () => request === this.#editRequest && (!carry || ownsCarry(this.#root, carry));
    const next = (after: TFile) =>
      opts.parent
        ? this.newSubitem(opts.parent, values, { after, carry })
        : this.newRow(values, { after, edit: true, carry });
    try {
      const desktopTable = !Platform.isPhone && this.layout() === 'table';
      // Ctrl+Z takes the new row back (history.ts).
      const baseId = this.db.baseId;
      const group = opts.append;
      const append = desktopTable && this.manualOrder() && !opts.after && !opts.parent;
      const appendPosition = () => ({
        group: JSON.stringify([
          this.baseFile()?.path,
          this.#filterKey(),
          this.get('bubaFilter'),
          this.groupBy(),
          group?.key ?? '',
        ]),
        rows: this.#tableAppendRows(baseId, group),
      });
      const draft = this.#deps.hooks.taskDraft;
      const inline = opts.edit && !Platform.isPhone && this.#layout instanceof RowsLayout;
      if (!inline && draft?.shows(this.#deps.store, baseId)) {
        const parent = opts.parent;
        const parentPath = parent?.path;
        const parentProp = parent && this.db.subitemsField()?.prop;
        const parentKey = parentProp && noteKey(parentProp);
        const embedded =
          this.embedKind() !== 'own' || !!this.#root.closest('.buba-base-page-tab-view.mod-base');
        const ownerLink = embedded ? this.#links().thisLink : null;
        const ownerKeys = ownerLink
          ? Object.keys(all).filter((key) => {
              const value = all[key];
              return (
                this.db.schema(`note.${key}`).type === 'relation' &&
                (value === ownerLink || (Array.isArray(value) && value.includes(ownerLink)))
              );
            })
          : [];
        const here = related !== undefined ? this.thisFile() : null;
        const herePath = here?.path;
        const filter = this.#filterKey();
        const groups = JSON.stringify(this.groupBy());
        const current = () =>
          !this.#closed &&
          !this.#deps.gone?.() &&
          this.#deps.enabled() &&
          this.db.baseId === baseId &&
          (!ownerLink || this.#links().thisLink === ownerLink) &&
          filter === this.#filterKey() &&
          groups === JSON.stringify(this.groupBy()) &&
          (!append || this.manualOrder()) &&
          (!parent ||
            (this.app.vault.getFileByPath(parentPath!) === parent &&
              this.db.subitemsField()?.prop === parentProp)) &&
          (!here ||
            (this.app.vault.getFileByPath(herePath!) === here &&
              this.thisFile() === here &&
              this.relatedHere() === related));
        await draft.open({
          app: this.app,
          store: this.#deps.store,
          db: this.db,
          current,
          values: all,
          template: opts.template,
          title: typeof values.title === 'string' ? values.title : undefined,
          presetTitle: typeof preset === 'string' ? preset : undefined,
          bodyLink: text,
          fixedBase: !!parent || embedded || !!opts.after,
          lockedKeys: [
            ...Object.keys(links),
            ...ownerKeys,
            ...(typeof related === 'string' ? [related] : []),
            ...(parentKey ? [parentKey] : []),
          ],
          append: append ? appendPosition : undefined,
          atEnd: append
            ? (create, step) =>
                createAtTableEnd(
                  this.#deps.store,
                  baseId,
                  create,
                  step,
                  () => current() && this.manualOrder(),
                )
            : undefined,
          created: async (file) => {
            if (opts.after) await this.#placeAfter(file, opts.after);
            if (current()) this.revealCreation(file, undefined, true);
          },
        });
        return;
      }
      const creation = {
        append: append ? appendPosition() : undefined,
        showOnCreate: true,
        titleAtWrite: carry ? () => carryTitle(carry) || title : undefined,
      };
      const file = await historyOf(this.#deps.store).batch(async (step) => {
        const create = () =>
          tpl
            ? rowFromTemplate(
                this.app,
                this.#deps.store,
                tpl,
                title,
                all,
                undefined,
                undefined,
                undefined,
                undefined,
                creation,
              )
            : this.db.createRow(title, all, baseId, creation);
        if (append)
          return createAtTableEnd(
            this.#deps.store,
            baseId,
            create,
            step,
            () => this.db.baseId === baseId && this.manualOrder(),
          );
        const made = await create();
        step.record({ kind: 'create', app: this.app, store: this.#deps.store, file: made });
        return made;
      });
      if (opts.after) await this.#placeAfter(file, opts.after);
      if (text)
        await this.app.vault.process(
          file,
          (body) => `${body}${body && !body.endsWith('\n') ? '\n' : ''}${text}\n`,
        );
      // Shown here even if the filter does not take it (`or`, `!=`, `>`), until the view is opened again or its
      // filter changes, as in Notion; a hint says it does not match.
      // In a table or a list the new row's title is edited in place, the page is not opened (A2); on a board and
      // from the view's «New» button the page opens, as before. On a phone the page opens too, as in Notion's
      // mobile app: a tap on a row's title opens it there (rows-layout.ts), so its title is typed on its page.
      if (
        (!Platform.isPhone && (opts.edit || desktopTable) && this.#closed) ||
        (carry && originFilter !== this.#filterKey())
      ) {
        await this.#saveCarriedTitle(file, carry);
        return;
      }
      const superseded = opts.edit && !Platform.isPhone && !ownsEdit();
      const inPlace = opts.edit && !superseded && !Platform.isPhone && this.#layout instanceof RowsLayout;
      if (carry) carry.path = file.path;
      if (inPlace) this.#editNew = { path: file.path, since: performance.now(), carry, next };
      else if (opts.edit) await this.#saveCarriedTitle(file, carry, superseded ? next : undefined);
      this.#keep(file, !!carry);
      if (!inPlace && !superseded)
        window.setTimeout(() => {
          if (!this.#closed && (!opening || opening === this.#openRequest)) this.#openCreated(file);
        }, 150);
    } catch (e) {
      if (opts.carry) dropCarry(this.#root, opts.carry);
      new Notice(t('newRowFailed', { error: String(e) }));
    }
  }

  /** Tree and palette creation can originate in a visible base, or somewhere with no row projection. */
  static draftReturnFor(app: App, baseId: string): ((file: TFile) => void) | undefined {
    const leaf = app.workspace.getMostRecentLeaf();
    if (!leaf) return;
    const views = [...(disclosureViews.get(app) ?? [])].filter(
      (view) =>
        view.db.baseId === baseId && leaf.view.containerEl.contains(view.#root) && view.#root.clientWidth > 0,
    );
    const view =
      views.find((v) => v.#root.contains(v.#root.ownerDocument.activeElement)) ??
      (views.length === 1 ? views[0] : undefined);
    if (!view) return;
    const filter = view.#filterKey();
    return (file) => {
      if (
        app.workspace.getMostRecentLeaf() === leaf &&
        view.db.baseId === baseId &&
        view.#filterKey() === filter
      )
        view.revealCreation(file, undefined, true);
    };
  }

  #openRequest = 0;
  #opening: CreatedRow | null = null;
  #scheduleReveal: (() => void) | null = null;
  #stopReveal: (() => void) | null = null;

  #openCreated(file: TFile): void {
    const target = { path: file.path, base: this.baseFile()?.path ?? '', filter: this.#filterKey() };
    const page = this.#root.closest<HTMLElement>('.buba-base-page');
    if (page) createdInPage.set(page, target);
    this.#opening = target;
    this.openRow(file, {
      focusTitle: true,
      failed: () => {
        if (page && createdInPage.get(page) === target) createdInPage.delete(page);
        if (this.#opening === target) this.#opening = null;
      },
      closed: () => {
        if (page) createdInPage.delete(page);
        if (this.#opening !== target) return;
        this.#opening = null;
        this.#resumeCreated(target);
      },
    });
  }

  override getEphemeralState(): Record<string, unknown> {
    const state = super.getEphemeralState();
    return this.#opening ? { ...state, created: this.#opening } : state;
  }

  override setEphemeralState(state: unknown): void {
    super.setEphemeralState(state);
    if (state && typeof state === 'object' && 'created' in state && isCreatedRow(state.created))
      this.#resumeCreated(state.created);
  }

  #resumeCreated(target: CreatedRow): boolean {
    if (this.#closed || target.base !== (this.baseFile()?.path ?? '') || target.filter !== this.#filterKey())
      return false;
    const file = this.app.vault.getFileByPath(target.path);
    if (!file || this.db.store.baseIdOf(file.path) !== this.db.baseId) return false;
    if (!this.#kept.has(target.path)) this.#keep(file);
    this.revealCreation(file);
    return true;
  }

  /** A title saved on blur can move the row again on the next native projection. Follow only
   * that exact file for a short time, and give control back immediately on the next gesture. */
  revealCreation(file: TFile, writing = savingPageTitle.get(file), focus = false): void {
    if (this.#closed) return;
    this.#stopReveal?.();
    const path = file.path,
      filter = this.#filterKey();
    const win = this.#root.win;
    const gestures = ['pointerdown', 'wheel', 'touchstart', 'keydown'];
    let saving = !!writing,
      afterRevision = -1,
      retry = 0;
    let marked: HTMLElement | null = null,
      frame = 0;
    const stop = () => {
      win.cancelAnimationFrame(frame);
      win.clearTimeout(retry);
      win.clearTimeout(timer);
      for (const event of gestures) win.removeEventListener(event, stop, true);
      marked?.removeClass('is-buba-just-created');
      this.#stopReveal = this.#scheduleReveal = null;
    };
    const show = () => {
      frame = 0;
      if (this.#closed || this.#filterKey() !== filter || this.app.vault.getFileByPath(path) !== file)
        return stop();
      if (saving || this.#nativeRevision <= afterRevision) return;
      const layout = this.#layout;
      if (
        !layout?.scroller.isConnected ||
        !layout.scroller.clientWidth ||
        this.#waiting.has(path) ||
        this.#byPath.get(path)?.file !== file ||
        obsidianIndexing(this.app)
      )
        return;
      if (
        this.getSort().length &&
        !this.#outside.has(path) &&
        this.app.metadataCache.getFileCache(file)?.frontmatter?.title !==
          this.db.store.frontmatter(file).title
      )
        return;
      const el = layout.revealCreated(path);
      if (!el || marked === el) return;
      marked?.removeClass('is-buba-just-created');
      marked = el;
      if (focus) this.#rows.focusCreated(path, el);
      el.addClass('is-buba-just-created');
      win.clearTimeout(timer);
      timer = win.setTimeout(stop, 2200);
    };
    let timer = win.setTimeout(stop, 5000);
    this.#stopReveal = stop;
    // The key which closed the page can still be on its way down to the document.
    for (const event of gestures) win.addEventListener(event, stop, true);
    this.#scheduleReveal = () => {
      if (!frame) frame = win.requestAnimationFrame(show);
    };
    if (writing)
      void writing.then(() => {
        if (this.#stopReveal !== stop) return;
        saving = false;
        if (!this.getSort().length || !this.canRefreshData()) return this.#rerender();
        // A local redraw already has the new text at the old index. Let the native query
        // supply the new position. Request it only if its usual notification did not arrive.
        afterRevision = this.#nativeRevision;
        retry = win.setTimeout(() => {
          if (this.#nativeRevision <= afterRevision) this.refreshData();
        }, INDEXED_DRAW_RETRY_MS);
      });
    else this.#scheduleReveal();
  }

  #finishPendingCreation(): void {
    const pending = this.#editNew;
    if (!pending) return;
    this.#editNew = null;
    void this.#saveCarriedTitle(
      this.app.vault.getFileByPath(pending.path),
      pending.carry,
      this.#closed ? undefined : pending.next,
    );
  }

  /** A layout switch or hidden row has no table editor to take the buffered input. */
  async #saveCarriedTitle(
    file: TFile | null,
    carry?: Carry,
    next?: (file: TFile) => Promise<void>,
  ): Promise<void> {
    if (!carry) return;
    const ended = takeCarry(this.#root, carry);
    const typed = ended?.text.trim();
    dropCarry(this.#root, carry);
    if (file && typed && typed !== this.db.title(file))
      await this.db.write(file, TITLE_PROP, typed).catch(() => undefined); // db.write reports a refusal.
    // A buffered Enter already requested a sibling in the original group, even if another click now has focus.
    if (file && ended?.end === 'Enter' && !this.#closed) await next?.(file);
  }

  async #createInlineRow(
    draft: RowCreation,
    title: string,
    values: Record<string, unknown>,
    text: string,
    template: RowTemplate | null,
    after?: TFile,
  ): Promise<void> {
    const store = this.#deps.store,
      history = historyOf(store);
    let operation = this.#localCreates.get(draft);
    if (!operation)
      this.#localCreates.set(
        draft,
        (operation = {
          recorded: false,
          initialized: false,
          placed: false,
          linked: false,
          baseId: this.db.baseId,
          filter: this.#filterKey(),
          title,
          values: structuredClone(values),
          body: text,
          template,
          rank: after ? this.#rankAfter(after) : null,
        }),
      );
    const mine = operation;
    const valid = (): TFile => {
      const file = mine.file;
      if (
        !file ||
        this.app.vault.getFileByPath(file.path) !== file ||
        store.baseIdOf(file.path) !== mine.baseId ||
        (mine.change && history.whereIs(mine.change) === 'redo')
      )
        throw new Error(t('newRowFailed', { error: 'The created file is no longer available' }));
      return file;
    };
    try {
      const file = await history.batch(async (step) => {
        const created = (file: TFile, resume: () => Promise<TFile>) => {
          mine.file = file;
          mine.resume = resume;
          draft.path = file.path;
          this.#localCreatingPaths.add(file.path);
          if (!mine.recorded) {
            mine.change = { kind: 'create', app: this.app, store, file };
            step.record(mine.change);
            mine.recorded = true;
          }
        };
        if (!mine.file) {
          const tpl = mine.template;
          const creation = {
            onCreated: created,
            showOnCreate: true,
            titleAtWrite: () => draft.title || mine.title,
          };
          const made = tpl
            ? await rowFromTemplate(
                this.app,
                store,
                tpl,
                mine.title,
                mine.values,
                undefined,
                undefined,
                undefined,
                undefined,
                creation,
              )
            : await this.db.createRow(mine.title, mine.values, mine.baseId, creation);
          if (!mine.file) created(made, async () => made);
          mine.initialized = true;
        } else if (!mine.initialized) {
          valid();
          await mine.resume?.();
          mine.initialized = true;
        }
        const file = valid();
        if (!mine.placed && mine.rank) await store.write(file, RANK_KEY, mine.rank);
        mine.placed = true;
        if (!mine.linked && mine.body)
          await this.app.vault.process(
            file,
            (body) => `${body}${body && !body.endsWith('\n') ? '\n' : ''}${mine.body}\n`,
          );
        mine.linked = true;
        return file;
      });
      this.#localCreatingPaths.delete(file.path);
      if (this.#filterKey() === mine.filter && !this.#closed && this.#root.isConnected)
        this.#keep(file, true);
      draft.bind(file.path, store.title(file), async (next) => {
        valid();
        try {
          await store.setTitle(file, next);
        } catch (error) {
          new Notice(t('newRowFailed', { error: String(error) }));
          throw error;
        }
        valid();
      });
    } catch (error) {
      new Notice(t('newRowFailed', { error: String(error) }));
      throw error;
    }
  }

  /**
   * «Duplicate» (Ctrl+D), as in Notion: a copy of each row right under it, with its title, icon, values, text and
   * files (platform/bases/row-duplicate.ts). One Ctrl+Z takes all the copies back.
   */
  async duplicateRows(files: readonly TFile[]): Promise<void> {
    if (!files.length || this.db.rowRefused()) return;
    const store = this.#deps.store;
    const made: [copy: TFile, of: TFile][] = [];
    try {
      await historyOf(store).batch(async (step) => {
        for (const file of files) {
          const copy = await duplicateRow(this.app, store, file);
          step.record({ kind: 'create', app: this.app, store, file: copy });
          made.push([copy, file]);
        }
      });
    } catch (e) {
      new Notice(t('duplicateFailed', { error: String(e) }));
    }
    // From the last: each copy goes right under its original, before the copies of the rows below it.
    for (const [copy, of] of [...made].reverse()) await this.#placeAfter(copy, of);
    for (const [copy] of made) this.#keep(copy);
  }

  /** A new row under `after` in a view without a sort: its manual place is between `after` and the next row. */
  async #placeAfter(file: TFile, after: TFile): Promise<void> {
    const key = this.#rankAfter(after);
    if (key) await this.#deps.store.write(file, RANK_KEY, key);
  }

  #rankAfter(after: TFile): string | null {
    if (this.getSort().length || !(this.#layout instanceof RowsLayout)) return null;
    const order = this.#layout.order();
    const at = order.indexOf(after.path);
    if (at < 0) return null;
    const keyOf = (path: string) => {
      const f = this.app.vault.getFileByPath(path);
      return f ? rankOf(this.#deps.store.frontmatter(f)[RANK_KEY], f.basename) : path;
    };
    const prev = keyOf(after.path);
    const next = at + 1 < order.length ? keyOf(order[at + 1]!) : null;
    //                                                                                                         
    const key = keyAfter(prev, next);
    return key && isRank(key) ? key : null;
  }

  /* 
                                                                                                                    
                                                                                                                    
                                                                                                                  
   */
  #linkHere(values: Record<string, unknown>): string {
    const page = this.thisFile();
    if (!page || page.extension !== 'md') return '';
    const store = this.#deps.store;
    const pageBase = store.baseIdOf(page.path);
    const fits = pageBase
      ? store
          .fields(this.db.baseId)
          .filter((f) => f.type === 'relation' && f.target === pageBase && !f.reverseOf && noteKey(f.prop))
      : [];
    if (fits.length === 1) {
      const key = noteKey(fits[0]!.prop)!;
      const link = this.#links().thisLink;
      if (link) values[key] = fits[0]!.limit === 'one' ? link : [link];
      return '';
    }
    const from = this.baseFile()?.path ?? '';
    const target = this.app.metadataCache.fileToLinktext(page, from);
    const name = this.db.displayTitle(page);
    return name === target ? `[[${target}]]` : `[[${target}|${name}]]`;
  }

  /** Rows made in this view, kept shown while the filter stays as it was (review 2A, N9). */
  #kept = new Map<string, TFile>();
  #keptFilter = '';
  /** Kept rows the filter does not take: drawn with the hint. */
  #outside = new Set<string>();
  /** When each kept row was made: Bases takes a new note a moment later (its index first). */
  #keptAt = new Map<string, number>();
  /** Kept rows Bases has shown at least once: their absence after that is the filter's. */
  #keptSeen = new Set<string>();
  /** Initialized files already editable here while Bases computes their filter membership. */
  #editBeforeIndex = new Set<string>();
  /** Kept rows just made that Bases has not taken yet: not drawn for that moment. */
  #waiting = new Set<string>();
  #waitTimer = 0;

  #filterKey(): string {
    return JSON.stringify([
      this.filters('base'),
      this.filters('view'),
      this.get('bubaFilter'),
      this.get('bubaFilterAny'),
      this.currentViewName(),
    ]);
  }

  #keep(file: TFile, editable = false): void {
    const key = this.#filterKey();
    if (key !== this.#keptFilter) {
      this.#forgetKept();
      this.#keptFilter = key;
    }
    this.#kept.set(file.path, file);
    this.#keptAt.set(file.path, performance.now());
    if (editable) this.#editBeforeIndex.add(file.path);
    this.#rerender();
  }

  #forgetKept(): void {
    this.#kept.clear();
    this.#keptAt.clear();
    this.#keptSeen.clear();
    this.#editBeforeIndex.clear();
  }

  /** Bases' rows, and the kept rows its query left out at the end. */
  #withKept(entries: Entry[]): Entry[] {
    if (this.#localCreatingPaths.size)
      entries = entries.filter((entry) => !this.#localCreatingPaths.has(entry.file.path));
    this.#outside.clear();
    this.#waiting.clear();
    if (!this.#kept.size) return entries;
    if (this.#filterKey() !== this.#keptFilter) {
      this.#forgetKept();
      return entries;
    }
    const have = new Set(entries.map((e) => e.file.path));
    const extra: Entry[] = [];
    const now = performance.now();
    for (const [path, file] of this.#kept) {
      if (have.has(path)) {
        this.#keptSeen.add(path);
        continue;
      }
      if (this.app.vault.getFileByPath(path) !== file) {
        this.#kept.delete(path);
        continue;
      }
      // A row just made that Bases has not taken yet is not drawn at the end «Untitled», «Does not match the
      //                                                                                                            
      // typed in stands meanwhile (S3-4). Not taken after the wait — the filter leaves it out: drawn with the hint.
      const waited = now - (this.#keptAt.get(path) ?? -Infinity);
      if (!this.#keptSeen.has(path) && waited < KEPT_WAIT_MS) {
        this.#waiting.add(path);
        if (!this.#waitTimer)
          this.#waitTimer = window.setTimeout(
            () => {
              this.#waitTimer = 0;
              this.#rerender();
            },
            KEPT_WAIT_MS - waited + 50,
          );
        if (!this.#editBeforeIndex.has(path)) continue;
      } else this.#outside.add(path);
      extra.push({
        file,
        text: (prop) => (prop.startsWith('note.') ? plainText(this.db.raw(file, prop)) : ''),
      });
    }
    return extra.length ? [...entries, ...extra] : entries;
  }

  outsideFilter(file: TFile): boolean {
    return this.#outside.has(file.path);
  }

  /**
   * How a new row's links from the filter are written (review 2A, N9): `this.file` is the note the base is
   * embedded in — on a row page, that row, so a row made in a tab links to the page as in Notion; a link to a
   * row is `[[id|Title]]` as everywhere else, never a full path.
   */
  #links(): LinkWriter {
    const store = this.#deps.store;
    const from = this.baseFile()?.path ?? '';
    const linkTo = (file: TFile, display?: string): string =>
      locateIn(this.#base, file.path)?.kind === 'row'
        ? rowLink(file.basename, store.title(file) || t('untitled'))
        : `[[${this.app.metadataCache.fileToLinktext(file, from)}${display ? `|${display}` : ''}]]`;
    // The row page owns its tab even while Bases is still updating currentFile.
    const rowPath =
      locateIn(this.#base, from)?.kind === 'tab' && !isHerePath(from)
        ? this.#root.closest('.buba-base-page-tab-view')?.closest<HTMLElement>('.buba-base-page')?.dataset
            .rowPath
        : undefined;
    const self = rowPath ? this.app.vault.getFileByPath(rowPath) : this.thisFile();
    return {
      thisLink: self && self.extension === 'md' ? linkTo(self) : null,
      link: (path, display) => {
        const file =
          this.app.vault.getFileByPath(path) ??
          this.app.metadataCache.getFirstLinkpathDest(path.replace(/\.md$/, ''), from);
        if (file) return linkTo(file, display);
        const bare = path.replace(/\.md$/, '');
        return display ? `[[${bare}|${display}]]` : `[[${bare}]]`;
      },
    };
  }

  rowMenu(at: RowMenuAt, file: TFile, extra?: (menu: Menu) => void): void {
    rowActionsMenu(
      at,
      file,
      this.db,
      this.#rows,
      {
        newTab: (row) => void this.#deps.hooks.openRow(this.app, row, 'page', { newTab: true }),
        duplicate: (files) => void this.duplicateRows(files),
        canSubitem: () => !!this.db.subitemsField() && !this.db.baseLocked(),
        subitem: (row) => void this.newSubitem(row),
      },
      extra,
    );
  }

  rowVersion(entry: Entry): string {
    // The values shown: the cache's, or what the module has just written. By the values, not the object: a checkbox
    // ticked is drawn from the module's own copy, and the cache's read of the same values a moment later is not drawn
    //                          
    const fm = this.db.frontmatter(entry.file);
    const id = this.#shownValues.id(entry.file.path, fm, 0, () => JSON.stringify(fm));
    let v = `${this.#epoch}:${id}:${badgeKey(entry.file.path)}:${this.#outside.has(entry.file.path) ? 1 : 0}`;
    // Reverse links and rollups change with other rows: the relation index says when.
    v += `:${this.db.relVersion(entry.file)}`;
    // Formulas and file properties are computed by Bases and may change without the note changing.
    for (const p of this.#computed) v += `\u0001${entry.text(p)}`;
    return v;
  }

  dataEpoch(): number {
    return this.#dataEpoch;
  }

  markRow(el: HTMLElement, key: string): void {
    this.#rows.markCursor(el, key);
  }

  editAt(el: HTMLElement, file: TFile, prop: string, list: VirtualList, key: string): void {
    const type = this.db.schema(prop).type;
    // This view's .base file owns its formula, including when it is embedded in another base.
    if (type === 'formula') return openFormulaEditor(this.app, this.db, el, this.baseFile(), prop);
    if (type !== 'relation' && type !== 'rollup' && this.db.rowRefused()) return;
    if (type === 'checkbox') {
      // A click beside the box toggles it too, as in Notion.
      this.db.put(file, prop, this.db.raw(file, prop) !== true);
      return;
    }
    list.pin(key);
    editValue(
      this.db,
      el,
      file,
      prop,
      () => {
        list.unpin(key);
        list.invalidate(key);
        this.requestUpdate();
        // Back in the view after a list or a field: its keys (Ctrl+Z, Ctrl+A) go on working.
        const now = activeDocument.activeElement;
        if (!now || now === activeDocument.body) this.#root.focus({ preventScroll: true });
      },
      () => list.refresh(key),
    );
  }

  // ---------- groups ----------

  /** Label of a group of a property: a pill for an option, a checkbox, a related row, a date or the value. */
  #groupLabel(
    prop: string,
    type: FieldType,
    key: string,
    sample: unknown,
    board = false,
  ): (el: HTMLElement) => void {
    const db = this.db;
    return (el) => {
      if (key === NO_VALUE) {
        el.createSpan({
          cls: 'buba-base-group-empty',
          text: board ? t('withoutValue', { name: db.displayName(prop) }) : t('noValue'),
        });
        return;
      }
      switch (type) {
        case 'select':
        case 'multi':
          optionLabel(el, db.schema(prop), key, db.optionColor(prop, key), db.personKind(key));
          return;
        case 'tags':
          pill(el, key);
          return;
        case 'status': {
          const o = statusOption(db.schema(prop).options, key);
          const box = el.createSpan({ cls: 'buba-base-status' });
          statusMark(box, statusLook(o), o?.color ?? 'gray');
          box.createSpan({ cls: 'buba-base-status-label', text: key });
          return;
        }
        case 'priority': {
          const p = parsePriority(key);
          const box = el.createSpan({ cls: 'buba-base-priority' });
          priorityMark(box, p);
          box.createSpan({ cls: 'buba-base-status-label', text: priorityLabel(p) });
          return;
        }
        case 'checkbox':
          el.createSpan({
            cls: key === 'true' ? 'buba-square-check is-checked' : 'buba-square-check',
            attr: { role: 'img', 'aria-label': key === 'true' ? t('checked') : t('unchecked') },
          });
          el.createSpan({ text: db.displayName(prop) });
          return;
        case 'relation': {
          const target = db.resolve(parseLink(sample)?.path ?? key, '');
          //                                                                                               
          const icon = target ? db.rowIcon(target) : null;
          if (icon) renderIcon(el.createSpan({ cls: 'buba-base-group-icon' }), icon);
          el.createSpan({
            text: target ? db.title(target) || t('untitled') : (parseLink(sample)?.label ?? key),
          });
          return;
        }
        case 'date':
          el.createSpan({ text: showDate(db.schema(prop), key, false) });
          return;
        case 'number':
          el.createSpan({
            text: formatNumber(Number(key), db.schema(prop).format, undefined, db.schema(prop).decimals),
          });
          return;
        default:
          el.createSpan({ text: formatMaybeNumber(key) });
      }
    };
  }

  /** The name of a group by week («Week of 26 Oct»), month («October 2026»), year, status group or letter. */
  #periodLabel(el: HTMLElement, key: string, unit: string | undefined, statusGroup: boolean): void {
    if (key === NO_VALUE) {
      el.createSpan({ cls: 'buba-base-group-empty', text: t('noValue') });
      return;
    }
    if (statusGroup) {
      statusMark(el, key === 'done' ? 'done' : key === 'progress' ? 'progress' : 'todo', 'gray');
      el.createSpan({ text: ` ${groupLabel(key as StatusGroup)}` });
      return;
    }
    el.setText(datePeriodLabel(key, unit, this.#today.year, intlLanguage()));
  }

  /** Groups of the rows by a property, arranged by the view's group settings (hidden ones left out). */
  #groupsBy(prop: string, entries: Entry[], board = false, every = false): GroupData[] {
    // A board keeps its columns: a card is dropped into an empty one.
    const prefs = prefsWhileSearching(this.groupPrefs(prop), !board && this.searching());
    const key = noteKey(prop);
    const field = this.db.schema(prop);
    if (key === null || field.type === 'formula' || field.type === 'file') {
      // Computed properties: the groups Bases made (only for the view's own group property).
      const groups = fullProp(this.groupBy() ?? '') === prop ? this.groups() : [];
      // Bases supplies group membership; a board or a result limit uses only the rows the view keeps.
      const manual = !Platform.isPhone && this.layout() === 'table' && this.manualOrder();
      // Bases supplies computed group membership. In an unsorted table the table supplies the order.
      const positions =
        board || manual || this.viewLimit() ? new Map(entries.map((e, i) => [e.file.path, i])) : null;
      const byKey = new Map(
        groups
          .map((g) => {
            const members = positions ? g.entries.filter((e) => positions.has(e.file.path)) : g.entries;
            if (manual && positions)
              members.sort((a, b) => positions.get(a.file.path)! - positions.get(b.file.path)!);
            return [g.hasKey ? g.key : NO_VALUE, members] as const;
          })
          .filter(([, list]) => !positions || list.length > 0),
      );
      const arranged = arrangeGroups([...byKey.keys()], (k) => byKey.get(k)?.length ?? 0, prefs);
      return (every ? arranged.ordered : arranged.shown).map((k) => ({
        key: k,
        entries: byKey.get(k) ?? [],
        label: (el) =>
          k === NO_VALUE
            ? el.createSpan({ cls: 'buba-base-group-empty', text: t('noValue') })
            : el.setText(formatMaybeNumber(k)),
        values: {},
        sample: undefined,
        collapsed: prefs.collapsed.includes(k),
      }));
    }
    // As Notion's per-type grouping (B6): a date by week, month or year, a status by its group, a text by its
    // first letter. A row made or moved into a group takes its first day, its group's first status; a letter is
    // not a value — a card dropped there keeps its own (`fixed`).
    // «Created», «Last edited» group as dates (G22), by day, week, month or year — never «Relative», and never
    // written: a row moved between their groups keeps its time.
    const stamp = isStampType(field.type);
    const unit = isDateLike(field.type) ? prefs.dates : undefined;
    const byGroup = field.type === 'status' && prefs.by === 'group';
    const byLetter = (field.type === 'text' || field.type === 'title') && prefs.by === 'letter';
    if (unit === 'week' || unit === 'month' || unit === 'year' || byGroup || byLetter) {
      const start = weekStart(intlLanguage());
      const keyOf = (e: Entry): string => {
        const raw = prop === TITLE_PROP ? this.db.title(e.file) : this.db.raw(e.file, prop);
        if (byGroup) return statusGroupKey(raw, field.options);
        if (byLetter) return letterKey(raw);
        return datePeriodKey(raw, unit as 'week' | 'month' | 'year', start);
      };
      const map = groupRows(entries, (e) => [{ key: keyOf(e), value: null }]);
      const desc = fullProp(this.groupBy() ?? '') === prop ? this.groupDirection() === 'DESC' : !!prefs.desc;
      const defaults = byGroup
        ? statusGroupOrder(map.keys(), desc)
        : defaultGroupOrder('text', undefined, map.keys(), desc);
      const arranged = arrangeGroups(defaults, (k) => map.get(k)?.items.length ?? 0, prefs);
      return (every ? arranged.ordered : arranged.shown).map((k) => {
        const sample =
          k === NO_VALUE
            ? null
            : byGroup
              ? statusGroupSample(k, field.options)
              : byLetter
                ? undefined
                : datePeriodStart(k);
        return {
          key: k,
          entries: map.get(k)?.items ?? [],
          label: (el: HTMLElement) => this.#periodLabel(el, k, unit, byGroup),
          values: k !== NO_VALUE && key && sample && !stamp ? { [key]: sample } : {},
          sample,
          fixed: byLetter || stamp,
          collapsed: prefs.collapsed.includes(k),
        };
      });
    }
    // A date grouped by when (stage 6): Overdue, Today, Tomorrow, 7 days, Later, No date — fixed order, no date
    // last; a row made in a group is due on its day.
    if (field.type === 'date' && prefs.dates === 'relative') {
      const today = this.#today;
      const map = groupRows(entries, (e) => [
        { key: dateBucket(this.db.raw(e.file, prop), today), value: null },
      ]);
      const arranged = arrangeGroups([...DATE_BUCKETS], (k) => map.get(k)?.items.length ?? 0, prefs);
      return (every ? arranged.ordered : arranged.shown)
        .filter((k) => every || map.has(k))
        .map((k) => {
          const day = bucketDate(k, today);
          return {
            key: k,
            entries: map.get(k)?.items ?? [],
            label: (el: HTMLElement) =>
              el.createSpan({
                cls: k === NO_VALUE ? 'buba-base-group-empty' : 'buba-base-group-when',
                text: dateBucketLabel(k),
              }),
            values: day && key ? { [key]: day } : {},
            sample: day,
            collapsed: prefs.collapsed.includes(k),
          };
        });
    }
    // A rollup that shows the related rows' links (a task's area through its project) groups as a relation;
    // its rows are made without a value — a rollup is never written.
    const viaRollup = field.type === 'rollup' && this.db.rollupTarget(field)?.type === 'relation';
    const type: FieldType =
      field.type === 'title' ? 'text' : viaRollup ? 'relation' : stamp ? 'date' : field.type;
    // Relations by the note the link leads to: `[[id|Title]]` and a full path to the same row are one group.
    const linkKeys = new Map<string, string | null>();
    const linkKey = (path: string): string | null => {
      if (!linkKeys.has(path)) linkKeys.set(path, this.db.linkKey(path, this.db.rowsFolder() + '/'));
      return linkKeys.get(path)!;
    };
    const map = groupRows(entries, (e) =>
      valueKeys(this.db.raw(e.file, prop), type, type === 'relation' ? linkKey : undefined),
    );
    const direction = fullProp(this.groupBy() ?? '') === prop ? this.groupDirection() : 'ASC';
    const defaults = defaultGroupOrder(type, field.options, map.keys(), direction === 'DESC');
    const arranged = arrangeGroups(defaults, (k) => map.get(k)?.items.length ?? 0, prefs);
    return (every ? arranged.ordered : arranged.shown).map((k) => {
      const g = map.get(k);
      let sample: unknown =
        g?.sample ?? (type === 'checkbox' ? k === 'true' : type === 'number' ? Number(k) : k);
      // A card moved into a relation group gets the row's link in its usual form, whatever form was met first.
      if (type === 'relation' && k !== NO_VALUE)
        sample = this.db.canonicalLink(sample, this.db.rowsFolder() + '/');
      const values: Record<string, unknown> = {};
      if (k !== NO_VALUE && !viaRollup && !stamp)
        values[key] = movedValue(undefined, type, NO_VALUE, k, sample);
      return {
        key: k,
        entries: g?.items ?? [],
        ...(stamp ? { fixed: true } : {}),
        label: this.#groupLabel(prop, type, k, sample, board),
        color:
          type === 'select' || type === 'multi' || type === 'status'
            ? this.db.optionColor(prop, k)
            : undefined,
        values,
        sample: k === NO_VALUE ? null : sample,
        collapsed: prefs.collapsed.includes(k),
      };
    });
  }

  /**
   * At most `BOARD_GROUPS_MAX` columns (and lanes), as Notion caps them; the rest gathered into one "Others (N)"
   * group. Said once per view and property, with the advice to split the board by a select field.
   */
  #capped(prop: string, groups: GroupData[]): GroupData[] {
    const { shown, rest } = capGroups(groups);
    if (!rest.length) return shown;
    const seen = new Set<string>();
    const gathered: Entry[] = [];
    for (const g of rest)
      for (const e of g.entries)
        if (!seen.has(e.file.path)) {
          seen.add(e.file.path);
          gathered.push(e);
        }
    const told = `${this.#owner}\u0001${prop}`;
    if (!toldCapped.has(told)) {
      toldCapped.add(told);
      new Notice(
        t('tooManyGroups', {
          count: groups.length,
          max: BOARD_GROUPS_MAX,
          name: this.db.displayName(prop),
        }),
      );
    }
    return [
      ...shown,
      {
        key: OTHER_GROUP,
        entries: gathered,
        label: (el) =>
          el.createSpan({ cls: 'buba-base-group-empty', text: t('otherGroups', { count: rest.length }) }),
        values: {},
        sample: undefined,
        collapsed: false,
      },
    ];
  }

  /**
   * Every group of a property with its count and state, hidden ones too, in order: for the groups menu. Counted
   * over the rows the view shows — without those Buba's conditions hide, as the list counts (review 6B, R6-8).
   */
  groupList(prop: string): GroupListItem[] {
    const prefs = this.groupPrefs(prop);
    const shown = this.#ownFilter(this.#withKept(this.entries()));
    return this.#groupsBy(prop, shown, false, true).map((g) => ({
      key: g.key,
      label: (el: HTMLElement) => g.label(el),
      count: g.entries.length,
      hidden: prefs.hidden.includes(g.key),
      pinned: prefs.pinned.includes(g.key),
    }));
  }

  // ---------- rendering ----------

  #render(): void {
    //                                                                                 
    if (this.#deps.gone?.()) return;
    const dataOnly = this.#dataOnlyDraw;
    this.#dataOnlyDraw = false;
    const indexing = obsidianIndexing(this.app);
    if (indexing && this.#waitingRevision !== null) this.#waitForProjection();
    const waiting = this.#waitingRevision !== null && this.#nativeRevision <= this.#waitingRevision;
    if (
      dataOnly &&
      (indexing || waiting) &&
      this.#drawnKey !== null &&
      this.#sameSetup() &&
      this.canRefreshData()
    ) {
      if (indexing) {
        this.#waitForProjection();
      }
      this.#retryIndexedDraw();
      if (this.#updateOwed) this.#update(); // local checkbox feedback remains independent of the full query draw
      return; // neither discard the last coherent key nor announce a completed BASE_DRAWN_EVENT
    }
    if (!indexing && !waiting) this.#clearIndexedDraw();
    else this.#retryIndexedDraw();
    try {
      // The header follows base.json too (its icon), not only Bases' data.
      this.#decorateHeader();
      // A board from before B8 takes its new settings before it is drawn, not after (`#moveBoardBy`): moved after
      // its first draw, Obsidian's report of the settings it wrote drew the same board a second time (health on a
      // fresh vault, board-open.draws 2). Moved first, the draw is made from them, and the report draws nothing.
      if (this.layout() === 'board' && typeof this.get('boardBy') === 'string') this.#moveBoardBy();
      // Bases reports the same rows again (an event in another folder; its report after the view's own redraw of a
      //                                                    
      const key = this.#drawKey();
      if (!drawingChanged(key, this.#drawnKey)) {
        // An update of the rows on screen that came with this draw (`#joinUpdate`) is made all the same.
        if (this.#updateOwed) this.#update();
        return;
      }
      // New data in a view drawn so already, nothing pending on it (a key both times): its rows on screen are put
      // in the next frame (`#draw`).
      const plain = key !== null && this.#drawnKey !== null;
      this.#drawnKey = null;
      this.#draw(plain);
      this.#drawnKey = key;
      // A draw that ended early (the module off, a board without its property) made no update of its own: the one
      // that came with it is not left owed.
      if (this.#updateOwed) this.#update();
    } catch (error) {
      console.error('Buba: base view not drawn', error);
    } finally {
      this.#drawnSetup = this.#setup();
      this.#drawnAt = performance.now();
      //                                                                                               
      this.#root.dispatchEvent(new CustomEvent(BASE_DRAWN_EVENT, { bubbles: true }));
    }
  }

  /** `#drawKey` of what was drawn last; `null` — draw anyway. */
  #drawnKey: string | null = null;

  /* 
                                                                                                                   
                                                                                                                      
                                                                                                                     
                                                                                                                                                 
                                                                                                                    
                                                                                                                        
                                                              
   */
  /** What each row's values were last read as (`#valuesKey`), by path. */
  readonly #values = new ValueIds();

  /* 
                                                                                                                 
                                                                       
   */
  #valuesKey(file: TFile, derived: readonly FieldSchema[]): number {
    const fm = this.db.frontmatter(file);
    return this.#values.id(file.path, fm, this.db.relVersion(file), () =>
      JSON.stringify([fm, derived.map((f) => this.db.raw(file, f.prop))]),
    );
  }

  #drawKey(): string | null {
    if (!this.#deps.enabled() || !this.db.baseId) return null;
    if (this.#kept.size || this.#editNew || this.#fieldToEdit || this.#placeToRestore || this.#keptPlace)
      return null;
    if (this.#renamed || obsidianIndexing(this.app) || this.db.store.field(this.db.baseId, MARK_PROP))
      return null;
    const config = this.configKey();
    if (config === null) return null;
    const today = civilToday();
    const shown = this.#shownForLayout();
    const out = [
      this.#epoch,
      this.#setup(config),
      `${today.year}-${today.month}-${today.day}`,
      this.db.store.people?.me().name ?? '',
      // A property's name is the `.base` file's, not the view's config.
      shown.map((p) => this.displayName(p)),
    ].join('\u0002');
    const data = this.rowsData();
    const rows = data?.data ?? [];
    // Computed values the view shows, sorts, groups or filters by: Bases computes them, the note may stay the same.
    const computed = new Set<string>();
    const look = (value: unknown): void => {
      if (typeof value === 'string') {
        if (/^(formula|file)\./.test(value)) computed.add(value);
      } else if (Array.isArray(value)) value.forEach(look);
      else if (value && typeof value === 'object') Object.values(value).forEach(look);
    };
    look([shown, this.getSort(), this.groupBy(), this.get('bubaFilter')]);
    const parts: string[] = [out];
    const wrapped = computed.size ? this.entries() : [];
    const derived = this.db.store
      .fields(this.db.baseId)
      .filter((f) => f.type === 'rollup' || (f.type === 'relation' && !!f.reverseOf));
    // A row note read once a draw: with sub-items the loop over the base's notes below meets Bases' rows again.
    const read = new Map<string, number>();
    const valuesOf = (file: TFile): number => {
      let id = read.get(file.path);
      if (id === undefined) read.set(file.path, (id = this.#valuesKey(file, derived)));
      return id;
    };
    const boardRelations =
      this.layout() === 'board' && this.boardSubItems() !== 'off' && this.db.subitemsField();
    rows.forEach((entry, i) => {
      let row = `${entry.file.path}:${valuesOf(entry.file)}`;
      // A filtered-out direct child or parent can change the count or link label on this card.
      if (boardRelations) row += `:${this.db.relVersion(entry.file)}`;
      for (const p of computed) row += `\u0001${wrapped[i]?.text(p) ?? ''}`;
      parts.push(row);
    });
    // Bases' own groups count only where the view draws them: a group by a computed property (`#groupsBy`). The
    // view groups by a note's property itself, from the rows and values above; asking Bases for its groups made it
    //                                                                                                            
    const by = this.groupBy();
    const prop = by ? fullProp(by) : null;
    const fromBases =
      prop !== null && (noteKey(prop) === null || ['formula', 'file'].includes(this.db.schema(prop).type));
    if (fromBases)
      for (const g of data?.groupedData ?? []) parts.push(`g${valueText(g.key)}:${g.entries.length}`);
    // Sub-items draw rows Bases does not give — a grey parent, a sub-item outside the filter — from their notes, and
    // the rows opened here: every row note of the base counts, and what is open.
    if (this.layout() !== 'board' && this.#nesting()) {
      parts.push(`o${JSON.stringify(this.#open().data())}`);
      for (const file of this.db.store.rows(this.db.baseId)) parts.push(`n${file.path}:${valuesOf(file)}`);
    }
    return parts.join('\u0002');
  }

  /* 
                                                                                                                  
                                                                                                                   
                                                                                                                
                                                                                                            
                                                          
   */
  #draw(plain = false): void {
    if (!this.#deps.enabled()) {
      this.#layout?.destroy();
      this.#layout = null;
      this.#shape = '';
      this.#root.empty();
      this.#root.createDiv({ cls: 'buba-base-empty-state', text: t('moduleOff') });
      return;
    }
    const context = this.searchContext();
    if (this.#beforeSearch && this.#beforeSearch.context !== context) this.#beforeSearch = null;
    const searching = !!this.searchText();
    if (
      searching &&
      !this.#beforeSearch &&
      this.#drawnView === this.currentViewName() &&
      this.#layout instanceof RowsLayout
    )
      this.#beforeSearch = { context, place: this.#layout.searchPlace() };
    const restore = !searching ? this.#beforeSearch : null;
    if (restore) plain = false;
    this.#dataEpoch++;
    // The rows on screen go in the next frame (`plain`, a list or table kept).
    let later = false;
    const page = this.#root.closest<HTMLElement>('.buba-base-page');
    const returning = page && returningToPage.get(page);
    if (returning && this.#resumeCreated(returning)) returningToPage.delete(page);
    const all = this.#withKept(this.entries());
    const { kept, ordered } = this.db.withRowReads(() => {
      const kept = this.#ownFilter(all);
      return { kept, ordered: this.#manualOrder(this.#ownSort(kept)) };
    });
    // The limit of «Results» counts the rows the view shows, in its order (Bases' rows come uncut, `takeWholeResult`),
    // after a flat list of sub-items chose its parents or sub-items: chosen after, a limit of 7 showed fewer.
    const limit = this.viewLimit();
    const counted = this.#limited(this.#subitemRows(ordered), limit);
    const entries = counted.rows;
    this.#filterNotes(all.length - kept.length);
    // «Show all (N)» counts as the limit does: with nested sub-items the rows that stand on their own.
    this.#viewRowCount = counted.count;
    this.#drawnCount = limit ? Math.min(limit, counted.count) : entries.length;
    this.#shownEntries = entries;
    this.#sayCounts();
    this.#byPath = new Map(entries.map((e) => [e.file.path, e]));
    const id = this.db.baseId;
    if (id && !warnedLarge.has(id)) {
      const count = this.#deps.store.rows(id).length;
      if (overRowsLimit(count)) {
        warnedLarge.add(id);
        new Notice(t('rowsLimit', { count, limit: ROWS_SOFT_LIMIT }));
      }
    }
    const layout = this.layout();
    const shown = this.#shownForLayout(layout);
    this.#computed = shown.filter((p) => /^(formula|file)\./.test(p));
    this.#root.dataset.layout = layout;
    if (id) this.#root.dataset.bubaBase = id;
    this.#root.toggleClass('is-locked', this.locked());
    this.#root.toggleClass('is-base-locked', this.db.baseLocked());
    this.#root.toggleClass('no-row-icons', !this.db.rowIcons());
    this.#root.toggleClass('no-vertical-lines', !this.verticalLines());
    this.#rules = this.colorRules();
    this.#today = civilToday();
    const common = [
      layout,
      shown,
      // A rule change draws every row anew; so does a new day (relative dates in rules).
      JSON.stringify(this.#rules),
      this.#rules.length ? `${this.#today.year}-${this.#today.month}-${this.#today.day}` : '',
      this.locked(),
      this.db.rowIcons(),
      shown.map((p) => this.width(p)),
      this.alignColumns(),
      this.listPin(),
      JSON.stringify(this.get('listWidths') ?? null),
      JSON.stringify(this.relationCountProps()),
      this.phoneTwoLines(),
      this.groupLines(),
      this.listDensity(),
      this.listHoverReveal(),
      this.frozenColumns(),
    ];

    if (layout === 'board') {
      const prop = this.boardProp();
      const laneProp = this.laneProp();
      const cover = this.cover();
      const opts = {
        layout: this.cardLayout(),
        size: this.cardSize(),
        icon: this.cardIcon(),
        wrap: this.wrapText(),
        cover,
        colored: this.colorColumns(),
        laneLines: this.laneLines(),
        subItems: this.db.subitemsField() ? this.boardSubItems() : ('off' as const),
      };
      const props = shown.filter((p) => p !== cover);
      const shape = JSON.stringify([
        ...common,
        this.#epoch,
        prop,
        laneProp,
        opts,
        this.boardSubItemsInclude(),
      ]);
      if (!prop) {
        this.#shownEntries = [];
        this.#replace(null, shape);
        const setup = this.#root.createDiv({ cls: 'buba-base-empty-state' });
        setup.createDiv({ text: t('boardNeedsProperty') });
        if (this.db.baseId && !this.db.baseLocked()) boardAdd(setup, () => void this.newRow(), true);
        return;
      }
      let board = this.#layout instanceof BoardLayout && shape === this.#shape ? this.#layout : null;
      if (!board) {
        board = new BoardLayout(this, this.#root, opts, props);
        this.#replace(board, shape);
      }
      const cards = entries;
      const columns = this.#capped(prop, this.#groupsBy(prop, cards, true));
      // An empty board has no lanes to put its cells in: it is drawn without lanes, so every column still has
      // its «+ New» (review 6B, R6-7). Lanes all hidden by the person still show nothing.
      const lanesBy = laneProp && cards.length ? laneProp : null;
      const lanes = lanesBy
        ? this.#capped(lanesBy, this.#groupsBy(lanesBy, cards))
        : [{ key: '', entries: cards, label: () => {}, values: {}, sample: undefined, collapsed: false }];
      const laneSets = new Map<string, Set<string>>();
      const data: BoardData = {
        prop,
        laneProp: lanesBy,
        columns,
        lanes,
        ...(opts.subItems !== 'off' && {
          subItemsOf: (file: TFile) => this.db.childRows(file),
          ...(opts.subItems === 'flat' &&
            this.boardSubItemsInclude() !== 'parents' && {
              parentOf: (file: TFile) => this.db.parentRow(file),
            }),
        }),
        cell: (lane, column) => {
          if (!lanesBy) return column.entries;
          let set = laneSets.get(lane.key);
          if (!set) laneSets.set(lane.key, (set = new Set(lane.entries.map((e) => e.file.path))));
          return column.entries.filter((e) => set.has(e.file.path));
        },
      };
      board.setData(data, searching && !cards.length ? this.searchText() : null);
    } else {
      const shape = JSON.stringify(common);
      let rows =
        this.#layout instanceof RowsLayout &&
        ((shape === this.#shape &&
          (this.#epoch === this.#layoutEpoch ||
            (this.#drawnView === this.currentViewName() && this.#layout.holdsDateBinding()))) ||
          (this.#layout.hasCreation() && this.#drawnView === this.currentViewName()))
          ? this.#layout
          : null;
      later = plain && !!rows && this.#onScreen && this.#drawnView === this.currentViewName();
      if (!rows) {
        rows = new RowsLayout(this, this.#root, layout, shown);
        this.#replace(rows, shape);
      }
      const gprop = this.groupBy() ? fullProp(this.groupBy()!) : null;
      const under = gprop ? this.#underParents(entries) : null;
      const groups: GroupData[] = gprop
        ? this.#groupsBy(gprop, under?.tops ?? entries)
        : [{ key: '', entries, label: () => {}, values: {}, sample: undefined, collapsed: false }];
      //                                                                                                              
      // to another group with a grey copy of its parent.
      if (under) for (const g of groups) g.entries = g.entries.flatMap(under.withSubs);
      if (gprop && this.groupLines())
        for (const g of groups)
          g.line = (g.color ? optionColorCss(g.color) : null) ?? 'var(--background-modifier-border-hover)';
      // A second grouping is the board's alone, as Notion (B8): a table or list ignores a stored one.
      this.db.withRowReads(() =>
        rows.setData(groups, gprop, this.#nesting(), this.db.subitemsMode().show === 'nested'),
      );
    }
    if (later) this.#updateNextFrame();
    else this.#update(true);
    this.#rows.sync();
    // Another view opens at its top, or where it was left (Bases gives that place back): the rows kept the place
    // of the view before (audit 31.10, a phone: «Done» opened at its last rows after a scroll down «Active»). So
    // a replaced layout's place is put back only within the same view, else its late frame would undo the top.
    const view = this.currentViewName();
    const renamed = this.#renamed?.[0] === this.#drawnView && this.#renamed?.[1] === view;
    const switched = !renamed && this.#drawnView !== null && this.#drawnView !== view;
    if (switched) this.#keptPlace = null;
    else this.#putKeptPlace();
    if (renamed) this.#renamed = null;
    else if (switched && this.#layout) {
      const scroller = this.#layout.scroller;
      verticalViewport(scroller).scrollTop = 0;
      scroller.scrollLeft = 0;
    }
    this.#drawnView = view;
    this.#restorePlace();
    if (restore) {
      this.#beforeSearch = null;
      if (this.#layout instanceof RowsLayout) this.#layout.restoreSearchPlace(restore.place);
    }
    this.#editPendingTitle();
    this.#scheduleReveal?.();
    if (this.#fieldToEdit) window.setTimeout(() => this.#openPendingField(), 30);
  }

  manualOrder(): boolean {
    return !this.getSort().length;
  }

  /**
   * A view without a sort shows its rows in their manual order (A5): by `buba-rank`, else by id — the order they
   * were made in (core/bases/rank.ts).
   */
  #manualOrder(entries: Entry[]): Entry[] {
    if (this.getSort().length) return entries;
    const store = this.#deps.store;
    // Kept between redraws, and for every view of the base: a row's key read again only when its note changed, the
    // sort only when a key did (G40).
    return rankOrderOf(store, this.db.baseId ?? '').order(
      entries,
      (e) => e.file.path,
      (p) => store.rowVersion(p),
      (e) => rankOf(store.frontmatter(e.file)[RANK_KEY], e.file.basename),
    );
  }

  /**
   * Bind a new row's input to its initialized file. A desktop footer can edit its local row before Bases
   * returns it. Other entry points wait for their ordinary position before falling back to opening the page.
   */
  #editPendingTitle(): void {
    const pending = this.#editNew;
    const layout = this.#layout;
    if (!pending) return;
    if (!(layout instanceof RowsLayout)) {
      this.#editNew = null;
      void this.#saveCarriedTitle(this.app.vault.getFileByPath(pending.path), pending.carry);
      return;
    }
    const waited = performance.now() - pending.since;
    if (
      !pending.carry &&
      (this.#outside.has(pending.path) || this.#waiting.has(pending.path)) &&
      waited < KEPT_WAIT_MS
    ) {
      // No later report of Bases is promised: one more draw when the wait is over.
      window.setTimeout(() => this.#rerender(), KEPT_WAIT_MS + 50 - waited);
      return;
    }
    const carry = pending.carry;
    if (carry?.composing) {
      carry.afterComposition = () => {
        if (this.#editNew === pending) this.#editPendingTitle();
      };
      return;
    }
    this.#editNew = null;
    if (carry?.done[0]?.end === 'Tab') {
      // Tab can precede both the file and its sorted position. Commit without opening
      // a second editor at the provisional position, then follow this exact file.
      const file = this.app.vault.getFileByPath(pending.path);
      const reveal =
        !!carry.cancelTab && ownsCarry(this.#root, carry) && this.#root.doc.activeElement === carry.input;
      const writing = this.#saveCarriedTitle(file, carry);
      if (file && reveal) {
        this.#root.focus({ preventScroll: true });
        this.revealCreation(file, writing);
      }
      return;
    }
    if (carry && !carry.done.length && this.#root.doc.activeElement !== carry.input) {
      void this.#saveCarriedTitle(this.app.vault.getFileByPath(pending.path), carry);
      return;
    }
    if (layout.editTitleOf(pending.path, carry)) return;
    const file = this.app.vault.getFileByPath(pending.path);
    // Typed while the row was made (S3-4): its title, though the row opens as a page.
    const request = this.#editRequest;
    void this.#saveCarriedTitle(file, pending.carry).then(() => {
      if (file && !this.#closed && request === this.#editRequest && this.#root.isConnected)
        this.#openCreated(file);
    });
  }

  // ---------- the view's own filter and sort (stage 4) ----------

  /**
   * The line above the rows that says what filters the view beyond Obsidian's own filter (review 4, NEW-4):
   * "Hidden by Buba's conditions: 17" with a link to them, and a warning when Obsidian's filter names a property
   * the module computes (a rollup, the reverse side of a relation) — Obsidian sees no value there, so its filter
   * empties the table; that warning is also a notice, once per view and filter.
   */
  #filterNotes(hidden: number): void {
    this.#hidden = hidden;
    // Shown only when the conditions hide something (review 6, T6): «Hidden: 0» on every template view was noise;
    // the badge on the filter button still says the view has them.
    // The module's part is one filter with Bases' now (B1): no separate «hidden by Buba's conditions» line.
    const own = false;
    const computed = this.db
      .knownProps()
      .map((p) => this.db.schema(p))
      .filter((f) => f.type === 'rollup' || (f.type === 'relation' && !!f.reverseOf))
      .map((f) => noteKey(f.prop))
      .filter((k): k is string => !!k);
    const blind = computed.length
      ? [
          ...new Set([
            ...keysInFilter(this.filters('view'), computed),
            ...keysInFilter(this.filters('base'), computed),
          ]),
        ]
      : [];
    // A big base while Obsidian indexes: its rows fill in as it goes; checked again until indexing is done.
    const indexing =
      obsidianIndexing(this.app) && this.#deps.store.rows(this.db.baseId).length >= INDEXING_NOTE_ROWS;
    if (indexing && !this.#indexingCheck)
      this.#indexingCheck = window.setTimeout(() => {
        this.#indexingCheck = 0;
        this.#filterNotes(this.#hidden);
      }, INDEXING_CHECK_MS);
    let bar = this.#root.querySelector<HTMLElement>(':scope > .buba-base-notes');
    if (!own && !blind.length && !indexing) {
      bar?.remove();
      this.#root.removeClass('has-notes');
      return;
    }
    if (!bar) {
      bar = createDiv({ cls: 'buba-base-notes' });
      this.#root.prepend(bar);
    }
    this.#root.addClass('has-notes');
    bar.empty();
    const toOwn = (link: HTMLElement) => link.addEventListener('click', () => this.openFilter(link));
    if (indexing) {
      const line = bar.createDiv({ cls: 'buba-base-note' });
      setIcon(line.createSpan({ cls: 'buba-base-note-icon' }), 'loader');
      line.createSpan({ text: t('indexingNote') });
    }
    if (own) {
      const line = bar.createDiv({ cls: 'buba-base-note' });
      setIcon(line.createSpan({ cls: 'buba-base-note-icon' }), 'list-checks');
      const body = line.createSpan({ text: `${t('ownHidden', { count: hidden })} · ` });
      toOwn(body.createSpan({ cls: 'buba-base-note-link', text: t('ownEdit') }));
    }
    if (blind.length) {
      const names = blind.map((k) => this.db.displayName(`note.${k}`)).join(', ');
      const line = bar.createDiv({ cls: 'buba-base-note mod-warning' });
      setIcon(line.createSpan({ cls: 'buba-base-note-icon' }), 'alert-triangle');
      const body = line.createSpan({ text: `${t('blindFilter', { names })} ` });
      toOwn(body.createSpan({ cls: 'buba-base-note-link', text: t('filter') }));
      const key = `${this.db.baseId}:${this.currentViewName()}:${blind.join('|')}`;
      if (!warnedBlind.has(key)) {
        warnedBlind.add(key);
        new Notice(t('blindFilterNotice', { names }), 8000);
      }
    }
  }

  /** How the filter sees a property: its type, and whether Bases has no value of it (the module computes it). */
  readonly fieldOf = (prop: string): FieldInfo => {
    const s = this.db.schema(prop);
    return {
      type: s.type,
      computed: s.type === 'rollup' || (s.type === 'relation' && !!s.reverseOf),
      ...(s.people ? { people: true } : {}),
    };
  };

  /** The view's one filter (block B): Bases' `filters` of the view and the module's `bubaFilter` as one tree. */
  filterScope(): string[] {
    return scopedConditions(this.filters('base'), rowsFilter(this.db.baseId, this.#base)).fixed;
  }

  filterTree(scope: 'view' | 'base' = 'view'): FilterGroup {
    if (scope === 'base')
      return parseFilter(
        scopedConditions(this.filters('base'), rowsFilter(this.db.baseId, this.#base)).user,
        this.fieldOf,
      );

    return unifyFilter(
      this.filters('view'),
      this.get('bubaFilter'),
      this.get('bubaFilterAny') === true,
      this.fieldOf,
    );
  }

  /** Writes the tree: what Bases tests into its filter, the rest into `bubaFilter` (core/bases/filter-tree.ts). */
  setFilterTree(tree: FilterGroup, scope: 'view' | 'base' = 'view'): boolean {
    const { bases, own, ownAny } = splitFilter(tree, this.fieldOf);
    if (blindRaw(tree, this.fieldOf).size) {
      new Notice(t('filterBlindRaw'));
      return false;
    }
    if (scope === 'base' && own) {
      new Notice(t('filterComputedViewOnly'));
      return false;
    }
    const before = this.filterState(scope);
    if (
      !this.setViewFilters(scope === 'base' ? withScopedConditions(this.filterScope(), bases) : bases, scope)
    ) {
      new Notice(t('filterNotSaved'));
      return false;
    }
    if (scope === 'view') {
      this.set('bubaFilter', own);
      this.set('bubaFilterAny', ownAny || null);
    }
    const after = this.filterState(scope);
    if (before && after)
      this.#rememberViewChange(before, after, (file, at, from, to) =>
        this.replayFilter(file, at, scope, from, to),
      );
    return true;
  }

  /** Rules of the view's filter, as the panel shows them (the filter of all views is the base's scope, kept apart). */
  filterCount(): number {
    return countRules(this.filterTree());
  }

  /** Opens the filter panel at `anchor` (by default under Obsidian's «Filter» button). */
  openFilter(anchor?: HTMLElement, prop?: string, parent?: FilterParent): void {
    if (this.viewStructureLocked()) return;
    const at = anchor ?? this.#barAnchor('.bases-toolbar-filter-menu') ?? this.#root;
    openFilterPanel(this, at, prop, parent);
  }

  #nativeFilter = false;
  readonly #filterButtons = new WeakSet<HTMLElement>();
  /** The rows the view drew last (`null` before its first drawing): what Obsidian's result counts say. */
  #drawnCount: number | null = null;
  /** The view's rows after its own filter, before the limit of «Results», counted as the limit counts them. */
  #viewRowCount: number | null = null;
  /** The rows drawn last, as the view shows them: what copying and the CSV take (`shownRows`). */
  #shownEntries: Entry[] | null = null;

  protected override shownRows(): Entry[] | null {
    const shown = this.#shownEntries;
    // A table or list: in the order on screen — by groups, sub-items under their parents; a grey parent outside the
    // view's filter is not one of its rows.
    const layout = this.#layout;
    if (!shown || !layout) return shown;
    const out: Entry[] = [];
    // A board's hidden columns, folded lanes and sub-items are absent from its card order. A row can have cards
    // in several groups; copying still gives one row per file, at its first card in reading order.
    const paths = layout instanceof BoardLayout ? new Set(layout.order()) : layout.order();
    for (const path of paths) {
      const e = this.#byPath.get(path);
      if (e) out.push(e);
    }
    return out;
  }
  readonly #drawnCountOf = (): number | null => this.#drawnCount;

  /* 
                                                                                                                      
                                                           
   */
  #sayCounts(): void {
    const at = this.headerEl()?.parentElement;
    if (!at) return;
    for (const sel of RESULT_COUNTS) {
      const el = at.querySelector<HTMLElement>(sel);
      if (!el) continue;
      const stop = sayResultCount(el, this.#drawnCountOf);
      if (this.#counted.has(el)) continue;
      this.#counted.add(el);
      this.register(stop);
    }
  }
  readonly #counted = new WeakSet<HTMLElement>();

  /** Obsidian's own filter window (expressions by hand, the filter of all views): the button, let through once. */
  openObsidianFilter(): void {
    this.#nativeFilter = true;
    try {
      //                                                                                                      
      const h = this.headerEl();
      const item = h?.querySelector<HTMLElement>('.bases-toolbar-filter-menu');
      const at = Platform.isPhone ? item : this.#barAnchor('.bases-toolbar-filter-menu');
      if (h && item && at && at !== item)
        clickNative(
          h.querySelector<HTMLElement>('.bases-toolbar') ?? h,
          '.bases-toolbar-filter-menu',
          at,
          true,
        );
      else this.clickToolbar('bases-toolbar-filter-menu');
    } finally {
      this.#nativeFilter = false;
    }
  }

  #ownFilter(entries: Entry[]): Entry[] {
    const own = ownGroup(this.get('bubaFilter'), this.get('bubaFilterAny') === true);
    if (!own.items.length) return entries;
    const today = civilToday();
    const language = intlLanguage();
    const read = (e: Entry) => (p: string) => {
      const s = this.db.schema(p);
      const raw =
        p === TITLE_PROP ? this.db.title(e.file) : noteKey(p) === null ? e.text(p) : this.db.raw(e.file, p);
      return { raw, type: exprType(s), options: s.options };
    };
    const me = this.db.store.people?.me().name;
    // Whether a row is done counts for «overdue» alone; read for every row it was a tenth of a ticked checkbox's
    //                                          
    const done = usesOp(own, 'overdue');
    return entries.filter(
      (e) =>
        this.#kept.has(e.file.path) ||
        matchFilter(own, read(e), today, { rowDone: done ? this.db.rowDone(e.file) : null, language, me }),
    );
  }

  /**
   * Bases' order, unless the sort names a property Bases cannot sort (a rollup, a reverse relation, a status by
   * its groups, a priority by level): then the view sorts by the whole sort list itself.
   */
  #ownSort(entries: Entry[]): Entry[] {
    const sorts = this.getSort().map((s) => ({
      prop: fullProp(s.property),
      descending: s.direction === 'DESC',
    }));
    if (!sorts.some((s) => needsOwnSort(this.db.schema(s.prop)))) return entries;
    const titles = (raw: unknown) =>
      (Array.isArray(raw) ? raw : [raw]).map((v) => {
        const path = parseLink(v)?.path;
        const f = path ? this.db.resolve(path, this.db.rowsFolder() + '/') : null;
        return f ? this.db.title(f) : String(v);
      });
    return sortRows(
      entries,
      sorts.map((s) => {
        const field = this.db.schema(s.prop);
        return {
          descending: s.descending,
          key: (e: Entry) =>
            s.prop === TITLE_PROP
              ? this.db.title(e.file) || null
              : noteKey(s.prop) === null
                ? e.text(s.prop) || null
                : sortKey(this.db.raw(e.file, s.prop), field, titles),
        };
      }),
    );
  }

  // ---------- sub-items (stage 4) ----------

  /** Rows whose sub-items are shown, per view on this device; Notion starts with them folded. */
  #openItems: ItemDisclosure | null = null;
  #openFor = '';

  #watchDisclosure(): () => void {
    let peers = disclosureViews.get(this.app);
    if (!peers) disclosureViews.set(this.app, (peers = new Set()));
    peers.add(this);
    return () => {
      peers.delete(this);
    };
  }

  #openKey(): string {
    return itemDisclosureKey(
      `${this.#base}/${this.db.baseId}`,
      this.baseFile()?.path ?? this.thisFile()?.path ?? '',
      this.currentViewName(),
    );
  }

  #open(): ItemDisclosure {
    if (!this.#openItems || this.#openFor !== this.#openKey()) {
      this.#openFor = this.#openKey();
      const saved: unknown =
        this.app.loadLocalStorage(this.#openKey()) ??
        this.app.loadLocalStorage(`buba-base-open-items:${this.db.baseId}:${this.currentViewName()}`);
      this.#openItems = new ItemDisclosure(saved);
    }
    return this.#openItems;
  }

  itemOpen(path: string, initial: boolean): boolean {
    return this.#open().open(path, initial);
  }

  toggleItem(path: string, desired?: boolean, deferDraw = false): void {
    const open = this.#open();
    open.set(path, desired ?? !open.open(path));
    this.app.saveLocalStorage(this.#openKey(), open.data());
    for (const peer of disclosureViews.get(this.app) ?? [])
      if (peer !== this && peer.#openKey() === this.#openKey()) {
        peer.#openItems = null;
        peer.#rerender();
      }
    if (!deferDraw) this.#rerender();
  }

  /**
   * Table and list rows with their sub-items, when the base has sub-items on, as its setting says (E4): nested,
   * with grey parents the filter does not take; a flat list with the number of sub-items; off — `null`, plain rows.
   */
  #nesting(): ((entries: Entry[]) => NestedEntry[]) | null {
    if (!this.db.subitemsField()) return null;
    const mode = this.db.subitemsMode();
    if (mode.show === 'off') return null;
    const open = this.#open();
    const byPath = this.#byPath;
    // A row the view does not show (a grey parent, a sub-item of a parent shown whole) is drawn from its note.
    const entryOf = (file: TFile): Entry =>
      byPath.get(file.path) ?? {
        file,
        text: (prop) => (prop.startsWith('note.') ? plainText(this.db.raw(file, prop)) : ''),
      };
    return (entries) =>
      arrange(entries, {
        keyOf: (e) => e.file.path,
        parentOf: (e) => {
          const p = this.db.parentRow(e.file);
          return p ? entryOf(p) : null;
        },
        childrenOf: (e) => this.db.childRows(e.file).map(entryOf),
        isOpen: (k) => open.open(k),
        explicitOpen: (k) => open.explicit(k),
        mode,
      });
  }

  /* 
                                                                                                                     
                                                                                                                      
                                                                                        
   */
  #underParents(entries: Entry[]): { tops: Entry[]; withSubs: (e: Entry) => Entry[] } | null {
    if (!this.db.subitemsField() || this.db.subitemsMode().show !== 'nested') return null;
    const inView = new Set(entries.map((e) => e.file.path));
    const subs = new Map<string, Entry[]>();
    const tops: Entry[] = [];
    for (const e of entries) {
      const parent = this.db.parentRow(e.file)?.path;
      if (parent && parent !== e.file.path && inView.has(parent)) {
        let list = subs.get(parent);
        if (!list) subs.set(parent, (list = []));
        list.push(e);
      } else tops.push(e);
    }
    if (!subs.size) return null;
    const withSubs = (e: Entry, seen = new Set<string>()): Entry[] => {
      if (seen.has(e.file.path)) return [];
      seen.add(e.file.path);
      return [e, ...(subs.get(e.file.path) ?? []).flatMap((c) => withSubs(c, seen))];
    };
    // A loop of parents (A under B under A) has no top: its rows stand on their own, never lost.
    const reached = new Set(tops.flatMap((e) => withSubs(e)).map((e) => e.file.path));
    for (const e of entries) if (!reached.has(e.file.path)) tops.push(e);
    return { tops, withSubs: (e) => withSubs(e) };
  }

  /**
   * The first `limit` rows of the view in its order (the limit of «Results»). With nested sub-items it counts the rows
   * that stand on their own, each with its sub-items in the view: cut row by row, a limit of 7 kept two parents with
   * their five sub-items folded away — two rows seen (live pass 15.11). `count` — the rows the limit counts, all of
   * them: what «Show all (N)» says. `limit` 0 — every row, `count` not worked out past the rows' number.
   */
  #limited(rows: Entry[], limit: number): { rows: Entry[]; count: number } {
    if (
      !limit ||
      this.layout() === 'board' ||
      !this.db.subitemsField() ||
      this.db.subitemsMode().show !== 'nested'
    )
      return { rows: limit && rows.length > limit ? rows.slice(0, limit) : rows, count: rows.length };
    // Use the same inclusion and grey ancestors as the layout. A parent excluded by «Sub-items only» must not
    // consume a slot; sub-items sharing a grey ancestor belong to one branch. Own parents can stay closed here:
    // only the top-level rows determine the choice, not their disclosure state.
    const arranged = arrange(
      rows.map((e) => e.file),
      {
        keyOf: (file) => file.path,
        parentOf: (file) => this.db.parentRow(file),
        childrenOf: (file) => this.db.childRows(file),
        isOpen: () => false,
        mode: this.db.subitemsMode(),
      },
    );
    const roots = arranged.filter((row) => row.depth === 0).map((row) => row.item.path);
    const chosen = new Set(roots.slice(0, limit));
    // Keep all source descendants of a chosen branch, including folded ones. Memoized and iterative: imported
    // chains can be deep, and walking each row all the way up would be quadratic (or overflow a recursive walk).
    const rootOf = new Map<string, string | null>(roots.map((path) => [path, path]));
    const branchOf = (file: TFile): string | null => {
      const chain = new Set<string>();
      let at: TFile | null = file;
      while (at && !rootOf.has(at.path) && !chain.has(at.path)) {
        chain.add(at.path);
        at = this.db.parentRow(at);
      }
      const root = at ? (rootOf.get(at.path) ?? null) : null;
      for (const path of chain) rootOf.set(path, root);
      return root;
    };
    return { rows: rows.filter((e) => chosen.has(branchOf(e.file) ?? '')), count: roots.length };
  }

  /** A flat list of sub-items keeps the rows «Filter applies to» names (E4): parents only, sub-items only. */
  #subitemRows(entries: Entry[]): Entry[] {
    if (!this.db.subitemsField()) return entries;
    if (this.layout() === 'board') {
      const mode = this.boardSubItems();
      if (mode === 'off') return entries;
      const include = mode === 'card' ? 'parents' : this.boardSubItemsInclude();
      return flatRows(entries, (e) => (this.db.parentRow(e.file) ? e : null), include);
    }
    const mode = this.db.subitemsMode();
    if (mode.show !== 'flat') return entries;
    return flatRows(entries, (e) => (this.db.parentRow(e.file) ? e : null), mode.include);
  }

  /* 
                                                                                                                      
                                                                                                                   
                                                                                                      
                                                                                                     
   */
  async newSubitem(
    parentRow: TFile,
    values?: Record<string, unknown>,
    opts: { after?: TFile; draft?: RowCreation; carry?: Carry } = {},
  ): Promise<void> {
    if (
      !opts.draft &&
      !Platform.isPhone &&
      this.#layout instanceof RowsLayout &&
      this.#layout.kind === 'list'
    ) {
      this.#layout.createSubitem(parentRow, values, opts.after);
      return;
    }
    const parent = this.db.subitemsField();
    const key = parent ? noteKey(parent.prop) : null;
    if (!key) return;
    const open = this.#open();
    if (!open.open(parentRow.path)) this.toggleItem(parentRow.path, true);
    // The group's values, but a date group's date only when the parent has none: it takes the parent's due date.
    const isDate = (k: string) => this.db.schema(`note.${k}`).type === 'date';
    const inheritedGroups = this.#compatibleCreationValues(parentRow, this.#groupValuesOf(parentRow));
    const made = subitemValues(values ?? {}, inheritedGroups, isDate);
    // The parent's values of what the view's filters name too: a sub-item of a task in «This week» got no due date
    //                                                        
    const preset = this.#creationValues({});
    const filtered = { ...this.#filterValuesOf(parentRow), ...made, ...preset };
    await this.newRow(
      { ...filtered, ...(values?.title ? { title: values.title } : {}), [key]: this.db.rowLink(parentRow) },
      { edit: true, after: opts.after, draft: opts.draft, carry: opts.carry, parent: parentRow },
    );
  }

  /** A row's stored values of the properties the view's and the base's filters name (`keysInFilter`). */
  #filterValuesOf(row: TFile): Record<string, unknown> {
    const known = this.db
      .knownProps()
      .filter((p) => p.startsWith('note.') && p !== TITLE_PROP)
      .map((p) => noteKey(p)!)
      .filter(Boolean);
    const keys = new Set([
      ...keysInFilter(this.filters('base'), known),
      ...keysInFilter(this.filters('view'), known),
    ]);
    const ownKeys = (node: FilterNode): void => {
      if (node.kind === 'group') node.items.forEach(ownKeys);
      else if (node.kind === 'rule') {
        const key = noteKey(node.prop);
        if (key) keys.add(key);
      }
    };
    ownKeys(this.filterTree());
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      const prop = `note.${key}`;
      const s = this.db.schema(prop);
      if (READ_ONLY_TYPES.includes(s.type) || s.reverseOf || isStampType(s.type) || key.startsWith('buba-'))
        continue;
      const v = this.db.raw(row, prop);
      if (v !== undefined && v !== null && v !== '') out[key] = structuredClone(v);
    }
    return this.#compatibleCreationValues(row, out);
  }

  #compatibleCreationValues(row: TFile, values: Record<string, unknown>): Record<string, unknown> {
    const trees = [parseFilter(this.filters('base'), this.fieldOf), this.filterTree()];
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      const prop = `note.${key}`,
        schema = this.db.schema(prop);
      if (READ_ONLY_TYPES.includes(schema.type) || schema.reverseOf || key.startsWith('buba-')) continue;
      let unsafe = false;
      const rules: FilterNode[] = [];
      const collect = (node: FilterNode, underOr = false): void => {
        if (node.kind === 'group')
          node.items.forEach((child) => collect(child, underOr || node.conj !== 'and'));
        else if (node.kind === 'rule' && node.prop === prop) {
          if (underOr) unsafe = true;
          else rules.push(node);
        }
      };
      trees.forEach((tree) => collect(tree));
      if (unsafe) continue;
      const fits = matchFilter(
        { kind: 'group', conj: 'and', items: rules },
        (p) => {
          const field = this.db.schema(p);
          return {
            raw: p === prop ? value : this.db.raw(row, p),
            type: exprType(field),
            options: field.options,
          };
        },
        civilToday(),
        { rowDone: this.db.rowDone(row), language: intlLanguage(), me: this.db.store.people?.me().name },
      );
      if (fits) out[key] = structuredClone(value);
    }
    return out;
  }

  /** A row's stored values of the view's group and sub-group properties: what puts a new row in its groups. */
  #groupValuesOf(row: TFile): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const g of [this.groupBy(), this.subGroupBy()]) {
      if (!g) continue;
      const prop = fullProp(g);
      const key = noteKey(prop);
      const s = this.db.schema(prop);
      if (!key || prop === TITLE_PROP || s.type === 'rollup' || s.reverseOf) continue;
      const v = this.db.raw(row, prop);
      if (v !== undefined && v !== null && v !== '') out[key] = v;
    }
    return out;
  }

  /** Documents whose scrolls redraw the view: the main window's and that of each pop-out window it was shown in. */
  readonly #scrollDocs = new Set<Document>();

  /* 
                                                                                                                  
                                                                                                                   
                                                
   */
  #listenScroll(): void {
    const doc = this.#root.doc ?? document;
    if (this.#scrollDocs.has(doc)) return;
    this.#scrollDocs.add(doc);
    this.registerDomEvent(
      doc,
      'scroll',
      (e) => {
        const target = e.target as Node | null;
        if (!target || target === doc || this.#root.contains(target) || target.contains(this.#root))
          this.#requestScrollUpdate();
      },
      { capture: true, passive: true },
    );
  }

  /*                                                                                                               */
  protected override exportName(prop: string): string {
    return this.db.displayName(prop);
  }

  protected override exportCell(file: TFile, prop: string): string | null {
    return exportText(this.db, file, prop);
  }

  protected scrollPlace(): ScrollPlace | null {
    const s = this.#layout?.scroller;
    return s ? { top: verticalViewport(s).scrollTop, left: s.scrollLeft } : null;
  }

  /**
   * Bases gives the place before it reports the rows (back: 50 ms before, a view switch: with its next report),
   * so it waits for the next draw — a short while: a place no draw follows is not kept to move the rows later.
   */
  protected restoreScrollPlace(place: ScrollPlace): void {
    this.#placeToRestore = { ...place, until: performance.now() + 2000 };
  }

  #restorePlace(): void {
    const place = this.#placeToRestore;
    const s = this.#layout?.scroller;
    if (!place || !s) return;
    this.#placeToRestore = null;
    if (performance.now() > place.until) return;
    verticalViewport(s).scrollTop = place.top;
    s.scrollLeft = place.left;
    s.toggleClass('is-scrolled-x', s.scrollLeft > 0);
  }

  /** Puts a new layout in place of the old one, keeping the scroll position when the layout kind is the same. */
  #replace(next: RowsLayout | BoardLayout | null, shape: string): void {
    const old = this.#layout;
    const top = old ? verticalViewport(old.scroller).scrollTop : 0;
    const left = old?.scroller.scrollLeft ?? 0;
    const same = old && next && old.constructor === next.constructor;
    if (same && next instanceof RowsLayout && this.#drawnView === this.currentViewName())
      next.keepTableCarry(this.#root);
    old?.destroy();
    this.#root.querySelectorAll(':scope > .buba-base-empty-state').forEach((e) => e.remove());
    this.#layout = next;
    this.#shape = shape;
    this.#layoutEpoch = this.#epoch;
    if (next && same) {
      verticalViewport(next.scroller).scrollTop = top;
      next.scroller.scrollLeft = left;
      next.scroller.toggleClass('is-scrolled-x', next.scroller.scrollLeft > 0);
      this.#keptPlace = { top, left };
    }
  }

  /** The replaced layout's place on the new one, now drawn; again after a frame when its width is not there yet. */
  #putKeptPlace(): void {
    const place = this.#keptPlace;
    const s = this.#layout?.scroller;
    this.#keptPlace = null;
    if (!place || !s) return;
    const put = () => {
      if (this.#layout?.scroller !== s) return;
      verticalViewport(s).scrollTop = place.top;
      s.scrollLeft = place.left;
      s.toggleClass('is-scrolled-x', s.scrollLeft > 0);
    };
    put();
    if (Math.abs(s.scrollLeft - place.left) > 1 || Math.abs(verticalViewport(s).scrollTop - place.top) > 1)
      s.win.requestAnimationFrame(put);
  }

  /** Moves a property in the shown order (menus). */
  moveShown(from: number, to: number): void {
    this.setShownOrder(moveItem(this.shown(), from, to));
  }
}
/**
 * The strip of view tabs scrolled sideways so `tab` is whole in it, clear of «More» and «+» (the strip's
 * `scroll-padding-inline-end`). Only the strip moves: `scrollIntoView` scrolled the page too, to every base
 * embedded below its top, so a page of several bases opened in the middle (review 8).
 */
function revealTab(strip: HTMLElement, tab: HTMLElement): void {
  const box = strip.getBoundingClientRect();
  const r = tab.getBoundingClientRect();
  const end = parseFloat(getComputedStyle(strip).scrollPaddingInlineEnd) || 0;
  if (r.left < box.left) strip.scrollLeft -= box.left - r.left;
  else if (r.right > box.right - end) strip.scrollLeft += r.right - (box.right - end);
}

/**
 * Tabs that show a base of the module in its own tab (its `.base` file, not an embed in a note) are marked, and
 * the title hides the folders of its path (`__buba-data / bases / <id>`): on a phone they left no room for the
 * name (view.css, stage 7; R5B-9). Marked as soon as the tab shows the file, before the view has its rows: a big base
 * showed the whole path while it loaded (R7-12).
 */
export function markOwnBaseTabs(app: App, root: string = BASES_DIR): void {
  app.workspace.iterateAllLeaves((leaf) => {
    const view = leaf.view as typeof leaf.view & { file?: TFile | null };
    const file = view.file;
    view.containerEl.toggleClass(
      'buba-base-own-tab',
      view.getViewType() === 'bases' && !!file && !!locateIn(root, file.path),
    );
  });
}
