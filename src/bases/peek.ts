//                                                                                                         
//                                                                                                              
//                                                                                                           
//                                                                                                                   
//                                                                                                                    
//                                                                                                                  
//                                                                                                                   
//                                                                                                               
import { Modal, Platform, type App, type EventRef, type Modifier, type TFile } from 'obsidian';
import type { Db } from '../platform/bases/ui/db.ts';
import { bindHistoryKeys, inText } from '../platform/bases/ui/history.ts';
import { RowPage, type RowPageOpts } from './row-page.ts';
import './peek.css';
import { isA } from '../platform/dom.ts';
import { markBubaModal } from '../platform/ui/buba-modal.ts';

export type RowModalOpts = Omit<RowPageOpts, 'mode' | 'close' | 'openHere' | 'step' | 'back'> & {
  /** Rows of the view the window was opened from, in its order. */
  siblings?: () => string[];
  /** The window closed on this row: the view's cursor goes there (G20). */
  closed?: (file: TFile) => void;
  /** Opened by Space: Space closes it again, as Notion's peek (G02 review UI3). */
  spaceCloses?: boolean;
  /*                                                                           */
  layer?: boolean;
  /** The layer: a file opened in the tab under it that the layer shows itself (a row: `openRow` brings it here). */
  keepsLayer?: (file: TFile) => boolean;
  /** The layer gave way to `file` opened in the tab under it, over `row` it showed: the tab's Back comes to `row`. */
  leftFor?: (file: TFile, row: TFile) => void;
};

/** Notion's keys of the peek: Ctrl+K / Ctrl+J, on a Mac Ctrl+Shift+K / Ctrl+Shift+J. */
const STEP_MODS: Modifier[] = Platform.isMacOS ? ['Ctrl', 'Shift'] : ['Ctrl'];
/** What Space types into or presses: there it is not the window's key. */
const TAKES_SPACE =
  'input, textarea, select, button, a, [role="button"], [contenteditable="true"], [tabindex="0"]';
const STEP_KEYS = Platform.isMacOS ? { prev: '⌃⇧K', next: '⌃⇧J' } : { prev: 'Ctrl+K', next: 'Ctrl+J' };

/** A row the window showed, to go back or forward to. */
interface Shown {
  db: Db;
  file: TFile;
  opts: RowModalOpts;
  position?: ReturnType<RowPage['navigationState']>;
}

/**
 * Whether the layer gives way to `file` opened in the tab under it: anything but nothing, what the tab showed when the
 * layer opened, the row the layer shows, and a row it shows itself (`keeps`).
 */
export function givesWayTo(
  file: TFile | null,
  under: TFile | null,
  shown: TFile,
  keeps: (file: TFile) => boolean,
): file is TFile {
  return !!file && file !== under && file !== shown && !keeps(file);
}

/** The row windows open now, the last one on top (one at a time in practice). */
const openWindows: RowModal[] = [];

/** The row window open now, if any: a row opened in the center while it is open goes into it. */
export function openRowWindow(): RowModal | null {
  return openWindows.at(-1) ?? null;
}

export class RowModal extends Modal {
  #page: RowPage | null = null;
  private db: Db;
  #file: TFile;
  private opts: RowModalOpts;
  /** The rows shown before this one, the last first to go back to; and those gone back from. */
  readonly #back: Shown[] = [];
  readonly #forward: Shown[] = [];
  /** The window is a phone's layer over the list: set once, at opening; the rows it goes to keep it. */
  readonly #layer: boolean;
  readonly #keepsLayer: (file: TFile) => boolean;
  readonly #leftFor: ((file: TFile, row: TFile) => void) | undefined;
  /** The layer's watch of the tab under it (`file-open`): taken off when it closes. */
  #fileRef: EventRef | null = null;

  constructor(app: App, db: Db, file: TFile, opts: RowModalOpts) {
    super(app);
    markBubaModal(this, { sheet: false });
    this.db = db;
    this.#file = file;
    this.opts = opts;
    this.#layer = opts.layer === true;
    this.#keepsLayer = opts.keepsLayer ?? (() => false);
    this.#leftFor = opts.leftFor;
  }

  /**
   * Obsidian slides a phone's windows up from the bottom and back down (`Modal.canAnimate`, app.js 1.15): the layer
   * is a page, it shows and goes at once, as a page in a tab did.
   */
  canAnimate(): boolean {
    // Older Android builds ask from the Modal constructor, before subclass fields exist.
    return Platform.isPhone && #layer in this && !this.#layer;
  }

  /**
   * The system «Back» (Android) and the mouse's back button come here (Obsidian's history stack of windows): in the
   * layer, back to the related row it showed before, as ← does; at the first row it closes the layer.
   */
  onHistoryBack(): void {
    if (this.#layer && this.#page?.dismissPhonePanel()) return;
    if (this.#layer && this.#back.length) this.#travel(-1);
    else this.close();
  }

  /* 
                                                                                                                   
                                                                                   
   */
  go(db: Db, file: TFile, opts: RowModalOpts): void {
    if (file === this.#file && db.baseId === this.db.baseId) return;
    this.#back.push(this.#currentStep());
    this.#forward.length = 0;
    this.#to({ db, file, opts }, opts.focusTitle === true);
  }

  /** Back to the row shown before (`-1`), or forward again (`1`). */
  #travel(dir: -1 | 1): void {
    const from = dir < 0 ? this.#back : this.#forward;
    const to = dir < 0 ? this.#forward : this.#back;
    const next = from.pop();
    if (!next) return;
    to.push(this.#currentStep());
    this.#to(next, false);
  }

  #currentStep(): Shown {
    const position = this.#page?.navigationState();
    return {
      db: this.db,
      file: this.#file,
      opts: this.opts,
      position: this.#layer || position?.created ? position : undefined,
    };
  }

  #to(next: Shown, focusTitle: boolean): void {
    // A title being typed is saved first: its field saves on leaving.
    const el = activeDocument.activeElement;
    if (isA(el, HTMLElement) && this.contentEl.contains(el)) el.blur();
    this.db = next.db;
    this.#file = next.file;
    this.opts = next.opts;
    this.#show({ ...this.opts, focusTitle, discussion: focusTitle ? undefined : this.opts.discussion });
    if (!focusTitle) this.#page?.initialFocus(true);
    if (next.position) this.#page?.restoreNavigationState(next.position);
  }

  /** The row the window shows now: the one it opened with, or one reached with ↑ ↓. */
  get current(): TFile {
    return this.#file;
  }

  override onOpen(): void {
    openWindows.push(this);
    this.modalEl.addClass('buba-base-peek');
    if (this.#layer) {
      this.modalEl.addClass('is-layer');
      this.containerEl.addClass('buba-row-layer');
      this.#giveWay();
    }
    // Back and forward as in Obsidian's own history: Alt+← / Alt+→ outside a text, and the mouse's side buttons.
    const travel = (dir: -1 | 1) => (): boolean => {
      if (inText()) return true;
      this.#travel(dir);
      return false;
    };
    this.scope.register(['Alt'], 'ArrowLeft', travel(-1));
    this.scope.register(['Alt'], 'ArrowRight', travel(1));
    this.modalEl.addEventListener('mouseup', (e) => {
      // The phone layer already receives the side button via onHistoryBack. A second trip would skip a row.
      if (this.#layer && e.button === 3) return;
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      e.stopPropagation();
      this.#travel(e.button === 3 ? -1 : 1);
    });
    // Ctrl+Z in the window takes back what was done in the bases (A4), outside a text.
    bindHistoryKeys(this.scope);
    if (this.opts.siblings) {
      // Outside a text; the title takes no such keys, so they step from it too.
      const key = (dir: -1 | 1) => (): boolean => {
        const el = activeDocument.activeElement;
        if (inText() && !(isA(el, HTMLElement) && el.matches('.buba-base-page-title'))) return true;
        this.#step(dir);
        return false;
      };
      this.scope.register(STEP_MODS, 'K', key(-1));
      this.scope.register(STEP_MODS, 'J', key(1));
    }
    if (this.opts.spaceCloses) this.#spaceCloses();
    this.#show(this.opts);
  }

  /**
   * A link in the layer's text to a note, a section page or any file but a row opens it in the tab under the layer, as
   * Obsidian's links do (final review of 1.4.0, S2): the layer gives way at once, so the note is seen when tapped, and
   * the row it showed becomes a step of the tab's history between the list and the note — the tab's Back comes from
   * the note to the row's page, and from it to the list. A row's link stays in the layer (`openRow` → `go`).
   */
  #giveWay(): void {
    const workspace = this.app.workspace;
    const under = workspace.getActiveFile();
    this.#fileRef = workspace.on('file-open', (file) => {
      if (!givesWayTo(file, under, this.#file, this.#keepsLayer)) return;
      const row = this.#file;
      this.close();
      this.#leftFor?.(file, row);
    });
  }

  /**
   * Space closes the window it opened (G02 review UI3) while the focus is where opening put it: the page itself, no
   * caret (F6) — or the window, a value. Once a field has the focus, by a click or Tab, the title too, Space is
   * typing, as in Notion (G02 review R2: a click into the title, then Space, closed the window).
   */
  #spaceCloses(): void {
    this.modalEl.addEventListener(
      'keydown',
      (e) => {
        if (e.code !== 'Space' || e.isComposing || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
        const el = activeDocument.activeElement;
        if (isA(el, HTMLElement) && el.closest(TAKES_SPACE)) return;
        e.preventDefault();
        e.stopPropagation();
        this.close();
      },
      true,
    );
  }

  /** Obsidian's window puts the caret in its first field, the title, as it opens: an existing row takes it back (F6). */
  override open(): void {
    super.open();
    this.#page?.initialFocus(true);
  }

  override onClose(): void {
    if (this.#fileRef) this.app.workspace.offref(this.#fileRef);
    this.#fileRef = null;
    const at = openWindows.indexOf(this);
    if (at >= 0) openWindows.splice(at, 1);
    this.#page?.unload();
    this.#page = null;
    this.contentEl.empty();
    // The view the window was opened from puts its cursor on the row of its own the window showed last (G20).
    const first = this.#back[0] ?? { db: this.db, file: this.#file, opts: this.opts };
    const own = [...this.#back, { db: this.db, file: this.#file, opts: this.opts }]
      .filter((s) => s.opts === first.opts)
      .at(-1)!;
    first.opts.closed?.(own.file);
  }

  #show(opts: RowModalOpts): void {
    this.#page?.unload();
    this.contentEl.empty();
    this.#page = new RowPage(this.app, this.db, this.#file, this.contentEl, {
      ...opts,
      mode: 'center',
      layer: this.#layer,
      close: () => this.close(),
      back: { can: () => true, go: () => this.onHistoryBack() },
      openHere: (file) => {
        this.close();
        // The base menu opens the underlying live list; a linked row can belong to a different base.
        if (!this.#layer || this.app.workspace.getActiveFile() !== file)
          void this.app.workspace.getLeaf(false).openFile(file);
      },
      step: this.opts.siblings
        ? { near: () => this.#near(), go: (dir) => this.#step(dir), keys: STEP_KEYS }
        : undefined,
      history: {
        can: () => ({ back: this.#back.length > 0, forward: this.#forward.length > 0 }),
        go: (dir) => this.#travel(dir),
      },
    });
    this.#page.load();
  }

  /** The rows before and after this one in the view; `null` at an end, or both when the row left the view. */
  #near(): { prev: TFile | null; next: TFile | null } {
    const order = this.opts.siblings?.() ?? [];
    const i = order.indexOf(this.#file.path);
    const at = (j: number): TFile | null =>
      i < 0 || j < 0 || j >= order.length ? null : this.app.vault.getFileByPath(order[j]!);
    return { prev: at(i - 1), next: at(i + 1) };
  }

  #step(dir: -1 | 1): void {
    const near = this.#near();
    const to = dir < 0 ? near.prev : near.next;
    if (!to) return;
    // A title being typed is saved first: its field saves on leaving.
    const el = activeDocument.activeElement;
    if (isA(el, HTMLElement) && this.contentEl.contains(el)) el.blur();
    this.#file = to;
    // The next row opens as a row opens: no title focused, no discussion shown.
    this.#show({ ...this.opts, focusTitle: false, discussion: undefined });
    this.#page?.initialFocus(true);
  }
}
