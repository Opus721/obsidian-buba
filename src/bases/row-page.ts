//                                                                                                           
//                                                                                                     
//                                                                                                                 
//                                                                                                               
//                                                                                                         
//                                                                                               
//                                                                                                                                  
//                                                                
import { rowTimeline } from '../platform/bases/ui/ribbon.ts';
import { t as tm } from '../core/i18n/dict/bases-milestones.ts';
import { t as ts } from '../core/i18n/dict/bases-stamps.ts';
import { rollupFnLabel } from '../platform/bases/ui/field-extra.ts';
import { t as tr } from '../core/i18n/dict/bases-roles.ts';
import { Component, Notice, Platform, Scope, setIcon, TFile, type App } from 'obsidian';
import { propName, READ_ONLY_TYPES, TITLE_PROP, type FieldSchema } from '../core/bases/fields.ts';
import { obsidianUrl } from '../core/bases/screens.ts';
import {
  addTab as addPageTab,
  editGroup,
  OPEN_MODES,
  placeOf,
  placeProps,
  reorderFree,
  reorderPlace,
  setPlace,
  TABS_MAX,
  type BaseTab,
  type OpenMode,
  type PageLayout,
} from '../core/bases/page.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { BASE_DRAWN_EVENT } from '../core/bases/paths.ts';
import { openTabLinkMenu, tabLinkField } from './page-tab-link.ts';
import { COMMENT_OPEN_EVENT, type CommentOpenDetail } from '../platform/comments/marks.ts';
import { actionCross, setActionIcon, setCrossIcon, type ActionIcon } from '../platform/ui/cross-icon.ts';
import { sectionTitle } from '../platform/ui/section-title.ts';
import { renderChip } from '../platform/ui/chip.ts';
import { flushChipRows, valueListTrigger } from '../platform/ui/chip-row.ts';
import { avatar, renderPeople } from '../platform/bases/ui/people.ts';
import {
  commentOnSelection,
  newThreadsState,
  openDiscussions,
  renderPageThreads,
  type DiscussionsOpts,
  type DiscussionsPanel,
  type ThreadsHost,
} from '../platform/comments/threads.ts';
import { collapseMotion, expandMotion } from '../platform/ui/fold-motion.ts';
import {
  blockedMark,
  editValue,
  onDatesChange,
  openFilesPanel,
  renderValue,
} from '../platform/bases/ui/cells.ts';
import { openRelationPicker } from '../platform/bases/ui/relation-picker.ts';
import {
  commentsPlugin,
  discussionsCount,
  onRowComments,
  openThreadOver,
  rowComments,
  selectionRect,
} from '../platform/bases/ui/comments.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import {
  milestoneField,
  milestoneOwnerField,
  milestoneRowRef,
  milestonesFor,
} from '../platform/bases/ui/milestone-ui.ts';
import { milestoneStageActions } from '../platform/bases/ui/milestone-project.ts';
import { milestonePageSection, type MilestonePageSection } from './milestone-section.ts';
import {
  dragsFiles,
  filesOf,
  attachmentTabs,
  makeDropTarget,
  openAttachment,
  openFile,
  pickAndUpload,
  removeFile,
  renderThumb,
  saveToRowFolder,
  takeDrop,
} from '../platform/bases/ui/files.ts';
import { openIconPicker, renderIcon } from '../platform/bases/ui/icon.ts';
import { openNewProperty } from '../platform/bases/ui/menus.ts';
import {
  ADD_TAB_CLASS,
  OPEN_MODE_LOOK,
  openAddTab,
  openPageEditorSheet,
  renderPageEditor,
  syncTabsDisclosure,
  type PageEditorHost,
  type PageEditorSheet,
  type PagePropertyAction,
} from './page-editor.ts';
import {
  createdInPage,
  isCreatedRow,
  returningToPage,
  revealOffset,
  savingPageTitle,
  type CreatedRow,
} from '../platform/bases/ui/created-row.ts';
import { drawBaseTab, tabName } from './page-tabs.ts';
import { rowTitlePlaceholder } from '../platform/bases/ui/db.ts';
import { keepFieldAboveKeyboard, phoneTitleTap, selectPageTitle } from '../platform/bases/ui/keyboard.ts';
import { NoteBody } from './note-body.ts';
import { askBlockMove, section } from './section-actions.ts';
import { copyPathRow } from '../platform/bases/ui/copy-path.ts';
import { BackStep, menuRow, Popover } from '../platform/bases/ui/popover.ts';
import { deleteRows } from '../platform/bases/ui/row-delete.ts';
import { moveRowsTo } from '../platform/bases/ui/row-move.ts';
import { historyOf } from '../platform/bases/ui/history.ts';
import { duplicateInSourceOrder } from '../platform/bases/ui/drop-executor.ts';
import { makeSortable } from '../platform/bases/ui/drag.ts';
import { canOpenPropertyPanel, openPropertyPanel } from '../platform/bases/ui/field-panel.ts';
import { pageFileDrops } from './page-drop.ts';
import './row-page.css';
import { isA } from '../platform/dom.ts';
import { told } from '../platform/bases/ui/refused.ts';
import { pageFoldHead, pageWidth, startsNarrow } from './row-page-layout.ts';
export { startsNarrow } from './row-page-layout.ts';
import { rule } from '../platform/ui/rule.ts';
import { renderPagePropertyLabel, createPinnedPropertyValue } from './page-property.ts';
import { renderPinnedValue } from './pinned-value.ts';
import { textValues } from '../core/bases/values.ts';
import { afterPaint, OncePerFrame } from '../platform/ui/frame.ts';
import { swipePageBack } from '../platform/ui/page-swipe.ts';
import { sidePanelMotion } from '../platform/ui/side-panel.ts';

/** A page's related values are drawn again after this long without a related change, and at least every
 * `REFRESH_MAX_MS` during a burst of them. */
const REFRESH_QUIET_MS = 150;
const REFRESH_MAX_MS = 2_000;

/* 
                                                                                                                        
                                                                                                                      
                                            
 */
export function drawsInSteps(phone: boolean, first: boolean, editing: boolean): boolean {
  return phone && first && !editing;
}

/** The open tab of each base's pages while Obsidian runs: the next row opens on the same tab. */
const openTabs = new Map<string, string>();

/**
 * An existing row opened: the caret the title (or the text) took as the page opened goes, the page `root` takes the
 * focus — no caret, its keys work (G02 review F6). `take`: the focus is nowhere (the body), and the page takes it.
 */
export function openFocus(
  root: HTMLElement,
  title: HTMLElement | null,
  inText: (el: HTMLElement) => boolean,
  take: boolean,
): void {
  const a = activeDocument.activeElement as HTMLElement | null;
  const nowhere = !a || a === activeDocument.body;
  if (nowhere ? !take : !(a === title || inText(a))) return;
  a?.blur();
  if (root.isConnected) root.focus({ preventScroll: true });
}

/**
 * Whether the page takes the focus that is nowhere once drawn: a row's own tab, the active one — its keys and Tab
 * start on the page, as in the window (G02 review R2: the focus stayed on the body, and Tab went to «Back»). A tab
 * opened behind another takes nothing.
 */
export function takesOpenFocus(root: HTMLElement, mode: OpenMode): boolean {
  return mode === 'page' && !!root.closest('.workspace-leaf.mod-active');
}

/** Tab on the page itself (it has the focus an existing row opens with): the caret goes to the title's end. */
export function tabToTitle(e: KeyboardEvent, root: HTMLElement, title: HTMLTextAreaElement | null): void {
  if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
  if (activeDocument.activeElement !== root || !title) return;
  e.preventDefault();
  const end = title.value.length;
  title.setSelectionRange(end, end);
  title.focus({ preventScroll: Platform.isPhone });
}

export interface RowPageOpts {
  mode: OpenMode;
  /** A peek history step retains the originating view even if the view changes underneath it. */
  fieldViewScope?: number;
  /** User properties of the row in the base's order (service fields and the title left out by the page). */
  props: () => string[];
  focusTitle?: boolean;
  /** A comment to show in «All discussions» once the page is drawn: the page was opened by its link (C6). */
  discussion?: string;
  /** Opens this row in another place (the same place: drawn anew); `newTab`: a full page in a new tab (Ctrl/Cmd). */
  reopen(mode: OpenMode, newTab: boolean): void;
  /** Closes the window or panel the page is in (after the row was deleted). */
  close(): void;
  /** Opens the row as a plain note (the page steps aside once for it). */
  openAsNote(): void;
  /** The title changed: the host's tab header follows. */
  onTitle?(): void;
  /** Opens a file where the page is: its tab, else the main area (the base's name above the page, R7-10). */
  openHere(file: TFile): void;
  /** The window's ↑ ↓ (peek.ts): the rows before and after in the view, a step to one, the keys that step. */
  step?: {
    near(): { prev: TFile | null; next: TFile | null };
    go(dir: -1 | 1): void;
    keys: { prev: string; next: string };
  };
  /* 
                                                                                                                   
                                                                      
   */
  layer?: boolean;
  /*                                                                                                            */
  history?: {
    can(): { back: boolean; forward: boolean };
    go(dir: -1 | 1): void;
  };
  /** The phone's Back: one row in the layer, then the live list; a tab uses its actual Obsidian history. */
  back?: { can(): boolean; go(): void; onChange?(update: () => void): () => void };
}

/*                                                                                      */
const PINNED_FILES = 3;

/** How long a tab chosen may take to draw before the one left gives way anyway, ms. */
const TAB_SWAP_WAIT_MS = 800;

export class RowPage extends Component {
  readonly app: App;
  readonly db: Db;
  readonly root: HTMLElement;
  #file: TFile;
  readonly #opts: RowPageOpts;
  #layout: PageLayout;
  #shape = '';
  #drawnStructure: PageLayout['structure'] | null = null;
  #tabGeneration = 0;
  #editorStructure: ReturnType<typeof renderPageEditor> | null = null;
  #editing = false;
  #narrow = false;
  /** The page text editor: made once and moved between redraws, so typing never loses the cursor. */
  #text: NoteBody | null = null;
  /** The view of the open tab of another base, kept across redraws of the page for the same tab. */
  #tab: { id: string; el: HTMLElement; owner: Component } | null = null;
  #titleEl: HTMLTextAreaElement | null = null;
  #commitTitle: (() => void) | null = null;
  #initialFocusDone = false;
  #stopRestore?: () => void;
  /** A fold keeps the pressed header, rather than the tabs below its changing height, in place. */
  #foldAnchor: { selector: string; restoreScroll: () => void } | null = null;
  #commentsOff: (() => void) | null = null;
  #milestoneTasks: MilestonePageSection | null = null;
  /** Threads opened in full and typed drafts: kept across redraws of the page. */
  readonly #threads = newThreadsState();
  #tabChooser: Popover | null = null;
  #editorSheet: PageEditorSheet | null = null;
  #editorScope: Scope | null = null;
  /** «All discussions» while it is open; it survives redraws of the page. */
  #panel: DiscussionsPanel | null = null;
  #panelBack: BackStep | null = null;
  #resize: ResizeObserver | null = null;
  #stopPinEdges?: () => void;

  constructor(app: App, db: Db, file: TFile, parent: HTMLElement, opts: RowPageOpts) {
    super();
    this.app = app;
    this.db = db;
    this.#file = file;
    this.#opts = opts;
    this.#layout = db.pageLayout();
    // The page itself takes the focus an existing row opens with: its keys work, no caret stands anywhere (F6).
    this.root = parent.createDiv({ cls: 'buba-base-page', attr: { tabindex: '-1' } });
    this.root.dataset.mode = opts.mode;
    const scope = opts.fieldViewScope ?? db.view?.valuePickerScope?.();
    if (scope !== undefined) this.root.dataset.fieldViewScope = String(scope);
    // A tab's view on this page reads the row from here: a row it creates links to this page (view.ts).
    this.root.dataset.rowPath = file.path;
    this.#narrow = startsNarrow(Platform.isPhone, Platform.isPhone ? 0 : parent.clientWidth);
  }

  get file(): TFile {
    return this.#file;
  }

  override onload(): void {
    // A comment's attached file: the middle button and its menu open it in a new tab (S4-c).
    this.register(attachmentTabs(this.app, this.root, () => this.#file.path));
    // The text typed on the page is an edit of the row: «Last edited» follows, at most once a minute (G22).
    this.#text = this.addChild(
      new NoteBody(this.app, () => this.#file, {
        linkStore: this.db.store,
        move: section()?.service.store === this.db.store ? askBlockMove : undefined,
        stamp: this.db.store.textStamper(this.#file),
        //                                                                            
        readOnly: () => this.db.baseLocked(this.db.store.baseIdOf(this.#file.path) ?? this.db.baseId),
        refuseFormat: (file, text) => this.db.store.refuseRowFormat(file, text),
        commentsAvailable: () => !!this.#threadsHost(),
        comment: (block, quote) => this.#threadOver(block, { quote }),
      }),
    );
    if (Platform.isPhone || !Platform.isMobile)
      this.registerDomEvent(
        this.root,
        'click',
        (event) => this.#text?.continueBelow(event, !Platform.isMobile),
        {
          capture: true,
        },
      );
    if (Platform.isMobile)
      this.register(
        keepFieldAboveKeyboard(this.root, () => this.root.querySelector<HTMLElement>('.buba-base-page-main')),
      );
    // The host supplies the same Back as its controls: a linked row goes back one level, not out of its layer.
    const back = this.#opts.back;
    if (Platform.isPhone) {
      if (back?.onChange) this.register(back.onChange(() => this.#syncBackButton()));
      // Obsidian's Back stack is global. A background tab must not consume another tab's next Back.
      if (!this.#opts.layer)
        this.registerEvent(
          this.app.workspace.on('active-leaf-change', (leaf) => {
            if (!this.#panelBack || leaf?.view.containerEl.contains(this.root)) return;
            this.#panel?.suspend();
            this.#barDiscussions(false);
          }),
        );
      this.register(
        swipePageBack(
          this.root,
          () => this.#phoneBack(),
          () => !!this.#phonePanel() || !!back?.can(),
          () => this.#phonePanel()?.el ?? null,
        ),
      );
    }
    // Browsers without native field sizing need another fit when the font or theme changes at the same width.
    this.registerEvent(this.app.workspace.on('css-change', () => this.#fit.request()));
    this.registerEvent(
      this.app.metadataCache.on('changed', (f) => {
        if (f.path !== this.#file.path) return;
        this.#refreshValues();
        this.#opts.onTitle?.();
      }),
    );
    this.registerEvent(
      this.app.vault.on('rename', (f, old) => {
        // Obsidian renames the same file object: its path is already the new one.
        if ((f !== this.#file && old !== this.#file.path) || !(f instanceof TFile)) return;
        this.#file = f;
        this.root.dataset.rowPath = f.path;
        // The row went to another base («Move to…», a drag onto a base, Ctrl+Z of either): the page is drawn
        // again where it is, with that base's fields (audit 31.10).
        const now = this.db.store.baseIdOf(f.path);
        if (now && now !== this.db.baseId)
          window.setTimeout(() => this.#opts.reopen(this.#opts.mode, false), 0);
      }),
    );
    this.register(onDatesChange(() => this.#refreshSoon()));
    // The layout is the base's: another page, another device or a hand edit of base.json changes it here too;
    // a field renamed or retyped draws the properties again.
    this.register(
      this.db.store.onChange((baseId) => {
        if (baseId !== this.db.baseId) {
          if (this.#hasMilestones()) this.#refreshSoon();
          // Another base renamed: the tab showing it is called by its new name.
          if (this.#layout.tabs.some((tab) => tab.kind === 'base' && tab.base === baseId)) this.#draw();
          return;
        }
        this.#layout = this.db.pageLayout();
        this.#draw();
      }),
    );
    // Reverse relations and rollups come from the relation index: a page drawn before it was built, or a related
    // row changed elsewhere, shows the new values without being opened again.
    const relations = this.db.store.relations;
    if (relations)
      this.register(
        relations.onChange((paths) => {
          if (!paths || paths.includes(this.#file.path)) this.#refreshSoon();
        }),
      );
    this.register(() => window.clearTimeout(this.#refreshTimer));
    if (Platform.isPhone) {
      this.registerDomEvent(
        this.root,
        'scroll',
        (event) => {
          if (this.#valuesAboveEditor && event.target === this.root.querySelector('.buba-base-page-main'))
            this.#refreshValues();
        },
        { capture: true },
      );
      this.registerDomEvent(this.root, 'focusout', () => {
        // Let focus settle before checking the editor again. The usual press guard still protects a tap.
        if (this.#valuesAboveEditor) this.#refreshSoon();
      });
    }
    // The number on «All discussions» follows the row's comments: on a tab of another base it is the only sign
    //                    
    this.register(
      onRowComments((paths) => {
        if (!paths.includes(this.#file.path)) return;
        const talk = this.#talkButton;
        if (talk) discussionsCount(talk, this.#file.path);
      }),
    );
    let lastWidth = -1;
    this.#resize = new ResizeObserver(() => {
      const width = this.root.clientWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      const narrow = startsNarrow(Platform.isPhone, width);
      // A new width may wrap the title anew: fitted once, in the next frame, with whatever else asked for it.
      this.#fit.request();
      this.#placePanel();
      if (narrow === this.#narrow) return;
      this.#narrow = narrow;
      this.#draw(true);
    });
    this.#resize.observe(this.root);
    this.register(() => this.#resize?.disconnect());
    this.register(() => {
      this.#fit.cancel();
      this.#rest?.();
      this.#rest = null;
    });
    // A press on the page holds the values still until it ends (review RG-2): the press that takes the cursor
    // out of the title saves the title, the values are drawn again some milliseconds later, and a value
    // replaced between the press and the release gets no click — the first click on «Empty» opened nothing.
    this.registerDomEvent(
      this.root,
      'pointerdown',
      () => {
        // The delayed opening callback cannot steal a caret the person already placed themselves.
        this.#initialFocusDone = true;
        this.#pressed = true;
      },
      { capture: true },
    );
    const release = (): void => {
      if (!this.#pressed) return;
      this.#pressed = false;
      // After the click of this press, which comes right after the release.
      if (this.#heldRefresh) window.setTimeout(() => this.#refreshValues(), 0);
    };
    for (const type of ['pointerup', 'pointercancel'] as const)
      this.registerDomEvent(this.root.doc, type, release, { capture: true });
    if (!Platform.isMobile) this.#dropFiles();
    // Files dropped on the text go into it at the drop point; with Ctrl, files are dragged out (C11).
    this.register(
      pageFileDrops({
        app: this.app,
        root: this.root,
        file: () => this.#file,
        refused: () => this.db.rowRefused(),
        pasteImages: true,
        save: (files) => saveToRowFolder(this.db, this.#file, files),
        textArea: () =>
          this.root.querySelector('.buba-base-page-body')?.closest<HTMLElement>('.buba-base-page-tab-body') ??
          null,
      }),
    );
    this.#selectionComment();
    // A lit piece of the text was clicked (src/platform/comments/marks.ts): its thread in «All discussions».
    this.registerDomEvent(this.root, COMMENT_OPEN_EVENT as keyof HTMLElementEventMap, (e) => {
      const detail = (e as CustomEvent<CommentOpenDetail>).detail;
      if (detail?.thread)
        this.#threadOver(detail.at ?? null, {
          focus: detail.thread,
          ...(detail.threads ? { threads: detail.threads } : {}),
        });
    });
    this.#draw(true);
    // Tab from the page itself goes to the title, the caret at its end: the first stop of a page opened without one.
    this.registerDomEvent(
      this.root,
      'keydown',
      (e) => {
        this.#initialFocusDone = true;
        tabToTitle(e, this.root, this.#titleEl);
      },
      { capture: true },
    );
    window.setTimeout(() => {
      this.initialFocus(takesOpenFocus(this.root, this.#opts.mode));
      // Opened by a comment link (C6): «All discussions» on that comment.
      const linked = this.#opts.discussion;
      if (linked) this.openDiscussions({ focus: linked, comment: linked });
    }, 120);
  }

  /* 
                                                                                                               
                                                                                                                  
                                                                         
   */
  #dropFiles(): void {
    const target = (): string | null => {
      if (this.db.baseLocked()) return null;
      const values = this.root.querySelectorAll<HTMLElement>('.buba-base-page-hvalue, .buba-base-page-value');
      for (const value of values) {
        const prop = value.dataset.prop;
        if (prop && value.closest('.buba-base-page') === this.root && this.db.schema(prop).type === 'files')
          return prop;
      }
      return null;
    };
    const inText = (e: DragEvent) =>
      isA(e.target, Element) && !!e.target.closest('.buba-base-page-body, .buba-base-page-tab-body');
    dropFrame(
      this.root,
      (el, type, fn, capture) => this.registerDomEvent(el as HTMLElement, type as 'drop', fn, { capture }),
      (e) => !inText(e) && !!target() && dragsFiles(this.app, e),
    );
    this.registerDomEvent(this.root, 'drop', (e) => {
      const prop = target();
      if (e.defaultPrevented || inText(e) || !prop) return;
      e.preventDefault();
      void takeDrop(this.db, this.#file, prop, e);
    });
  }

  #refreshTimer = 0;
  #refreshFirst = 0;
  /** A pointer is pressed on the page; `#heldRefresh` — values changed meanwhile and wait for the release. */
  #pressed = false;
  #heldRefresh = false;
  #valuesAboveEditor = false;

  /**
   * The values again once related changes are quiet, at most every `REFRESH_MAX_MS`: a row with 1 000 back
   * links hears of each of them being rewritten (a rename), and listing them again each time froze the window
   * (review 5).
   */
  #refreshSoon(): void {
    const now = performance.now();
    this.#refreshFirst ||= now;
    window.clearTimeout(this.#refreshTimer);
    this.#refreshTimer = window.setTimeout(
      () => {
        this.#refreshTimer = 0;
        this.#refreshFirst = 0;
        this.#refreshValues();
      },
      Math.min(REFRESH_QUIET_MS, Math.max(0, this.#refreshFirst + REFRESH_MAX_MS - now)),
    );
  }

  override onunload(): void {
    this.#stopPinEdges?.();
    this.#stopPinEdges = undefined;
    this.#stopRestore?.();
    this.#commitTitle?.();
    this.#editing = false;
    this.#closeEditorScope();
    this.#editorSheet?.close();
    this.#editorSheet = null;
    this.#milestoneTasks?.destroy();
    this.#milestoneTasks = null;
    this.#tabChooser?.close();
    this.#commentsOff?.();
    this.#commentsOff = null;
    this.#panel?.close();
    this.#panel = null;
    this.#closeTab();
    this.#text = null;
    this.root.remove();
  }

  /** A step belongs to this particular row, even when the next row is in the same base. */
  navigationState(): { path: string; tab: string; top: number; created?: CreatedRow } {
    const main = this.root.querySelector<HTMLElement>('.buba-base-page-main');
    const created = createdInPage.get(this.root);
    return {
      path: this.#file.path,
      tab: this.#visibleTab(),
      top: main?.scrollTop ?? 0,
      ...(created && { created }),
    };
  }

  revealLine(line: number): void {
    this.#stopRestore?.();
    if (this.#visibleTab() !== 'content') {
      openTabs.set(this.db.baseId, 'content');
      if (this.root.querySelector('.buba-page-tabs-frame')) this.#updateTabs();
    }
    this.#text?.revealLine(line);
  }

  restoreNavigationState(state: unknown): void {
    if (!state || typeof state !== 'object') return;
    const { path, tab, top, created } = state as Record<string, unknown>;
    if (
      path !== this.#file.path ||
      typeof tab !== 'string' ||
      typeof top !== 'number' ||
      !Number.isFinite(top)
    )
      return;
    this.#stopRestore?.();
    if (isCreatedRow(created)) returningToPage.set(this.root, created);
    if (tab !== this.#visibleTab() && this.#layout.tabs.some((item) => item.id === tab)) {
      openTabs.set(this.db.baseId, tab);
      if (this.root.querySelector('.buba-page-tabs-frame')) this.#updateTabs(false);
    }
    const pane = this.root.querySelector<HTMLElement>('.buba-base-page-main');
    const doc = pane?.querySelector<HTMLElement>('.buba-base-page-doc');
    if (!pane || !doc) return;
    // The remainder of a phone row and embedded views finish drawing after the header.
    const place = () => {
      pane.scrollTop = Math.max(0, top);
      return Math.abs(pane.scrollTop - top) < 1;
    };
    if (place()) return;
    const observer = new ResizeObserver(() => {
      if (place()) stop();
    });
    const stop = () => {
      observer.disconnect();
      this.root.win.clearTimeout(timer);
      for (const type of ['pointerdown', 'wheel', 'keydown']) this.root.removeEventListener(type, stop, true);
      this.#stopRestore = undefined;
    };
    const timer = this.root.win.setTimeout(stop, TAB_SWAP_WAIT_MS);
    this.#stopRestore = stop;
    observer.observe(doc);
    for (const type of ['pointerdown', 'wheel', 'keydown']) this.root.addEventListener(type, stop, true);
  }

  /** Saves a new layout: the page follows at once, the file right after. */
  save(next: PageLayout, failureMessage?: string, onSaved?: () => void, onFailed?: () => void): void {
    if (this.db.structureRefused()) {
      if (failureMessage) new Notice(failureMessage);
      onFailed?.();
      return;
    }
    this.#layout = next;
    this.#draw();
    this.db.setPageLayout(next).then(onSaved, (error: unknown) => {
      if (this.#layout === next) {
        this.#layout = this.db.pageLayout();
        this.#draw();
      }
      new Notice(failureMessage ?? t('pageSaveFailed', { error: String(error) }));
      onFailed?.();
    });
  }

  layout(): PageLayout {
    return this.#layout;
  }

  /** Properties the page can show: the base's user properties without the title and file properties. */
  pageProps(): string[] {
    return this.#opts
      .props()
      .filter((p) => !p.startsWith('file.') && p !== TITLE_PROP && this.db.isUserProp(p));
  }

  // ---------- drawing ----------

  /** Draws the page; without `force`, only when the layout or the fields changed since the last draw. */
  #draw(force = false): void {
    //                                                                                                          
    this.root.toggleClass('is-base-locked', this.db.baseLocked());
    const structureLocked = this.db.structureLocked();
    if (structureLocked) {
      this.#editing = false;
      this.#fieldToEdit = null;
      this.#closeEditorScope();
    } else {
      this.#localPropsCollapsed = undefined;
      this.#localGroupFolds.clear();
    }
    const layout = this.#layout;
    const shape = JSON.stringify([
      { ...layout, structure: undefined },
      structureLocked,
      this.db.baseLocked(),
      this.#narrow,
      this.pageProps(),
      this.db.store.fields(this.db.baseId),
      this.db.rowIcons(),
      // A tab follows its base's name (review 3, P-6).
      layout.tabs.map((tab) => (tab.kind === 'base' ? tabName(this.db.store, tab) : '')),
    ]);
    const structureChanged = this.#drawnStructure !== layout.structure;
    this.#drawnStructure = layout.structure;
    if (!force && shape === this.#shape) {
      if (structureChanged) this.#updateTabs(true);
      else this.#refreshValues();
      return;
    }
    this.#commitTitle?.();
    const first = !this.#shape;
    this.#shape = shape;
    // A first draw's second step not taken yet: this draw is whole.
    this.#rest?.();
    this.#rest = null;
    const r = this.root;
    const togglingPhoneEditor = Platform.isPhone && r.hasClass('is-editing') !== this.#editing;
    this.#tabChooser?.close();
    // The page and «Customize page» keep where they were scrolled to: a redraw empties the page first, and the
    //                                                                                   
    const fold = this.#foldAnchor;
    const scrolled = fold?.restoreScroll ?? keepScroll(r);
    const restoreFoldFocus = fold && r.querySelector(fold.selector) === r.ownerDocument.activeElement;
    this.#foldAnchor = null;
    //                                                                                    
    const held = r.querySelector<HTMLElement>('.buba-base-page-tab-body')?.offsetHeight ?? 0;
    // «Content» was shown: its text is what stays in sight while a view of a tab is drawn.
    const wasText = held > 0 && !this.#tab && !!this.#text?.el;
    // The editor and the open tab survive the redraw: detached, then put back where they belong.
    this.#text?.detach();
    this.#tab?.el.detach();
    this.#panel?.el.detach();
    this.#commentsOff?.();
    this.#commentsOff = null;
    this.#milestoneTasks?.destroy();
    this.#milestoneTasks = null;
    this.#stopPinEdges?.();
    this.#stopPinEdges = undefined;
    r.empty();
    pageWidth(r, layout);
    r.toggleClass('is-editing', this.#editing);
    r.toggleClass('is-narrow', this.#narrow);
    this.#bar(r.createDiv({ cls: 'buba-base-page-bar' }));
    const main = r.createDiv({ cls: 'buba-base-page-main' });
    const doc = main.createDiv({ cls: 'buba-base-page-doc' });
    const placed = placeProps(layout, this.pageProps());

    this.#iconRow(doc.createDiv({ cls: 'buba-base-page-icon' }));
    this.#title(doc);
    this.#showBlockers(doc.createDiv({ cls: 'buba-base-page-blockers' }));
    if (placed.heading.length || this.#editing) this.#heading(doc, placed.heading);
    const rest = (later = false): void => this.#drawRest(r, main, doc, placed, held, wasText, later);
    if (drawsInSteps(Platform.isPhone, first, this.#editing)) {
      // What is seen first is on the screen before the properties, the tabs, the discussion and Obsidian's editor are
      //                                                                                    
      this.#fit.request();
      this.#rest = afterPaint(r.win, () => {
        this.#rest = null;
        rest(true);
      });
      return;
    }
    rest();
    // The title takes its full height before the page is put back where it was scrolled to: fitted a frame later,
    // it grew under the place just restored, and every redraw moved the page two pixels (live pass 10.11). A first
    // draw has no place to put back: its title is fitted with the next frame, once.
    if (first) this.#fit.request();
    else this.#fit.flush();
    // A phone field may briefly lay out an extra line of chips before collapsing it into its counter.
    if (togglingPhoneEditor) flushChipRows(r);
    scrolled();
    if (restoreFoldFocus) r.querySelector<HTMLElement>(fold.selector)?.focus({ preventScroll: true });
    this.#syncEditorSheet();
  }

  /**
   * The page under its pinned properties: «Properties», the tabs, the discussion, the text or a tab's view. `later`:
   * the second step of a first draw — Obsidian's editor is made after this step is on the screen, a piece of its own.
   */
  #drawRest(
    r: HTMLElement,
    main: HTMLElement,
    doc: HTMLElement,
    placed: ReturnType<typeof placeProps>,
    held: number,
    wasText: boolean,
    later = false,
  ): void {
    const groups = placed.groups.filter(({ props }) => props.length > 0);
    if (groups.length) this.#propsBlock(doc, groups);
    this.#milestoneTasks = milestonePageSection(doc, this.db, this.#file);
    const current = this.#visibleTab();
    const frame = doc.createDiv({ cls: 'buba-page-tabs-disclosure buba-page-tabs-frame' });
    this.#setStripVisibility(frame);
    this.#tabsStrip(frame.createDiv({ cls: 'buba-page-tabs-items' }), current);
    this.#tabContent(doc, current, held, wasText, later);
    if (this.#editing && !Platform.isPhone) this.#desktopEditor();
    if (this.#panel && !this.#panel.isSuspended) r.appendChild(this.#panel.el);
    this.#placePanel();
    if (this.#fieldToEdit) window.setTimeout(() => this.#openPendingField(), 30);
  }

  #visibleTab(): string {
    return this.#layout.structure === 'tabbed' && this.#layout.tabs.length > 1
      ? this.#currentTab()
      : 'content';
  }

  #setStripVisibility(frame: HTMLElement, animate = false): void {
    syncTabsDisclosure(frame, this.#layout.structure === 'tabbed' || this.#layout.tabs.length === 1, animate);
  }

  /** Both a tab choice and a structure change replace only the content below the existing strip. */
  #updateTabs(structureChanged = false): void {
    this.#tabGeneration++;
    const frame = this.root.querySelector<HTMLElement>('.buba-page-tabs-frame');
    const doc = frame?.parentElement;
    const main = doc?.parentElement;
    if (!frame || !doc || !main) return this.#draw(true);
    doc.style.minHeight = main.scrollTop > 0 ? `${Math.ceil(main.scrollTop + main.clientHeight)}px` : '';
    if (structureChanged) {
      this.#setStripVisibility(frame, true);
      if (this.#editing) {
        if (Platform.isPhone) this.#editorSheet?.setStructure(this.#layout.structure);
        else this.#editorStructure?.(this.#layout.structure);
      }
    }
    const current = this.#visibleTab();
    const body = doc.querySelector<HTMLElement>(':scope > .buba-base-page-tab-body');
    if (!body || body.dataset.tab === current) return;
    const held = body.offsetHeight;
    const wasText = body.dataset.tab === 'content';
    this.#text?.detach();
    this.#tab?.el.detach();
    this.#commentsOff?.();
    this.#commentsOff = null;
    doc.querySelector(':scope > .buba-base-page-discussion')?.remove();
    body.remove();
    for (const tab of frame.querySelectorAll<HTMLElement>('[data-tab]')) {
      const selected = tab.dataset.tab === current;
      tab.toggleClass('is-active', selected);
      tab.setAttr('aria-pressed', String(selected));
    }
    this.#tabContent(doc, current, held, wasText);
  }

  #tabContent(doc: HTMLElement, current: string, held: number, wasText: boolean, later = false): void {
    const layout = this.#layout;
    //                                                                                                  
    // properties and a new message never moves them; a tab of another base has its whole height. From any tab the
    // bar's «All discussions» opens them, with the number of open messages on it.
    if (layout.discussion && current === 'content')
      this.#discussion(doc.createDiv({ cls: 'buba-base-page-discussion' }));
    const body = doc.createDiv({ cls: 'buba-base-page-tab-body' });
    body.dataset.tab = current;
    if (current === 'content') {
      this.#closeTab();
      this.#body(body, later);
    } else {
      const tab = layout.tabs.find((x): x is BaseTab => x.id === current && x.kind === 'base');
      if (tab) this.#baseTab(body, tab, held, wasText);
    }
  }

  /** The second step of a first draw, while it waits for the frame of the first; its cancel. */
  #rest: (() => void) | null = null;

  /** Values only (the row changed): heading and property values drawn again, the structure kept. */
  #refreshValues(): void {
    this.#heldRefresh = this.#pressed;
    if (this.#pressed) return;
    // Autosave and its timestamp both invalidate the row. Emptying a tall relation or file field, even
    // briefly, can clamp scrollTop at the bottom of the phone page. While typing below all properties,
    // leave them intact. Scrolling back or leaving the editor paints the latest values from the store.
    this.#valuesAboveEditor = false;
    if (Platform.isPhone && this.#text?.has(this.root.doc.activeElement)) {
      const body = this.#text.el;
      const main = body?.closest<HTMLElement>('.buba-base-page-main');
      if (body && main && body.getBoundingClientRect().top <= main.getBoundingClientRect().top) {
        this.#valuesAboveEditor = true;
        return;
      }
    }
    this.#milestoneTasks?.refresh();
    const blockers = this.root.querySelector<HTMLElement>('.buba-base-page-blockers');
    if (blockers) this.#showBlockers(blockers);
    for (const val of this.root.querySelectorAll<HTMLElement>('[data-prop]')) {
      if (val.hasClass('is-editing') || val.querySelector('.is-editing')) continue;
      // A tab's view of another base, or a base embedded in the page's text, draws its own rows: its cells and
      // column heads are not this page's values (review 6, T2; a column head showed the page's status).
      if (val.closest('.buba-base-page-tab-view, .bases-view')) continue;
      this.#value(val, val.dataset.prop!);
    }
    this.#iconRow(this.root.querySelector<HTMLElement>('.buba-base-page-icon'));
    // A changed value may have moved the row in a sorted view: the ends follow.
    this.#paintSteps();
    const title = this.#displayTitle();
    const input = this.#titleEl;
    if (input && activeDocument.activeElement !== input && input.value !== title) {
      input.value = title;
      this.#fit.request();
    }
  }

  #hasMilestones(): boolean {
    return (
      !!this.#milestoneTasks || this.db.store.fields(this.db.baseId).some((field) => !!milestoneField(field))
    );
  }

  #bar(bar: HTMLElement): void {
    this.#talkButton = null;
    // ← → back to the row the window showed before a related one was opened in it, and forward again — shown once
    //                                                                     
    //                                                                                                                 
    // name after them; «up» and «down» at the right, before the window's icons; the cross last.
    const history = this.#opts.history;
    const can = history?.can();
    if (!Platform.isPhone && history && can) {
      const box = bar.createDiv({ cls: 'buba-base-page-steps mod-history' });
      const one = (dir: -1 | 1, icon: string, label: string, on: boolean): void => {
        const b = this.#button(box, icon, label);
        b.toggleClass('is-disabled', !on);
        b.addEventListener('click', () => history.go(dir));
      };
      one(-1, 'arrow-left', t('pageBack'), can.back);
      one(1, 'arrow-right', t('pageForward'), can.forward);
    }
    if (Platform.isPhone) {
      bar.addClass('buba-row-phone-bar');
      const back = this.#button(bar, 'chevron-left', t('pageBack'));
      back.addClass('mod-back', 'mod-raised');
      back.addEventListener('click', () => this.#phoneBack());
      this.#syncBackButton();
    }
    const crumb = bar.createDiv({ cls: 'buba-base-page-crumb' });
    if (!Platform.isPhone) {
      const baseFile = this.db.store.baseFile(this.db.baseId);
      if (baseFile) {
        crumb.dataset.bubaOpen = baseFile.path;
        crumb.addClass('is-link');
        crumb.addEventListener('click', () => this.#opts.openHere(baseFile));
      }
      renderIcon(crumb.createSpan({ cls: 'buba-base-page-crumb-icon' }), this.db.baseIcon(), 'database');
    }
    crumb.createSpan({ text: this.db.baseName() });
    if (!Platform.isPhone) bar.createDiv({ cls: 'buba-base-page-bar-gap' });
    //                                                                                                          
    const step = this.#opts.step;
    if (step) {
      const box = bar.createDiv({ cls: 'buba-base-page-steps' });
      const one = (dir: -1 | 1, icon: string, label: string): HTMLElement => {
        const b = this.#button(box, icon, label);
        b.addEventListener('click', () => step.go(dir));
        return b;
      };
      this.#steps = [
        one(-1, 'arrow-up', `${t('pagePrevRow')} (${step.keys.prev})`),
        one(1, 'arrow-down', `${t('pageNextRow')} (${step.keys.next})`),
      ];
      this.#paintSteps();
    }
    // A phone has no place to choose (row-open.ts): its view's rows open as a layer over the list, others as a page.
    if (!Platform.isPhone) this.#modeButton(bar);
    if (this.#threadsHost()) {
      const talk = this.#button(bar, 'message-square', t('pageDiscussions'));
      talk.addClass('mod-discussions');
      this.#talkButton = talk;
      discussionsCount(talk, this.#file.path);
      talk.toggleClass('is-active', !!this.#panel && !this.#panel.isSuspended);
      talk.addEventListener('click', () => this.#toggleDiscussions());
    }
    if (!this.db.structureLocked()) {
      const edit = this.#button(bar, 'layout-template', t('pageCustomize'));
      edit.addClass('mod-customize');
      edit.toggleClass('is-active', this.#editing);
      edit.addEventListener('click', () => this.setEditing(!this.#editing));
    }
    const more = this.#button(bar, 'more-horizontal', t('more'));
    if (Platform.isPhone) more.addClass('mod-raised', 'mod-more');
    more.addEventListener('click', () => this.#moreMenu(more));
    // The window's cross is the last of the row, 12 after the icons, as far from the top as from the right edge
    //                                                                                  
    if (this.#opts.mode === 'center' && this.#opts.history && !this.#opts.layer) {
      const x = this.#button(bar, actionCross, t('pageClose'));
      x.addClass('mod-close');
      x.addEventListener('click', () => this.#opts.close());
    }
  }

  #phonePanel(): DiscussionsPanel | null {
    return Platform.isPhone && this.#panel && !this.#panel.isSuspended ? this.#panel : null;
  }

  /** One Back consumes one level. Keep the actual discussion editors and their pending attachments. */
  dismissPhonePanel(): boolean {
    const panel = this.#phonePanel();
    if (!panel) return false;
    panel.suspend();
    this.#returnFromDiscussions();
    return true;
  }

  #phoneBack(): void {
    if (!this.dismissPhonePanel()) this.#opts.back?.go();
  }

  #syncBackButton(): void {
    const button = this.root.querySelector<HTMLElement>('.buba-row-phone-bar .mod-back');
    if (!button) return;
    const enabled = !!this.#phonePanel() || !!this.#opts.back?.can();
    button.setAttr('aria-disabled', String(!enabled));
    button.tabIndex = enabled ? 0 : -1;
  }

  /** Where rows open, and «Open as a page» from a window or the side. */
  #modeButton(bar: HTMLElement): void {
    const mode = this.#button(bar, OPEN_MODE_LOOK[this.#opts.mode].icon, t('pageOpenIn'));
    mode.addEventListener('click', () => {
      const pop = new Popover(this.app, mode, 'buba-base-menu buba-base-page-choices', 220);
      for (const m of OPEN_MODES) {
        const look = OPEN_MODE_LOOK[m];
        menuRow(pop.el, { icon: look.icon, label: look.label(), checked: m === this.#opts.mode }, () => {
          pop.close();
          if (m === this.#opts.mode) return;
          // The place last chosen is where rows of this base open from links too (base.json `openIn`).
          if (!this.db.structureLocked() && this.#layout.openIn !== m)
            this.save({ ...this.#layout, openIn: m });
          this.#opts.reopen(m, false);
        });
      }
    });
    if (this.#opts.mode !== 'page') {
      const full = this.#button(bar, 'maximize-2', t('openAsPage'));
      full.dataset.bubaOpen = this.#file.path;
      full.addEventListener('click', () => this.#opts.reopen('page', false));
    }
  }

  /** The window's ↑ ↓, when it has them. */
  #steps: HTMLElement[] = [];
  #talkButton: HTMLElement | null = null;

  /** An arrow is faint at an end of the view: nothing before the first row, nothing after the last. */
  #paintSteps(): void {
    const near = this.#opts.step?.near();
    const [up, down] = this.#steps;
    if (!near || !up || !down) return;
    up.toggleClass('is-disabled', !near.prev);
    down.toggleClass('is-disabled', !near.next);
  }

  #button(parent: HTMLElement, icon: ActionIcon, label: string): HTMLElement {
    const b = parent.createDiv({
      cls: 'buba-base-page-btn clickable-icon',
      attr: { 'aria-label': label, role: 'button', tabindex: '0' },
    });
    setActionIcon(b, icon);
    b.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      b.click();
    });
    return b;
  }

  setEditing(on: boolean, immediate = false): void {
    if (on === this.#editing) return;
    if (on && this.db.structureRefused()) return;
    if (on) {
      this.#panel?.suspend();
      this.#barDiscussions(false);
    } else this.#fieldToEdit = null;
    this.#editing = on;
    if (Platform.isPhone) {
      const doc = this.root.ownerDocument;
      const active = doc.activeElement;
      const restoreFocus =
        !on &&
        !immediate &&
        (!active?.isConnected ||
          active === doc.body ||
          this.#editorSheet?.el.contains(active) ||
          active === this.#barButton(t('pageCustomize')) ||
          active === this.#barButton(t('more')));
      this.#draw(true);
      // The phone redraw replaces the toolbar buttons; return to the new visible launcher.
      if (restoreFocus && this.root.isConnected) {
        const customize = this.#barButton(t('pageCustomize'));
        (customize?.offsetWidth ? customize : this.#barButton(t('more')))?.focus({ preventScroll: true });
      }
      return;
    }
    this.root.toggleClass('is-editing', on);
    this.#barButton(t('pageCustomize'))?.toggleClass('is-active', on);
    if (on) {
      this.#clearExitingPanels();
      const panel = this.#desktopEditor();
      this.#placePanel();
      sidePanelMotion(panel, true);
      panel.focus({ preventScroll: true });
    } else {
      this.#closeEditorScope();
      const panel = this.root.querySelector<HTMLElement>(':scope > .buba-base-page-editor:not(.is-exiting)');
      if (panel) {
        // Exiting panels no longer participate in lookups or receive input; a new one can open immediately.
        panel.addClass('is-exiting');
        if (immediate) panel.remove();
        else sidePanelMotion(panel, false, () => panel.remove());
      }
      if (!immediate) this.#barButton(t('pageCustomize'))?.focus({ preventScroll: true });
    }
  }

  #barButton(label: string): HTMLElement | null {
    return (
      [...this.root.querySelectorAll<HTMLElement>('.buba-base-page-bar .buba-base-page-btn')].find(
        (button) => button.getAttribute('aria-label') === label,
      ) ?? null
    );
  }

  #clearExitingPanels(): void {
    for (const panel of this.root.querySelectorAll(':scope > .buba-page-drawer.is-exiting')) panel.remove();
  }

  #closeEditorScope(): void {
    if (this.#editorScope) this.app.keymap.popScope(this.#editorScope);
    this.#editorScope = null;
  }

  #desktopEditor(): HTMLElement {
    const el = this.root.createDiv({
      cls: 'buba-base-page-editor buba-page-drawer',
      attr: { tabindex: '-1' },
    });
    this.#editor(el);
    if (!this.#editorScope) {
      const scope = new Scope(this.app.scope);
      scope.register(null, 'Escape', () => {
        this.setEditing(false);
        return false;
      });
      this.#editorScope = scope;
      this.app.keymap.pushScope(scope);
    }
    return el;
  }

  #moreMenu(anchor: HTMLElement): void {
    const pop = new Popover(this.app, anchor, 'buba-base-menu', 240);
    if (Platform.isPhone) {
      // Container queries fold the secondary actions. Reuse their handlers, including permission checks.
      for (const [cls, icon, label] of [
        ['mod-discussions', 'message-square', t('pageDiscussions')],
        ['mod-customize', 'layout-template', t('pageCustomize')],
      ] as const) {
        const button = anchor.parentElement?.querySelector<HTMLElement>(`.${cls}`);
        if (button && !button.offsetWidth)
          menuRow(pop.el, { icon, label }, () => {
            pop.close();
            button.click();
          });
      }
      const base = this.db.store.baseFile(this.db.baseId);
      if (base)
        menuRow(pop.el, { icon: 'database', label: t('openBase') }, () => {
          pop.close();
          this.#opts.openHere(base);
        });
    }
    const ref = milestoneRowRef(this.db, this.#file);
    const service = milestonesFor(this.db);
    const stage = ref && service ? service.describeMilestone(ref) : { kind: 'none' as const };
    const rowFile = this.#file;
    copyPathRow(pop, this.app, rowFile, () => this.db.rowLink(rowFile));
    menuRow(pop.el, { icon: 'globe', label: t('copyUrl') }, () => {
      pop.close();
      const url = obsidianUrl(this.app.vault.getName(), this.#file.path, this.db.rowNumber(this.#file));
      navigator.clipboard.writeText(url).then(
        () => new Notice(t('linkCopied')),
        (e: unknown) => new Notice(t('copyFailed', { error: String(e) })),
      );
    });
    menuRow(pop.el, { icon: 'file-plus-2', label: t('itemOpenNewTab') }, () => {
      pop.close();
      this.#opts.reopen('page', true);
    });
    menuRow(pop.el, { icon: 'file-text', label: t('openAsNote') }, () => {
      pop.close();
      this.#opts.openAsNote();
    });
    // As in Notion's «…» of a page (audit 31.10): «Duplicate» and «Move to…»; a locked base takes neither.
    if (!this.db.baseLocked() && stage.kind === 'none') {
      menuRow(pop.el, { icon: 'copy', label: t('itemDuplicate') }, () => {
        pop.close();
        void this.#duplicate();
      });
      menuRow(pop.el, { icon: 'folder-input', label: t('moveTo') }, () => {
        pop.close();
        if (this.db.rowRefused()) return;
        // The page follows the row (the rename above).
        moveRowsTo(this.app, this.db.store, [this.#file]);
      });
    }
    if (stage.kind === 'none') {
      rule(pop.el);
      menuRow(pop.el, { icon: 'trash-2', label: t('deleteRow'), danger: true }, () => {
        pop.close();
        // At once, with «Undo» in the notice (row-delete.ts); not in a locked base.
        if (!this.db.rowRefused())
          deleteRows(this.app, this.db.store, [this.#file], () => this.#opts.close());
      });
    } else if (stage.kind === 'ready' && !stage.readonly && !this.db.baseLocked() && service) {
      rule(pop.el);
      milestoneStageActions(pop.el, {
        app: this.app,
        service,
        item: stage.value,
        close: () => pop.close(),
        changed: () => this.#refreshValues(),
        removed: () => this.#opts.close(),
      });
    }
  }

  /** A copy of this row (platform/bases/row-duplicate.ts); the page stays on the original, Ctrl+Z takes it back. */
  async #duplicate(): Promise<void> {
    if (this.db.rowRefused()) return;
    const store = this.db.store;
    try {
      await historyOf(store).batch((step) => duplicateInSourceOrder(store, this.#file, step));
      new Notice(t('rowDuplicated'));
    } catch (e) {
      new Notice(t('duplicateFailed', { error: String(e) }));
    }
  }

  /** The page icon over the title; without one, "Add icon" on hover. */
  #iconRow(el: HTMLElement | null): void {
    if (!el) return;
    el.empty();
    const value = this.db.rowIcon(this.#file);
    const box = el.createDiv({ cls: 'buba-base-page-icon-box' });
    if (!renderIcon(box, value)) {
      box.remove();
      const add = el.createDiv({ cls: 'buba-base-page-addicon' });
      setIcon(add.createSpan(), 'smile-plus');
      add.createSpan({ text: t('addIcon') });
      add.addEventListener('click', () => this.#pickIcon(add));
      return;
    }
    box.addEventListener('click', () => this.#pickIcon(box));
  }

  #pickIcon(anchor: HTMLElement): void {
    openIconPicker(
      this.app,
      anchor,
      this.db.rowIcon(this.#file),
      (v) => void told(this.db.setRowIcon(this.#file, v), 'row icon'),
    );
  }

  #displayTitle(): string {
    const title = this.db.title(this.#file);
    return title.trim() ? title : '';
  }

  #title(doc: HTMLElement): void {
    const title = doc.createEl('textarea', {
      cls: 'buba-base-page-title',
      attr: { placeholder: rowTitlePlaceholder(this.#file), rows: '1', spellcheck: 'false' },
    });
    title.value = this.#displayTitle();
    let initialTitle = this.#opts.focusTitle && !this.#initialFocusDone ? title.value : '';
    title.addEventListener(
      'blur',
      () => {
        initialTitle = '';
      },
      { once: true },
    );
    title.readOnly = this.db.baseLocked(this.db.store.baseIdOf(this.#file.path) ?? this.db.baseId);
    this.#titleEl = title;
    if (Platform.isPhone) phoneTitleTap(title);
    title.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      // Enter goes on to the start of the text, as on a new page (RI-2); what is typed next lands there.
      title.blur();
      this.#text?.focusStart();
    });
    // Save on a normal change, and before a redraw or close can remove the focused textarea.
    let edited = false;
    title.addEventListener('input', () => {
      edited = true;
      this.#fit.flush();
    });
    const commit = () => {
      if (!edited) return;
      edited = false;
      const next = title.value.replace(/[\r\n]+/g, ' ').trim() || initialTitle;
      if (!title.value.trim() && initialTitle) title.value = initialTitle;
      if (next === this.db.title(this.#file)) return;
      const file = this.#file;
      const saved = this.db.write(file, TITLE_PROP, next).catch(() => undefined);
      savingPageTitle.set(file, saved);
      void saved.then(() => {
        if (savingPageTitle.get(file) === saved) savingPageTitle.delete(file);
      });
    };
    this.#commitTitle = commit;
    title.addEventListener('change', commit);
  }

  #showBlockers(line: HTMLElement): void {
    line.empty();
    const blockers = this.db.blockers(this.#file);
    if (blockers.length) {
      const mark = blockedMark(
        line,
        blockers.map((file) => this.db.title(file)),
      );
      mark.createSpan({ cls: 'buba-base-blocked-label', text: tr('roleBlocked') });
    }
  }

  /* 
                                                                                                                     
                                       
   */
  readonly #fit = new OncePerFrame(
    () => this.root.win,
    () => this.#fitTitle(),
  );

  /** The title wraps as a heading does: the box grows with its lines. */
  #fitTitle(): void {
    const el = this.#titleEl;
    if (!el?.isConnected) return;
    if ((el.win as Window & typeof window).CSS?.supports('field-sizing', 'content')) return;
    el.setCssStyles({ height: '' });
    el.setCssStyles({ height: `${el.scrollHeight}px` });
  }

  /** Label of a property: its icon (unless switched off) and its name. */
  #label(parent: HTMLElement, prop: string, cls: string): HTMLElement {
    const label = renderPagePropertyLabel(parent, this.db, prop, cls);
    // The property's own settings (C8): a click on a label in «Properties», a right click on any label. A pinned
    // property's label shares its value's click zone. A read-only ID can open its schema from either place.
    if (!canOpenPropertyPanel(this.db, label)) return label;
    const panel = (e: MouseEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      openPropertyPanel(this.db, label, prop);
    };
    label.addEventListener('contextmenu', panel);
    if (cls === 'buba-base-page-label' || this.db.schema(prop).type === 'uid') {
      label.addClass('is-clickable');
      label.setAttrs({ role: 'button', tabindex: '0', 'aria-haspopup': 'true' });
      label.addEventListener('click', panel);
      label.addEventListener('keydown', (e) => activatePageControl(e, label));
    }
    return label;
  }

  get #pinLabels(): boolean {
    return this.#layout.pinnedLayout !== 'wrap' && this.#layout.labels;
  }

  #heading(doc: HTMLElement, props: string[]): void {
    const row = this.#layout.pinnedLayout !== 'wrap';
    const box = doc.createDiv({ cls: 'buba-base-page-heading ' + (row ? 'is-row' : 'is-wrap') });
    box.toggleClass('has-labels', this.#pinLabels);
    if (row) {
      box.setAttr('data-ignore-swipe', 'true');
      // Chromium may leave a partly visible control clipped on Tab. Reveal an individual label
      // within its field, or the whole ordinary field, without scrolling the page on a tap.
      box.addEventListener('focusin', (event) => {
        const target = event.target;
        if (!isA(target, Element) || !target.matches(':focus-visible') || target.hasClass('buba-base-input'))
          return;
        const control = target.closest('.buba-pinned-individual, .buba-base-page-hprop');
        if (!control) return;
        const view = box.getBoundingClientRect();
        const item = control.getBoundingClientRect();
        const inset = parseFloat(box.win.getComputedStyle(box).scrollPaddingInlineStart) || 0;
        const offset = revealOffset(item.left, item.right, view.left + inset, view.right - inset);
        if (offset) box.scrollLeft += offset;
      });
    }
    for (const prop of props) {
      const item = box.createDiv({ cls: 'buba-base-page-hprop' });
      if (this.#pinLabels) this.#label(item, prop, 'buba-base-page-hlabel');
      if (canOpenPropertyPanel(this.db, item))
        item.addEventListener('contextmenu', (e) => {
          const pill = isA(e.target, Element)
            ? e.target.closest<HTMLElement>('.buba-pinned-individual')
            : null;
          if (this.#pinLabels && !pill) return;
          e.preventDefault();
          openPropertyPanel(this.db, pill ?? item, prop);
        });
      const schema = this.db.schema(prop);
      const val = createPinnedPropertyValue(item, this.db, prop, this.#layout);
      this.#value(val, prop);
      this.#editable(val, prop, item);
      if (['text', 'files', 'formula', 'rollup'].includes(schema.type)) this.#pinPreview(val, prop, schema);
    }
    if (row && props.length) {
      const update = (): void => {
        // Scroll extents are rounded to CSS pixels while the offset can be fractional at the end.
        const end = box.scrollWidth - box.clientWidth;
        const offset = box.matches(':dir(rtl)') ? -box.scrollLeft : box.scrollLeft;
        box.toggleClass('has-hidden-start', end > 1 && offset > 1);
        box.toggleClass('has-hidden-end', end > 1 && end - offset > 1);
      };
      box.addEventListener('scroll', update, { passive: true });
      // Editing a value or loading a font can resize a field while the scrollport stays the same.
      const size = new ResizeObserver(update);
      size.observe(box);
      for (const field of box.children) size.observe(field);
      this.#stopPinEdges = () => {
        box.removeEventListener('scroll', update);
        size.disconnect();
      };
    }
  }

  /** Locked attachments and text keep a keyboard path to the complete value. Install once, not on refresh. */
  #pinPreview(val: HTMLElement, prop: string, schema: FieldSchema): void {
    const computed = schema.type === 'formula' || schema.type === 'rollup';
    const locked = computed ? this.db.structureLocked() : !val.hasClass('is-editable');
    if (!val.hasClass('is-editable'))
      val.addEventListener('keydown', (event) => activatePageControl(event, val));
    if (schema.type === 'files') {
      if (locked)
        val.addEventListener('click', () => {
          if (val.querySelector('.buba-base-page-files'))
            openFilesPanel(this.db, val, this.#file, prop, () => {}, true);
        });
      return;
    }
    if (!Platform.isPhone && (computed || !locked)) return;
    // Inspect clipped text before opening the keyboard. Links retain their own tap.
    val.addEventListener('click', (event) => {
      const text = computed ? val.firstElementChild : val.querySelector('.buba-base-text');
      if (
        !text ||
        text.hasClass('buba-base-empty') ||
        text.hasClass('buba-base-address-summary') ||
        text.querySelector('[data-buba-open], [role="link"], a[href]')
      )
        return;
      const content = pinText(text);
      if (!content) return;
      const clipped = (el: Element) => el.scrollWidth > el.clientWidth;
      if (
        !locked &&
        !clipped(text) &&
        !/[\r\n]/.test(content) &&
        !Array.from(text.querySelectorAll('.buba-chip__label')).some(clipped)
      )
        return;
      event.stopPropagation();
      const pop = new Popover(this.app, val, 'buba-base-menu buba-base-pin-preview', 320);
      pop.backTo = val;
      const name = this.db.displayName(prop);
      pop.el.setAttrs({ role: 'dialog', 'aria-label': name });
      sectionTitle(pop.el, name);
      const preview = pop.el.createDiv({ cls: 'buba-base-pin-content', text: content });
      if (!locked)
        menuRow(pop.el, { icon: 'pencil', label: t('editProperty') }, (pencil) => {
          if (schema.type !== 'text') {
            pop.close(false);
            this.#openProperty(val, prop);
            return;
          }
          if (pencil.inert) return;
          if (!val.isConnected || this.db.schema(prop).type !== 'text') return pop.close();
          const file = this.#file;
          pencil.inert = true;
          editValue(this.db, preview, file, prop, () => {
            pop.onClose = undefined;
            if (!val.isConnected || this.#file !== file) return pop.close();
            this.#value(val, prop);
            if (pop.isClosed) return;
            const saved = val.querySelector('.buba-base-text');
            if (!saved) return pop.close();
            const refocus = preview.contains(preview.ownerDocument.activeElement);
            preview.setText(pinText(saved));
            pencil.inert = false;
            if (refocus) pencil.focus({ preventScroll: true });
          });
          const input = preview.querySelector<HTMLElement>('.buba-base-input');
          input?.setAttr('aria-label', name);
          // Swiping a sheet away can remove its focused textarea without a native blur.
          if (input) pop.onClose = () => input.dispatchEvent(new Event('blur'));
        });
      pop.reposition();
    });
  }

  //                                                                                                           
  // property is pinned and unpinned in «Customize page» on the right, as in Notion.

  /**
   * The block «Properties» (D3): the properties not pinned, under a header that collapses and expands it for every
   * page of the base (`propsCollapsed` in base.json), with the motion of Buba's folders.
   */
  #propsBlock(doc: HTMLElement, groups: ReturnType<typeof placeProps>['groups']): void {
    const block = doc.createDiv({ cls: 'buba-base-page-propsblock' });
    const collapsed = this.#localPropsCollapsed ?? this.#layout.propsCollapsed;
    const count = groups.reduce((n, g) => n + g.props.length, 0);
    const { head, arrow } = pageFoldHead(block, collapsed, t('pageProperties'), count);
    const body = block.createDiv({ cls: 'buba-base-page-props' });
    const flip = (): void => {
      this.#anchorFold('.buba-base-page-props-head');
      const next = !collapsed;
      const save = (): void => {
        if (!this.db.structureLocked()) this.save({ ...this.#layout, propsCollapsed: next });
        else {
          this.#localPropsCollapsed = next;
          this.#draw(true);
        }
      };
      if (next) {
        arrow.addClass('is-collapsed');
        collapseMotion(body, save);
      } else {
        this.#expandProps = true;
        save();
      }
    };
    head.addEventListener('click', flip);
    head.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      flip();
    });
    if (collapsed) {
      body.remove();
      return;
    }
    this.#groups(body, groups);
    if (this.#expandProps) {
      this.#expandProps = false;
      expandMotion(body);
    }
  }

  /** The block «Properties» was just expanded: the next draw grows it from zero. */
  #expandProps = false;
  #localPropsCollapsed: boolean | undefined;
  readonly #localGroupFolds = new Map<string, boolean>();

  #anchorFold(selector: string): void {
    this.#foldAnchor = { selector, restoreScroll: keepScroll(this.root, selector) };
  }

  /** A failed placement retains the existing field's key; the next click only retries the layout write. */
  readonly #groupProperties = new Map<string, { fieldId: string; prop: string; saving: boolean }>();

  #propertyAction(groupId: string | null): PagePropertyAction {
    const pending = groupId === null ? undefined : this.#groupProperties.get(groupId);
    const retry = pending && !pending.saving;
    return {
      label: retry
        ? t('pageRetryPropertyPlacement', { name: this.db.displayName(pending.prop) })
        : t('pageAddProperty'),
      icon: retry ? 'rotate-ccw' : 'plus',
      open: (anchor) => {
        if (!this.#editing || !anchor.isConnected || this.db.structureRefused()) return;
        if (groupId !== null) {
          if (!this.#layout.groups.some((g) => g.id === groupId)) return;
          const existing = this.#groupProperties.get(groupId);
          if (existing) {
            if (existing.saving) return;
            const field = this.db.store.fieldById(this.db.baseId, existing.fieldId);
            if (field && !field.archived) this.#placeNewProperty(field.prop, groupId);
            else {
              this.#groupProperties.delete(groupId);
              this.#draw(true);
              this.#focusPropertyAction(groupId);
            }
            return;
          }
        }
        openNewProperty(
          {
            db: this.db,
            editFieldLater: (prop) => {
              if (groupId === null) this.#editFieldLater(prop, groupId);
              else this.#placeNewProperty(prop, groupId);
            },
          },
          anchor,
          groupId === null ? 'page' : 'group',
        );
      },
    };
  }

  #placeNewProperty(prop: string, groupId: string): void {
    const failed = t('pageGroupPropertyFailed', { name: this.db.displayName(prop) });
    const current = this.#layout;
    if (!current.groups.some((g) => g.id === groupId)) {
      this.#groupProperties.delete(groupId);
      new Notice(failed);
      this.#focusPropertyAction(null);
      return;
    }
    const fieldId = this.db.schema(prop).id;
    this.#groupProperties.set(groupId, { fieldId, prop, saving: true });
    const retry = () => {
      this.#groupProperties.set(groupId, { fieldId, prop, saving: false });
      this.#draw(true);
      this.#focusPropertyAction(groupId);
    };
    const next = setPlace(current, prop, { kind: 'group', id: groupId });
    this.save(
      next,
      failed,
      () => {
        const stored = this.db.pageLayout();
        const place = placeOf(stored, prop);
        if (place.kind !== 'group' || place.id !== groupId) {
          if (this.#layout === next) this.#layout = stored;
          new Notice(failed);
          retry();
          return;
        }
        this.#groupProperties.delete(groupId);
        this.#editFieldLater(prop, groupId);
      },
      retry,
    );
  }

  #propertyActionRoot(): HTMLElement | null {
    if (!this.#editing) return null;
    return Platform.isPhone
      ? (this.#editorSheet?.el ?? null)
      : this.root.querySelector<HTMLElement>(':scope > .buba-base-page-editor:not(.is-exiting)');
  }

  #addPropertyAnchor(groupId: string | null): HTMLElement | undefined {
    return [
      ...(this.#propertyActionRoot()?.querySelectorAll<HTMLElement>('[data-page-add-group]') ?? []),
    ].find((el) => el.dataset.pageAddGroup === (groupId ?? ''));
  }

  #focusPropertyAction(groupId: string | null): void {
    const doc = this.root.ownerDocument;
    const focus = doc.activeElement;
    // Closing a picker whose trigger was redrawn parks focus on the phone sheet itself.
    // Restore the group's action in that case, but leave any newly focused control alone.
    if (!focus || !focus.isConnected || focus === doc.body || focus === this.#editorSheet?.el)
      this.#addPropertyAnchor(groupId)?.focus({ preventScroll: true });
  }

  /** Open the new property's settings from the editor once it has reached its group. */
  #fieldToEdit: { prop: string; groupId: string | null } | null = null;

  #editFieldLater(prop: string, groupId: string | null): void {
    if (!this.#editing) return;
    this.#fieldToEdit = { prop, groupId };
    window.setTimeout(() => this.#openPendingField(), 400);
    // Not drawn by then (a slow disk): at «+ Add a property», so the settings never get lost.
    window.setTimeout(() => this.#openPendingField(true), 2_000);
  }

  #openPendingField(last = false): void {
    const field = this.#fieldToEdit;
    if (!field || !this.root.isConnected) return;
    const { prop, groupId } = field;
    const search = this.#propertyActionRoot();
    const row = [...(search?.querySelectorAll<HTMLElement>('[data-place-prop]') ?? [])].find(
      (el) => el.dataset.placeProp === prop,
    );
    const returnTo = this.#addPropertyAnchor(groupId);
    const anchor = row ?? (last ? returnTo : null);
    if (!anchor && !last) return;
    this.#fieldToEdit = null;
    if (!anchor) return;
    returnTo?.focus({ preventScroll: true });
    openPropertyPanel(this.db, anchor, prop, { focusName: true });
  }

  /**
   * The groups of «Properties»: a group without a name first (no header), then the person's groups, collapsible.
   * A property shows its handle ⋮⋮ on hover: dragged, it takes a new place within its group, on every page.
   */
  #groups(el: HTMLElement, groups: ReturnType<typeof placeProps>['groups']): void {
    const writable = !this.db.structureLocked();
    for (const { group, props } of groups) {
      const box = el.createDiv({ cls: 'buba-base-page-group' });
      if (group) {
        const collapsed = this.#localGroupFolds.get(group.id) ?? group.collapsed === true;
        const { head } = pageFoldHead(box, collapsed, group.name || t('pageNoGroup'));
        head.setAttribute('data-group', group.id);
        const flip = (): void => {
          this.#anchorFold(`.buba-base-page-group-head[data-group="${group.id}"]`);
          if (!this.db.structureLocked())
            this.save(editGroup(this.#layout, group.id, { collapsed: !collapsed }));
          else {
            this.#localGroupFolds.set(group.id, !collapsed);
            this.#draw(true);
          }
        };
        head.addEventListener('click', flip);
        head.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          flip();
        });
        if (collapsed) continue;
      }
      const list = box.createDiv({ cls: 'buba-base-page-proplist' });
      for (const prop of props) {
        const row = list.createDiv({ cls: 'buba-base-page-prop' });
        if (!Platform.isMobile && writable)
          setIcon(
            row.createSpan({ cls: 'buba-base-page-grip', attr: { 'aria-label': t('dragToMove') } }),
            'grip-vertical',
          );
        this.#label(row, prop, 'buba-base-page-label');
        const val = row.createDiv({ cls: 'buba-base-page-value' });
        val.dataset.prop = prop;
        this.#value(val, prop);
        this.#editable(val, prop);
      }
      if (Platform.isMobile || props.length < 2 || !writable) continue;
      makeSortable(list, {
        item: '.buba-base-page-prop',
        handle: '.buba-base-page-grip',
        onDrop: (from, to) => {
          if (!group) return this.save(reorderFree(this.#layout, props, from, to));
          const stored = this.#layout.groups.find((g) => g.id === group.id)?.props ?? [];
          const a = stored.indexOf(props[from]!);
          const b = stored.indexOf(props[to]!);
          if (a >= 0 && b >= 0) this.save(reorderPlace(this.#layout, { kind: 'group', id: group.id }, a, b));
        },
      });
    }
  }

  /** A value as the page shows it: files as a grid of thumbnails, anything else as in a view. */
  #value(val: HTMLElement, prop: string): void {
    const s = this.db.schema(prop);
    const pinned = val.hasClass('buba-base-page-hvalue');
    const openValue = (anchor: HTMLElement, revealPath?: string) =>
      this.#openProperty(val, prop, anchor, revealPath);
    if (s.type === 'files') this.#files(val, prop);
    else if (!(
      pinned &&
      (this.#lockedPeople(val, prop, s) ||
        renderPinnedValue(
          this.db,
          val,
          this.#file,
          prop,
          openValue,
          this.#pinLabels,
          this.#layout.pinnedTagDisplay === 'individual',
        ))
    )) {
      const peopleStack = pinned && !!s.people && textValues(this.db.raw(this.#file, prop)).length > 1;
      if (
        !renderValue(this.db, val, this.#file, prop, {
          page: true,
          card: peopleStack,
          openRelation: openValue,
          openValue,
        })
      )
        val.createSpan({
          cls: 'buba-base-empty',
          text: !pinned || this.#pinLabels ? t('empty') : this.db.displayName(prop),
        });
    }
    if (pinned) {
      this.#pinHint(val, prop, s);
      if (
        (s.type === 'text' || s.type === 'files') &&
        this.db.baseLocked(this.db.store.baseIdOf(this.#file.path) ?? this.db.baseId)
      ) {
        if (val.querySelector('.buba-base-text, .buba-base-page-files'))
          val.setAttrs({ role: 'button', tabindex: '0', 'aria-haspopup': 'dialog' });
        else {
          val.removeAttribute('role');
          val.removeAttribute('tabindex');
          val.removeAttribute('aria-haspopup');
        }
      }
    }
    if (s.type === 'checkbox' || (s.type === 'status' && s.display === 'checkbox')) {
      const checkbox = val.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (checkbox)
        checkbox.disabled = this.db.baseLocked(this.db.store.baseIdOf(this.#file.path) ?? this.db.baseId);
    }
    if (val.hasClass('is-editable')) this.#valueRole(val, prop, s);
  }

  /** A locked people field opens the shared read-only list. The regular cell supplies an editor even
   * when no callback is passed, which would make the counter request a write on a locked row. */
  #lockedPeople(val: HTMLElement, prop: string, schema: FieldSchema): boolean {
    if (
      !schema.people ||
      (schema.type !== 'select' && schema.type !== 'multi') ||
      !this.db.baseLocked(this.db.store.baseIdOf(this.#file.path) ?? this.db.baseId)
    )
      return false;
    const people = textValues(this.db.raw(this.#file, prop));
    const first = people[0];
    if (first === undefined) return false;
    const color = (name: string) => this.db.optionColor(prop, name);
    const kind = (name: string) => this.db.personKind(name);
    val.empty();
    renderPeople(val, people, color, people.length === 1, kind);
    const trigger = val.querySelector<HTMLElement>('.buba-base-people')!;
    // Multiple avatars already have this trigger. The lone name may also be truncated.
    if (people.length === 1)
      valueListTrigger(trigger, () => [
        {
          label: first,
          mark: (row) => void avatar(row, first, color(first), kind(first), 'option'),
        },
      ]);
    trigger.setAttr('aria-label', this.db.displayName(prop) + ': ' + people.join(', '));
    return true;
  }

  /** Obsidian reads the closest aria-label on hover. Keep each value's name current even after an in-place edit. */
  #pinHint(val: HTMLElement, prop: string, schema: FieldSchema): void {
    const name = this.db.displayName(prop);
    const chip = val.parentElement!;
    val.setCssStyles({ width: '' });
    const summary = val.querySelector('.buba-pinned-individual')
      ? name
      : val.querySelector('.buba-pinned-value')?.getAttribute('aria-label');
    const empty = val.querySelector('.buba-base-empty');
    const mark = val.querySelector<HTMLElement>(
      '.buba-base-status, .buba-base-priority, .buba-base-date-value',
    );
    const value = empty
      ? ''
      : schema.type === 'url' || schema.people
        ? textValues(this.db.raw(this.#file, prop)).join(', ')
        : schema.type === 'files'
          ? Array.from(val.querySelectorAll('.buba-base-page-file'), (el) =>
              el.getAttribute('aria-label'),
            ).join(', ')
          : mark?.getAttribute('aria-label') ||
            (schema.type === 'rollup' ? pinText(val.firstElementChild).trim() : val.textContent?.trim());
    const hint = summary || (value ? name + ': ' + value : name);
    if (val.hasClass('is-readonly')) this.#readOnlyRole(val, computedPropertyHint(this.db, schema));
    chip.setAttr('aria-label', hint);
    val.setAttr('aria-label', hint);
    mark?.setAttr('aria-label', hint);
    // The pinned label already includes the date and its state. Do not announce them a second time.
    if (schema.type === 'date') val.removeAttribute('aria-description');
    val.querySelector<HTMLInputElement>('input[type="checkbox"]')?.setAttr('aria-label', hint);
    for (const el of val.querySelectorAll<HTMLElement>(
      '.buba-base-page-file, .buba-base-url, .buba-base-link-chip, .buba-base-avatar',
    ))
      el.setAttr(
        'aria-label',
        name + ': ' + (el.getAttribute('aria-label') || el.getAttribute('href') || el.textContent),
      );
  }

  /** A milestone owner may acquire or lose its own preview button between draws. */
  #readOnlyRole(val: HTMLElement, hint: string): void {
    if (val.querySelector('.buba-pinned-value[role="button"]')) {
      val.removeAttribute('title');
      val.removeAttribute('aria-description');
      val.removeAttribute('tabindex');
    } else val.setAttrs({ title: hint, 'aria-description': hint, tabindex: '0' });
  }

  /** A click on `zone` (the value itself when not given) edits the value in `val`. */
  #editable(val: HTMLElement, prop: string, zone: HTMLElement = val): void {
    const schema = this.db.schema(prop);
    const { type } = schema;
    const computedEditor = type === 'formula' || type === 'rollup';
    if (
      (READ_ONLY_TYPES.includes(type) && !computedEditor) ||
      milestoneOwnerField(this.db, this.#file, schema)
    ) {
      val.addClass('is-readonly');
      const hint = computedPropertyHint(this.db, schema);
      this.#readOnlyRole(val, hint);
      val.addEventListener('keydown', (event) => {
        if (event.target !== val || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        event.stopPropagation();
        new Notice(hint);
      });
      return;
    }
    if (
      !computedEditor &&
      type !== 'relation' &&
      this.db.baseLocked(this.db.store.baseIdOf(this.#file.path) ?? this.db.baseId)
    )
      return;
    val.addClass('is-editable');
    zone.addClass('is-editable');
    // A click on unused space opens the field. Its controls keep their own activation and focus target.
    zone.addEventListener('click', (event) => {
      const control = isA(event.target, Element)
        ? event.target.closest(
            'button, a[href], input, textarea, select, [role="button"], [role="link"], [data-buba-open]',
          )
        : null;
      // The status control rejects a pointer that went down beside its checkbox: edit the status in that case.
      const missedCheck =
        type === 'status' && control?.matches('input[type="checkbox"]') && event.defaultPrevented;
      if (control && control !== val && zone.contains(control) && !missedCheck) return;
      this.#openProperty(val, prop);
    });
    this.#valueRole(val, prop, schema);
    val.addEventListener('keydown', (event) => activatePageControl(event, val));
  }

  /** Refresh semantics after each draw: an ordinary text value can become a live row link and back. */
  #valueRole(val: HTMLElement, prop: string, schema: FieldSchema): void {
    const { type } = schema;
    const hasControls =
      !!val.querySelector('button, [role="button"], [role="link"], [data-buba-open]') ||
      type === 'relation' ||
      type === 'url' ||
      type === 'email' ||
      type === 'phone' ||
      type === 'files' ||
      type === 'checkbox' ||
      (type === 'status' && schema.display === 'checkbox');
    val.setAttrs({
      role: hasControls ? 'group' : 'button',
      tabindex: val.querySelector('.buba-pinned-value[role="button"]') ? '-1' : '0',
      'aria-keyshortcuts': 'Enter Space',
    });
    if (!val.hasClass('buba-base-page-hvalue'))
      val.setAttr(
        'aria-label',
        hasControls ? `${t('editProperty')}: ${this.db.displayName(prop)}` : this.db.displayName(prop),
      );
    if (Platform.isPhone && (type === 'url' || type === 'email' || type === 'phone') && !schema.many)
      this.#phoneAddress(val, prop, schema);
  }

  /** A long address fills the value column. Its tap must offer editing as well as navigation. */
  #phoneAddress(val: HTMLElement, prop: string, schema: FieldSchema): void {
    const link = val.querySelector<HTMLAnchorElement>(':scope > a.buba-base-url[href]');
    const href = link?.getAttribute('href');
    if (!link || !href || link.hasAttribute('aria-haspopup')) return;
    link.setAttrs({ role: 'button', 'aria-haspopup': 'dialog' });
    link.addEventListener('keydown', (event) => activatePageControl(event, link));
    link.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const file = this.#file;
      const pop = new Popover(this.app, link, 'buba-base-menu buba-page-address-menu');
      pop.backTo = link;
      pop.el.setAttrs({ role: 'dialog', 'aria-modal': 'true', 'aria-label': this.db.displayName(prop) });
      menuRow(pop.el, { icon: 'external-link', label: t('openContactLink'), href }, () => pop.close());
      menuRow(
        pop.el,
        { icon: 'pencil', label: t(schema.type === 'phone' ? 'editPhoneNumber' : 'editAddress') },
        () => {
          pop.close(false);
          const current = this.db.schema(prop);
          if (
            !val.isConnected ||
            this.#file !== file ||
            current.id !== schema.id ||
            current.type !== schema.type ||
            current.many
          )
            return;
          if (this.db.baseLocked(this.db.store.baseIdOf(file.path) ?? this.db.baseId)) return;
          this.#openProperty(val, prop);
        },
      );
    });
  }

  #openProperty(val: HTMLElement, prop: string, anchor = val, revealPath?: string): void {
    if (val.hasClass('is-editing')) return;
    const file = this.#file;
    const schema = this.db.schema(prop);
    if (schema.type === 'checkbox') {
      if (!this.db.rowRefused()) val.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
      return;
    }
    if (schema.type === 'files') {
      if (val.hasClass('can-add-file')) pickAndUpload(this.db, file, prop);
      else openFilesPanel(this.db, val, file, prop, () => {});
      return;
    }
    const doc = val.ownerDocument;
    const redraw = () => this.#value(val, prop);
    const control = '[tabindex="0"], button';
    const done = () => {
      window.setTimeout(() => {
        if (!val.isConnected || this.#file !== file) return;
        const focused = doc.activeElement;
        const at = Array.from(val.querySelectorAll<HTMLElement>(control)).indexOf(focused as HTMLElement);
        const refocus = val.contains(focused);
        redraw();
        if (refocus) {
          const next = val.querySelectorAll<HTMLElement>(control);
          (next[at] ?? next[0] ?? val).focus({ preventScroll: true });
        }
      }, 120);
    };
    if (schema.type === 'relation' && !milestoneField(schema) && !milestoneOwnerField(this.db, file, schema))
      openRelationPicker(this.db, anchor, file, prop, done, undefined, revealPath);
    else {
      const typing =
        val.hasClass('buba-base-page-hvalue') &&
        ['text', 'number', 'url', 'email', 'phone'].includes(schema.type);
      if (typing) {
        // Hold the inline size before the value disappears. A native input has a much wider intrinsic size.
        val.style.width = val.getBoundingClientRect().width + 'px';
        val.parentElement!.removeAttribute('aria-label');
        val.setAttr('aria-label', this.db.displayName(prop));
      }
      editValue(this.db, anchor, file, prop, done, redraw);
      if (typing)
        val.querySelector('.buba-base-input')?.setAttribute('aria-label', this.db.displayName(prop));
    }
  }

  /** Files of a "Files" field: thumbnails to open, a cross to remove, "+" and a drop to add. */
  #files(val: HTMLElement, prop: string): void {
    val.empty();
    const files = filesOf(this.db, this.#file, prop);
    const locked = this.db.baseLocked(this.db.store.baseIdOf(this.#file.path) ?? this.db.baseId);
    val.toggleClass('can-add-file', !locked && !files.length);
    val.parentElement?.toggleClass('is-files', files.length > 0 && val.hasClass('buba-base-page-value'));
    if (!Platform.isMobile && !locked && !val.dataset.drop) {
      makeDropTarget(
        val.closest<HTMLElement>('.buba-base-page-hprop') ?? val,
        this.db,
        () => this.#file,
        prop,
      );
      val.dataset.drop = '1';
    }
    if (!files.length) {
      const label = locked ? val : val.createSpan({ cls: 'buba-base-page-file-prompt' });
      label.createSpan({
        cls: 'buba-base-empty',
        text:
          !this.#pinLabels && val.hasClass('buba-base-page-hvalue') ? this.db.displayName(prop) : t('empty'),
      });
      if (!locked) {
        const hint = label.createSpan({ cls: 'buba-base-page-upload-hint', attr: { 'aria-hidden': 'true' } });
        setIcon(hint.createSpan({ cls: 'buba-base-page-upload-icon' }), 'plus');
        hint.createSpan({ text: t('pageAddFile') });
        val.setAttr('aria-description', t('pageAddFile'));
      }
      return;
    }
    val.removeAttribute('aria-description');
    //                                                                                               
    if (val.hasClass('buba-base-page-hvalue')) {
      const strip = val.createDiv({ cls: 'buba-base-page-files mod-strip' });
      for (const f of files.slice(0, PINNED_FILES))
        renderThumb(this.app, strip, f, 'buba-base-page-file mod-small');
      if (files.length > PINNED_FILES)
        renderChip(strip, {
          cls: 'buba-base-pill buba-base-page-files-more',
          label: `+${files.length - PINNED_FILES}`,
        });
      return;
    }
    const grid = val.createDiv({ cls: 'buba-base-page-files' });
    // In the window in the center, a file the viewer does not take opens in a tab after the window closes.
    const leave = this.#opts.mode === 'center' ? () => this.#opts.close() : undefined;
    for (const f of files) {
      const tile = renderThumb(this.app, grid, f, 'buba-base-page-file');
      // Dragged out of Obsidian with Ctrl (page-drop.ts).
      tile.dataset.bubaFile = f.path;
      tile.addEventListener('click', (event) => {
        event.stopPropagation();
        openFile(this.app, f, files, leave);
      });
      if (locked) continue;
      const x = tile.createDiv({
        cls: 'buba-base-page-file-remove clickable-icon',
        attr: { 'aria-label': t('pageRemoveFile') },
      });
      setCrossIcon(x);
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        void removeFile(this.db, this.#file, prop, f);
      });
    }
    if (locked) return;
    const add = grid.createEl('button', {
      cls: 'buba-base-page-file-add',
      attr: { type: 'button', 'aria-label': t('pageAddFiles') },
    });
    setIcon(add, 'plus');
    add.addEventListener('click', () => pickAndUpload(this.db, this.#file, prop));
  }

  #discussion(el: HTMLElement): void {
    const host = this.#threadsHost();
    if (!host) {
      sectionTitle(el, t('pageComments'));
      el.createDiv({ cls: 'buba-base-pop-hint', text: t('commentsUnavailable') });
      return;
    }
    //                                                                                   
    //                                                                                
    const timeline = this.#layout.history ? rowTimeline(this.db, () => this.#file) : null;
    this.#commentsOff = renderPageThreads(el.createDiv(), host, this.#threads, {
      title: t('pageComments'),
      openAll: () => this.#toggleDiscussions(),
      ...(timeline ? { timeline: timeline } : {}),
    });
  }

  /** The row's comments for the shared threads view; `null` when the journals did not open. */
  #threadsHost(): ThreadsHost | null {
    const storage = rowComments();
    const plugin = commentsPlugin();
    if (!storage || !plugin) return null;
    return {
      plugin,
      storage,
      path: () => this.#file.path,
      quoteText: () => this.#text?.quoteText() ?? null,
      revealQuote: (quote) => {
        this.#panel?.close();
        const content = this.#layout.tabs.find((tab) => tab.kind === 'content');
        if (content && this.#currentTab() !== content.id) {
          openTabs.set(this.db.baseId, content.id);
          this.#draw(true);
        }
        this.root.win.requestAnimationFrame(() => this.#text?.revealQuote(quote));
      },
      deferAttachments: true,
      attach: async (files) => (await saveToRowFolder(this.db, this.#file, files)).map((f) => f.path),
      openFile: (path) => {
        const f = this.app.vault.getFileByPath(path);
        // The window in the center closes first; a full page is the tab the file opens in.
        const leave = this.#opts.mode === 'center' ? () => this.#opts.close() : undefined;
        if (f) openAttachment(this.app, f, false, leave);
      },
    };
  }

  /** The panel starts under the page bar: the bar's buttons and the window's cross stay in reach. */
  #placePanel(): void {
    // Reading the bar forces layout after the page was built. Only an open drawer uses its height.
    const panel = this.#panel;
    if ((!panel || panel.isSuspended) && (!this.#editing || Platform.isPhone)) return;
    const bar = this.root.querySelector<HTMLElement>(':scope > .buba-base-page-bar');
    const height = bar?.offsetHeight ?? 0;
    this.root.setCssProps({ '--buba-page-panel-top': `${height + 8}px` });
    // The phone discussion keeps its existing full-screen geometry.
    if (Platform.isPhone) panel?.el.setCssStyles({ top: `${height}px` });
  }

  /* 
                                                                                                                    
                                                                                
   */
  #threadOver(
    at: HTMLElement | DOMRect | null,
    opts: { quote?: string; focus?: string; threads?: string[] },
  ): void {
    const host = this.#threadsHost();
    if (!host) return;
    openThreadOver(this.app, at ?? this.root, host, this.#threads, opts);
  }

  #toggleDiscussions(): void {
    if (!this.#panel || this.#panel.isSuspended) this.openDiscussions();
    else if (!this.dismissPhonePanel()) this.#panel.close();
  }

  #returnFromDiscussions(): void {
    this.#barDiscussions(false);
    const trigger =
      Platform.isPhone && !this.#talkButton?.offsetWidth
        ? this.root.querySelector<HTMLElement>('.buba-row-phone-bar .mod-more')
        : this.#talkButton;
    trigger?.focus({ preventScroll: true });
  }

  /**
   * «All discussions» of the row (C5) sliding in over the page from the right; with `focus` it shows that
   * thread, with `quote` it starts a thread on a piece of the text. Views call it from a row too.
   */
  openDiscussions(opts: DiscussionsOpts = {}): void {
    const host = this.#threadsHost();
    if (!host) return;
    if (this.#editing) this.setEditing(false, true);
    this.#clearExitingPanels();
    // A layer already receives system Back through RowModal. A tab needs its own step below the panel scope.
    if (Platform.isPhone && !this.#opts.layer && !this.#panelBack) {
      this.#panelBack = new BackStep(this.app, () => this.dismissPhonePanel());
      this.#panelBack.open();
    }
    if (this.#panel) {
      this.#panel.resume();
      this.#placePanel();
      this.#barDiscussions(true);
      if (Object.keys(opts).length) this.#panel.show(opts);
      return;
    }
    if (opts.focus) this.#threads.expanded.add(opts.focus);
    const panel = openDiscussions(this.root, host, this.#threads, {
      ...opts,
      onBack: Platform.isPhone ? () => this.dismissPhonePanel() : undefined,
      onClose: () => {
        if (this.#panel === panel) this.#panel = null;
        if (!panel.isSuspended) this.#returnFromDiscussions();
      },
    });
    this.#panel = panel;
    // A swipe on the composer or its buttons belongs to the control. Keep Obsidian's drawers
    // off this full-screen panel even when the page gesture deliberately yields to a control.
    if (Platform.isPhone) panel.el.dataset.ignoreSwipe = 'true';
    else panel.el.addClass('buba-page-drawer');
    this.#placePanel();
    if (opts.focus) panel.show({ focus: opts.focus, comment: opts.comment });
    this.#barDiscussions(true);
  }

  #barDiscussions(on: boolean): void {
    if (!on) {
      this.#panelBack?.close();
      this.#panelBack = null;
    }
    this.#talkButton?.toggleClass('is-active', on);
    if (Platform.isPhone) this.#syncBackButton();
  }

  /** «Comment» over text selected in the page text (C5): the selection becomes the quote of a new thread. */
  #selectionComment(): void {
    if (!this.#threadsHost()) return;
    this.register(
      commentOnSelection(this.root, '.buba-base-page-body', t('pageCommentOnText'), (quote) =>
        this.#threadOver(selectionRect(this.root.doc), { quote }),
      ),
    );
  }

  // ---------- tabs ----------

  #currentTab(): string {
    const id = openTabs.get(this.db.baseId);
    return this.#layout.tabs.some((x) => x.id === id) ? id! : this.#layout.tabs[0]!.id;
  }

  #tabsStrip(doc: HTMLElement, current: string): void {
    const strip = doc.createDiv({ cls: 'buba-base-page-tabs' });
    for (const tab of this.#layout.tabs) {
      //                                                                                                   
      const el = strip.createDiv({
        cls: 'buba-tab has-icon buba-base-page-tab' + (tab.id === current ? ' is-active' : ''),
      });
      el.setAttrs({
        role: 'button',
        tabindex: '0',
        'data-tab': tab.id,
        'aria-pressed': String(tab.id === current),
      });
      if (tab.kind === 'content') {
        setIcon(el.createSpan({ cls: 'buba-tab-icon buba-base-page-tab-icon' }), 'file-text');
        el.createSpan({ cls: 'buba-tab-text', text: t('pageContent') });
      } else {
        renderIcon(
          el.createSpan({ cls: 'buba-tab-icon buba-base-page-tab-icon' }),
          this.db.store.base(tab.base)?.icon,
          'table-2',
        );
        el.createSpan({ cls: 'buba-tab-text', text: tabName(this.db.store, tab) });
      }
      const context = () => {
        if (
          tab.kind === 'base' &&
          this.#layout.structure === 'tabbed' &&
          tabLinkField(this.db, tab, this.#file)
        ) {
          const file = this.#file;
          const generation = this.#tabGeneration;
          void told(
            openTabLinkMenu(
              this.db,
              file,
              tab,
              el,
              () =>
                this.#file === file &&
                this.#layout.structure === 'tabbed' &&
                this.#tabGeneration === generation,
            ),
            'related tab',
          );
          return true;
        }
        return false;
      };
      if (tab.kind === 'base' && tabLinkField(this.db, tab, this.#file))
        el.setAttr('aria-haspopup', 'dialog');
      el.addEventListener('contextmenu', (event) => {
        if (context()) {
          event.preventDefault();
          event.stopPropagation();
        }
      });
      el.addEventListener('keydown', (event) => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          if (context()) {
            event.preventDefault();
            event.stopPropagation();
          }
        } else activatePageControl(event, el);
      });
      el.addEventListener('click', () => {
        if (tab.id === this.#currentTab()) {
          context();
          return;
        }
        openTabs.set(this.db.baseId, tab.id);
        this.#updateTabs();
      });
    }
    if (this.db.structureLocked()) return;
    const add = strip.createEl('button', {
      cls: 'buba-base-page-tab mod-add clickable-icon',
      attr: { type: 'button', 'aria-label': t('pageAddTab'), 'aria-haspopup': 'true' },
    });
    add.disabled = this.#layout.tabs.length >= TABS_MAX;
    setIcon(add, 'plus');
    add.addEventListener('click', () => this.addTab(add));
  }

  /** "+" beside the tabs or in the panel: relations to this base first, then any base. */
  addTab(anchor: HTMLElement): void {
    if (
      (!this.root.contains(anchor) && !this.#editorSheet?.el.contains(anchor)) ||
      !anchor.isConnected ||
      this.#layout.tabs.length >= TABS_MAX ||
      this.db.structureRefused()
    )
      return;
    this.#tabChooser?.close();
    this.#tabChooser = openAddTab(
      this.app,
      this.db,
      anchor,
      () => this.#layout.tabs,
      (tab) => {
        if (!anchor.isConnected || this.db.structureRefused()) return;
        const next = addPageTab(this.#layout, tab);
        if (next === this.#layout) return;
        openTabs.set(this.db.baseId, tab.id);
        this.save(next);
      },
    );
    this.#tabChooser.onClose = () => {
      this.#tabChooser = null;
    };
  }

  #closeTab(): void {
    this.#leave();
    if (!this.#tab) return;
    this.#tab.owner.unload();
    this.#tab.el.remove();
    this.#tab = null;
  }

  /*                                                                                                  */
  #leaving: { el: HTMLElement; owner: Component; done: () => void; off?: () => void } | null = null;

  /** The tab left goes now: the next one is ready, or yet another tab was chosen. */
  #leave(): void {
    const was = this.#leaving;
    if (!was) return;
    this.#leaving = null;
    was.done();
    was.off?.();
    was.owner.unload();
    was.el.remove();
  }

  /* 
                                                                                                                 
                                                                                                                       
                                                                                                               
   */
  #arrive(body: HTMLElement, el: HTMLElement, height: number): void {
    const old = this.#leaving;
    if (old) body.prepend(old.el);
    else if (height > 0) body.setCssProps({ '--buba-page-tab-hold': `${height}px` });
    body.addClass('is-swapping');
    el.addClass('is-arriving');
    const finish = waitForPageTab(this.root, body, el, () => {
      if (this.#leaving === old) this.#leave();
    });
    if (old) old.done = finish;
  }

  /** Only the open tab is drawn; the same tab across a redraw keeps its view. */
  #baseTab(body: HTMLElement, tab: BaseTab, height = 0, fromText = false): void {
    const key = `${tab.id}\u0001${tab.base}\u0001${tab.key}\u0001${this.#file.path}`;
    if (this.#tab?.id === key) {
      body.appendChild(this.#tab.el);
      return;
    }
    // The tab shown so far waits for the next one; one already waiting goes at once.
    this.#leave();
    if (this.#tab) this.#leaving = { el: this.#tab.el, owner: this.#tab.owner, done: () => {} };
    else if (fromText && this.#text) {
      //                                                                                                            
      const text = this.#text;
      const holder = body.createDiv({ cls: 'buba-base-page-tab-view' });
      text.mount(holder);
      this.#leaving = {
        el: holder,
        owner: new Component(),
        done: () => {},
        off: () => {
          if (text.el?.parentElement === holder) text.detach();
        },
      };
    }
    this.#tab = null;
    const el = body.createDiv({ cls: 'buba-base-page-tab-view mod-base' });
    const owner = this.addChild(new Component());
    this.#tab = { id: key, el, owner };
    this.#arrive(body, el, height);
    drawBaseTab(this.app, this.db.store, el, this.#file, this.db.baseId, tab, owner).catch((e: unknown) => {
      console.error('Buba: row page tab not drawn', e);
      el.createDiv({ cls: 'buba-base-empty-state', text: t('pageTabFailed', { error: String(e) }) });
    });
  }

  // ---------- page text ----------

  #body(host: HTMLElement, later = false): void {
    this.#text?.mount(host, later);
  }

  /**
   * A new row: the cursor in the title; an existing one: no cursor, as in Notion — the focus on the page, so a
   * click or Tab puts the caret in the title. Obsidian's window gives its first field the focus as it opens, and
   * that field is the title: an existing row opened with a caret in it (G02 review F6). The window calls this as it
   * opens, the page again once drawn. `take`: the focus is nowhere (the window stepped to another row) — the page
   * takes it, so the window's keys reach it.
   */
  initialFocus(take = false): void {
    if (this.#initialFocusDone || !this.root.isConnected) return;
    if (this.#opts.focusTitle && this.#titleEl) {
      this.#initialFocusDone = true;
      selectPageTitle(this.#titleEl, Platform.isPhone);
      return;
    }
    openFocus(this.root, this.#titleEl, (el) => !!this.#text?.has(el), take);
  }

  // ---------- customize ----------

  #editor(el: HTMLElement): void {
    this.#editorStructure = renderPageEditor(el, this.#editorHost());
  }

  #syncEditorSheet(): void {
    if (!Platform.isPhone || !this.#editing) {
      const sheet = this.#editorSheet;
      this.#editorSheet = null;
      sheet?.close();
      return;
    }
    if (this.#editorSheet && !this.#editorSheet.isClosed) this.#editorSheet.render();
    else this.#editorSheet = openPageEditorSheet(this.root, this.#editorHost());
  }

  #editorHost(): PageEditorHost {
    return {
      app: this.app,
      db: this.db,
      layout: () => this.#layout,
      save: (next) => this.save(next),
      propertyAction: (groupId) => this.#propertyAction(groupId),
      props: () => this.pageProps(),
      addTab: (anchor) => this.addTab(anchor),
      openFirstTabChooser: () => {
        // Resolve the trigger after the mode save has made the disclosure available.
        const add = (this.#editorSheet?.el ?? this.root).querySelector<HTMLElement>(`.${ADD_TAB_CLASS}`);
        if (add) this.addTab(add);
      },
      close: () => this.setEditing(false),
    };
  }
}

/** Complete an async tab swap once its rows have reached the screen, keeping the strip at its visual position. */
export function waitForPageTab(
  root: HTMLElement,
  body: HTMLElement,
  el: HTMLElement,
  leave: () => void,
): () => void {
  const win = body.win;
  let over = false;
  let frame = 0;
  const finish = (): void => {
    if (over) return;
    over = true;
    // A stale tab completing after another switch cannot restore the active tab's scroll.
    const back = body.isConnected && root.contains(body) ? keepScroll(root) : null;
    el.removeEventListener(BASE_DRAWN_EVENT, drawn);
    win.clearTimeout(timer);
    win.cancelAnimationFrame(frame);
    el.removeClass('is-arriving');
    body.removeClass('is-swapping');
    body.setCssProps({ '--buba-page-tab-hold': '' });
    leave();
    back?.();
  };
  // Its rows are placed a frame after the view is drawn. Duplicate draw reports share one completion.
  const drawn = (): void => {
    if (frame || over) return;
    frame = win.requestAnimationFrame(() => {
      frame = win.requestAnimationFrame(finish);
    });
  };
  el.addEventListener(BASE_DRAWN_EVENT, drawn);
  const timer = win.setTimeout(finish, TAB_SWAP_WAIT_MS);
  return finish;
}

function pinText(text: Element | null): string {
  if (text?.hasClass('buba-base-pills'))
    return Array.from(text.children, (child) => child.textContent).join(', ');
  return text?.textContent ?? '';
}

function computedPropertyHint(db: Db, field: FieldSchema): string {
  if (field.type === 'rollup' && field.rollup) {
    const cfg = field.rollup;
    const relation = db.displayName(cfg.relation);
    let hint: string;
    if (cfg.fn === 'count') hint = t('pageCountSource', { relation });
    else {
      const target = db.rollupTarget(field);
      const property = target
        ? db.labelOf(target)
        : cfg.prop === TITLE_PROP
          ? t('typeTitle')
          : propName(cfg.prop);
      hint = t('pageRollupSource', { relation, property, operation: rollupFnLabel(cfg.fn) });
      if (cfg.only?.length) hint += ' ' + t('pageRollupOnly', { values: cfg.only.join(', ') });
    }
    if (field.openOnly) hint += ' ' + t('pageOpenRowsOnly');
    return hint;
  }
  if (field.type === 'uid') return tr('uidNotEdited', { name: db.displayName(field.prop) });
  if (field.type === 'created' || field.type === 'edited') return ts('stampHint');
  if (field.type === 'relation') return tm('ownerFixed');
  if (field.type === 'formula') return t('pageFormulaSource', { name: propName(field.prop) });
  if (field.type === 'file') return t('pageFileSource', { name: db.displayName(field.prop) });
  return t('pageComputed');
}

function activatePageControl(event: KeyboardEvent, control: HTMLElement): void {
  if (event.target !== control || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  event.stopPropagation();
  control.click();
}

/* 
                                                                                                                  
                                                                                                                    
                                                                                                               
                                                      
 */
export function dropFrame(
  root: HTMLElement,
  listen: (el: HTMLElement | Document, type: string, fn: (e: DragEvent) => void, capture: boolean) => void,
  takes: (e: DragEvent) => boolean,
): void {
  const off = (): void => root.removeClass('is-drop');
  listen(
    root,
    'dragover',
    (e) => {
      if (!takes(e)) return off();
      e.preventDefault();
      root.addClass('is-drop');
    },
    false,
  );
  listen(
    root,
    'dragleave',
    (e) => {
      if (!isA(e.relatedTarget, Node) || !root.contains(e.relatedTarget)) off();
    },
    false,
  );
  listen(root, 'drop', off, true);
  listen(root.doc, 'dragend', off, false);
}

/* 
                                                                                                                 
                                                                                                                 
                                                                                                            
                                                                                                                
                                                                                                              
                                                                                                                  
                                                                                                                
              
 */
export function keepScroll(root: HTMLElement, anchor?: string): () => void {
  const boxes: [HTMLElement, number][] = [];
  for (let el: HTMLElement | null = root; el; el = el.parentElement)
    if (el.scrollTop > 0) boxes.push([el, el.scrollTop]);
  const main = root.querySelector<HTMLElement>('.buba-base-page-main')?.scrollTop ?? 0;
  const editor = root.querySelector<HTMLElement>('.buba-base-page-editor')?.scrollTop ?? 0;
  const pins = root.querySelector<HTMLElement>('.buba-base-page-heading.is-row')?.scrollLeft ?? 0;
  const mark = (): HTMLElement | null =>
    anchor
      ? root.querySelector<HTMLElement>(anchor)
      : (root.querySelector<HTMLElement>('.buba-base-page-tabs') ??
        root.querySelector<HTMLElement>('.buba-base-page-sep'));
  const stood = mark()?.getBoundingClientRect().top;
  return () => {
    const put = (el: HTMLElement, top: number): void => {
      el.scrollTop = top;
      const short = top - el.scrollTop;
      const under = short >= 1 ? root.querySelector<HTMLElement>('.buba-base-page-tab-body') : null;
      if (!under) return;
      under.setCssStyles({ minHeight: `${Math.ceil(under.offsetHeight + short)}px` });
      el.scrollTop = top;
    };
    const next = root.querySelector<HTMLElement>('.buba-base-page-main');
    if (next && main) next.scrollTop = main;
    const heading = pins && root.querySelector<HTMLElement>('.buba-base-page-heading.is-row');
    if (heading) heading.scrollLeft = pins;
    for (const [el, top] of boxes) if (el.isConnected) el.scrollTop = top;
    // The innermost scrolled box follows the tabs: they stand where they stood. Height is kept under them only for
    // what that takes — the place remembered may be farther than the page needs now («Customize page» closed, its
    // row of the heading gone), and keeping height for it left an empty strip under the text (live pass 10.11).
    const inner = next && main ? next : boxes.find(([el]) => el.isConnected)?.[0];
    const now = mark()?.getBoundingClientRect().top;
    if (inner && stood !== undefined && now !== undefined) {
      if (Math.abs(now - stood) >= 0.5) put(inner, inner.scrollTop + now - stood);
    } else if (inner) put(inner, inner === next ? main : boxes.find(([el]) => el === inner)![1]);
    const panel = root.querySelector<HTMLElement>('.buba-base-page-editor');
    if (panel && editor) panel.scrollTop = editor;
  };
}
