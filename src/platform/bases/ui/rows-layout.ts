import { DRAG_SLOP_PX } from './touch-drag.ts';
//                                                                                                             
//                                                                                                         
//                                                                                                               
//                                                                                                         
//                                                                                                            
//                                                                                                                
//                                              
import { numberText, storedRowNumber } from '../../../core/bases/log/numbers.ts';
import { TITLE_LIMIT } from '../../../core/bases/limits.ts';
import { RowCreation } from '../../../core/bases/row-creation.ts';
import { Menu, Notice, Platform, Scope, setIcon, type App, type TFile } from 'obsidian';
import {
  READ_ONLY_TYPES,
  TITLE_PROP,
  noteKey,
  type FieldType,
  type FieldSchema,
  type NumberFormat,
} from '../../../core/bases/fields.ts';
import { moveItem, aroundTitle, listPropertyOrder } from '../../../core/bases/order.ts';
import { TITLE_MIN } from '../../../core/bases/list-plan.ts';
import {
  PHONE_MIN_INDENT,
  fitPhoneProperties,
  phoneDepthSpace,
  phoneIndentPlan,
} from '../../../core/bases/phone-row.ts';
import { parsePriority, priorityLabel, statusOption } from '../../../core/bases/status.ts';
import { withAddLines, type Arranged } from '../../../core/bases/subitems.ts';
import { swipeFields } from '../../../core/bases/swipe.ts';
import { ItemHeights } from '../../../core/bases/virtual.ts';
import { drawnRows, type DrawnRows, type RowOrder } from '../../../core/bases/cell-nav.ts';
import { asList, formatNumber, plainText } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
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
import {
  type RenderOpts,
  blockedMark,
  dateWordsKey,
  editValue,
  fitRelationsIn,
  renderValue,
  showDate,
  showShortDate,
  shortListDate,
} from './cells.ts';
import { ownsDateEndBinding } from './date-cell.ts';
import { renderRepeat } from './repeat-cell.ts';
import type { GroupData, ViewCtx } from './ctx.ts';
import { type Db, rowTitlePlaceholder } from './db.ts';
import { makeSortable } from './drag.ts';
import { badgeOf } from './comments.ts';
import { filesOf, listFileCount, makeDropTarget, PICTURE_EVENT } from './files.ts';
import { openIconPicker } from './icon.ts';
import { propIcon, revealPropertyName } from './menus.ts';
import { popHeader, Popover } from './popover.ts';
import { milestoneField, milestoneOwnerField } from './milestone-ui.ts';
import './rows-overflow.css';
import { openChildRows } from './child-rows.ts';
import { openRelationPicker } from './relation-picker.ts';
import {
  relationCountButton,
  relationFocusTarget,
  relationPageRows,
  relationTotal,
} from './relation-page.ts';
import { canvasFont, textWidth } from './list-text-metrics.ts';
import { deferStackMarker, DesktopListStack, makeStackField, titlePartWidth } from './desktop-list-stack.ts';
import { fitListGlyphs, phonePriorityShift } from './list-glyphs.ts';
import { applyTint } from './rules.ts';
import { makeSwipeable } from './swipe.ts';
import { RowsTouch } from './rows-touch.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';
import { pressFill } from '../../ui/press.ts';
import { fillSummaryMenu, summaryKind, summaryLabel, summaryText } from './summary.ts';
import { VirtualList } from './virtual-list.ts';
import { foldGroupRows, type FoldMotion } from './group-motion.ts';
import './nest.css';
import './leading-columns.css';
import { fitLeadingColumns } from './leading-columns.ts';
import { isA } from '../../dom.ts';
import { inText } from './history.ts';
import { redrawsHeld } from './mass-edit.ts';
import { told } from './refused.ts';
import type { CursorLayout } from './cell-nav.ts';
import { drawFoldTriangle, foldButton, foldMark } from '../../ui/fold-mark.ts';
import { searchEmptyState } from './search-empty.ts';
import { fitChipRow, setRelationCounter } from '../../ui/chip-row.ts';
import { renderChip } from '../../ui/chip.ts';
import { PERSON, stackPeople, stackWidth } from '../../../core/bases/chip-fit.ts';
import { priorityMark } from './status-cell.ts';

type Kind = 'table' | 'list';
interface EmptyAction {
  prop: string;
  inline: boolean;
  column: number;
}

/** A row with its place under its parent (sub-items, core/bases/subitems.ts). */
export type NestedEntry = Arranged<Entry>;

type Item =
  | { kind: 'group'; g: GroupData }
  | { kind: 'row'; g: GroupData; e: Entry; n?: NestedEntry; creating?: RowCreation }
  | { kind: 'carry'; carry: Carry }
  | { kind: 'add'; g: GroupData }
  /** «New sub-item» under the last sub-item of an open parent (E3). */
  | { kind: 'addsub'; g: GroupData; parent: Entry; depth: number }
  | { kind: 'draft'; g: GroupData; draft: RowCreation; depth: number | null }
  | { kind: 'summary'; g: GroupData }
  | { kind: 'empty' };

const EMPTY_GROUP: GroupData = {
  key: '',
  entries: [],
  values: {},
  label() {},
  collapsed: false,
  sample: undefined,
};

/**
 * Heights in pixels; the CSS of the items uses the same numbers (view.css, "Virtual items"). A list row's height is
 * the view's «Density» (A11): compact, medium (the default), spacious — the old 40 px.
 */
export const HEIGHTS = {
  tableRow: 36,
  listRow: 32,
  listRowCompact: 28,
  listRowSpacious: 40,
  /** A list row on a phone in two lines (view.css, «Phone list»). */
  listRowTwoLines: 60,
  /*                                                                                              */
  group: 48,
  add: 34,
  draft: 34,
  summary: 36,
  empty: 72,
} as const;

/** On a phone rows, «New» lines and the summary take a finger, 44 px (stage 7, R7-4; view.css, «Phone: finger
 * sizes»). */
export const PHONE_HEIGHTS: Record<keyof typeof HEIGHTS, number> = {
  ...HEIGHTS,
  tableRow: 44,
  listRow: 44,
  listRowCompact: 44,
  listRowSpacious: 44,
  listRowTwoLines: 64,
  add: 44,
  summary: 44,
};

/** Space below the label before the first grid line, shared by the DOM and virtual rows. */
const PHONE_TABLE_GROUP_GAP = 8;
const PHONE_TABLE_GROUP_HEIGHT = HEIGHTS.group + PHONE_TABLE_GROUP_GAP;

const SUMMARIES: { key: string; label: () => string }[] = [
  { key: 'Sum', label: () => t('summarySum') },
  { key: 'Average', label: () => t('summaryAverage') },
  { key: 'Min', label: () => t('summaryMin') },
  { key: 'Max', label: () => t('summaryMax') },
  { key: 'Filled', label: () => t('summaryFilled') },
  { key: 'Empty', label: () => t('summaryEmpty') },
  { key: 'Unique', label: () => t('summaryUnique') },
];

/**
 * Obsidian's summary of a formula as its cells show numbers: a sum, a minimum or a maximum in the formula's format
 * («324 554 ₽» under rubles, audit 31.10), an average to two decimals; a count stays a plain number.
 */
function formulaSummary(
  text: string,
  key: string,
  format: NumberFormat | undefined,
  decimals?: number,
): string {
  const n = Number(text.trim());
  if (!text.trim() || !Number.isFinite(n)) return text;
  if (key === 'Average')
    return decimals === undefined
      ? formatNumber(Math.round(n * 100) / 100, format)
      : formatNumber(n, format, undefined, decimals);
  return ['Sum', 'Min', 'Max'].includes(key) ? formatNumber(n, format, undefined, decimals) : formatNumber(n);
}

/** Types whose table column may narrow to its mark alone (A8): the header's name hidden, the mark centred. */
const MARK_TYPES: readonly FieldType[] = ['status', 'priority', 'checkbox'];
/** Narrower than this a mark column shows the mark alone. */
const MARK_ONLY_BELOW = 72;
/*                                                                                                            */
const MARK_MIN = 28;
/** The inset on each side in a 24 px hit target around a 14 px list glyph (view.css). */
const LIST_GLYPH_INSET = (24 - 14) / 2;
const PERSON_WIDTH = PERSON + 2 * LIST_GLYPH_INSET;

/** Shared relation shape: two 8 px insets, a 14 px icon, 4 px gap and two hairlines. */
const REL_CHIP = 8 + 14 + 4 + 8 + 2;
/** The repeat mark by a list row's title (A12): its icon and gap. */
const REPEAT_MARK = 14 + 6;
/** How deep an item of a list or a table stands among sub-items: a row by its arrow's box, «New sub-item» by its
 * own; −1 — not a row of sub-items (a group's head, «New», a summary). */
function nestDepth(el: HTMLElement): number {
  const own = el.hasClass('buba-base-add-sub') ? el : el.querySelector<HTMLElement>('.buba-base-nest');
  const depth = own ? Number(own.style.getPropertyValue('--buba-base-depth')) : NaN;
  return Number.isFinite(depth) ? depth : -1;
}

/*                                                                                                                  */
const PHONE_GAP = 8;
/** Preserve the table's existing tap area around a property checkbox as its visible box gets smaller. */
const PHONE_CHECK_TAP_WIDTH = 20;
const PHONE_TITLE_MIN = 64;
const PHONE_MORE = 40;
/*                                                                               */
const PHONE_TITLE_COL = 0.55;

/** Labels are not a column: a cell of them takes what its row's title leaves (RK-2). */
const LABEL_TYPES: readonly FieldType[] = ['multi', 'tags'];
/*                                                                                                */
export const TITLE_COLUMN_MIN = 120;

/** Fonts of a list row's values, read once from the page: text widths are then measured without laying out. */
interface ListFonts {
  /** A value's text (a date, a status's word, a name). */
  text: string;
  /** A row title's text. */
  title: string;
  /** A label's text, and what its pill adds around it. */
  pill: string;
  pillPad: number;
  /** A checkbox's width: Obsidian's `--checkbox-size`, the text's size (16 px, more with a bigger font). */
  check: number;
  /** The structural blocker beside a title, with its actual CSS margins and title gap. */
  blocked: number;
}

/** A legacy YAML title can contain line breaks/tabs. A list remains one line; presentation never rewrites it. */
function listTitleText(title: string): string {
  return title.replace(/\r\n|[\r\n\t]/g, ' ');
}

/** Use the native state-preserving move when the current Obsidian webview supports it. */
function tryAppendPreservingState(
  parent: HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void },
  node: Node,
): boolean {
  if (typeof parent.moveBefore !== 'function') return false;
  parent.moveBefore(node, null);
  return true;
}

/** Keep the moving end visible after the title's own box grows, shrinks or is resized, without touching selection. */
function showTitleCaret(input: HTMLInputElement): void {
  const { selectionStart: start, selectionEnd: end, selectionDirection: way } = input;
  if (start === null || end === null || !input.clientWidth) return;
  if (start === end && end === input.value.length) {
    input.scrollLeft = input.scrollWidth;
    return;
  }
  const style = input.win.getComputedStyle(input);
  const box =
    input.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
  const x = textWidth(input.value.slice(0, way === 'backward' ? start : end), canvasFont(input));
  if (x < input.scrollLeft) input.scrollLeft = x;
  else if (x > input.scrollLeft + box) input.scrollLeft = Math.ceil(x - box);
}

/** Texts cut with «…» in a cell or a list row: on hover they get their whole text as Obsidian's tooltip. */
const CUT_TEXT =
  '.buba-base-title-text, .buba-base-cell > span, .buba-base-cell > a, .buba-base-text, .buba-base-pill-text, ' +
  '.buba-base-rel, .buba-base-list-prop > span, .buba-base-head-name';

/** The tooltip of a text under the pointer: its whole text while it is cut, none once it fits. */
function cutTip(target: EventTarget | null): void {
  if (!isA(target, HTMLElement)) return;
  const el = target.closest<HTMLElement>(CUT_TEXT);
  if (!el) return;
  const ours = el.dataset.bubaTip !== undefined;
  // A tooltip of its own (a relation's full name, a date's words) stays.
  if (!ours && el.hasAttribute('aria-label')) return;
  if (el.scrollWidth > el.clientWidth + 1) {
    el.setAttr('aria-label', el.textContent ?? '');
    el.dataset.bubaTip = '';
  } else if (ours) {
    el.removeAttribute('aria-label');
    delete el.dataset.bubaTip;
  }
}

/* 
                                                                                                                    
                                                                                                                    
                                                                                                                    
                                                                            
 */
const iconCopies = new Map<string, Node[]>();
function copyIcon(el: HTMLElement, name: string): void {
  let nodes = iconCopies.get(name);
  if (!nodes) {
    const holder = createDiv();
    setIcon(holder, name);
    iconCopies.set(name, (nodes = [...holder.childNodes]));
  }
  for (const n of nodes) el.appendChild(n.cloneNode(true));
}

/**
 * What is typed between Enter in a title (or a click on «+ New») and the new row's own field (acceptance 31.10,
 * S3-4). The row is a file Obsidian writes and «Bases» report back a quarter of a second later; a field stands at the
 * new row's place at once and takes every key, and the new row's edit takes over its text, caret and the Enter or
 * Esc that ended it. One at a time.
 */
interface Carried {
  text: string;
  from: number;
  to: number;
  /** The key that ended this row's title; `null` — still being typed. */
  end: 'Enter' | 'Escape' | 'Tab' | null;
}
export interface Carry {
  input: HTMLInputElement;
  initialTitle: string;
  touched: boolean;
  composedText: string;
  composing: boolean;
  afterComposition?: () => void;
  /** A gesture after an early Tab cancels its reveal, never the write. */
  cancelTab?: () => void;
  releaseScope: () => void;
  /** Titles ended with Enter before their rows came, oldest first: Enter, typing, Enter again — each its own row. */
  done: Carried[];
  row: HTMLElement;
  id: string;
  group: string;
  after?: string;
  /** Set only after the file and its initial properties are safe to edit. */
  path?: string;
  released?: () => void;
}
let carryId = 0;
const visibleCarries = new WeakMap<HTMLElement, Set<Carry>>();
const carries = new WeakMap<HTMLElement, Carry>();

/** One keyboard queue per view. The temporary field is a title slot in that table's own scroll surface. */
function startCarry(
  app: App,
  root: HTMLElement,
  row: HTMLElement,
  slot: HTMLElement,
  words: HTMLElement,
  initialTitle: string,
  group: string,
  after?: string,
  previous?: Carry,
): Carry {
  if (!previous) carries.get(root)?.releaseScope();
  const input =
    previous?.input ??
    slot.createEl('input', {
      type: 'text',
      cls: 'buba-base-title-input mod-carry',
      attr: { placeholder: initialTitle, 'aria-label': t('typeTitle') },
    });
  input.maxLength = TITLE_LIMIT;
  input.dataset.bubaNewTitle = '1';
  if (previous) {
    slot.appendChild(input);
    previous.row.remove();
    previous.row = row;
    previous.group = group;
    previous.after = after;
    previous.path = undefined;
    words.setText(input.value || input.placeholder);
    input.focus({ preventScroll: true });
    return previous;
  }
  const scope = new Scope(app.scope);
  let pushed = false;
  const focusScope = () => {
    if (pushed || input.ownerDocument.activeElement !== input) return;
    pushed = true;
    app.keymap.pushScope(scope);
  };
  const releaseScope = () => {
    if (!pushed) return;
    pushed = false;
    app.keymap.popScope(scope);
  };
  const c: Carry = {
    id: `carry-${++carryId}`,
    group,
    after,
    input,
    row,
    releaseScope,
    done: [],
    initialTitle,
    touched: false,
    composedText: '',
    composing: false,
  };
  const selectInitialTitle = () => {
    c.touched = false;
    c.composedText = '';
    input.value = initialTitle;
    input.setSelectionRange(0, initialTitle.length);
  };
  selectInitialTitle();
  const mirror = () =>
    input.parentElement?.querySelector('.buba-base-title-text')?.setText(input.value || input.placeholder);
  const end = (key: 'Enter' | 'Escape' | 'Tab') => {
    if (input.readOnly) return;
    const text = !c.touched && input.value === initialTitle ? '' : input.value;
    c.done.push({
      text,
      from: input.selectionStart ?? text.length,
      to: input.selectionEnd ?? text.length,
      end: key,
    });
    if (key === 'Tab') {
      input.readOnly = true;
      const events = ['pointerdown', 'wheel', 'touchstart', 'keydown'];
      const cancel = () => {
        for (const type of events) input.win.removeEventListener(type, cancel, true);
        c.cancelTab = undefined;
      };
      c.cancelTab = cancel;
      for (const type of events) input.win.addEventListener(type, cancel, true);
      return;
    }
    selectInitialTitle();
    mirror();
    // Esc ends the typing: nothing after it is a title.
    if (key === 'Escape') input.readOnly = true;
  };
  scope.register([], 'Escape', (event) => {
    if (c.composing || event.isComposing || input.ownerDocument.activeElement !== input) return;
    end('Escape');
    return false;
  });
  input.addEventListener('compositionstart', () => {
    c.composing = true;
  });
  input.addEventListener('compositionend', () => {
    c.composing = false;
    // The final input event can follow compositionend.
    if (c.afterComposition) input.win.requestAnimationFrame(() => c.afterComposition?.());
    c.composedText = input.value;
  });
  input.addEventListener('focus', focusScope);
  input.addEventListener('blur', releaseScope);
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || c.composing) return;
    if (
      e.key === 'Enter' ||
      e.key === 'Escape' ||
      (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey)
    ) {
      e.preventDefault();
      e.stopPropagation();
      end(e.key);
    }
  });
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('input', () => {
    c.touched = true;
    if (!c.composing) c.composedText = input.value;
    mirror();
  });
  let visible = visibleCarries.get(root);
  if (!visible) visibleCarries.set(root, (visible = new Set()));
  visible.add(c);
  carries.set(root, c);
  input.focus({ preventScroll: true });
  focusScope();
  // Creation owns these keystrokes until its editor, refusal or view teardown consumes them.
  // Indexing a large vault can take longer than the person takes to type the whole title.
  return c;
}

export function ownsCarry(root: HTMLElement, carry: Carry): boolean {
  return carries.get(root) === carry;
}

/** Stable text for the first write, without consuming the field or a queued Enter. */
export function carryTitle(c: Carry | undefined): string {
  return (c?.done[0]?.text ?? c?.composedText ?? '').trim();
}

export function dropCarry(root: HTMLElement, c = carries.get(root)): void {
  if (!c) return;
  if (carries.get(root) === c) carries.delete(root);
  c.releaseScope();
  c.cancelTab?.();
  c.afterComposition = undefined;
  c.row.remove();
  if (visibleCarries.get(root)?.delete(c)) c.released?.();
}

/**
 * The title typed for the next new row, its caret and the key that ended it; `null` — none. A title ended with
 * Enter leaves the field standing for the row after it; otherwise the field is gone.
 */
export function takeCarry(root: HTMLElement, c: Carry | undefined): Carried | null {
  if (!c) return null;
  const first = c.done.shift();
  if (first?.end === 'Enter') return first;
  if (first) {
    dropCarry(root, c);
    return first;
  }
  const text = !c.touched && c.input.value === c.initialTitle ? '' : c.input.value;
  const out: Carried = {
    text,
    from: c.input.selectionStart ?? text.length,
    to: c.input.selectionEnd ?? text.length,
    end: null,
  };
  dropCarry(root, c);
  return out;
}

/** Rows with a menu: a table row and a list row (not «New» or a summary). */
/** Windows a list row's «Edit» opens (a value's picker, a menu, a date): a press in them keeps the edit on. */
const KEEPS_ROW_EDIT = '.buba-base-pop, .buba-base-pop-cover, .menu, .modal-container, .suggestion-container';
const ROW_SELECTOR = '.buba-base-row[data-buba-open], .buba-base-list-row[data-buba-open]';
/** Only the title opens a table row. Values, the overflow menu and other controls have their own action. */
const ROW_OWN_TAPS =
  '.buba-base-cell:not([data-type="title"]), button, .buba-base-list-prop, ' +
  '.buba-base-nest-arrow:not(.is-leaf), .buba-base-gutter, .buba-base-comment-badge, ' +
  '.buba-base-clip, .buba-base-list-add-mark, input, textarea, [contenteditable="true"]';

/** Types not edited by a click on their value (the core's list, kept under this name for the views). */
/**
 * Whether a row's margin (its grip and box) is drawn with the row rather than when the pointer first comes over it:
 * a row chosen, and any device without hover — Obsidian mobile (an iPad), a touch screen. A finger's first press
 * there must find the grip and the box already drawn: a press on a margin drawn under it does not start a drag.
 */
export function gutterWithRow(win: Window, chosen: boolean): boolean {
  return chosen || Platform.isMobile || !win.matchMedia('(hover: hover)').matches;
}

/** Rows whose margin is not drawn yet, with what draws it (`RowsLayout.#gutter`). */
const gutterFills = new WeakMap<HTMLElement, () => void>();

/** Draws a row's margin — its grip and its box — if it is not drawn yet: rows are chosen (row-select.ts). */
export function fillGutter(row: HTMLElement): void {
  gutterFills.get(row)?.();
}

/** The key of a row's copy drawn in group `group` (`data-vkey`): a row of several values has one per group. */
export function rowKey(group: string, path: string): string {
  return `r\u0001${group}\u0001${path}`;
}

export const NOT_EDITABLE: readonly FieldType[] = READ_ONLY_TYPES;
/** A click opens either the value editor or the computed property's settings. */
export const opensOnClick = (type: FieldType): boolean =>
  !NOT_EDITABLE.includes(type) || type === 'formula' || type === 'rollup';

/**
 * The maps of the rows a layout draws, by place in its items (`g` is read from the items of the data drawn now): made
 * on first need, and kept while the items stand as they did (G40).
 */
interface RowsIndex {
  /** The items the maps were made from. */
  items: Item[];
  /** Each row by path: its place and its key (a note grouped twice: its last copy). */
  itemOf: Map<string, { i: number; key: string }>;
  /** Each row by key: its place. */
  byKey: Map<string, number>;
  /** Each item with a group by key: its place. */
  groupAt: Map<string, number>;
  drawn: DrawnRows;
}

/** Whether two lists of items draw the same items in the same places: the same keys (`RowsLayout.#key`). */
function sameItems(a: readonly Item[], b: readonly Item[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.kind !== y.kind) return false;
    if (x.kind === 'carry' && y.kind === 'carry' && x.carry !== y.carry) return false;
    if (x.kind === 'draft' && y.kind === 'draft' && x.draft !== y.draft) return false;
    if (x.kind === 'row' && y.kind === 'row' && x.creating !== y.creating) return false;
    if ('g' in x && 'g' in y && x.g.key !== y.g.key) return false;
    if (x.kind === 'row' && y.kind === 'row' && x.e.file.path !== y.e.file.path) return false;
    if (x.kind === 'addsub' && y.kind === 'addsub' && x.parent.file.path !== y.parent.file.path) return false;
  }
  return true;
}

/* 
                                                                                                                      
                                                                                                             
 */
export function propNear(target: HTMLElement, x: number, y: number): HTMLElement | null {
  let strip: HTMLElement | null = target.hasClass?.('buba-base-list-props') ? target : null;
  // Above or under the strip, in the row's own padding: the value under or over the press.
  if (!strip && target.hasClass?.('buba-base-list-row'))
    for (const child of Array.from(target.children) as HTMLElement[]) {
      if (!child.hasClass('buba-base-list-props')) continue;
      const r = child.getBoundingClientRect();
      if (x < r.left || x > r.right) continue;
      strip = child;
      y = Math.min(Math.max(y, r.top), r.bottom);
    }
  if (!strip) return null;
  let best: HTMLElement | null = null;
  let dist = Infinity;
  for (const child of Array.from(strip.children) as HTMLElement[]) {
    if (!child.hasClass('buba-base-list-prop') || !child.hasClass('is-editable')) continue;
    const r = child.getBoundingClientRect();
    if (r.width <= 0 || y < r.top || y > r.bottom) continue;
    const d = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    if (d < dist) {
      dist = d;
      best = child;
    }
  }
  return best;
}

interface ListCreation {
  draft: RowCreation;
  g: GroupData;
  parent?: TFile;
  after?: TFile;
  depth: number | null;
  row?: HTMLElement;
  input?: HTMLInputElement;
  off?: () => void;
  bound?: Entry;
  moving?: boolean;
  reveal?: boolean;
}

/** A saved cross-base list keeps stable column keys for layout and native property names for edits. */
export interface ListSources {
  readonly sourceProp: string;
  renderSource(el: HTMLElement, file: TFile): void;
  db(file: TFile): Db;
  schema(column: string): FieldSchema;
  prop(file: TFile, column: string): string | null;
  column(file: TFile, prop: string): string;
}

export class RowsLayout implements CursorLayout {
  readonly kind: Kind;
  readonly scroller: HTMLElement;
  readonly list: VirtualList;
  readonly #ctx: ViewCtx;
  readonly #cols: string[];
  readonly #relationCounts: Set<string>;
  #subitemsProp: string | null = null;
  #refreshChildren: (() => void) | null = null;
  #subitemsWidth = 0;
  #groupProp: string | null = null;
  readonly #creations = new Map<RowCreation, ListCreation>();
  #nesting: ((entries: Entry[]) => NestedEntry[]) | null = null;
  #desktopListNested = false;
  #foldMotion: { head: HTMLElement; key: string | null; motion: FoldMotion | null } | null = null;
  #foldApplying = false;
  /** Row menus: a right click, or a long press on a phone, where WebKit sends no `contextmenu` (stage 7). */
  readonly #menus = new RowMenus();
  /** A phone's list: rows dragged by a finger after a long press (G30b); `null` elsewhere. */
  readonly #touch: RowsTouch | null = null;
  /*                                                                                  */
  #pressOff: (() => void) | null = null;
  readonly #axisOff?: () => void;
  readonly #edges?: ReturnType<typeof watchBaseViewEdges>;

  /** Date columns by property: as wide as the longest date shown, and as its short form (RJ-2). */
  #dateColumns = new Map<string, { full: number; short: number }>();
  /* 
                                                                                                               
                                                                                                                     
                                                                                                                
                                                      
   */
  readonly #dateWidths = new Map<string, [full: number, short: number]>();

  /*                                                                                          */
  #peopleColumns = new Map<string, number>();
  /** The groups drawn: the dates of their rows set the date columns. */
  #groups: GroupData[] = [];
  /** The rows drawn, with their nesting depth: the longest title sets the plan. */
  #rowItems: { e: Entry; depth: number }[] = [];
  #phoneNesting = false;
  #phoneMaxDepth = 0;
  #fitsPhoneDepth: ((depth: number) => boolean) | null = null;
  readonly #phoneFields: { before: string[]; after: string[] };
  #phoneFitFrame = 0;
  #phoneFitObserver: ResizeObserver | null = null;
  #phoneFitWidth = 0;
  #phonePriorityMeasured = false;
  #phoneMenuNeedsFit = false;
  readonly #phonePictureChanges = new WeakSet<HTMLElement>();
  #phoneIndent = phoneIndentPlan(0, 0, 0);

  readonly #titleWidths = new Map<string, number>();
  #fontsRead: ListFonts | null = null;

  /** The data or the columns changed: the plan is made again at the next update. */
  #planStale = true;

  #metadataPanel: { key: string; pop: Popover } | null = null;
  #metadataRefresh: (() => void) | null = null;
  #chipZoom = 0;
  #metadataFocus: {
    key: string;
    from: HTMLElement;
    relation?: string;
    empty?: boolean;
    replaced?: boolean;
  } | null = null;
  #metadataFocusOff: (() => void) | null = null;
  /** Columns of the table the view freezes at its left edge (Notion's «Freeze up to column», audit 31.10). */
  #frozenWanted = 0;
  /** Of them, the ones frozen now: as many as fit in half the table's visible width (`fitsFrozen`). */
  #frozen = 0;
  /** The header's column cells, frozen anew when the table's width changes. */
  readonly #headCells: HTMLElement[] = [];
  /** The table's visible width `#frozen` was counted for. */
  #frozenWidth = 0;

  readonly #sources?: ListSources;

  #db(file: TFile): Db {
    return this.#sources?.db(file) ?? this.#ctx.db;
  }

  #schema(column: string): FieldSchema {
    return this.#sources?.schema(column) ?? this.#ctx.db.schema(column);
  }

  #props(file: TFile, columns: string[]): string[] {
    return this.#sources ? columns.flatMap((col) => this.#sources!.prop(file, col) ?? []) : columns;
  }

  #column(file: TFile, prop: string): string {
    return this.#sources?.column(file, prop) ?? prop;
  }

  constructor(ctx: ViewCtx, root: HTMLElement, kind: Kind, columns = ctx.shown(), sources?: ListSources) {
    this.#sources = sources;
    this.#ctx = ctx;
    this.kind = kind;
    this.#relationCounts = new Set(ctx.relationCountProps?.() ?? []);
    const phoneList = kind === 'list' && Platform.isPhone;
    this.#cols =
      kind === 'list' && !Platform.isPhone
        ? listPropertyOrder(columns, (p) => this.#schema(p).type)
        : columns;
    this.#phoneFields = phoneList ? aroundTitle(this.#cols) : { before: [], after: [] };
    this.scroller = makeBaseScroller(root, kind, Platform.isMobile);
    let body: HTMLElement;
    if (kind === 'table') {
      if (Platform.isMobile) this.#axisOff = watchBasePan(this.scroller, Platform.isPhone);
      const table = this.scroller.createDiv({ cls: 'buba-base-table' });
      const vars: Record<string, string> = {};
      this.#cols.forEach((p, i) => (vars[`--c${i}`] = `${this.#colWidth(p)}px`));
      vars['--buba-base-table-min'] = `${this.#cols.reduce((s, p) => s + this.#colWidth(p), 0) + 40}px`;
      if (Platform.isPhone) {
        vars['--buba-base-phone-group-height'] = `${PHONE_TABLE_GROUP_HEIGHT}px`;
        vars['--buba-base-phone-group-gap'] = `${PHONE_TABLE_GROUP_GAP}px`;
      }
      (Platform.isMobile ? baseViewport(this.scroller) : table).setCssProps(vars);
      //                                                                                       
      this.#frozenWanted = Math.min(ctx.frozenColumns(), this.#cols.length);
      this.#frozen = this.#frozenFit();
      this.#header(table);
      body = table.createDiv({ cls: 'buba-base-body' });
      this.#edges = watchBaseViewEdges(this.scroller, table, root);
      //                                                                                         
      const sc = this.scroller;
      sc.addEventListener(
        'scroll',
        () => {
          const away = sc.scrollLeft > 0;
          if (away !== sc.hasClass('is-scrolled-x')) sc.toggleClass('is-scrolled-x', away);
        },
        { passive: true },
      );
    } else {
      //                                                                                                    
      //                                         
      body = this.scroller.createDiv({ cls: 'buba-base-list buba-base-body' });
      body.dataset.density = ctx.listDensity();
      if (!phoneList && ctx.listHoverReveal?.() === false && this.#cols.some((p) => p !== TITLE_PROP))
        body.dataset.listReveal = 'manual';
      if (phoneList) {
        body.toggleClass('has-phone-flag', this.#phoneFields.before.length > 0);
      }
    }
    this.list = new VirtualList(body);
    this.#menus.attach(
      body,
      (at) => this.#rowMenu(at),
      ROW_SELECTOR,
      kind === 'table' ? DRAG_SLOP_PX : undefined,
    );
    if (Platform.isPhone)
      this.#pressOff = pressFill(
        baseViewport(this.scroller),
        ROW_SELECTOR,
        ROW_OWN_TAPS,
        this.scroller.win,
        0,
      );
    if (kind === 'list' && Platform.isPhone) {
      this.#touch = new RowsTouch(this, ctx, body, () => (this.#groupProp ? this.#groups : null));
      // A file's placeholder and its loaded picture can have different intrinsic widths.
      const refitPicture = (ev: Event): void => {
        if (!isA(ev.target, HTMLElement) || ev.target.closest('.is-phone-overflow-only')) return;
        const strip = ev.target.closest<HTMLElement>('.buba-base-phone-fields');
        if (!strip?.dataset.fit || this.#phonePictureChanges.has(strip)) return;
        this.#phonePictureChanges.add(strip);
        this.#schedulePhoneFit();
      };
      body.addEventListener(PICTURE_EVENT, refitPicture);
      body.addEventListener('load', refitPicture, true);
    }
    // A value or title cut with «…» says itself whole on hover (A7); one listener for the whole list.
    if (!Platform.isPhone) body.addEventListener('pointerover', (e) => cutTip(e.target));
  }

  #rowMenu(at: RowMenuAt): void {
    // A finger that may still lift the row (rows-touch.ts): its menu opens at the release, as on the board.
    if (this.#touch?.holds(at.row)) return;
    const file = this.#ctx.app.vault.getFileByPath(at.row.dataset.bubaOpen ?? '');
    if (file) this.#ctx.rowMenu(at, file);
  }

  /** New data: the items are rebuilt; drawn items whose version did not change stay as they are. */
  setData(
    groups: GroupData[],
    groupProp: string | null,
    nesting: ((entries: Entry[]) => NestedEntry[]) | null = null,
    showDisclosure = !!nesting,
  ): void {
    if (!this.#foldApplying) this.#cancelSubitemFold();
    this.#nesting = nesting;
    const desktopListNested = this.kind === 'list' && !Platform.isPhone && !!nesting && showDisclosure;
    if (desktopListNested !== this.#desktopListNested) this.list.invalidate();
    this.#desktopListNested = desktopListNested;
    this.#groupProp = groupProp;
    this.#groups = groups;
    // Dates changed: their columns are measured again, and rows drawn with other widths are drawn again.
    const dates = this.#dateColumns;
    const people = this.#peopleColumns;
    this.#dateColumns = new Map();
    this.#peopleColumns = new Map();
    if ([...dates].some(([p, w]) => JSON.stringify(this.#dateColumn(p)) !== JSON.stringify(w)))
      this.list.invalidate();
    const items: Item[] = [];
    const canAdd = !this.#sources && !this.#ctx.db.baseLocked();
    for (const top of groups) {
      if (groupProp) items.push({ kind: 'group', g: top });
      if (groupProp && top.collapsed) continue;
      // Second-level groups each with their rows and their own «New», which gets both groups' values.
      for (const g of top.children ?? [top]) {
        if (g !== top) {
          items.push({ kind: 'group', g });
          if (g.collapsed) continue;
        }
        if (nesting)
          for (const l of withAddLines(nesting(g.entries))) {
            if (l.kind === 'row') items.push({ kind: 'row', g, e: l.n.item, n: l.n });
            else if (this.#ctx.canCreateNext?.(l.parent.file, true) ?? canAdd)
              items.push({ kind: 'addsub', g, parent: l.parent, depth: l.depth });
          }
        else for (const e of g.entries) items.push({ kind: 'row', g, e });
        if (canAdd) items.push({ kind: 'add', g });
        if (this.kind === 'table') items.push({ kind: 'summary', g });
      }
    }
    // A search that finds nothing: only its word, in the middle, without the groups, «New» lines and the header, as
    //                                                                     
    const found = groups.some((g) => g.entries.length);
    const searchEmpty = !found && this.#ctx.searching();
    this.scroller.toggleClass('is-search-empty', searchEmpty);
    if (!found) {
      if (searchEmpty && !this.#creations.size) {
        items.length = 0;
        items.push({ kind: 'empty' });
      } else if (canAdd && !items.some((item) => item.kind === 'add')) {
        // A filtered or grouped view can have no group to attach its first «New» line to.
        items.push({ kind: 'add', g: EMPTY_GROUP });
      }
    }
    for (const creation of this.#creations.values()) {
      const previousDraftIndex = this.#items.findIndex((item) => this.#key(item) === creation.draft.id);
      if (creation.draft.done) {
        creation.off?.();
        if (this.scroller.doc.activeElement === creation.input)
          this.scroller.closest<HTMLElement>('.buba-base')?.focus({ preventScroll: true });
        this.list.unpin(creation.draft.id);
        this.#creations.delete(creation.draft);
      } else {
        // The local editor owns this one position until its single real file has been written and named.
        for (let i = items.length - 1; i >= 0; i--)
          if (items[i]?.kind === 'row' && (items[i] as { e: Entry }).e.file.path === creation.draft.path)
            items.splice(i, 1);
        let at = -1;
        if (creation.after)
          at =
            items.findIndex(
              (item) =>
                item.kind === 'row' &&
                item.g.key === creation.g.key &&
                item.e.file.path === creation.after!.path,
            ) + 1;
        else if (creation.parent) {
          at = items.findIndex(
            (item) =>
              item.kind === 'addsub' &&
              item.g.key === creation.g.key &&
              item.parent.file.path === creation.parent!.path,
          );
          if (at < 0)
            at =
              items.findIndex(
                (item) =>
                  item.kind === 'row' &&
                  item.g.key === creation.g.key &&
                  item.e.file.path === creation.parent!.path,
              ) + 1;
        } else {
          at = items.findIndex((item) => item.kind === 'add' && item.g.key === creation.g.key);
        }
        if (at < 0 || (at === 0 && (creation.parent || creation.after))) {
          const groupEnd = items.findIndex((item) => item.kind === 'add' && item.g.key === creation.g.key);
          at =
            groupEnd >= 0
              ? groupEnd
              : previousDraftIndex >= 0
                ? Math.min(previousDraftIndex, items.length)
                : items.length;
        }
        items.splice(
          at,
          0,
          creation.bound
            ? { kind: 'row', g: creation.g, e: creation.bound, creating: creation.draft }
            : { kind: 'draft', g: creation.g, draft: creation.draft, depth: creation.depth },
        );
      }
    }
    const root = this.scroller.closest<HTMLElement>('.buba-base');
    const pending = root && this.kind === 'table' ? visibleCarries.get(root) : undefined;
    if (pending) {
      for (const carry of pending) {
        if (carry.path && items.some((it) => it.kind === 'row' && it.e.file.path === carry.path)) continue;
        let at = carry.after
          ? items.findIndex(
              (it) => it.kind === 'row' && it.e.file.path === carry.after && it.g.key === carry.group,
            )
          : -1;
        if (at >= 0) at++;
        else at = items.findIndex((it) => it.kind === 'add' && it.g.key === carry.group);
        if (at < 0) at = items.findIndex((it) => it.kind === 'add');
        items.splice(at < 0 ? items.length : at, 0, { kind: 'carry', carry });
      }
    }
    this.#rowItems = items.flatMap((it) =>
      it.kind === 'row' ? [{ e: it.e, depth: it.n?.depth ?? -1 }] : [],
    );
    const leading = this.#leadingColumns;
    this.#leadingColumns = new Map();
    if ([...leading].some(([p, width]) => this.#leadingWidth(p) !== width)) this.list.invalidate();
    // People are counted in the rows drawn, sub-items too: a column of several people is measured once they are known.
    if ([...people].some(([p, w]) => this.#personColumn(p) !== w)) this.list.invalidate();
    // The maps of the rows drawn are made when first asked (`#index`), and kept while the items stand as they did.
    this.#items = items;
    const subitemsProp =
      nesting && this.kind === 'list' && !Platform.isPhone && !this.#sources
        ? this.#ctx.db.taskSubitemsProp()
        : null;
    // The leading tracks are shared by every row. Only a count placed before the title needs measuring.
    let subitemsWidth = 0;
    if (subitemsProp && aroundTitle(this.#cols).before.includes(subitemsProp)) {
      const own = this.#ctx.listWidth?.(subitemsProp);
      if (own != null) subitemsWidth = own;
      else {
        const fonts = this.#fonts();
        const counts = new Set(items.flatMap((it) => (it.kind === 'row' && it.n?.count ? [it.n.count] : [])));
        for (const count of counts)
          subitemsWidth = Math.max(
            subitemsWidth,
            Math.ceil(textWidth(t('subitemsCount', { count }), fonts?.text ?? '13px sans-serif')) + 24,
          );
      }
    }
    if (subitemsWidth !== this.#subitemsWidth || subitemsProp !== this.#subitemsProp) this.list.invalidate();
    this.#subitemsWidth = subitemsWidth;
    this.#subitemsProp = subitemsProp;
    this.#dropContext = null;
    this.#planStale = true;
    // No row here has sub-items: a phone gives the empty place of the arrow back to the titles.
    const nestingShown = items.some(
      (it) => it.kind === 'row' && !!it.n && !it.n.flat && (it.n.hasChildren || it.n.depth > 0),
    );
    if (nestingShown !== this.#phoneNesting && Platform.isPhone && this.kind === 'list') {
      this.list.invalidate();
      this.#phoneFitWidth = 0;
    }
    this.#phoneNesting = nestingShown;
    if (Platform.isPhone && this.kind === 'list') {
      const depth = nestingShown ? this.#rowItems.reduce((max, row) => Math.max(max, row.depth), 0) : 0;
      if (depth !== this.#phoneMaxDepth && !this.#fitsPhoneDepth?.(depth)) this.#phoneFitWidth = 0;
      this.#phoneMaxDepth = depth;
    }
    this.scroller.toggleClass('has-nesting', nestingShown);
    const H = Platform.isPhone ? PHONE_HEIGHTS : HEIGHTS;
    const density = this.#ctx.listDensity();
    const row =
      this.kind === 'table'
        ? H.tableRow
        : Platform.isPhone && this.#ctx.phoneTwoLines()
          ? H.listRowTwoLines
          : density === 'compact'
            ? H.listRowCompact
            : density === 'spacious'
              ? H.listRowSpacious
              : H.listRow;
    const phoneList = Platform.isPhone && this.kind === 'list';
    const rowHeight = phoneList ? this.#phoneRowHeight() : row;
    const groupHeight = Platform.isPhone && this.kind === 'table' ? PHONE_TABLE_GROUP_HEIGHT : H.group;
    const heights = new ItemHeights(
      items.map((it) =>
        it.kind === 'row' || it.kind === 'carry'
          ? rowHeight
          : it.kind === 'group'
            ? groupHeight
            : it.kind === 'add' || it.kind === 'addsub' || it.kind === 'draft'
              ? H.add
              : it.kind === 'summary'
                ? H.summary
                : H.empty,
      ),
    );
    const guideDepths =
      this.kind === 'list' && nesting
        ? items.map((it) => {
            if (it.kind === 'draft' || it.kind === 'addsub') return it.depth ?? 0;
            if (it.kind !== 'row') return 0;
            return it.creating ? (this.#creations.get(it.creating)?.depth ?? 0) : (it.n?.depth ?? 0);
          })
        : null;
    if (pending?.size)
      items.forEach((it, i) => {
        if (it.kind === 'carry') it.carry.row.setCssProps({ '--buba-base-y': `${heights.start(i)}px` });
      });
    this.list.set({
      heights,
      key: (i) => this.#key(items[i]!),
      version: (i) => this.#version(items[i]!),
      decorate: guideDepths
        ? (i, el) => {
            const depth = guideDepths[i] ?? 0;
            const existing = el.querySelector<HTMLElement>(':scope > .buba-base-list-guides');
            el.toggleClass('has-nest-guides', depth > 0);
            if (!depth) {
              existing?.remove();
              return;
            }
            const guide =
              existing ?? el.createSpan({ cls: 'buba-base-list-guides', attr: { 'aria-hidden': 'true' } });
            guide.setCssProps({
              '--buba-guide-depth': String(depth),
              '--buba-guide-continuing': String(Math.min(depth, guideDepths[i + 1] ?? 0)),
              '--buba-guide-slot': `${heights.size(i)}px`,
            });
          }
        : undefined,
      refreshed: (el) => {
        if (this.kind === 'list' && Platform.isPhone) this.#fitPhoneFields();
        if (this.kind !== 'list' || Platform.isPhone) return;
        let leadingChanged = false;
        if (el.hasClass('is-aligned')) {
          leadingChanged = fitLeadingColumns(this.list.content, aroundTitle(this.#cols).after.length > 0);
          if (this.#desktopStack.fit(this.list.content, true, el, leadingChanged)) {
            fitListGlyphs(el, false);
            fitListGlyphs(el, true);
          }
        }
        const width = this.list.content.clientWidth;
        const plan = JSON.stringify([width, this.#desktopStack.overflowProps(el)]);
        if (leadingChanged || plan !== this.#emptyActionPlan) this.#fitExpandedActions(leadingChanged, width);
        else this.#fitExpandedRow(el, true);
        this.#alignTree();
      },
      render: (i) => {
        const item = items[i]!;
        const db = item.kind === 'row' ? this.#db(item.e.file) : this.#ctx.db;
        const el = db.withRowReads(() => this.#render(item, i));
        // The item's key in the page: a group's fold finds the same item drawn anew (group-motion.ts).
        el.dataset.vkey = this.#key(items[i]!);
        return el;
      },
    });
    const panel = this.#metadataPanel;
    if (panel && !this.#index().byKey.has(panel.key)) {
      panel.pop.cancelDraft?.();
      panel.pop.close(false);
    }
    this.#refreshChildren?.();
    if (this.#expandFocus) this.#focusExpandedTitle();
  }

  #phoneRowHeight(): number {
    const style = this.scroller.win.getComputedStyle(this.list.content);
    const title = parseFloat(style.fontSize) || 15;
    const metadata = parseFloat(style.getPropertyValue('--font-ui-smaller')) || 12;
    const first = Math.max(PHONE_HEIGHTS.listRow, Math.ceil(title * 1.4 + 16));
    const second = this.#ctx.phoneTwoLines() ? Math.max(40, Math.ceil(metadata * 1.4 + 8)) : 0;
    this.list.content.setCssProps({
      '--buba-phone-first': `${first}px`,
      '--buba-phone-second': `${second}px`,
    });
    return first + second;
  }

  /** The items of the data drawn now. */
  #items: Item[] = [];
  #dropContext: { byGroup: Map<string, NestedEntry[]>; byPath: Map<string, Set<string>> } | null = null;
  /** Their maps, made on first need (`#index`); `null` — not made for this data yet. */
  #ix: RowsIndex | null = null;

  /**
   * The maps of the rows drawn: each row by path and by key, each item's group, the order the cursor walks. Made
   * when first asked for this data; new data that draws the same items in the same places (an edit of a value)
   * keeps them — the keyboard's cursor asks them on every redraw, 160 ms on 50 000 rows (G40).
   */
  #index(): RowsIndex {
    const now = this.#items;
    const was = this.#ix;
    if (was && (was.items === now || sameItems(was.items, now))) {
      was.items = now;
      return was;
    }
    const ix: RowsIndex = {
      items: now,
      itemOf: new Map(),
      byKey: new Map(),
      groupAt: new Map(),
      drawn: drawnRows([]),
    };
    const drawn: { key: string; path: string }[] = [];
    now.forEach((it, i) => {
      if ('g' in it) ix.groupAt.set(this.#key(it), i);
      if (it.kind !== 'row') return;
      const key = this.#key(it);
      const path = it.e.file.path;
      ix.itemOf.set(path, { i, key });
      ix.byKey.set(key, i);
      drawn.push({ key, path });
    });
    // The order and each row's place: the keyboard's cursor asks them on every key (G20). It goes by the row drawn,
    // not by its note: grouped by a list, a note stands in several groups (review b1).
    ix.drawn = drawnRows(drawn);
    return (this.#ix = ix);
  }

  /** The group of the item at place `i` of the data drawn now. */
  #groupOfItem(i: number | undefined): GroupData | null {
    const it = i === undefined ? undefined : this.#items[i];
    return it && 'g' in it ? it.g : null;
  }

  /** A row drawn by its key: its place and its group. */
  #rowAt(key: string): { i: number; g: GroupData } | null {
    const i = this.#index().byKey.get(key);
    const g = this.#groupOfItem(i);
    return i === undefined || !g ? null : { i, g };
  }

  /** Rows in the order shown; the same array until the data changes — not to be changed by the caller. */
  order(): string[] {
    return this.#index().drawn.paths as string[];
  }

  /** A row's place in the order shown; −1 — not shown. */
  readonly indexOf = (path: string): number => this.#index().drawn.indexOfPath(path);

  // ---------- the keyboard's cursor (cell-nav.ts) ----------

  /** The rows the cursor walks; asking for them makes no map until one of them is read. */
  rows(): RowOrder {
    return this.#rowOrder;
  }
  readonly #rowOrder: RowOrder = ((layout: RowsLayout): RowOrder => ({
    // The rows drawn are the row items: counted without the maps.
    get length(): number {
      return layout.#rowItems.length;
    },
    at: (i) => layout.#index().drawn.rows.at(i),
    indexOf: (k) => layout.#index().drawn.rows.indexOf(k),
    noteAt: (i) => layout.#index().drawn.rows.noteAt?.(i),
    indexOfNote: (n) => layout.#index().drawn.rows.indexOfNote?.(n) ?? -1,
  }))(this);

  pathOf(key: string): string | null {
    return this.#index().drawn.pathOf(key);
  }

  keyOf(path: string): string | null {
    return this.#index().drawn.keyOf(path);
  }

  columns(): readonly string[] {
    return this.kind === 'table' ? this.#cols : [];
  }

  firstColumn(): number {
    return this.#frozen;
  }

  /** The box that scrolls the rows: the view's own scroller, else (a base on a page) the page around it. */
  #scrollBox(): HTMLElement {
    return scrollBox(this.scroller);
  }

  /** The inside of the box that scrolls, up and down: below the sticky header, above a sideways scrollbar. */
  #seen(box: HTMLElement): { from: number; to: number } {
    const win = box.win ?? window;
    const view = box.getBoundingClientRect();
    const head = this.kind === 'table' && box === verticalViewport(this.scroller) ? HEIGHTS.tableRow : 0;
    return {
      from: Math.max(view.top + box.clientTop, 0) + head,
      to: Math.min(view.top + box.clientTop + box.clientHeight, win.innerHeight),
    };
  }

  pageRows(): number {
    const { from, to } = this.#seen(this.#scrollBox());
    const H = Platform.isPhone ? PHONE_HEIGHTS : HEIGHTS;
    return Math.max(1, Math.floor((to - from) / (this.kind === 'table' ? H.tableRow : H.listRow)));
  }

  /**
   * Scrolls a row into sight, by the least that shows it whole — below the sticky header, above the bottom — and
   * draws it; with `prop`, sideways too: a cell right of the frozen columns, not under them (G20). Up and down from
   * the row's place in the list, not its element: a row far away is not in the page yet.
   */
  reveal(key: string, prop: string | null, center = false): void {
    const at = this.#rowAt(key);
    if (!at) return;
    const sc = this.scroller;
    const win = sc.win ?? window;
    const box = this.#scrollBox();
    const content = this.list.content.getBoundingClientRect().top;
    const top = content + this.list.offsetOf(at.i);
    const bottom = content + this.list.offsetOf(at.i + 1);
    // The box's inside, not its frame: a sideways scrollbar along its foot hid the last row's lower half.
    const { from, to } = this.#seen(box);
    if (center) box.scrollTop += revealOffset(top, bottom, from, to);
    else if (top < from) box.scrollTop -= from - top;
    else if (bottom > to) box.scrollTop += bottom - to;
    const draw = () => {
      const r = sc.getBoundingClientRect();
      this.update(Math.max(r.top, 0), Math.max(Math.max(r.top, 0), Math.min(r.bottom, win.innerHeight)));
    };
    draw();
    // The places of rows not drawn yet are guessed; the row drawn now says where it really stands.
    const drawn = this.rowElement(key)?.getBoundingClientRect();
    if (drawn && center) box.scrollTop += revealOffset(drawn.top, drawn.bottom, from, to);
    else if (drawn && drawn.top < from) box.scrollTop -= from - drawn.top;
    else if (drawn && drawn.bottom > to) box.scrollTop += Math.min(drawn.bottom - to, drawn.top - from);
    if (drawn && (drawn.top < from || drawn.bottom > to)) draw();
    if (prop === null || this.kind !== 'table') return;
    const col = this.#cols.indexOf(prop);
    if (col < 0) return;
    // A frozen column, or the first one after them (Home): the table back to its left edge.
    if (col <= this.#frozen) {
      sc.scrollLeft = 0;
      return;
    }
    const cell = this.#cellOf(key, prop);
    if (!cell) return;
    const c = cell.getBoundingClientRect();
    const { left, right } = this.#seenSideways();
    if (c.left < left) sc.scrollLeft -= left - c.left;
    else if (c.right > right) sc.scrollLeft += Math.min(c.right - right, c.left - left);
  }

  revealCreated(path: string): HTMLElement | null {
    const key = this.#index().itemOf.get(path)?.key;
    if (!key) return null;
    const prop = this.kind === 'table' && this.#cols.includes(TITLE_PROP) ? TITLE_PROP : null;
    this.reveal(key, prop && !this.isShown(key, prop) ? prop : null, true);
    return (prop && this.#cellOf(key, prop)) || this.rowElement(key);
  }

  /** The inside of the table sideways: right of the frozen columns. */
  #seenSideways(): { left: number; right: number } {
    const sc = this.scroller;
    const gutter =
      baseViewport(sc).querySelector<HTMLElement>('.buba-base-head > .buba-base-gutter')?.offsetWidth ?? 0;
    const frozen = this.#cols.slice(0, this.#frozen).reduce((sum, p) => sum + this.#colWidth(p), 0);
    const s = sc.getBoundingClientRect();
    return { left: s.left + sc.clientLeft + gutter + frozen, right: s.left + sc.clientLeft + sc.clientWidth };
  }

  /** Whether a row (with `prop`, its cell) is drawn and whole in sight. */
  isShown(key: string, prop: string | null): boolean {
    const el = this.rowElement(key);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const { from, to } = this.#seen(this.#scrollBox());
    if (r.bottom <= from || r.top >= to) return false;
    if (prop === null || this.kind !== 'table') return true;
    const cell = this.#cellOf(key, prop);
    if (!cell) return false;
    const col = this.#cols.indexOf(prop);
    if (col > -1 && col < this.#frozen) return true;
    const c = cell.getBoundingClientRect();
    const { left, right } = this.#seenSideways();
    return c.right > left && c.left < right;
  }

  /** The drawn cell of a row's property; `null` — not in the page. */
  #cellOf(key: string, prop: string): HTMLElement | null {
    const el = this.rowElement(key);
    if (!el) return null;
    for (const c of el.querySelectorAll<HTMLElement>(':scope > .buba-base-cell[data-prop]'))
      if (c.dataset.prop === prop) return c;
    return null;
  }

  rowElement(key: string): HTMLElement | null {
    return this.#index().byKey.has(key) ? this.list.element(key) : null;
  }

  /** Remember the visible file as well as the offset: filters or an edit may reorder the full list during search. */
  searchPlace() {
    const box = this.#scrollBox();
    const key = this.firstVisibleRow();
    const element = key ? this.rowElement(key) : null;
    return {
      path: key ? this.pathOf(key) : null,
      top: box.scrollTop,
      left: this.scroller.scrollLeft,
      offset: element ? element.getBoundingClientRect().top - this.#seen(box).from : 0,
    };
  }

  restoreSearchPlace(place: ReturnType<RowsLayout['searchPlace']>): void {
    const box = this.#scrollBox();
    box.scrollTop = place.top;
    this.scroller.scrollLeft = place.left;
    const key = place.path ? this.keyOf(place.path) : null;
    const at = key ? this.#rowAt(key) : null;
    if (!at || !key) return;
    const wanted = this.#seen(box).from + place.offset;
    box.scrollTop += this.list.content.getBoundingClientRect().top + this.list.offsetOf(at.i) - wanted;
    const rect = this.scroller.getBoundingClientRect();
    this.update(Math.max(rect.top, 0), Math.min(rect.bottom, this.scroller.win.innerHeight));
    const row = this.rowElement(key);
    if (row) box.scrollTop += row.getBoundingClientRect().top - wanted;
  }

  firstVisibleRow(): string | null {
    const { from } = this.#seen(this.#scrollBox());
    let best: { key: string; top: number } | null = null;
    for (const el of this.list.content.querySelectorAll<HTMLElement>(':scope > [data-buba-open]')) {
      const top = el.getBoundingClientRect().top;
      const key = el.dataset.vkey;
      if (key && this.#index().byKey.has(key) && top >= from - 1 && (!best || top < best.top))
        best = { key, top };
    }
    return best?.key ?? null;
  }

  /** The edit of a cell, as a click on it starts it: the title in place, a checkbox ticked, a value's editor. */
  editCell(key: string, prop: string): void {
    if (this.kind !== 'table' || Platform.isPhone) return;
    this.reveal(key, prop);
    const at = this.#rowAt(key);
    const cell = this.#cellOf(key, prop);
    const path = this.#index().drawn.pathOf(key);
    const file = path ? this.#ctx.app.vault.getFileByPath(path) : null;
    if (!at || !cell || !file || cell.hasClass('is-editing')) return;
    if (prop === TITLE_PROP) {
      this.#editTitle(cell, file, key, at.g);
      return;
    }
    if (!opensOnClick(this.#db(file).schema(prop).type)) return;
    this.#ctx.editAt(cell, file, prop, this.list, key);
  }

  /** Contextual rows, including virtual rows outside the viewport. Build only when a drag needs them. */
  #dropContexts() {
    if (!this.#dropContext) {
      const byGroup = new Map<string, NestedEntry[]>();
      const byPath = new Map<string, Set<string>>();
      for (const item of this.#items) {
        if (item.kind !== 'row' || !item.n?.context) continue;
        const rows = byGroup.get(item.g.key);
        if (rows) rows.push(item.n);
        else byGroup.set(item.g.key, [item.n]);
        const path = item.e.file.path;
        const groups = byPath.get(path);
        if (groups) groups.add(item.g.key);
        else byPath.set(path, new Set([item.g.key]));
      }
      this.#dropContext = { byGroup, byPath };
    }
    return this.#dropContext;
  }

  dropContextRows(group: GroupData | null): readonly NestedEntry[] {
    return this.#dropContexts().byGroup.get(group?.key ?? '') ?? [];
  }

  dropContextGroups(path: string): ReadonlySet<string> | undefined {
    return this.#dropContexts().byPath.get(path);
  }

  /** A nested copy's displayed depth, or null if it is missing or the layout is flat. */
  dropDepth(path: string, group: GroupData | null): number | null {
    const i = this.#index().byKey.get(rowKey(group?.key ?? '', path));
    const item = i === undefined ? undefined : this.#items[i];
    return item?.kind === 'row' && !item.n?.flat ? (item.n?.depth ?? null) : null;
  }

  /** The group a row is drawn in. */
  hasDropGroup(test: (group: GroupData) => boolean): boolean {
    return this.#groups.some(test);
  }

  groupOf(path: string): GroupData | null {
    return this.#groupOfItem(this.#index().itemOf.get(path)?.i);
  }

  /** The group of a drawn item — a row's copy, a header, a «New» line — by its key (`data-vkey`). */
  groupAt(vkey: string | undefined): GroupData | null {
    return vkey ? this.#groupOfItem(this.#index().groupAt.get(vkey)) : null;
  }

  /** The groups a row is drawn in: one for each of its values a list is grouped by. */
  groupsOf(path: string): GroupData[] {
    const end = `\u0001${path}`;
    return [...this.#index().groupAt].flatMap(([k, i]) => {
      const g = k[0] === 'r' && k.endsWith(end) ? this.#groupOfItem(i) : null;
      return g ? [g] : [];
    });
  }

  /**
   * Starts the edit of a row's title in place (a new row, A2): the row is scrolled into view and drawn first.
   * `false` — the row is not in this layout (folded, filtered out).
   */
  editTitleOf(path: string, carry?: Carry): boolean {
    const at = this.#index().itemOf.get(path);
    if (!at) return false;
    // Reveal vertically in the responsible scroll box. A whole table row can be wider than the window;
    // scrollIntoView on that row also scrolls enclosing panes sideways before the title gets focus.
    this.reveal(at.key, null);
    const el = this.list.element(at.key);
    const title = el?.querySelector<HTMLElement>(
      this.kind === 'table' ? '.buba-base-cell[data-type="title"]' : '.buba-base-list-title',
    );
    if (!el || !title) return false;
    const file = this.#ctx.app.vault.getFileByPath(path);
    if (!file) return false;
    const g = this.#groupOfItem(at.i);
    if (!g) return false;
    this.#editTitle(title, file, at.key, g, true, carry);
    return true;
  }

  /** Draws what is on screen; `hold` — drawn rows stay as they are (virtual-list.ts). */
  update(top: number, bottom: number, hold = false, scrollOnly = false): void {
    this.#cancelOverscanRefill();
    if (!this.#foldApplying && this.#foldMotion && !this.#foldMotion.head.isConnected) {
      this.#cancelSubitemFold();
      this.#applySubitemFold();
      return;
    }
    if (this.#frozenWanted) this.#refreeze();
    const aligned = this.kind === 'list' && this.#ctx.alignColumns();
    if (aligned && !Platform.isPhone) {
      const zoom = this.scroller.win.devicePixelRatio || 1;
      if (this.#chipZoom && zoom !== this.#chipZoom) this.list.invalidate();
      this.#chipZoom = zoom;
    }

    const phone = this.kind === 'list' && Platform.isPhone;
    const desktopList = this.kind === 'list' && !Platform.isPhone;
    const doc = this.scroller.ownerDocument;
    const active = doc.activeElement;
    const focusedGroup =
      active?.hasClass('buba-base-group-inner') && this.scroller.contains(active)
        ? active.parentElement?.dataset.vkey
        : undefined;
    // Phone rows have fixed heights and do not resize the list. Read its width before mounting rows,
    // so their fitting preparation can happen before the first layout of the new window.
    const phoneWidth = phone ? this.list.content.clientWidth : 0;
    const fast = aligned && this.#canDeferOverscan();
    const changed = this.list.update(top, bottom, hold, fast ? scrollOnly : undefined);
    if (focusedGroup && !active?.isConnected && doc.activeElement === doc.body)
      this.list
        .element(focusedGroup)
        ?.querySelector<HTMLElement>('.buba-base-group-inner')
        ?.focus({ preventScroll: true });
    if (phone && (changed || this.#planStale || this.#phoneFitWidth !== phoneWidth)) {
      const stableFit =
        changed && phoneWidth > 0 && this.#phoneFitWidth === phoneWidth && !this.#metadataPanel;
      this.#planStale = false;
      if (stableFit) this.#fitPhoneBeforePaint(phoneWidth);
      else {
        this.#phoneFitObserver?.disconnect();
        this.#fitPhoneFields(phoneWidth);
      }
    }
    const listWidth = desktopList ? this.list.content.clientWidth : 0;
    const leadingChanged =
      aligned &&
      !Platform.isPhone &&
      fitLeadingColumns(this.list.content, aroundTitle(this.#cols).after.length > 0);
    const fitted =
      aligned &&
      !Platform.isPhone &&
      this.#desktopStack.fit(this.list.content, changed, undefined, leadingChanged);
    if (fitted) {
      fitListGlyphs(this.list.content, false);
      fitListGlyphs(this.list.content, true);
    }
    if (aligned && !Platform.isPhone && (fitted || this.#planStale)) {
      this.#planStale = false;
      this.#metadataRefresh?.();
    }
    if (desktopList && (changed || fitted || listWidth !== this.#emptyActionWidth)) {
      this.#emptyActionWidth = listWidth;
      this.#fitExpandedActions(leadingChanged === true, listWidth);
      this.#alignTree();
    }
    const width = this.#activeTitleInput ? this.scroller.clientWidth : 0;
    if (this.#activeTitleInput && width !== this.#titleInputWidth) {
      this.#titleInputWidth = width;
      const input = this.#activeTitleInput;
      // On a resize Chromium preserves scrollLeft even when the caret is no longer visible. Scroll its moving end
      // into view without resetting the selection, and leave an IME session alone.
      if (!this.#titleComposing) showTitleCaret(input);
    }
    if (this.list.deferredOverscan) this.#refillOverscan();
  }

  #overscanRefill: { win: Window & typeof window; timer: number; idle: number } | null = null;

  #canDeferOverscan(): boolean {
    const { scroller } = this;
    const active = scroller.ownerDocument.activeElement;
    return (
      !Platform.isMobile &&
      typeof (scroller.win as Window & typeof window).requestIdleCallback === 'function' &&
      scroller.closest('.workspace-leaf-content.buba-base-own-tab') !== null &&
      scroller.closest('.internal-embed, .block-language-base, .buba-base-page-tab-view') === null &&
      !this.#foldMotion &&
      !this.#activeTitleInput &&
      !(active && active !== scroller && scroller.contains(active))
    );
  }

  #cancelOverscanRefill(): void {
    const refill = this.#overscanRefill;
    if (!refill) return;
    this.#overscanRefill = null;
    if (refill.timer) refill.win.clearTimeout(refill.timer);
    if (refill.idle) refill.win.cancelIdleCallback(refill.idle);
  }

  /** Refill the ordinary margin outside a burst of scrolls, using the current viewport. */
  #refillOverscan(): void {
    const { scroller } = this;
    const win = scroller.win as Window & typeof window;
    if (!win.requestIdleCallback) return;
    const refill = { win, timer: 0, idle: 0 };
    this.#overscanRefill = refill;
    refill.timer = win.setTimeout(() => {
      if (this.#overscanRefill !== refill) return;
      refill.timer = 0;
      refill.idle = win.requestIdleCallback(() => {
        if (this.#overscanRefill !== refill) return;
        this.#overscanRefill = null;
        if (
          !scroller.isConnected ||
          scroller.win !== win ||
          scroller.ownerDocument.visibilityState !== 'visible' ||
          redrawsHeld() ||
          !this.#canDeferOverscan()
        )
          return;
        const rect = scroller.getBoundingClientRect();
        const top = Math.max(rect.top, 0);
        const bottom = Math.min(rect.bottom, win.innerHeight);
        if (bottom > top) this.update(top, bottom);
      });
    }, 100);
  }

  /** The width each expanded row was last fitted at: a row drawn anew (another element) is fitted again. */
  #expandedAtWidth = new WeakMap<HTMLElement, number>();
  readonly #emptyActions = new WeakMap<HTMLElement, { e: Entry; key: string; fields: EmptyAction[] }>();
  readonly #emptyActionWidths = new Map<string, number>();
  #emptyActionPlan = '';
  #emptyActionWidth = 0;
  #activeTitleInput: HTMLInputElement | null = null;
  #finishActiveTitle: ((options?: { returnFocus: boolean }) => Promise<void>) | null = null;
  /** A late save may update its displayed text only while no newer editor has taken this title. */
  readonly #titleEditOwner = new WeakMap<HTMLElement, object>();
  #titleInputWidth = 0;
  #titleComposing = false;

  /**
   * Fit the empty actions of every expanded row (a row in two groups is expanded twice) against its own tracks,
   * independent of the input's value: each action whole — its label, or its column when it stands in one — or gone.
   */
  #fitExpandedActions(changed: boolean, width: number): void {
    const rows = this.list.content.querySelectorAll<HTMLElement>('.buba-base-list-row:not(.buba-base-add)');
    const plan = JSON.stringify([width, rows[0] ? this.#desktopStack.overflowProps(rows[0]) : null]);
    const all = changed || plan !== this.#emptyActionPlan;
    this.#emptyActionPlan = plan;
    const apply = [];
    for (const row of rows)
      if (all || !this.#expandedAtWidth.has(row)) {
        const planned = this.#planExpandedRow(row, true);
        if (planned) apply.push(planned);
      }
    // Read every affected row before fallback insertion or class writes can dirty another row's layout.
    for (const planned of apply) planned();
  }

  #fitExpandedRow(row: HTMLElement, changed: boolean): void {
    this.#planExpandedRow(row, changed)?.();
  }

  #planExpandedRow(row: HTMLElement, changed: boolean): (() => void) | undefined {
    const model = this.#emptyActions.get(row);
    if (model && !model.fields.length) {
      this.#expandedAtWidth.set(row, 0);
      return;
    }
    const actions = [...row.querySelectorAll<HTMLElement>('.buba-base-empty-action')];
    const fields = model?.fields.length
      ? model.fields
      : actions.map((action) => ({
          prop: action.dataset.prop ?? '',
          inline: action.parentElement?.hasClass('mod-right') !== true,
          column: parseFloat(action.style.getPropertyValue('--buba-base-list-w')) || 0,
        }));
    if (!fields.length) return;
    const width = row.clientWidth;
    if (!width || (width === this.#expandedAtWidth.get(row) && !changed)) return;
    this.#expandedAtWidth.set(row, width);
    const style = row.win.getComputedStyle(row);
    const gap = parseFloat(style.columnGap) || 0;
    const room = width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    let remaining = room;
    const left = row.querySelector<HTMLElement>(':scope > .mod-left');
    if (left?.offsetWidth) remaining -= left.getBoundingClientRect().width + gap;
    const right = row.querySelector<HTMLElement>(':scope > .mod-right');
    const grouped = row.hasClass('is-aligned') && row.dataset.stack !== undefined;
    const rightGap = grouped && right ? parseFloat(row.win.getComputedStyle(right).columnGap) || 0 : gap;
    const values = [
      ...(right?.querySelectorAll<HTMLElement>(
        ':scope > .buba-base-list-prop:not(.buba-base-empty-action)',
      ) ?? []),
    ].filter((value) => value.offsetWidth);
    remaining -= values.reduce((sum, value) => sum + value.getBoundingClientRect().width, 0);
    remaining -= grouped ? (values.length ? gap + rightGap * (values.length - 1) : 0) : gap * values.length;
    const overflow = row.querySelector<HTMLElement>(':scope > .buba-base-metadata-overflow');
    if (overflow?.offsetWidth) remaining -= overflow.getBoundingClientRect().width + gap;
    const title = row.querySelector<HTMLElement>('.buba-base-list-title');
    // Measure the drawn title's parts, including structural role marks (blocked) and their margins. The pencil
    // is beside the title box, so it has that parent's gap, not the 8 px gap inside the title.
    const marks = title?.querySelectorAll<HTMLElement>(
      ':scope > .buba-base-title > :not(.buba-base-title-text):not(.buba-base-title-edit-slot):not(.buba-base-empty-overflow), :scope > .buba-base-open, :scope > .buba-base-list-title-actions',
    );
    for (const mark of marks ?? []) remaining -= titlePartWidth(mark);
    const widths = fields.map((field, index) => {
      const label = actions[index]?.querySelector<HTMLElement>('.buba-base-add-prop');
      const font = canvasFont(field.inline ? row : (right ?? row));
      const name = model ? this.#db(model.e.file).displayName(field.prop) : (label?.textContent ?? '');
      const cacheKey = `${font}\u0001${name}`;
      let measured = this.#emptyActionWidths.get(cacheKey);
      if (measured === undefined)
        this.#emptyActionWidths.set(cacheKey, (measured = Math.ceil(textWidth(`+ ${name}`, font)) + 1));
      return Math.max(measured, field.column);
    });
    const words = title?.querySelector<HTMLElement>('.buba-base-title-text');
    const text = words ? textWidth(words.textContent ?? '', canvasFont(words)) : 0;
    const budget = remaining - Math.max(TITLE_MIN, text);
    let roomForActions = budget,
      rightUsed = values.length > 0,
      full = false;
    const shown = fields.map((field, index) => {
      const action = actions.find((action) => (action.dataset.prop ?? '') === field.prop);
      const inRight = grouped && !field.inline;
      const needed = widths[index]! + (inRight && rightUsed ? rightGap : gap);
      const sharedHidden =
        action?.hasClass('is-metadata-hidden') ??
        this.#desktopStack.overflowProps(row)?.includes(field.prop) === true;
      const show = !full && !sharedHidden && needed <= Math.floor(roomForActions);
      if (show) {
        roomForActions -= needed;
        if (inRight) rightUsed = true;
      } else if (!sharedHidden) full = true;
      return show;
    });
    const needsFallback = !!model && !row.hasClass('has-metadata-overflow') && shown.some((show) => !show);
    // Reuse only space inside the title track. A short title leaves unused space after the
    // actions; a clipped title lends the end of its own editing surface to the same button.
    const afterTitle = roomForActions + Math.max(0, TITLE_MIN - text) >= 28;
    const textTrack = words?.closest<HTMLElement>('.buba-base-title-edit-slot') ?? words;
    const textParent = textTrack?.parentElement;
    const textGap =
      textParent && needsFallback && !afterTitle
        ? parseFloat(row.win.getComputedStyle(textParent).columnGap) || 0
        : 0;
    return () => {
      for (const action of actions)
        action.toggleClass(
          'is-no-room',
          !shown[fields.findIndex((field) => field.prop === (action.dataset.prop ?? ''))],
        );
      row.toggleClass('needs-empty-fallback', needsFallback);
      let fallback = row.querySelector<HTMLButtonElement>('.buba-base-empty-overflow');
      if (needsFallback && !fallback) {
        fallback = row.createEl('button', {
          cls: 'buba-base-empty-overflow',
          type: 'button',
          attr: { 'aria-label': t('fillProperty'), 'aria-haspopup': 'dialog' },
        });
        copyIcon(fallback, 'plus');
        fallback.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.#showMetadata(fallback!, model.e, model.key, () => this.#hiddenEmptyProps(row));
        });
      }
      if (fallback && title && textTrack && textParent && needsFallback) {
        const parent = afterTitle ? title : textParent;
        // Keep the same native button and keyboard focus as the draft grows and shrinks.
        if (fallback.parentElement !== parent || (!afterTitle && textTrack.nextElementSibling !== fallback)) {
          const focused = fallback === row.ownerDocument.activeElement;
          if (afterTitle) parent.appendChild(fallback);
          else parent.insertBefore(fallback, textTrack.nextElementSibling);
          if (focused) fallback.focus({ preventScroll: true });
        }
      }
      row.toggleClass('is-empty-action-in-text', needsFallback && !afterTitle);
      if (needsFallback && !afterTitle) row.setCssProps({ '--buba-empty-title-gap': textGap + 'px' });
      if (fallback) {
        fallback.tabIndex = needsFallback && row.hasClass('is-expanded') ? 0 : -1;
        fallback.setAttr('aria-hidden', String(!needsFallback || !row.hasClass('is-expanded')));
      }
      if (model) this.#restoreMetadataFocus(row, model.key);
    };
  }

  #recordEmptyAction(row: HTMLElement | null, prop: string, inline: boolean, column = 0): void {
    const model = row && this.#emptyActions.get(row);
    if (model && !model.fields.some((field) => field.prop === prop))
      model.fields.push({ prop, inline, column: inline ? 0 : column });
  }

  /** A branch has one axis even when its leading fields are empty, or the mounted rows are all children. */
  #alignTree(): void {
    const row = this.list.content.querySelector<HTMLElement>(':scope > .buba-base-list-row.has-tree-track');
    const nest = row?.querySelector<HTMLElement>('.buba-base-nest');
    if (!row || !nest) return;
    const outer = row.getBoundingClientRect();
    const inner = nest.getBoundingClientRect();
    const rtl = this.scroller.win.getComputedStyle(row).direction === 'rtl';
    const start = `${rtl ? outer.right - inner.right : inner.left - outer.left}px`;
    if (this.list.content.style.getPropertyValue('--buba-base-tree-start') !== start)
      this.list.content.setCssProps({ '--buba-base-tree-start': start });
  }

  /** The plan the labels were last fitted with. */
  readonly #desktopStack = new DesktopListStack(() =>
    aroundTitle(this.#cols).after.flatMap((prop) => {
      const schema = this.#schema(prop);
      if (schema.type === 'files' || schema.type === 'repeat') return [];
      const own = this.#ctx.listWidth?.(prop);
      const person = schema.people === true;
      const date = schema.type === 'date';
      const multi = ['relation', 'multi', 'tags', 'rollup'].includes(schema.type);
      const minimum = own ?? (person ? (schema.type === 'multi' ? 92 : 24) : date ? 108 : multi ? 64 : 24);
      const priority = person ? 3 : date ? 2 : this.#ctx.listPin?.() === prop ? 1 : 0;
      return [{ prop, minimum: Math.max(24, minimum), priority }];
    }),
  );

  /** Width including the image, indentation, and counts beside a displayed title. */
  #needOfTitle(
    fonts: ListFonts,
    e: Entry,
    depth: number,
  ): { text: number; marks: number; structural: number } {
    const db = this.#db(e.file);
    const text = listTitleText(db.title(e.file)) || rowTitlePlaceholder(e.file);
    let width = this.#titleWidths.get(text);
    if (width === undefined) this.#titleWidths.set(text, (width = textWidth(text, fonts.title)));
    if (depth >= 0) width += 18 + 8 + depth * 20;
    width += 16 + 8; // Desktop list icon column, including its empty slot.
    return { text: Math.ceil(width + 4), ...this.#marksOfTitle(e, fonts) };
  }

  #marksOfTitle(e: Entry, fonts: ListFonts): { marks: number; structural: number } {
    const db = this.#db(e.file);
    const after = this.#props(e.file, aroundTitle(this.#cols).after);
    // The gap before each mark, its 14 px icon, 3 px, and the number's digits in 12 px.
    const mark = (n: number) => 8 + 14 + 3 + 8 * String(n).length;
    let marks = 0;
    const badge = badgeOf(e.file.path);
    if (badge) marks += mark(badge.count);
    for (const p of after) {
      const type = db.schema(p).type;
      if (type === 'files') {
        const n = filesOf(db, e.file, p).length;
        if (n) marks += mark(n);
      } else if (type === 'repeat' && db.raw(e.file, p)) marks += REPEAT_MARK;
    }
    // Only comments, clips and repeat disappear with `is-hide-marks`. A blocker stays with the title, as the
    // row icon does, and changes immediately even while the saved title's text width is held still (C11).
    return { marks: Math.ceil(marks), structural: db.blockers(e.file).length ? fonts.blocked : 0 };
  }

  destroy(): void {
    this.#cancelOverscanRefill();
    void this.#finishActiveTitle?.();
    for (const operation of this.#creations.values()) {
      operation.off?.();
      if (operation.draft.done) continue;
      this.#syncCreation(operation);
      operation.draft.composition(false);
      void operation.draft.commit();
    }
    this.#cancelSubitemFold();
    // A schema redraw may destroy the layout before its properties refresh sees the new field type.
    this.#metadataPanel?.pop.cancelDraft?.();
    this.#metadataPanel?.pop.close(false);
    if (this.#phoneFitFrame) this.scroller.win.cancelAnimationFrame(this.#phoneFitFrame);
    this.#phoneFitObserver?.disconnect();
    this.#metadataFocus = null;
    this.#metadataFocusOff?.();
    this.#rowEditOff?.();
    this.#rowEditOff = null;
    this.#menus.stop();
    this.#touch?.stop();
    this.#pressOff?.();
    this.#axisOff?.();
    this.#edges?.stop();
    this.list.clear();
    baseViewport(this.scroller).remove();
  }

  #key(it: Item): string {
    switch (it.kind) {
      case 'group':
        return `g\u0001${it.g.key}`;
      case 'row':
        return it.creating?.id ?? rowKey(it.g.key, it.e.file.path);
      case 'carry':
        return it.carry.id;
      case 'add':
        return `a\u0001${it.g.key}`;
      case 'addsub':
        return `b\u0001${it.g.key}\u0001${it.parent.file.path}`;
      case 'draft':
        return it.draft.id;
      case 'summary':
        return `s\u0001${it.g.key}`;
      default:
        return 'empty';
    }
  }

  #version(it: Item): string {
    const epoch = this.#ctx.dataEpoch();
    switch (it.kind) {
      case 'row': {
        const v = it.n
          ? `${this.#ctx.rowVersion(it.e)}:${it.n.depth}:${it.n.count}:${it.n.hasChildren ? (it.n.open ? 2 : 1) : 0}`
          : this.#ctx.rowVersion(it.e);
        return this.#expanded.has(it.e.file.path) ? `${v}:x` : v;
      }
      case 'group':
        return `${it.g.entries.length}:${it.g.collapsed}:${epoch}`;
      case 'summary':
        return String(epoch);
      case 'addsub':
        // The group's line (B12) runs on beside «New sub-item» (E3): a line turned on or off draws it again.
        return `${it.depth}:${it.g.line ?? ''}`;
      default:
        return '';
    }
  }

  #render(it: Item, i: number): HTMLElement {
    switch (it.kind) {
      case 'carry':
        // The live input stays mounted across schema redraws and IME compositions.
        return createDiv({ attr: { 'aria-hidden': 'true' } });
      case 'group':
        return this.#groupHead(it.g, i);
      case 'row': {
        if (it.creating) return this.#creationRow(it.creating, this.#creations.get(it.creating)!.depth);
        const el =
          this.kind === 'table'
            ? this.#tableRow(it.e, this.#key(it), it.g, it.n)
            : this.#listRow(it.e, this.#key(it), it.n);
        el.dataset.group = it.g.key;
        this.#ctx.markRow(el, this.#key(it));
        // A straight line in the group's color beside its rows, when the view asks for it (B12).
        if (it.g.line) {
          el.addClass('has-group-line');
          el.style.setProperty('--buba-base-group-line', it.g.line);
        }
        return el;
      }
      case 'add':
        return this.#addRow(this.#key(it));
      case 'addsub': {
        const el = this.#addSubRow(it.g, it.parent, it.depth);
        if (it.g.line) {
          el.addClass('has-group-line');
          el.style.setProperty('--buba-base-group-line', it.g.line);
        }
        return el;
      }
      case 'draft':
        return this.#creationRow(it.draft, it.depth);
      case 'summary':
        return this.#summaryRow(it.g);
      case 'empty':
        return searchEmptyState(this.#ctx, this.#ctx.searchText());
    }
  }

  // ---------- table header ----------

  #header(table: HTMLElement): void {
    const ctx = this.#ctx;
    const head = (headerStrip(this.scroller) ?? table).createDiv({ cls: 'buba-base-row buba-base-head' });
    // The margin's checkbox of the header: every row of the view, or none (A3).
    if (!Platform.isPhone) {
      const gut = head.createDiv({ cls: 'buba-base-gutter' });
      const all = gut.createEl('input', {
        type: 'checkbox',
        cls: 'buba-base-gutter-check buba-square-check',
        attr: { 'aria-label': t('chooseAllRows') },
      });
      all.addEventListener('click', (e) => {
        e.stopPropagation();
        ctx.toggleAllSelected();
      });
    }
    this.#cols.forEach((p, i) => {
      const c = head.createDiv({ cls: 'buba-base-cell buba-base-hcell' });
      c.dataset.prop = p;
      if (this.#markOnly(p, ctx.width(p))) c.addClass('is-mark-only');
      // A column that may show its mark alone says its name on hover.
      if (MARK_TYPES.includes(ctx.db.schema(p).type)) c.setAttr('aria-label', ctx.db.displayName(p));
      c.setCssProps({ '--w': `var(--c${i})` });
      this.#freeze(c, i);
      this.#headCells.push(c);
      propIcon(c.createSpan({ cls: 'buba-base-head-icon' }), ctx.db, p);
      c.createSpan({ cls: 'buba-base-head-name', text: ctx.db.displayName(p) });
      if (ctx.locked()) return;
      c.addEventListener('click', () => {
        if (!ctx.locked()) ctx.fieldMenu(c, p);
      });
      const grip = c.createDiv({ cls: 'buba-base-resize buba-base-no-drag' });
      grip.addEventListener('click', (e) => e.stopPropagation());
      grip.addEventListener('pointerdown', (e) => this.#resizeColumn(e, table, i, p));
    });
    if (ctx.db.structureLocked()) return;
    const plus = head.createDiv({
      cls: 'buba-base-cell buba-base-hcell mod-plus',
      attr: { 'aria-label': t('newProperty') },
    });
    setIcon(plus, 'plus');
    plus.addEventListener('click', () => {
      if (ctx.locked()) new Notice(t('viewLockedNotice'));
      else ctx.createProperty(plus);
    });
    if (!ctx.locked())
      makeSortable(head, {
        touchPans: true,
        item: '.buba-base-hcell:not(.mod-plus)',
        axis: 'x',
        onDrop: (from, to) => ctx.setShownOrder(moveItem(this.#cols, from, to)),
      });
  }

  /**
   * A cell of a column frozen at the table's left edge (Notion's «Freeze up to column», audit 31.10): it sticks
   * where the frozen columns before it end — their widths, live while one is resized —, so the scrolled ones pass
   * under it (view.css).
   */
  #freeze(c: HTMLElement, i: number): void {
    const on = i < this.#frozen;
    c.toggleClass('is-frozen', on);
    c.toggleClass('is-frozen-first', on && i === 0);
    c.toggleClass('is-frozen-last', on && i === this.#frozen - 1);
    if (!on) return;
    const before = Array.from({ length: i }, (_, j) => `var(--c${j})`);
    c.setCssProps({
      '--buba-base-freeze-left': `calc(${['var(--buba-base-gutter)', ...before].join(' + ')})`,
    });
  }

  /* 
                                                                                                                 
                                                                                                              
                                                                                            
   */
  fitsFrozen(n: number): boolean {
    const room = this.scroller.clientWidth * (Platform.isPhone ? PHONE_TITLE_COL : 0.5);
    return this.#cols.slice(0, n).reduce((sum, p) => sum + this.#colWidth(p), 0) <= room;
  }

  /** A table column's width drawn: the view's, a phone's title column not wider than `PHONE_TITLE_COL` of the screen. */
  #colWidth(p: string): number {
    const w = this.#ctx.width(p);
    if (!Platform.isPhone || p !== TITLE_PROP) return w;
    return Math.min(w, Math.floor(this.scroller.win.innerWidth * PHONE_TITLE_COL));
  }

  /** How many of the view's frozen columns fit now (`fitsFrozen`). */
  #frozenFit(): number {
    let n = this.#frozenWanted;
    while (n > 0 && !this.fitsFrozen(n)) n--;
    return n;
  }

  /** The table's width changed so that another number of frozen columns fits: its header and rows show it. */
  #refreeze(): void {
    const width = this.scroller.clientWidth;
    if (!width || width === this.#frozenWidth) return;
    this.#frozenWidth = width;
    const n = this.#frozenFit();
    if (n === this.#frozen) return;
    this.#frozen = n;
    this.#headCells.forEach((c, i) => this.#freeze(c, i));
    this.#edges?.update();
    this.list.invalidate();
  }

  /** Whether a column of a status, priority or checkbox is narrowed to its mark alone (A8). */
  #markOnly(prop: string, width: number): boolean {
    return MARK_TYPES.includes(this.#ctx.db.schema(prop).type) && width < MARK_ONLY_BELOW;
  }

  #resizeColumn(e: PointerEvent, table: HTMLElement, i: number, prop: string): void {
    e.preventDefault();
    e.stopPropagation();
    const start = e.clientX;
    const w0 = this.#ctx.width(prop);
    let w = w0;
    const mark = MARK_TYPES.includes(this.#ctx.db.schema(prop).type);
    const move = (ev: PointerEvent) => {
      w = Math.max(mark ? MARK_MIN : prop === TITLE_PROP ? TITLE_COLUMN_MIN : 60, w0 + ev.clientX - start);
      (Platform.isMobile ? baseViewport(this.scroller) : table).setCssProps({ [`--c${i}`]: `${w}px` });
      this.#edges?.update();
      // A mark column narrowed: its name gives way to the mark at once, before the width is kept.
      if (mark)
        for (const c of (Platform.isMobile
          ? baseViewport(this.scroller)
          : table
        ).querySelectorAll<HTMLElement>('.buba-base-cell[data-prop]'))
          if (c.dataset.prop === prop) c.toggleClass('is-mark-only', this.#markOnly(prop, w));
    };
    //                                                                                                       
    //                                                          
    const win = table.win ?? window;
    const up = () => {
      win.removeEventListener('pointermove', move);
      win.removeEventListener('pointerup', up);
      if (w !== w0) this.#ctx.setWidth(prop, Math.round(w));
    };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
  }

  // ---------- items ----------

  #groupHead(g: GroupData, i: number): HTMLElement {
    const head = createDiv({
      cls: 'buba-base-group-head' + (i === 0 ? ' is-first' : '') + (g.sub ? ' is-sub' : ''),
    });
    const inner = foldButton(head, 'buba-base-group-inner', !g.collapsed);
    const caret = foldMark(inner, !g.collapsed, 'buba-base-caret');
    const label = inner.createSpan({ cls: 'buba-base-group-label' });
    g.label(label);
    inner.createSpan({ cls: 'buba-base-group-count', text: String(g.entries.length) });
    const prop = g.prop ?? this.#groupProp;
    // Only the header's words fold the group (arrow, name, count, with its padding round them), not the empty width
    //                                                                                     
    inner.addEventListener('click', () => {
      if (!prop) return;
      // With motion, as the Buba tree's folders (B11): the block shrinks or grows and what is under it follows.
      caret.toggleClass('is-folded', !g.collapsed);
      foldGroupRows(head, g.collapsed, () => this.#ctx.toggleCollapsed(prop, g.key), {
        prepareClose: () => this.#drawBelowGroup(head),
        scroller: this.#scrollBox(),
      });
    });
    return head;
  }

  /* 
                                                                                                         
                                                                                                 
   */
  #drawBelowGroup(head: HTMLElement): boolean {
    const i = Number(head.dataset.index);
    const it = this.#items[i];
    if (!Number.isInteger(i) || it?.kind !== 'group') return false;
    const sc = this.scroller;
    const r = sc.getBoundingClientRect();
    const top = Math.max(r.top, 0);
    const bottom = Math.min(r.bottom, (sc.win ?? window).innerHeight);
    const start = this.list.offsetOf(i + 1);
    let block = 0;
    // A top group ends at the next top group; a second-level one at the next group of either level.
    for (let j = i + 1; j < this.#items.length; j++) {
      const next = this.#items[j]!;
      if (next.kind === 'group' && (it.g.sub || !next.g.sub)) break;
      block = this.list.offsetOf(j + 1) - start;
      if (block > bottom - top) return false;
    }
    if (block > 0) this.update(top, bottom + block);
    return true;
  }

  /** A redraw of this table keeps the pending editor in the document, including uncommitted input. */
  keepTableCarry(root: HTMLElement): void {
    if (this.kind !== 'table') return;
    const body = this.list.content;
    for (const carry of visibleCarries.get(root) ?? []) {
      this.#ownCarryPosition(carry);
      if (carry.row.isConnected && body.isConnected && tryAppendPreservingState(body, carry.row)) continue;
      const focused = root.ownerDocument.activeElement === carry.input;
      body.appendChild(carry.row);
      if (focused) carry.input.focus({ preventScroll: true });
    }
  }

  /** The first painted frame already has the real title column, gutter, nesting and icon positions. */
  #startTableCarry(
    anchor: HTMLElement,
    after: boolean,
    values: Record<string, unknown>,
    previous?: Carry,
  ): Carry | undefined {
    const base = this.scroller.closest<HTMLElement>('.buba-base');
    const origin = anchor.closest<HTMLElement>('.buba-base-vitem');
    if (!base || !origin || !this.#cols.includes(TITLE_PROP)) return;
    const index = Number(origin.dataset.index);
    const row = this.list.content.createDiv({ cls: 'buba-base-row buba-base-vitem buba-base-pending-row' });
    row.setCssProps({ '--buba-base-y': `${this.list.offsetOf(index + (after ? 1 : 0))}px` });
    this.#gutter(row, null);
    let carry: Carry | undefined;
    this.#cols.forEach((prop, i) => {
      const cell = this.#tableCell(row, prop, i);
      if (prop !== TITLE_PROP) return;
      cell.addClass('is-title-editing');
      const title = cell.createSpan({ cls: 'buba-base-title' });
      if (this.#nesting && this.#ctx.db.subitemsMode().show === 'nested') {
        const nest = title.createSpan({ cls: 'buba-base-nest' });
        nest.setCssProps({ '--buba-base-depth': String(after ? Math.max(0, nestDepth(origin)) : 0) });
        nest.createSpan({ cls: 'buba-base-nest-arrow is-leaf' });
      }
      if (this.#ctx.db.rowIcons()) copyIcon(title.createSpan({ cls: 'buba-base-title-icon' }), 'file-text');
      const slot = title.createSpan({ cls: 'buba-base-title-edit-slot' });
      const initialTitle = this.#ctx.creationTitle(values);
      const words = slot.createSpan({ cls: 'buba-base-title-text', text: initialTitle });
      this.#openMark(cell, null, 'mod-table');
      const group = this.groupAt(origin.dataset.vkey)?.key ?? '';
      carry = startCarry(
        this.#ctx.app,
        base,
        row,
        slot,
        words,
        initialTitle,
        group,
        after ? origin.dataset.bubaOpen : undefined,
        previous,
      );
    });
    if (carry) {
      this.#ownCarryPosition(carry);
      this.#refreshCreation();
    }
    return carry;
  }

  #ownCarryPosition(carry: Carry): void {
    carry.released = () => {
      // On success the real row already occupies this position. Rebuilding its layout would blur its editor.
      if (!carry.path && this.scroller.isConnected) this.#refreshCreation();
    };
  }

  #addRow(key: string): HTMLElement {
    const add = createDiv({
      cls: this.kind === 'table' ? 'buba-base-row buba-base-add' : 'buba-base-list-row buba-base-add',
    });
    add.setAttrs({ role: 'button', tabindex: '0' });
    pressByKeys(add);
    if (this.kind === 'list' && !Platform.isPhone) {
      this.#creationTitle(add, null).createSpan({ text: t('newRow') });
    } else {
      const contents = this.kind === 'table' ? add.createSpan({ cls: 'buba-base-add-content' }) : add;
      setIcon(contents.createSpan({ cls: 'buba-base-add-icon' }), 'plus');
      contents.createSpan({ text: t('newRow') });
    }
    add.addEventListener('click', () => {
      // The virtual list keeps this button when the group's members change.
      const g = this.groupAt(key);
      if (!g) return;
      void this.#finishActiveTitle?.();
      if (this.kind === 'list' && !Platform.isPhone) {
        this.#beginCreation(g);
        return;
      }
      // The new row's field stands over «+ New» at once: keys typed while the row is made go there (S3-4). A phone
      // opens the new row's page instead (view.ts newRow): no field here.
      const carry =
        !this.#ctx.db.rowRefused() && !Platform.isPhone
          ? this.#startTableCarry(add, false, g.values)
          : undefined;
      const append = this.kind === 'table' && !Platform.isPhone && this.#ctx.manualOrder() ? g : undefined;
      void this.#ctx.newRow(g.values, { edit: true, append, carry });
    });
    return add;
  }

  /**
   * «New sub-item» at the depth of a parent's sub-items, under the last one (E3, C88): as Notion's «+ New sub-item»;
   * the row it makes is linked to the parent and gets the group's values.
   */
  #addSubRow(g: GroupData, parent: Entry, depth: number): HTMLElement {
    const add = createDiv({
      cls:
        (this.kind === 'table' ? 'buba-base-row' : 'buba-base-list-row') + ' buba-base-add buba-base-add-sub',
    });
    add.setCssProps({ '--buba-base-depth': String(depth) });
    if (this.kind === 'list' && !Platform.isPhone) {
      add.setAttrs({ role: 'button', tabindex: '0' });
      pressByKeys(add);
      this.#creationTitle(add, depth).createSpan({ text: t('newSubitem') });
    } else {
      setIcon(add.createSpan({ cls: 'buba-base-add-icon' }), 'plus');
      add.createSpan({ text: t('newSubitem') });
    }
    add.addEventListener('click', () => {
      if (this.kind === 'list' && !Platform.isPhone) this.#beginCreation(g, parent.file, undefined, depth);
      else void this.#ctx.newSubitem(parent.file, g.values);
    });
    // List add rows use their own depth. Only table cells need a measured offset.
    if (this.kind === 'table')
      window.requestAnimationFrame(() => {
        const arrow = add.previousElementSibling?.querySelector<HTMLElement>('.buba-base-nest-arrow');
        if (!arrow || !add.isConnected) return;
        const x = arrow.getBoundingClientRect().left - add.getBoundingClientRect().left;
        if (x > 0) add.setCssProps({ '--buba-base-add-indent': `${Math.round(x)}px` });
      });
    return add;
  }

  /** The view's menu uses the same inline child editor as the list's first/next-child actions. */
  createSubitem(parent: TFile, values: Record<string, unknown> = {}, after?: TFile): void {
    const at = this.#index().itemOf.get(parent.path);
    const item = at ? this.#items[at.i] : null;
    const g = item && 'g' in item ? item.g : this.#groups[0];
    const depth = item?.kind === 'row' ? (item.n?.depth ?? 0) + 1 : 1;
    this.#beginCreation(g ? { ...g, values: { ...g.values, ...values } } : undefined, parent, after, depth);
  }

  holdsDateBinding(): boolean {
    return !!this.#metadataPanel && ownsDateEndBinding(this.#metadataPanel.pop.el);
  }

  hasCreation(): boolean {
    return this.#creations.size > 0;
  }

  #beginCreation(group?: GroupData, parent?: TFile, after?: TFile, depth: number | null = null): void {
    const anchor = parent ?? after;
    if (anchor && this.#ctx.canCreateNext && !this.#ctx.canCreateNext(anchor, !!parent)) return;
    if ((anchor ? this.#db(anchor) : this.#ctx.db).rowRefused()) return;

    const g = group ?? EMPTY_GROUP;
    const choose = this.#ctx.chooseCreationValues?.(g.values);
    if (choose) {
      void choose.then((values) => {
        if (values && this.scroller.isConnected) this.#beginCreation({ ...g, values }, parent, after, depth);
      });
      return;
    }
    const draft = new RowCreation(
      async (current) => {
        if (parent) await this.#ctx.newSubitem(parent, g.values, { after, draft: current });
        else await this.#ctx.newRow(g.values, { after, edit: true, draft: current });
      },
      this.#ctx.creationTitle(g.values, anchor),
    );
    const operation: ListCreation = { draft, g, parent, after, depth };
    this.#creations.set(draft, operation);
    if (parent) this.#ctx.toggleItem(parent.path, true, true);
    draft.listen(() => {
      operation.input?.setAttrs({ 'aria-busy': String(draft.busy), 'aria-invalid': String(!!draft.error) });
      if (draft.ready && !draft.done && !draft.composing && !operation.bound && operation.row?.isConnected) {
        const file = draft.path && this.#ctx.app.vault.getFileByPath(draft.path);
        if (file) this.#bindListCreation(operation, file);
      }
      if (draft.done) {
        operation.off?.();
        if (operation.reveal && draft.path && draft === [...this.#creations.keys()].at(-1)) {
          const file = this.#ctx.app.vault.getFileByPath(draft.path);
          if (file) this.#ctx.revealCreation?.(file, Promise.resolve());
        }
        this.#ctx.redraw();
      }
    });
    this.list.pin(draft.id);
    this.#refreshCreation();
    operation.input?.focus({ preventScroll: true });
    operation.row?.scrollIntoView({ block: 'nearest' });
    void draft.start();
  }

  #refreshCreation(): void {
    this.setData(this.#groups, this.#groupProp, this.#nesting, this.#desktopListNested);
    const box = this.scroller.getBoundingClientRect();
    this.update(Math.max(0, box.top), Math.min(box.bottom, this.scroller.win.innerHeight));
  }

  #syncCreation(operation: ListCreation): void {
    if (operation?.input)
      operation.draft.update(
        operation.input.value,
        operation.input.selectionStart ?? 0,
        operation.input.selectionEnd ?? 0,
      );
  }

  #creationRow(draft: RowCreation, depth: number | null): HTMLElement {
    const operation = this.#creations.get(draft)!;
    if (operation.row) return operation.row;
    const row = createDiv({
      cls: 'buba-base-list-row buba-base-create-row' + (depth === null ? '' : ' mod-child'),
      attr: { 'data-creation': draft.id },
    });
    const input = this.#creationTitle(row, depth).createEl('input', {
      type: 'text',
      cls: 'buba-base-create-input',
      attr: {
        placeholder: draft.initialTitle,
        'aria-label': t('typeTitle'),
        'aria-busy': String(draft.busy),
      },
    });
    input.maxLength = TITLE_LIMIT;
    input.value = draft.text;
    operation.row = row;
    operation.input = input;
    let afterComposition = false;
    const sync = () =>
      draft.update(
        input.value,
        input.selectionStart ?? input.value.length,
        input.selectionEnd ?? input.value.length,
      );
    const commit = () => {
      sync();
      if (draft.composing) afterComposition = true;
      else void draft.commit();
    };
    const scope = new Scope(this.#ctx.app.scope);
    let pushed = false;
    const focusScope = () => {
      if (!pushed) {
        pushed = true;
        this.#ctx.app.keymap.pushScope(scope);
      }
    };
    operation.off = () => {
      if (pushed) {
        pushed = false;
        this.#ctx.app.keymap.popScope(scope);
      }
    };
    scope.register([], 'Escape', () => {
      if (draft.composing) return true;
      operation.reveal = true;
      commit();
      return false;
    });
    input.addEventListener('focus', focusScope);
    focusScope();
    input.addEventListener('input', sync);
    input.addEventListener('compositionstart', () => draft.composition(true));
    input.addEventListener('compositionend', () => {
      // Keep this exact DOM input for the whole IME session; the final input event can follow compositionend.
      row.win.requestAnimationFrame(() => {
        sync();
        draft.composition(false);
        if (afterComposition) {
          afterComposition = false;
          void draft.commit();
        }
      });
    });
    input.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter' || event.key === 'Escape' || event.key === 'Tab') {
        operation.reveal = true;
        event.preventDefault();
        event.stopPropagation();
        commit();
      }
    });
    input.addEventListener('blur', () => {
      if (operation.moving) return;
      operation.off?.();
      commit();
    });
    input.addEventListener('click', (event) => event.stopPropagation());
    input.setSelectionRange(draft.from, draft.to);
    return row;
  }

  /** Promote this very editor to the file's normal list row, even if Bases never returns the file. */
  #bindListCreation(operation: ListCreation, file: TFile): void {
    const row = operation.row!,
      input = operation.input!;
    const entry: Entry = {
      file,
      text: (prop) => (prop.startsWith('note.') ? plainText(this.#db(file).raw(file, prop)) : ''),
    };
    operation.bound = entry;
    const focused = row.doc.activeElement === input;
    const selection = [input.selectionStart, input.selectionEnd] as const;
    operation.moving = true;
    const draftTitle = input.closest('.buba-base-list-title');
    row.querySelector('.buba-base-list-props')?.remove();
    row.removeClass('buba-base-create-row', 'mod-child');
    const nested: NestedEntry | undefined =
      operation.depth === null
        ? this.#nesting?.([entry]).find((node) => node.item.file.path === file.path)
        : {
            item: entry,
            depth: operation.depth,
            hasChildren: false,
            open: false,
            count: 0,
            context: false,
            flat: false,
          };
    this.#listRow(entry, operation.draft.id, nested, row);
    row.dataset.group = operation.g.key;
    this.#ctx.markRow(row, operation.draft.id);
    const words = row.querySelector<HTMLElement>('.buba-base-title-text')!;
    const slot = createSpan({ cls: 'buba-base-title-edit-slot' });
    words.before(slot);
    slot.appendChild(words);
    input.addClass('buba-base-title-input');
    words.closest('.buba-base-list-title')?.addClass('is-title-editing');
    if (!tryAppendPreservingState(slot, input)) slot.appendChild(input);
    draftTitle?.remove();
    words.setText(input.value);
    input.addEventListener('input', () => words.setText(input.value || input.placeholder));
    if (focused && row.doc.activeElement !== input) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(...selection);
    }
    operation.moving = false;
    this.#refreshCreation();
  }

  #iconClick(el: HTMLElement, e: Entry): void {
    // On a phone the whole title opens the row (#tableRow): a finger aimed at a short title is not sent to the
    // icon picker; the icon is changed on the row's page.
    if (Platform.isPhone) return;
    const icon = el.querySelector<HTMLElement>('.buba-base-title-icon');
    icon?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const db = this.#db(e.file);
      openIconPicker(
        this.#ctx.app,
        icon,
        db.rowIcon(e.file),
        (v) => void told(db.setRowIcon(e.file, v), 'row icon'),
      );
    });
  }

  #subitemsField(file: TFile): string | null {
    if (!this.#sources) return this.#subitemsProp;
    if (!this.#nesting || Platform.isPhone) return null;
    return this.#db(file).taskSubitemsProp();
  }

  /** Indent and the disclosure arrow of a sub-item row, before its title. */
  #nestMark(
    title: HTMLElement,
    e: Entry,
    n: NestedEntry | undefined,
    listKey?: string,
    allowFirstSubitem = false,
    disclosureParent = title,
  ): void {
    if (!n) return;
    // A row shown only to put the rows the filter takes in their place: grey (E4).
    if (n.context) title.closest('.buba-base-row, .buba-base-list-row')?.addClass('is-context');
    const subitems = this.#subitemsField(e.file);
    // A desktop list with a dedicated subitems column already has its count there.
    if (
      n.count &&
      listKey !== undefined &&
      (n.flat || !subitems || !this.#cols.includes(this.#column(e.file, subitems)))
    ) {
      const count = title.createSpan({
        cls: 'buba-base-subcount',
        attr: {
          role: 'button',
          tabindex: '0',
          'aria-label': t('subitemsCount', { count: n.count }),
          'aria-haspopup': 'dialog',
        },
      });
      setIcon(count.createSpan({ attr: { 'aria-hidden': 'true' } }), 'corner-down-right');
      count.createSpan({ text: String(n.count) });
      pressByKeys(count);
      count.addEventListener('click', (event) => {
        event.stopPropagation();
        this.#openSubitems(count, e, listKey, this.#db(e.file).taskSubitemsProp());
      });
    }
    if (n.flat) return;
    const box = createSpan({ cls: 'buba-base-nest' });
    box.setCssProps({ '--buba-base-depth': String(n.depth) });
    if (
      (this.#ctx.canCreateNext?.(e.file, true) ?? !this.#sources) &&
      !n.hasChildren &&
      allowFirstSubitem &&
      listKey !== undefined &&
      !this.#db(e.file).baseLocked()
    ) {
      const add = title.parentElement!.createEl('button', {
        cls: 'buba-base-add-first-subitem',
        type: 'button',
        attr: { 'aria-label': t('addSubitem') },
      });
      setIcon(add, 'plus');
      add.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!this.#db(e.file).baseLocked())
          this.#beginCreation(this.#rowAt(listKey)?.g ?? this.#groups[0]!, e.file, undefined, n.depth + 1);
      });
    }
    const open = n.hasChildren && (this.#ctx.itemOpen?.(e.file.path, n.open) ?? n.open);
    const cls = 'buba-base-nest-arrow' + (open ? ' is-open' : ' is-folded');
    const arrow = n.hasChildren
      ? box.createEl('button', {
          type: 'button',
          cls,
          attr: {
            'aria-label': open ? t('hideSubitems') : t('showSubitems'),
            'aria-expanded': String(open),
          },
        })
      : box.createSpan({
          cls: cls + (n.hasChildren ? '' : ' is-leaf'),
          attr: n.hasChildren
            ? { 'aria-label': open ? t('hideSubitems') : t('showSubitems'), 'aria-expanded': String(open) }
            : {},
        });
    if (n.hasChildren) {
      drawFoldTriangle(arrow);
      arrow.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.#toggleSubitems(arrow.closest('.buba-base-vitem'), e, n);
      });
      const previous = title.ownerDocument.activeElement;
      const oldRow = this.list.element(listKey ?? this.keyOf(e.file.path) ?? '');
      if (previous?.matches('button.buba-base-nest-arrow') && oldRow?.contains(previous))
        queueMicrotask(() => {
          if (!arrow.isConnected || previous.isConnected) return;
          const now = arrow.ownerDocument.activeElement;
          if (!now || now === arrow.ownerDocument.body || now === previous)
            arrow.focus({ preventScroll: true });
        });
    }
    disclosureParent.prepend(box);
  }

  /** Preserve branch scroll and motion when using the tree disclosure arrow. */
  #toggleSubitems(row: HTMLElement | null, e: Entry, n: NestedEntry): void {
    const ctx = this.#ctx;
    const open = !(ctx.itemOpen?.(e.file.path, n.open) ?? n.open);
    const copies = [...this.list.content.querySelectorAll<HTMLElement>(':scope > [data-buba-open]')].filter(
      (copy) => copy.dataset.bubaOpen === e.file.path,
    );
    if (row && !copies.includes(row)) copies.push(row);
    for (const copy of copies) {
      const arrow = copy.querySelector<HTMLElement>('.buba-base-nest-arrow');
      arrow?.toggleClass('is-open', open);
      arrow?.toggleClass('is-folded', !open);
      arrow?.setAttrs({
        'aria-expanded': String(open),
        'aria-label': open ? t('hideSubitems') : t('showSubitems'),
      });
    }
    if (!row) return ctx.toggleItem(e.file.path, open);
    if (!this.#nesting || !ctx.itemOpen) {
      foldGroupRows(row, open, () => ctx.toggleItem(e.file.path, open), {
        ends: (el) => nestDepth(el) <= n.depth,
        scroller: this.#scrollBox(),
      });
      return;
    }
    const interrupted = this.#foldMotion?.motion?.running === true;
    this.#cancelSubitemFold();
    // Persist the desired state now; a delayed animation must never perform a stale toggle later.
    ctx.toggleItem(e.file.path, open, true);
    if (interrupted) return this.#applySubitemFold();
    const operation = {
      head: row,
      key: row.dataset.vkey ?? this.keyOf(e.file.path),
      motion: null as FoldMotion | null,
    };
    this.#foldMotion = operation;
    operation.motion = foldGroupRows(
      row,
      open,
      () => {
        if (this.#foldMotion === operation) this.#applySubitemFold();
      },
      {
        ends: (el) => nestDepth(el) <= n.depth,
        scroller: this.#scrollBox(),
      },
    );
    if (this.#foldMotion !== operation) operation.motion.cancel();
    else {
      operation.head = (operation.key && this.list.element(operation.key)) || row;
      if (!operation.motion.running) this.#foldMotion = null;
    }
  }

  #cancelSubitemFold(): void {
    this.#foldMotion?.motion?.cancel();
    this.#foldMotion = null;
  }

  #applySubitemFold(): void {
    if (!this.scroller.isConnected) return;
    this.#foldApplying = true;
    try {
      this.setData(this.#groups, this.#groupProp, this.#nesting, this.#desktopListNested);
      const box = this.scroller.getBoundingClientRect();
      this.update(Math.max(0, box.top), Math.min(box.bottom, this.scroller.win.innerHeight));
      if (this.#foldMotion?.key)
        this.#foldMotion.head = this.list.element(this.#foldMotion.key) ?? this.#foldMotion.head;
    } finally {
      this.#foldApplying = false;
    }
  }

  /** The row's margin (A3): the grip that drags it (a click — its menu) and the checkbox that chooses it. */
  #gutter(row: HTMLElement, path: string | null): void {
    if (Platform.isPhone) return;
    const gut = row.createDiv({ cls: 'buba-base-gutter' });
    // With a mouse its grip and box are drawn when first needed — the pointer over the row, the row or any row
    // chosen — not in every row a scroll brings in (G40); without hover, with the row (`gutterWithRow`).
    const fill = () => {
      if (!gutterFills.delete(row)) return;
      this.#fillGutter(row, gut, path);
    };
    gutterFills.set(row, fill);
    const chosen =
      (path !== null && this.#ctx.isSelected(path)) ||
      !!this.scroller.parentElement?.hasClass('has-selection');
    if (gutterWithRow(row.win, chosen)) fill();
    else row.addEventListener('pointerenter', fill, { once: true });
  }

  #fillGutter(row: HTMLElement, gut: HTMLElement, path: string | null): void {
    const ctx = this.#ctx;
    if (ctx.canCarryRow ? path && ctx.canCarryRow(path) : !ctx.db.baseLocked()) {
      const grip = gut.createDiv({ cls: 'buba-base-grip', attr: { 'aria-label': t('dragRowTip') } });
      copyIcon(grip, 'grip-vertical');
      if (path === null) grip.setAttr('aria-disabled', 'true');
      else {
        grip.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          ctx.dragRows(e, path);
        });
        grip.addEventListener('click', (e) => {
          e.stopPropagation();
          this.#rowMenu({ evt: e, row });
        });
      }
    }
    const box = gut.createEl('input', {
      type: 'checkbox',
      cls: 'buba-base-gutter-check buba-square-check',
      attr: { 'aria-label': t('chooseRow') },
    });
    if (path === null) {
      box.disabled = true;
      return;
    }
    box.checked = ctx.isSelected(path);
    box.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.toggleSelected(path, e.shiftKey);
    });
    if (box.checked) row.addClass('is-selected');
  }

  /** Open a row in the view's configured mode. The desktop table gives it a labelled, focusable button. */
  #openMark(
    parent: HTMLElement,
    file: TFile | null,
    cls: 'mod-table' | 'mod-list' | '' = '',
    key?: string,
  ): void {
    const label = t('openRowButton');
    const table = cls === 'mod-table';
    const open: HTMLElement = parent.createEl(table ? 'button' : 'div', {
      cls: `buba-base-open ${cls}`.trim(),
      attr: { 'aria-label': label, ...(table ? { type: 'button' } : {}) },
    });
    copyIcon(open, 'panel-top-open');
    if (table) open.createSpan({ cls: 'buba-base-open-label', text: label, attr: { 'aria-hidden': 'true' } });
    if (!file) {
      open.setAttr('disabled', '');
      return;
    }
    if (table && key) {
      // A title's asynchronous save may invalidate this row just as keyboard focus moves to Open.
      open.addEventListener('focus', () => this.list.pin(key));
      open.addEventListener('blur', () => {
        this.list.unpin(key);
        this.#ctx.requestUpdate();
      });
    }
    if (table) {
      // Blurring on press would move the compact Open button and the marks at the end of the
      // expanded input before release. Let clicks in the input itself place the caret normally.
      const editingAction = (event: Event) =>
        parent.hasClass('is-title-editing') && isA(event.target, Element)
          ? event.target.closest('.buba-base-open, .buba-base-comment-badge, .buba-base-subcount')
          : null;
      parent.addEventListener('pointerdown', (event) => {
        if (event.button === 0 && editingAction(event)) event.preventDefault();
      });
      // Commit before a mark places its popover at the restored position. Open awaits its own save below.
      parent.addEventListener(
        'click',
        (event) => {
          const action = editingAction(event);
          // Restore the grid's focus first. Its deferred focusout recovery must not push the grid's
          // keymap above the popover after the latter has opened.
          if (action && action !== open) void this.#finishActiveTitle?.({ returnFocus: true });
        },
        true,
      );
    }
    open.addEventListener('click', (ev) => {
      ev.stopPropagation();
      void (async () => {
        if (table && parent.hasClass('is-title-editing')) await this.#finishActiveTitle?.();
        if (this.scroller.isConnected && this.#ctx.app.vault.getFileByPath(file.path) === file)
          this.#ctx.openRow(file);
      })();
    });
  }

  /**
   * The title edited in place (C4): the text's own space becomes its input. Enter
   * writes it and starts a new row under this one with its title edited; Esc leaves the title as it was.
   */
  /** `fresh` — a row just made: its field takes what was typed while it was being made (`takeCarry`). */
  #editTitle(
    cell: HTMLElement,
    file: TFile,
    key: string,
    g: GroupData | null,
    fresh = false,
    carry?: Carry,
  ): void {
    const ctx = this.#ctx;
    const db = this.#db(file);
    if (cell.hasClass('is-title-editing') || db.rowRefused()) return;
    const owner = {};
    this.#titleEditOwner.set(cell, owner);
    this.list.pin(key);
    const old = db.title(file);
    const desktopList = this.kind === 'list' && !Platform.isPhone;
    const desktopTable = this.kind === 'table' && !Platform.isPhone;
    const emptyTitle = rowTitlePlaceholder(file);
    const initialValue = desktopList ? listTitleText(old) : desktopTable && !old.trim() ? '' : old;
    // Taken now: by the end of the edit the cell may be redrawn away from the view.
    const root = cell.closest<HTMLElement>('.buba-base');
    cell.addClass('is-title-editing');
    const words = cell.querySelector<HTMLElement>('.buba-base-title-text');
    const showTitle = (title: string): void => {
      const display = desktopList ? listTitleText(title) : desktopTable && !title.trim() ? '' : title;
      words?.setText(display || emptyTitle);
      words?.toggleClass('is-untitled', !display);
    };
    const slot = createSpan({ cls: 'buba-base-title-edit-slot' });
    if (words) {
      words.before(slot);
      slot.appendChild(words);
    } else cell.appendChild(slot);
    const input = createEl('input', {
      type: 'text',
      cls: 'buba-base-title-input',
      attr: { placeholder: fresh && desktopTable && old ? old : emptyTitle, 'aria-label': t('typeTitle') },
    });
    if (fresh && desktopTable) input.dataset.bubaNewTitle = '1';
    slot.appendChild(input);
    input.maxLength = TITLE_LIMIT;
    input.value = initialValue;
    const fitDraft = (): void => {
      if (!desktopList) return;
      // The hidden words keep exactly the normal title's intrinsic width, including an empty placeholder.
      // Mirror typing and deletion too; a saved-width mirror would leave the marks behind or cover them.
      showTitle(input.value);
      const row = cell.closest<HTMLElement>('.buba-base-list-row');
      if (row?.hasClass('is-expanded')) this.#fitExpandedRow(row, true);
      if (!this.#titleComposing) showTitleCaret(input);
    };
    input.addEventListener('input', fitDraft);
    if (this.kind === 'list') {
      this.#activeTitleInput = input;
      this.#titleInputWidth = this.scroller.clientWidth;
      this.#titleComposing = false;
      input.addEventListener('compositionstart', () => {
        this.#titleComposing = true;
      });
      input.addEventListener('compositionend', () => {
        this.#titleComposing = false;
        fitDraft();
      });
    }
    const left = this.scroller.scrollLeft;
    input.focus({ preventScroll: true });
    this.scroller.scrollLeft = left;
    input.setSelectionRange(fresh && desktopTable ? 0 : input.value.length, input.value.length);
    // The caret at the end of a long title is in sight from the start.
    input.scrollLeft = input.scrollWidth;
    const carried = fresh && root ? takeCarry(root, carry) : null;
    if (carried?.text) {
      input.value = carried.text;
      input.setSelectionRange(carried.from, carried.to);
      if (carried.to === carried.text.length) input.scrollLeft = input.scrollWidth;
      fitDraft();
    }
    let finished = false;
    // The pencil shares the title-entry path with new rows, but it is a rename of an existing row.
    const cancelRename = desktopList && (!fresh || this.#expanded.has(file.path));
    // Without a scope of its own a window around the view would close first.
    const scope = new Scope(ctx.app.scope);
    const escape = () => {
      void finish(!cancelRename, { returnFocus: true });
      if (this.#expanded.has(file.path)) this.#endRowEdit();
      return false;
    };
    scope.register([], 'Escape', escape);
    ctx.app.keymap.pushScope(scope);
    const finish = async (commit: boolean, { returnFocus = false, next = false } = {}) => {
      if (finished) return;
      finished = true;
      if (this.#activeTitleInput === input) this.#activeTitleInput = null;
      this.#finishActiveTitle = null;
      ctx.app.keymap.popScope(scope);
      const value = input.value.trim() || (fresh && desktopTable ? old : '');
      // Keyboard completion returns shortcuts to this view. On blur, Chromium can report body
      // while it is transferring focus to the clicked field or button; let that transfer finish.
      const doc = input.ownerDocument;
      if (returnFocus && (doc.activeElement === input || doc.activeElement === doc.body))
        root?.focus({ preventScroll: true });
      if (words) slot.replaceWith(words);
      else slot.remove();
      // A picker can pin this element before the write finishes. Show the committed title there as well.
      if (commit && this.#expanded.has(file.path)) showTitle(value);
      cell.removeClass('is-title-editing');
      // Surrender the editor's pin synchronously, before any I/O. The following click can acquire
      // its own pin, on this row or another one. A late write must never release a newer editor's pin.
      this.list.unpin(key);
      const nextCarry =
        next && !desktopList
          ? this.#startTableCarry(cell, true, g?.values ?? {}, carried?.end === 'Enter' ? carry : undefined)
          : undefined;
      try {
        // A refusal is told by `Db.write`; the title is drawn again from the note.
        const writing =
          commit && value !== old && input.value !== initialValue
            ? db.write(file, TITLE_PROP, value).catch(() => undefined)
            : undefined;
        if (fresh && returnFocus && !next) ctx.revealCreation?.(file, writing);
        if (writing) await writing;
      } finally {
        // An open picker pins the row, so invalidation alone cannot repair an optimistic title after a refusal.
        // Read the actual value for both rejected writes and resolved no-ops (a lock enabled during typing).
        // A newer editor owns its text, including its unsaved draft and any later pending save.
        if (words?.isConnected && this.#titleEditOwner.get(cell) === owner) showTitle(db.title(file));
        this.list.invalidate(key);
        ctx.requestUpdate();
      }
      if (!next) return;
      // A sub-item's Enter makes its sibling under the same parent, as in Notion — the way «New sub-item» makes one,
      // so in a group of dates it takes the parent's date, not the group's (E3).
      const parentRow = db.subitemsField() ? db.parentRow(file) : null;
      if (desktopList)
        this.#beginCreation(
          g ?? this.#groups[0]!,
          parentRow ?? undefined,
          file,
          parentRow ? nestDepth(cell.closest('.buba-base-vitem') ?? cell) : null,
        );
      else if (parentRow) void ctx.newSubitem(parentRow, g?.values ?? {}, { after: file, carry: nextCarry });
      else void ctx.newRow(g?.values ?? {}, { after: file, edit: true, carry: nextCarry });
    };
    this.#finishActiveTitle = (options) => finish(true, options);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        const next = !this.#expanded.has(file.path);
        if (next && desktopList) {
          const parent = db.subitemsField() ? db.parentRow(file) : null;
          void finish(true, { returnFocus: true });
          this.#beginCreation(
            g ?? this.#groups[0]!,
            parent ?? undefined,
            file,
            parent ? nestDepth(cell.closest('.buba-base-vitem') ?? cell) : null,
          );
        } else void finish(true, { returnFocus: true, next });
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        // Tab, as a value's field (cells.ts): the edit ends where it is, the table does not jump to a checkbox.
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') escape();
        else void finish(true, { returnFocus: true });
      }
    });
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('blur', () => void finish(true));
    // Enter or Esc pressed in the carried field before this row was drawn: done as if pressed here.
    if (carried?.end === 'Enter') {
      void finish(true, { returnFocus: true, next: true });
    } else if (carried?.end === 'Escape') void finish(true, { returnFocus: true });
  }

  #tableCell(row: HTMLElement, prop: string, i: number): HTMLElement {
    const cell = row.createDiv({ cls: 'buba-base-cell' });
    cell.setCssProps({ '--w': `var(--c${i})` });
    this.#freeze(cell, i);
    cell.setAttrs({ 'data-type': this.#ctx.db.schema(prop).type, 'data-prop': prop });
    return cell;
  }

  #tableRow(e: Entry, key: string, g: GroupData, n?: NestedEntry): HTMLElement {
    const ctx = this.#ctx;
    const file = e.file;
    const row = createDiv({ cls: 'buba-base-row', attr: { 'data-buba-open': file.path } });
    applyTint(row, ctx.rowTint(e));
    this.#gutter(row, file.path);
    this.#cols.forEach((p, i) => {
      const c = this.#tableCell(row, p, i);
      const type = c.dataset.type;
      if (this.#markOnly(p, ctx.width(p))) c.addClass('is-mark-only');
      this.#viewValue(c, e, p, key, { outside: ctx.outsideFilter(file) });
      if (isLabelRow(ctx, p)) fitLabelsIn(c, (anchor) => this.#editProperty(anchor, e, p, key));
      if (type === 'relation') {
        c.tabIndex = -1;
        fitRelationsIn(ctx.db, c, file, p, (anchor) => this.#openListRelation(anchor, e, p, key));
      }
      if (type === 'title') {
        this.#iconClick(c, e);
        this.#nestMark(c.querySelector<HTMLElement>('.buba-base-title') ?? c, e, n, key);
        this.#openMark(c, file, Platform.isPhone ? '' : 'mod-table', key);
        // A click on the title edits it in place; the row opens with «Open» (A1). A phone has no hover to show
        // «Open», so a tap on the title opens the row, as in Notion's mobile app; the title is edited on its page.
        c.addEventListener('click', () => {
          if (!Platform.isPhone) this.#editTitle(c, file, key, g);
          else if (this.#menus.click()) ctx.openRow(file);
        });
        return;
      }
      if (type === 'files') makeDropTarget(c, ctx.db, () => file, p);
      c.addEventListener('click', (ev) => {
        if (c.hasClass('is-editing')) return;
        //                                                                                                           
        // as a list row's whole box is; the word opens the list of statuses.
        const check = Platform.isPhone ? c.querySelector<HTMLInputElement>('input.buba-base-check') : null;
        if (check && ev.target !== check) {
          const { right, width } = check.getBoundingClientRect();
          const extra = type === 'checkbox' ? Math.max(0, PHONE_CHECK_TAP_WIDTH - width) : 0;
          const tapRight = right + (c.hasClass('is-mark-only') ? extra / 2 : extra) + PHONE_GAP;
          if (ev.clientX < tapRight) return void check.click();
        }
        this.#editProperty(c, e, p, key);
      });
    });
    this.#restoreMetadataFocus(row, key);
    return row;
  }

  /** List rows whose «Edit» shows every property, the empty ones too (A10); until Esc or a press outside the row. */
  readonly #expanded = new Set<string>();
  /** Ends listening for the end of a row's «Edit». */
  #rowEditOff: (() => void) | null = null;

  /* 
                                                                                                                   
                                                                                                                      
                                                                                                                 
   */
  #startRowEdit(file: TFile): void {
    this.#endRowEdit();
    const ctx = this.#ctx;
    this.#expanded.add(file.path);
    this.list.content.addClass('has-expanded');
    const scope = new Scope(ctx.app.scope);
    scope.register([], 'Escape', () => {
      if (inText()) return true;
      this.#endRowEdit();
      return false;
    });
    ctx.app.keymap.pushScope(scope);
    const doc = this.scroller.doc;
    const press = (e: PointerEvent): void => {
      const at = isA(e.target, Element) ? e.target : null;
      if (at?.closest(`[data-buba-open="${CSS.escape(file.path)}"], ${KEEPS_ROW_EDIT}`)) return;
      this.#endRowEdit();
    };
    doc.addEventListener('pointerdown', press, true);
    this.#rowEditOff = () => {
      ctx.app.keymap.popScope(scope);
      doc.removeEventListener('pointerdown', press, true);
    };
    this.list.invalidate();
    ctx.requestUpdate();
    this.#expandFocus = file.path;
    this.#focusExpandedTitle();
  }

  #expandFocus: string | null = null;

  #focusExpandedTitle(): void {
    const path = this.#expandFocus;
    if (!path || !this.#expanded.has(path)) return;
    // The pencil can be clicked while the initial name is being committed. The real row
    // takes over on the following projection; until then its old title already owns an input.
    if ([...this.#creations.values()].some((op) => op.draft.path === path)) return;
    this.#expandFocus = null;
    window.requestAnimationFrame(() => {
      if (this.#expanded.has(path)) this.editTitleOf(path);
    });
  }

  /** Ends a row's «Edit»: its empty properties go, the pencils come back. */
  #endRowEdit(): void {
    this.#expandFocus = null;
    this.#rowEditOff?.();
    this.#rowEditOff = null;
    if (!this.#expanded.size) return;
    this.#expanded.clear();
    this.list.content.removeClass('has-expanded');
    void this.#finishActiveTitle?.();
    this.list.invalidate();
    this.#ctx.requestUpdate();
  }

  /** A list row's element: its file, its tint, its margin, and a click that opens it or edits the value near it. */
  #rowShell(e: Entry, existing?: HTMLElement): HTMLElement {
    const ctx = this.#ctx;
    const file = e.file;
    const row = existing ?? createDiv({ cls: 'buba-base-list-row' });
    row.setAttr('data-buba-open', file.path);
    applyTint(row, ctx.rowTint(e));
    this.#gutter(row, file.path);
    row.addEventListener(
      'pointerdown',
      (ev) => {
        // Keep the title focused until the property's click transfers the edit and its virtual-row pin.
        if (
          this.#activeTitleInput &&
          isA(ev.target, Element) &&
          ev.target.closest('[data-prop], .buba-base-metadata-overflow, .buba-base-empty-overflow')
        )
          ev.preventDefault();
      },
      true,
    );
    row.addEventListener(
      'click',
      (ev) => {
        if (isA(ev.target, Element) && ev.target.matches('input.buba-base-check'))
          void this.#finishActiveTitle?.();
      },
      true,
    );
    row.addEventListener('click', (ev) => {
      //                                                                                                           
      // the pointer, and the row opens only from its title or the empty room before its values.
      const near = propNear(ev.target as HTMLElement, ev.clientX, ev.clientY);
      if (near) return void near.click();
      if (this.#menus.click()) ctx.openRow(file);
    });
    return row;
  }

  /** Rows, create actions and their editors share the same leading properties and title column. */
  #listTitleColumn(row: HTMLElement, nested: boolean, e?: Entry, key?: string, n?: NestedEntry): HTMLElement {
    if (this.#ctx.alignColumns()) {
      row.addClass('is-aligned');
      row.dataset.stack = this.list.content.dataset.listReveal === 'manual' ? 'manual' : 'stack';
    }
    row.toggleClass('has-tree-track', nested);
    const left = row.createDiv({ cls: 'buba-base-list-props mod-left' });
    for (const column of aroundTitle(this.#cols).before) {
      if (this.#leadingWidth(column) === 0) continue;
      const prop = e && this.#sources ? this.#sources.prop(e.file, column) : column;
      if (e && key !== undefined && prop) this.#desktopListProp(left, e, prop, key, n);
      else this.#missingLeading(left, column);
    }
    if (!left.childElementCount) left.remove();
    return row.createDiv({ cls: 'buba-base-list-title' });
  }

  #emptyDisclosure(title: HTMLElement, depth: number): void {
    const nest = createSpan({ cls: 'buba-base-nest', attr: { 'aria-hidden': 'true' } });
    nest.setCssProps({ '--buba-base-depth': String(depth) });
    nest.createSpan({ cls: 'buba-base-nest-arrow is-leaf' });
    title.prepend(nest);
  }

  #creationTitle(row: HTMLElement, depth: number | null): HTMLElement {
    const nested = this.#desktopListNested;
    const title = this.#listTitleColumn(row, nested).createSpan({ cls: 'buba-base-title' });
    if (nested) this.#emptyDisclosure(title, depth ?? 0);
    copyIcon(title.createSpan({ cls: 'buba-base-title-icon buba-base-add-icon' }), 'plus');
    return title;
  }

  #listRow(e: Entry, key: string, n?: NestedEntry, existing?: HTMLElement): HTMLElement {
    const ctx = this.#ctx;
    const rowDb = this.#db(e.file);
    const file = e.file;
    // A save can redraw the row more than once after its panel has already returned focus. Capture the actual
    // focused control before each replacement, rather than replaying an old intent after the user moved away.
    const focused = this.scroller.doc.activeElement;
    if (
      focused?.matches('.buba-base-metadata-overflow, .buba-base-empty-overflow') &&
      this.list.element(key)?.contains(focused)
    )
      this.#keepOverflowFocus(key, focused as HTMLElement);
    if (Platform.isPhone) return this.#phoneRow(e, key, n);
    const row = this.#rowShell(e, existing);
    if (!rowDb.baseLocked()) this.#emptyActions.set(row, { e, key, fields: [] });
    const expanded = this.#expanded.has(file.path);
    if (expanded) row.addClass('is-expanded');
    const { before, after } = aroundTitle(this.#props(file, this.#cols));
    const nested = this.#desktopListNested;
    const title = this.#listTitleColumn(row, nested, e, key, n);
    renderValue(rowDb, title, file, TITLE_PROP, { outside: ctx.outsideFilter(file) });
    const words = title.querySelector<HTMLElement>('.buba-base-title-text');
    if (words && !rowDb.rowIcons()) {
      const spacer = createSpan({ cls: 'buba-base-list-icon-slot', attr: { 'aria-hidden': 'true' } });
      words.parentElement!.prepend(spacer);
    }
    if (words && /[\r\n\t]/.test(words.textContent ?? ''))
      words.setText(listTitleText(words.textContent ?? ''));
    // The title's own width: a title shorter than the view's floor keeps it, and no more (`ListPlan`, S2-1).
    const fonts = row.hasClass('is-aligned') ? this.#fonts() : null;
    if (fonts) {
      const need = this.#needOfTitle(fonts, e, nested ? (n?.depth ?? 0) : -1);
      const px = need.text + need.structural + need.marks;
      title.setCssProps({ '--buba-base-title-need': `${px}px` });
      // Kept for another width that shows or hides the marks: the drawn row takes it in place (`#refitTitles`).
      title.dataset.need = String(need.text);
      title.dataset.structural = String(need.structural);
      title.dataset.marks = String(need.marks);
    }
    this.#iconClick(title, e);
    const titleBox = title.querySelector<HTMLElement>('.buba-base-title') ?? title;
    if (nested && !n) this.#emptyDisclosure(titleBox, 0);
    else this.#nestMark(titleBox, e, n, key, true);
    title.addEventListener('click', (ev) => {
      if (!this.#expanded.has(file.path)) return;
      ev.stopPropagation();
      this.#editTitle(title, file, key, null);
    });
    // Files after the title are a paperclip with their number right after it, by the comments' mark (tracker PRD
    //                                                                                
    const clips = after.filter((p) => rowDb.schema(p).type === 'files');
    // «Edit»: empty properties without a place of their own in the row (files, those before the title) as their grey
    // «+ Name» right after the title, outside its box: the title keeps its text (S4-13).
    const adds = expanded && !rowDb.baseLocked() ? createDiv({ cls: 'buba-base-list-adds' }) : null;
    if (adds)
      for (const p of before)
        if ((p !== this.#subitemsField(e.file) || n?.flat) && this.#emptyEditable(e, p))
          this.#addMark(adds, e, p, key);
    for (const p of clips) this.#clip(titleBox, e, p, key, adds);
    //                                                                                                          
    const repeats = after.filter((p) => rowDb.schema(p).type === 'repeat');
    for (const p of repeats) {
      const repeat = rowDb.raw(file, p);
      if (!repeat) this.#recordEmptyAction(row, p, true);
      if (adds && !repeat) this.#addMark(adds, e, p, key);
      else this.#repeatMark(titleBox, e, p, key, repeat);
    }
    // «Edit» after the title shows every property in the row; then the same place opens the row (A10).
    if (expanded) this.#openMark(title, file, 'mod-list');
    else if (!rowDb.baseLocked()) {
      const edit = title.createDiv({
        cls: 'buba-base-open mod-list',
        attr: { 'aria-label': t('editRowButton') },
      });
      copyIcon(edit, 'pencil');
      edit.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.#startRowEdit(file);
      });
    }
    // These original controls keep their click, keyboard and focus handlers. Their shared
    // flex track stays between the shrinking title and the moving properties throughout the slide.
    if (row.hasClass('is-aligned')) {
      const buttons = title.querySelectorAll<HTMLElement>(
        '.buba-base-comment-badge, .buba-base-clip, .buba-base-list-repeat, .buba-base-open.mod-list',
      );
      if (buttons.length) {
        const rail = title.createSpan({ cls: 'buba-base-list-title-actions' });
        for (const button of buttons) rail.appendChild(button);
      }
    }
    if (adds?.childElementCount) {
      if (row.hasClass('is-aligned')) row.appendChild(adds);
      else row.insertBefore(adds, title.nextSibling);
    }
    const right = row.createDiv({ cls: 'buba-base-list-props mod-right' });
    for (const p of after)
      if (!clips.includes(p) && !repeats.includes(p)) this.#desktopListProp(right, e, p, key, n, expanded);
    if (ctx.alignColumns()) this.#metadataOverflow(row, e, key);
    this.#restoreMetadataFocus(row, key);
    return row;
  }

  /** Structural fields stay beside the title on the first line. Each row fits its remaining values in view order. */
  #phoneRow(e: Entry, key: string, n?: NestedEntry): HTMLElement {
    const ctx = this.#ctx;
    const db = this.#db(e.file);
    const file = e.file;
    const two = ctx.phoneTwoLines();
    const row = this.#rowShell(e);
    row.addClass('mod-phone');
    if (two) row.addClass('is-two-lines');
    if (this.#phoneNesting && n && !n.flat) {
      row.addClass('is-phone-nested');
      row.setCssProps({ '--buba-base-depth': String(n.depth) });
      if (this.#phoneFitWidth) this.#fitPhoneIndent(row, n.depth);
    }
    const strip = createDiv({ cls: 'buba-base-phone-fields' });
    if (this.#phoneFields.before.length) {
      const left = row.createDiv({ cls: 'buba-base-list-props mod-left' });
      for (const p of this.#props(file, this.#phoneFields.before)) this.#phoneProp(left, e, p, key, strip);
      if (!left.childElementCount) left.remove();
    }
    const title = row.createDiv({ cls: 'buba-base-list-title' });
    renderValue(db, title, file, TITLE_PROP, { outside: ctx.outsideFilter(file) });
    const titleBox = title.querySelector<HTMLElement>('.buba-base-title') ?? title;
    const words = titleBox.querySelector<HTMLElement>('.buba-base-title-text');
    if (words) {
      // A real, contiguous target for the name and decorative icon. Otherwise Chromium redirects
      // a touch just outside the disclosure or child counter to that neighbouring button.
      const open = createSpan({ cls: 'buba-base-phone-open', attr: { role: 'link', tabindex: '0' } });
      const icon = titleBox.querySelector<HTMLElement>('.buba-base-title-icon');
      titleBox.prepend(open);
      const marks = row.querySelector('.mod-left');
      if (
        marks?.childElementCount === 2 &&
        marks.children[0]?.getAttribute('data-type') === 'status' &&
        marks.children[1]?.getAttribute('data-type') === 'priority' &&
        icon?.querySelector('svg.lucide-file-text')
      ) {
        row.addClass('has-phone-mark-trio');
      }
      if (icon) open.appendChild(icon);
      open.appendChild(words);
      open.addEventListener('click', (event) => {
        event.stopPropagation();
        if (this.#menus.click()) ctx.openRow(file);
      });
      pressByKeys(open);
    }
    // Keep the disclosure before the marks in both layout and keyboard order. Counts stay with the title.
    this.#nestMark(titleBox, e, n, key, false, row);
    row.appendChild(strip);
    let preview = false;
    for (const p of this.#props(file, this.#phoneFields.after)) {
      const cell = this.#phoneProp(strip, e, p, key, strip, two || !preview);
      if (!two && cell && !cell.hasClass('is-phone-empty')) preview = true;
    }
    if (strip.childElementCount) {
      // Empty editable fields and overflow-only properties always need this button, even on a wide row.
      // Mount it in its final track so the first fit does not restyle the whole row after layout.
      if (strip.querySelector('.is-phone-empty, .is-phone-overflow-only'))
        row.addClass('has-metadata-overflow');
      const more = this.#metadataOverflow(row, e, key);
      if (two) strip.prepend(more);
      else strip.appendChild(more);
    }
    this.#swipe(row, file);
    return row;
  }

  /**
   * Phone rows show short dates and a readable preview of properties with several values.
   * An empty leading value belongs in the properties menu and takes no space on the title line.
   */
  #missingLeading(parent: HTMLElement, column: string): HTMLElement {
    const slot = parent.createDiv({
      cls: 'buba-base-list-prop is-leading-column is-leading-empty',
      attr: { 'aria-hidden': 'true' },
    });
    slot.dataset.column = column;
    slot.dataset.type = this.#schema(column).type;
    if (!Platform.isPhone) slot.setCssProps({ '--buba-base-list-w': this.#leadingWidth(column) + 'px' });
    return slot;
  }

  #phoneProp(
    parent: HTMLElement,
    e: Entry,
    p: string,
    key: string,
    emptyFields = parent,
    mayPreview = true,
  ): HTMLElement | null {
    const db = this.#db(e.file);
    const type = db.schema(p).type;
    const v = createDiv({ cls: 'buba-base-list-prop' });
    v.dataset.type = type;
    // A field with an action belongs in the menu whether it has a value or not. Its
    // preview is unnecessary when it can never take a visible slot in this row.
    const readOnlyInMenu = mayPreview ? undefined : this.#valueReadOnly(e, p);
    if (readOnlyInMenu === false) {
      v.dataset.prop = p;
      v.addClass('is-metadata-hidden', 'is-phone-overflow-only');
      parent.appendChild(v);
      return v;
    }
    if (!this.#viewValue(v, e, p, key, { card: true })) {
      // Only an editable empty value can offer anything in the menu.
      if (readOnlyInMenu ?? this.#valueReadOnly(e, p)) return null;
      v.dataset.prop = p;
      v.addClass('is-metadata-hidden', 'is-phone-empty');
      emptyFields.appendChild(v);
      return v;
    }
    v.setAttr('aria-label', db.displayName(p));
    v.dataset.prop = p;
    if (!mayPreview) {
      // The menu renders the full value separately. This field can never occupy a second preview slot.
      v.addClass('is-metadata-hidden', 'is-phone-overflow-only');
      parent.appendChild(v);
      return v;
    }
    if (type === 'date') this.#dateForms(v, e, p);
    const pills = v.querySelector<HTMLElement>(':scope > .buba-base-pills');
    if (pills && pills.childElementCount > 1) {
      v.addClass('has-phone-values');
      fitChipRow(pills, {
        overflow: 'more',
        phonePreview: true,
        hoverPreview: type !== 'relation',
        open: (anchor) => {
          if ((type === 'multi' || type === 'tags') && db.baseLocked())
            return this.#showMetadata(anchor, e, key, () => [p], p);
          this.#editProperty(anchor, e, p, key);
        },
      });
    }
    parent.appendChild(v);
    if (type === 'text' && this.#valueReadOnly(e, p)) {
      v.setAttrs({ role: 'button', tabindex: '0', 'aria-haspopup': 'dialog' });
      v.addEventListener('click', (event) => {
        event.stopPropagation();
        this.#showMetadata(v, e, key, () => [p], p);
      });
      pressByKeys(v);
    } else {
      this.#editOnClick(v, e, p, key);
      if (
        emptyFields === parent &&
        v.hasClass('is-editable') &&
        !this.#valueReadOnly(e, p) &&
        !v.matches('[tabindex]') &&
        !v.querySelector('button,input,a,[tabindex]')
      ) {
        const date = type === 'date' ? v.firstElementChild : null;
        const description = date?.getAttribute('aria-label') ?? (date ?? v).textContent?.trim() ?? '';
        v.setAttrs({ role: 'button', tabindex: '0', 'aria-description': description });
        pressByKeys(v);
      }
    }
    return v;
  }

  phoneCreateShown(): void {
    if (!this.#phoneMenuNeedsFit) return;
    this.#phoneFitWidth = 0;
    this.#schedulePhoneFit();
  }

  #schedulePhoneFit(): void {
    if (this.#phoneFitFrame) return;
    this.#phoneFitFrame = this.scroller.win.requestAnimationFrame(() => {
      this.#phoneFitFrame = 0;
      this.#fitPhoneFields();
    });
  }

  /** The browser lays out the newly mounted rows before this one-shot observation and paints after it. */
  #fitPhoneBeforePaint(width: number): void {
    const win = this.scroller.win as Window & typeof window;
    if (!win.ResizeObserver || !this.scroller.isConnected) return this.#fitPhoneFields(width);
    this.#phoneFitObserver ??= new win.ResizeObserver(() => {
      this.#phoneFitObserver?.disconnect();
      if (this.scroller.isConnected) this.#fitPhoneFields();
    });
    this.#phoneFitObserver.observe(this.scroller);
  }

  #fitPhoneIndent(row: HTMLElement, depth: number): void {
    if (depth <= 0) return;
    const { end, iconRoom } = phoneDepthSpace(this.#phoneIndent, depth);
    if (!end && iconRoom === null && !row.style.getPropertyValue('--buba-phone-end-reclaim')) return;
    row.setCssProps({
      '--buba-phone-end-reclaim': `${end}px`,
      '--buba-phone-icon-space': `${iconRoom ?? 0}px`,
    });
    row.toggleClass('is-phone-depth-tight', iconRoom !== null);
  }

  #fitPhoneFields(width = this.list.content.clientWidth): void {
    if (!width) return;
    const resize = width !== this.#phoneFitWidth;
    // The panel pins its opener. A late thumbnail may move fields into that panel, but must
    // not remove the input under the person's fingers. Other rows and actual resizes still fit.
    const editingStrip = this.#metadataPanel?.pop.el.querySelector('.is-editing')
      ? this.#metadataPanel.pop.backTo?.closest('.buba-base-phone-fields')
      : null;
    const all = [...this.list.content.querySelectorAll<HTMLElement>('.buba-base-phone-fields')];
    const sample = all[0]?.parentElement;
    if (resize && sample) {
      this.#phoneFitWidth = width;
      this.#phonePriorityMeasured = false;
      // Size against the unindented row even if the first mounted item is a deep descendant.
      const style = this.scroller.win.getComputedStyle(sample);
      const inset = parseFloat(style.getPropertyValue('--buba-phone-row-inset')) || 12;
      const content = sample.clientWidth - 2 * inset;
      const control = parseFloat(style.getPropertyValue('--buba-phone-control-track')) || 24;
      const status = parseFloat(style.getPropertyValue('--buba-phone-status-track')) || 26;
      const leading = this.#phoneFields.before;
      const flags = leading.reduce(
        (sum, p) => sum + (this.#schema(p).type === 'priority' ? control : status),
        0,
      );
      const two = sample.hasClass('is-two-lines');
      // Use this view's toolbar once per width. Embedded lists have their own header and scrollbar.
      const create =
        !two &&
        sample
          .closest('.buba-base-host')
          ?.querySelector(':scope > .bases-header .buba-mobile-create')
          ?.getBoundingClientRect();
      // Search and selection hide Create without necessarily resizing the list again when they end.
      this.#phoneMenuNeedsFit = !two && (!create || !create.width);
      let menuInset = inset;
      if (create && create.width) {
        const list = this.list.content.getBoundingClientRect();
        const edge = style.direction === 'rtl' ? create.left - list.left : list.right - create.right;
        menuInset = Math.max(0, edge + (create.width - PHONE_MORE) / 2);
      }
      const more = !two && (this.#phoneFields.after.length || leading.length) ? PHONE_MORE + PHONE_GAP : 0;
      const withIcon = this.#sources
        ? !!this.list.content.querySelector('.buba-base-title-icon')
        : this.#ctx.db.rowIcons();
      const icon = withIcon
        ? (parseFloat(style.getPropertyValue('--buba-icon')) || 18) +
          (parseFloat(style.getPropertyValue('--buba-phone-file-gap')) || 6)
        : 0;
      // Leave a disclosure and child count on branches, plus the comment target on two-line rows.
      const controls = this.#phoneNesting ? control + 40 + (two ? 36 : 0) : 0;
      // Additional leading fields scroll in their own strip before the depth step collapses.
      const spare = content - controls - more - PHONE_TITLE_MIN;
      const marksLimit = (depth: number) =>
        Math.min(content * 0.45, Math.max(2 * status, spare - PHONE_MIN_INDENT * depth));
      const limit = marksLimit(this.#phoneMaxDepth);
      const room = spare - Math.min(flags, limit) - icon;
      this.#phoneIndent = phoneIndentPlan(room, this.#phoneMaxDepth, icon);
      const step = this.#phoneIndent.step;
      // A newly visible child can use the same tracks. Its own version picks up the new depth,
      // while the other rows keep the property widths they already fitted.
      // Combined lists also derive the icon track from the currently mounted source rows.
      this.#fitsPhoneDepth = this.#sources
        ? null
        : (depth) => marksLimit(depth) === limit && phoneIndentPlan(room, depth, icon).step === step;
      this.list.content.setCssProps({
        '--buba-nest-step': `${this.#phoneIndent.step}px`,
        '--buba-phone-marks-limit': `${limit}px`,
        '--buba-phone-menu-inset': `${menuInset}px`,
      });
    }
    const strips = all.filter(
      (strip) =>
        resize || !strip.dataset.fit || (strip !== editingStrip && this.#phonePictureChanges.has(strip)),
    );
    // Reveal all candidates for measuring in one batch, then write the plans without alternating layout reads.
    for (const strip of strips) {
      this.#phonePictureChanges.delete(strip);
      const row = strip.parentElement!;
      if (resize) this.#fitPhoneIndent(row, nestDepth(row));
      // A freshly mounted strip has no hidden values from a previous fit.
      if (!strip.dataset.fit) continue;
      for (const cell of strip.querySelectorAll<HTMLElement>(
        '.is-metadata-hidden:not(.is-phone-empty):not(.is-phone-overflow-only)',
      )) {
        cell.removeClass('is-metadata-hidden');
      }
    }
    const trio = this.#phonePriorityMeasured
      ? null
      : this.list.content.querySelector<HTMLElement>('.has-phone-mark-trio:not(.is-phone-depth-tight)');
    const priorityShift = trio && phonePriorityShift(trio);
    const plans = strips.map((strip) => {
      const row = strip.parentElement!;
      const cells = [
        ...strip.querySelectorAll<HTMLElement>(
          ':scope > [data-prop]:not(.is-phone-empty):not(.is-phone-overflow-only)',
        ),
      ];
      const needsMenu = !!strip.querySelector('.is-phone-empty, .is-phone-overflow-only');
      const two = row.hasClass('is-two-lines');
      // No candidate needs fitting. Only a two-line menu still needs the leading status' position.
      if (!cells.length && !(two && needsMenu))
        return { row, strip, cells, shown: 0, needsMenu, clippedText: [], beforeStatus: 0, two };
      const style = this.scroller.win.getComputedStyle(row);
      const content = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const marks = row.querySelector<HTMLElement>(':scope > .mod-left');
      const inlineOffset = (inner: HTMLElement, outer: HTMLElement) => {
        const a = inner.getBoundingClientRect();
        const b = outer.getBoundingClientRect();
        return style.direction === 'rtl' ? b.right - a.right : a.left - b.left;
      };
      let room = content;
      if (!two) {
        const title = row.querySelector<HTMLElement>('.buba-base-list-title')!;
        const words = title.querySelector<HTMLElement>('.buba-base-title-text');
        const lead = words ? Math.max(0, inlineOffset(words, title)) : 0;
        const flag = marks?.offsetWidth ?? 0;
        const titleMarks = [...(title.querySelector('.buba-base-title')?.children ?? [])]
          .filter((el) => !el.matches('.buba-base-nest, .buba-base-phone-open'))
          .reduce((sum, el) => sum + (el.getBoundingClientRect().width || 0), 0);
        const titleRoom = Math.max((content - flag) * 0.6, lead + PHONE_TITLE_MIN + titleMarks);
        room = content - flag - titleRoom - PHONE_GAP;
      }
      const status = two && marks?.querySelector<HTMLElement>('[data-type="status"]');
      const statusOffset = status && marks ? inlineOffset(status, marks) : 0;
      const beforeStatus =
        status && marks && statusOffset + status.offsetWidth <= marks.clientWidth
          ? Math.max(0, statusOffset)
          : 0;
      // One-line rows can show only the first value. The remaining fields reserve the menu,
      // but their widths cannot change the result.
      const candidates = two ? cells : cells.slice(0, 1);
      const widths = candidates.map((cell) => cell.getBoundingClientRect().width);
      const shown = fitPhoneProperties(
        widths,
        room,
        PHONE_GAP,
        two
          ? beforeStatus + (parseFloat(style.getPropertyValue('--buba-phone-status-track')) || 26)
          : PHONE_MORE,
        two,
        needsMenu || candidates.length < cells.length,
        // The one-line menu replaces the row's trailing inset with its own. The targets touch.
        two
          ? 2
          : parseFloat(style.getPropertyValue('--buba-phone-menu-inset')) -
              parseFloat(style.paddingInlineEnd),
      );
      const clippedText = cells.slice(0, shown).flatMap((cell) => {
        const text = cell.querySelector<HTMLElement>(':scope > .buba-base-text');
        return text && text.scrollWidth > text.clientWidth ? [text] : [];
      });
      return { row, strip, cells, shown, needsMenu, clippedText, beforeStatus, two };
    });
    // Translating the priority glyph does not change the tracks. Apply it with the other writes.
    if (priorityShift != null) {
      this.list.content.style.setProperty('--buba-phone-priority-shift', priorityShift + 'px');
      this.#phonePriorityMeasured = true;
    }
    for (const { row, strip, cells, shown, needsMenu, clippedText, beforeStatus, two } of plans) {
      if (two) strip.setCssProps({ '--buba-phone-more-before': `${beforeStatus}px` });
      if (strip.dataset.fit)
        for (const text of strip.querySelectorAll('.is-phone-text-clipped'))
          text.removeClass('is-phone-text-clipped');
      for (const text of clippedText) text.addClass('is-phone-text-clipped');
      for (const cell of cells.slice(shown)) cell.addClass('is-metadata-hidden');
      row.toggleClass('has-metadata-overflow', needsMenu || shown < cells.length);
      strip.dataset.fit = '1';
      if (row.dataset.vkey) this.#restoreMetadataFocus(row, row.dataset.vkey);
    }
    this.#metadataRefresh?.();
  }

  /** A phone: right marks the row done, left offers its date (swipe.ts). */
  #swipe(row: HTMLElement, file: Entry['file']): void {
    const ctx = this.#ctx;
    const rowDb = this.#db(file);
    makeSwipeable(row, file, {
      app: ctx.app,
      db: rowDb,
      fields: () =>
        swipeFields(
          rowDb.store.fields(rowDb.baseId),
          this.#props(file, this.#cols),
          rowDb.store.base(rowDb.baseId)?.role?.fields,
        ),
    });
  }

  /** An empty property of the row that «Edit» offers to set (A10): not a computed one. */
  #emptyEditable(e: Entry, p: string): boolean {
    const ctx = this.#ctx;
    const db = this.#db(e.file);
    const schema = db.schema(p);
    // This empty field already has its avatar target before the title too.
    if (!Platform.isPhone && ctx.alignColumns() && schema.people && ['select', 'multi'].includes(schema.type))
      return false;
    if (NOT_EDITABLE.includes(schema.type)) return false;
    return !renderValue(db, createDiv(), e.file, p, { card: true });
  }

  /** «Edit»: an empty property that has no room of its own in the row, as its grey «+ Name» after the title (S4-13). */
  #addMark(parent: HTMLElement, e: Entry, p: string, key: string): void {
    const rowDb = this.#db(e.file);
    const mark = parent.createSpan({
      cls: 'buba-base-list-add-mark buba-base-empty-action',
      attr: { 'aria-label': rowDb.displayName(p) },
    });
    mark.createSpan({ cls: 'buba-base-add-prop', text: rowDb.displayName(p) });
    mark.dataset.prop = p;
    mark.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.#editProperty(mark, e, p, key);
    });
  }

  /**
   * A row's files as a paperclip and their number; the names on hover, a click opens the files' panel. No files —
   * nothing, or «+ Files» in `adds` while «Edit» is on (A10, S4-13).
   */
  #clip(parent: HTMLElement, e: Entry, p: string, key: string, adds: HTMLElement | null = null): void {
    const files = filesOf(this.#db(e.file), e.file, p);
    if (!files.length) {
      this.#recordEmptyAction(parent.closest('.buba-base-list-row'), p, true);
      if (adds) this.#addMark(adds, e, p, key);
      return;
    }
    const clip = listFileCount(parent, files);
    clip.dataset.prop = p;
    clip.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.#editProperty(clip, e, p, key);
    });
  }

  /** A row's existing repeat as a small mark by its title; a click edits it. */
  #repeatMark(parent: HTMLElement, e: Entry, p: string, key: string, repeat: unknown): void {
    const rowDb = this.#db(e.file);
    const mark = createSpan({ cls: 'buba-base-list-repeat' });
    if (!renderRepeat(mark, repeat)) return;
    mark.dataset.prop = p;
    parent.appendChild(mark);
    if (rowDb.baseLocked()) return;
    mark.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.#editProperty(mark, e, p, key);
    });
  }

  /** The task base's configured children, in their property's place on either side of the title. */
  #desktopListProp(
    parent: HTMLElement,
    e: Entry,
    p: string,
    key: string,
    n?: NestedEntry,
    expanded = false,
  ): void {
    if (p !== this.#subitemsField(e.file) || !n || n.flat) return this.#listProp(parent, e, p, key, expanded);
    const leading = parent.hasClass('mod-left');
    if (!n.count && !leading) return;
    const cell = parent.createDiv({ cls: 'buba-base-list-prop buba-base-subitems-field' });
    cell.dataset.prop = p;
    if (this.#sources) cell.dataset.column = this.#column(e.file, p);
    cell.dataset.type = 'subitems';
    if (leading && this.#subitemsWidth)
      cell.setCssProps({ '--buba-base-list-w': this.#subitemsWidth + 'px' });
    if (!n.count) {
      cell.addClass('is-leading-empty');
      cell.setAttr('aria-hidden', 'true');
      return;
    }
    const label = t('subitemsCount', { count: n.count });
    const value = cell.createSpan({ cls: 'buba-base-list-value' });
    const button = value.createEl('button', {
      cls: 'buba-base-subitems-button',
      type: 'button',
      attr: { 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
    });
    setIcon(
      button.createSpan({ cls: 'buba-base-subitems-icon', attr: { 'aria-hidden': 'true' } }),
      'corner-down-right',
    );
    button.createSpan({ text: label });
    cell.setAttr('aria-label', label);
    cell.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.#openSubitems(
        cell.hasClass('is-field-icon')
          ? cell.querySelector<HTMLElement>('.buba-base-list-compact-marker')!
          : button,
        e,
        key,
        p,
      );
    });
    if (!leading && this.#ctx.alignColumns()) {
      cell.addClass('has-compact-marker');
      const marker = cell.createSpan({
        cls: 'buba-base-list-compact-marker',
        attr: { 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
      });
      setIcon(marker, 'corner-down-right');
      makeStackField(
        cell,
        this.#ctx.listPin?.() === this.#column(e.file, p),
        this.#ctx.listWidth?.(p) ?? null,
      );
    }
    // The virtual list constructs this row before replacing the old one. Keep a keyboard user's place
    // through a refresh after the picker closes, without taking focus back from a different control.
    const doc = cell.ownerDocument;
    const previous = doc.activeElement;
    if (previous?.closest('.buba-base-subitems-field') && this.list.element(key)?.contains(previous))
      queueMicrotask(() => {
        if (!cell.isConnected || previous.isConnected) return;
        if (doc.activeElement && doc.activeElement !== previous && doc.activeElement !== doc.body) return;
        const target = cell.hasClass('is-metadata-hidden')
          ? cell.closest('.buba-base-list-row')?.querySelector<HTMLElement>('.buba-base-metadata-overflow')
          : cell.hasClass('is-field-icon')
            ? cell.querySelector<HTMLElement>('.buba-base-list-compact-marker')
            : button;
        target?.focus({ preventScroll: true });
      });
  }

  #listProp(parent: HTMLElement, e: Entry, p: string, key: string, expanded = false): void {
    const ctx = this.#ctx;
    const rowDb = this.#db(e.file);
    const v = createDiv({ cls: 'buba-base-list-prop' });
    const type = rowDb.schema(p).type;
    // Aligned: every property keeps its column, an empty one too, so the next ones stay in place.
    const aligned = ctx.alignColumns();
    const leading =
      !Platform.isPhone &&
      parent.hasClass('mod-left') &&
      (aligned || parent.parentElement?.hasClass('has-tree-track'));
    const stack =
      aligned &&
      !Platform.isPhone &&
      (parent.hasClass('mod-right') ||
        (leading &&
          (type === 'relation' ||
            (['multi', 'select', 'tags'].includes(type) && !rowDb.schema(p).people) ||
            (type === 'rollup' && rowDb.rollupTarget(rowDb.schema(p))?.type === 'relation'))));
    if (aligned || leading) {
      const schema = rowDb.schema(p);
      v.dataset.type = type;
      v.toggleClass('mod-word', (type === 'status' || type === 'priority') && !!schema.showLabel);
      v.toggleClass('mod-person', schema.people === true);
      v.toggleClass('mod-labels', LABEL_TYPES.includes(schema.type) && !schema.people);
      const own = ctx.listWidth?.(p);
      if (own != null) v.setCssProps({ '--buba-base-list-w': own + 'px' });
      if (leading) {
        v.addClass('is-leading-column');
        v.setCssProps({ '--buba-base-list-w': this.#leadingWidth(this.#column(e.file, p)) + 'px' });
      }
    }
    const hasValue = this.#viewValue(v, e, p, key, {
      card: true,
      emptyPeople: aligned && !Platform.isPhone,
    });
    if (!hasValue) {
      if (!NOT_EDITABLE.includes(type))
        this.#recordEmptyAction(
          parent.closest('.buba-base-list-row'),
          p,
          !parent.hasClass('mod-right'),
          parseFloat(v.style.getPropertyValue?.('--buba-base-list-w') ?? '') || 0,
        );
      // «Edit»: an empty property is a grey «Add …» to click, as in Notion (A10).
      if (expanded && !NOT_EDITABLE.includes(type)) {
        v.addClass('is-placeholder', 'buba-base-empty-action');
        v.createSpan({ cls: 'buba-base-add-prop', text: rowDb.displayName(p) });
      } else if (leading) v.addClass('is-leading-empty');
      else if (type === 'relation') {
        v.addClass('is-empty-relation');
        propIcon(
          v.createSpan({ cls: 'buba-base-empty-relation-icon', attr: { 'aria-hidden': 'true' } }),
          rowDb,
          p,
        );
        v.title = rowDb.displayName(p);
      } else return;
    }
    if (aligned && type === 'date') this.#dateForms(v, e, p);
    if (
      aligned &&
      hasValue &&
      !v.hasClass('mod-person') &&
      !v.hasClass('mod-word') &&
      type !== 'checkbox' &&
      (stack || type !== 'date')
    ) {
      const drawMarker = (marker: HTMLElement) => {
        const relationIcon = type === 'relation' ? v.querySelector('.buba-base-rel-icon') : null;
        if (relationIcon) marker.appendChild(relationIcon.cloneNode(true));
        else if (!Platform.isPhone && !rowDb.schema(p).icon && (type === 'status' || type === 'priority')) {
          marker.addClass('mod-standard-mark');
          if (type === 'status') {
            const mark = v.querySelector<HTMLElement>('.buba-base-status-square, .buba-base-status-mark');
            if (mark) {
              const clone = marker.appendChild(mark.cloneNode(true) as HTMLElement);
              const check = v.querySelector<HTMLInputElement>('.buba-base-status-check');
              if (check) clone.toggleClass('is-checked', check.checked);
            }
          } else priorityMark(marker, parsePriority(rowDb.raw(e.file, p)));
        } else propIcon(marker, rowDb, p);
      };
      // A fitted desktop field paints this icon only while its value is folded into the icon slot.
      if (stack && parent.hasClass('mod-right')) deferStackMarker(v, drawMarker);
      else {
        const contents = v.createDiv({ cls: 'buba-base-list-value' });
        for (const child of [...v.childNodes]) if (child !== contents) contents.appendChild(child);
        drawMarker(v.createSpan({ cls: 'buba-base-list-compact-marker' }));
      }
      v.addClass('has-compact-marker');
    }
    const labels = Array.from(v.querySelectorAll('.buba-base-pills .buba-chip__label'), (label) =>
      label.textContent?.trim(),
    ).filter(Boolean);
    const valueText = labels.length
      ? labels.join(', ')
      : (v.querySelector('.buba-base-avatar.is-empty')?.getAttribute('aria-label') ??
        (type === 'date' ? v.querySelector('.buba-base-date-value')?.getAttribute('aria-label') : null) ??
        (v.querySelector('.buba-base-date-full') ?? v).textContent?.trim());
    v.setAttr('aria-label', `${rowDb.displayName(p)}${hasValue && valueText ? ': ' + valueText : ''}`);
    v.dataset.prop = p;
    if (this.#sources) v.dataset.column = this.#column(e.file, p);
    parent.appendChild(v);
    const relation =
      type === 'relation' || (type === 'rollup' && rowDb.rollupTarget(rowDb.schema(p))?.type === 'relation');
    const openValue = (anchor: HTMLElement) => this.#editProperty(anchor, e, p, key);
    if (type === 'relation' || !v.hasClass('is-leading-empty')) this.#editOnClick(v, e, p, key);
    if (stack && (hasValue || v.hasClass('is-empty-relation'))) {
      makeStackField(
        v,
        ctx.listPin?.() === this.#column(e.file, p),
        ctx.listWidth?.(p) ?? null,
        relation ? openValue : undefined,
      );
      if (leading) v.addClass('is-leading-relation');
    } else if (v.querySelector('.buba-base-avatar.is-empty')) {
      v.setAttrs({ tabindex: '0', role: 'button' });
      v.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        ev.preventDefault();
        ev.stopPropagation();
        v.click();
      });
    }
  }

  /** Only the active .base view overrides how its relation value is displayed. */
  #viewValue(
    el: HTMLElement,
    e: Entry,
    prop: string,
    key: string,
    options: RenderOpts,
    openRelation = (anchor: HTMLElement, revealPath?: string) =>
      this.#openListRelation(anchor, e, prop, key, revealPath),
    openValue = (anchor: HTMLElement) => this.#editProperty(anchor, e, prop, key),
  ): boolean {
    const db = this.#db(e.file);
    if (prop === this.#sources?.sourceProp) {
      el.dataset.type = 'relation';
      this.#sources.renderSource(el, e.file);
      return true;
    }
    if (this.#relationCounts.has(prop)) {
      const schema = db.schema(prop);
      if (schema.type === 'relation') {
        const total = relationTotal(db, e.file, schema);
        if (total !== null) {
          el.empty();
          if (!total && this.kind === 'list' && !options.full) return false;
          relationCountButton(el, db, prop, total, openRelation);
          return true;
        }
      }
    }
    return renderValue(db, el, e.file, prop, { ...options, openRelation, openValue });
  }

  #openListRelation(
    anchor: HTMLElement,
    e: Entry,
    p: string,
    key: string,
    revealPath?: string,
    afterClose?: () => void,
  ): void {
    const db = this.#db(e.file);
    void this.#finishActiveTitle?.();
    const schema = db.schema(p);
    if (milestoneField(schema) || milestoneOwnerField(db, e.file, schema)) {
      if (afterClose) editValue(db, anchor, e.file, p, afterClose);
      else this.#ctx.editAt(anchor, e.file, p, this.list, key);
      return;
    }
    const close = afterClose ?? this.#pinPropertyPicker(anchor, key, p);
    openRelationPicker(db, anchor, e.file, p, close, undefined, revealPath);
  }

  #pinPropertyPicker(anchor: HTMLElement, key: string, prop: string | null): () => void {
    this.list.pin(key);
    anchor.setAttr('aria-expanded', 'true');
    return () => {
      anchor.setAttr('aria-expanded', 'false');
      this.#metadataFocus = { key, from: anchor, ...(prop ? { relation: prop } : {}), replaced: true };
      this.list.unpin(key);
      this.list.invalidate(key);
      this.#ctx.requestUpdate();
    };
  }

  #openSubitems(anchor: HTMLElement, e: Entry, key: string, prop: string | null, inOverflow = false): void {
    const db = this.#db(e.file);
    void this.#finishActiveTitle?.();
    const close = inOverflow ? () => {} : this.#pinPropertyPicker(anchor, key, prop);
    openChildRows(db, anchor, e.file, {
      field: prop ? db.schema(prop) : undefined,
      rows: () => {
        const i = this.#index().byKey.get(key);
        const item = i === undefined ? null : this.#items[i];
        const drawn = item?.kind === 'row' ? item.n?.children : undefined;
        return drawn ? drawn.map((child) => child.file) : db.childRows(e.file);
      },
      observe: (refresh) => {
        this.#refreshChildren = refresh;
        return () => {
          if (this.#refreshChildren === refresh) this.#refreshChildren = null;
        };
      },
      statusEditable: false,
      closed: close,
    });
  }

  #leadingColumns = new Map<string, number>();
  readonly #leadingTextWidths = new Map<string, number>();

  #leadingTextWidth(text: string, font: string): number {
    const key = `${font}\u0001${text}`;
    const known = this.#leadingTextWidths.get(key);
    if (known !== undefined) return known;
    // Keep ordinary status refreshes independent of the number of distinct IDs already measured. Bound the
    // cache for long-lived views that change bases/filters; font and text are both part of its identity.
    if (this.#leadingTextWidths.size >= 50_000) this.#leadingTextWidths.clear();
    const width = textWidth(text, font);
    this.#leadingTextWidths.set(key, width);
    return width;
  }

  /** Selected columns before the title share one width across the view, including empty cells.
   * A leading ID column is absent when no row in the list has an ID. */
  #leadingWidth(p: string): number {
    const known = this.#leadingColumns.get(p);
    if (known !== undefined) return known;
    const schema = this.#schema(p);
    const uid = schema.type === 'uid';
    const own = this.#ctx.listWidth?.(p);
    if (!uid && own != null) {
      this.#leadingColumns.set(p, own);
      return own;
    }
    let width: number;
    if (this.#sources) {
      const groups = new Map<Db, { prop: string; rows: { e: Entry }[] }>();
      for (const row of this.#rowItems) {
        const db = this.#db(row.e.file);
        let group = groups.get(db);
        if (!group) {
          const prop = this.#sources.prop(row.e.file, p);
          if (prop === null) continue;
          groups.set(db, (group = { prop, rows: [] }));
        }
        group.rows.push(row);
      }
      width = uid ? 0 : 20;
      for (const [db, group] of groups)
        width = Math.max(width, this.#nativeLeadingWidth(db, group.prop, group.rows, p));
    } else width = this.#nativeLeadingWidth(this.#ctx.db, p, this.#rowItems, p, schema);
    if (width > 0 && own != null) width = own;
    this.#leadingColumns.set(p, width);
    return width;
  }

  #nativeLeadingWidth(
    db: Db,
    p: string,
    rows: readonly { e: Entry }[],
    column: string,
    schema = db.schema(p),
  ): number {
    const uid = schema.type === 'uid';
    if (schema.type === 'checkbox' || (['status', 'priority'].includes(schema.type) && !schema.showLabel))
      return 20;
    if (schema.people) return this.#personColumn(column);
    if (schema.type === 'date') return Math.max(20, this.#dateColumn(column)?.full ?? 20);
    const fonts = this.#fonts();
    if (
      schema.type === 'relation' ||
      (schema.type === 'rollup' && db.rollupTarget(schema)?.type === 'relation')
    ) {
      if (!fonts) return 20;
      let widest = 20;
      for (const { e } of rows) {
        if (schema.type === 'relation' && this.#relationCounts.has(p)) {
          const total = relationTotal(db, e.file, schema);
          if (total !== null) {
            if (total)
              widest = Math.max(widest, Math.ceil(24 + this.#leadingTextWidth(String(total), fonts.pill)));
            continue;
          }
        }
        const links = relationPageRows(db, e.file, schema) ?? [];
        const width = links.reduce(
          (sum, link, i) => sum + REL_CHIP + (i ? 4 : 0) + this.#leadingTextWidth(link.label, fonts.pill),
          0,
        );
        widest = Math.max(widest, Math.ceil(width));
      }
      return widest;
    }
    if (!fonts && !uid) return 20;
    let width = uid ? 0 : 20;
    const seen = new Set<string>();
    const uidKey = uid ? noteKey(p) : null;
    const font = fonts?.text ?? '13px sans-serif';
    for (const { e } of rows) {
      // This view already has the UID schema. Reading each row's number must not rediscover the base's fields.
      const raw = uid ? storedRowNumber(db.frontmatter(e.file), uidKey) : db.raw(e.file, p);
      const text =
        schema.type === 'priority'
          ? parsePriority(raw)
            ? priorityLabel(parsePriority(raw))
            : asList(raw).join(', ')
          : schema.type === 'status'
            ? (statusOption(schema.options, raw)?.name ?? asList(raw).join(', '))
            : schema.type === 'formula'
              ? db.view.computed(e.file, p)
              : schema.type === 'number'
                ? typeof raw === 'number'
                  ? formatNumber(raw, schema.format, undefined, schema.decimals)
                  : asList(raw).join(', ')
                : uid
                  ? typeof raw === 'number' && Number.isSafeInteger(raw)
                    ? schema.prefix
                      ? numberText(schema.prefix, raw)
                      : String(raw)
                    : ''
                  : asList(raw).join(', ');
      if (!text || seen.has(text)) continue;
      seen.add(text);
      const inset = schema.type === 'status' || schema.type === 'priority' ? 28 : 6;
      width = Math.max(width, Math.ceil(this.#leadingTextWidth(text, font)) + inset);
    }
    return Math.min(240, width);
  }

  /** A value of a list row that a click edits: its picker or its field, in place. */
  #editOnClick(v: HTMLElement, e: Entry, p: string, key: string): void {
    const rowDb = this.#db(e.file);
    if (!opensOnClick(rowDb.schema(p).type)) return;
    v.addClass('is-editable');
    if (rowDb.schema(p).type === 'relation') {
      v.setAttrs({ role: 'group', tabindex: '0', 'aria-haspopup': 'dialog' });
      pressByKeys(v);
    }
    v.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (v.hasClass('is-editing')) return;
      // A phone: the whole cell of a checkbox is the checkbox, a finger is wider than the box; a status's word
      // beside its box opens the list of statuses (status-cell.ts, RF-1).
      const check = Platform.isPhone ? v.querySelector<HTMLInputElement>('input.buba-base-check') : null;
      if (check && ev.target !== check) return void check.click();
      this.#editProperty(v, e, p, key);
    });
  }

  #editProperty(anchor: HTMLElement, e: Entry, p: string, key: string): void {
    // A click in a different row also ends pencil mode when reached by keyboard or a synthetic click.
    if (this.#expanded.size && !this.#expanded.has(e.file.path)) this.#endRowEdit();
    void this.#finishActiveTitle?.();
    if (this.#db(e.file).schema(p).type === 'relation') this.#openListRelation(anchor, e, p, key);
    else this.#ctx.editAt(anchor, e.file, p, this.list, key);
  }

  #valueReadOnly(e: Entry, p: string): boolean {
    const db = this.#db(e.file);
    const schema = db.schema(p);
    if (schema.type === 'formula' || schema.type === 'rollup') return false;
    if (milestoneField(schema) === 'project' || milestoneOwnerField(db, e.file, schema)) return true;
    return !opensOnClick(schema.type) || (schema.type !== 'relation' && db.baseLocked());
  }

  /** The same fields the width plan removes, in their visible-property order. */
  #overflowProps(row: HTMLElement, file: TFile): string[] {
    if (row.dataset.stack === 'manual') return this.#props(file, this.#cols).filter((p) => p !== TITLE_PROP);
    const shared = !Platform.isPhone && this.#desktopStack.overflowProps(row);
    const fields =
      (shared && this.#props(file, shared)) ||
      Array.from(
        row.querySelectorAll<HTMLElement>('.is-metadata-hidden[data-prop]:not(.is-leading-empty)'),
        (cell) => cell.dataset.prop!,
      );
    const empty = this.#hiddenEmptyProps(row);
    if (!empty.length) return [...new Set(fields)];
    const included = new Set([...fields, ...empty]);
    return this.#props(file, this.#cols).filter((prop) => included.has(prop));
  }

  #hiddenEmptyProps(row: HTMLElement): string[] {
    if (!row.hasClass('is-expanded')) return [];
    const model = this.#emptyActions.get(row);
    return Array.from(row.querySelectorAll<HTMLElement>('.buba-base-empty-action[data-prop]'))
      .filter((cell) => cell.hasClass('is-no-room') || cell.hasClass('is-metadata-hidden'))
      .map((cell) => cell.dataset.prop!)
      .filter((prop) => !model || this.#emptyEditable(model.e, prop));
  }

  /** Full values, rather than serialized storage, in the shared animated panel. */
  #metadataOverflow(row: HTMLElement, e: Entry, key: string): HTMLElement {
    const button = row.createEl('button', {
      cls: 'buba-base-metadata-overflow',
      attr: {
        'aria-label': t('properties'),
        'aria-haspopup': 'dialog',
        'aria-expanded': 'false',
        type: 'button',
      },
    });
    setIcon(button, 'ellipsis');
    this.#restoreMetadataFocus(row, key);
    button.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.#showMetadata(button, e, key, () => this.#overflowProps(row, e.file));
    });
    return button;
  }

  #keepOverflowFocus(key: string, from: HTMLElement): void {
    const previous = this.#metadataFocus;
    const pending = {
      ...(previous?.key === key ? previous : {}),
      key,
      from,
      empty: from.hasClass('buba-base-empty-overflow'),
      replaced: true,
    };
    this.#metadataFocusOff?.();
    this.#metadataFocus = pending;
    const doc = from.ownerDocument;
    const off = () => {
      doc.removeEventListener('pointerdown', cancel, true);
      doc.removeEventListener('keydown', cancel, true);
      if (this.#metadataFocusOff === off) this.#metadataFocusOff = null;
    };
    const cancel = () => {
      if (this.#metadataFocus === pending) this.#metadataFocus = null;
      off();
    };
    doc.addEventListener('pointerdown', cancel, true);
    doc.addEventListener('keydown', cancel, true);
    this.#metadataFocusOff = off;
  }

  #restoreMetadataFocus(row: HTMLElement, key: string): void {
    const pending = this.#metadataFocus;
    // The phone's overflow button only becomes a target once the new row's values have been fitted.
    if (pending && row.hasClass('mod-phone') && !row.querySelector('.buba-base-phone-fields[data-fit]'))
      return;
    if (pending?.key === key)
      (row.ownerDocument.defaultView ?? window).requestAnimationFrame(() => {
        if (this.#metadataFocus !== pending || !row.isConnected) return;
        this.#metadataFocus = null;
        this.#metadataFocusOff?.();
        const now = row.ownerDocument.activeElement;
        const root = this.scroller.closest<HTMLElement>('.buba-base');
        const nativeFallback =
          (pending.replaced || pending.relation) && !pending.from.isConnected && now === root;
        if (now && now !== row.ownerDocument.body && now !== pending.from && !nativeFallback) return;
        // The old opener can have been replaced by the first update after unpinning. Restore only then, and
        // never take focus back from another control the person has already reached.
        const cell =
          pending.relation &&
          [
            ...row.querySelectorAll<HTMLElement>(
              ':scope > :is(.buba-base-list-props, .buba-base-phone-fields) > [data-prop], :scope > .buba-base-cell[data-prop]',
            ),
          ].find((value) => value.dataset.prop === pending.relation && !value.hasClass('is-metadata-hidden'));
        const link =
          cell &&
          ((cell.hasClass('is-field-icon') &&
            cell.querySelector<HTMLElement>('.buba-base-list-compact-marker')) ||
            relationFocusTarget(cell, pending.from));
        const childCounter = pending.from.hasClass('buba-base-subcount')
          ? row.querySelector<HTMLElement>('.buba-base-subcount')
          : null;
        const target =
          (pending.empty &&
            row.hasClass('is-expanded') &&
            row.hasClass('needs-empty-fallback') &&
            row.querySelector<HTMLElement>('.buba-base-empty-overflow')) ||
          childCounter ||
          link ||
          (row.hasClass('has-metadata-overflow')
            ? row.querySelector<HTMLElement>(
                ':scope > .buba-base-metadata-overflow, :scope > .buba-base-phone-fields > .buba-base-metadata-overflow',
              )
            : this.scroller.closest<HTMLElement>('.buba-base'));
        target?.focus({ preventScroll: true });
      });
  }

  #showMetadata(button: HTMLElement, e: Entry, key: string, read: () => string[], field?: string): void {
    void this.#finishActiveTitle?.();
    this.#metadataPanel?.pop.close(false);
    const pop = new Popover(this.#ctx.app, button, 'buba-base-metadata-panel', 400);
    this.#metadataPanel = { key, pop };
    this.#metadataFocus = null;
    this.#metadataFocusOff?.();
    pop.backTo = button;
    pop.el.setAttrs({ role: 'dialog', 'aria-label': t('properties'), tabindex: '-1' });
    button.setAttr('aria-expanded', 'true');
    this.list.pin(key);
    pop.onClose = () => {
      // Removing a focused input does not reliably dispatch blur. End its inline editor as well as the
      // nested Popovers that the shared panel closes, including their key scopes and pending write.
      for (const input of pop.el.querySelectorAll<HTMLElement>('.is-editing input, .is-editing textarea'))
        input.dispatchEvent(new Event('blur'));
      button.setAttr('aria-expanded', 'false');
      const now = button.ownerDocument.activeElement;
      if (!now || now === button.ownerDocument.body || now === button || pop.el.contains(now))
        this.#metadataFocus = {
          key,
          from: button,
          ...(field ? { relation: field } : {}),
          ...(button.hasClass('buba-base-empty-overflow') ? { empty: true } : {}),
        };
      if (this.#metadataPanel?.pop === pop) {
        this.#metadataPanel = null;
        this.#metadataRefresh = null;
      }
      this.list.unpin(key);
      this.list.invalidate(key);
      if (ownsDateEndBinding(pop.el)) this.#ctx.redraw();
      else this.#ctx.requestUpdate();
    };
    popHeader(pop.el, t('properties'));
    const props = pop.el.createDiv({ cls: 'buba-base-metadata-props' });
    let panelWidth = this.scroller.clientWidth;
    const desktopOverflow = !Platform.isPhone && button.hasClass('buba-base-metadata-overflow');
    const fields = read();
    const refresh = fields.map((p) => this.#overflowValue(props, e, p, key, pop, desktopOverflow));
    this.#metadataRefresh = () => {
      // Phone sheets belong to the pinned row. Keep the fields it offered when opened,
      // even if a wider row can now show them directly. Their values and types still refresh.
      if (Platform.isPhone) {
        for (const draw of refresh) draw();
        return;
      }
      const next = read();
      const width = this.scroller.clientWidth;
      const resized = width !== panelWidth;
      const fieldsChanged = next.length !== fields.length || next.some((p, i) => p !== fields[i]);
      const openerGone = desktopOverflow && (!button.isConnected || !button.offsetWidth);
      if (fieldsChanged || openerGone || (resized && !desktopOverflow)) {
        pop.cancelDraft?.();
        return pop.close();
      }
      panelWidth = width;
      for (const draw of refresh) draw();
      if (resized) pop.repositionWithChildren();
    };
    pop.place(button);
    // Phone popovers already focus the sheet. Tab enters the first field, a tap leaves it unhighlighted.
    if (!Platform.isPhone)
      (pop.el.querySelector<HTMLElement>('[tabindex="0"], input, button') ?? pop.el).focus({
        preventScroll: true,
      });
  }

  /** Uses the page's value renderer and each type's real editor, at its own visible value anchor. */
  #overflowValue(
    parent: HTMLElement,
    e: Entry,
    p: string,
    key: string,
    pop: Popover,
    desktopOverflow: boolean,
  ): () => void {
    const db = this.#db(e.file);
    const schema = db.schema(p);
    const type = schema.type;
    let editing = false;
    const row = parent.createDiv({ cls: 'buba-base-metadata-prop' });
    row.dataset.prop = p;
    row.dataset.type = type;
    const label = row.createDiv({ cls: 'buba-base-metadata-label' });
    const icon = label.createSpan({ cls: 'buba-base-head-icon' });
    if (p === this.#sources?.sourceProp) setIcon(icon, 'database');
    else propIcon(icon, db, p);
    const name = db.displayName(p);
    revealPropertyName(label, label.createSpan({ text: name, attr: { 'aria-label': name } }));
    const value = row.createDiv({ cls: 'buba-base-metadata-value' });
    value.dataset.prop = p;
    if (
      p === this.#subitemsField(e.file) &&
      this.list.element(key)?.querySelector('.buba-base-subitems-button')
    ) {
      const button = value.createEl('button', { cls: 'buba-base-subitems-button', type: 'button' });
      setIcon(
        button.createSpan({ cls: 'buba-base-subitems-icon', attr: { 'aria-hidden': 'true' } }),
        'corner-down-right',
      );
      const count = button.createSpan();
      const drawCount = (): void => {
        const i = this.#index().byKey.get(key);
        const item = i === undefined ? null : this.#items[i];
        if (item?.kind !== 'row' || !item.n?.hasChildren) return pop.close();
        count.setText(t('subitemsCount', { count: item.n.count }));
        button.setAttr('aria-haspopup', 'dialog');
      };
      drawCount();
      button.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.#openSubitems(button, e, key, p, true);
      });
      return drawCount;
    }
    const done = () => {
      editing = false;
      if (pop.isClosed) return;
      draw();
      const strip = pop.backTo?.closest<HTMLElement>('.buba-base-phone-fields');
      if (strip?.isConnected && this.#phonePictureChanges.has(strip)) this.#schedulePhoneFit();
    };
    const open = (anchor: HTMLElement, revealPath?: string): void => {
      if (editing || pop.isClosed) return;
      // The active view owns this formula's .base file.
      if (type === 'formula') return this.#editProperty(anchor, e, p, key);
      editing = true;
      if (type === 'relation') return this.#openListRelation(anchor, e, p, key, revealPath, done);
      // The overflow owns the virtual-row pin. An extra ViewCtx pin would release or redraw the
      // row while the overflow still needs it.
      editValue(
        db,
        anchor,
        e.file,
        p,
        done,
        () => {
          if (!pop.isClosed) draw();
        },
        desktopOverflow || Platform.isPhone ? pop : undefined,
      );
    };
    const draw = (): void => {
      if (db.schema(p).type !== type) {
        pop.cancelDraft?.();
        return pop.close();
      }
      if (editing) return;
      const controls = '[tabindex], input, button, a';
      const focusAt = [...value.querySelectorAll<HTMLElement>(controls)].indexOf(
        value.ownerDocument.activeElement as HTMLElement,
      );
      value.empty();
      if (!this.#viewValue(value, e, p, key, { page: true, full: true }, open, open))
        value.createSpan({ cls: 'buba-base-empty', text: t('empty') });
      // Checkbox values write through their existing control; a locked row must not offer that write.
      for (const check of value.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
        check.disabled = db.baseLocked() || check.disabled;
      if (focusAt >= 0)
        value.querySelectorAll<HTMLElement>(controls)[focusAt]?.focus({ preventScroll: true });
      pop.reposition();
    };
    draw();
    if (this.#valueReadOnly(e, p)) {
      value.addClass('is-readonly');
      return draw;
    }
    if (type === 'checkbox') return draw;
    value.addClass('is-editable');
    value.addEventListener('click', (ev) => {
      ev.stopPropagation();
      open(value);
    });
    const compound =
      type === 'relation' ||
      type === 'url' ||
      type === 'email' ||
      type === 'phone' ||
      (type === 'status' && schema.display === 'checkbox');
    if (compound && !Platform.isPhone) {
      const edit = row.createEl('button', {
        cls: 'buba-base-metadata-edit clickable-icon',
        attr: { type: 'button', 'aria-label': `${t('editProperty')}: ${db.displayName(p)}` },
      });
      setIcon(edit, 'pencil');
      edit.addEventListener('click', (ev) => {
        ev.stopPropagation();
        open(value);
      });
    } else {
      // The phone label replaces the pencil for links and other values with their own controls.
      // Keep those controls outside the edit button and the value focusable on editor dismissal.
      const trigger = compound ? label : value;
      if (compound) value.setAttr('tabindex', '-1');
      if (Platform.isPhone)
        label.addEventListener('click', (ev) => {
          ev.stopPropagation();
          open(value);
        });
      trigger.setAttrs({
        role: 'button',
        tabindex: '0',
        'aria-label': compound ? `${t('editProperty')}: ${db.displayName(p)}` : db.displayName(p),
      });
      trigger.addEventListener('keydown', (ev) => {
        if (ev.target !== trigger || (ev.key !== 'Enter' && ev.key !== ' ')) return;
        ev.preventDefault();
        ev.stopPropagation();
        open(value);
      });
    }
    return draw;
  }

  /** Fonts of the list's values, read from a hidden sample once the list is in the page; `null` before. */
  #fonts(): ListFonts | null {
    if (this.#fontsRead) return this.#fontsRead;
    if (!this.scroller.isConnected) return null;
    const box = this.scroller.createDiv({ cls: 'buba-base-list-props buba-base-list-font-sample' });
    const cell = box.createDiv({ cls: 'buba-base-list-prop' });
    const text = cell.createSpan({ text: 'M' });
    const pill = renderChip(cell.createDiv({ cls: 'buba-base-pills' }), {
      cls: 'buba-base-pill',
      label: 'M',
      labelClass: 'buba-base-pill-text',
    });
    const label = pill.querySelector<HTMLElement>('.buba-base-pill-text')!;
    const check = cell.createEl('input', { type: 'checkbox', cls: 'buba-base-check buba-square-check' });
    const title = box
      .createDiv({ cls: 'buba-base-list-row is-aligned' })
      .createDiv({ cls: 'buba-base-list-title' })
      .createSpan({ cls: 'buba-base-title' })
      .createSpan({ cls: 'buba-base-title-text', text: 'M' });
    const blocked = blockedMark(title.parentElement!, ['M']);
    const fonts: ListFonts = {
      text: canvasFont(text),
      title: canvasFont(title),
      pill: canvasFont(label),
      pillPad: pill.getBoundingClientRect().width - label.getBoundingClientRect().width,
      check: check.getBoundingClientRect().width || 16,
      blocked: titlePartWidth(blocked),
    };
    box.remove();
    if (!fonts.text || !fonts.pill) return null;
    this.#fontsRead = fonts;
    return fonts;
  }

  /**
   * A date column (RJ-2): as wide as the longest date of the rows drawn and as their longest short form, so a date
   * is never cut mid-word; `null` while the list is not in the page.
   */
  #dateColumn(p: string): { full: number; short: number } | null {
    const known = this.#dateColumns.get(p);
    if (known) return known;
    const fonts = this.#fonts();
    if (!fonts) return null;
    const formats = new Map<Db, { prop: string; schema: FieldSchema; format: string }>();
    const seen = new Set<string>();
    let full = 0;
    let short = 0;
    for (const g of this.#groups)
      for (const sub of g.children ?? [g])
        for (const e of sub.entries) {
          const db = this.#db(e.file);
          let field = formats.get(db);
          if (!field) {
            const prop = this.#sources ? this.#sources.prop(e.file, p) : p;
            if (!prop) continue;
            const schema = db.schema(prop);
            const format = JSON.stringify(schema) + dateWordsKey();
            formats.set(db, (field = { prop, schema, format }));
          }
          const { schema: s, format } = field;
          const raw = db.raw(e.file, field.prop);
          if (raw === undefined || raw === null || raw === '') continue;
          // A date with an end is drawn «start → end» (cells.ts): measured whole, the end was cut (live pass 10.11).
          const endRaw = s.end ? db.raw(e.file, `note.${s.end}`) : null;
          const key = JSON.stringify([raw, endRaw ?? null]);
          const at = `${format}\u0001${key}`;
          if (seen.has(at)) continue;
          seen.add(at);
          let widths = this.#dateWidths.get(at);
          if (!widths) {
            const words = endRaw ? `${showDate(s, raw)} → ${showDate(s, endRaw)}` : showDate(s, raw);
            widths = [textWidth(words, fonts.text), textWidth(showShortDate(s, raw), fonts.text)];
            this.#dateWidths.set(at, widths);
          }
          full = Math.max(full, widths[0]);
          short = Math.max(short, widths[1]);
        }
    const out = {
      // No ceiling for a range. A desktop date has the same side insets as its neighbouring glyphs.
      full: Math.ceil(full) + (Platform.isPhone ? 2 : 2 * LIST_GLYPH_INSET),
      short: Math.ceil(short) + (Platform.isPhone ? 2 : 2 * LIST_GLYPH_INSET),
    };
    this.#dateColumns.set(p, out);
    return out;
  }

  /**
   * A relation column (RJ-3): as wide as the longest name its rows lead to first — its icon, the gap and the name —
   * so a project's name is whole; 0 while the list is not in the page.
   */
  #personColumn(p: string): number {
    const known = this.#peopleColumns.get(p);
    if (known !== undefined) return known;
    let most = 1;
    //                                                                                                
    const count = (e: Entry) => {
      const prop = this.#sources ? this.#sources.prop(e.file, p) : p;
      if (prop) most = Math.max(most, asList(this.#db(e.file).raw(e.file, prop)).length);
    };
    // A select holding a list (written by hand or by another tool) is drawn as a stack too: it is counted.
    if (['multi', 'select'].includes(this.#schema(p).type)) {
      for (const { e } of this.#rowItems) count(e);
      for (const g of this.#groups) for (const sub of g.children ?? [g]) sub.entries.forEach(count);
    }
    const fonts = this.#fonts();
    const more = stackPeople(most).more;
    const moreText = more && fonts ? Math.ceil(textWidth(`+${more}`, fonts.pill)) : 0;
    const width = PERSON_WIDTH - PERSON + stackWidth(most, moreText);
    this.#peopleColumns.set(p, width);
    return width;
  }

  /** A date cell keeps its short form beside the field's own: a row short of room shows it instead (`#fit`). */
  #dateForms(v: HTMLElement, e: Entry, p: string): void {
    const full = v.firstElementChild;
    if (!full) return;
    full.addClass('buba-base-date-full');
    const db = this.#db(e.file);
    const raw = db.raw(e.file, p);
    const schema = db.schema(p);
    const short = shortListDate(schema, raw, schema.end && db.raw(e.file, `note.${schema.end}`));
    if (short) {
      const compact = full.cloneNode(false) as HTMLElement;
      compact.classList.replace('buba-base-date-full', 'buba-base-date-short');
      compact.setText(short);
      v.appendChild(compact);
    }
  }

  #summaryRow(g: GroupData): HTMLElement {
    const ctx = this.#ctx;
    const row = createDiv({ cls: 'buba-base-row buba-base-summary' });
    if (!Platform.isPhone) row.createDiv({ cls: 'buba-base-gutter', attr: { 'aria-hidden': 'true' } });
    if (!this.#cols.some((p) => ctx.summaryKey(p))) row.addClass('is-empty');
    this.#cols.forEach((p, i) => {
      const c = row.createDiv({ cls: 'buba-base-cell' });
      c.setCssProps({ '--w': `var(--c${i})` });
      this.#freeze(c, i);
      const key = ctx.summaryKey(p);
      // A note property's calculations are Buba's, by what the column holds, as Notion's (summary.ts); a formula's
      // and a file property's stay Obsidian's.
      const kind = summaryKind(ctx.db, p);
      if (key) {
        const text = kind
          ? summaryText(
              ctx.db,
              p,
              kind,
              key,
              g.entries.map((e) => e.file),
            )
          : formulaSummary(
              ctx.summary(g.entries, p, key),
              key,
              ctx.db.schema(p).format,
              ctx.db.schema(p).decimals,
            );
        const label = kind ? summaryLabel(kind, key) : (SUMMARIES.find((s) => s.key === key)?.label() ?? key);
        c.createSpan({ cls: 'buba-base-summary-label', text: label });
        c.createSpan({ cls: 'buba-base-summary-value', text });
      } else c.createSpan({ cls: 'buba-base-summary-hint', text: t('summaryHint') });
      c.addEventListener('click', (e) => {
        if (ctx.locked()) return;
        const m = new Menu();
        const set = (next: string | null): void => ctx.setSummaryKey(p, next);
        if (kind) fillSummaryMenu(m, kind, key, set);
        else {
          m.addItem((it) =>
            it
              .setTitle(t('summaryNone'))
              .setChecked(!key)
              .onClick(() => set(null)),
          );
          for (const s of SUMMARIES)
            m.addItem((it) =>
              it
                .setTitle(s.label())
                .setChecked(key === s.key)
                .onClick(() => set(s.key)),
            );
        }
        //                                                                                              
        const r = c.getBoundingClientRect();
        if (r.width || r.height) m.showAtPosition({ x: r.left, y: r.bottom + 4, width: r.width });
        else m.showAtMouseEvent(e);
      });
    });
    return row;
  }
}

/** A value drawn as a row of labels — options of a multi-select (not people) or tags: it gives way by stages. */
export function isLabelRow(ctx: ViewCtx, p: string): boolean {
  const s = ctx.db.schema(p);
  return (s.type === 'multi' && s.people !== true) || s.type === 'tags';
}

/*                                                                                               */
export function fitLabelsIn(el: HTMLElement, open: (anchor: HTMLElement) => void): void {
  const box = el.querySelector<HTMLElement>(':scope > .buba-base-pills');
  if (!box) return;
  box.addClass('is-fill');
  setRelationCounter(box, open);
  fitChipRow(box);
}
