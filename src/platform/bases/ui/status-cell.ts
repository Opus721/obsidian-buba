// Status and priority in a cell, on a card and on the row page (stage 4), as Linear draws them: a status is a
// circle — full with two arrows (incoming, Triage), dotted (backlog), empty (to do), half full (in progress),
// full with a check (done), or with a cross (cancelled). A priority is the shared triangle, filled by
//                                                                                                                                                                           
import { Platform, setIcon, type TFile } from 'obsidian';
import type { FieldSchema } from '../../../core/bases/fields.ts';
import {
  byGroup,
  groupLabel,
  groupOf,
  parsePriority,
  PRIORITIES,
  priorityLabel,
  STATUS_GROUPS,
  statusLook,
  statusOption,
  toggledStatus,
  valueGroup,
  type Priority,
  type StatusLook,
} from '../../../core/bases/status.ts';
import { asList, textValues } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { setOptionColor } from './cells.ts';
import type { Db, TransitionKind } from './db.ts';
import { editPropertyRow } from './field-panel.ts';
import { captureValueAnchor } from './value-anchor.ts';
import { showTruncatedMenuText } from '../../ui/menu-row.ts';
import { asStep, historyOf, takeBack, undoNotice, type Change } from './history.ts';
import { focusSearch, pickerKeys, type PickerSearchState, Popover, valuePickerSearch } from './popover.ts';
import { priorityMark as sharedPriorityMark } from '../../ui/priority-mark.ts';
import './status.css';

const SVG_NS = { attr: { viewBox: '0 0 16 16', width: '14', height: '14', 'aria-hidden': 'true' } };

/** Linear's status circle in the current color (`color` of the element). */
export function statusMark(parent: HTMLElement, look: StatusLook, color: string): HTMLElement {
  const box = parent.createSpan({ cls: `buba-base-status-mark is-${look}` });
  setOptionColor(box, color);
  const svg = box.createSvg('svg', SVG_NS);
  if (look === 'done' || look === 'cancelled' || look === 'inbox') {
    svg.createSvg('circle', {
      attr: {
        cx: 8,
        cy: 8,
        r: 6.5,
        class: 'buba-base-status-fill',
      },
    });
    svg.createSvg('path', {
      attr: {
        //                                                                      
        d:
          look === 'done'
            ? 'M5.2 8.3 7.1 10.1 10.8 6.2'
            : look === 'inbox'
              ? 'M5 6.6h5.6M9.2 5.2l1.4 1.4-1.4 1.4M11 9.4H5.4M6.8 8 5.4 9.4l1.4 1.4'
              : 'M5.8 5.8 10.2 10.2M10.2 5.8 5.8 10.2',
        class: 'buba-base-status-tick',
      },
    });
    return box;
  }
  if (look === 'backlog') {
    // Separate, equally spaced dots: a dashed circle leaves a shorter gap at its seam.
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      svg.createSvg('circle', {
        attr: {
          cx: 8 + 6 * Math.cos(angle),
          cy: 8 + 6 * Math.sin(angle),
          r: 0.8,
          class: 'buba-base-status-fill',
        },
      });
    }
    return box;
  }
  svg.createSvg('circle', {
    attr: {
      cx: 8,
      cy: 8,
      r: 6,
      class: 'buba-base-status-ring',
    },
  });
  // In progress: the right half filled, as Linear's "In Progress".
  if (look === 'progress')
    svg.createSvg('path', {
      attr: {
        d: 'M8 4.5A3.5 3.5 0 0 1 8 11.5Z',
        class: 'buba-base-status-fill',
      },
    });
  return box;
}

/* 
                                                                                                                      
                                                                                                
 */
export function priorityMark(parent: HTMLElement, p: Priority | null): HTMLElement {
  return sharedPriorityMark(parent, p, 'buba-base-priority-mark');
}

function statusName(option: ReturnType<typeof statusOption>, raw: unknown): string {
  return option?.name ?? textValues(raw)[0] ?? '';
}

function hasPriorityValue(level: Priority | null, text: unknown): boolean {
  return level !== null || (text !== undefined && text !== null && text !== '');
}

/** A status value: its circle (or checkbox), the label beside it or on hover. `false` — no value to show. */
export function renderStatus(
  db: Db,
  el: HTMLElement,
  file: TFile,
  prop: string,
  s: FieldSchema,
  opts: { page?: boolean } = {},
): boolean {
  return renderStatusValue(el, s, db.raw(file, prop), opts, {
    disabled: () => db.baseLocked(db.store.baseIdOf(file.path) ?? db.baseId),
    name: () => db.displayName(prop),
    toggle: async () => (await markDone(db, file, prop, 'checkbox', el)) === 'done',
  });
}

export function renderStatusValue(
  el: HTMLElement,
  s: FieldSchema,
  raw: unknown,
  opts: { page?: boolean },
  check: { disabled(): boolean; name(): string; toggle(): boolean | Promise<boolean> },
): boolean {
  const option = statusOption(s.options, raw);
  const name = statusName(option, raw);
  const showLabel = s.showLabel || opts.page;
  if (s.display === 'checkbox') {
    const done = option ? groupOf(option) === 'done' : false;
    const toggle = el.createSpan({ cls: 'buba-base-status-toggle' });
    const cb = toggle.createEl('input', { type: 'checkbox', cls: 'buba-base-check buba-base-status-check' });
    toggle.createSpan({ cls: 'buba-square-check buba-base-status-square', attr: { 'aria-hidden': 'true' } });
    cb.checked = done;
    cb.disabled = check.disabled();
    cb.setAttribute('aria-label', name || check.name());
    trackPress(el);
    cb.addEventListener('click', (e) => {
      const at = freshPress(el, e);
      presses.delete(el);
      // Beside the box, or a finger's click that went down in another value (a phone moved it here): not a mark;
      // the click goes on to the cell, which opens the list of statuses. Keys and the code's own click mark.
      if (at ? !onCheck(cb, at) : e.pointerType) return e.preventDefault();
      e.stopPropagation();
    });
    cb.addEventListener('change', () => {
      releaseTapFocus(cb);
      void Promise.resolve(check.toggle()).then((did) => {
        if (!did) cb.checked = done;
      });
    });
    if (name && showLabel) el.createSpan({ cls: 'buba-base-status-label', text: name });
    return true;
  }
  if (!name) return false;
  const box = el.createSpan({ cls: 'buba-base-status', attr: { 'aria-label': name } });
  statusMark(box, statusLook(option), option?.color ?? 'gray');
  if (showLabel) box.createSpan({ cls: 'buba-base-status-label', text: name });
  return true;
}

/* 
                                                                                                                  
                                                                                                                 
                                                                                                                
                                               
 */
export function releaseTapFocus(box: HTMLElement): void {
  if (Platform.isPhone && box.ownerDocument.activeElement === box) box.blur();
}

interface Press {
  x: number;
  y: number;
  touch: boolean;
  /** `timeStamp` of the press. */
  at: number;
}
/** A click this long after its press is another gesture's. */
const PRESS_MS = 1500;
/**
 * Where the last press in a value went down. A phone moves a tap beside the box onto the box (touch adjustment):
 * the click comes at the box, only the press keeps the finger's place — the tap in the gap before the word marked
 * the task done (RF-1).
 */
const presses = new WeakMap<HTMLElement, Press>();
const tracked = new WeakSet<HTMLElement>();

/** Remembers the presses in `el`; a tap round the box, within a finger's reach, marks it as the box does. */
function trackPress(el: HTMLElement): void {
  if (tracked.has(el)) return;
  tracked.add(el);
  el.addEventListener(
    'pointerdown',
    (e) => {
      presses.set(el, { x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch', at: e.timeStamp });
    },
    true,
  );
  // Before the cell's own click, which opens the list.
  el.addEventListener('click', (e) => {
    const cb = el.querySelector<HTMLInputElement>('input.buba-base-status-check');
    if (!cb || cb.disabled || e.target === cb) return;
    const at = freshPress(el, e);
    if (!at || !onCheck(cb, at)) return;
    e.stopImmediatePropagation();
    cb.click();
  });
}

/** The press in `el` that the click `e` ends: none when it went down elsewhere or is another gesture's. */
function freshPress(el: HTMLElement, e: MouseEvent): Press | null {
  const at = presses.get(el);
  return at && e.timeStamp - at.at < PRESS_MS ? at : null;
}

/** A finger is this wide: the box's zone grows to it on a touch screen. */
const FINGER_PX = 44;

/**
 * Whether a press at `at` marks the status checkbox `cb`: the box itself, and on a touch screen the room round it up
 * to a finger's width — but never toward the word beside it: the gap and the word open the list (RF-1).
 */
function onCheck(cb: HTMLElement, at: Press): boolean {
  const r = cb.getBoundingClientRect();
  const padX = at.touch ? Math.max(0, (FINGER_PX - r.width) / 2) : 0;
  const padY = at.touch ? Math.max(0, (FINGER_PX - r.height) / 2) : 0;
  const word = cb.parentElement?.nextElementSibling?.hasClass('buba-base-status-label') ?? false;
  return (
    at.x >= r.left - padX &&
    at.x <= r.right + (word ? 0 : padX) &&
    at.y >= r.top - padY &&
    at.y <= r.bottom + padY
  );
}

export { undoNotice } from './history.ts';

/** `quickNext`: the person chooses the status in its list. */
export const ASK: unique symbol = Symbol('ask');

/**
 * The status a quick flip writes (engine.md E5): the module's `quickTransition` when it has one, else the Bases
 * rule (`toggledStatus`). `ASK` — the module has no obvious one: the status list opens; `null` — nothing to do.
 */
export function quickNext(
  db: Db,
  file: TFile,
  prop: string,
  kind: TransitionKind,
): string | typeof ASK | null {
  const value = db.raw(file, prop);
  const transition = db.hooks.quickTransition;
  if (!transition) return toggledStatus(db.schema(prop), value);
  return transition({ db, file, prop, value }, kind) ?? ASK;
}

/**
 * Done or back to not done, by the checkbox, a swipe or the «Mark done» command, with «Undo» (RF-1: the checkbox
 * marked a task done with no way back but finding it among the done ones); a repeating task gets its own notice
 * from the write. When the module's `quickTransition` names no status, the status list opens at `anchor`. Answers
 * what was done: `'asked'` — the list opened, `'none'` — nothing was written.
 */
export async function markDone(
  db: Db,
  file: TFile,
  prop: string,
  kind: TransitionKind = 'checkbox',
  anchor?: HTMLElement,
): Promise<'done' | 'asked' | 'none'> {
  const field = db.schema(prop);
  const next = quickNext(db, file, prop, kind);
  if (next === ASK) {
    if (!anchor?.isConnected) return 'none';
    openStatusPicker(db, anchor, file, prop, () => {});
    return 'asked';
  }
  if (next === null) return 'none';
  let step: Change[];
  try {
    step = await asStep((s) => db.write(file, prop, next, s), historyOf(db.store));
  } catch {
    return 'none'; // the refusal is told by `Db.write`, the checkbox drawn again from the note
  }
  // A repeating task went back to its default status with the next due date; that write has its own «Undo».
  if (db.raw(file, prop) !== next) return 'done';
  const title = db.title(file) || t('untitled');
  const done = valueGroup(field.options, next) === 'done';
  undoNotice(t(done ? 'swipeDoneNotice' : 'swipeUndoneNotice', { title }), () => takeBack(step));
  return 'done';
}

/** A priority value: its triangle, the label beside it or on hover. `false` — none. */
export function renderPriority(
  db: Db,
  el: HTMLElement,
  file: TFile,
  prop: string,
  s: FieldSchema,
  opts: { card?: boolean; page?: boolean } = {},
): boolean {
  return renderPriorityValue(el, s, db.raw(file, prop), opts);
}

export function renderPriorityValue(
  el: HTMLElement,
  s: FieldSchema,
  raw: unknown,
  opts: { card?: boolean; page?: boolean },
): boolean {
  const p = parsePriority(raw);
  const text = asList(raw)[0];
  if (!hasPriorityValue(p, text)) return false;
  const label = p ? priorityLabel(p) : String(text);
  const box = el.createSpan({ cls: 'buba-base-priority', attr: { 'aria-label': label } });
  priorityMark(box, p);
  if (s.showLabel || opts.page || !p) box.createSpan({ cls: 'buba-base-status-label', text: label });
  return true;
}

/* 
                                                                                                                
                                                                                                    
 */
export function openStatusPicker(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
  resume?: PickerSearchState,
  currentAnchor = captureValueAnchor(db, anchor, file, prop),
): void {
  const option = statusOption(db.schema(prop).options, db.raw(file, prop));
  const current = option?.name ?? null;
  const pop = new Popover(db.app, anchor, 'buba-base-picker buba-base-value-picker', 260);
  pop.onClose = done;
  const input = valuePickerSearch(pop.el, t('findStatus'), (head) => {
    if (!option) return;
    const now = head.createDiv();
    statusMark(now, statusLook(option), option.color);
    now.createSpan({ cls: 'buba-base-pop-label', text: option.name });
    return now;
  });
  input.value = resume?.query ?? '';
  pop.cover(anchor);
  const list = pop.el.createDiv({ cls: 'buba-base-picker-list' });
  const choose = (name: string | null) => {
    pop.close();
    db.put(file, prop, name);
  };
  const render = () => {
    list.empty();
    const q = input.value.trim().toLocaleLowerCase();
    const options = byGroup(db.schema(prop).options);
    for (const g of STATUS_GROUPS) {
      const inGroup = options.filter((o) => groupOf(o) === g && o.name.toLocaleLowerCase().includes(q));
      if (!inGroup.length) continue;
      list.createDiv({ cls: 'buba-base-pop-section', text: groupLabel(g) });
      for (const o of inGroup) {
        const row = list.createDiv({
          cls: 'buba-base-picker-row buba-base-picker-choice buba-base-option-control is-option',
        });
        row.dataset.choice = o.name;
        statusMark(row, statusLook(o), o.color);
        row.createSpan({ cls: 'buba-base-pop-label', text: o.name });
        const check = row.createSpan({ cls: 'buba-base-pop-check' });
        if (o.name === current) setIcon(check, 'check');
        showTruncatedMenuText(row, '.buba-base-pop-label');
        // The chosen one again only closes the list: a status always has a value (RF-5).
        row.addEventListener('click', () => (o.name === current ? pop.close() : choose(o.name)));
      }
    }
    if (!list.childElementCount) list.createDiv({ cls: 'buba-base-pop-hint', text: t('noStatusFound') });
    keys();
  };
  input.addEventListener('input', render);
  // ↑ ↓ over the statuses, Enter takes the highlighted one — the first at first (G02 review F2, R2).
  const keys = pickerKeys(input, list, '.is-option', { scrollResults: true, resume });
  render();
  editPropertyRow(
    db,
    pop,
    anchor,
    prop,
    (next) => openStatusPicker(db, next, file, prop, done, keys.searchState(input), currentAnchor),
    currentAnchor,
  );
  focusSearch(input);
}

/** The priority picker: the four levels and "No priority", as Linear lists them. */
export function openPriorityPicker(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
): void {
  const current = parsePriority(db.raw(file, prop));
  const pop = new Popover(db.app, anchor, 'buba-base-picker', 220);
  pop.onClose = done;
  //                                                                               
  if (current !== null) {
    const now = pop.el
      .createDiv({ cls: 'buba-base-picker-head' })
      .createDiv({ cls: 'buba-base-picker-current mod-priority' });
    priorityMark(now, current);
    now.createSpan({ cls: 'buba-base-pop-label', text: priorityLabel(current) });
  }
  const list = pop.el.createDiv({ cls: 'buba-base-picker-list' });
  pop.cover(anchor);
  for (const p of [null, ...PRIORITIES] as (Priority | null)[]) {
    const row = list.createDiv({ cls: 'buba-base-picker-row buba-base-picker-choice is-option' });
    priorityMark(row, p);
    row.createSpan({ cls: 'buba-base-pop-label', text: priorityLabel(p) });
    if (p === current) setIcon(row.createSpan({ cls: 'buba-base-pop-check' }), 'check');
    row.addEventListener('click', () => {
      pop.close();
      db.put(file, prop, p);
    });
  }
  // No search here: the panel takes the keys — ↑ ↓ over the levels, Enter takes one (G02 review F2, R2).
  pop.el.setAttr('tabindex', '-1');
  pickerKeys(pop.el, list, '.is-option')();
  focusSearch(pop.el);
}
