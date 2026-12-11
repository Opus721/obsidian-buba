//                                                                                                                
//                                                                                                            
//                                                                                                              
//                                                                                                                 
//                                                                                                               
//                                                                                                                
import { setCrossIcon } from '../../ui/cross-icon.ts';
import { Menu, Notice, Platform, Scope, setIcon, type App, type BasesSortConfig, type TFile } from 'obsidian';
import { noteKey, TITLE_PROP, type FieldSchema, type FieldType } from '../../../core/bases/fields.ts';
import { pickedFor, sharedItems, type KeyedList } from '../../../core/bases/bulk-edit.ts';
import { setOf } from '../../../core/bases/labels.ts';
import { cleanTag, tagList } from '../../../core/bases/tags.ts';
import { parseLink } from '../../../core/bases/links.ts';
import { asList, textValues } from '../../../core/bases/values.ts';
import { byRank, RANK_KEY, rankOf, type Ranked } from '../../../core/bases/rank.ts';
import { NO_VALUE } from '../../../core/bases/groups.ts';
import { closedGroup, planRowDrop, type RowDropPlan } from '../../../core/bases/row-drop.ts';
import { RowSelection, type SelectMods } from '../../../core/bases/selection.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as tp } from '../../../core/i18n/dict/bases-phone.ts';
import type { BasesStore } from '../store.ts';
import { sameValue } from '../../../core/bases/backup.ts';
import {
  DropChanged,
  DropViewLocked,
  waitForSortSave,
  watchDropSort,
  type DropView,
} from '../drop-view-sort.ts';
import { baseRefusalAt, BaseLocked, isNewerBase, refuseBase } from '../read-only.ts';
import { ChoiceModal } from './confirm.ts';
import { PartialDrop, writeDropRanks, type DropRank } from './drop-executor.ts';
import { lockNotice } from './refused.ts';
import { editValue, openSelectPicker } from './cells.ts';
import { popHeader, Popover } from './popover.ts';
import { openStatusPicker } from './status-cell.ts';
import { captureValueAnchor } from './value-anchor.ts';
import type { GroupData, RowDrop, RowPosition } from './ctx.ts';
import { oneRepeatNotice, showRepeatNotes, withRepeatNotes, type Db } from './db.ts';
import { groupArea, sameGroup, trackDrag } from './drag.ts';
import { CellNav, type CursorLayout } from './cell-nav.ts';
import {
  asStep,
  bindHistoryKeys,
  historyOf,
  inText,
  takeBack,
  undoNotice,
  type Change,
  type ChangeRecorder,
} from './history.ts';
import { deleteRows } from './row-delete.ts';
import { moveRows, moveRowsTo } from './row-move.ts';
import { fillGutter, NOT_EDITABLE, rowKey, type NestedEntry } from './rows-layout.ts';

/** Rows and cards that can be chosen (commands.ts has the same). */
export const CHOOSABLE =
  '.buba-base-row[data-buba-open], .buba-base-list-row[data-buba-open], .buba-base-card[data-buba-open]';

/** What the rows need from the view. */
export interface SelectHost {
  readonly app: App;
  readonly db: Db;
  readonly store: BasesStore;
  /** An aggregate resolves every selected row and every writable group in that row's own source. */
  sources?: {
    db(file: TFile): Db | null;
    groupProperty(file: TFile, group: GroupData): string | null;
    linkKey(file: TFile, path: string): string | null;
  };
  /** The view's element: its rows, its keys, the bar. */
  readonly root: HTMLElement;
  /** Rows shown, in the order shown. */
  order(): string[];
  boardOrder?(card: HTMLElement): { paths: string[]; at: number } | undefined;
  /** The view has no sort: dragging a row changes the manual order. */
  manual(): boolean;
  dropView?(): DropView | null;
  activeDropView?(): object;
  sortDrop?(): ActiveDropView | undefined;
  openDropSort?(done: (removed: boolean) => void): (() => void) | null;
  selectionChanged?(): void;
  onDropViewChanged?(changed: () => void): () => void;
  scroller?(): HTMLElement | null;
  sortLocked?(): boolean;
  nested?(): boolean;
  dropContextRows?(group: GroupData | null): readonly NestedEntry[];
  dropContextGroups?(path: string): ReadonlySet<string> | undefined;
  dropDepth?(path: string, group: GroupData | null): number | null;
  current?(): boolean;
  /** The group of a drawn item — a row's copy, a header, a «New» line — by its key (`data-vkey`). */
  groupAt(vkey: string | undefined): GroupData | null;
  /** The groups a row is drawn in: one for each of its values a list is grouped by. */
  groupsOf(path: string): GroupData[];
  /**
   * What a group writes into a row moved there: its property (`null` — none, a second level's group) and whether it
   * takes rows from other groups at all (`closedGroup`); `null` — the view is not grouped.
   */
  grouping(g: GroupData): { prop: string | null; closed: boolean } | null;
  /** Properties shown in the view, in order. */
  shown(): string[];
  /** Draws the rows again (their chosen look, a new order). */
  redraw(): void;
  /** «Duplicate»: a copy of each of `files` under it. */
  duplicate(files: TFile[]): void;
  /** The table or list shown, for the keyboard's cursor; `null` — a board. */
  layout(): CursorLayout | null;
  /** A row's place in `order()`; −1 — not shown. */
  indexOf(path: string): number;
  /**
   * Opens a row in the window in the center (Space), and where the view opens rows (Enter in a list); `closed` —
   * the row the window shows as it closes.
   */
  peek(file: TFile, closed: (file: TFile) => void): void;
  open(file: TFile): void;
  /** A cell as text, as the view's export says it (Ctrl+C). */
  cellText(file: TFile, prop: string): string;
}

/**
 * What a group of a view writes into a row dropped there (`SelectHost.grouping`): `groupBy` — the view's group
 * property, `typeOf` — a property's type. A second level's group writes nothing (its own rows reorder among
 * themselves); a formula or a file's own property is no note's and is closed, as a rollup is (review of B3, M1);
 * `null` — the view is not grouped.
 */
export function viewGrouping(
  g: GroupData,
  groupBy: string | null,
  typeOf: (prop: string) => FieldType,
): { prop: string | null; closed: boolean } | null {
  if (g.sub) return { prop: null, closed: true };
  const prop = g.prop ?? groupBy;
  if (!prop) return null;
  return { prop, closed: noteKey(prop) === null || closedGroup(g, typeOf(prop)) };
}

interface ActiveDropView {
  target: DropView;
  config: object;
  sort: readonly BasesSortConfig[];
  labels: string[];
  state: string;
}

export class RowsController {
  readonly selection = new RowSelection();
  readonly #host: SelectHost;
  readonly #scope: Scope;
  /** The keyboard's cursor of a table or list (G20). */
  readonly #nav: CellNav;
  #pushed = false;
  #bar: HTMLElement | null = null;
  /** The sorted view said once why its rows keep their places when carried (G02 review R3). */
  #toldSorted = false;
  #confirm: ChoiceModal<boolean> | null = null;
  #dropInProgress = false;
  #pending: AbortController | null = null;
  #closeSort: (() => void) | null = null;
  #isPendingCurrent: (() => boolean) | null = null;
  #destroyed = false;
  #phoneSelection = false;

  constructor(host: SelectHost) {
    this.#host = host;
    this.#scope = new Scope(host.app.scope);
    this.#nav = new CellNav({
      app: host.app,
      db: host.db,
      root: host.root,
      selection: this.selection,
      layout: () => host.layout(),
      refresh: () => this.refresh(),
      peek: (file, closed) => host.peek(file, closed),
      open: (file) => host.open(file),
      cellText: (file, prop) => host.cellText(file, prop),
      indexOf: (path) => host.indexOf(path),
    });
    // First: a key the cursor does not take goes on to the keys below (`undefined` — Obsidian's next handler).
    this.#scope.register(null, null, (e) => this.#nav.key(e));
    // The view's module's own stack (engine.md E7): Ctrl+Z in a tracker view never takes back an edit in Bases.
    bindHistoryKeys(this.#scope, () => this.#selectAll(), historyOf(host.db.store));
    this.#scope.register([], 'Escape', () => {
      if (this.#pending) {
        this.#cancelPending();
        return false;
      }
      if (this.#phoneSelection) {
        this.setPhoneSelection(false);
        return false;
      }
      if (inText() || !this.selection.size) return true;
      this.clear();
      return false;
    });
    // Ctrl+D duplicates the chosen rows, as in Notion.
    this.#scope.register(['Mod'], 'D', () => {
      if (inText() || !this.selection.size) return true;
      const files = this.chosenFiles();
      if (files.length && this.writable(files)) this.#host.duplicate(files);
      return false;
    });
    for (const key of ['Delete', 'Backspace'])
      this.#scope.register([], key, () => {
        if (inText() || !this.selection.size) return true;
        this.deleteChosen();
        return false;
      });
  }

  /** Listens on the view's element: focus for the keys, Ctrl and Shift clicks for choosing. */
  attach(register: (el: HTMLElement, type: string, fn: (e: Event) => void, capture?: boolean) => void): void {
    const root = this.#host.root;
    root.tabIndex = -1;
    this.#nav.attach(register);
    register(root, 'focusin', () => this.#push());
    register(root, 'focusout', (e) => {
      const to = (e as FocusEvent).relatedTarget as Node | null;
      if (!to || !root.contains(to)) this.#pop();
      // A focused control drawn anew (the status checkbox of a row just ticked) leaves the focus on the page's
      // body: the view takes it back, so Ctrl+Z undoes the tick at once (acceptance 31.10, S4-9).
      const from = e.target as HTMLElement;
      if (to) return;
      window.setTimeout(() => {
        const now = activeDocument.activeElement;
        // The view took the focus before the field it came from was gone (Tab out of a cell): the field's focusout
        // came last and closed the view's keys under the focus — Ctrl+Z, Delete and Ctrl+A were dead (audit 31.10).
        if (now && root.contains(now) && !inText()) {
          this.#push();
          return;
        }
        if (from.isConnected || !root.isConnected) return;
        if (now && now !== activeDocument.body) return;
        root.focus({ preventScroll: true });
      }, 0);
    });
    // A press in the view (not in a text or a control) takes the focus, so the view's keys work.
    register(
      root,
      'pointerdown',
      (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('input, textarea, select, [contenteditable="true"], a, button')) return;
        if (!root.contains(activeDocument.activeElement)) root.focus({ preventScroll: true });
      },
      true,
    );
    // Bases' own box around the view has an empty strip below it (its bottom padding): a press there is a press in
    // the view, not a focus on Bases' box, which would leave the view's keys (Ctrl+Z) dead until a click on a row
    // (acceptance 31.10, S4-9).
    const box = root.parentElement;
    if (box)
      register(box, 'mousedown', (e) => {
        if (e.target !== box) return;
        e.preventDefault();
        root.focus({ preventScroll: true });
      });
    // Ctrl (Cmd) and Shift clicks choose rows and never open or edit: the new tab is the middle button.
    register(
      root,
      'click',
      (e) => {
        const ev = e as MouseEvent;
        const mod = ev.ctrlKey || ev.metaKey;
        const phone = this.#phoneSelection && Platform.isPhone;
        if (!phone && !mod && !ev.shiftKey) return;
        const target = ev.target as HTMLElement;
        if (!phone && target.closest('input, textarea, .buba-base-gutter')) return;
        const row = target.closest<HTMLElement>(CHOOSABLE);
        const path = row?.dataset.bubaOpen;
        if (!row || !path || !root.contains(row) || row.closest('.buba-base') !== root) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.choose(path, { toggle: mod || phone, range: ev.shiftKey && !phone }, row.dataset.vkey, row);
      },
      true,
    );
  }

  destroy(): void {
    this.#destroyed = true;
    this.#cancelPending();
    this.#pop();
    this.#bar?.remove();
  }

  #push(): void {
    if (this.#pushed) return;
    this.#pushed = true;
    this.#host.app.keymap.pushScope(this.#scope);
  }

  #pop(): void {
    if (!this.#pushed) return;
    this.#pushed = false;
    this.#host.app.keymap.popScope(this.#scope);
  }

  /**
   * A click with `mods` (or the row's checkbox: a toggle); `key` — the row drawn that was clicked: a note grouped
   * twice is in the order twice, and a range goes from that place.
   */
  choose(path: string, mods: SelectMods, key?: string, row?: HTMLElement): void {
    const board = row && this.#host.boardOrder?.(row);
    const order = board?.paths ?? this.#host.order();
    const at = board?.at ?? (key ? this.#host.layout()?.rows().indexOf(key) : undefined);
    const indexOf = this.#host.layout()
      ? (p: string) => this.#host.indexOf(p)
      : (p: string) => order.indexOf(p);
    if (this.selection.click(path, order, mods, indexOf, at)) this.refresh();
    this.#nav.placeRow(path, key);
    this.#host.root.focus({ preventScroll: true });
  }

  /** Return from a draft without entering an editor or opening a card. */
  focusCreated(path: string, target: HTMLElement): void {
    if (Platform.isPhone) return;
    if (!this.#host.layout()) {
      this.choose(path, {});
      return;
    }
    this.clear();
    this.#host.root.addClass('is-kbd');
    this.#nav.placeRow(path, target.closest<HTMLElement>('[data-vkey]')?.dataset.vkey, target.dataset.prop);
    this.#host.root.focus({ preventScroll: true });
  }

  /** The keyboard cursor's look on a row just drawn, by its key. */
  markCursor(el: HTMLElement, key: string): void {
    this.#nav.mark(el, key);
  }

  /** The header's checkbox: every row, or none when every row is chosen. */
  toggleAll(): void {
    const order = this.#host.order();
    if (!this.selection.all(order)) this.selection.clear();
    this.refresh();
    //                                                                                                      
    this.#host.root.focus({ preventScroll: true });
  }

  #selectAll(): boolean {
    const order = this.#host.order();
    if (!order.length) return false;
    this.selection.all(order);
    this.refresh();
    return true;
  }

  get phoneSelection(): boolean {
    return this.#phoneSelection;
  }

  setPhoneSelection(on: boolean): void {
    if (on === this.#phoneSelection) return;
    this.#phoneSelection = on;
    this.#host.root.toggleClass('is-phone-selecting', on);
    if (!on) {
      this.selection.clear();
      for (const row of this.#host.root.querySelectorAll<HTMLElement>(CHOOSABLE))
        row.removeAttribute('aria-selected');
    }
    this.refresh();
  }

  clear(): void {
    if (this.selection.clear()) this.refresh();
  }

  /** New data: rows no longer shown are no longer chosen. */
  sync(): void {
    // Nothing chosen: the order is not asked (the layout makes it on first need, G40).
    if (this.selection.size && this.selection.keep(this.#host.order())) this.refresh();
    else this.#marks();
    this.#nav.sync();
  }

  /** The chosen look on the drawn rows, the header's checkbox and the bar. */
  refresh(): void {
    this.#marks();
    this.#showBar();
    // Rows chosen or let go: the cursor becomes a row, or a cell again.
    this.#nav.sync();
    this.#host.selectionChanged?.();
  }

  #marks(): void {
    this.checkDropContext();
    const root = this.#host.root;
    for (const el of root.querySelectorAll<HTMLElement>(CHOOSABLE)) {
      // Rows chosen: every row shows its box (view.css `has-selection`), so a margin not drawn yet is drawn now.
      if (this.selection.size) fillGutter(el);
      const on = this.selection.has(el.dataset.bubaOpen ?? '');
      el.toggleClass('is-selected', on);
      if (this.#phoneSelection) el.setAttribute('aria-selected', String(on));
      const box = el.querySelector<HTMLInputElement>(':scope > .buba-base-gutter input');
      if (box) box.checked = on;
    }
    root.toggleClass('has-selection', this.selection.size > 0);
    const all = root.querySelector<HTMLInputElement>('.buba-base-head .buba-base-gutter input');
    if (all) {
      const n = this.selection.size ? new Set(this.#host.order()).size : 0;
      all.checked = n > 0 && this.selection.size >= n;
      all.indeterminate = this.selection.size > 0 && this.selection.size < n;
    }
  }

  /** The files of the chosen rows, in the order shown. */
  chosenFiles(): TFile[] {
    const vault = this.#host.app.vault;
    return this.selection
      .ordered(this.#host.order())
      .map((p) => vault.getFileByPath(p))
      .filter((f): f is TFile => !!f);
  }

  // ---------- the bar of the chosen rows ----------

  #showBar(): void {
    const n = this.selection.size;
    if (!n || Platform.isPhone) {
      this.#bar?.remove();
      this.#bar = null;
      return;
    }
    const bar = this.#bar ?? this.#host.root.createDiv({ cls: 'buba-base-select-bar' });
    this.#bar = bar;
    bar.empty();
    // The bar covers the view's head: its «←» stands in the bar, on the place of Obsidian's own, and goes back as it
    //                        
    const nav = backButtonOf(bar);
    if (nav) {
      const back = bar.createEl('button', {
        cls: 'buba-base-select-btn mod-icon mod-back',
        attr: { 'aria-label': nav.getAttr('aria-label') ?? '' },
      });
      setIcon(back, 'arrow-left');
      back.toggleClass('is-disabled', nav.hasClass('is-disabled') || nav.getAttr('aria-disabled') === 'true');
      back.addEventListener('click', (e) => {
        e.stopPropagation();
        nav.click();
      });
    }
    bar.createSpan({ cls: 'buba-base-select-count', text: t('rowsChosen', { count: n }) });
    const button = (icon: string, label: string, run: (el: HTMLElement) => void, warning = false) => {
      const b = bar.createEl('button', { cls: 'buba-base-select-btn' + (warning ? ' is-danger' : '') });
      setIcon(b.createSpan({ cls: 'buba-base-select-icon' }), icon);
      b.createSpan({ text: label });
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        run(b);
      });
    };
    const files = this.#host.sources ? this.chosenFiles() : [];
    const locked = !this.writable(files);
    if (!locked && this.commonDb(files)) button('pencil', t('editPropertyOfAll'), (b) => this.editMenu(b));
    if (!locked) button('copy', t('itemDuplicate'), () => this.#host.duplicate(this.chosenFiles()));
    if (!locked && this.commonDb(files)) button('folder-input', t('moveTo'), () => this.moveChosen());
    if (!locked) button('trash-2', t('deleteChosen'), () => this.deleteChosen(), true);
    const close = bar.createEl('button', {
      cls: 'buba-base-select-btn mod-icon mod-close',
      attr: { 'aria-label': t('clearChoice') },
    });
    setCrossIcon(close);
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      this.clear();
    });
    centerOnHeader(bar);
  }

  /** «Edit property» of the bar: the menu under its button, the editor at the bar. */
  editMenu(anchor: HTMLElement): void {
    const r = anchor.getBoundingClientRect();
    // A phone has its actions in the external toolbar; the owning base remains behind the sheet.
    this.editProperty(this.chosenFiles(), { x: r.left, y: r.bottom + 4 }, this.#bar ?? this.#host.root);
  }

  /** A row command opens at the menu point; a selection command opens over its bar. */
  editProperty(files: readonly TFile[], at: { x: number; y: number }, source: HTMLElement): void {
    if (!files.length) return;
    const { root } = this.#host;
    const db = this.commonDb(files);
    if (!db) return;
    const bar = source === this.#bar;
    const selection = this.selection.version;
    const scope = db.view.valuePickerScope?.();
    const key = source.dataset.vkey;
    const original = files.map((file) => ({ file, path: file.path }));
    const current = (): HTMLElement | null => {
      if (
        this.#destroyed ||
        !root.isConnected ||
        db.view.gone?.() ||
        db.view.valuePickerScope?.() !== scope ||
        original.some(({ file, path }) => db.app.vault.getFileByPath(path) !== file) ||
        this.commonDb(files) !== db
      )
        return null;
      if (bar || source === root)
        return this.selection.version === selection ? (bar ? this.#bar : root) : null;
      const sameRow = (el: HTMLElement) =>
        el.closest('.buba-base') === root &&
        el.dataset.bubaOpen === original[0]!.path &&
        el.dataset.vkey === key;
      if (source.isConnected && sameRow(source)) return source;
      const matches = [...root.querySelectorAll<HTMLElement>(CHOOSABLE)].filter(sameRow);
      return matches.length === 1 ? matches[0]! : null;
    };
    const shown = this.#host.sources ? [] : this.#host.shown();
    const props = [...shown, ...db.knownProps().filter((p) => !shown.includes(p))];
    const m = new Menu();
    for (const p of props) {
      const { type, id } = db.schema(p);
      if (p === TITLE_PROP || p.startsWith('file.') || NOT_EDITABLE.includes(type) || type === 'files')
        continue;
      m.addItem((i) =>
        i.setTitle(db.displayName(p)).onClick(() => {
          const live = current();
          if (!live || db.rowRefused() || db.schema(p).type !== type || db.schema(p).id !== id) return;
          // A card's compact values also have the full-size row menu. Its hidden anchor can place a picker,
          // but a text box needs a visible sheet of its own.
          if (
            Platform.isPhone &&
            live.hasClass('buba-base-card') &&
            ['text', 'number', 'url', 'email', 'phone'].includes(type)
          ) {
            const label = db.displayName(p);
            const pop = new Popover(db.app, live, 'buba-base-menu buba-base-card-value-editor');
            pop.el.setAttrs({ role: 'dialog', 'aria-label': label });
            popHeader(pop.el, label);
            const value = pop.el.createDiv({ cls: 'buba-base-card-value-control' });
            pop.onClose = () => {
              if (value.hasClass('is-editing'))
                value.querySelector('.buba-base-input')?.dispatchEvent(new Event('blur'));
            };
            editValue(
              db,
              value,
              files[0]!,
              p,
              () => {
                pop.close();
                if (!this.#destroyed) this.#host.redraw();
              },
              undefined,
              pop,
            );
            value.querySelector('.buba-base-input')?.setAttribute('aria-label', label);
            return;
          }
          const cell = bar
            ? live.createDiv({ cls: 'buba-base-select-edit' })
            : live.ownerDocument.body.createDiv({
                cls: 'buba-base-edit-at',
                attr: { style: `left:${at.x}px;top:${at.y}px` },
              });
          const edit = files.length > 1 ? allRows(db, files) : db;
          const done = () => {
            cell.remove();
            if (!this.#destroyed) this.#host.redraw();
          };
          if (type === 'select' || type === 'multi' || type === 'status') {
            const back = captureValueAnchor(db, live, files[0]!, p, () =>
              db.baseLocked() ? null : current(),
            );
            const picker = type === 'status' ? openStatusPicker : openSelectPicker;
            picker(edit, cell, files[0]!, p, done, undefined, back);
          } else editValue(edit, cell, files[0]!, p, done);
        }),
      );
    }
    m.showAtPosition(at);
  }

  commonDb(files: readonly TFile[]): Db | null {
    const { sources, db } = this.#host;
    if (!sources) return db;
    const first = files[0] && sources.db(files[0]);
    return first && files.every((file) => sources.db(file) === first) ? first : null;
  }

  writable(files: readonly TFile[]): boolean {
    const { sources, db } = this.#host;
    return sources
      ? files.length > 0 && files.every((file) => sources.db(file)?.baseLocked() === false)
      : !db.baseLocked();
  }

  deleteChosen(files = this.chosenFiles()): void {
    if (!files.length || !this.writable(files)) return;
    deleteRows(this.#host.app, this.#host.store, files, () => {
      this.clear();
      this.refocus();
    });
  }

  moveChosen(files = this.chosenFiles()): void {
    if (!files.length || !this.writable(files)) return;
    moveRowsTo(this.#host.app, this.#host.store, files, () => this.refocus());
  }

  /**
   * The focus back in the view after a window over it (a confirmation, «Move to…») closed and left it nowhere:
   * Obsidian gives it back to what had it, and that was the bar's button, gone with the rows.
   */
  refocus(): void {
    const root = this.#host.root;
    const now = activeDocument.activeElement;
    if (root.isConnected && (!now || now === activeDocument.body)) root.focus({ preventScroll: true });
  }

  // ---------- dragging rows ----------

  /** A press on a row's grip: the chosen rows (or this one) follow the pointer. */
  drag(down: PointerEvent, path: string): void {
    if ((!this.#host.sources && this.#host.db.rowRefused()) || this.#dropInProgress) return;
    let ghost: HTMLElement | null = null;
    let line: HTMLElement | null = null;
    let area: HTMLElement | null = null;
    let status: HTMLElement | null = null;
    let announced = '';
    let target: Drop | null = null;
    let lit: HTMLElement | null = null;
    const host = this.#host;
    const doc = host.root.doc;
    // The copy whose grip was pressed: a row of several values is drawn in each of their groups, and leaves this one.
    const from = host.groupAt(
      (down.target as HTMLElement | null)?.closest<HTMLElement>('[data-vkey]')?.dataset.vkey,
    );
    // A row that is not chosen goes alone and becomes the selection once the pointer moves.
    const ROWS = '.buba-base-row[data-buba-open], .buba-base-list-row[data-buba-open]';
    let dim: HTMLElement[] = [];
    let files: TFile[] = [];
    let source: ((to: GroupData) => boolean) | undefined;
    const dragView = host.activeDropView?.();
    let dragRefused = false;
    trackDrag(down, {
      start: () => {
        this.#cancelPending();
        if (!this.selection.has(path) && this.selection.click(path, [path])) this.refresh();
        files = this.chosenFiles();
        dragRefused = this.#rowRefused() || !this.writable(files);
        if (dragRefused || !files.length) return;
        const destinations = new WeakMap<GroupData, boolean>();
        source = (to) => {
          const known = destinations.get(to);
          if (known !== undefined) return known;
          const incoming = this.#incoming(files, path, from, to);
          destinations.set(to, incoming);
          return incoming;
        };
        dim = [...host.root.querySelectorAll<HTMLElement>(ROWS)].filter((r) =>
          this.selection.has(r.dataset.bubaOpen ?? ''),
        );
        for (const r of dim) r.addClass('is-carried');
        const n = files.length;
        ghost = doc.body.createDiv({ cls: 'buba-base-row-ghost', attr: { 'aria-hidden': 'true' } });
        status = doc.body.createDiv({
          cls: 'buba-base-row-drag-status',
          attr: { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
        });
        ghost.setText(n > 1 ? t('rowsChosen', { count: n }) : host.db.title(files[0]!) || t('untitled'));
      },
      move: (e) => {
        ghost?.setCssStyles({ transform: `translate(${e.clientX + 12}px, ${e.clientY + 8}px)` });
        if (dragRefused) return;
        target = this.#dropAt(e.clientX, e.clientY, from, files, path, source);
        const key =
          target?.kind === 'row'
            ? JSON.stringify([target.path, target.after, target.g?.key])
            : target?.kind === 'group'
              ? target.g.key
              : '';
        if (announced !== key) {
          announced = key;
          status?.setText(this.#dropLabel(target));
        }
        lit?.removeClass('is-drop-target');
        lit = target?.kind === 'base' ? target.el : null;
        lit?.addClass('is-drop-target');
        // A group target lights the group; a positional target shows the shared horizontal line.
        const box = target?.kind === 'group' ? this.#groupArea(target.g) : null;
        if (box) {
          area ??= doc.body.createDiv({ cls: 'buba-base-drop-group' });
          area.setCssStyles({
            top: `${box.top}px`,
            left: `${box.left}px`,
            width: `${box.width}px`,
            height: `${box.height}px`,
          });
        } else {
          area?.remove();
          area = null;
        }
        if (target?.kind === 'row') {
          line ??= doc.body.createDiv({ cls: 'buba-base-drop-line' });
          const r = target.el.getBoundingClientRect();
          const sc = host.scroller?.()?.getBoundingClientRect() ?? host.root.getBoundingClientRect();
          const left = Math.max(r.left, sc.left);
          const right = Math.min(r.right, sc.right);
          line.setCssStyles({
            top: `${(target.after ? r.bottom : r.top) - 1}px`,
            left: `${left}px`,
            width: `${Math.max(0, right - left)}px`,
          });
        } else {
          line?.remove();
          line = null;
        }
      },
      end: (e) => {
        for (const r of dim) r.removeClass('is-carried');
        ghost?.remove();
        status?.remove();
        line?.remove();
        area?.remove();
        lit?.removeClass('is-drop-target');
        if (!e || dragRefused || !files.length || this.#destroyed) return;
        if (dragView && host.activeDropView?.() !== dragView) return;
        const reached = this.#dropAt(e.clientX, e.clientY, from, files, path);
        // A concurrent redraw may move the pointer over a different destination. Never silently retarget the drop.
        if (!sameTarget(target, reached) || !reached) return;
        target = reached;
        if (target.kind === 'context') new Notice(t('rowDropContext'));
        else if (target.kind === 'base') void moveRows(host.app, host.store, files, target.baseId);
        else if (target.kind === 'group')
          void this.dropChosen(files, path, from, { kind: 'group', g: target.g }, true);
        else
          void this.dropChosen(files, path, from, {
            kind: 'row',
            path: target.path,
            g: target.g,
            after: target.after,
          });
      },
    });
  }

  /**
   * Where a drop at a point lands: a row of this view, a view of another base, a base in the tree. A row of a group
   * that takes none from `from` (a rollup's, «Others») is no place. A header or «New» is a group target.
   */
  #dropAt(
    x: number,
    y: number,
    from: GroupData | null,
    files: TFile[],
    carried: string,
    incoming = (to: GroupData) => this.#incoming(files, carried, from, to),
  ): Drop | null {
    const root = this.#host.root;
    const el = root.doc.elementFromPoint(x, y);
    if (!el) return null;
    if (this.#host.sources) {
      if (el.closest('.buba-base') !== root || !from) return null;
      const target = el.closest<HTMLElement>('[data-vkey]');
      const group = target && this.#host.groupAt(target.dataset.vkey);
      return target && group && this.aggregateTarget(files, carried, from, group)
        ? { kind: 'group', g: group, el: target }
        : null;
    }
    const own = this.#host.db.baseId;
    const tree = el.closest<HTMLElement>('.buba-section-row[data-kind="base"][data-id]');
    if (tree && tree.dataset.id !== own) return { kind: 'base', baseId: tree.dataset.id!, el: tree };
    const view = el.closest<HTMLElement>('.buba-base[data-buba-base]');
    if (view && view !== root) {
      const id = view.dataset.bubaBase!;
      return id && id !== own ? { kind: 'base', baseId: id, el: view } : null;
    }
    if (view !== root) return null;
    const groupItem = el.closest<HTMLElement>('.buba-base-group-head, .buba-base-add');
    if (groupItem) {
      const g = this.#host.groupAt(groupItem.dataset.vkey);
      return g && this.takes(from, g) && incoming(g) && this.#writableGroup(g)
        ? { kind: 'group', g, el: groupItem }
        : null;
    }
    const ROWS = '.buba-base-row[data-buba-open], .buba-base-list-row[data-buba-open]';
    // The strip of grips and checkboxes left of the cells (and the room right of them) is the view's, not a row's:
    // there a drop takes the row at that height, as over the cells (acceptance 31.10, second pass).
    const scroll = this.#host.scroller?.()?.getBoundingClientRect();
    if (scroll && (x < scroll.left || x >= scroll.right || y < scroll.top || y >= scroll.bottom)) return null;
    if (el.closest('.buba-base-head, .buba-base-summary')) return null;
    const row = el.closest<HTMLElement>(ROWS) ?? rowAtHeight(root.querySelectorAll<HTMLElement>(ROWS), y);
    const path = row?.dataset.bubaOpen;
    if (!row || !path) return null;
    const g = this.#host.groupAt(row.dataset.vkey);
    if (!this.takes(from, g)) return null;
    const crosses = !!g && incoming(g);
    if (g && crosses && !this.#writableGroup(g)) return null;
    if (!this.#host.manual() && g && crosses) return { kind: 'group', g, el: row };
    if (files.some((f) => f.path === path)) return null;
    const position = this.#position(files, carried, path, from, g);
    if (position === 'context') return { kind: 'context', path, g };
    if (position === 'unavailable') return null;
    const r = row.getBoundingClientRect();
    return { kind: 'row', path, g, el: row, after: y > r.top + r.height / 2 };
  }

  /**
   * Chosen rows dropped by the mouse before or after a row of the view (`carried` — the one whose grip was pressed,
   * from its copy in group `from`): into that row's group (the group's value written, as on the board), and in a view
   * without a sort into that place of the manual order. One step of undo.
   */
  async dropChosen(
    files: TFile[],
    carried: string,
    from: GroupData | null,
    at: RowDrop,
    groupOnly = false,
  ): Promise<void> {
    const host = this.#host;
    const paths = files.map((f) => f.path);
    const first = paths.includes(carried) ? carried : paths[0];
    if (!first) return;
    if (this.#rowRefused() || this.#dropInProgress) return;
    if (host.sources) {
      const to = at.g;
      if (at.kind !== 'group' || !to || !this.aggregateTarget(files, first, from, to)) return;
      this.#dropInProgress = true;
      try {
        await historyOf(host.store).batch(async (step) => {
          const changes = files.map((file) => ({ file, leaves: this.#source(file.path, first, from, to) }));
          for (const { file, leaves } of changes) {
            if (leaves === to.key) continue;
            const db = host.sources!.db(file);
            const prop = host.sources!.groupProperty(file, to);
            if (!db || !prop || db.rowRefused()) throw new DropChanged();
            await db.moveToGroup(file, prop, leaves, to.key, to.sample, step, (p) =>
              host.sources!.linkKey(file, p),
            );
          }
        });
      } catch (error) {
        new Notice(t('saveFailed'));
        console.error('Buba: task group change failed', error);
      } finally {
        this.#dropInProgress = false;
        if (!this.#destroyed) host.redraw();
      }
      return;
    }
    if (
      files.some(
        (f) => host.app.vault.getFileByPath(f.path) !== f || host.store.baseIdOf(f.path) !== host.db.baseId,
      )
    )
      return;
    if (!this.#takesSet(files, first, from, at.g)) return;
    if (at.kind === 'row') {
      if (!host.manual() && at.g && this.#incoming(files, first, from, at.g)) {
        at = { kind: 'group', g: at.g };
        groupOnly = true;
      } else {
        if (paths.includes(at.path) || !this.#canPosition(files, first, at.path, from, at.g)) return;
        if (!host.manual()) {
          await this.#sortedDrop(files, first, from, at);
          return;
        }
      }
    }
    const planned = this.#planDrop([first, ...paths.filter((p) => p !== first)], from, at);
    const writable = at.g && host.grouping(at.g);
    const into =
      planned.into ??
      (writable && !writable.closed && writable.prop && at.g && this.#incoming(files, first, from, at.g)
        ? { g: at.g, prop: writable.prop }
        : null);
    const plan = groupOnly ? { ...planned.plan, keys: [] } : planned.plan;
    if (!into && !plan.keys.length) return;
    const source = (p: string) => this.#source(p, first, from, into?.g ?? null);
    // The keyboard's cursor on a row that leaves its group goes with it: its copy there is drawn under a new key.
    // Told before the write: the view redraws as each write lands, and a cursor whose row is gone stands on the row
    // now at its old place (B3 follow-up).
    const head = this.#nav.headKey();
    if (into && head)
      for (const p of paths)
        if (head === rowKey(source(p), p) && source(p) !== into.g.key)
          this.#nav.follow(head, rowKey(into.g.key, p));
    // A note that refused its write was told by `Db.write`; the view is drawn again from the files either way, as
    // after a finger's drop (G02).
    try {
      await this.#write(files, plan, into, source);
    } catch (error) {
      console.error('Buba: rows not moved', error);
    }
    host.redraw();
  }

  /**
   * A list row a finger dropped on a phone (G30b, rows-touch.ts), from its copy in group `from`: before or after a
   * row, or at the end of a group (its header, its «New» line) — the group's value written as on the board, and in a
   * view without a sort its place in the manual order (`planRowDrop`); one step of undo. A sorted view tells that its
   * sort sets the place.
   */
  async dropRow(path: string, from: GroupData | null, at: RowDrop): Promise<void> {
    const host = this.#host;
    const file = host.app.vault.getFileByPath(path);
    if (!file || this.#rowRefused() || this.#dropInProgress) return;
    if (at.kind === 'row' && !this.#canPosition([file], path, at.path, from, at.g)) return;
    if (at.kind === 'row' && !host.manual() && sameGroup(from, at.g)) {
      await this.dropChosen([file], path, from, at);
      return;
    }
    if (!this.takes(from, at.g)) return;
    const { plan, into } = this.#planDrop([path], from, at);
    if (plan.notice === 'sortedNoReorder') new Notice(t('sortedNoReorder'));
    if (!into && !plan.keys.length) return;
    let step: Change[];
    let notes: string[];
    try {
      ({ result: step, notes } = await withRepeatNotes(() =>
        this.#write([file], plan, into, () => from?.key ?? NO_VALUE),
      ));
    } catch (error) {
      console.error('Buba: row not moved', error);
      host.redraw();
      return;
    }
    host.redraw();
    // A phone has no Ctrl+Z: the notice takes the drop back, as a swipe's does — one notice, the repeating task's
    // when the drop marked one done (review of B3, M2). A value changed — a date, a status — is told; a place changed
    // only is seen where the row was dropped, and a group that wrote nothing says nothing (M1).
    if (notes.length) showRepeatNotes(notes, () => takeBack(step));
    else if (step.some((c) => c.kind === 'value'))
      undoNotice(tp(plan.notice === 'sortedGroupOnly' ? 'sortedGroupOnly' : 'rowMovedToGroup'), () =>
        takeBack(step),
      );
  }

  /**
   * What a drop of rows writes (`planRowDrop`): `paths` — the row carried first, from its copy in group `from`.
   * Groups are told apart by the copy drawn, not by the row: a row of several values (options, relations) is drawn
   * in each of their groups, and a row's last copy stood for all of them — a reorder within «idea» took «money» off
   * the row and said it moved to another group (review of B3, S1).
   */
  #planDrop(
    paths: readonly string[],
    from: GroupData | null,
    at: RowDrop,
  ): { plan: RowDropPlan; into: { g: GroupData; prop: string } | null } {
    const host = this.#host;
    // A second level's group by a key of its own: its key may be a first level's too.
    const id = (g: GroupData) => (g.sub ? `\u0003${g.key}` : g.key);
    const byId = new Map<string, GroupData>();
    const src = from && host.grouping(from);
    const to = at.g;
    const dst = to && host.grouping(to);
    if (from && src) byId.set(id(from), from);
    if (to && dst) byId.set(id(to), to);
    const anchor = at.kind === 'row' && host.nested?.() ? host.app.vault.getFileByPath(at.path) : null;
    const parent = anchor ? host.db.parentRow(anchor) : null;
    const ranked = (list: readonly string[]): Ranked[] =>
      list.flatMap((p) => {
        if (anchor) {
          const f = host.app.vault.getFileByPath(p);
          if (!f || host.db.parentRow(f) !== parent) return [];
        }
        return [{ path: p, key: this.#key(p) }];
      });
    const group = to && dst ? id(to) : null;
    const plan = planRowDrop({
      order: byRank(
        ranked(host.order()),
        (r) => r.key,
        (r) => r.path,
      ),
      moved: paths,
      from: from && src ? id(from) : null,
      // A view not grouped has one group of all its rows: its «New» is the end of the list (follow-up of B3).
      at:
        at.kind === 'row' ? { kind: 'row', path: at.path, group, after: at.after } : { kind: 'group', group },
      groupRows: (key) =>
        byRank(
          ranked((byId.get(key)?.entries ?? []).map((e) => e.file.path)),
          (r) => r.key,
          (r) => r.path,
        ),
      closed: (key) => !this.takes(from, byId.get(key) ?? null),
      manual: host.manual(),
    });
    const into = plan.into !== null && to && dst?.prop ? { g: to, prop: dst.prop } : null;
    return { plan, into };
  }

  /**
   * Whether a row carried from its copy in group `from` may be dropped in group `to`: its own group always; another
   * one when it writes a value of the same property — not «Others», a group of many values, a rollup or a formula
   * (`closedGroup`), not a second level's group or the first level's over it. The list lights only these.
   */
  takes(from: GroupData | null, to: GroupData | null): boolean {
    if (!to || to === from || (from && to.key === from.key && !to.sub === !from.sub)) return true;
    const src = from && this.#host.grouping(from);
    const dst = this.#host.grouping(to);
    return !!dst && !dst.closed && dst.prop !== null && src?.prop === dst.prop;
  }

  /**
   * Whether a row carried from group `from` has a place in group `to`: one that takes it (`takes`), and in a sorted
   * view not its own group (or the one list of a view not grouped) — the sort sets the place there, and a drop would
   * only be refused with a notice after its line was drawn (G02 review R3). No line is drawn where it is not.
   */
  goes(from: GroupData | null, to: GroupData | null): boolean {
    if (!this.takes(from, to)) return false;
    return this.#host.manual() || !sameGroup(from, to);
  }

  /** The area group `g` takes in the view as it is shown (`groupArea`), lit where a sorted view's row goes. */
  #groupArea(g: GroupData) {
    const root = this.#host.root;
    const shown = root.getBoundingClientRect();
    const area = groupArea(
      root.querySelectorAll<HTMLElement>('[data-vkey]'),
      (item) => sameGroup(this.#host.groupAt(item.dataset.vkey), g),
      shown,
    );
    if (!area) return null;
    const clip = this.#host.scroller?.()?.getBoundingClientRect() ?? shown;
    const left = Math.max(area.left, clip.left);
    const right = Math.min(area.left + area.width, clip.right);
    return right > left ? { ...area, left, width: right - left } : null;
  }

  /**
   * A row starts to be carried in a sorted view: why it keeps its place is said as the carrying starts, not after the
   * drop — once while the view is open (G02 review R3). Not grouped, it has no place to go in the view; grouped, it
   * goes to another group only.
   */
  tellSorted(from: GroupData | null): void {
    if (this.#host.manual() || this.#toldSorted) return;
    this.#toldSorted = true;
    new Notice(from && this.#host.grouping(from) ? tp('sortedGroupsOnly') : t('sortedNoReorder'));
  }

  /**
   * The group a dropped row leaves for `to`, by its key: the copy carried's (`carried`, from `from`); for another
   * chosen row its copy in that same group, its only one, or `to` when it is in it already (nothing to write); a row
   * drawn in several other groups keeps them all and gains `to` (`NO_VALUE`).
   */
  #source(path: string, carried: string, from: GroupData | null, to: GroupData | null): string {
    if (path === carried && from) return from.key;
    const copies = this.#host.groupsOf(path);
    const own =
      (from && copies.find((g) => g.key === from.key)) ??
      (copies.length === 1 ? copies[0] : to && copies.find((g) => g.key === to.key));
    return own?.key ?? NO_VALUE;
  }

  /** Writes a drop's plan as one step of undo: each row's group (`source` — the one it leaves), then the places. */
  async #write(
    files: readonly TFile[],
    plan: RowDropPlan,
    into: { g: GroupData; prop: string } | null,
    source: (path: string) => string,
  ): Promise<Change[]> {
    const host = this.#host;
    // The rows' new places are shown at once: drawn first at their old places in the new group, the rows and their
    //                                                                                                              
    const ranks = [...plan.keys].flatMap(([p, key]) => {
      const row = host.app.vault.getFileByPath(p);
      return row ? [{ row, after: { [RANK_KEY]: key } }] : [];
    });
    const was = new Map(ranks.map(({ row }) => [row.path, host.store.frontmatter(row)[RANK_KEY]]));
    const ahead = ranks.length ? host.store.showAhead(ranks) : null;
    return asStep(async (rec) => {
      if (into)
        for (const file of files) {
          const leaves = source(file.path);
          if (leaves !== into.g.key)
            await host.db.moveToGroup(file, into.prop, leaves, into.g.key, into.g.sample, rec);
        }
      for (const [p, key] of plan.keys) {
        const f = host.app.vault.getFileByPath(p);
        if (!f) continue;
        let ok = false;
        try {
          await host.store.write(f, RANK_KEY, key);
          ok = true;
        } finally {
          ahead?.done(f, ok);
        }
        rec.record({
          kind: 'key',
          store: host.store,
          file: f,
          key: RANK_KEY,
          before: was.get(f.path),
          after: key,
        });
      }
    }, historyOf(host.db.store)).finally(() => ahead?.rest());
  }

  #dropLabel(target: Drop | null): string {
    const host = this.#host;
    if (target?.kind === 'row') {
      const file = host.app.vault.getFileByPath(target.path);
      const row = (file && host.db.title(file)) || t('untitled');
      return t(target.after ? 'rowDropAfter' : 'rowDropBefore', { row });
    }
    if (target?.kind === 'group') {
      const label = host.root.doc.createElement('span');
      if (typeof target.g.label === 'function') target.g.label(label);
      const sample = target.g.sample;
      const shownSample = typeof sample === 'string' || typeof sample === 'number' ? String(sample) : '';
      const group = label.textContent || shownSample || target.g.key;
      return t('rowDropInto', { group });
    }
    return '';
  }

  #rowRefused(): boolean {
    const host = this.#host;
    if (this.#destroyed || host.current?.() === false || (!host.sources && host.db.rowRefused())) return true;
    const path = host.dropView?.()?.path;
    const refusal = path ? baseRefusalAt(host.app, path, 'row-write')?.reason : null;
    if (!refusal) return false;
    new Notice(lockNotice(refusal));
    return true;
  }

  #sameActive(from: ActiveDropView, checkSort: boolean): boolean {
    const now = this.#host.sortDrop?.();
    return (
      !this.#destroyed &&
      this.#host.current?.() !== false &&
      !!now &&
      now.target.file === from.target.file &&
      now.target.path === from.target.path &&
      now.target.name === from.target.name &&
      now.state === from.state &&
      (!checkSort || (now.config === from.config && sameValue(now.sort, from.sort)))
    );
  }

  aggregateTarget(files: readonly TFile[], carried: string, from: GroupData | null, to: GroupData): boolean {
    const sources = this.#host.sources;
    return (
      !!sources &&
      !!from?.prop &&
      to.prop === from.prop &&
      this.writable(files) &&
      this.#incoming(files, carried, from, to) &&
      files.every((file) => !!sources.groupProperty(file, to))
    );
  }

  #incoming(files: readonly TFile[], carried: string, from: GroupData | null, to: GroupData): boolean {
    return files.some((f) => this.#source(f.path, carried, from, to) !== to.key);
  }

  #takesSet(files: readonly TFile[], carried: string, from: GroupData | null, to: GroupData | null): boolean {
    if (!this.takes(from, to)) return false;
    if (!to || !this.#incoming(files, carried, from, to)) return true;
    return this.#writableGroup(to);
  }

  #writableGroup(to: GroupData): boolean {
    const destination = this.#host.grouping(to);
    return !!destination?.prop && !destination.closed;
  }

  position(path: string, from: GroupData | null, anchor: string, to: GroupData | null): RowPosition {
    const file = this.#host.app.vault.getFileByPath(path);
    return file && path !== anchor ? this.#position([file], path, anchor, from, to) : 'unavailable';
  }

  #canPosition(
    files: readonly TFile[],
    carried: string,
    anchor: string,
    from: GroupData | null,
    to: GroupData | null,
  ): boolean {
    const result = this.#position(files, carried, anchor, from, to);
    if (result === 'context') new Notice(t('rowDropContext'));
    return result === 'allowed';
  }

  #position(
    files: readonly TFile[],
    carried: string,
    anchor: string,
    from: GroupData | null,
    to: GroupData | null,
  ): RowPosition {
    const host = this.#host;
    if (!host.nested?.()) return 'allowed';
    const file = host.app.vault.getFileByPath(anchor);
    if (!file) return 'unavailable';
    const parent = host.db.parentRow(file);
    if ((parent && !sameGroup(from, to)) || files.some((f) => host.db.parentRow(f) !== parent))
      return 'unavailable';

    if (!host.dropContextRows) return 'allowed';
    const shown = host.dropContextRows(to);
    const depth = host.dropDepth?.(anchor, to);
    // A grey ancestor's rank is ignored, including when it is a boundary for two ordinary siblings.
    if (
      shown.some(
        (row) =>
          row.item.file === file ||
          (row.depth === 0 && depth === 0) ||
          (row.depth === depth && host.db.parentRow(row.item.file) === parent),
      )
    )
      return 'context';

    for (const f of files) {
      const contextGroups = host.dropContextGroups?.(f.path);
      if (!contextGroups?.size) continue;
      const sourceKey = this.#source(f.path, carried, from, to);
      const inSource =
        f.path === carried || from?.key === sourceKey
          ? from
          : host.groupsOf(f.path).find((g) => g.key === sourceKey);
      const copies = inSource !== undefined ? [inSource] : host.groupsOf(f.path);
      if (copies.some((g) => contextGroups.has(g?.key ?? ''))) return 'context';
    }
    return 'allowed';
  }

  #cancelPending(): void {
    this.#pending?.abort();
    this.#pending = null;
    this.#isPendingCurrent = null;
    this.#confirm?.close();
    const closeSort = this.#closeSort;
    this.#closeSort = null;
    closeSort?.();
  }

  /** A new view or deleted anchor invalidates the memory-only drop intent before it can resume. */
  checkDropContext(): void {
    if (this.#isPendingCurrent && !this.#isPendingCurrent()) this.#cancelPending();
  }

  async #askDrop(
    title: string,
    help: readonly string[],
    button: string,
    list: readonly string[] = [],
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      this.#confirm = new ChoiceModal(
        this.#host.app,
        title,
        help,
        [{ text: button, value: true, main: 'cta' }],
        (choice) => {
          this.#confirm = null;
          resolve(choice === true);
        },
        list,
      );
      this.#confirm.open();
    });
  }

  async #sortedDrop(
    files: TFile[],
    carried: string,
    from: GroupData | null,
    at: Extract<RowDrop, { kind: 'row' }>,
  ) {
    const host = this.#host;
    const active = host.sortDrop?.();
    const store = host.store;
    if (!active || !host.openDropSort || !store.supportsRowRankCompare) {
      new Notice(t('sortedNoReorder'));
      return;
    }
    const { target } = active;
    const rowBase = host.db.baseId;
    const selectionVersion = this.selection.version;
    const viewGuard = () => {
      const rowRefused = store.refusal(rowBase, 'row-write');
      if (rowRefused) refuseBase(rowRefused, rowBase);
      const viewRefused = store.refusal(rowBase, 'view-write');
      if (viewRefused) refuseBase(viewRefused, rowBase);
    };
    const captured = files.map((file) => ({ file, path: file.path }));
    const anchor = host.app.vault.getFileByPath(at.path);
    if (!anchor) return;
    const chosen = captured.map((f) => f.path);
    const groupingProp = at.g ? host.grouping(at.g)?.prop : null;
    const parentProp = host.nested?.() ? host.db.subitemsField()?.prop : null;
    const nested = !!host.nested?.();
    const parent = nested ? host.db.parentRow(anchor) : null;
    const context = [...captured, { file: anchor, path: at.path }].map((r) => ({
      ...r,
      groupValue: groupingProp ? structuredClone(host.db.raw(r.file, groupingProp)) : undefined,
      parentValue: parentProp ? structuredClone(host.db.raw(r.file, parentProp)) : undefined,
    }));
    const copyAt = (path: string, group: GroupData | null): GroupData | null => {
      if (!group || !host.grouping(group)) return null;
      const now = host
        .groupsOf(path)
        .find((g) => sameGroup(g, group) && host.grouping(g)?.prop === host.grouping(group)?.prop);
      if (!now) throw new DropChanged();
      return now;
    };
    const current = (checkSort = false) => {
      if (signal.aborted || this.selection.version !== selectionVersion) throw new DropChanged();
      viewGuard();
      if (host.sortLocked?.()) throw new DropChanged(t('rowDropSortLocked'));
      if (!this.#sameActive(active, checkSort)) throw new DropChanged();
      for (const r of context)
        if (
          r.file.path !== r.path ||
          host.app.vault.getFileByPath(r.path) !== r.file ||
          host.indexOf(r.path) < 0 ||
          (groupingProp && !sameValue(host.db.raw(r.file, groupingProp), r.groupValue)) ||
          (parentProp && !sameValue(host.db.raw(r.file, parentProp), r.parentValue))
        )
          throw new DropChanged();
      const src = copyAt(carried, from);
      const dest = copyAt(at.path, at.g);
      if (
        !!host.nested?.() !== nested ||
        (nested && host.db.parentRow(anchor) !== parent) ||
        (dest && this.#incoming(files, carried, src, dest)) ||
        this.#position(files, carried, at.path, src, dest) !== 'allowed'
      )
        throw new DropChanged();
    };
    this.#cancelPending();
    const pending = new AbortController();
    const { signal } = pending;
    this.#pending = pending;
    const offSwitch = host.onDropViewChanged?.(() => this.#cancelPending());
    signal.addEventListener('abort', () => offSwitch?.(), { once: true });
    this.#isPendingCurrent = () => {
      const shown = host.dropView?.();
      return (
        this.selection.version === selectionVersion &&
        !!shown &&
        shown.file === target.file &&
        shown.path === target.path &&
        shown.name === target.name &&
        context.every(({ file, path }) => host.app.vault.getFileByPath(path) === file)
      );
    };
    let saved = false;
    try {
      current(true);
      const diskIsManual = await watchDropSort(host.app, target, () => current());
      current(true);
      if (
        !(await this.#askDrop(
          t('rowDropSortFirst'),
          [t('rowDropSortFirstBody')],
          t('rowDropSortOpen'),
          active.labels,
        ))
      )
        return;
      current(true);
      const removed = await new Promise<boolean>((resolve) => {
        this.#closeSort = host.openDropSort!((removed) => {
          this.#closeSort = null;
          resolve(removed);
        });
        if (!this.#closeSort) resolve(false);
      });
      if (signal.aborted) return;
      current();
      if (!removed || !host.manual()) {
        new Notice(t('rowDropSortStillOn'));
        return;
      }
      const ready = async () => {
        current();
        return host.manual() && (await diskIsManual()) && host.manual();
      };
      while (!(await waitForSortSave(host.app, target.file, signal, ready))) {
        if (
          signal.aborted ||
          !(await this.#askDrop(t('rowDropSortNotSaved'), [t('rowDropSortRetryBody')], t('rowDropSortRetry')))
        )
          return;
      }
      current();
      const row = host.db.title(anchor) || t('untitled');
      if (
        !(await this.#askDrop(
          chosen.length === 1 ? t('rowDropMoveTitle') : t('rowDropMoveTitleMany', { count: chosen.length }),
          [t(at.after ? 'rowDropAfter' : 'rowDropBefore', { row }), t('rowDropMoveBody')],
          t('rowDropMoveApply'),
        ))
      )
        return;
      if (!(await ready())) throw new DropChanged();
      this.#dropInProgress = true;
      const dest = copyAt(at.path, at.g);
      const candidatePaths = new Set(dest ? dest.entries.map(({ file }) => file.path) : host.order());
      const candidates = [];
      for (const path of candidatePaths) {
        const f = host.app.vault.getFileByPath(path);
        if (!f || (nested && host.db.parentRow(f) !== parent)) continue;
        candidates.push({ path, key: this.#key(path) });
      }
      const manual = byRank(
        candidates,
        (r) => r.key,
        (r) => r.path,
      );
      const available = new Set(manual.map((r) => r.path));
      if (!available.has(at.path) || chosen.some((path) => !available.has(path))) throw new DropChanged();
      const plan = planRowDrop({
        order: manual,
        moved: [carried, ...chosen.filter((p) => p !== carried)],
        from: null,
        at: { kind: 'row', path: at.path, group: null, after: at.after },
        groupRows: () => [],
        manual: true,
      });
      const deltas: DropRank[] = [];
      for (const [path, key] of plan.keys) {
        const file = host.app.vault.getFileByPath(path);
        if (!file) throw new DropChanged();
        const before = store.frontmatter(file)[RANK_KEY];
        if (before !== key) deltas.push({ file, path, before, after: key });
      }
      const commitGuard = () => {
        current();
        if (!host.manual()) throw new DropChanged();
      };
      commitGuard();
      const step = await writeDropRanks(
        store,
        deltas,
        () => {
          const refusal = store.refusal(rowBase, 'row-write');
          if (refusal) refuseBase(refusal, rowBase);
        },
        commitGuard,
        ready,
      );
      saved = true;
      if (Platform.isPhone && step.length) undoNotice(t('rowDropMoved'), () => takeBack(step));
    } catch (error) {
      if (signal.aborted && !(error instanceof PartialDrop)) return;
      if (error instanceof DropViewLocked) new Notice(t('rowDropSortLocked'));
      else if (isNewerBase(error)) new Notice(lockNotice('newer-format'));
      else if (error instanceof BaseLocked)
        new Notice(error.reason === 'structure-lock' ? t('rowDropSortLocked') : lockNotice(error.reason));
      else if (error instanceof DropChanged) new Notice(error.message || t('rowDropChanged'));
      else {
        console.error('Buba: sorted drop failed', error);
        new Notice(error instanceof PartialDrop ? error.message : t('saveFailed'));
      }
    } finally {
      if (this.#pending === pending) this.#cancelPending();
      if (saved && !this.#destroyed) host.redraw();
      this.#dropInProgress = false;
    }
  }

  /** A row's place in the manual order. */
  #key(path: string): string {
    const file = this.#host.app.vault.getFileByPath(path);
    if (!file) return path;
    return rankOf(this.#host.store.frontmatter(file)[RANK_KEY], file.basename);
  }
}

type Drop =
  | { kind: 'row'; path: string; g: GroupData | null; el: HTMLElement; after: boolean }
  | { kind: 'group'; g: GroupData; el: HTMLElement }
  | { kind: 'base'; baseId: string; el: HTMLElement }
  | { kind: 'context'; path: string; g: GroupData | null };

function sameTarget(a: Drop | null, b: Drop | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'base' && b.kind === 'base') return a.baseId === b.baseId;
  if (a.kind === 'group' && b.kind === 'group') return sameGroup(a.g, b.g);
  if (a.kind === 'context' && b.kind === 'context') return a.path === b.path && sameGroup(a.g, b.g);
  return (
    a.kind === 'row' && b.kind === 'row' && a.path === b.path && a.after === b.after && sameGroup(a.g, b.g)
  );
}

/** Fields holding a list: «Edit property» of several rows adds and removes items, as Linear's labels do. */
const LIST_TYPES: readonly string[] = ['multi', 'tags', 'relation'];

/* 
                                                                                                                    
                                                                                                                 
                                                                                                                  
                                                                                                               
                                                                           
 */
export function allRows(db: Db, files: readonly TFile[]): Db {
  const first = files[0];
  //                                                                                                                 
  const isList = (prop: string) => {
    const s = db.schema(prop);
    return LIST_TYPES.includes(s.type) && !(s.type === 'relation' && s.limit === 'one');
  };
  // One key for every way an item is written: a relation's link by the note it leads to.
  const keyOf = (prop: string, v: unknown, from: TFile): string => {
    const type = db.schema(prop).type;
    //                                                                                                     
    if (type === 'tags') return (cleanTag(String(v)) ?? String(v)).toLowerCase();
    if (type !== 'relation') return String(v);
    const path = parseLink(v)?.path;
    return (path ? db.linkKey(path, from.path) : null) ?? String(v);
  };
  // Native writes can finish before Obsidian publishes the new metadata. Reopened pickers and rapid
  // toggles use each confirmed row value until its cached property changes.
  const confirmed = new Map<TFile, { prop: string; observed: unknown; value: unknown }>();
  const read = (row: TFile, prop: string): unknown => {
    const actual = db.raw(row, prop);
    const last = confirmed.get(row);
    if (last?.prop !== prop) return actual;
    if (sameValue(last.observed, actual)) return last.value;
    confirmed.delete(row);
    return actual;
  };
  const listOf = (f: TFile, prop: string): KeyedList => ({
    // Tags written as one string («work home» — two tags for Obsidian) are read as the editor reads them.
    values: db.schema(prop).type === 'tags' ? tagList(read(f, prop)) : asList(read(f, prop)),
    key: (v) => keyOf(prop, v, f),
  });
  const shared = (prop: string): unknown => {
    if (!first) return null;
    if (isList(prop)) return sharedItems(files.map((f) => listOf(f, prop)));
    const one = JSON.stringify(read(first, prop) ?? null);
    return files.every((f) => JSON.stringify(read(f, prop) ?? null) === one) ? read(first, prop) : null;
  };
  // One-option groups replace a row's prior choice from the same group.
  const excludesIn =
    (field: FieldSchema) =>
    (added: unknown, held: unknown): boolean => {
      const set = setOf(field, String(added));
      return !!set?.one && setOf(field, String(held))?.name === set.name;
    };
  //                                                                                                           
  //                                                                                                        
  let queue: Promise<unknown> = Promise.resolve();
  const write = (file: TFile, prop: string, value: unknown, outer?: ChangeRecorder): Promise<void> => {
    const run = queue.then(() => writeNow(file, prop, value, outer));
    queue = run.catch(() => undefined);
    return run;
  };
  const writeNow = (_file: TFile, prop: string, value: unknown, outer?: ChangeRecorder) =>
    oneRepeatNotice(() =>
      historyOf(db.store).batch(async (step) => {
        if (!first || !isList(prop)) {
          for (const f of files) await db.write(f, prop, value, step);
          return;
        }
        const was = new Set(asList(shared(prop)).map((v) => keyOf(prop, v, first)));
        const next: KeyedList = { values: asList(value), key: (v) => keyOf(prop, v, first) };
        const field = db.schema(prop);
        const excludes = field.type === 'multi' ? excludesIn(field) : undefined;
        for (const f of files) {
          const own = listOf(f, prop);
          const out = pickedFor(own, was, next, excludes);
          if (out.length !== own.values.length || out.some((v, i) => v !== own.values[i]))
            await db.write(f, prop, out, step);
        }
      }, outer),
    );
  // The select picker confirms writes from disk. Use that same writer for each original row, recording
  // one undo step and applying only the shared-list change to each row's actual on-disk options.
  const writePickerValues: Db['writePickerValues'] = (file, prop, opened, values, edit) => {
    if (opened.type !== 'multi' && opened.type !== 'select')
      return db.writePickerValues(file, prop, opened, values, edit);
    const run = queue.then(() => {
      const was = new Set(textValues(shared(prop)));
      const next = edit ? edit([...was]) : values;
      const choices = { values: next, key: String };
      const excludes = excludesIn(db.schema(prop));
      return historyOf(db.store).batch(async (step) => {
        const receipts: KeyedList[] = [];
        try {
          for (const row of files) {
            const observed = db.raw(row, prop);
            const saved = await db.writePickerValues(
              row,
              prop,
              opened,
              next,
              (actual) =>
                opened.type === 'select'
                  ? next
                  : textValues(pickedFor({ values: actual, key: String }, was, choices, excludes)),
              step,
            );
            if (!saved) return;
            confirmed.set(row, {
              prop,
              observed,
              value: opened.type === 'select' ? (saved[0] ?? null) : saved,
            });
            receipts.push({ values: saved, key: String });
          }
          return textValues(sharedItems(receipts));
        } finally {
          if (receipts.length < files.length) {
            new Notice(
              receipts.length
                ? t('bulkPickerPartial', { done: receipts.length, total: files.length })
                : t('bulkPickerNotSaved'),
            );
          }
        }
      });
    });
    queue = run.catch(() => undefined);
    return run;
  };
  return new Proxy(db, {
    get(target, key) {
      if (key === 'writePickerValues') return writePickerValues;
      if (key === 'write') return write;
      // `put` is `write` that is not waited for: on every row too, not the one it was called for.
      if (key === 'put')
        return (file: TFile, prop: string, value: unknown) =>
          void write(file, prop, value).catch(() => undefined);
      // What an editor opened on one of the rows shows as the current value.
      if (key === 'raw')
        return (file: TFile, prop: string) => (files.includes(file) ? shared(prop) : target.raw(file, prop));
      if (key === 'editedWith') return (file: TFile) => (files.includes(file) ? files : [file]);
      const v: unknown = Reflect.get(target, key, target);
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

/** The drawn row whose height holds `y` (a point beside the cells: the grips' strip, the room after the last column). */
function rowAtHeight(rows: Iterable<HTMLElement>, y: number): HTMLElement | null {
  for (const row of rows) {
    const r = row.getBoundingClientRect();
    if (r.height > 0 && y >= r.top && y < r.bottom) return row;
  }
  return null;
}

/* 
                                                                                                                     
                                                                                                                     
                                                                                                                      
                                                                                                                      
 */
function centerOnHeader(bar: HTMLElement): void {
  const host = bar.offsetParent;
  const head = host?.querySelector<HTMLElement>(':scope > .view-header');
  if (!host || !head) return bar.setCssProps({ '--buba-base-select-top': '', '--buba-base-select-left': '' });
  // Measured by the boxes, not by whole-pixel offsets: the head is 38.3 high, and the bar's middle is on its middle
  //                             
  const h = host.getBoundingClientRect();
  const hd = head.getBoundingClientRect();
  const b = bar.getBoundingClientRect();
  const room = hd.height - b.height;
  const top = room > 0 ? `${hd.top - h.top - host.clientTop + room / 2}px` : '';
  //                                                                                                              
  const nav = backButtonOf(bar);
  const back = bar.querySelector<HTMLElement>('.mod-back');
  let left = '';
  if (nav && back) {
    const n = nav.getBoundingClientRect();
    const k = back.getBoundingClientRect();
    const x = b.left - h.left - host.clientLeft + (n.left + n.width / 2 - (k.left + k.width / 2));
    if (x >= 0) left = `${x}px`;
  }
  bar.setCssProps({ '--buba-base-select-top': top, '--buba-base-select-left': left });
}

/** Obsidian's «←» of the view's head the bar covers. */
function backButtonOf(bar: HTMLElement): HTMLElement | null {
  const head = bar.offsetParent?.querySelector<HTMLElement>(':scope > .view-header');
  return head?.querySelector<HTMLElement>('.view-header-nav-buttons > :first-child') ?? null;
}
