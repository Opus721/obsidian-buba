//                                                                                                              
//                               
//                                                                                                           
//                                                                                                           
//                                                                                                           
//                                                                                                            
//                                                                                                           
//                                                                        
import {
  openInNewTab as openEngineTab,
  registerRowTab,
  ROW_TAB,
  type RowPages,
} from '../platform/bases/engine.ts';
import {
  FileView,
  Menu,
  Notice,
  Platform,
  resolveSubpath,
  TFile,
  type App,
  type CachedMetadata,
  type EventRef,
  type MarkdownPostProcessorContext,
  type Plugin,
  type ViewState,
  type WorkspaceLeaf,
} from 'obsidian';
import { parseLayout, type OpenMode } from '../core/bases/page.ts';
import { COMMENT_LINK_ACTION, currentComment } from '../core/comments/comments.ts';
import { pageIdOf } from '../core/bases/pages.ts';
import { locate } from '../core/bases/paths.ts';
import { TASKS_VIEW_TYPE } from '../core/bases/screens.ts';
import { t } from '../core/i18n/dict/bases.ts';
import type { SectionService } from '../platform/bases/section.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { DocPage } from './doc-page.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { rowComments } from '../platform/bases/ui/comments.ts';
import { baseDb } from '../platform/bases/ui/foreign.ts';
import { openRowWindow, RowModal } from './peek.ts';
import { projectMilestoneMenus } from '../platform/bases/ui/milestone-project.ts';
import { RowPage } from './row-page.ts';
import { openVaultFile } from '../platform/bases/ui/vault-open.ts';

export const ROW_VIEW = ROW_TAB;

/** How long a tab that opened a row as a note is left to finish opening before the page replaces it. */
const SETTLE_MS = 60;

interface Deps {
  app: App;
  store: BasesStore;
  enabled: () => boolean;
  /** The section "Bases and pages": its pages open as a page too. */
  section: SectionService | null;
}
let deps: Deps | null = null;
/** Tabs where the person chose "Open as a note": that row stays a note there. */
const asNote = new WeakMap<WorkspaceLeaf, string>();

/** Obsidian's navigation history of a tab (`WorkspaceLeaf.history`, the Back and Forward buttons). */
interface LeafHistory {
  history?: {
    backHistory: {
      title?: string;
      icon?: string;
      state?: { type?: string; state?: { file?: unknown; returnTo?: unknown } };
      eState?: unknown;
    }[];
    back?(): Promise<void> | void;
  };
}

/** A tab's own events and whether it is opening something now (internal, guarded). */
interface TabEvents {
  working?: boolean;
  on?(name: 'history-change', callback: () => void): EventRef;
  offref?(ref: EventRef): void;
  trigger?(name: 'history-change'): void;
}

/* 
                                                                                                                         
                                                                                                     
 */
export function stepsBackTo(leaf: WorkspaceLeaf, path: string): boolean {
  const history = (leaf as WorkspaceLeaf & LeafHistory).history;
  const last = history?.backHistory?.at(-1);
  return !!history?.back && last?.state?.state?.file === path;
}

/** A linked row returns to its source. A direct phone link has no source view: use the row's own base. */
export function tabBack(leaf: WorkspaceLeaf, row?: { file: TFile; store: BasesStore }) {
  const history = () => (leaf as WorkspaceLeaf & LeafHistory).history;
  const target = (): 'history' | TFile | null => {
    const h = history();
    const previous = typeof h?.back === 'function' && h.backHistory?.at(-1)?.state;
    if (!row) return previous ? 'history' : null;
    const { file, store } = row;
    const { vault } = store.app;
    const id = rowBase(file);
    if (!id || (leaf.view as FileView).file !== file || vault.getFileByPath(file.path) !== file) return null;
    // Tasks is a source view with a saved view ID instead of a file path.
    if (previous && previous.type === TASKS_VIEW_TYPE) return 'history';
    const path = previous && previous.state?.file;
    const source = typeof path === 'string' && path !== file.path && vault.getFileByPath(path);
    const base = store.baseFile(id);
    // A reused tab's previous file is a source only when the row was opened from it.
    if (source && (source === base || source.path === leaf.getViewState().state?.returnTo)) return 'history';
    return base ?? (source ? 'history' : null);
  };
  let opening = false;
  return {
    can: () => !!target(),
    onChange: (update: () => void) => {
      const tab = leaf as WorkspaceLeaf & TabEvents;
      const ref = tab.on?.('history-change', update);
      const vault = row?.store.app.vault;
      const changed = (f: { path: string }, old?: string) => {
        if (f.path.endsWith('.base') || old?.endsWith('.base')) update();
      };
      const refs = vault
        ? [vault.on('create', changed), vault.on('delete', changed), vault.on('rename', changed)]
        : [];
      return () => {
        if (ref) tab.offref?.(ref);
        for (const r of refs) vault?.offref(r);
      };
    },
    go: async () => {
      if (opening) return;
      const to = target();
      if (!to) return;
      opening = true;
      try {
        if (to === 'history') await history()!.back!();
        else if (row) {
          const path = row.file.path;
          await leaf.openFile(to);
          // Replace the direct landing, so Back from the base won't loop right back into the row.
          if ((leaf.view as FileView).file === to) dropFileEntry(leaf, path, ROW_VIEW);
        }
      } catch (error) {
        new Notice(t('pageTabFailed', { error: String(error) }));
      } finally {
        opening = false;
      }
    },
  };
}

/** How long the step waits for the tab to finish opening the note before it is put in anyway. */
const STEP_WAIT_MS = 1000;

/**
 * A phone's layer gave way to `file`, opened from its text in the tab under it (final review of 1.4.0, S2): the row it
 * showed becomes a step of that tab's history right before `file`, as the row's full page — the tab's Back comes from
 * the note to the row, as a page left by a link does, and the row page's «‹ Base» steps back to the list. Obsidian
 * records the step it leaves (the list) when the opening is over (`setViewState` → `recordHistory`, after `file-open`,
 * app.js 1.15): the row's step waits for that, and goes in under any step of `file` itself (a section page becoming
 * its page in the same tab).
 */
export function rowStepBefore(app: App, file: TFile, row: TFile, title: string): void {
  const recent = app.workspace.getMostRecentLeaf();
  let leaf: WorkspaceLeaf | null = recent && (recent.view as FileView).file === file ? recent : null;
  if (!leaf)
    app.workspace.iterateAllLeaves((l) => {
      if (!leaf && (l.view as FileView).file === file) leaf = l;
    });
  if (!leaf) return;
  const tab = leaf as WorkspaceLeaf & LeafHistory & TabEvents;
  const history = tab.history;
  if (!history?.backHistory) return;
  const put = (): void => {
    const back = history.backHistory;
    let at = back.length;
    while (at > 0 && back[at - 1]?.state?.state?.file === file.path) at--;
    const returnTo = back[at - 1]?.state?.state?.file;
    back.splice(at, 0, {
      title,
      icon: 'file-text',
      state: { type: ROW_VIEW, state: { file: row.path, returnTo } },
      eState: {},
    });
    tab.trigger?.('history-change');
  };
  const on = tab.on?.bind(tab);
  const offref = tab.offref?.bind(tab);
  if (!tab.working || !on || !offref) return put();
  let timer = 0;
  const ref = on('history-change', () => {
    offref(ref);
    window.clearTimeout(timer);
    put();
  });
  timer = window.setTimeout(() => {
    offref(ref);
    put();
  }, STEP_WAIT_MS);
}

/** The base of a row note, `null` for any other file. */
function rowBase(file: TFile | null): string | null {
  if (!file || file.extension !== 'md') return null;
  const where = locate(file.path);
  return where?.kind === 'row' ? where.baseId : null;
}

/** Whether a file is a page of the section "Bases and pages" (`__buba-data/pages/<id>.md`). */
function isPage(file: TFile | null): boolean {
  return !!file && file.extension === 'md' && pageIdOf(file.path) !== null;
}

/** A row or a page: a note the module shows as its page. */
const ownNote = (file: TFile | null): boolean => !!rowBase(file) || isPage(file);

/** Opens a row or section page in a tab: the active one, or a new one. */
export async function openPage(
  app: App,
  file: TFile,
  opts: {
    newTab?: boolean;
    focusTitle?: boolean;
    discussion?: string;
    fromView?: boolean;
    line?: number;
  } = {},
): Promise<void> {
  const leaf = app.workspace.getLeaf(opts.newTab ? 'tab' : false);
  const returnTo = !opts.newTab && opts.fromView ? (leaf.view as FileView).file?.path : undefined;
  await leaf.setViewState(
    {
      type: ROW_VIEW,
      state: { file: file.path, focusTitle: opts.focusTitle === true, discussion: opts.discussion, returnTo },
      active: true,
    },
    opts.line === undefined ? undefined : { rowLine: opts.line },
  );
  app.workspace.setActiveLeaf(leaf, { focus: true });
}

/* 
                                                                                                               
                                                                                                              
                                                  
 */
export async function openInNewTab(app: App, file: TFile): Promise<void> {
  if (rowBase(file)) await openRow(app, file, 'page', { newTab: true });
  else if (isPage(file)) await openPage(app, file, { newTab: true });
  else await openEngineTab(app, file);
}

/**
 * The middle button on a link in a note, and «Open in new tab» in the menu of anything marked `data-buba-open`.
 * The middle button on what is marked (a row, a card, a related row, a page or a base in a list) is the engine's,
 * for every module (`startEngine`, engine.md E6). Returns the unsubscribe.
 */
export function registerMiddleClickOpen(app: App, doc: Document = document): () => void {
  // A link in a note (reading view, live preview) is Obsidian's: it opens the row as a note in a new tab, and
  // the page takes that tab over (`intercept`) — the press is only noted, so the row opens there as a full page
  // and not in its base's window (review 5B, R5B-4).
  const noteLink = (evt: MouseEvent): void => {
    if (evt.button !== 1) return;
    if ((evt.target as Element | null)?.closest?.('.internal-link, .cm-hmd-internal-link'))
      middleLinkAt = Date.now();
  };
  doc.addEventListener('mousedown', noteLink, true);
  //                                                                                                        
  // related row, a row of the relation picker, «Inside this page», the breadcrumbs. Rows, cards and the tree
  // have menus of their own with the item already: left to them.
  const menu = (evt: MouseEvent): void => {
    const el = (evt.target as Element | null)?.closest<HTMLElement>('[data-buba-open]');
    const file = el?.dataset.bubaOpen ? app.vault.getFileByPath(el.dataset.bubaOpen) : null;
    if (!el || !file) return;
    const milestoneActions = projectMilestoneMenus.get(el);
    if (!milestoneActions && el.matches(OWN_MENUS)) return;
    evt.preventDefault();
    evt.stopPropagation();
    const m = new Menu();
    m.addItem((i) =>
      i
        .setTitle(t('itemOpenNewTab'))
        .setIcon('file-plus-2')
        .onClick(() => void openInNewTab(app, file)),
    );
    milestoneActions?.(m);
    m.showAtMouseEvent(evt);
  };
  doc.addEventListener('contextmenu', menu, true);
  return () => {
    doc.removeEventListener('mousedown', noteLink, true);
    doc.removeEventListener('contextmenu', menu, true);
  };
}

/** What has its own menu with «Open in new tab»: a view's rows and cards, the tree's items. */
const OWN_MENUS = '.buba-base-row, .buba-base-list-row, .buba-base-card, .tree-item-self, .tree-item';

/** When a link in a note was last pressed with the middle button: the tab it opens is a new tab. */
let middleLinkAt = 0;
/** How long after that press the row opened as a note counts as opened by it. */
const MIDDLE_LINK_MS = 2000;

/** Where rows of a base open from links: the place last chosen in a view of it (base.json). */
export function linkMode(store: BasesStore, baseId: string): OpenMode {
  return parseLayout(store.base(baseId)?.page).openIn;
}

export interface OpenRowOpts {
  /** The user followed this row from a list or related card in the current view. */
  fromView?: boolean;
  /** The view's own data, for the window: labels and property order of that view. */
  db?: Db;
  props?: () => string[];
  focusTitle?: boolean;
  /** A full page in a new tab (the middle button, «Open in new tab»). */
  newTab?: boolean;
  /** A comment to show in «All discussions»: the row was opened by its link (C6). */
  discussion?: string;
  /** Rows of the view it was opened from, in the view's order: the window's ↑ ↓ go through them. */
  siblings?: () => string[];
  /** The window in the center closed on this row (↑ ↓ may have gone on from the one it opened with). */
  closed?: (file: TFile) => void;
  /** Opened by Space: Space closes the window again (G02 review UI3). */
  spaceCloses?: boolean;
}

/* 
                                                                                                                      
                                                                                                                    
                                                                                                                     
 */
export function opensAsLayer(phone: boolean, baseId: string, opts: OpenRowOpts, layerOpen: boolean): boolean {
  return phone && !opts.newTab && (layerOpen || opts.db?.baseId === baseId);
}

/* 
                                                                                                                   
                                                                                                                   
                                                                                                                  
 */
export async function openRow(app: App, file: TFile, mode: OpenMode, opts: OpenRowOpts = {}): Promise<void> {
  const store = deps?.store;
  const baseId = rowBase(file);
  if (!store || !baseId) {
    await openVaultFile(app, file, opts.newTab ? 'tab' : false);
    return;
  }
  const layer = opensAsLayer(Platform.isPhone, baseId, opts, !!openRowWindow());
  if (Platform.isPhone) mode = layer ? 'center' : 'page';
  if (mode === 'center') {
    const own = opts.db && opts.db.baseId === baseId ? { db: opts.db, props: opts.props! } : null;
    const { db, props } = own ?? (await baseDb(app, store, baseId, (f) => void openAnyRow(app, f)));
    // A row opened while the row window is open — a related one, from its page — shows in that window, with ← →
    //                                                                      
    const shown = openRowWindow();
    const fieldViewScope = db.view?.valuePickerScope?.();
    if (shown) {
      shown.go(db, file, {
        props,
        fieldViewScope,
        focusTitle: opts.focusTitle,
        discussion: opts.discussion,
        //                                                                                                    
        siblings: own && !layer ? opts.siblings : undefined,
        layer,
        closed: own ? opts.closed : undefined,
        reopen: (m, newTab) => {
          shown.close();
          void openRow(app, shown.current, m, { newTab });
        },
        openAsNote: () => {
          shown.close();
          void openAsNote(app, shown.current);
        },
      });
      return;
    }
    const modal: RowModal = new RowModal(app, db, file, {
      props,
      fieldViewScope,
      focusTitle: opts.focusTitle,
      discussion: opts.discussion,
      siblings: own && !layer ? opts.siblings : undefined,
      layer,
      closed: own ? opts.closed : undefined,
      spaceCloses: opts.spaceCloses,
      // A phone's layer: a row opened from its text shows in it; a note or a page opens under it, and it gives way.
      keepsLayer: (f) => !!rowBase(f),
      leftFor: (f, row) => rowStepBefore(app, f, row, store.title(row) || t('untitled')),
      // The row the window shows now: ↑ ↓ may have gone on from the one it opened with.
      reopen: (m, newTab) => {
        modal.close();
        void openRow(app, modal.current, m, { newTab });
      },
      openAsNote: () => {
        modal.close();
        void openAsNote(app, modal.current);
      },
    });
    modal.open();
    return;
  }
  await openPage(app, file, { ...opts, fromView: !!opts.db || opts.fromView });
}

/** A wiki link followed in the native editor names its source file. An external open URI does not. */
export function openRowBodyLink(
  app: App,
  path: string,
  sourcePath: string,
  subpath = '',
  newTab = false,
): Promise<void> | null {
  if (!Platform.isPhone || (!path && !subpath) || !sourcePath || openRowWindow()) return null;
  const view = app.workspace.activeLeaf?.view as FileView | undefined;
  if (!view || view.file?.path !== sourcePath) return null;
  const type = view.getViewType();
  if (type !== ROW_VIEW && type !== 'markdown') return null;
  const file = path ? app.metadataCache.getFirstLinkpathDest(path, sourcePath) : view.file;
  if (!file || !rowBase(file)) return null;
  let line: number | undefined;
  if (subpath) {
    const cache = app.metadataCache.getFileCache(file);
    const target = cache && resolveSubpath(cache, subpath);
    if (target?.type !== 'heading' && target?.type !== 'block') return null;
    line = target.start.line;
  }
  if (file === view.file && !newTab) {
    if (line === undefined || type !== ROW_VIEW) return null;
    view.setEphemeralState({ rowLine: line });
    return Promise.resolve();
  }
  return openPage(app, file, { fromView: true, newTab, line });
}

/** A native Markdown landing exposes its source line after Obsidian has resolved an external URI. */
export function nativeRowAnchorLine(scroll: unknown, cache: CachedMetadata | null): number | undefined {
  if (typeof scroll !== 'number' || !Number.isSafeInteger(scroll) || scroll <= 0 || !cache) return;
  if (
    cache.headings?.some((heading) => heading.position.start.line === scroll) ||
    Object.values(cache.blocks ?? {}).some((block) => block.position.start.line === scroll)
  )
    return scroll;
}

const renderedSections = new WeakMap<HTMLElement, MarkdownPostProcessorContext>();

/** Use the exact section that Markdown highlighted, even when its reading viewport cannot start there. */
function nativeLandingLine(app: App, leaf: WorkspaceLeaf, file: TFile): number | undefined {
  const view = leaf.view;
  const native = view.getEphemeralState();
  const marked = view.containerEl.querySelector<HTMLElement>('.is-flashing');
  const cache = app.metadataCache.getFileCache(file);
  if (marked) {
    const cursor = native.cursor as
      { from?: { line?: number; ch?: number }; to?: { line?: number; ch?: number } } | undefined;
    if (cursor?.from && cursor.to && cursor.from.line === cursor.to.line && cursor.from.ch === cursor.to.ch) {
      const exact = nativeRowAnchorLine(cursor.from.line, cache);
      if (exact !== undefined) return exact;
    }
    for (let el: HTMLElement | null = marked; el && el !== view.containerEl; el = el.parentElement) {
      const ctx = renderedSections.get(el);
      if (ctx?.sourcePath === file.path) {
        const exact = nativeRowAnchorLine(ctx.getSectionInfo(marked)?.lineStart, cache);
        if (exact !== undefined) return exact;
      }
    }
  }
  return nativeRowAnchorLine(native.scroll, cache);
}

/**
 * A comment link (`obsidian://buba-comment`, C6), as Notion's «Copy link to discussion»: the page of its file — a
 * row where its base opens rows from links, a section page as a page — with «All discussions» on that comment,
 * lit up. A link to an edited comment finds the edit; a deleted one opens the page and says so. Any other file
 * opens in its own view.
 */
export async function openCommentLink(app: App, path: string, id: string): Promise<void> {
  const file = app.vault.getFileByPath(path);
  if (!file) {
    new Notice(t('commentLinkNoFile'));
    return;
  }
  const storage = rowComments();
  const now = storage ? currentComment(storage.get(file.path).comments, id) : id;
  if (!now) new Notice(t('commentLinkGone'));
  const discussion = now ?? undefined;
  const baseId = deps?.enabled() ? rowBase(file) : null;
  if (baseId && deps) await openRow(app, file, linkMode(deps.store, baseId), { discussion });
  else if (isPage(file) && deps?.section && deps.enabled()) await openPage(app, file, { discussion });
  else await openVaultFile(app, file, false);
}

/** A row clicked anywhere: a row of the view's own base opens as the view says, another as its base says. */
export async function openAnyRow(
  app: App,
  file: TFile,
  own?: { db: Db; open: (f: TFile) => void | Promise<void> },
): Promise<void> {
  const baseId = rowBase(file);
  if (own && baseId === own.db.baseId) return own.open(file);
  if (!baseId || !deps) {
    // Not a row: opens as a note or file.
    await openVaultFile(app, file, 'tab');
    return;
  }
  await openRow(app, file, linkMode(deps.store, baseId), { fromView: true });
}

/** The plain Markdown note of a row, in a new tab that keeps it a note. */
async function openAsNote(app: App, file: TFile): Promise<void> {
  const leaf = app.workspace.getLeaf('tab');
  asNote.set(leaf, file.path);
  await leaf.openFile(file);
}

/**
 * A tab that just opened a row as a note shows again what it showed before; a new tab, with nothing before,
 * closes. The previous entry of its history is opened in place and the row's note entry taken out, so Back and
 * Forward never bring the note back.
 */
async function stepBack(leaf: WorkspaceLeaf, path: string): Promise<void> {
  const back = (leaf as WorkspaceLeaf & LeafHistory).history?.backHistory;
  const prev = back?.pop();
  if (!prev?.state?.type) {
    leaf.detach();
    return;
  }
  await leaf.setViewState(prev.state as ViewState, prev.eState);
  dropFileEntry(leaf, path, 'markdown');
}

/** Only skip the exact entry just replaced in this tab, never an earlier visit. */
function dropFileEntry(leaf: WorkspaceLeaf, path: string, type: string): void {
  const back = (leaf as WorkspaceLeaf & LeafHistory).history?.backHistory;
  const last = back?.[back.length - 1];
  if (last?.state?.type === type && last.state.state?.file === path) {
    back!.pop();
    (leaf as WorkspaceLeaf & TabEvents).trigger?.('history-change');
  }
}

/** Obsidian's tab header title of a leaf (internal, guarded). */
interface LeafHeader {
  tabHeaderInnerTitleEl?: HTMLElement;
}

/** Note views of rows hidden while their page takes their place, by row path. */
const opening = new Map<string, Set<HTMLElement>>();

/**
 * The note of a row is hidden from its first paint until the page takes its place (review 3, P-1): a tab that
 * starts showing a row as a note (seen on any change of the workspace's DOM, which comes before the paint — even
 * `file-open` comes a frame or two late) gets blank, its header already with the row's title. The raw note with
 * its id as a title is never seen. A tab kept as a note is left alone.
 */
function hideNotes(app: App, store: BasesStore, signal: AbortSignal): void {
  if (signal.aborted) return;
  for (const leaf of app.workspace.getLeavesOfType('markdown')) {
    const file = (leaf.view as FileView).file;
    if (!file || !ownNote(file) || asNote.get(leaf) === file.path) continue;
    const el = leaf.view.containerEl;
    // Obsidian writes the file name (the id) into the tab header again once the note has loaded: the title is
    // put back on every change, not only the first (review 4, P-1 leftover).
    const header = (leaf as WorkspaceLeaf & LeafHeader).tabHeaderInnerTitleEl;
    const title = store.title(file) || t('untitled');
    if (header && header.getText() !== title) header.setText(title);
    if (el.hasClass('buba-row-opening')) continue;
    el.addClass('buba-row-opening');
    let set = opening.get(file.path);
    if (!set) opening.set(file.path, (set = new Set()));
    set.add(el);
    // A tab that is not the active one opens a file without `file-open` (a link followed with focus elsewhere,
    // another plugin): the hidden note is taken over from here, or it would stay blank (review 4, P-1). Tabs
    // restored at start are left to the start-up pass, which opens them as a page where they are.
    if (app.workspace.layoutReady) void takeOver(app, store, file, signal);
  }
}

/** Rows being taken over: `file-open` and the DOM watch both ask, the page opens once. */
const taking = new Set<string>();

function takeOver(
  app: App,
  store: BasesStore,
  file: TFile,
  signal: AbortSignal,
  mode?: OpenMode,
): Promise<void> {
  if (signal.aborted || taking.has(file.path)) return Promise.resolve();
  taking.add(file.path);
  return intercept(app, store, file, signal, mode)
    .catch((e: unknown) => {
      console.error('Buba: row page not opened', e);
      if (!signal.aborted) new Notice(t('pageTabFailed', { error: String(e) }));
    })
    .finally(() => {
      taking.delete(file.path);
      showNotes(file.path);
    });
}

/** The page is there (or did not open): the views hidden for `path` show again, whatever they show now. */
function showNotes(path: string): void {
  for (const el of opening.get(path) ?? []) el.removeClass('buba-row-opening');
  opening.delete(path);
}

/** A row opened as a Markdown note anywhere becomes its page in the place its base opens rows from links. */
async function intercept(
  app: App,
  store: BasesStore,
  file: TFile,
  signal: AbortSignal,
  mode?: OpenMode,
): Promise<void> {
  const baseId = rowBase(file);
  const page = isPage(file);
  if (!baseId && !page) return;
  // `file-open` comes while the tab is still opening the note: a step back before it has finished is undone
  // by the opening itself (measured with the quick switcher). The tab is given a moment to settle.
  await new Promise<void>((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = window.setTimeout(finish, SETTLE_MS);
    signal.addEventListener('abort', finish, { once: true });
  });
  if (signal.aborted) return;
  // A row whose link was pressed with the middle button opens as a full page in the new tab Obsidian made for it.
  const middle = Date.now() - middleLinkAt < MIDDLE_LINK_MS;
  if (middle) middleLinkAt = 0;
  for (const leaf of app.workspace.getLeavesOfType('markdown')) {
    if (signal.aborted) return;
    const state = leaf.getViewState();
    if (state.state?.file !== file.path) continue;
    if (asNote.get(leaf) === file.path) continue;
    asNote.delete(leaf);
    // A page has no window of its own: it opens where its link was followed.
    // A direct phone link stays in the tab that received it. Reopening its preceding base briefly
    // constructed an empty view and replaced the saved scroll with zero, or detached a new empty tab.
    const direct = Platform.isPhone && !openRowWindow();
    const where = page || middle || direct ? 'page' : (mode ?? linkMode(store, baseId!));
    if (where === 'page') {
      const line = direct && baseId && !mode ? nativeLandingLine(app, leaf, file) : undefined;
      await leaf.setViewState(
        { type: ROW_VIEW, state: { file: file.path }, active: leaf === app.workspace.getMostRecentLeaf() },
        line === undefined ? undefined : { rowLine: line },
      );
      if (signal.aborted) return;
      dropFileEntry(leaf, file.path, 'markdown');
    } else {
      await stepBack(leaf, file.path);
      if (signal.aborted) return;
      await openRow(app, file, where);
    }
  }
}

/**
 * The Bases pages of the row tab (engine.md E6): a row of a base and a section page, as a full page. A tab saved as
 * the removed side panel (`side: true` in the workspace layout) opens as a full page where it is. The tab itself is
 * the engine's (`RowTab`): one for every module, the page chosen by whose the file is.
 */
function basesRowPages(store: BasesStore): RowPages {
  return {
    owns: (file) => ownNote(file),
    title: (file) => {
      const title = store.title(file);
      return !title.trim() && !Platform.isPhone && rowBase(file) ? t('newPage') : title;
    },
    store,
    load: async (tab, file, { focusTitle, discussion }) => {
      const section = deps?.section;
      if (isPage(file) && section && deps?.enabled()) {
        await section.ready();
        if (tab.file !== file) return null;
        try {
          await section.ensureChildren(file);
        } catch (error) {
          new Notice(t('insertFailed', { error: String(error) }));
        }
        if (tab.file !== file) return null;
        const app = tab.app;
        return new DocPage(app, section, file, tab.contentEl, {
          focusTitle,
          discussion,
          close: () => tab.leaf.detach(),
          openAsNote: () => void openAsNote(app, file),
          onTitle: () => tab.updateTitle(),
        });
      }
      const baseId = rowBase(file);
      if (!baseId || !deps?.enabled()) {
        tab.contentEl.createDiv({ cls: 'buba-base-empty-state', text: t('moduleOff') });
        return null;
      }
      await store.ready();
      const app = tab.app;
      const { db, props } = await baseDb(app, store, baseId, (f) => void openAnyRow(app, f));
      if (tab.file !== file) return null;
      return new RowPage(app, db, file, tab.contentEl, {
        mode: 'page',
        props,
        focusTitle,
        discussion,
        reopen: (m, newTab) => {
          if (m === 'center') {
            void stepBack(tab.leaf, file.path);
            void openRow(app, file, 'center');
            return;
          }
          if (m === 'page' && newTab) void openRow(app, file, 'page', { newTab: true });
          // The same place again: the page drawn anew here (the row moved to another base, «Move to…»).
          else if (m === 'page' && tab.file === file)
            void tab.onUnloadFile(file).then(() => tab.onLoadFile(file));
        },
        close: () => tab.leaf.detach(),
        back: tabBack(tab.leaf, { file, store }),
        openAsNote: () => void openAsNote(app, file),
        onTitle: () => tab.updateTitle(),
        // A full page turns into the file in its own tab (Back returns); a phone's «‹ Base» steps back to it.
        openHere: (f) => {
          const history = (tab.leaf as WorkspaceLeaf & LeafHistory).history;
          if (Platform.isPhone && stepsBackTo(tab.leaf, f.path)) void history?.back?.();
          else void tab.leaf.openFile(f);
        },
      });
    },
  };
}

/** Registers the row view and the interception of rows opened as notes. */
export function registerRowPages(
  plugin: Plugin,
  store: BasesStore,
  enabled: () => boolean,
  signal: AbortSignal,
  section: SectionService | null = null,
): void {
  const { app } = plugin;
  deps = { app, store, enabled, section };
  plugin.register(() => {
    deps = null;
  });
  // The row tab is the engine's, one for every module; Bases add their pages to it (engine.md E6).
  plugin.register(registerRowTab(plugin, basesRowPages(store)));
  // Comment links (C6): `obsidian://buba-comment?vault=…&file=…&comment=…`.
  plugin.registerObsidianProtocolHandler(COMMENT_LINK_ACTION, (p) => {
    if (p.file && p.comment) void openCommentLink(app, p.file, p.comment);
  });
  if (!enabled()) return;
  plugin.registerMarkdownPostProcessor((el, ctx) => {
    if (Platform.isPhone && locate(ctx.sourcePath)?.kind === 'row') renderedSections.set(el, ctx);
  });
  plugin.registerEvent(
    app.workspace.on('file-open', (file) => {
      if (!file || !ownNote(file)) return;
      hideNotes(app, store, signal);
      void takeOver(app, store, file, signal);
    }),
  );
  const watch = new MutationObserver(() => hideNotes(app, store, signal));
  watch.observe(app.workspace.containerEl, { childList: true, subtree: true });
  plugin.register(() => {
    watch.disconnect();
    for (const path of [...opening.keys()]) showNotes(path);
  });
  // Tabs restored from the last session that show a row as a note become its page where they are: nothing
  // pops up at start.
  app.workspace.onLayoutReady(() => {
    if (signal.aborted) return;
    void store.ready().then(async () => {
      if (signal.aborted) return;
      const files = new Set<string>();
      for (const leaf of app.workspace.getLeavesOfType('markdown')) {
        const path = leaf.getViewState().state?.file;
        if (typeof path === 'string' && (locate(path)?.kind === 'row' || pageIdOf(path))) files.add(path);
      }
      for (const path of files) {
        if (signal.aborted) return;
        const file = app.vault.getFileByPath(path);
        if (file) await takeOver(app, store, file, signal, 'page');
      }
    });
  });
}
