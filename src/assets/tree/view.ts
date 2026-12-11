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
import {
  getIcon,
  ItemView,
  Menu,
  Platform,
  setIcon,
  TFolder,
  type Events,
  type Plugin,
  type TAbstractFile,
  type View,
  type ViewStateResult,
  type WorkspaceLeaf,
} from 'obsidian';
import { scrollRowIntoField } from '../../platform/scroll-row.ts';
import { menuLabel } from '../../platform/menu-title.ts';
import { iconButton } from '../../platform/ui/icon-button.ts';
import { pressFill } from '../../platform/ui/press.ts';
import { treeTouchScroll } from './touch-scroll.ts';
import { armGestureReport } from './gesture-report.ts';
import { treeDrawerScroll } from './drawer-scroll.ts';
import { ROOT } from '../../core/actions/new-folder.ts';
import { colorCss } from '../../core/color/value.ts';
import { foldersDrop } from '../../core/actions/tree-drop.ts';
import { t } from '../../core/i18n/dict/tree.ts';
import { treeFolderIcon } from '../../core/icon/choices.ts';
import { GRID_STATE_CHANGE } from '../../core/layout/grid-events.ts';
import { followRenames, movedPath, normalizeGridViewState } from '../../core/layout/view-state.ts';
import type { FolderLook } from '../../core/storage/types.ts';
import type { FileIndex } from '../../platform/files/file-index.ts';
import { RedrawPace, windowClock } from '../../core/layout/redraw-pace.ts';
import { BATCH_FRAME_MS, batchRunning, onBatchEnd } from '../../platform/files/batch.ts';
import { folderTimes, type FolderTimes } from '../../platform/files/folder-times.ts';
import { renamesOf, type Renames } from '../../platform/files/folder-renames.ts';
import { vaultFileIndex } from '../../platform/files/vault-index.ts';
import { settingsOf } from '../../platform/settings.ts';
import { onMiddleClick } from '../../platform/middle-click.ts';
import {
  FILES_SECTION,
  TREE_ITEM_ORDER,
  TREE_TAB_ORDER,
  TAGS_SECTION,
  type BubaAssets,
  type TreeItem,
  type TreeItemAction,
  type TreeItemDrop,
  type TreeSection,
} from '../api.ts';
import { contrastClasses } from '../../platform/color/dot.ts';
import { openGrid } from '../index.ts';
import { passportStorage } from '../../platform/passports.ts';
import { RowMenus, showRowMenu, type MenuAt, type RowMenuAt } from '../../platform/row-menus.ts';
import { foldPress } from '../../platform/tree-press.ts';
import { dragExpander } from '../../platform/drag-expand.ts';
import { collapseMotion, enterMotion, expandMotion } from '../../platform/ui/fold-motion.ts';
import { attachRowAdd, ROW_ADD, rowAddOf, setRowAdd, type RowAdd } from '../../platform/row-add.ts';
import { endTreeRowDrag, startTreeRowDrag, treeRowDrag } from '../../platform/tree-drag.ts';
import { isTypingTarget } from '../../core/tags/keys.ts';
import {
  clear as noPick,
  extend as extendPick,
  prune as prunePick,
  rename as renamePick,
  select as selectPick,
  toggle as togglePick,
  type Selection,
} from '../../core/selection/selection.ts';
import { nameOf } from '../../platform/files/file-index.ts';
import { addNewFolderItem, openNewFolder } from './create-folder.ts';
import { deleteFolder, deleteFolders } from './folder-actions.ts';
import { showFolderMenu, showFoldersMenu, type FolderLookStorage } from './folder-menu.ts';
import {
  anyExpandedInside,
  collapseInside,
  expandedFromState,
  expandInside,
  expandParents,
  FOLDER_ORDERS,
  isDateOrder,
  orderFromState,
  renameExpanded,
  rowParents,
  rowWindow,
  shownTab,
  subtreeEnd,
  tabFields,
  tabFromState,
  treeRows,
  type FolderOrder,
  type FolderRow,
} from './model.ts';
import { pinRootOf } from './pin-root.ts';
import { PinsSection, pinStorage } from './pins.ts';
import {
  followPinState,
  columnScroll,
  foldersOneColumn,
  movePinState,
  pinAfterNavigation,
  pinOpensAt,
  nextPinRows,
  pinRowsRaw,
  pinRowsFields,
  pinRowsFromState,
  pinsOpenFields,
  pinsOpenFromState,
  pinStateFields,
  pinStateFromState,
  renamePinState,
  withPlace,
  type GridPlace,
  type PinState,
} from './pins-model.ts';
import { TreeTabs, type TabLook } from './tabs.ts';
import './tree.css';
import { drawFoldTriangle } from '../../platform/ui/fold-mark.ts';

/** Parts of a tree row with their own tap: a press there lights no row (press.ts). */
const TREE_ROW_OWN_TAPS = '.collapse-icon, .clickable-icon';

export const TREE_VIEW_TYPE = 'buba-tree';

/** A registry item row and what the item rendered under it while expanded. */
interface ItemRow {
  readonly item: TreeItem;
  readonly el: HTMLElement;
  readonly arrow: HTMLElement | null;
  readonly icon: HTMLElement | null;
  readonly flair: HTMLElement | null;
  children: HTMLElement | null;
  cleanup: (() => void) | null;
  off: (() => void) | null;
}

/** A drawn section: the block, its header, title and body. */
interface SectionEls {
  readonly el: HTMLElement;
  readonly header: HTMLElement;
  readonly title: HTMLElement;
  readonly body: HTMLElement;
}

/** A tab of the tree and the sections it shows; the tree's own tabs have their rule in `#sectionShown`. */
interface TabDef extends TabLook {
  readonly order: number;
  readonly sections: readonly string[];
}

/** A folder row icon and what it shows: the "looks" step changes only what changed. */
interface FolderIcon {
  readonly el: HTMLElement;
  /**
   * The folder's `.tree-item` row: it needs the color too, for its children's lines, the arrow and the name
   * (tree settings). Passed explicitly, not via `parentElement`.
   */
  readonly row: HTMLElement;
  icon: string;
  /**
   * Color after `colorCss`; `null`: grey icon; `undefined`: not painted yet (uncolored rows need `initial`).
   */
  color: string | null | undefined;
}

type Part = 'items' | 'counts' | 'folders' | 'looks' | 'pins';

const NO_LOOK: FolderLook = { color: null, icon: null, cover: null, frame: null, pin: null };
const LOW_CONTRAST = ['mod-low-contrast-light', 'mod-low-contrast-dark'];
/** Folder row selector for the delegated row menu listener. */
const FOLDER_ROW = '.tree-item-self[data-path]';
/**
 * Empty-space mark: set on the view field while the event target is the field itself or a row block rather
 * than a row, like the empty space of Obsidian's file explorer (`e.targetNode === navFileContainerEl`, app.js
 * 1.14.4). The row menu listener looks up a row by selector from the target upward, and the field is an
 * ancestor of all rows: without the mark every row click would also be an empty-space click, and the browser
 * menu would be suppressed everywhere, including the "All tags" search field. The mark has no styles.
 */
const SPACE = 'buba-tree-space';
/** Selected row: Obsidian's active tree item class (`.tree-item-self.is-active`: background and color). */
const ACTIVE = 'is-active';
/** Picked rows, two or more: Obsidian's class for files picked in its file explorer (accent background). */
const PICKED = 'is-selected';
/** How long after a drop on the tree its redraws keep the row under the drop in place (`#dropAnchor`). */
const DROP_ANCHOR_MS = 5000;
/** Longest wait for the children's dates before a folder in a date order expands anyway (slow disk). */
const TIMES_WAIT_MS = 300;
/** Row under a drop: the class Obsidian's file explorer puts on the folder under a drag, drawn by the theme. */
const OVER = 'is-being-dragged-over';
/** Rows on the path to the open folder: the Buba theme draws their lines in the folder's color. */
const PATH = 'mod-active-path';
/** The id of the tree's own last section, the folders. */
const FOLDERS_SECTION = 'folders';
/** The id of «All tags» (src/assets/tags/tag-list.ts): open by default in the «Tags» tab. */
const ALL_TAGS = 'all-tags';
/** The «Pinned» section of the «Folders» tab (pins.ts). */
const PINS_SECTION = 'pinned';
/** Places of the tree's own sections "Files", "Pinned" and "Tags" among the modules' ones (`TreeSection.order`). */
const FILES_ORDER = 30;
const PINS_ORDER = 35;
const TAGS_ORDER = 40;
/** A section the open tab does not show (tree.css). */
const OFF = 'is-off';
/** An item's children hidden by a tab, not collapsed: kept built for the tab that shows them open (`#showItem`). */
const PARKED = 'is-parked';
/** A scrolled field: its top edge fades (tree.css). */
const SCROLLED = 'is-scrolled';
/** The «Folders» tab scrolls as one column (`#placeColumn`, tree.css). */
const ONE_COLUMN = 'mod-one-column';
/** How far a body shown anew comes from (`enterMotion`), px. */
const ENTER_PX = 8;
/* 
                                                                                                                    
                                                                                                      
 */
const SPARE_ROWS = 50;
/** Rows drawn while the field has no size (another tab, a folded section, the phone drawer closed). */
const BLIND_ROWS = 200;
/** Row pitch before the first measure, px: a computer row of the default theme; measured on the first draw. */
const PITCH_GUESS = 28;
/** Order button and menu items use the file explorer's wording minus "file": the tree has only folders. */
const ORDER_TITLES = {
  alphabetical: 'orderAlphabetical',
  alphabeticalReverse: 'orderAlphabeticalReverse',
  byModifiedTime: 'orderModified',
  byModifiedTimeReverse: 'orderModifiedReverse',
  byCreatedTime: 'orderCreated',
  byCreatedTimeReverse: 'orderCreatedReverse',
} as const satisfies Readonly<Record<FolderOrder, string>>;

/**
 * A press on a folder or item icon: it expands or does nothing, never selects. Clicks use `foldPress` instead,
 * which also takes the row's start before the icon; this narrow rule decides whose Delete it is.
 */
function onFold(at: Element): boolean {
  return !!at.closest('.buba-tree-icon');
}

/**
 * A click in the icon's zone: `foldPress` on the row of `at` (src/platform/tree-press.ts). It expands or
 * collapses a row with subfolders and does nothing on one without.
 */
function clickFolds(self: HTMLElement, at: Element, x: number): boolean {
  const arrow = self.hasClass('mod-collapsible') ? self.querySelector(':scope > .collapse-icon') : null;
  const icon = self.querySelector(':scope > .buba-tree-icon');
  const name = self.querySelector<HTMLElement>(':scope > .tree-item-inner');
  return foldPress({ arrow, icon, name }, at, x);
}

export class TreeView extends ItemView {
  readonly #plugin: Plugin;
  readonly #assets: BubaAssets;
  readonly #index: FileIndex;
  /** Folder times for the date orders, read from disk only once such an order is chosen. */
  #times: FolderTimes | null = null;
  /** Expanded folders live in the leaf state and survive a restart. */
  #expanded = new Set<string>();
  /** Folder order lives in the leaf state, like `sortOrder` of Obsidian's file explorer. */
  #order: FolderOrder = 'alphabetical';
  /** Expanded registry items, by id, while the view is open. */
  readonly #openItems = new Set<string>();
  /** Folded sections, by id; in the leaf state, as expanded items. */
  readonly #closed = new Set<string>();
  /** Drawn sections by id: the modules' ones are redrawn with the items, the folders' one stays. */
  readonly #sections = new Map<string, SectionEls>();
  /** The icons box of each drawn section header, redrawn in place (`#drawActions`). */
  readonly #headerActions = new WeakMap<HTMLElement, HTMLElement>();
  /** Sections whose body is shrinking after a press; a press waits for the end. */
  readonly #shrinkingSections = new Set<string>();
  /** What the sections' `render` drew, removed with the items. */
  #sectionCleanups: (() => void)[] = [];
  #items: ItemRow[] = [];
  /** Folder rows of the last render and their counts, in the same order. */
  #rows: FolderRow[] = [];
  #flairs: HTMLElement[] = [];
  #icons: FolderIcon[] = [];
  /** Whether Obsidian knows an icon: `getIcon` builds an svg, so it is checked once per id. */
  readonly #known = new Map<string, boolean>();
  #itemsEl: HTMLElement | null = null;
  #foldersEl: HTMLElement | null = null;
  /** The body of the "Folders" section: the folder rows; it scrolls by itself in the «Folders» tab. */
  #foldersBody: HTMLElement | null = null;
  /** The tabs in the header. */
  #tabs: TreeTabs | null = null;
  /**
   * The tab chosen, kept in the leaf state even while it is not registered (a module's tab registers later),
   * and the tab shown.
   */
  #tabWanted = 'all';
  #tab = 'all';
  /*                                                                                                        */
  #tagsClosed = false;
  /** The chosen pin and where one was in each pin: this device's, in the leaf state (pins-model.ts). */
  #pins: PinState = { pin: null, places: {} };
  /* 
                                                                                                              
                                                                                                           
   */
  #pinMoving: string | null = null;
  /* 
                                                                                                                    
                                                                                                                  
                                                             
   */
  #lostPin: { from: string; to: string | null } | null = null;
  /** The plugin's folder renames since load (`renamesOf`): a state of before them follows them (`setState`). */
  readonly #renames: Renames;
  /** A tab asked for by `showTreeTab` that no module has registered yet: shown once it is, not saved. */
  #tabAsked: string | null = null;
  readonly #pinsSection: PinsSection;
  /** The root the folder rows were last drawn from; `null` before the first draw. */
  #rowsRoot: string | null = null;
  /** The pinned rows' paths when they were last drawn (`#pinsKey`). */
  #pinsDrawn = '';
  /*                                                                                           */
  #published: string | null | undefined = undefined;
  /** Direction a folder body drawn anew comes in from, `0` for none (`enterMotion`). */
  #enter = 0;
  /** Hides the row "+" (src/platform/row-add.ts); nothing on a phone. */
  #hideRowAdd: () => void = () => {};
  /** Folder rows drawn, by index in `#rows`: only the window (`#drawWindow`), the rest are holes. */
  #selves: HTMLElement[] = [];
  /** Each row's parent row (`rowParents`): the window starts inside folders whose rows are scrolled away. */
  #parents: Int32Array = new Int32Array(0);
  /** The `.tree-item` of each drawn row and of each folder block drawn around the window, by row index. */
  #blocks: HTMLElement[] = [];
  /** The drawn window: rows from `#drawnFrom` up to `#drawnTo`, not included. */
  #drawnFrom = 0;
  #drawnTo = 0;
  /** A folder row's height with its gap, px, measured on the drawn rows; `0` before the first measure. */
  #pitch = 0;
  /** The view's content height under the tabs, px, from the resize observer; 0 while hidden. */
  #panelHeight = 0;
  /** The frame that counts the pinned section's rows (`#countPinRows`). */
  #pinRowsFrame = 0;
  /** The «Folders» tab scrolls as one column: the panel is too short for the fixed block and the folders' minimum. */
  #oneColumn = false;
  #gesture: ReturnType<typeof armGestureReport> | null = null;
  recordGesture(): ReturnType<typeof armGestureReport> | undefined {
    if (!this.#open) return;
    this.#gesture?.stop();
    this.#gesture = armGestureReport(this.app, this.contentEl);
    return this.#gesture;
  }
  /** The window's next draw after a scroll or a resize. */
  #windowFrame = 0;
  /** The row a drag started from: kept in the page while the window moves, or its `dragend` never comes. */
  #dragged: HTMLElement | null = null;
  /**
   * The selected folder, the last one shown: the main grid's folder or a new folder that the phone does not
   * open in the grid; `null` means no selection.
   */
  #active: string | null = null;
  #activeEl: HTMLElement | null = null;
  /**
   * Folder rows picked with Ctrl (Cmd) and Shift, as in Obsidian's file explorer: Ctrl adds or removes a row,
   * Shift picks the run of shown rows from the anchor; a plain click opens the folder and leaves one row.
   * Two or more picked rows are marked `PICKED`, and the menu, a drag and Delete on one of them act on all.
   */
  #pick: Selection = noPick();
  #pickedEls: HTMLElement[] = [];
  /** `.tree-item`s marked `PATH` by the last `#markPath`. */
  #pathEls: HTMLElement[] = [];
  /** A folder expanded by a click: its children grow on the next render (`expandMotion`). */
  #grow: string | null = null;
  /** Folders, and registry items by id, whose children are shrinking after a click; a click waits for the end. */
  readonly #shrinking = new Set<string>();
  readonly #shrinkingItems = new Set<string>();
  /** Folders waiting for their children's dates before they expand (`#childTimes`); a click waits too. */
  readonly #waiting = new Set<string>();
  /** Folder to scroll to once its row is drawn: the index may learn about a new folder later. */
  #scrollTarget: string | null = null;
  /**
   * The field is hidden, so scrolling waits until it is shown (`onNodeInserted`); only one wait at a time.
   */
  #scrollQueued = false;
  /* 
                                                                                                        
                                                                                                             
                                                                                                     
   */
  #dropAnchor: { y: number; until: number } | null = null;
  // The index notifies on every change, and a folder deletion on every file: one re-render per frame at most, a
  // burst once it is quiet, nothing while the tree is off screen (a closed phone drawer, a tab behind another)
  //                                                         
  readonly #dirty = new Set<Part>();
  #pace: RedrawPace | null = null;
  /** The tree has a size: a closed drawer or a sidebar tab behind another has none. */
  #onScreen = true;
  #open = false;
  /**
   * Row menus of the tree: one finger, so the touch state is shared across the tree, as for "All tags" rows.
   */
  readonly #menus = new RowMenus(this.contentEl);
  /** The empty-space menu has its own touch state: rows do not trigger it (the `SPACE` mark). */
  readonly #spaceMenus = new RowMenus(this.contentEl);
  /** Whose Delete it is: the folder whose row name took the last press in the window, or `null` for the grid. */
  #keys: string | null = null;
  /** Item row highlighted under a drag. */
  #lit: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: Plugin, assets: BubaAssets) {
    super(leaf);
    this.#plugin = plugin;
    this.#assets = assets;
    this.#index = vaultFileIndex(plugin);
    this.#renames = renamesOf(plugin);
    this.#pinsSection = new PinsSection(
      {
        app: this.app,
        storage: () => this.#storage(),
        chosen: () => (pinStorage(this.#storage()) ? this.#pins.pin : null),
        showsFolders: () => this.#tab === 'folders',
        choose: (pin) => this.#choosePin(pin),
        knows: (id) => this.#knows(id),
        newRootFolder: { title: t('newFolder'), placement: 'after-name', run: () => this.#newFolder(ROOT) },
        opened: () => this.app.workspace.requestSaveLayout(),
      },
      this.contentEl,
    );
  }

  override getViewType(): string {
    return TREE_VIEW_TYPE;
  }

  override getDisplayText(): string {
    return 'Buba';
  }

  override getIcon(): string {
    return 'bird';
  }

  /**
   * The open folder follows workspace events, like the open file in Obsidian's file
   * explorer (`file-open`) and the file panel (src/assets/inspector/follow.ts): the grid
   * changed state, a navigation view became active, a file opened; once after layout is
   * ready. Obsidian calls a view's `onload` before `onOpen` (`View.open`, app.js 1.14.4).
   */
  override onload(): void {
    const { workspace } = this.app;
    // Obsidian's types do not know our grid event, so the workspace is listened to as `Events`.
    this.registerEvent((workspace as Events).on(GRID_STATE_CHANGE, () => this.#follow()));
    this.registerEvent(
      workspace.on('active-leaf-change', (leaf) => {
        if (leaf?.view.navigation) this.#follow();
        //                                                                                                     
        if (leaf === this.leaf) this.#publishRoot(true);
      }),
    );
    this.registerEvent(workspace.on('file-open', () => this.#follow()));
    workspace.onLayoutReady(() => this.#follow());
  }

  override async onOpen(): Promise<void> {
    this.#open = true;
    //                                                                                                      
    const header = this.containerEl.createDiv({ cls: 'nav-header', prepend: true });
    const bar = header.createDiv({ cls: 'nav-buttons-container buba-tree-tabs-bar' });
    this.#tabs = new TreeTabs(bar, (id) => this.#pickTab(id));
    this.contentEl.addClass('buba-tree');
    // Obsidian's live theme manager names Default with exactly ''. An absent/unknown manager is not Default.
    const themeClass = (): void => {
      const app = this.app as typeof this.app & { customCss?: { theme?: unknown } };
      this.contentEl.toggleClass('mod-default-theme', app.customCss?.theme === '');
    };
    themeClass();
    this.registerEvent(this.app.workspace.on('css-change', themeClass));
    if (Platform.isMobile) {
      this.register(treeTouchScroll(this.contentEl));
      this.register(
        treeDrawerScroll(
          this.contentEl,
          () => {
            const { leftSplit, rightSplit } = this.app.workspace;
            const pane = this.leaf.getRoot();
            return (
              (pane === leftSplit && !leftSplit.collapsed) || (pane === rightSplit && !rightSplit.collapsed)
            );
          },
          (reason) => this.#gesture?.decision(reason),
        ),
      );
    }
    this.#itemsEl = this.contentEl.createDiv({ cls: 'buba-tree-sections' });
    this.#foldersBody = this.#drawSection(this.contentEl, this.#foldersSection());
    this.#foldersEl = this.#foldersBody.createDiv({ cls: 'buba-tree-folders' });
    this.#listenFolders(this.#foldersEl);
    this.#listenScrolled(this.#itemsEl);
    this.#listenScrolled(this.#foldersBody);
    this.#listenScrolled(this.contentEl);
    this.#listenWindow();
    //                                                                                                               
    // closes; the fold triangle and the row's buttons have their own taps.
    // A finger stopping inertia can get scrollend without a final scroll or click. A release that
    // travelled without touchmove is also rejected by treeTouchScroll, before the fill's hold timer.
    const cancel = ['scrollend', 'buba-row-menu-cancel'];
    const win = this.contentEl.win;
    if (Platform.isPhone)
      this.register(pressFill(this.contentEl, '.tree-item-self', TREE_ROW_OWN_TAPS, win, undefined, cancel));
    if (!Platform.isMobile)
      this.#hideRowAdd = attachRowAdd({
        field: this.contentEl,
        listen: (el, type, listener, options) => this.registerDomEvent(el, type, listener, options),
        resolve: (self) => this.#rowAdd(self),
      });
    this.#listenSpace();
    this.#listenSpaceDrop();
    this.#listenDelete();
    this.#listenCutNames();
    this.register(this.#assets.onChange(() => this.#schedule('items')));
    // `showTreeTab` of a module: the tab opens in every open tree, its sections unfolded (as «Show» did before).
    this.register(
      this.#assets.onShowTreeTab((id) => {
        this.#pickTab(id, false);
        this.#unfoldTab(id);
      }),
    );
    // The folders' header shows the buttons registered for it: redrawn with the registry.
    this.register(
      this.#assets.onChange(() => {
        const drawn = this.#sections.get(FOLDERS_SECTION);
        if (drawn) this.#drawActions(drawn.header, this.#foldersSection());
      }),
    );
    this.register(
      this.#assets.onExpandTreeItem((id) => {
        this.#foldSection(id, false);
        const row = this.#items.find((each) => each.item.id === id);
        if (row && !this.#itemOpen(id)) this.#toggleItem(row);
      }),
    );
    this.register(this.#index.onChange(() => this.#schedule('folders')));
    // Folder looks have their own storage channel: tag edits do not wake the tree.
    // Pins are folder looks too (`pin`): a pin from another device redraws the pinned rows.
    const storage = this.#storage();
    if (storage)
      this.register(
        storage.onFolderLook((paths) => {
          // The storage has moved the pin of a folder just renamed here (or said it has none): `#keepPin` decides.
          if (this.#pinMoving !== null && (!paths || paths.includes(this.#pinMoving))) this.#pinMoving = null;
          this.#schedule('looks');
          this.#schedule('pins');
        }),
      );
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.#renamed(file, oldPath)));
    this.register(onBatchEnd(() => this.#pace?.flush()));
    this.#mountItems();
    this.#renderFolders();
  }

  override onResize(): void {
    this.#measureBottom();
  }

  override async onClose(): Promise<void> {
    this.#open = false;
    this.#gesture?.stop();
    this.#gesture = null;
    this.#pace?.stop();
    this.#pace = null;
    if (this.#windowFrame) this.contentEl.win.cancelAnimationFrame(this.#windowFrame);
    this.#windowFrame = 0;
    if (this.#pinRowsFrame) this.contentEl.win.cancelAnimationFrame(this.#pinRowsFrame);
    this.#pinRowsFrame = 0;
    this.#spaceMenus.stop();
    this.#pinsSection.stop();
    this.#hideRowAdd();
    this.#unmountItems();
    pinRootOf(this.#assets).remove(this);
  }

  override getState(): Record<string, unknown> {
    return {
      expanded: [...this.#expanded],
      sortOrder: this.#order,
      openItems: [...this.#openItems],
      closedSections: [...this.#closed],
      ...tabFields(this.#tabWanted),
      ...(this.#tagsClosed && { tagsClosed: true }),
      ...pinStateFields(this.#pins, pinStorage(this.#storage()) ? this.#pinPaths() : null),
      ...pinsOpenFields(this.#pinsSection.isOpen()),
      ...pinRowsFields(this.#pinsSection.measured()),
    };
  }

  /**
   * Expansion and order come from the layout. A view loaded after the layout is ready (a deferred leaf opened
   * for the first time, the first opening of the phone sidebar) gets it after `#follow` from `onload`
   * (`setViewState` → `View.open` → `setState`, app.js 1.14.4): with "Reveal the open folder in the tree" on,
   * the open folder's parents are expanded again on top of the layout, as Obsidian's saved folds
   * (`loadFolds`) only expand and never collapse what `revealActiveFile` expanded.
   */
  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    this.#expanded = expandedFromState(state);
    this.#order = orderFromState(state);
    // A view built late (a deferred leaf, the phone drawer opened for the first time) gets the layout's state of
    //                                                                                                         
    // second `setState`) already took them. So, as the grid's history (`followRenames`), only a path that does not
    // exist now follows them: a current path, even one a rename once left, stays as is.
    const exists = (path: string): boolean => this.app.vault.getFolderByPath(path) !== null;
    const follow = (path: string): string => followRenames(path, this.#renames, exists) ?? path;
    this.#expanded = new Set([...this.#expanded].map(follow));
    const pins = movePinState(pinStateFromState(state), follow);
    const items = (state as { openItems?: unknown } | null)?.openItems;
    if (Array.isArray(items)) {
      const next = items.filter((id): id is string => typeof id === 'string');
      const now = [...this.#openItems];
      if (next.length !== now.length || next.some((id, at) => id !== now[at])) {
        this.#openItems.clear();
        for (const id of next) this.#openItems.add(id);
        this.#schedule('items');
      }
    }
    this.#tabWanted = tabFromState(state);
    this.#tagsClosed = (state as { tagsClosed?: unknown } | null)?.tagsClosed === true;
    this.#pins = pins;
    this.#pinsSection.setOpen(pinsOpenFromState(state));
    // `B` measured last: drawn at once, the measure after the first frame corrects it (a panel of another height).
    const rows = pinRowsFromState(state);
    if (rows !== null && this.#pinsSection.measured() === null) this.#pinsSection.setRows(rows);
    this.#lostPin = null;
    const closed = (state as { closedSections?: unknown } | null)?.closedSections;
    if (Array.isArray(closed)) {
      this.#closed.clear();
      for (const id of closed) if (typeof id === 'string') this.#closed.add(id);
      for (const [id, drawn] of this.#sections) this.#showSection(drawn, !this.#closed.has(id));
    }
    //                                                                                                           
    // view loaded after the layout was ready ran its first `#follow` before this state came.
    if (this.#open) {
      this.#applyTab(true);
      this.#keepPin();
      this.#followPin(this.#gridPlace());
    }
    if (this.#active !== null && settingsOf(this.#plugin).autoRevealFolder) this.#revealRow(this.#active);
    else this.#schedule('folders');
    await super.setState(state, result);
  }

  /**
   * A closed view does not render: otherwise items would subscribe again and nobody would unsubscribe them.
   */
  #schedule(part: Part): void {
    if (!this.#open) return;
    this.#dirty.add(part);
    this.#pace ??= new RedrawPace({
      clock: windowClock(this.contentEl.win ?? window),
      visible: () => this.#onScreen,
      // During a large batch move every file renames: one redraw per `BATCH_FRAME_MS`, not per frame.
      floor: () => (batchRunning() ? BATCH_FRAME_MS : 0),
      minGap: 0,
      draw: () => this.#draw(),
    });
    this.#pace.ask();
  }

  #draw(): void {
    const dirty = new Set(this.#dirty);
    this.#dirty.clear();
    //                                                                         
    if (dirty.has('folders') && this.#pinsKey() !== this.#pinsDrawn) dirty.add('pins');
    if (dirty.has('items')) {
      //                                                                                                         
      this.#mountItems();
      this.#keepPin();
    } else {
      if (dirty.has('counts')) this.#updateCounts();
      if (dirty.has('pins')) this.#drawPins();
    }
    if (dirty.has('pins') || dirty.has('folders')) this.#followPinMoves();
    // A section of «Files» grew or the pins changed: the fixed block is another height (`#countPinRows`).
    if (dirty.has('items') || dirty.has('pins')) this.#schedulePinRows();
    if (dirty.has('folders')) this.#renderFolders();
    if (dirty.has('looks')) this.#updateLooks();
  }

  // Sections: a header and a body, the body holding the section's items, then what its `render` draws.

  /**
   * The header of section `section` in `parent` and its body, returned. A press on the header, not on its
   * buttons, folds or unfolds the section; its menu is the section's `menu`.
   */
  #drawSection(parent: HTMLElement, section: Omit<TreeSection, 'render' | 'order'>): HTMLElement {
    const { id } = section;
    const el = parent.createDiv({ cls: 'buba-tree-section', attr: { 'data-section': id } });
    const header = el.createDiv({ cls: 'buba-tree-section-header', attr: { role: 'button' } });
    const title = header.createDiv({ cls: 'buba-tree-section-title', text: section.title });
    drawFoldTriangle(header.createDiv({ cls: 'buba-tree-section-fold' }));
    this.#drawActions(header, section);
    header.addEventListener('click', (evt) => {
      if ((evt.target as Element | null)?.closest?.('.buba-tree-section-actions')) return;
      if (section.menu && !this.#menus.click()) return;
      this.#foldSection(id, !this.#closed.has(id));
    });
    const { menu } = section;
    if (menu)
      this.#menus.attach(header, (at) => {
        const each = new Menu();
        menu(each);
        showRowMenu(each, at);
      });
    const body = el.createDiv({ cls: 'buba-tree-section-body' });
    const drawn = { el, header, title, body };
    this.#sections.set(id, drawn);
    this.#showSection(drawn, !this.#closed.has(id));
    return body;
  }

  /* 
                                                                                                                  
                                                                                                   
   */
  #drawActions(header: HTMLElement, section: Omit<TreeSection, 'render' | 'order'>): void {
    this.#headerActions.get(header)?.remove();
    this.#headerActions.delete(header);
    const actions: TreeItemAction[] = [
      ...(section.actions ?? []),
      ...this.#assets.treeButtons().filter((button) => button.section === section.id),
    ];
    const { more } = section;
    if (!actions.length && !more) return;
    const box = this.#actions(header, actions, 'buba-tree-section-actions');
    this.#headerActions.set(header, box);
    if (!more) return;
    const button = iconButton(
      box.createDiv({
        cls: 'clickable-icon buba-tree-section-more',
        attr: { 'aria-label': t('moreOptions'), role: 'button' },
      }),
    );
    setIcon(button, 'more-horizontal');
    button.addEventListener('click', (evt) => {
      evt.stopPropagation();
      evt.preventDefault();
      // A press while its menu is open does nothing, as the "Sort order" button of the file explorer.
      if (button.hasClass('has-active-menu')) return;
      const menu = new Menu();
      more(menu);
      menu.setParentElement(button).showAtMouseEvent(evt);
    });
    button.addEventListener('dblclick', (evt) => evt.stopPropagation());
  }

  /** The arrow follows at once (the header's class); the body is hidden only once it is folded (the block's). */
  #showSection({ el, header }: SectionEls, open: boolean): void {
    el.toggleClass('is-collapsed', !open);
    header.toggleClass('is-collapsed', !open);
  }

  /** Folds (`close`) or unfolds a section: its body shrinks or grows, as a folder's children. */
  #foldSection(id: string, close: boolean): void {
    if (this.#shrinkingSections.has(id) || close === this.#closed.has(id)) return;
    if (close) this.#closed.add(id);
    else this.#closed.delete(id);
    this.app.workspace.requestSaveLayout();
    const drawn = this.#sections.get(id);
    if (!drawn) return;
    const { header, body } = drawn;
    if (!close) {
      this.#showSection(drawn, true);
      expandMotion(body);
      if (id === FOLDERS_SECTION) this.#scrollToTarget();
      return;
    }
    header.addClass('is-collapsed');
    this.#shrinkingSections.add(id);
    collapseMotion(body, () => {
      this.#shrinkingSections.delete(id);
      this.#showSection(drawn, !this.#closed.has(id));
      // The shrink holds its last frame; a hidden body needs no height, and an unfolded one its own.
      for (const motion of body.getAnimations?.() ?? []) motion.cancel();
    });
  }

  //                                                                                                           
  // «Folders» tab fixes «Files» and «Pinned» at the top and scrolls the folders from the chosen pin.

  /*                                                                                               */
  #foldersSection(): Omit<TreeSection, 'render' | 'order'> {
    return {
      id: FOLDERS_SECTION,
      title: t('sectionFolders'),
      actions: [{ icon: 'plus', title: t('newFolder'), run: () => this.#newFolder(this.#viewRoot()) }],
      more: (menu) => this.#moreMenu(menu),
      menu: (menu) => addNewFolderItem(menu, () => this.#newFolder(this.#viewRoot())),
    };
  }

  /** Unfolds the sections of module tab `id` (asked for by `showTreeTab`): the tab never opens looking empty. */
  #unfoldTab(id: string): void {
    const tab = this.#tabDefs().find((each) => each.id === id);
    for (const section of tab?.sections ?? []) this.#foldSection(section, false);
  }

  /** The tree's own tabs, then the modules' ones, by `order`. */
  #tabDefs(): TabDef[] {
    const own: TabDef[] = [
      { id: 'all', title: t('tabAll'), icon: 'layers-2', order: TREE_TAB_ORDER.all, sections: [] },
      {
        id: 'folders',
        title: t('tabFolders'),
        icon: 'lucide-folder',
        order: TREE_TAB_ORDER.folders,
        sections: [],
      },
      { id: 'tags', title: t('tabTags'), icon: 'tag', order: TREE_TAB_ORDER.tags, sections: [] },
    ];
    const modules = this.#assets
      .treeTabs()
      .filter((tab) => !own.some((each) => each.id === tab.id))
      .map((tab) => ({ ...tab, order: tab.order ?? TREE_ITEM_ORDER }));
    return [...own, ...modules].sort((a, b) => a.order - b.order);
  }

  /** Whether tab `tab` shows section `id`: «All» all but «Pinned», «Folders» its three, «Tags» one. */
  #sectionShown(id: string, tab: TabDef, pinned: boolean): boolean {
    if (tab.id === 'all') return id !== PINS_SECTION;
    if (tab.id === 'folders')
      return id === FILES_SECTION || id === FOLDERS_SECTION || (id === PINS_SECTION && pinned);
    if (tab.id === 'tags') return id === TAGS_SECTION;
    return tab.sections.includes(id);
  }

  /**
   * Shows the tab chosen (`#tabWanted`, or «All» while its module has not registered it): the tabs, the sections
   * it shows, the folders' title and root. A change scrolls to the top and the field comes in from the side of
   * the tab; `instant` (the saved state) without the move.
   */
  #applyTab(instant = false): void {
    if (!this.#open || !this.#tabs) return;
    const tabs = this.#tabDefs();
    if (this.#tabAsked !== null && tabs.some((each) => each.id === this.#tabAsked)) {
      this.#tabWanted = this.#tabAsked;
      this.#tabAsked = null;
      this.app.workspace.requestSaveLayout();
      this.#unfoldTab(this.#tabWanted);
    }
    const id = shownTab(this.#tabWanted, tabs);
    const tab = tabs.find((each) => each.id === id) ?? tabs[0]!;
    const from = tabs.findIndex((each) => each.id === this.#tab);
    const changed = tab.id !== this.#tab;
    this.#tab = tab.id;
    this.#tabs.set(tabs, tab.id, instant);
    this.contentEl.toggleClass('mod-tab-folders', tab.id === 'folders');
    const pinned = this.#pinsSection.pins().length > 0;
    for (const [each, drawn] of this.#sections)
      drawn.el.toggleClass(OFF, !this.#sectionShown(each, tab, pinned));
    this.#titleFolders();
    this.#pinsSection.mark();
    this.#measureBottom();
    this.#publishRoot();
    this.#scheduleWindow();
    this.#schedulePinRows();
    if (this.#rowsRoot !== null && this.#viewRoot() !== this.#rowsRoot) this.#schedule('folders');
    if (!changed) return;
    // «All tags» is open in the «Tags» tab unless it was collapsed there, and as in «All» elsewhere (`#itemOpen`).
    const allTags = this.#items.find((row) => row.item.id === ALL_TAGS);
    if (allTags && !this.#shrinkingItems.has(ALL_TAGS))
      this.#showItem(allTags, this.#itemOpen(ALL_TAGS), true);
    if (!instant) {
      this.contentEl.scrollTop = 0;
      if (this.#foldersBody) this.#foldersBody.scrollTop = 0;
      if (this.#itemsEl) this.#itemsEl.scrollTop = 0;
      //                                                                                  
      const body = tab.id === 'folders' ? this.#foldersEl : null;
      enterMotion(body ?? this.contentEl, (tabs.indexOf(tab) >= from ? 1 : -1) * ENTER_PX);
    }
    // The open folder's row waited while the tab hid the folders (`#scrollToTarget`).
    this.#scrollToTarget();
  }

  /**
   * A tab pressed, chosen by key or under a drag (`press`), or asked for by `showTreeTab`. A press on the chosen
   * «Folders» while a pin is chosen goes to «All folders» (§ 1).
   */
  #pickTab(id: string, press = true): void {
    const chosen = this.#pins.pin !== null && pinStorage(this.#storage()) !== null;
    if (press && id === 'folders' && this.#tab === 'folders' && chosen) {
      this.#setPin(null);
      return;
    }
    this.#tabAsked = null;
    if (!press && !this.#tabDefs().some((tab) => tab.id === id)) {
      // `showTreeTab` before the module registered its tab: it opens once registered, and a misspelt id is not
      // written into the layout (`#applyTab`).
      this.#tabAsked = id;
      return;
    }
    if (id === this.#tabWanted && id === this.#tab) return;
    this.#tabWanted = id;
    this.app.workspace.requestSaveLayout();
    this.#applyTab();
  }

  /** The folders' title: «Folders» in «All»; in «Folders» «All folders» or the pin's name and its parent, faint. */
  #titleFolders(): void {
    const title = this.#sections.get(FOLDERS_SECTION)?.title;
    if (!title) return;
    title.empty();
    const root = this.#viewRoot();
    if (this.#tab !== 'folders') title.setText(t('sectionFolders'));
    else if (root === ROOT) title.setText(t('allFolders'));
    else {
      const slash = root.lastIndexOf('/');
      title.setText(root.slice(slash + 1));
      if (slash !== -1)
        title.createSpan({
          cls: 'buba-tree-section-path',
          text: root.slice(0, slash).split('/').join(' / '),
        });
    }
  }

  /* 
                                                                                                                   
                                                                                                       
   */
  #viewRoot(): string {
    const { pin } = this.#pins;
    if (this.#tab !== 'folders' || pin === null || !pinStorage(this.#storage())) return ROOT;
    return this.app.vault.getFolderByPath(pin) ? pin : ROOT;
  }

  /** The field the folder rows scroll in: their own body in the «Folders» tab, the whole tree otherwise. */
  #scroller(): HTMLElement {
    return this.#tab === 'folders' && this.#foldersBody && !this.#oneColumn
      ? this.#foldersBody
      : this.contentEl;
  }

  /** A press on a pinned row (`pin`) or on «All folders» (`null`): the tree from it, the grid where one was in it. */
  #choosePin(pin: string | null): void {
    if (pin === null) return this.#setPin(null);
    const again = pin === this.#pins.pin;
    this.#setPin(pin);
    const exists = (path: string): boolean => this.app.vault.getFolderByPath(path) !== null;
    void openGrid(this.#plugin, again ? pin : pinOpensAt(pin, this.#pins, exists));
  }

  /**
   * Chooses `pin` (`null`: «All folders»): the folder rows come in from the side of the pin in the row order.
   * `kept`: the tree moved the choice itself (`#keepPin`); any other choice forgets the pin it fell back from.
   */
  #setPin(pin: string | null, kept = false): void {
    if (!kept) this.#lostPin = null;
    if (pin === this.#pins.pin) return;
    const order = [null, ...this.#pinsSection.pins().map((each) => each.path)];
    const from = order.indexOf(this.#pins.pin);
    this.#pins = { ...this.#pins, pin };
    this.app.workspace.requestSaveLayout();
    this.#pinsSection.draw();
    if (this.#tab === 'folders') {
      this.#enter = order.indexOf(pin) >= from ? 1 : -1;
      if (this.#foldersBody) this.#foldersBody.scrollTop = 0;
    }
    this.#applyTab();
    this.#schedule('folders');
  }

  /* 
                                                                                                                   
                                                                                                               
                                                                                                               
                                                                                        
   */
  #keepPin(): void {
    const storage = pinStorage(this.#storage());
    if (!storage) return;
    const pins = this.#pinsSection.pins().map((each) => each.path);
    const exists = (path: string): boolean => this.app.vault.getFolderByPath(path) !== null;
    const follow = (path: string): string | null =>
      typeof storage.folderMovedTo === 'function' ? storage.folderMovedTo(path, exists) : null;
    const lost = this.#lostPin;
    if (lost && this.#pins.pin === lost.to) {
      const back = followPinState({ ...this.#pins, pin: lost.from }, pins, follow);
      if (back.pin !== null && back.pin !== lost.from) {
        this.#lostPin = null;
        //                                                                                                          
        // keeps the choice where it went; the gone folder's old path the grid may still name does not count.
        const place = this.#gridPlace();
        const gone = place !== null && place !== ROOT && !exists(place);
        if (gone || pinAfterNavigation(back.pin, place, pins) === back.pin) {
          this.#pins = { ...back, pin: lost.to };
          this.#setPin(back.pin, true);
          return;
        }
      }
    }
    const next = followPinState(this.#pins, pins, follow);
    if (next !== this.#pins) {
      const chosen = next.pin !== this.#pins.pin;
      this.#pins = { ...next, pin: this.#pins.pin };
      if (chosen) this.#setPin(next.pin, true);
      else this.app.workspace.requestSaveLayout();
    }
    const { pin } = this.#pins;
    if (pin === null || pins.includes(pin)) return;
    if (pin === this.#pinMoving && exists(pin)) return;
    const to = pinAfterNavigation(pin, this.#gridPlace(), pins);
    this.#setPin(to, true);
    this.#lostPin = { from: pin, to };
  }

  /** Pins of folders missing here move where a recorded rename took them (storage `followPinMoves`). */
  #followPinMoves(): void {
    const storage = pinStorage(this.#storage());
    if (!storage || typeof storage.followPinMoves !== 'function') return;
    const exists = (path: string): boolean => this.app.vault.getFolderByPath(path) !== null;
    if (storage.pinnedFolders().every((pin) => exists(pin.path))) return;
    storage
      .followPinMoves(exists)
      .catch((error: unknown) => console.error('Buba: pinned folders not followed', error));
  }

  /** Redraws the pinned rows: pins, their looks or the folders changed. */
  #drawPins(): void {
    this.#pinsSection.draw();
    this.#pinsDrawn = this.#pinsKey();
    this.#keepPin();
    this.#applyTab();
  }

  /** The paths of the pins shown, to tell when a folder change brings back or hides one. */
  #pinsKey(): string {
    return this.#pinsSection
      .pins()
      .map((pin) => pin.path)
      .join('\n');
  }

  /** All pinned paths, shown or not: the leaf state keeps where one was only in pins. */
  #pinPaths(): string[] {
    return (
      pinStorage(this.#storage())
        ?.pinnedFolders()
        .map((pin) => pin.path) ?? []
    );
  }

  /*                                                                                                             */
  #publishRoot(force = false): void {
    const root = this.#tab === 'folders' && this.#viewRoot() !== ROOT ? this.#viewRoot() : null;
    if (!force && root === this.#published) return;
    this.#published = root;
    pinRootOf(this.#assets).set(this, root);
  }

  /** The row "+" of row `self`: a folder row makes a subfolder; other rows say theirs (`setRowAdd`). */
  #rowAdd(self: HTMLElement): RowAdd | null {
    const path = self.dataset.path;
    if (path !== undefined && this.#foldersEl?.contains(self))
      return { title: t('newSubfolder'), run: () => this.#newFolder(path) };
    return rowAddOf(self) ?? null;
  }

  /** A field that scrolled down fades at its top edge (tree.css); the class changes only with the state. */
  #listenScrolled(el: HTMLElement): void {
    this.registerDomEvent(
      el,
      'scroll',
      () => {
        const scrolled = el.scrollTop > 0;
        if (scrolled !== el.hasClass(SCROLLED)) el.toggleClass(SCROLLED, scrolled);
      },
      { passive: true },
    );
  }

  /* 
                                                                                                                     
                                                                                                    
   */
  #measureBottom(): void {
    if (!Platform.isPhone) return;
    const style = this.contentEl.win.getComputedStyle?.(this.contentEl);
    if (style) this.contentEl.setCssProps({ '--buba-tree-bottom': style.paddingBottom || '0px' });
  }

  // Registry items: "icon → name → count"; an item with `render` gets an arrow and its content under the row.

  #mountItems(): void {
    if (!this.#itemsEl) return;
    this.#unmountItems();
    const items = this.#assets.treeItems();
    // The tree's own "Files", "Pinned" and "Tags" stand among the modules' sections by their places; "Files" ends
    // with «All folders» and "Pinned" draws its rows, both shown only in the «Folders» tab (`#applyTab`).
    const sections: TreeSection[] = [
      ...this.#assets.treeSections(),
      {
        id: FILES_SECTION,
        title: t('sectionFiles'),
        order: FILES_ORDER,
        render: (body: HTMLElement) => this.#pinsSection.drawAllFolders(body),
      },
      {
        id: PINS_SECTION,
        title: t('sectionPinned'),
        order: PINS_ORDER,
        render: (body: HTMLElement) => {
          this.#pinsSection.mount(body);
          this.#pinsDrawn = this.#pinsKey();
        },
      },
      { id: TAGS_SECTION, title: t('sectionTags'), order: TAGS_ORDER },
    ].sort((a, b) => (a.order ?? TREE_ITEM_ORDER) - (b.order ?? TREE_ITEM_ORDER));
    const known = new Set(sections.map((section) => section.id));
    const sectionOf = (item: TreeItem) =>
      item.section !== undefined && known.has(item.section) && item.section !== PINS_SECTION
        ? item.section
        : FILES_SECTION;
    for (const section of sections) {
      const own = items.filter((item) => sectionOf(item) === section.id);
      if (!own.length && !section.render) continue;
      const body = this.#drawSection(this.#itemsEl, section);
      for (const item of own) this.#mountItem(body, item);
      const cleanup = section.render?.(body);
      if (typeof cleanup === 'function') this.#sectionCleanups.push(cleanup);
    }
    this.#applyTab();
  }

  #mountItem(container: HTMLElement, item: TreeItem): void {
    const el = container.createDiv({ cls: 'tree-item' });
    const self = el.createDiv({ cls: 'tree-item-self is-clickable' });
    const arrow = item.render ? this.#arrow(self) : null;
    const icon = item.icon ? this.#icon(self, item.icon) : null;
    const name = self.createDiv({ cls: 'tree-item-inner', text: item.title });
    const parts = { arrow, icon, name };
    if (item.actions?.length) this.#actions(self, item.actions, 'buba-tree-item-actions');
    if (item.add && !Platform.isMobile) setRowAdd(self, item.add);
    const flair = item.count ? this.#flair(self, item.count()) : null;
    const row: ItemRow = { item, el, arrow, icon, flair, children: null, cleanup: null, off: null };
    if (flair && item.onChange) row.off = item.onChange(() => this.#schedule('counts'));
    // The icon, and the whole row of an item without a grid ("All tags"), toggles on every click, as the
    // arrow of Obsidian's file explorer; on the name the second click of a double click does not open the
    // grid again, the `dblclick` below expands.
    self.addEventListener('click', (evt) => {
      if (item.menu && !this.#menus.click()) return;
      if (!item.source) this.#toggleItem(row);
      else if (foldPress(parts, evt.target as Element, evt.clientX)) {
        if (arrow) this.#toggleItem(row);
      } else if (evt.detail <= 1) void this.#assets.openGrid(item.source);
    });
    self.addEventListener('dblclick', (evt) => {
      if (item.source && arrow && !foldPress(parts, evt.target as Element, evt.clientX))
        this.#toggleItem(row);
    });
    // The middle button opens the item's grid in a new tab, as a folder in Obsidian's file explorer.
    const { source } = item;
    if (source)
      onMiddleClick(
        self,
        () => source,
        (found) => void this.#assets.openGrid(found, true),
      );
    if (item.menu) this.#listenMenu(self, item);
    if (item.drop) this.#listenDrop(self, item.drop);
    this.#items.push(row);
    this.#showItem(row, this.#itemOpen(item.id));
  }

  /**
   * Item menu (`menu`): right-click, a long press on a phone (src/platform/row-menus.ts); the row stays
   * highlighted while the menu is open. Obsidian does not show an empty menu (`showAtPosition`, app.js 1.13.7
   * and 1.14.4) and then does not highlight the row either (1.14.4).
   */
  #listenMenu(self: HTMLElement, item: TreeItem): void {
    this.#menus.attach(self, (at) => {
      const menu = new Menu();
      item.menu?.(menu);
      showRowMenu(menu, at);
    });
  }

  /**
   * Item drop (`drop`): the row is highlighted while it takes what is dragged over it, as a folder row under
   * a tile; the item decides and does the rest.
   */
  #listenDrop(self: HTMLElement, drop: TreeItemDrop): void {
    self.addEventListener('dragover', (evt) => this.#overDrop(evt, self, drop));
    self.addEventListener('dragleave', (evt) => {
      if (!self.contains(evt.relatedTarget as Node | null)) this.#light(null);
    });
    self.addEventListener('drop', (evt) => this.#dropOn(evt, drop));
  }

  #overDrop(evt: DragEvent, self: HTMLElement, drop: TreeItemDrop): void {
    const dt = evt.dataTransfer;
    if (!dt || !drop.accepts(dt)) return this.#light(null);
    evt.preventDefault();
    dt.dropEffect = 'move';
    this.#light(self);
  }

  #dropOn(evt: DragEvent, drop: TreeItemDrop): void {
    this.#light(null);
    const dt = evt.dataTransfer;
    if (!dt || !drop.accepts(dt)) return;
    evt.preventDefault();
    drop.drop(dt);
  }

  #light(row: HTMLElement | null): void {
    if (this.#lit === row) return;
    this.#lit?.removeClass(OVER);
    this.#lit = row;
    row?.addClass(OVER);
  }

  /**
   * The empty space of the tree (the field, the folder block, the "+ New folder" row) takes a drop for the
   * item whose `drop` has `space`, highlighting that item's row: a folder dropped below the folders goes to
   * the vault root, shown on "All files".
   */
  #listenSpaceDrop(): void {
    const field = this.contentEl;
    const onSpace = (evt: DragEvent): boolean => {
      const at = evt.target as Element | null;
      return at === field || at === this.#foldersEl || at === this.#foldersBody;
    };
    const spaceItem = (evt: DragEvent): ItemRow | null =>
      onSpace(evt) ? (this.#items.find((row) => row.item.drop?.space) ?? null) : null;
    //                                                                                                         
    const pinDrop = (evt: DragEvent): { pin: string; paths: readonly string[]; to: string } | null => {
      const pin = this.#viewRoot();
      if (pin === ROOT || !onSpace(evt)) return null;
      const drag = treeRowDrag(evt.dataTransfer);
      const to = drag?.kind === 'folder' ? foldersDrop(drag.paths, pin) : null;
      return drag?.kind === 'folder' && to !== null && folderMoves.has(this.#plugin)
        ? { pin, paths: drag.paths, to }
        : null;
    };
    const off = (): void => {
      this.#light(null);
      this.#pinsSection.light(null);
    };
    field.addEventListener('dragover', (evt) => {
      const inPin = pinDrop(evt);
      if (inPin && evt.dataTransfer) {
        evt.preventDefault();
        evt.dataTransfer.dropEffect = 'move';
        this.#light(null);
        this.#pinsSection.light(inPin.pin);
        return;
      }
      this.#pinsSection.light(null);
      // The view's root is a pin: the space is not the vault root, «All files» does not light up.
      const row = this.#viewRoot() === ROOT ? spaceItem(evt) : null;
      if (row?.item.drop) this.#overDrop(evt, row.el.firstElementChild as HTMLElement, row.item.drop);
      else if (this.#foldersEl?.contains(evt.target as Node | null)) this.#light(null);
    });
    field.addEventListener('dragleave', (evt) => {
      if (!field.contains(evt.relatedTarget as Node | null)) off();
    });
    field.addEventListener('drop', (evt) => {
      const inPin = pinDrop(evt);
      if (inPin) {
        off();
        evt.preventDefault();
        endTreeRowDrag();
        this.#dropAnchor = { y: evt.clientY, until: Date.now() + DROP_ANCHOR_MS };
        folderMoves.get(this.#plugin)?.(inPin.paths, inPin.to);
        return;
      }
      const row = this.#viewRoot() === ROOT ? spaceItem(evt) : null;
      if (row?.item.drop) this.#dropOn(evt, row.item.drop);
    });
    field.addEventListener('dragend', () => {
      off();
      endTreeRowDrag();
    });
  }

  /**
   * A folder or tag name cut with "…" ("Long names on one line", tree.css) shows whole in Obsidian's hover
   * tooltip, as a tile name in the grid: Obsidian shows it for any element with `aria-label` under the mouse.
   * The label is set on `pointerover`, which comes before `mouseover`, and only for a cut name: a whole one is
   * not repeated. One listener for both trees, rows come and go with every render.
   */
  #listenCutNames(): void {
    this.registerDomEvent(this.contentEl, 'pointerover', (evt) => {
      const name = (evt.target as Element | null)?.closest?.<HTMLElement>('.tree-item-inner');
      if (!name) return;
      const label = name.querySelector<HTMLElement>('.buba-tag-tree-chip > .buba-chip__label') ?? name;
      if (label.scrollWidth > label.clientWidth) name.setAttr('aria-label', name.textContent ?? '');
      else name.removeAttribute('aria-label');
    });
  }

  /**
   * Delete on the highlighted folder, with the confirmation of "Delete" in its menu. The key is the tree's
   * while the last press in the window was a left press on the name of the highlighted folder's row: a click
   * there opens the grid and moves focus to it, as before, yet the user's attention is on the tree, as in
   * Eagle. A press on the arrow (or on the icon in its place) or on another row that did not open it, or a drag that moved it, leaves the
   * key with the grid: the press is remembered by path and must match the highlight. A press anywhere else
   * gives the key back; it is ignored in a text field, during input composition, with a modifier, while a
   * dialog or a menu is open, and after a delete. Listened in the capture phase, before the grid's own Delete.
   */
  #listenDelete(): void {
    const win = this.contentEl.win;
    this.registerDomEvent(
      win,
      'pointerdown',
      (evt) => {
        const at = evt.target as Element | null;
        // A press on the row's "+" is not a press on the row.
        const row =
          evt.button === 0 && this.contentEl.contains(at) && !at?.closest?.(`.${ROW_ADD}`)
            ? at?.closest?.<HTMLElement>(FOLDER_ROW)
            : null;
        this.#keys = row && at && !onFold(at) ? (row.dataset.path ?? null) : null;
      },
      { capture: true },
    );
    this.registerDomEvent(
      win,
      'keydown',
      (evt) => {
        const many = this.#keys !== null && this.#picked().includes(this.#keys);
        if (this.#keys === null || (!many && this.#keys !== this.#active) || evt.key !== 'Delete') return;
        if (evt.isComposing || evt.keyCode === 229) return;
        if (evt.ctrlKey || evt.metaKey || evt.altKey || evt.shiftKey) return;
        const doc = this.contentEl.doc;
        if (isTypingTarget(evt.target as Element | null)) return;
        if (doc.body.querySelector('.modal-container, .menu')) return;
        const folders = many ? this.#pickedFolders() : [this.app.vault.getFolderByPath(this.#keys)];
        const [folder] = folders;
        if (!folder) return;
        evt.preventDefault();
        evt.stopPropagation();
        if (evt.repeat) return;
        this.#keys = null;
        if (folders.length > 1)
          void deleteFolders(
            this.app,
            folders.filter((each) => each !== null),
            passportStorage(this.#plugin),
          );
        else void deleteFolder(this.app, folder, passportStorage(this.#plugin));
      },
      { capture: true },
    );
  }

  #unmountItems(): void {
    this.#hideRowAdd();
    this.#menus.stop();
    for (const row of this.#items) {
      this.#showItem(row, false);
      row.off?.();
    }
    this.#items = [];
    for (const cleanup of this.#sectionCleanups) cleanup();
    this.#sectionCleanups = [];
    for (const id of [...this.#sections.keys()]) if (id !== FOLDERS_SECTION) this.#sections.delete(id);
    this.#itemsEl?.empty();
  }

  /**
   * Whether item `id` is expanded: «All tags» in the «Tags» tab is open unless it was collapsed there (§ 2), a state
   * of its own, so the tab neither opens it in «All» nor saves it there; everywhere else `#openItems`.
   */
  #itemOpen(id: string): boolean {
    return id === ALL_TAGS && this.#tab === 'tags' ? !this.#tagsClosed : this.#openItems.has(id);
  }

  /** A click on an item's arrow or row: its content grows or shrinks, as a folder's children. */
  #toggleItem(row: ItemRow): void {
    const { id } = row.item;
    if (!row.item.render || this.#shrinkingItems.has(id)) return;
    const open = !this.#itemOpen(id);
    if (id === ALL_TAGS && this.#tab === 'tags') this.#tagsClosed = !open;
    else if (open) this.#openItems.add(id);
    else this.#openItems.delete(id);
    this.app.workspace.requestSaveLayout();
    if (open) {
      this.#showItem(row, true);
      if (row.children) expandMotion(row.children);
      return;
    }
    if (!row.children) return this.#showItem(row, false);
    row.arrow?.addClass('is-collapsed');
    this.#paintItem(row, false);
    this.#shrinkingItems.add(id);
    collapseMotion(row.children, () => {
      this.#shrinkingItems.delete(id);
      if (!this.#itemOpen(id)) this.#showItem(row, false);
    });
  }

  /**
   * Expand: a container under the row with the item's `render`; collapse: item cleanup, container removed. A tab
   * switch (`park`) only hides the container: «All tags» open in «Tags» and closed in «All» is not built anew on
   * every switch (thousands of tags); a collapse by the person removes it.
   */
  #showItem(row: ItemRow, open: boolean, park = false): void {
    const { item } = row;
    if (!item.render) return;
    row.el.toggleClass('is-collapsed', !open);
    row.arrow?.toggleClass('is-collapsed', !open);
    this.#paintItem(row, open);
    row.children?.toggleClass(PARKED, !open && park);
    if (open && !row.children) {
      row.children = row.el.createDiv({ cls: 'tree-item-children' });
      const cleanup = item.render(row.children);
      row.cleanup = typeof cleanup === 'function' ? cleanup : null;
    } else if (!open && row.children && !park) {
      row.cleanup?.();
      row.cleanup = null;
      row.children.remove();
      row.children = null;
    }
  }

  /** The plugin's folder times, subscribed on first use: a tree sorted by name reads no dates. */
  #folderTimes(): FolderTimes {
    if (!this.#times) {
      this.#times = folderTimes(this.#plugin);
      this.register(this.#times.onChange(() => this.#schedule('folders')));
    }
    return this.#times;
  }

  #updateCounts(): void {
    for (const { item, flair } of this.#items) if (flair && item.count) flair.setText(String(item.count()));
  }

  // Folders: model rows as nested `tree-item`s, like Obsidian's trees; clicks are delegated. If the rows are
  // the same as last time (a file was added or removed), only the counts change: a full rebuild of 2,000
  // expanded folders takes about 0.1 s.

  /** The drawn row under the last drop point while it holds (`#dropAnchor`), with its top on screen. */
  #anchorRow(): { path: string; top: number } | null {
    const anchor = this.#dropAnchor;
    if (!anchor || Date.now() > anchor.until) return (this.#dropAnchor = null);
    let best: { path: string; top: number } | null = null;
    let gap = Infinity;
    this.#selves.forEach((self, at) => {
      const box = self.getBoundingClientRect();
      const off = anchor.y < box.top ? box.top - anchor.y : anchor.y > box.bottom ? anchor.y - box.bottom : 0;
      if (off < gap) [gap, best] = [off, { path: this.#rows[at]!.path, top: box.top }];
    });
    return best;
  }

  /** After a rebuild: the field scrolls so the anchor row is where it was; gone from the tree, nothing moves. */
  #keepAnchor(anchor: { path: string; top: number }, rows: readonly { path: string }[]): void {
    const self = this.#selves[rows.findIndex((row) => row.path === anchor.path)];
    if (self) this.#scroller().scrollTop += self.getBoundingClientRect().top - anchor.top;
  }

  #renderFolders(): void {
    if (!this.#foldersEl) return;
    const times = isDateOrder(this.#order) ? this.#folderTimes() : null;
    const time = times ? (path: string) => times.get(path) : undefined;
    const root = this.#viewRoot();
    const rows = treeRows(this.#index, this.#expanded, this.#order, time, root);
    const before = this.#rows;
    const same =
      root === this.#rowsRoot &&
      rows.length === before.length &&
      rows.every(
        (row, at) =>
          row.path === before[at]!.path &&
          row.expanded === before[at]!.expanded &&
          row.hasChildren === before[at]!.hasChildren,
      );
    if (same) {
      this.#rows = rows;
      rows.forEach((row, at) => {
        if (row.count !== before[at]!.count) this.#flairs[at]?.setText(String(row.count));
      });
    } else {
      // Another root (a pin chosen, the tab changed) starts at the top: no row to keep in place.
      const anchor = root === this.#rowsRoot ? this.#anchorRow() : null;
      this.#rows = rows;
      this.#rowsRoot = root;
      this.#parents = rowParents(rows);
      if (anchor) this.#placeAnchor(anchor);
      this.#drawWindow(true);
      if (anchor) this.#keepAnchor(anchor, rows);
    }
    this.#rowsRoot = root;
    if (this.#enter !== 0) {
      enterMotion(this.#foldersEl, this.#enter * ENTER_PX);
      this.#enter = 0;
    }
    if (this.#grow !== null) {
      const children = this.#moving(this.#grow) ? this.#childrenOf(this.#grow) : null;
      this.#grow = null;
      if (children) expandMotion(children);
    }
    this.#markActive();
    this.#scrollToTarget();
  }

  /**
   * Whether folder `path` grows or shrinks with motion: its row and all the rows inside it are drawn, and there are
   * few enough of them that the rows after it are drawn too (`SPARE_ROWS`); otherwise the blank past the window
   * would show while the block moves.
   */
  #moving(path: string): boolean {
    const at = this.#rows.findIndex((row) => row.path === path);
    if (at === -1 || at < this.#drawnFrom || at >= this.#drawnTo) return false;
    const end = subtreeEnd(this.#rows, at);
    return end - at - 1 <= SPARE_ROWS && end <= this.#drawnTo;
  }

  //                                                                                                           
  // around them; spacers stand for the rest. Expanding «Projects 2026» with every folder open built tens of
  // thousands of rows on every press, and a start with them expanded did the same.

  /** Scroll and size changes move the window; one draw per frame. */
  #listenWindow(): void {
    for (const el of [this.contentEl, this.#foldersBody])
      if (el) this.registerDomEvent(el, 'scroll', () => this.#scheduleWindow(), { passive: true });
    const win = this.contentEl.win as Window & { ResizeObserver?: typeof ResizeObserver };
    const Observer = win.ResizeObserver ?? window.ResizeObserver;
    if (typeof Observer !== 'function') return;
    const observer = new Observer((entries: ResizeObserverEntry[]) => {
      // Off screen and back (the drawer opened, the tab chosen): the tree's own size says so; what changed
      // meanwhile is drawn once now.
      for (const entry of entries)
        if (entry.target === this.contentEl) {
          const box = entry.contentRect;
          this.#onScreen = box.width > 0 && box.height > 0;
          if (this.#onScreen) this.#pace?.shown();
          this.#panelHeight = box.height;
        }
      this.#schedulePinRows();
      this.#scheduleWindow();
    });
    for (const el of [this.contentEl, this.#foldersBody, this.#foldersEl]) if (el) observer.observe(el);
    this.register(() => observer.disconnect());
  }

  //                                                                                                               
  // counted at most once a frame after a size change. The pinned rows' own height is taken out of the fixed block,
  // so their redraw (which resizes the folders' body and comes back here) counts the same `B` and stops.

  #schedulePinRows(): void {
    if (this.#pinRowsFrame || !this.#open) return;
    this.#pinRowsFrame = this.contentEl.win.requestAnimationFrame(() => {
      this.#pinRowsFrame = 0;
      this.#countPinRows();
    });
  }

  /** Counts `B` from the panel, the fixed block and a row as they are on screen; only in the «Folders» tab. */
  #countPinRows(): void {
    const block = this.#itemsEl;
    if (!this.#open || this.#tab !== 'folders' || !block || !(this.#panelHeight > 0)) return;
    const pins = this.#pinsSection;
    const row = pins.pitch() || this.#pitch;
    const other = block.scrollHeight - pins.height();
    pins.setRows(nextPinRows(pins.rows(), pinRowsRaw({ panel: this.#panelHeight, other, row })));
    this.#placeColumn(row);
  }

  /* 
                                                                                                                   
                                                                                                                    
                                                                                                                   
   */
  #placeColumn(row: number): void {
    const section = this.#foldersBody?.parentElement;
    if (!section) return;
    const style = this.contentEl.win.getComputedStyle(section);
    const min = (parseFloat(style.minHeight) || 0) + (parseFloat(style.marginBottom) || 0);
    const one = foldersOneColumn(this.#panelHeight, min, row, this.#oneColumn);
    if (one === null || one === this.#oneColumn) return;
    const view = this.contentEl;
    const body = this.#foldersBody;
    // The folders keep their place across the change (a phone turned, final review of 1.4.0): the row at the top of
    // their field stays at the top (`columnScroll`); where the body lies in the column is read with one column on.
    const bodyTop = (): number =>
      body
        ? body.getBoundingClientRect().top -
          view.getBoundingClientRect().top -
          view.clientTop +
          view.scrollTop
        : 0;
    const before = { column: view.scrollTop, folders: body?.scrollTop ?? 0, bodyTop: one ? 0 : bodyTop() };
    this.#oneColumn = one;
    view.toggleClass(ONE_COLUMN, one);
    if (one) before.bodyTop = bodyTop();
    const after = columnScroll(one, before);
    for (const [field, top] of [
      [view, after.column],
      [this.#itemsEl, after.block],
      [body, after.folders],
    ] as const) {
      if (!field) continue;
      field.scrollTop = top;
      field.toggleClass(SCROLLED, field.scrollTop > 0);
    }
    this.#scheduleWindow();
  }

  #scheduleWindow(): void {
    if (this.#windowFrame || !this.#open) return;
    this.#windowFrame = this.contentEl.win.requestAnimationFrame(() => {
      this.#windowFrame = 0;
      if (this.#rows.length && this.#drawWindow()) this.#markActive();
    });
  }

  /** The row pitch, px: measured once rows were on screen, a guess before. */
  #pitchNow(): number {
    return this.#pitch || (Platform.isPhone ? PITCH_GUESS + 12 : PITCH_GUESS);
  }

  /** Which part of the folder rows the field shows, px from the first row's top; `null` while it has no size. */
  #span(): { from: number; to: number } | null {
    const field = this.#scroller();
    const height = field.clientHeight;
    const folders = this.#foldersEl;
    if (!height || !folders || (typeof folders.isShown === 'function' && !folders.isShown())) return null;
    const top = folders.getBoundingClientRect().top - field.getBoundingClientRect().top;
    return { from: -top, to: height - top };
  }

  /**
   * Draws the rows the field shows, with `SPARE_ROWS` around them; `force`: draws even if the shown rows are drawn
   * already (the rows changed). A field without size draws `BLIND_ROWS` around the row to reveal or the open
   * folder. Whether it drew.
   */
  #drawWindow(force = false, again = false): boolean {
    const container = this.#foldersEl;
    if (!container) return false;
    const rows = this.#rows;
    const span = this.#span();
    let start: number;
    let end: number;
    if (span === null) {
      if (!force) return false;
      const target = this.#scrollTarget ?? this.#active;
      const at = target === null ? -1 : rows.findIndex((row) => row.path === target);
      start = Math.max(0, Math.min(at - BLIND_ROWS / 2, rows.length - BLIND_ROWS));
      end = Math.min(rows.length, start + BLIND_ROWS);
    } else {
      const shown = rowWindow(rows.length, this.#pitchNow(), span.from, span.to, SPARE_ROWS);
      // Never measured (drawn while hidden): drawn again now that it can measure, before the spacers mislead.
      if (!force && this.#pitch > 0 && shown.first >= this.#drawnFrom && shown.last <= this.#drawnTo)
        return false;
      ({ start, end } = shown);
    }
    this.#buildFolders(container, start, end);
    // The first measure, or another row height (a theme, the phone): the spacers were drawn with the old pitch.
    if (span !== null && this.#measurePitch() && !again) this.#drawWindow(true, true);
    return true;
  }

  /** Measures the pitch on the drawn rows; whether it changed. */
  #measurePitch(): boolean {
    const count = this.#drawnTo - this.#drawnFrom;
    const first = this.#selves[this.#drawnFrom];
    const last = this.#selves[this.#drawnTo - 1];
    if (count < 2 || !first || !last) return false;
    const pitch = (last.getBoundingClientRect().top - first.getBoundingClientRect().top) / (count - 1);
    if (!(pitch > 0)) return false;
    const changed = Math.abs(pitch - this.#pitchNow()) > 0.25;
    this.#pitch = pitch;
    return changed;
  }

  /** Before the rows are drawn anew: the field scrolls so the anchor row's place stays where it was on screen. */
  #placeAnchor(anchor: { path: string; top: number }): void {
    const at = this.#rows.findIndex((row) => row.path === anchor.path);
    if (at === -1 || !this.#foldersEl) return;
    const top = this.#foldersEl.getBoundingClientRect().top + at * this.#pitchNow();
    this.#scroller().scrollTop += top - anchor.top;
  }

  /**
   * Draws rows `start` to `end` of `#rows`: first the blocks of the folders the first row lies in (their own rows
   * are above, not drawn), then the rows nested as Obsidian's trees nest them, with spacers above and below.
   */
  #buildFolders(container: HTMLElement, start: number, end: number): void {
    this.#hideRowAdd();
    const rows = this.#rows;
    const dragged = this.#dragged && container.contains(this.#dragged) ? this.#dragged : null;
    container.empty();
    this.#flairs = [];
    this.#icons = [];
    this.#selves = [];
    this.#blocks = [];
    this.#drawnFrom = start;
    this.#drawnTo = end;
    if (!rows.length) this.#drawNoFolders(container);
    const pitch = this.#pitchNow();
    if (start > 0) this.#spacer(container, start * pitch);
    const parents: HTMLElement[] = [container];
    const around: number[] = [];
    for (let at = start < end ? this.#parents[start]! : -1; at !== -1; at = this.#parents[at]!)
      around.unshift(at);
    for (const at of around) {
      const el = parents[parents.length - 1]!.createDiv({ cls: 'tree-item' });
      this.#tint(el, rows[at]!.path);
      this.#blocks[at] = el;
      parents.push(el.createDiv({ cls: 'tree-item-children' }));
    }
    for (let at = start; at < end; at++) {
      const row = rows[at]!;
      parents.length = row.depth + 1;
      const el = parents[row.depth]!.createDiv({ cls: 'tree-item' });
      this.#blocks[at] = el;
      const self = el.createDiv({ cls: 'tree-item-self is-clickable', attr: { 'data-path': row.path } });
      // On a phone a long press opens the menu, and "Move folder to..." moves; a draggable row would start a
      // system drag on iOS instead, as with tiles (src/assets/actions/tile-drag.ts).
      if (!Platform.isMobile) self.draggable = true;
      this.#selves[at] = self;
      if (row.hasChildren) this.#arrow(self).toggleClass('is-collapsed', !row.expanded);
      const icon: FolderIcon = {
        el: self.createDiv({ cls: 'buba-tree-icon' }),
        row: el,
        icon: '',
        color: undefined,
      };
      this.#paint(icon, row.path, row.expanded, row.hasChildren);
      this.#icons[at] = icon;
      self.createDiv({ cls: 'tree-item-inner', text: row.name });
      this.#flairs[at] = this.#flair(self, row.count);
      if (row.expanded) parents.push(el.createDiv({ cls: 'tree-item-children' }));
      else el.addClass('is-collapsed');
    }
    if (end < rows.length) this.#spacer(container, (rows.length - end) * pitch);
    // The dragged row left the window: hidden, it stays in the page until the drag ends.
    if (dragged) container.createDiv({ cls: 'buba-tree-kept' }).appendChild(dragged);
  }

  /** Space standing for `height` px of rows not drawn. */
  #spacer(container: HTMLElement, height: number): void {
    container
      .createDiv({ cls: 'buba-tree-spacer' })
      .setCssProps({ '--buba-tree-spacer': `${Math.round(height)}px` });
  }

  /** The color of folder `path` on a block drawn without its row: its children's lines take it (`#paint`). */
  #tint(el: HTMLElement, path: string): void {
    const look = this.#storage()?.folderLook(path) ?? NO_LOOK;
    const color = colorCss(look.color);
    el.toggleClass('mod-folder-color', color !== null);
    el.setCssProps({ '--buba-color': color ?? 'initial' });
    const low = contrastClasses(look.color);
    for (const cls of LOW_CONTRAST) el.toggleClass(cls, low.includes(cls));
  }

  /* 
                                                                                                              
                                                                                                            
   */
  #drawNoFolders(container: HTMLElement): void {
    const self = container
      .createDiv({ cls: 'tree-item' })
      .createDiv({ cls: 'tree-item-self is-clickable buba-tree-empty', attr: { role: 'button' } });
    setIcon(self.createDiv({ cls: 'buba-tree-icon' }), 'folder-plus');
    self.createDiv({ cls: 'tree-item-inner', text: t('noSubfolders') });
    self.addEventListener('click', () => this.#newFolder(this.#viewRoot()));
  }

  // Folder looks: each visible row's icon from storage, in place; 2,000 rows are 2,000 `Map` lookups.

  #updateLooks(): void {
    this.#blocks.forEach((block, at) => {
      const row = this.#rows[at];
      if (!row) return;
      const icon = this.#icons[at];
      if (icon) this.#paint(icon, row.path, row.expanded, row.hasChildren);
      else this.#tint(block, row.path);
    });
  }

  /**
   * Icon: `setIcon` only when the id changes; color: `--buba-color` after `colorCss` and the contrast
   * classes, as for the tag dot, on the icon and on the row (`mod-folder-color`). An uncolored row gets
   * `--buba-color: initial`, otherwise it would inherit the parent folder's color. Without its own icon the
   * folder is open while `open` (expanded) and closed otherwise, with a line along its edge while it has
   * subfolders (`nested`): in the Buba theme the icon replaces the arrow.
   */
  #paint(icon: FolderIcon, path: string, open: boolean, nested: boolean): void {
    const look = this.#storage()?.folderLook(path) ?? NO_LOOK;
    const id = treeFolderIcon(look.icon, (each) => this.#knows(each), open, nested);
    if (id !== icon.icon) {
      setIcon(icon.el, id);
      icon.icon = id;
    }
    const color = colorCss(look.color);
    if (color === icon.color) return;
    icon.color = color;
    icon.el.toggleClass('mod-color', color !== null);
    icon.el.setCssProps({ '--buba-color': color ?? '' });
    icon.row.toggleClass('mod-folder-color', color !== null);
    icon.row.setCssProps({ '--buba-color': color ?? 'initial' });
    const low = contrastClasses(look.color);
    for (const cls of LOW_CONTRAST) {
      icon.el.toggleClass(cls, low.includes(cls));
      icon.row.toggleClass(cls, low.includes(cls));
    }
  }

  #knows(id: string): boolean {
    let known = this.#known.get(id);
    if (known === undefined) {
      known = getIcon(id) !== null;
      this.#known.set(id, known);
    }
    return known;
  }

  /** The plugin's `storage` field, as for tags; absent if journals failed: grey icons, no look menu items. */
  #storage(): FolderLookStorage | undefined {
    return (this.#plugin as Plugin & { storage?: FolderLookStorage }).storage;
  }

  #listenFolders(container: HTMLElement): void {
    const target = (evt: MouseEvent) => {
      const at = evt.target as Element;
      const self = at.closest<HTMLElement>(FOLDER_ROW);
      return self
        ? { self, path: self.dataset.path ?? '', onArrow: clickFolds(self, at, evt.clientX) }
        : null;
    };
    // The folder row menu is delegated: rows get rebuilt, the listeners are one set per container.
    this.#menus.attach(container, (at) => this.#folderMenu(at), FOLDER_ROW);
    container.addEventListener('click', (evt) => {
      const hit = target(evt);
      // A click after a long press (the menu is already shown) or a finger move does not open the folder.
      if (!hit || !this.#menus.click()) return;
      // The icon toggles on every click, as the arrow of Obsidian's file explorer: a click within the
      // double-click time is the second of a series (`detail` 2), and dropping it left the folder as it was.
      // On a folder without subfolders the icon does nothing. On the name the second click does not open the
      // grid again, the `dblclick` below expands.
      if (hit.onArrow) {
        if (hit.self.hasClass('mod-collapsible')) this.#toggleFolder(hit.path, true);
      } else if (evt.shiftKey || evt.ctrlKey || evt.metaKey) this.#pickRow(hit.path, evt);
      else if (evt.detail <= 1) {
        this.#setPick(selectPick(this.#pick, hit.path));
        this.#gesture?.folderSelected(hit.self);
        void openGrid(this.#plugin, hit.path);
      }
    });
    //                                                                                                          
    //                                                                   
    onMiddleClick(
      container,
      (evt) => {
        const hit = target(evt);
        return hit && !hit.onArrow ? hit.path : null;
      },
      (path) => void openGrid(this.#plugin, path, true),
    );
    container.addEventListener('dblclick', (evt) => {
      const hit = target(evt);
      if (evt.shiftKey || evt.ctrlKey || evt.metaKey) return;
      if (hit && !hit.onArrow && hit.self.hasClass('mod-collapsible')) this.#toggleFolder(hit.path, true);
    });
    // A folder row drag: the ghost shows the row's icon and name; drops are taken by folder rows
    // (src/assets/actions/tree-drop.ts) and by "All files" and the empty space (`#listenSpaceDrop`).
    container.addEventListener('dragstart', (evt) => {
      const hit = target(evt);
      if (!hit) return;
      const icon = this.#icons[this.#rows.findIndex((row) => row.path === hit.path)]?.icon || 'folder';
      const picked = this.#picked();
      // A picked row drags all picked rows, outer ones only: a folder inside another picked one goes with it.
      const paths = picked.includes(hit.path) ? outermost(picked) : [hit.path];
      const name = paths.length > 1 ? t('foldersCount', { count: paths.length }) : nameOf(hit.path);
      startTreeRowDrag(evt, { kind: 'folder', path: hit.path, paths }, icon, name);
      const self = hit.self;
      this.#dragged = self;
      self.addEventListener(
        'dragend',
        () => {
          if (this.#dragged === self) this.#dragged = null;
          if (self.parentElement?.hasClass('buba-tree-kept')) self.parentElement.remove();
        },
        { once: true },
      );
    });
    // A collapsed folder held under a drag expands after Obsidian's wait (src/platform/drag-expand.ts), so a
    // drop can go deeper and shows where it landed; the dragged folder and folders inside it do not expand.
    const expander = dragExpander();
    container.addEventListener('dragover', (evt) => {
      const hit = target(evt);
      const dragged = treeRowDrag(evt.dataTransfer);
      const own =
        dragged?.kind === 'folder' &&
        dragged.paths.some((path) => hit?.path === path || hit?.path.startsWith(`${path}/`));
      if (!hit || own) return expander.clear();
      const collapsed = hit.self.hasClass('mod-collapsible') && !this.#expanded.has(hit.path);
      expander.over(container.win, hit.path, collapsed, () => {
        if (!this.#expanded.has(hit.path)) this.#toggleFolder(hit.path);
      });
    });
    container.addEventListener('dragleave', (evt) => {
      if (!container.contains(evt.relatedTarget as Node | null)) expander.clear();
    });
    container.addEventListener('drop', (evt) => {
      expander.clear();
      this.#dropAnchor = { y: evt.clientY, until: Date.now() + DROP_ANCHOR_MS };
    });
    container.addEventListener('dragend', () => expander.clear());
  }

  /** The row's folder from Obsidian: the file index may be ahead of the vault, and then there is no menu. */
  #folderMenu(at: RowMenuAt): void {
    const path = at.row.dataset.path ?? '';
    const picked = this.#picked();
    if (picked.includes(path)) {
      const folders = picked
        .map((each) => this.app.vault.getFolderByPath(each))
        .filter((each) => each !== null);
      const outer = this.#pickedFolders().filter((each) => each !== null);
      if (folders.length > 1) {
        showFoldersMenu(
          this.app,
          this.#storage(),
          folders,
          outer,
          at,
          TREE_VIEW_TYPE,
          this.leaf,
          passportStorage(this.#plugin),
        );
        return;
      }
    }
    const folder = this.app.vault.getFolderByPath(path);
    if (folder)
      showFolderMenu(
        this.app,
        this.#storage(),
        folder,
        at,
        TREE_VIEW_TYPE,
        this.leaf,
        (parent) => this.#newFolder(parent),
        passportStorage(this.#plugin),
      );
  }

  // New folder: the name dialog, then showing it in all Buba trees and in the grid (`newFolder` below).

  #newFolder(parent: string): void {
    newFolder(this.#plugin, parent);
  }

  /**
   * Empty space: right-click, a long press on a phone: a menu with "New folder…" in
   * the root; no row, so nothing to highlight. The `SPACE` mark is set by a
   * listener attached to the same field before the menu listener, so it runs first.
   */
  #listenSpace(): void {
    const space = this.contentEl;
    const mark = (evt: Event) => {
      const at = evt.target;
      const block = [...this.#sections.values()].some((each) => at === each.el || at === each.body);
      space.toggleClass(SPACE, at === space || at === this.#itemsEl || at === this.#foldersEl || block);
    };
    space.addEventListener('contextmenu', mark);
    space.addEventListener('touchstart', mark, { passive: true });
    this.#spaceMenus.attach(space, (at) => this.#spaceMenu(at), `.${SPACE}`);
  }

  #spaceMenu(at: MenuAt): void {
    const menu = new Menu();
    // On a module tab, blank space belongs to its sections just as their headers do.
    const tab = this.#assets.treeTabs().find((candidate) => candidate.id === this.#tab);
    const sections =
      tab && this.#assets.treeSections().filter((section) => tab.sections.includes(section.id));
    if (sections?.some((section) => typeof section.menu === 'function')) {
      for (const section of sections) section.menu?.(menu);
    } else {
      const root = this.#viewRoot();
      addNewFolderItem(menu, () => this.#newFolder(root));
    }
    showRowMenu(menu, 'evt' in at ? { evt: at.evt } : { x: at.x, y: at.y });
  }

  /**
   * Shows a created folder: parents expanded, row selected, scroll on the next
   * render. The selection lasts until what is shown changes: on desktop the
   * grid opens this folder right away, on a phone the grid stays where it was.
   */
  reveal(path: string): void {
    this.#active = path;
    //                                                                                                          
    // row shows.
    this.#followPin(path);
    this.#revealRow(path);
  }

  /**
   * The main view showed something else: the selection moves to the main grid folder's row
   * and off the previous one, like `onFileOpen` of Obsidian's file explorer; with "Reveal
   * the open folder in the tree" on, the parents are also expanded and the row scrolled
   * into view (`autoRevealFile`). The setting is read at navigation time, so changing it
   * on the settings page applies at once. The same folder leaves the tree untouched.
   */
  #follow(): void {
    const place = this.#gridPlace();
    this.#followPin(place);
    const folder = place === ROOT ? null : place;
    if (folder === this.#active) return;
    this.#active = folder;
    if (folder !== null && settingsOf(this.#plugin).autoRevealFolder) this.#revealRow(folder);
    else this.#markActive();
  }

  /**
   * The main grid's folder. The main view follows Obsidian's "Backlinks" rule, as for the file panel
   * (follow.ts): the active leaf if its view is a navigation view, otherwise the last active leaf of the main
   * area; grids are the open views from `assets.gridViews()`. A grid on a tag, "All files" and the root have
   * no tree row, and a main view that is not a grid gives `null`.
   */
  #gridPlace(): GridPlace {
    const { workspace } = this.app;
    const active = workspace.getActiveViewOfType(ItemView);
    const main = active?.navigation ? active : (workspace.getMostRecentLeaf()?.view ?? null);
    const grid = this.#assets.gridViews().find((each) => (each as unknown) === main);
    if (!grid) return null;
    const { folder, source } = normalizeGridViewState((grid as unknown as View).getState());
    return source || folder === null ? null : folder;
  }

  /* 
                                                                                                                
                                                                                                
   */
  #followPin(place: GridPlace): void {
    // The journals did not open: which folders are pinned is unknown, so the saved choice stays, as its places do
    // (`pinStateFields`), and the tree is from the vault root (`#viewRoot`).
    if (!pinStorage(this.#storage())) return;
    const pins = this.#pinsSection.pins().map((pin) => pin.path);
    const pin = pinAfterNavigation(this.#pins.pin, place, pins);
    if (pin !== this.#pins.pin) this.#setPin(pin);
    const next = withPlace(this.#pins, place);
    if (next === this.#pins) return;
    this.#pins = next;
    this.app.workspace.requestSaveLayout();
  }

  /** Parents expanded, scroll to the row on the next render; the expansion is saved in the layout. */
  #revealRow(path: string): void {
    this.#expanded = expandParents(this.#expanded, path);
    this.#scrollTarget = path;
    this.#saveFolders();
  }

  #markActive(): void {
    this.#markPicked();
    this.#markPath();
    const at = this.#active === null ? -1 : this.#rows.findIndex((row) => row.path === this.#active);
    const el = at === -1 ? null : (this.#selves[at] ?? null);
    if (el === this.#activeEl) return;
    this.#activeEl?.removeClass(ACTIVE);
    el?.addClass(ACTIVE);
    this.#activeEl = el;
  }

  /**
   * The path to the open folder, for the Buba theme lines: `PATH` on the `.tree-item` of the open folder and
   * of each parent; when the folder sits in a collapsed parent, the path ends at the nearest drawn parent. Each
   * piece of the path takes the color of the folder it hangs from: the `--buba-color` of that row (`#paint`).
   */
  #markPath(): void {
    for (const el of this.#pathEls) el.removeClass(PATH);
    this.#pathEls = [];
    const container = this.#foldersEl;
    if (!container) return;
    let path = this.#active;
    let at = -1;
    while (path !== null && (at = this.#rows.findIndex((row) => row.path === path)) === -1) {
      const slash = path.lastIndexOf('/');
      path = slash === -1 ? null : path.slice(0, slash);
    }
    // The row and the folders it lies in, drawn as rows or as blocks around the window.
    for (; at !== -1; at = this.#parents[at] ?? -1) {
      const el = this.#blocks[at];
      if (!el) continue;
      el.addClass(PATH);
      this.#pathEls.push(el);
    }
  }

  /**
   * Ctrl (Cmd) adds or removes the row, Shift picks the shown rows from the anchor to it, Ctrl+Shift adds them;
   * the folder is not opened. The first such click starts from the highlighted folder, as in Obsidian's file
   * explorer, where the open file is picked together with the clicked one.
   */
  #pickRow(path: string, evt: MouseEvent): void {
    let pick = this.#pick;
    if (
      pick.selected.size === 0 &&
      this.#active !== null &&
      this.#rows.some((row) => row.path === this.#active)
    )
      pick = selectPick(pick, this.#active);
    const order = this.#rows.map((row) => row.path);
    this.#setPick(
      evt.shiftKey ? extendPick(pick, order, path, evt.ctrlKey || evt.metaKey) : togglePick(pick, path),
    );
  }

  #setPick(pick: Selection): void {
    this.#pick = pick;
    this.#markPicked();
  }

  /** Picked folders that still exist, in tree order; one picked row is no pick. */
  #picked(): string[] {
    this.#pick = prunePick(this.#pick, (path) => this.app.vault.getFolderByPath(path) !== null);
    const { selected } = this.#pick;
    if (selected.size < 2) return [];
    const order = this.#rows.map((row) => row.path).filter((path) => selected.has(path));
    return [...order, ...[...selected].filter((path) => !order.includes(path))];
  }

  #pickedFolders() {
    return outermost(this.#picked()).map((path) => this.app.vault.getFolderByPath(path));
  }

  #markPicked(): void {
    for (const el of this.#pickedEls) el.removeClass(PICKED);
    const { selected } = this.#pick;
    this.#pickedEls =
      selected.size < 2 ? [] : this.#selves.filter((el) => selected.has(el.dataset.path ?? ''));
    for (const el of this.#pickedEls) el.addClass(PICKED);
  }

  /** The children block of a drawn, expanded folder row. */
  #childrenOf(path: string): HTMLElement | null {
    const at = this.#rows.findIndex((row) => row.path === path);
    return (
      this.#selves[at]?.parentElement?.querySelector<HTMLElement>(':scope > .tree-item-children') ?? null
    );
  }

  /**
   * Once the folder row is drawn, the field scrolls so the whole row is visible; if it is not there yet, wait
   * for the next render (src/platform/scroll-row.ts). A hidden field (the phone drawer closed, the tree tab
   * behind another) returns zero rectangles, so scrolling waits until it is shown, like `revealActiveFile` of Obsidian's file explorer (`isShown`, `onNodeInserted`, app.js 1.14.4).
   */
  #scrollToTarget(): void {
    if (this.#scrollTarget === null) return;
    const at = this.#rows.findIndex((row) => row.path === this.#scrollTarget);
    if (at === -1) return;
    // The tab hides the folders, or their section is folded: the row has no box and scrolling would jump the field;
    // the target waits for `#applyTab` or the unfolding to show them.
    const section = this.#sections.get(FOLDERS_SECTION)?.el;
    if (section?.hasClass(OFF) || section?.hasClass('is-collapsed')) return;
    const field = this.#scroller();
    if (!this.contentEl.isShown()) {
      if (this.#scrollQueued) return;
      this.#scrollQueued = true;
      this.contentEl.onNodeInserted(() => {
        this.#scrollQueued = false;
        this.#scrollToTarget();
      }, true);
      return;
    }
    // A row outside the window: the field scrolls to its place first, and the window draws it there.
    if (!this.#selves[at] && this.#foldersEl) {
      const top = this.#foldersEl.getBoundingClientRect().top - field.getBoundingClientRect().top;
      field.scrollTop += top + at * this.#pitchNow() - field.clientHeight / 2;
      this.#drawWindow(true);
      this.#markActive();
    }
    const self = this.#selves[at];
    if (!self) return;
    this.#scrollTarget = null;
    scrollRowIntoField(field, self);
  }

  /* 
                                                                                                  
                                                                                                             
                                                                                                           
   */
  #moreMenu(menu: Menu): void {
    menu.setNoIcon();
    //                                                                                                                 
    menu.addItem((item) => item.setTitle(menuLabel(t('sortHeader'))).setIsLabel(true));
    FOLDER_ORDERS.forEach((order, at) => {
      if (at > 0 && at % 2 === 0) menu.addSeparator();
      menu.addItem((item) =>
        item
          .setTitle(t(ORDER_TITLES[order]))
          .setChecked(order === this.#order)
          .onClick(() => this.setOrder(order)),
      );
    });
    menu.addSeparator();
    const collapse = this.anyExpanded();
    menu.addItem((item) =>
      item
        .setTitle(t(collapse ? 'commandCollapseAll' : 'commandExpandAll'))
        .onClick(() => (collapse ? this.collapseAll() : this.expandAll())),
    );
  }

  /**
   * Applies the order at all levels and saves it in the layout, like the file explorer's `setSortOrder`; also
   * used by commands.
   */
  setOrder(order: FolderOrder): void {
    if (order === this.#order) return;
    this.#order = order;
    this.#saveFolders();
  }

  /**
   * Expand or collapse; `motion` (a click, not a drag or a command): the children grow after the render or
   * shrink first, while the icon and the arrow already show the new state (src/platform/ui/fold-motion.ts).
   */
  #toggleFolder(path: string, motion = false, waited = false): void {
    if (this.#shrinking.has(path) || this.#waiting.has(path)) return;
    if (!this.#expanded.has(path)) {
      const wait = waited ? null : this.#childTimes(path);
      if (wait) {
        // In a date order the rows that appear wait for their dates, at most `TIMES_WAIT_MS`: drawn by name
        // first and reordered once the dates came in, they were rebuilt mid-motion and the folder jerked open,
        // mostly folders not opened for a while, whose dates were not read yet.
        this.#waiting.add(path);
        const win = this.contentEl.win;
        void Promise.race([wait, new Promise((done) => win.setTimeout(done, TIMES_WAIT_MS))]).then(() => {
          this.#waiting.delete(path);
          if (!this.#expanded.has(path)) this.#toggleFolder(path, motion, true);
        });
        return;
      }
      this.#expanded.add(path);
      if (motion) this.#grow = path;
      this.#saveFolders();
      return;
    }
    const children = motion && this.#moving(path) ? this.#childrenOf(path) : null;
    if (!children) {
      this.#expanded.delete(path);
      this.#saveFolders();
      return;
    }
    const at = this.#rows.findIndex((row) => row.path === path);
    const icon = this.#icons[at];
    if (icon) this.#paint(icon, path, false, true);
    this.#selves[at]?.querySelector(':scope > .collapse-icon')?.addClass('is-collapsed');
    this.#shrinking.add(path);
    collapseMotion(children, () => {
      this.#shrinking.delete(path);
      if (this.#expanded.delete(path)) this.#saveFolders();
    });
  }

  /**
   * In a date order: `null` when the dates of the rows that expanding `path` shows (its subfolders and,
   * under those still expanded, theirs) are known, else the promise of their read.
   */
  #childTimes(path: string): Promise<void> | null {
    if (!isDateOrder(this.#order)) return null;
    const paths: string[] = [];
    const walk = (folder: string): void => {
      for (const child of this.#index.subfolders(folder)) {
        paths.push(child);
        if (this.#expanded.has(child)) walk(child);
      }
    };
    walk(path);
    return this.#folderTimes().known(paths);
  }

  /** Whether a folder inside the view's root is expanded: then "…" offers "Collapse all folders". */
  anyExpanded(): boolean {
    return anyExpandedInside(this.#expanded, this.#index, this.#viewRoot());
  }

  /* 
                                                                                                                
                       
   */
  collapseAll(): void {
    this.#expanded = collapseInside(this.#expanded, this.#viewRoot());
    this.#saveFolders();
  }

  /*                                                                                                              */
  expandAll(): void {
    this.#expanded = expandInside(this.#expanded, this.#index, this.#viewRoot());
    this.#saveFolders();
  }

  // Expansion is kept by path: a renamed or moved folder takes it along, as in Obsidian's file explorer.
  // Files do not change expansion; `rename` also fires for every nested file.
  // The open folder stays highlighted at its new place: a folder dragged into a collapsed one would otherwise
  // vanish from view, so its new parents are expanded and the tree scrolls to it.
  #renamed(file: TAbstractFile, oldPath: string): void {
    if (!(file instanceof TFolder)) return;
    this.#pick = renamePick(this.#pick, oldPath, file.path);
    this.#expanded = renameExpanded(this.#expanded, oldPath, file.path);
    //                                                                                                        
    const pins = renamePinState(this.#pins, oldPath, file.path);
    // The storage moves the pin itself, in its queue, maybe after this frame: until it says so the choice waits.
    if (pins.pin !== this.#pins.pin) this.#pinMoving = pins.pin;
    if (this.#lostPin)
      this.#lostPin = { ...this.#lostPin, from: movedPath(this.#lostPin.from, oldPath, file.path) };
    if (pins.pin !== this.#pins.pin || JSON.stringify(pins.places) !== JSON.stringify(this.#pins.places)) {
      this.#pins = pins;
      this.#schedule('pins');
      this.#applyTab();
    }
    const active = this.#active === null ? null : movedPath(this.#active, oldPath, file.path);
    if (active !== null && active !== this.#active) {
      this.#active = active;
      this.#revealRow(active);
    } else this.#saveFolders();
  }

  // Obsidian saves the layout itself only when it creates the view, so state changes are saved explicitly.
  #saveFolders(): void {
    this.#schedule('folders');
    this.app.workspace.requestSaveLayout();
  }

  // Row parts.

  #arrow(self: HTMLElement): HTMLElement {
    self.addClass('mod-collapsible');
    const arrow = self.createDiv({ cls: 'tree-item-icon collapse-icon' });
    drawFoldTriangle(arrow);
    return arrow;
  }

  #icon(self: HTMLElement, icon: string): HTMLElement {
    const el = self.createDiv({ cls: 'buba-tree-icon' });
    setIcon(el, icon);
    return el;
  }

  /** An item with an `openIcon` shows it while expanded, as a folder shows the open folder. */
  #paintItem(row: ItemRow, open: boolean): void {
    const { item, icon } = row;
    if (!icon || !item.icon || !item.openIcon) return;
    setIcon(icon, open ? item.openIcon : item.icon);
  }

  /**
   * An item's or a section header's own buttons, at the right edge before the count: Obsidian's
   * `clickable-icon`; a press runs the action only, the row neither opens nor expands, the section stays.
   */
  #actions(self: HTMLElement, actions: readonly TreeItemAction[], cls: string): HTMLElement {
    const box = self.createDiv({ cls });
    for (const action of actions) {
      const button = box.createDiv({
        cls: 'clickable-icon',
        attr: { 'aria-label': action.title, role: 'button' },
      });
      // The plugin's icon button; a header's has no fill in any state and its own icon colors (tree.css).
      iconButton(button);
      setIcon(button, action.icon);
      button.addEventListener('click', (evt: MouseEvent) => {
        evt.stopPropagation();
        action.run(evt);
      });
      button.addEventListener('dblclick', (evt: MouseEvent) => evt.stopPropagation());
    }
    return box;
  }

  #flair(self: HTMLElement, count: number): HTMLElement {
    return self
      .createDiv({ cls: 'tree-item-flair-outer' })
      .createSpan({ cls: 'tree-item-flair', text: String(count) });
  }
}

/* 
                                                                                                                   
                                                                                                            
              
 */
const folderMoves = new WeakMap<Plugin, (paths: readonly string[], to: string) => void>();

export function setFolderMove(plugin: Plugin, move: (paths: readonly string[], to: string) => void): void {
  folderMoves.set(plugin, move);
}

/** Paths without those inside another of them: a picked folder inside a picked one moves and goes with it. */
function outermost(paths: readonly string[]): string[] {
  return paths.filter((path) => !paths.some((other) => other !== path && path.startsWith(`${other}/`)));
}

/**
 * New folder in `parent`, from the folder menu, the "All files" menu, empty space and the "+ New folder" row:
 * the name dialog, creation, then showing it in every Buba tree; on desktop it opens in the grid through the
 * same `openGrid` as a folder click.
 */
export function newFolder(plugin: Plugin, parent: string): void {
  openNewFolder(plugin.app, parent, (path) => {
    for (const leaf of plugin.app.workspace.getLeavesOfType(TREE_VIEW_TYPE))
      if (leaf.view instanceof TreeView) leaf.view.reveal(path);
    if (!Platform.isMobile) void openGrid(plugin, path);
  });
}
