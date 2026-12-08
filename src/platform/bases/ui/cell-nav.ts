//                                                                                                               
// PageUp/PageDown move it, Enter edits the cell as a click on its value does (the title — in place), a typed
// character starts the edit with it at the end of the text, Esc hides it, Shift+arrows stretch a rectangle of
// cells, Ctrl+C and Ctrl+V copy and paste values (clipboard.ts), Delete empties them, Space opens the row in the
// window in the center, as Space in Buba's grid shows a file. While rows are chosen the cursor is a row and the
// keys of the chosen rows stay as they were (Delete deletes them). A table's active cell uses a thin accent frame.
// A list's keyboard cursor uses the current-row fill. A phone shows neither. The cursor is the view's state (core/bases/cell-nav.ts), not the page's focus: the focus stays on the
// view, so a virtual list can drop the rows scrolled away.
import { Notice, Platform, type App, type TFile } from 'obsidian';
import {
  CellCursor,
  hitOf,
  inRect,
  type Move,
  type Resolved,
  type RowOrder,
} from '../../../core/bases/cell-nav.ts';
import { READ_ONLY_TYPES, TITLE_PROP } from '../../../core/bases/fields.ts';
import type { RowSelection } from '../../../core/bases/selection.ts';
import { t } from '../../../core/i18n/dict/bases-keys.ts';
import { clearCells, copyText, pasteRunning, pasteText } from './clipboard.ts';
import type { Db } from './db.ts';
import { historyOf, inText } from './history.ts';
import { errorText } from './refused.ts';
import './cell-nav.css';

/**
 * What the cursor needs from a table or list layout (rows-layout.ts). A row is named by its key — the row drawn, not
 * its note: grouped by a list property, a note stands in several groups (review b1).
 */
export interface CursorLayout {
  readonly kind: 'table' | 'list';
  /** The rows drawn, by key, in the order shown, with their places. */
  rows(): RowOrder;
  /** Their notes' paths, place by place (kept, not made anew on each call). */
  order(): readonly string[];
  /** The note of a row drawn; `null` — not drawn. */
  pathOf(key: string): string | null;
  /** The first row drawn of a note; `null` — none. */
  keyOf(path: string): string | null;
  /** The columns of a table, in order; a list has none. */
  columns(): readonly string[];
  /** The first column after the frozen ones: where a new cursor stands. */
  firstColumn(): number;
  /** Rows a screen of the view holds. */
  pageRows(): number;
  /** Scrolls a cell (`prop` `null` — the row) into sight under the header and right of the frozen columns. */
  reveal(key: string, prop: string | null): void;
  /** Whether a row (with `prop`, its cell) is drawn and in sight. */
  isShown(key: string, prop: string | null): boolean;
  /** The first row whose top is in sight; `null` — none. */
  firstVisibleRow(): string | null;
  /** Starts the edit of a cell as a click on it does; the title is edited in place. */
  editCell(key: string, prop: string): void;
}

export interface CursorHost {
  readonly app: App;
  readonly db: Db;
  readonly root: HTMLElement;
  readonly selection: RowSelection;
  /** The table or list shown; `null` — a board, or nothing drawn. */
  layout(): CursorLayout | null;
  /** The chosen rows changed: their look, the bar. */
  refresh(): void;
  /**
   * Opens the row in the window in the center, whatever the view's «Open rows» says (Space); `closed` — the row
   * the window shows when it closes (Ctrl+J may have gone on from it).
   */
  peek(file: TFile, closed: (file: TFile) => void): void;
  /** Opens the row where the view opens rows (Enter in a list, as a click). */
  open(file: TFile): void;
  /** A cell as text, as the view's export says it. */
  cellText(file: TFile, prop: string): string;
  /** A note's place in the layout's `order()`; −1 — not shown. */
  indexOf(path: string): number;
}

/** A list has no columns: its cursor is a row, its one column has no name. */
const LIST_COLUMNS: readonly string[] = [''];

/* 
                                                                                                                    
                                                                                                                    
                          
 */
const TYPED: readonly string[] = [
  'title',
  'text',
  'number',
  'url',
  'email',
  'phone',
  'select',
  'multi',
  'tags',
  'relation',
  'status',
];

const TYPED_OVER: readonly string[] = ['number'];

/** Characters typed while an edit opens (a list's search gets the focus a moment later) wait this long. */
const TYPED_WAIT_MS = 400;

const ARROWS: Record<string, Move> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

export class CellNav {
  readonly #host: CursorHost;
  readonly #cursor = new CellCursor();
  /** The frame is shown: the cursor was used and not hidden with Esc. */
  #shown = false;
  /** Esc hid the cursor: Tab leaves the view as the browser takes it, until an arrow or a click brings it back. */
  #released = false;
  /** The list's cursor stands where the pointer is, without a frame (as Linear's): ↓ goes on from it. */
  #hovered = false;
  /** The row under the pointer, by key: a first arrow puts the cursor there. */
  #hoverRow: string | null = null;
  #at: Resolved | null = null;
  /** Characters typed into an edit that is opening, when they stop waiting, and whether they replace the value. */
  #typed: { text: string; until: number; over: boolean } | null = null;
  /** The kind of layout the cursor stands in: a cursor of a table is not carried into a list. */
  #kind: CursorLayout['kind'] | null = null;

  constructor(host: CursorHost) {
    this.#host = host;
  }

  /** Listens on the view's element: the pointer and clicks move the cursor, Tab in a cell's edit goes on. */
  attach(register: (el: HTMLElement, type: string, fn: (e: Event) => void, capture?: boolean) => void): void {
    const root = this.#host.root;
    // Only a pointer that moves: Chromium sends a still one's events again after a scroll by keys.
    register(root, 'pointermove', (e) => {
      const p = e as PointerEvent;
      if (p.movementX || p.movementY) root.removeClass('is-kbd');
    });
    register(root, 'pointerover', (e) => this.#pointerOver(e.target as HTMLElement));
    // Where the press went, before the cell's editor takes the place of the value pressed (review b1, S2).
    register(root, 'pointerdown', (e) => this.#pressed(e as PointerEvent), true);
    register(root, 'focusin', () => root.addClass('is-cursor-active'));
    register(root, 'focusout', (e) => {
      const next = (e as FocusEvent).relatedTarget as Node | null;
      if (next && !root.contains(next)) root.removeClass('is-cursor-active');
    });
    // Tab in a table cell's field writes it and goes to the next cell; the field's own key scope does not know Tab.
    register(root, 'keydown', (e) => this.#tabInEdit(e as KeyboardEvent), true);
  }

  // ---------- keys ----------

  /** A key while the view has the focus (row-select.ts's scope): `false` — taken; `undefined` — not this one's. */
  key(e: KeyboardEvent): false | undefined {
    if (e.isComposing || Platform.isPhone) return undefined;
    const layout = this.#layout();
    if (!layout || inText()) return undefined;
    const mod = Platform.isMacOS ? e.metaKey : e.ctrlKey;
    const other = Platform.isMacOS ? e.ctrlKey : e.metaKey;
    // AltGr is Ctrl+Alt on Windows: it types a character (@ on a German keyboard), it is no shortcut.
    const altGr = e.getModifierState?.('AltGraph') === true;
    if ((other || e.altKey) && !altGr) return undefined;
    if (mod && !altGr) {
      if (e.key === 'Home' || e.key === 'End')
        return this.#arrow(layout, e.key === 'Home' ? 'top' : 'bottom', e.shiftKey);
      //                                                                  
      if (e.code === 'KeyC' && !e.shiftKey) return this.#copy(layout);
      if (e.code === 'KeyV' && !e.shiftKey) return this.#paste(layout);
      // Ctrl+Z while a paste is written: its step is not on the stack yet (clipboard.ts says so).
      if (e.code === 'KeyZ' || e.code === 'KeyY')
        return pasteRunning(historyOf(this.#host.db.store)) ? false : undefined;
      return undefined;
    }
    // The view's Obsidian scope receives activation keys before the focused property's DOM control.
    // A row cursor can coexist with that focus, for example after clicking the table's Open button.
    if (
      (e.key === 'Tab' || (!e.shiftKey && (e.key === 'Enter' || e.code === 'Space'))) &&
      this.#host.root.ownerDocument.activeElement?.closest(
        '.buba-relation-chips .buba-base-rel[tabindex], .buba-relation-chips .buba-chip-count, button.buba-base-open.mod-table, .buba-base-add[role="button"]',
      )
    )
      return undefined;
    if (
      !e.shiftKey &&
      (e.key === 'Enter' || e.code === 'Space') &&
      this.#host.root.ownerDocument.activeElement?.closest(
        '.buba-relation-count, button.buba-base-nest-arrow',
      )
    )
      return undefined;
    if (layout.kind === 'list' && !e.shiftKey && (e.key === 'Enter' || e.code === 'Space')) {
      const focused = this.#host.root.ownerDocument.activeElement;
      if (
        focused?.closest(
          '.buba-base-list-prop, .buba-base-metadata-value, .buba-base-add-first-subitem, .buba-base-add-sub, button.buba-base-nest-arrow, .buba-base-metadata-overflow, .buba-base-empty-overflow',
        )
      )
        return undefined;
    }
    const active = this.#host.root.ownerDocument.activeElement;
    if (active?.hasClass('buba-base-group-inner') && (e.key === 'Enter' || e.code === 'Space'))
      return undefined;
    // A grouped table also has native tab stops. Enter its cell cursor with an arrow or a cell click.
    if (
      e.key === 'Tab' &&
      (active !== this.#host.root || !this.#shown) &&
      this.#host.root.querySelector('.buba-base-group-inner')
    )
      return undefined;
    const arrow = ARROWS[e.key];
    if (arrow) return this.#arrow(layout, arrow, e.shiftKey);
    switch (e.key) {
      case 'Tab':
        return this.#tab(layout, e.shiftKey ? 'prev' : 'next');
      case 'Home':
      case 'End':
      case 'PageUp':
      case 'PageDown':
        return e.shiftKey ? undefined : this.#arrow(layout, PAGE_KEYS[e.key]!, false);
      case 'Enter':
        return e.shiftKey ? undefined : this.#enter(layout);
      case 'Escape':
        return this.#escape();
      case 'Delete':
      case 'Backspace':
        return this.#delete(layout);
    }
    if (e.code === 'Space') return this.#space(layout, e.shiftKey);
    if ([...e.key].length === 1) return this.#type(layout, e.key);
    return undefined;
  }

  /** Whether the cursor is a row: in a list, and in a table while rows are chosen. */
  #rowMode(layout: CursorLayout): boolean {
    return layout.kind === 'list' || this.#host.selection.size > 0;
  }

  #cols(layout: CursorLayout): readonly string[] {
    return layout.kind === 'list' ? LIST_COLUMNS : layout.columns();
  }

  /**
   * The cursor shown before a key moves it. `true` — it was not in sight and has just been put there: the key only
   * shows it, as Notion's first arrow does.
   */
  #bring(layout: CursorLayout): boolean {
    const cols = this.#cols(layout);
    const rows = layout.rows();
    const had = this.#shown || this.#hovered;
    this.#hovered = false;
    this.#released = false;
    if (!this.#cursor.resolve(rows, cols)) {
      const key =
        (this.#hoverRow && rows.indexOf(this.#hoverRow) > -1 ? this.#hoverRow : null) ??
        layout.firstVisibleRow() ??
        rows.at(0);
      if (!key) return true;
      const col = layout.kind === 'list' ? 0 : Math.min(layout.firstColumn(), cols.length - 1);
      this.#cursor.place(key, cols[col]!);
    }
    if (had) {
      this.#shown = true;
      return false;
    }
    this.#shown = true;
    this.#update(layout, true);
    return true;
  }

  #arrow(layout: CursorLayout, move: Move, shift: boolean): false | undefined {
    const rowMode = this.#rowMode(layout);
    const vertical = move !== 'left' && move !== 'right' && move !== 'home' && move !== 'end';
    if (rowMode && !vertical) return undefined;
    this.#host.root.addClass('is-kbd');
    if (this.#bring(layout)) return false;
    const rows = layout.rows();
    const cols = this.#cols(layout);
    if (shift && rowMode) {
      // Shift+↑ ↓ over rows choose them, from the anchor of the choice (the cursor's row when none is chosen). The
      // rows by their places: a note grouped twice is chosen from the place the cursor is on.
      const sel = this.#host.selection;
      const paths = layout.order();
      const byPath = (p: string) => this.#host.indexOf(p);
      const from = this.#cursor.resolve(rows, cols);
      if (!sel.size && from) sel.click(paths[from.head.row]!, paths, {}, byPath, from.head.row);
      const to = this.#cursor.move(move, rows, cols, layout.pageRows());
      if (to) sel.click(paths[to.head.row]!, paths, { range: true }, byPath, to.head.row);
      this.#host.refresh();
    } else this.#cursor.move(move, rows, cols, layout.pageRows(), shift && !rowMode);
    this.#update(layout, true);
    return false;
  }

  #tab(layout: CursorLayout, move: 'next' | 'prev'): false | undefined {
    if (this.#released || this.#rowMode(layout)) return undefined;
    this.#host.root.addClass('is-kbd');
    if (this.#bring(layout)) return false;
    this.#cursor.move(move, layout.rows(), this.#cols(layout));
    this.#update(layout, true);
    return false;
  }

  #enter(layout: CursorLayout): false | undefined {
    const head = this.#visibleHead(layout);
    if (!head) return undefined;
    if (layout.kind === 'list') {
      const file = this.#file(layout, head.path);
      if (file) this.#host.open(file);
      return false;
    }
    // A table while rows are chosen: back to the cells, at the column it stood on.
    if (this.#host.selection.size) {
      this.#host.selection.clear();
      this.#host.refresh();
      this.#update(layout, true);
      return false;
    }
    this.#cursor.collapse();
    this.#update(layout, true);
    this.#edit(layout, head.path, head.prop);
    return false;
  }

  #escape(): false | undefined {
    // Chosen rows are let go by the view's own Esc (row-select.ts); the cursor stays. No frame drawn — not this one's.
    if (this.#host.selection.size || !this.#shown || !this.#at) return undefined;
    this.#shown = false;
    this.#released = true;
    this.#cursor.collapse();
    this.#host.root.removeClass('is-kbd');
    this.#remark();
    return false;
  }

  #delete(layout: CursorLayout): false | undefined {
    // Chosen rows are deleted by the view's own Delete, as before.
    if (this.#host.selection.size || layout.kind !== 'table') return undefined;
    const at = this.#visible(layout);
    if (!at) return undefined;
    if (this.#blind(layout)) return false;
    const cells: { file: TFile; prop: string }[] = [];
    const cols = layout.columns();
    const rows = layout.rows();
    for (let r = at.rect.top; r <= at.rect.bottom; r++) {
      const file = this.#file(layout, rows.at(r) ?? '');
      if (file) for (let c = at.rect.left; c <= at.rect.right; c++) cells.push({ file, prop: cols[c]! });
    }
    void clearCells(this.#host.db, cells);
    return false;
  }

  /**
   * The cursor's cell is out of sight (scrolled away, or a click elsewhere did not move it): the key only brings it
   * into sight, as a first arrow does — Delete and Ctrl+V never act on cells the person does not see (review b1).
   */
  #blind(layout: CursorLayout): boolean {
    const head = this.#cursor.head;
    if (!head || layout.isShown(head.path, this.#rowMode(layout) ? null : head.prop)) return false;
    this.#update(layout, true);
    return true;
  }

  #space(layout: CursorLayout, shift: boolean): false | undefined {
    const head = this.#visibleHead(layout) ?? (this.#hovered ? this.#cursor.head : null);
    if (!head) return undefined;
    const at = layout.rows().indexOf(head.path);
    const path = layout.pathOf(head.path);
    if (!path || at < 0) return undefined;
    if (shift) {
      // Shift+Space chooses the cursor's row or lets it go.
      this.#host.selection.click(path, layout.order(), { toggle: true }, (p) => this.#host.indexOf(p), at);
      this.#host.refresh();
      this.#update(layout, false);
      return false;
    }
    const file = this.#file(layout, head.path);
    if (!file) return false;
    // After this key's own events: the window's title takes the focus, and the space is no character typed in it.
    this.#host.root.win.setTimeout(() => this.#host.peek(file, (shown) => this.#peeked(shown)), 0);
    return false;
  }

  /** The row window closed on `file` (Ctrl+J may have gone on from the row it opened with): the cursor goes there. */
  #peeked(file: TFile): void {
    const layout = this.#layout();
    if (!layout) return;
    const head = this.#cursor.head;
    const key = head && layout.pathOf(head.path) === file.path ? head.path : layout.keyOf(file.path);
    if (!key) return;
    this.#cursor.place(key, head?.prop ?? '');
    this.#shown = true;
    this.#hovered = false;
    this.#released = false;
    if (this.#host.root.isConnected) this.#host.root.focus({ preventScroll: true });
    this.#update(layout, true);
  }

  /** A character typed on a cell: its edit starts, the character after the value's text. */
  #type(layout: CursorLayout, ch: string): false | undefined {
    if (this.#typed && performance.now() < this.#typed.until) {
      this.#typed.text += ch;
      return false;
    }
    if (layout.kind !== 'table' || this.#host.selection.size) return undefined;
    const head = this.#visibleHead(layout);
    if (!head) return undefined;
    const type = this.#host.db.schema(head.prop).type;
    if (!TYPED.includes(type)) return undefined;
    if (this.#blind(layout)) return false;
    this.#cursor.collapse();
    this.#update(layout, false);
    this.#typed = { text: ch, until: performance.now() + TYPED_WAIT_MS, over: TYPED_OVER.includes(type) };
    this.#edit(layout, head.path, head.prop);
    this.#typeInto(0);
    return false;
  }

  /** The waiting characters go into the field that has the focus, once an edit's field has it. */
  #typeInto(tries: number): void {
    const typed = this.#typed;
    if (!typed) return;
    const field = activeDocument.activeElement;
    const input =
      field && inText() && (field.instanceOf(HTMLInputElement) || field.instanceOf(HTMLTextAreaElement))
        ? field
        : null;
    if (!input) {
      if (performance.now() < typed.until && tries < 20)
        this.#host.root.win.setTimeout(() => this.#typeInto(tries + 1), 20);
      else this.#typed = null;
      return;
    }
    this.#typed = null;
    //                                                                                                         
    const from = typed.over ? 0 : input.value.length;
    try {
      input.setRangeText(typed.text, from, input.value.length, 'end');
    } catch {
      // a field without a caret (a number box) takes the text at its end
      input.value = typed.over ? typed.text : input.value + typed.text;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  #edit(layout: CursorLayout, key: string, prop: string): void {
    const type = this.#host.db.schema(prop).type;
    if (prop !== TITLE_PROP && READ_ONLY_TYPES.includes(type)) return;
    layout.editCell(key, prop);
  }

  #copy(layout: CursorLayout): false | undefined {
    const host = this.#host;
    let text: string;
    if (host.selection.size) {
      const files = host.selection
        .ordered(layout.order())
        .map((p) => host.app.vault.getFileByPath(p))
        .filter((f): f is TFile => !!f);
      text = copyText(files, layout.kind === 'list' ? [TITLE_PROP] : layout.columns(), (f, p) =>
        host.cellText(f, p),
      );
    } else {
      const at = layout.kind === 'table' ? this.#visible(layout) : null;
      if (!at) return undefined;
      const rows = layout.rows();
      const files: TFile[] = [];
      for (let r = at.rect.top; r <= at.rect.bottom; r++) {
        const file = this.#file(layout, rows.at(r) ?? '');
        if (file) files.push(file);
      }
      const props = layout.columns().slice(at.rect.left, at.rect.right + 1);
      text = copyText(files, props, (f, p) => host.cellText(f, p));
    }
    host.root.win.navigator.clipboard.writeText(text).catch((error: unknown) => {
      new Notice(t('clipboardFailed', { error: errorText(error) }));
    });
    return false;
  }

  #paste(layout: CursorLayout): false | undefined {
    if (layout.kind !== 'table' || this.#host.selection.size) return undefined;
    const at = this.#visible(layout);
    if (!at) return undefined;
    if (pasteRunning(historyOf(this.#host.db.store)) || this.#blind(layout)) return false;
    const host = this.#host;
    const rows = layout.rows();
    const cols = layout.columns();
    const start = { row: at.rect.top, col: at.rect.left };
    const scope = host.db.view.valuePickerScope?.();
    void pasteText(
      host.db,
      () => host.root.win.navigator.clipboard.readText(),
      { length: rows.length, file: (i) => this.#file(layout, rows.at(i) ?? '') },
      cols,
      start,
      at.rect,
      (path, prop) => {
        const current = host.layout();
        if (!current || current.kind !== 'table') return false;
        if (prop !== undefined) return current.columns().includes(prop);
        const sameView =
          scope === undefined ? current === layout : host.db.view.valuePickerScope?.() === scope;
        return host.root.isConnected && sameView && current.keyOf(path) !== null;
      },
    ).catch((error: unknown) => {
      console.error('Buba: paste failed', error);
      new Notice(t('clipboardFailed', { error: errorText(error) }));
    });
    return false;
  }

  /** Tab in a field of a table cell: the field is written as when it is left, and the cursor goes on. */
  #tabInEdit(e: KeyboardEvent): void {
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const field = e.target as HTMLElement;
    // A newly created title commits at its new sorted position, even when Tab is pressed.
    if (field.dataset.bubaNewTitle) return;
    const layout = this.#layout();
    const cell = field.closest?.<HTMLElement>('.buba-base-row[data-vkey] > .buba-base-cell[data-prop]');
    if (!layout || layout.kind !== 'table' || !cell || !inText()) return;
    const key = cell.parentElement!.dataset.vkey!;
    e.preventDefault();
    e.stopPropagation();
    this.#cursor.place(key, cell.dataset.prop!);
    this.#shown = true;
    this.#released = false;
    // Leaving the field writes it (cells.ts, rows-layout.ts); the view takes the focus back for its keys.
    field.blur();
    this.#host.root.focus({ preventScroll: true });
    this.#host.root.addClass('is-kbd');
    this.#cursor.move(e.shiftKey ? 'prev' : 'next', layout.rows(), layout.columns());
    this.#update(layout, true);
  }

  // ---------- the pointer ----------

  #pointerOver(target: HTMLElement): void {
    const row = target.closest?.<HTMLElement>('.buba-base-row[data-vkey], .buba-base-list-row[data-vkey]');
    const key = row?.dataset.vkey ?? null;
    if (!key || key === this.#hoverRow || this.#host.root.hasClass('is-kbd')) return;
    this.#hoverRow = key;
    // In a list the cursor follows the pointer without a frame, as Linear's; ↓ goes on from that row.
    const layout = this.#layout();
    if (layout?.kind !== 'list' || Platform.isPhone) return;
    this.#cursor.place(key, '');
    this.#shown = false;
    this.#hovered = true;
    this.#remark();
  }

  /** The key of the row the cursor stands on; `null` — no cursor. */
  headKey(): string | null {
    return this.#cursor.head?.path ?? null;
  }

  /** The row the cursor is on (`from`) is drawn anew as `to`, in another group: the cursor goes with it. */
  follow(from: string, to: string): void {
    this.#cursor.rename(from, to);
  }

  /**
   * The cursor on a row chosen with its checkbox, Ctrl or Shift: the row is where the keys go on from — the one
   * pressed (its key), else the first drawn of its note.
   */
  placeRow(path: string, key?: string | null, prop?: string): void {
    const layout = this.#layout();
    if (!layout || Platform.isPhone) return;
    const head = this.#cursor.head;
    const row =
      (key && layout.pathOf(key) === path ? key : null) ??
      (head && layout.pathOf(head.path) === path ? head.path : null) ??
      layout.keyOf(path);
    if (!row) return;
    const cols = this.#cols(layout);
    this.#cursor.place(
      row,
      prop ?? head?.prop ?? cols[Math.min(layout.firstColumn(), cols.length - 1)] ?? '',
    );
    this.#shown = true;
    this.#released = false;
    this.#hovered = false;
    this.#update(layout, false);
  }

  /**
   * A press on a table's cell puts the cursor on it (its edit starts as before); on a list's row — there, without a
   * frame. Read at the press, in the capture phase, by the event's path: the value pressed is gone from the page by
   * the click (its cell's editor took its place), and the cursor stayed where it was (review b1, S2).
   */
  #pressed(e: PointerEvent): void {
    if (Platform.isPhone || e.button !== 0) return;
    this.#host.root.addClass('is-cursor-active');
    const hit = hitOf(e.composedPath());
    const layout = this.#layout();
    if (!hit || !layout || layout.rows().indexOf(hit.key) < 0) return;
    const prop = layout.kind === 'table' ? (hit.prop ?? this.#cursor.head?.prop) : '';
    if (prop === undefined) return;
    this.#cursor.place(hit.key, prop);
    this.#released = false;
    // A list's click opens the row: the cursor goes there without a frame, as when the pointer is over it.
    this.#shown = layout.kind === 'table';
    this.#hovered = layout.kind === 'list';
    this.#update(layout, false);
  }

  // ---------- the look ----------

  /** The cursor's places now, when it is shown. */
  #visible(layout: CursorLayout): Resolved | null {
    if (!this.#shown) return null;
    return this.#cursor.resolve(layout.rows(), this.#cols(layout));
  }

  #visibleHead(layout: CursorLayout): { path: string; prop: string } | null {
    return this.#visible(layout) ? this.#cursor.head : null;
  }

  /** The note of a row drawn. */
  #file(layout: CursorLayout, key: string): TFile | null {
    const path = key ? layout.pathOf(key) : null;
    return path ? this.#host.app.vault.getFileByPath(path) : null;
  }

  /** The layout shown; a cursor of another kind of layout (a table's, in a list now) is let go. */
  #layout(): CursorLayout | null {
    const layout = this.#host.layout();
    const kind = layout?.kind ?? null;
    if (kind && kind !== this.#kind) {
      this.#kind = kind;
      this.#cursor.clear();
      this.#shown = false;
      this.#hovered = false;
      this.#hoverRow = null;
    }
    return layout;
  }

  /** The cursor drawn where it stands; `reveal` — scrolled into sight. */
  #update(layout: CursorLayout, reveal: boolean): void {
    const at = this.#cursor.resolve(layout.rows(), this.#cols(layout));
    const head = this.#cursor.head;
    if (reveal && at && head && this.#shown)
      layout.reveal(head.path, this.#rowMode(layout) ? null : head.prop);
    this.#remark();
  }

  /** New data or columns: the cursor finds its cell again (a row gone — the one in its place) and is drawn. */
  sync(): void {
    const layout = this.#layout();
    if (layout) this.#cursor.resolve(layout.rows(), this.#cols(layout));
    else this.#cursor.clear();
    this.#remark();
  }

  /** The look of the cursor on every drawn row. */
  #remark(): void {
    const root = this.#host.root;
    const layout = this.#layout();
    this.#at = layout && this.#shown ? this.#cursor.resolve(layout.rows(), this.#cols(layout)) : null;
    root.toggleClass('has-cursor', !!this.#at);
    for (const el of root.querySelectorAll<HTMLElement>('.has-focus, .is-in-range'))
      el.removeClass('has-focus', 'is-in-range');
    if (!this.#at || !layout) return;
    for (const row of root.querySelectorAll<HTMLElement>(
      '.buba-base-body > .buba-base-row[data-vkey], .buba-base-body > .buba-base-list-row[data-vkey]',
    ))
      this.#markRow(row, row.dataset.vkey ?? '', layout);
  }

  /** The cursor's look on a row just drawn (rows-layout.ts), by its key. */
  mark(row: HTMLElement, key: string): void {
    const layout = this.#host.layout();
    if (!this.#at || !layout) return;
    this.#markRow(row, key, layout);
  }

  #markRow(row: HTMLElement, key: string, layout: CursorLayout): void {
    const at = this.#at;
    const head = this.#cursor.head;
    if (!at || !head) return;
    if (this.#rowMode(layout)) {
      if (key === head.path) row.addClass('has-focus');
      return;
    }
    const r = layout.rows().indexOf(key);
    if (r < at.rect.top || r > at.rect.bottom) return;
    const cols = layout.columns();
    const range = this.#cursor.isRange;
    for (const cell of row.querySelectorAll<HTMLElement>(':scope > .buba-base-cell[data-prop]')) {
      const c = cols.indexOf(cell.dataset.prop!);
      if (c < 0 || !inRect(at.rect, r, c)) continue;
      if (range) cell.addClass('is-in-range');
      if (key === head.path && cell.dataset.prop === head.prop) cell.addClass('has-focus');
    }
  }
}

const PAGE_KEYS: Record<string, Move> = { Home: 'home', End: 'end', PageUp: 'pageUp', PageDown: 'pageDown' };
