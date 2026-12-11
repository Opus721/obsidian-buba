//                                                                                                              
// (E11) holds the registry of row writers: a module writes a value into a row of another module's collection —
// the tracker a relation into a base's row, Bases the reverse into an issue — through that module's writer, found by
// the row's collection root, so modules never import each other (R05). Without a registered writer a row of a known
// root takes the frontmatter edit, as Bases write today. `startEngine` sets what every module's views read the same
// way (E7): Buba's date settings, the pinned colors, the device previews, the comment journals — and the vault-wide
// tooling (E6): the watch over Obsidian's link resolver — once per plugin, by the first module that runs, so the
// tracker has them with Bases off.
import {
  FileView,
  Notice,
  Scope,
  type App,
  type Component,
  type Plugin,
  type TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from 'obsidian';
import { historyOf, inComments, inText, redo, undo, type Change } from './ui/history.ts';
import type { History } from '../../core/bases/history.ts';
import { openVaultFile } from './ui/vault-open.ts';
import { onMiddleClick } from '../middle-click.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import { watchViewFiles } from './yaml.ts';
import { watchLinkResolver } from './environment.ts';
import { msToMidnight } from '../../core/bases/dates.ts';
import { locateAny } from '../../core/bases/paths.ts';
import type { Changes } from '../../core/bases/overlay.ts';
import type { BubaStorage } from '../../core/storage/types.ts';
import { pinnedColorsOf } from '../../core/tags/group-plan.ts';
import { commentMarks } from '../comments/marks.ts';
import type { CommentStorage } from '../comments/remove.ts';
import { previewStore } from '../previews/store.ts';
import { onSettingsChange, settingsOf } from '../settings.ts';
import { RelationService } from './relations.ts';
import type { BasesStore, RowWriter } from './store.ts';
import { datesChanged, setDateLook } from './ui/cells.ts';
import { setPinnedColors } from './ui/color-dots.ts';
import { rowComments, setRowComments } from './ui/comments.ts';
import { setPreviews } from './ui/files.ts';

type Frontmatter = Record<string, unknown>;

const writers = new Map<string, RowWriter>();

/** Registers the writer of a collection root (`registerRoot` first for a root other than Bases'); answers an undo. */
export function registerRowWriter(root: string, writer: RowWriter): () => void {
  const key = root.replace(/\/+$/, '');
  if (writers.has(key)) throw new Error(`A row writer for ${key} is registered already`);
  writers.set(key, writer);
  return () => {
    if (writers.get(key) === writer) writers.delete(key);
  };
}

/** The writer of a row by its path: its root's registered one, `null` without one or for what is not a row. */
export function rowWriterFor(path: string): RowWriter | null {
  const at = locateAny(path);
  if (at?.kind !== 'row') return null;
  return writers.get(at.root) ?? null;
}

/** The same change as a frontmatter edit: `undefined` removes a key. */
export function changesEdit(changes: Changes): (fm: Frontmatter) => void {
  return (fm) => {
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined) delete fm[key];
      else fm[key] = value;
    }
  };
}

/**
 * Writes values into a row of any registered collection: through its module's writer, else the frontmatter edit.
 * A file that is no row of a known root is refused: a relation never writes into the person's notes this way.
 */
export async function writeRow(app: App, file: TFile, changes: Changes): Promise<void> {
  const at = locateAny(file.path);
  if (at?.kind !== 'row') throw new Error(`${file.path} is not a row of a known collection`);
  const edit = changesEdit(changes);
  const writer = writers.get(at.root);
  if (writer) await writer.write(file, changes, edit);
  else await app.fileManager.processFrontMatter(file, edit);
}

/** The vault's one relation index, by plugin: made by the first module that joins it (engine.md E6, R2). */
const indexes = new WeakMap<Plugin, RelationService>();

/* 
                                                                                                                   
                                                                                                               
                                                     
 */
export function joinRelations(plugin: Plugin, store: BasesStore): RelationService {
  const known = indexes.get(plugin);
  if (known) {
    plugin.register(known.addStore(store));
    return known;
  }
  const relations = new RelationService(plugin.app, store);
  store.relations = relations;
  indexes.set(plugin, relations);
  relations.watch((ref) => plugin.registerEvent(ref));
  plugin.register(() => {
    if (indexes.get(plugin) === relations) indexes.delete(plugin);
    void relations.stop();
  });
  return relations;
}

/** Files waiting and none resolved for this long: Obsidian's link resolver has stopped. */
const RESOLVER_STALL_MS = 15_000;

/** Plugins whose engine runs: started once, whichever module asks first. */
const started = new WeakSet<Plugin>();

/**
 * Starts the vault-wide part of the engine for `plugin`, once: every module calls it when it runs (engine.md E7). A
 * module that is off does not, so with every module off nothing of the engine runs.
 */
export function startEngine(plugin: Plugin): void {
  if (started.has(plugin)) return;
  started.add(plugin);
  watchViewFiles(plugin);
  plugin.register(() => started.delete(plugin));
  const storage = (plugin as Plugin & { storage?: BubaStorage & CommentStorage }).storage;
  // File thumbnails take Buba's device previews, as the asset grid does: a video frame, a PDF page, small pictures.
  plugin.register(setPreviews(previewStore(plugin)));
  // Dates follow Settings → Buba → Language and region unless a field has its own format.
  setDateLook(() => {
    const s = settingsOf(plugin);
    return { dateFormat: s.dateFormat, timeFormat: s.timeFormat };
  });
  let look = '';
  plugin.register(
    onSettingsChange(plugin, (s) => {
      const next = `${s.dateFormat}|${s.timeFormat}`;
      if (look && next !== look) datesChanged();
      look = next;
    }),
  );
  // Relative dates ("today", "tomorrow") change at midnight.
  let timer = 0;
  const midnight = (): void => {
    timer = window.setTimeout(() => {
      datesChanged();
      midnight();
    }, msToMidnight());
  };
  midnight();
  plugin.register(() => window.clearTimeout(timer));
  // Icon colors offer the colors pinned in Buba's color window: the vault journal, shared with tags and folders.
  // The journal opens after `onload`, so it is looked up each time.
  setPinnedColors(() => {
    const journal = (plugin as Plugin & { storage?: BubaStorage }).storage;
    return journal ? pinnedColorsOf(journal) : null;
  });
  // Rows carry Buba comments like any file: the page discussion and the marks beside titles read the journals.
  plugin.register(setRowComments(plugin, storage));
  // Pieces of page text with an open comment thread are lit up in the text editor (C5).
  plugin.registerEditorExtension(commentMarks(rowComments));
  //                                                                                                                 
  //                                                                                                              
  //                                                                                                       
  const middle = (doc: Document) =>
    onMiddleClick(
      doc,
      (evt) => {
        const path = (evt.target as Element | null)?.closest<HTMLElement>('[data-buba-open]')?.dataset
          .bubaOpen;
        return path ? plugin.app.vault.getFileByPath(path) : null;
      },
      (file) => void openInNewTab(plugin.app, file),
    );
  plugin.register(middle(document));
  plugin.registerEvent(
    plugin.app.workspace.on('window-open', (win) => {
      const off = middle(win.doc);
      plugin.register(off);
      win.win.addEventListener('unload', off, { once: true });
    }),
  );
  // Obsidian's link resolver can stop for good during the first index (review 5, N1; review 6, M1): then the
  // migration, every rename that updates links and Obsidian's own link updating wait for ever. It is started
  // again; only when this Obsidian cannot, the person is told to restart (a notice that stays until clicked away).
  plugin.register(
    watchLinkResolver(plugin.app, RESOLVER_STALL_MS, (restarted, waiting) => {
      console.warn(
        `Buba: Obsidian's link resolver stopped with ${waiting} files waiting; ${restarted ? 'started again' : 'not restartable'}`,
      );
      if (!restarted) new Notice(t('linkResolverStuck'), 0);
    }),
  );
}

// ---------- the row tab ----------

/** The one tab type of a row page, whatever module the row is of (engine.md E6). */
export const ROW_TAB = 'buba-row';

/** What a module's page in the row tab can do once drawn: show a comment of «All discussions». */
export type RowTabPage = Component & {
  openDiscussions?(at: { focus: string; comment: string }): void;
  navigationState?(): unknown;
  restoreNavigationState?(state: unknown): void;
  revealLine?(line: number): void;
};

/** A module's pages in the row tab: the rows (and pages) it draws, chosen by the file (its collection root). */
export interface RowPages {
  /** Whether this module draws the page of `file`. */
  owns: (file: TFile) => boolean;
  /** The tab's title for `file`. */
  title: (file: TFile) => string;
  /** The store whose undo stack the tab's Ctrl+Z takes back (engine.md E7). */
  store: BasesStore;
  /** Draws the page of `file` into `tab.contentEl`; `null` — nothing drawn (the module is off, or another file). */
  load: (
    tab: RowTab,
    file: TFile,
    opts: { focusTitle: boolean; discussion?: string },
  ) => Promise<RowTabPage | null>;
}

/**
 * The row tab (`buba-row`): a full page of a row of any module, the page chosen by whose the row is. One view
 * type for the vault, registered once by the first module that asks; a file no module draws says so.
 */
export class RowTab extends FileView {
  override navigation = true;
  readonly #pages: () => readonly RowPages[];
  #page: RowTabPage | null = null;
  #focusTitle = false;
  /** The file whose view explicitly opened this row, kept with its native history entry. */
  #returnTo?: string;
  /** A comment link's comment, for the page this state loads (C6). */
  #discussion: string | null = null;

  constructor(leaf: WorkspaceLeaf, pages: () => readonly RowPages[]) {
    super(leaf);
    this.#pages = pages;
  }

  override getViewType(): string {
    return ROW_TAB;
  }

  /** The module that draws `file`. */
  #owner(file: TFile | null): RowPages | null {
    return (file && this.#pages().find((p) => p.owns(file))) ?? null;
  }

  /**
   * Ctrl+Z and Ctrl+Shift+Z take back what was done in the row's module (A4, E7), outside a text and outside the
   * comments, which are not on its stack (G02 review F5).
   */
  override onload(): void {
    super.onload();
    this.scope ??= new Scope(this.app.scope);
    const key = (run: typeof undo) => () => {
      if (inText() || inComments()) return true;
      void run(historyFor(this.app, this.file));
      return false;
    };
    this.scope.register(['Mod'], 'Z', key(undo));
    this.scope.register(['Mod', 'Shift'], 'Z', key(redo));
    this.scope.register(['Mod'], 'Y', key(redo));
  }

  override getIcon(): string {
    return 'file-text';
  }

  /** The tab shows the row's title, never its id. */
  override getDisplayText(): string {
    const owner = this.#owner(this.file);
    return (this.file && owner?.title(this.file)) || t('untitled');
  }

  override getEphemeralState(): Record<string, unknown> {
    const native = super.getEphemeralState();
    const row = this.#page?.navigationState?.();
    return row ? { ...native, row } : native;
  }

  override setEphemeralState(state: unknown): void {
    super.setEphemeralState(state);
    if (state && typeof state === 'object' && 'row' in state) this.#page?.restoreNavigationState?.(state.row);
    if (state && typeof state === 'object' && 'rowLine' in state) {
      const line = state.rowLine;
      if (typeof line === 'number' && Number.isSafeInteger(line) && line >= 0) this.#page?.revealLine?.(line);
    }
  }

  override getState(): Record<string, unknown> {
    const state = super.getState();
    return this.#returnTo ? { ...state, returnTo: this.#returnTo } : state;
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const s =
      state && typeof state === 'object'
        ? (state as { focusTitle?: unknown; discussion?: unknown; returnTo?: unknown })
        : {};
    this.#returnTo = typeof s.returnTo === 'string' ? s.returnTo : undefined;
    this.#focusTitle = s.focusTitle === true;
    this.#discussion = typeof s.discussion === 'string' ? s.discussion : null;
    await super.setState(state, result);
    // The same file was already open here: nothing loaded, the page that is there shows the comment.
    const linked = this.#discussion;
    this.#discussion = null;
    if (linked) this.#page?.openDiscussions?.({ focus: linked, comment: linked });
  }

  override async onLoadFile(file: TFile): Promise<void> {
    const discussion = this.#discussion ?? undefined;
    this.#discussion = null;
    await super.onLoadFile(file);
    const owner = this.#owner(file);
    const page = owner ? await owner.load(this, file, { focusTitle: this.#focusTitle, discussion }) : null;
    if (this.file !== file) {
      page?.unload();
      return;
    }
    if (!owner) this.contentEl.createDiv({ cls: 'buba-base-empty-state', text: t('moduleOff') });
    if (page) this.#page = this.addChild(page);
    this.updateTitle();
  }

  override async onUnloadFile(file: TFile): Promise<void> {
    if (this.#page) this.removeChild(this.#page);
    this.#page = null;
    this.contentEl.empty();
    await super.onUnloadFile(file);
  }

  /** The header and the tab follow `getDisplayText` when Obsidian redraws them (internal, guarded). */
  updateTitle(): void {
    (this as RowTab & { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
    (this.leaf as WorkspaceLeaf & { updateHeader?(): void }).updateHeader?.();
  }
}

/** Each vault's modules with pages in the row tab, in the order they registered. */
const tabPages = new WeakMap<App, RowPages[]>();

/**
 * The undo stack of the module `file` belongs to (engine.md E7): the module that draws it in the row tab, else the
 * module of its collection root (a `.base` file), else Bases'. The row tab's Ctrl+Z and the commands «Undo in base» /
 * «Redo in base» take this one, so a second module with a root of its own (the tracker) never undoes Bases' step.
 */
export function historyFor(app: App, file: TFile | null): History<Change> {
  if (!file) return historyOf(null);
  return historyOf(tabPages.get(app)?.find((p) => p.owns(file))?.store ?? locateAny(file.path));
}

/** Whether a module draws `file` as its page in the row tab. */
export function rowTabOwns(app: App, file: TFile): boolean {
  return !!tabPages.get(app)?.some((p) => p.owns(file));
}

/**
 * A module's pages join the row tab (engine.md E6): the first module registers the `buba-row` view, the next ones
 * only add their pages. Returns the undo (the module unloads).
 */
export function registerRowTab(plugin: Plugin, pages: RowPages): () => void {
  const { app } = plugin;
  let list = tabPages.get(app);
  if (!list) {
    const all: RowPages[] = (list = []);
    tabPages.set(app, all);
    plugin.registerView(ROW_TAB, (leaf) => new RowTab(leaf, () => all));
    plugin.register(() => {
      if (tabPages.get(app) === all) tabPages.delete(app);
    });
  }
  list.push(pages);
  return () => {
    const at = list.indexOf(pages);
    if (at >= 0) list.splice(at, 1);
  };
}

/** A file in a new tab: a row or page of a module as its page in the row tab, any other file in its own view. */
export async function openInNewTab(app: App, file: TFile): Promise<void> {
  if (rowTabOwns(app, file)) await openRowTab(app, file, { newTab: true });
  else await openVaultFile(app, file, 'tab');
}

/** Opens `file` as its page in the row tab: the active tab, or a new one (the middle button). */
export async function openRowTab(
  app: App,
  file: TFile,
  opts: { newTab?: boolean; focusTitle?: boolean; discussion?: string } = {},
): Promise<void> {
  const leaf = app.workspace.getLeaf(opts.newTab ? 'tab' : false);
  await leaf.setViewState({
    type: ROW_TAB,
    state: { file: file.path, focusTitle: opts.focusTitle === true, discussion: opts.discussion },
    active: true,
  });
  app.workspace.setActiveLeaf(leaf, { focus: true });
}
