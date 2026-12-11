// A floating panel in the style of Obsidian's menus: opens at an element, closes on a click outside or Esc.
// Panels stack: a click inside the top one keeps the ones below. Esc closes only the top panel through its own
// keymap scope over the row page window (a plain listener would let the window close first).
// On a phone the panel is a sheet from the bottom over a dimmed screen, as Obsidian's own menus there (stage 7):
// full width, above the keyboard, rows tall enough for a finger. The dim outlives the last sheet for a moment,
// so the tap that closed it does not land on what lies under it. A swipe down closes a sheet, as Obsidian's own
// (G31): from its grabber or anywhere on it while its content is at the top.
import {
  Platform,
  PopoverSuggest,
  Scope,
  setIcon,
  type App,
  type EventRef,
  type WorkspaceLeaf,
} from 'obsidian';
import '../../ui/section-title.css';
import './popover.css';
import { t } from '../../../core/i18n/dict/platform.ts';
import { setActionIcon, type ActionIcon } from '../../ui/cross-icon.ts';
import { rule } from '../../ui/rule.ts';
import { isA } from '../../dom.ts';
import {
  clearTruncatedMenuText,
  refreshTruncatedMenuText,
  showTruncatedMenuText,
} from '../../ui/menu-row.ts';
import { swipeSheetAway } from '../../ui/sheet.ts';

const stack: Popover[] = [];
/** The base dim moves with the active native modal. Inside it each additional sheet has its own dim. */
let cover: HTMLElement | null = null;
/** The dim leaves with the sheet. Event suppression, not its lifetime, owns the closing tap. */
const LEAVE_MS = 180;
/** A host can keep a keyboard open, or a zoomed viewport inset, even after the previous field blurred. */
const KEYBOARD_HANDOFF_MS = 450;
const fieldPress = new WeakMap<Document, number>();

interface SheetLayoutViewport {
  width: number;
  expandedHeight: number;
  resized: boolean;
}

function typing(doc: Document): boolean {
  const field = doc.activeElement;
  return (
    isA(field, HTMLElement) &&
    (field.isContentEditable ||
      isA(field, HTMLTextAreaElement) ||
      (isA(field, HTMLInputElement) && !field.matches('[type="checkbox"], [type="radio"], [type="button"]')))
  );
}

/** The existing press listener for each base window runs before native blur. No field, value or row is kept.
 * A subsequent press, even outside the base, supersedes that gesture. */
export function noteSheetPress(doc: Document): void {
  if (typing(doc)) fieldPress.set(doc, performance.now());
  else fieldPress.delete(doc);
}

/** The previous field can already have blurred by click time, while both keyboard reports are still old.
 * Take focus and install the dim immediately. Start the entrance only once the sheet is at its resting edge.
 * Native CSS changes need not emit a viewport event, so sample the actual edge during this handoff only. */
function waitForKeyboard(el: HTMLElement): () => void {
  const doc = el.ownerDocument;
  const win = doc.defaultView ?? window;
  const press = fieldPress.get(doc);
  fieldPress.delete(doc);
  if (!typing(doc) && (press === undefined || performance.now() - press > KEYBOARD_HANDOFF_MS))
    return () => {};
  const covered = () => {
    const style = win.getComputedStyle(el);
    // A pinched viewport may stay inset permanently after the keyboard has left.
    return (
      parseFloat(
        (win.visualViewport?.scale ?? 1) > 1 ? style.getPropertyValue('--keyboard-height') : style.bottom,
      ) > 1
    );
  };
  if (!covered()) return () => {};
  el.addClass('is-waiting-keyboard');
  let frame = 0;
  const stop = () => {
    win.cancelAnimationFrame(frame);
    win.clearTimeout(timer);
    win.removeEventListener('keyboardDidShow', shown);
    el.removeEventListener('input', show);
  };
  const show = () => {
    stop();
    el.removeClass('is-waiting-keyboard');
  };
  const shown = () => {
    // Autofocus in a nested editor can precede the old keyboard's dismissal. Wait for the host to confirm
    // the new keyboard, or actual input, rather than revealing the sheet on that focus change alone.
    const field = el.ownerDocument.activeElement;
    if (field !== el && el.contains(field)) show();
  };
  const check = () => {
    if (covered()) frame = win.requestAnimationFrame(check);
    else show();
  };
  const timer = win.setTimeout(show, KEYBOARD_HANDOFF_MS);
  win.addEventListener('keyboardDidShow', shown);
  el.addEventListener('input', show);
  frame = win.requestAnimationFrame(check);
  return stop;
}

function motion(win: Window): boolean {
  return win.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;
}

function makeCover(host: HTMLElement): HTMLElement {
  const dim = host.createDiv({ cls: 'buba-base-pop-cover' });
  // Assistive activation may arrive without a pointerdown. A departing dim never dismisses another level.
  dim.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!dim.hasClass('is-closing') && dim.isConnected) stack.at(-1)?.close();
  });
  return dim;
}

function showCover(host: HTMLElement): HTMLElement {
  cover ??= makeCover(host);
  if (cover.parentElement !== host) {
    const first = stack.find((pop) => pop.el.parentElement === host);
    host.insertBefore(cover, first?.el ?? null);
  }
  cover.removeClass('is-closing');
  cover.setCssProps({ '--buba-base-sheet-fade': '' });
  return cover;
}

function hideCover(el: HTMLElement | null): void {
  if (!el) return;
  el.addClass('is-closing');
  window.setTimeout(
    () => {
      if (!el.hasClass('is-closing')) return;
      el.remove();
      if (cover === el) cover = null;
    },
    motion(el.ownerDocument.defaultView ?? window) ? LEAVE_MS : 0,
  );
}

/** Obsidian appends each modal above the previous layer. Its controls and backdrop handle their own events. */
function hostOwnsEvent(target: EventTarget | null, top: Popover): boolean {
  if (!isA(target, Element)) return false;
  if (
    target.closest(
      '.menu, .modal-container.buba-color-picker-host, .modal-container.buba-section-confirm-host',
    )
  )
    return true;
  const modal = Platform.isPhone && target.closest('.modal-container');
  if (!modal || modal.contains(top.el) || !modal.parentElement) return false;
  const siblings = Array.from(modal.parentElement.children);
  const panel = siblings.findIndex((el) => el.contains(top.el));
  return panel >= 0 && panel < siblings.indexOf(modal);
}

function onPointerDown(e: PointerEvent): void {
  const target = e.target as Node;
  const top = stack.at(-1);
  if (!top || hostOwnsEvent(target, top)) return;
  let keep = -1;
  stack.forEach((p, i) => {
    if (p.el.contains(target)) keep = i;
  });
  const closing = stack.length - 1 - keep;
  if (Platform.isPhone) {
    if (closing) top.close();
  } else {
    for (let i = stack.length - 1; i > keep; i--) stack[i]!.close();
  }
  // A press outside every panel only closes them, as in Notion: its click does not open the field or the button
  // under it. A dim alone cannot do this: a tap may already target a field when the sheet is removed, or when
  // the host's own pointer handler runs. Stop this press too, before a field's pointerdown can take focus.
  if (closing > 0 && (keep === -1 || Platform.isPhone) && e.button === 0) {
    e.preventDefault();
    e.stopImmediatePropagation();
    swallowClick(target.ownerDocument);
  }
}

/** The click that ends the press which closed the panels goes nowhere; a press with no click (a drag) lets it go. */
export function swallowClick(doc: Document | null, editor?: HTMLElement): void {
  const win = doc?.defaultView;
  if (!win) return;
  const stop = (e: Event): void => {
    e.preventDefault();
    e.stopImmediatePropagation();
    // On a tap the compatibility mousedown would transfer focus before click. A drag produces
    // neither event. Hosts that skip the mouse event still commit once through the same blur.
    if (editor && doc?.activeElement === editor) editor.blur();
    if (e.type === 'click') done();
  };
  const done = (): void => {
    if (editor) {
      win.removeEventListener('mousedown', stop, true);
      win.removeEventListener('pointercancel', done, true);
    }
    win.removeEventListener('click', stop, true);
    win.removeEventListener('pointerdown', done, true);
    win.clearTimeout(timer);
  };
  // The next press starts anew; a click that never came is not waited for long.
  const timer = win.setTimeout(done, 1500);
  if (editor) {
    win.addEventListener('mousedown', stop, true);
    win.addEventListener('pointercancel', done, true);
  }
  win.addEventListener('click', stop, true);
  // Called from document capture, after the current press has passed window capture.
  win.addEventListener('pointerdown', done, true);
}

function onKey(e: KeyboardEvent): void {
  // A native modal can close at window capture, detaching the original target before this listener runs.
  if (e.defaultPrevented || !stack.length) return;
  const doc = isA(e.target, Node) ? e.target.ownerDocument : activeDocument;
  const top = [...stack].reverse().find((pop) => pop.el.ownerDocument === doc);
  if (!top || hostOwnsEvent(e.target, top) || composingInPhoneMetadata(e)) return;
  if (e.key === 'Tab' && top.el.hasClass('mod-sheet')) {
    top.tab(e);
    return;
  }
  if (e.key !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  top.escape();
}

/** The phone keyboard's candidate chooser owns Enter, Escape and Tab during inline composition. */
export function composingInPhoneMetadata(event?: KeyboardEvent): boolean {
  return (
    !!event?.isComposing &&
    Platform.isPhone &&
    isA(event.target, HTMLElement) &&
    !!event.target.closest('.buba-base-metadata-panel .is-editing, .buba-base-pin-preview .is-editing')
  );
}

/** Reposition an open stack at most once per frame, from its outer anchors to its nested anchors. */
function followGeometry(doc: Document, win: Window): () => void {
  let frame: number | null = null;
  const pending = new Set<Popover>();
  const onGeometry = (event: Event): void => {
    for (const pop of stack) {
      if (pop.el.ownerDocument !== doc) continue;
      if (
        event.type === 'resize' ||
        pop.followsScroll(event.target) ||
        [...pending].some((parent) => pop.followsScroll(parent.el))
      )
        pending.add(pop);
    }
    if (pending.size && frame === null) {
      frame = win.requestAnimationFrame(() => {
        frame = null;
        for (const pop of stack) if (pending.has(pop)) pop.reposition();
        pending.clear();
      });
    }
  };
  doc.addEventListener('scroll', onGeometry, true);
  win.addEventListener('resize', onGeometry);
  return () => {
    doc.removeEventListener('scroll', onGeometry, true);
    win.removeEventListener('resize', onGeometry);
    if (frame !== null) win.cancelAnimationFrame(frame);
    pending.clear();
  };
}

/* 
                                                                                                                  
                                                                                           
 */
const listening = new Map<Document, (() => void) | null>();

function listen(doc: Document): void {
  if (listening.has(doc)) return;
  const win = doc.defaultView;
  listening.set(doc, !Platform.isPhone && win ? followGeometry(doc, win) : null);
  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('keydown', onKey, true);
}

function unlisten(doc: Document): void {
  if (!listening.has(doc) || stack.some((p) => p.el.ownerDocument === doc)) return;
  listening.get(doc)?.();
  listening.delete(doc);
  doc.removeEventListener('pointerdown', onPointerDown, true);
  doc.removeEventListener('keydown', onKey, true);
}

/**
 * A step of Obsidian's «Back» stack for a sheet (R7-1): Android «Back» closes the top sheet only, as it closes
 * Obsidian's own menu, instead of turning the tab to the page before. Obsidian keeps what «Back» closes (menus,
 * modals, suggestions) in a stack of its own that only its classes join; an empty suggestion with its box
 * hidden is the public one that joins it and shows nothing.
 */
export class BackStep extends PopoverSuggest<never> {
  readonly #onBack: () => void;

  constructor(app: App, onBack: () => void) {
    super(app);
    this.#onBack = onBack;
    (this as unknown as { suggestEl?: HTMLElement }).suggestEl?.addClass('buba-base-back-step');
  }

  onHistoryBack(): void {
    this.#onBack();
  }

  renderSuggestion(): void {}

  selectSuggestion(): void {}
}

export class Popover {
  readonly el: HTMLElement;
  onClose?: () => void;
  /** While an inline editor owns the first Escape, it can discard its draft without closing the panel. */
  cancelDraft?: () => void;
  /**
   * Where the focus goes back when the panel closes, if set: the button that opened it, including a toolbar
   * shortcut. Esc returns to it as in an Obsidian menu.
   */
  backTo: HTMLElement | null = null;
  #closed = false;
  readonly scope: Scope;
  #rect: DOMRect | null = null;
  #anchor: HTMLElement | DOMRect;
  #keep: boolean | 'anchor-side' = false;
  #above = false;
  /** Unclamped corner, so shrinking the window does not lose the anchor when it widens again. */
  #preferred: { left: number; top: number } | null = null;
  #placed: { left: number; top: number } | null = null;
  #firstFrame: number | null = null;
  #viewportOff: (() => void) | null = null;
  #layoutViewport?: SheetLayoutViewport;
  readonly #app: App;
  readonly #parent: Popover | null;
  readonly #dim: HTMLElement | null;
  #fileRef: EventRef | null = null;
  #back: BackStep | null = null;
  /** Where the focus was when the panel opened, and the view around the anchor: the focus goes back there. */
  readonly #opener: Element | null;
  /** The opener showed its keyboard ring when the panel opened: it was reached by keys, and gets the ring back. */
  readonly #openerRing: boolean;
  readonly #view: HTMLElement | null;

  constructor(app: App, anchor: HTMLElement | DOMRect, cls = '', width?: number, owner?: HTMLElement | null) {
    this.#app = app;
    this.#anchor = anchor;
    this.#parent = isA(anchor, HTMLElement)
      ? ([...stack].reverse().find((pop) => pop.el.contains(anchor)) ?? null)
      : null;
    this.#opener = activeDocument.activeElement;
    this.#openerRing = this.#opener?.matches(':focus-visible') ?? false;
    //                                                                                                             
    //                                                                                                             
    //                                                                                  
    this.#view = isA(anchor, HTMLElement)
      ? (anchor.closest<HTMLElement>('.buba-base') ??
        (anchor.closest('.buba-base-header, .bases-header')
          ? (
              anchor.closest('.internal-embed') ?? anchor.closest('.workspace-leaf-content')
            )?.querySelector<HTMLElement>('.buba-base')
          : null) ??
        null)
      : null;
    // Inside the row page window the panel goes into the window: otherwise the window takes focus back. Else into
    // the window of the anchor: a base open in a window of its own has its panels there.
    const doc = isA(anchor, HTMLElement) ? anchor.ownerDocument : activeDocument;
    const host =
      (isA(anchor, HTMLElement) ? anchor.closest<HTMLElement>('.modal-container') : null) ?? doc.body;
    // Sibling order is the painting and hit-testing order, including in a native modal. The dim is
    // outside the scrolling sheet and stays put when its contents or the keyboard change size.
    this.#dim = Platform.isPhone
      ? stack.some((p) => p.el.parentElement === host)
        ? makeCover(host)
        : showCover(host)
      : null;
    this.el = host.createDiv({ cls: `buba-base-pop ${cls}`.trim() });
    this.el.toggleClass('mod-sheet', Platform.isPhone);
    if (this.#dim) {
      swipeToClose(this, this.#dim);
      this.#viewportOff = this.#followViewport();
    }
    if (width) this.el.setCssProps({ '--buba-base-pop-width': `${width}px` });
    listen(doc);
    stack.push(this);
    if (Platform.isMobile) {
      this.#back = new BackStep(app, () => this.close());
      this.#back.open();
    }
    this.scope = new Scope(app.scope);
    this.scope.register([], 'Escape', (event) => {
      if (composingInPhoneMetadata(event)) return;
      this.escape();
      return false;
    });
    app.keymap.pushScope(this.scope);
    this.#followTab(anchor, owner);
    // Placed at once and again after the first frame (its size is known then): a panel is never drawn at the
    // top-left corner, where an unplaced fixed box would stand.
    this.place(anchor);
    if (Platform.isPhone) {
      // Taking focus on the sheet itself confines the hardware keyboard without summoning the soft keyboard.
      this.el.tabIndex = -1;
      this.el.focus({ preventScroll: true });
      const below = stack.at(-2);
      if (below) below.el.inert = true;
    }
    if (!Platform.isPhone)
      this.#firstFrame = (doc.defaultView ?? window).requestAnimationFrame(() => {
        this.#firstFrame = null;
        this.reposition();
      });
  }

  escape(): void {
    if (this.cancelDraft && !Platform.isPhone) this.cancelDraft();
    else this.close();
  }

  /** The panel lies over its anchor, not under it (`cover`). */
  #over = false;
  /** What it lies over, when that is not the anchor it was opened at (a picker it replaced). */
  #overAt: HTMLElement | DOMRect | null = null;

  /* 
                                                                                                                   
                                                                                                                
                                                                                                                   
                                                                                                                
   */
  cover(anchor: HTMLElement | DOMRect): this {
    this.#over = true;
    this.#overAt = anchor;
    this.el.addClass('is-over');
    this.place(anchor);
    return this;
  }

  /* 
                                                                                                                  
                                                                                                               
                                                                                                          
   */
  place(anchor: HTMLElement | DOMRect, keep: boolean | 'anchor-side' = false): void {
    this.#anchor = this.#overAt ?? anchor;
    // Entering an in-place page freezes the corner the person actually saw. The ideal unbounded corner may
    // still be below the viewport when neither side had enough room for the initial long picker.
    if (keep && !this.#keep && this.#placed) this.#preferred = { ...this.#placed };
    this.#keep = keep;
    this.reposition();
  }

  followsScroll(target: EventTarget | null): boolean {
    return (
      isA(this.#anchor, HTMLElement) &&
      isA(target, Node) &&
      target !== this.el &&
      target.contains(this.#anchor)
    );
  }

  /** A split-pane resize moves anchors inside their parent without a window resize or scroll event. */
  repositionWithChildren(): void {
    this.reposition();
    for (const child of stack) if (child.#parent === this) child.repositionWithChildren();
  }

  reposition(): void {
    // A sheet stands at the bottom by its style, wherever it was opened.
    if (this.#closed || Platform.isPhone) return;
    const anchor = this.#anchor;
    // If the view removed or hid the anchor, keep its last coordinates but still clamp to the window.
    const gone = isA(anchor, HTMLElement) && !anchor.isConnected;
    const win = this.el.ownerDocument.defaultView ?? window;
    const r =
      (gone
        ? this.#rect
        : isA(anchor, HTMLElement)
          ? this.#over
            ? valueBox(anchor)
            : anchor.getBoundingClientRect()
          : anchor) ?? new DOMRect(win.innerWidth / 2 - 150, win.innerHeight / 3, 0, 0);
    const last = this.#rect;
    const at = isA(anchor, HTMLElement) && !r.width && !r.height && last ? last : r;
    this.#rect = at;
    const w = this.el.offsetWidth;
    const h = this.el.offsetHeight;
    const vw = win.innerWidth;
    const vh = win.innerHeight;
    let left = at.left;
    let top = this.#over ? at.top : at.bottom + 4;
    if (this.#keep && this.#preferred && last) {
      left = this.#preferred.left + at.left - last.left;
      top =
        this.#keep === 'anchor-side' && this.#above
          ? at.top - h - 4
          : this.#preferred.top + at.top - last.top;
    } else {
      this.#above = !this.#over && top + h > vh - 8 && at.top - h - 4 >= 8;
      if (this.#above) top = at.top - h - 4;
    }
    this.#preferred = { left, top };
    top = Math.max(8, Math.min(top, vh - h - 8));
    left = Math.max(8, Math.min(left, vw - w - 8));
    this.#placed = { left, top };
    this.el.setCssProps({ '--buba-base-pop-left': `${left}px`, '--buba-base-pop-top': `${top}px` });
  }

  /**
   * The panel belongs to the file its tab shows: when that tab turns to another file, or its view is drawn anew
   * without the anchor, the panel closes instead of floating over the other file (review 6, T11).
   */
  #followTab(anchor: HTMLElement | DOMRect, owner?: HTMLElement | null): void {
    if (!isA(anchor, HTMLElement)) return;
    let leaf: WorkspaceLeaf | null = null;
    this.#app.workspace.iterateAllLeaves((l) => {
      if (!leaf && l.view.containerEl.contains(anchor)) leaf = l;
    });
    const fileOf = (l: WorkspaceLeaf | null) =>
      (l?.view as { file?: { path: string } | null } | undefined)?.file?.path ?? null;
    const shown = fileOf(leaf);
    const row = owner?.dataset.rowPath;
    const activeAtOpen = !!leaf && leaf === this.#app.workspace.activeLeaf;
    this.#fileRef = this.#app.workspace.on('file-open', () => {
      // A phone date sheet belongs to the row page or base that opened it. A metadata refresh may
      // replace its cell while WebKit is presenting the native clock, without leaving that owner.
      const activeLeaf = this.#app.workspace.activeLeaf;
      if (
        !(owner ?? anchor).isConnected ||
        owner?.dataset.rowPath !== row ||
        (leaf && fileOf(leaf) !== shown) ||
        (owner && activeAtOpen && activeLeaf && activeLeaf !== leaf)
      )
        this.close();
    });
  }

  /** Keep search and one result reachable above the bottom safe area after the sheet shrinks. */
  #showValueResults(): void {
    const input = this.el.querySelector('.buba-base-picker-input');
    const list = this.el.querySelector('.buba-base-picker-list');
    const first = list?.querySelector('.is-option, .buba-base-pop-row') ?? list?.firstElementChild;
    if (!input || !list || !first) return;
    const box = this.el.getBoundingClientRect();
    const style = (this.el.ownerDocument.defaultView ?? window).getComputedStyle(this.el);
    const top = box.top + parseFloat(style.paddingTop);
    const bottom = box.bottom - parseFloat(style.paddingBottom) - (parseFloat(style.borderBottomWidth) || 0);
    const results = list.getBoundingClientRect();
    const row = first.getBoundingClientRect();
    // Status groups have a caption before the first option. A list already scrolled needs one row of space.
    const resultBottom = Math.min(results.bottom, Math.max(row.bottom, results.top + row.height));
    const delta = Math.min(resultBottom - bottom, input.getBoundingClientRect().top - top);
    if (delta > 0) this.el.scrollTop += delta;
  }

  /** CSS combines the raw viewport with Obsidian's native keyboard overlap using max, not sum. */
  #followViewport(): () => void {
    const doc = this.el.ownerDocument;
    const win = doc.defaultView ?? window;
    const viewport = win.visualViewport;
    // Reframe only after a resize; scrolling to the title or the footer stays under the user's control.
    const resize = win.ResizeObserver
      ? new win.ResizeObserver(() => {
          if (this.#closed || this.el.inert) return;
          const field = this.el.ownerDocument.activeElement;
          if (isA(field, HTMLElement) && this.el.contains(field)) this.#reveal(field);
          if (this.el.hasClass('buba-base-value-picker')) this.#showValueResults();
        })
      : null;
    resize?.observe(this.el);
    // A second sheet may open while the first is already above the keyboard. Share its known full extent.
    const previous = stack.find((pop) => pop.el.ownerDocument === doc && pop.#layoutViewport);
    const layout = (this.#layoutViewport = (previous && previous.#layoutViewport) ?? {
      width: win.innerWidth,
      expandedHeight: win.innerHeight,
      resized: false,
    });
    const update = () => {
      const { innerWidth: width, innerHeight: height } = win;
      const native = parseFloat(win.getComputedStyle(this.el).getPropertyValue?.('--keyboard-height')) || 0;
      // Obsidian can report keyboard height after the layout shrinks, or clear it before the layout expands.
      // Keep the known full height through both transitions, even when focus moves between sheets.
      if (
        width !== layout.width ||
        height >= layout.expandedHeight ||
        (!native && !layout.resized && !typing(doc))
      ) {
        layout.width = width;
        layout.expandedHeight = height;
      }
      const resized = layout.expandedHeight - height;
      layout.resized = resized > 0;
      this.el.setCssProps({
        '--buba-base-sheet-resized': `${resized}px`,
        '--buba-base-sheet-layout': `${height}px`,
        '--buba-base-sheet-viewport': `${viewport?.height ?? height}px`,
        '--buba-base-sheet-viewport-top': `${viewport?.offsetTop ?? 0}px`,
        '--buba-base-sheet-viewport-bottom': `${Math.max(0, height - (viewport?.height ?? height) - (viewport?.offsetTop ?? 0))}px`,
      });
    };
    update();
    const cancelHandoff = waitForKeyboard(this.el);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    win.addEventListener('resize', update);
    win.addEventListener('keyboardDidShow', update);
    win.addEventListener('keyboardDidHide', update);
    return () => {
      cancelHandoff();
      resize?.disconnect();
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      win.removeEventListener('resize', update);
      win.removeEventListener('keyboardDidShow', update);
      win.removeEventListener('keyboardDidHide', update);
    };
  }

  /** Tab stays in the upper sheet. The candidate list is live: a settings page may have just redrawn it. */
  tab(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    const all = [
      ...this.el.querySelectorAll<HTMLElement>(
        'button, input, textarea, select, a[href], [tabindex], [contenteditable="true"]',
      ),
    ].filter((el) => {
      if (
        (el as HTMLButtonElement).disabled ||
        el.matches('[disabled], [aria-disabled="true"], [type="hidden"]')
      )
        return false;
      if (Number(el.getAttribute('tabindex') ?? 0) < 0) return false;
      for (let at: HTMLElement | null = el; at; at = at.parentElement) {
        if (at.hidden || at.inert) return false;
        if (at === this.el) break;
      }
      const style = (el.ownerDocument.defaultView ?? window).getComputedStyle(el);
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        (!el.getClientRects || el.getClientRects().length > 0)
      );
    });
    const at = all.indexOf(this.el.ownerDocument.activeElement as HTMLElement);
    const next = event.shiftKey ? (at <= 0 ? all.length - 1 : at - 1) : (at + 1) % all.length;
    const target = all[next] ?? this.el;
    target.focus({ preventScroll: true });
    this.#reveal(target);
  }

  /** Reveal keyboard focus through the sheet's own scroll containers, never through the page underneath it. */
  #reveal(target: HTMLElement): void {
    if (target === this.el) return;
    const win = this.el.ownerDocument.defaultView ?? window;
    for (let scroller = target.parentElement; scroller; scroller = scroller.parentElement) {
      const style = win.getComputedStyle(scroller);
      if (scroller === this.el || /auto|scroll/.test(style.overflowY)) {
        const box = scroller.getBoundingClientRect();
        const top = box.top + (parseFloat(style.paddingTop) || 0);
        const bottom =
          box.bottom - (parseFloat(style.paddingBottom) || 0) - (parseFloat(style.borderBottomWidth) || 0);
        const rect = target.getBoundingClientRect();
        if (bottom > top) {
          if (rect.top < top) scroller.scrollTop += rect.top - top;
          else if (rect.bottom > bottom) scroller.scrollTop += Math.min(rect.top - top, rect.bottom - bottom);
        }
      }
      if (scroller === this.el) break;
    }
  }

  close(animate = true): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const child of [...stack].reverse()) if (child.#parent === this) child.close(animate);
    if (this.#firstFrame !== null)
      (this.el.ownerDocument.defaultView ?? window).cancelAnimationFrame(this.#firstFrame);
    if (this.#fileRef) this.#app.workspace.offref(this.#fileRef);
    this.#viewportOff?.();
    this.#app.keymap.popScope(this.scope);
    this.#back?.close();
    clearTruncatedMenuText(this.el.ownerDocument);
    // Release logic immediately; leave only the inert visual for the exit. Reduced motion and hosts without
    // animation support remove at once. A gesture already slid the sheet away, so it has no second exit.
    const win = this.el.ownerDocument.defaultView ?? window;
    if (animate && !this.el.hasClass('is-waiting-keyboard') && motion(win)) {
      this.el.addClass('is-closing');
      this.el.inert = true;
      this.el.setAttr('aria-hidden', 'true');
      win.setTimeout(() => this.el.remove(), LEAVE_MS);
    } else this.el.remove();
    const i = stack.indexOf(this);
    if (i >= 0) stack.splice(i, 1);
    unlisten(this.el.ownerDocument);
    if (this.#dim && this.#dim !== cover) hideCover(this.#dim);
    const upper = stack.at(-1);
    if (!upper) hideCover(cover);
    else if (this.#dim) {
      upper.el.inert = false;
      const host = upper.el.parentElement;
      if (host && cover?.parentElement !== host) showCover(host);
    }
    this.onClose?.();
    this.#giveFocusBack();
    // A live redraw may have removed the original button. Keep keyboard navigation inside the exposed sheet.
    if (this.#dim && upper && upper === stack.at(-1) && !upper.isClosed) {
      const doc = upper.el.doc;
      if (!doc.activeElement || doc.activeElement === doc.body || this.el.contains(doc.activeElement))
        upper.el.focus({ preventScroll: true });
    }
  }

  /**
   * As Obsidian's own modals and menus do: the focus the panel took (its search field) goes back where it was,
   * or to the view the panel was opened from, so the view's keys (Ctrl+Z, Ctrl+A) go on working without a click.
   * A focus the person moved elsewhere (a click on another field) stays there.
   *
   * A button opened with the mouse gets its focus back without the keyboard ring (acceptance 31.10, S4-8): Esc is
   * a key, and Chromium would ring the button as if it were reached by Tab. The ring comes back with the next key.
   */
  #giveFocusBack(): void {
    const now = activeDocument.activeElement;
    const quiet = isA(this.#opener, HTMLElement) && !this.#openerRing ? this.#opener : null;
    // A panel without a field leaves the focus on its button: the Esc that closes it would ring the button. A button
    // of the header gives it on to the view (below).
    const back = this.backTo?.isConnected ? this.backTo : null;
    // The focus still in the panel (now gone) or on the button itself goes to the button.
    if (back && (!now || now === activeDocument.body || now === back || this.el.contains(now))) {
      if (back === quiet || !this.#openerRing) quietFocus(back);
      back.focus({ preventScroll: true });
      return;
    }
    const header = !!this.#view && now === this.#opener && !this.#view.contains(now);
    if (now && now !== activeDocument.body && !this.el.contains(now) && !header) {
      if (now === quiet) quietFocus(quiet);
      return;
    }
    //                                                                                                          
    //                                                                                                               
    const opener = isA(this.#opener, HTMLElement) && this.#opener.isConnected ? this.#opener : null;
    const to = opener && (!this.#view || this.#view.contains(opener)) ? opener : this.#view;
    if (!to?.isConnected || to === activeDocument.body) return;
    if (to === quiet) quietFocus(to);
    to.focus({ preventScroll: true });
  }

  get isClosed(): boolean {
    return this.#closed;
  }
}

/* 
                                                                                                                    
                                                                                                                    
                                                                                                                   
                                   
 */
function valueBox(anchor: HTMLElement): DOMRect {
  const box = anchor.getBoundingClientRect();
  let left = Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  // A box as wide as the place (the pills' row stretched across it) is looked into: its children are the value.
  const look = (el: Element, depth: number): void => {
    for (const child of el.children) {
      const r = child.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const wide = r.width > box.width * 0.9;
      if (depth < 3 && child.childElementCount && wide) {
        look(child, depth + 1);
        continue;
      }
      // A line of text as wide as the place, aligned right (a date): its letters, not its box.
      if (wide && !child.childElementCount && child.textContent) {
        const range = anchor.doc.createRange();
        range.selectNodeContents(child);
        const t = range.getBoundingClientRect();
        if (t.width) {
          left = Math.min(left, t.left);
          top = Math.min(top, t.top);
          bottom = Math.max(bottom, t.bottom);
          continue;
        }
      }
      left = Math.min(left, r.left);
      top = Math.min(top, r.top);
      bottom = Math.max(bottom, r.bottom);
    }
  };
  look(anchor, 0);
  // A few pixels in is the place's own padding: the panel keeps the place's edge.
  if (!Number.isFinite(left) || left - box.left < VALUE_INSET) return box;
  return new DOMRect(
    left,
    Math.min(top, box.top),
    box.right - left,
    Math.max(bottom, box.bottom) - Math.min(top, box.top),
  );
}
/** How far in a value must start before the panel follows it rather than its place, px. */
const VALUE_INSET = 24;

/* 
                                                                                                           
                                        
 */
function swipeToClose(pop: Popover, dim: HTMLElement): void {
  let paused: Animation[] = [];
  let resumeTimer = 0;
  const win = pop.el.win;
  const release = (swiping: boolean): void => {
    win.clearTimeout(resumeTimer);
    for (const animation of paused) {
      if (swiping) animation.finish();
      else if (animation.playState === 'paused') animation.play();
    }
    paused = [];
  };
  // Keep the option under the finger while the browser decides whether the touch is a tap or a swipe.
  // Finishing the entrance on touchstart can move a different option under the subsequent click.
  pop.el.addEventListener(
    'touchstart',
    () => {
      win.clearTimeout(resumeTimer);
      if (paused.length) return;
      paused = (pop.el.getAnimations?.() ?? []).filter((animation) => animation.playState === 'running');
      for (const animation of paused) animation.pause();
    },
    { passive: true },
  );
  pop.el.addEventListener('click', () => release(false), true);
  pop.el.addEventListener(
    'touchend',
    (event) => {
      // A scroll or a long press may produce no click. Give a delayed touch click time to arrive first.
      if (paused.length && !event.touches.length) resumeTimer = win.setTimeout(() => release(false), 350);
    },
    { passive: true },
  );
  pop.el.addEventListener('touchcancel', () => release(false));
  swipeSheetAway(pop.el, {
    beforeSlide: () => release(true),
    close: () => pop.close(false),
    fade: (k) => {
      if (stack.at(-1) !== pop) return;
      dim.setCssProps({ '--buba-base-sheet-fade': k === null ? '' : String(k) });
    },
    busy: () => pop.el.doc.body.hasClass('buba-base-dragging'),
  });
}

/** Focus without the keyboard ring until the next key or until the focus leaves (popover.css `.buba-quiet-focus`). */
function quietFocus(el: HTMLElement): void {
  el.addClass('buba-quiet-focus');
  const done = (): void => {
    el.removeClass('buba-quiet-focus');
    el.removeEventListener('keydown', done, true);
    el.removeEventListener('blur', done);
  };
  el.addEventListener('blur', done);
  // After the key that closed the panel has gone by: a listener added during its dispatch would hear it.
  window.setTimeout(() => {
    if (el.hasClass('buba-quiet-focus')) el.addEventListener('keydown', done, true);
  }, 0);
}

/**
 * Puts the cursor in a picker's search field once the panel is up. A sheet on a phone opens without it: the
 * keyboard would cover half the list, and the first «Back» would only hide the keyboard. There the field takes
 * the cursor on a tap.
 */
export function focusSearch(input: HTMLElement): void {
  if (Platform.isPhone) return;
  window.setTimeout(() => input.focus({ preventScroll: true }), 30);
}

/** A selected value and its search share one field. The caller supplies only the value's contents and action. */
export function valuePickerSearch(
  parent: HTMLElement,
  placeholder: string,
  renderCurrent: (head: HTMLElement) => HTMLElement | undefined,
): HTMLInputElement {
  const head = parent.createDiv({ cls: 'buba-base-picker-head' });
  renderCurrent(head)?.addClass('buba-base-picker-current');
  return head.createEl('input', {
    cls: 'buba-base-picker-input',
    attr: { placeholder, 'aria-label': placeholder, spellcheck: 'false' },
  });
}

/** Where Back from field settings returns in a searchable value picker. */
export interface PickerSearchState {
  query: string;
  /** A stable person ID or an option's name, or null for the separate creation action. */
  choice?: string | null;
  keyboard: boolean;
}

export interface PickerKeysOpts {
  resume?: PickerSearchState;
  /** The results scroll independently of search. Keep the current match visible after filtering, too. */
  scrollResults?: boolean;
  /** A relation's rows to link: the highlight starts at the first of them (↑ from there reaches the rows chosen). */
  first?: string;
  /** What Enter does to the highlighted row; it is clicked by default. */
  pick?: (row: HTMLElement) => void;
  /** The row highlighted first (a page drawn again keeps its place), and where the highlight goes. */
  at?: number;
  moved?: (at: number) => void;
  /** Rows of `rows` the keys pass over (a row a search left out, a disabled one). */
  skip?: (row: HTMLElement) => boolean;
}

/**
 * The keys of a picker's search field, as Obsidian's suggestions and Notion's pickers: ↑ ↓ move the highlight over
 * the rows `rows` of `list`, Enter chooses the highlighted one; typing starts it again at the first row, or at the
 * first of `first` (a relation's rows to link: ↑ from there reaches the rows chosen, to take one off). `keys`: the
 * search field, or the panel itself when a picker has none (priority). One row is shaded at a time: the pointer
 * moves the highlight, as in Obsidian's lists, and a row under it is not shaded besides. A phone shades none — a
 * finger chooses, and the shade stuck to the row tapped (G02 review F2, R2). The picker calls the returned
 * function after each drawing of its list. An optional search state restores a choice when going back in place.
 */
export function pickerKeys(keys: HTMLElement, list: HTMLElement, rows: string, opts: PickerKeysOpts = {}) {
  const shade = !Platform.isPhone;
  list.addClass('is-keyed');
  /** The highlighted row; `null` while it is the starting one (no arrow or pointer moved it since typing). */
  let at: number | null = opts.at ?? null;
  let keyboard = false;
  let resume = opts.resume;
  const every = () => [...list.querySelectorAll<HTMLElement>(rows)];
  const all = () => (opts.skip ? every().filter((row) => !opts.skip!(row)) : every());
  const first = (found: HTMLElement[]): number => {
    const i = opts.first ? found.findIndex((r) => r.matches(opts.first!)) : 0;
    return Math.max(0, i);
  };
  const current = (found: HTMLElement[]): number =>
    Math.max(0, Math.min(at ?? first(found), found.length - 1));
  const mark = (reveal = false): void => {
    const found = all();
    const i = current(found);
    for (const row of every()) {
      const selected = (shade || (keyboard && !!opts.scrollResults)) && row === found[i];
      row.toggleClass('is-selected', selected);
      row.toggleClass('is-keyboard-current', selected && keyboard);
    }
    if (reveal) {
      const row = found[i];
      row?.scrollIntoView({ block: 'nearest' });
      clearTruncatedMenuText(list.ownerDocument);
      if (keyboard && row) refreshTruncatedMenuText(row, true);
    }
    opts.moved?.(i);
  };
  keys.addEventListener('input', () => {
    at = null;
    if (opts.scrollResults) keyboard = false;
    mark(opts.scrollResults);
  });
  if (!shade && opts.scrollResults)
    list.addEventListener('pointerdown', () => {
      keyboard = false;
      mark();
    });
  list.addEventListener('focusin', (e) => {
    if (!isA(e.target, HTMLElement) || !e.target.matches(rows)) return;
    const index = all().indexOf(e.target);
    if (index < 0) return;
    keyboard = e.target.matches(':focus-visible');
    at = index;
    mark();
  });
  keys.addEventListener('keydown', (e) => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const control =
      e.target !== keys && isA(e.target, HTMLElement)
        ? e.target.closest<HTMLElement>('button, [tabindex="0"]')
        : null;
    if (control && !control.matches(rows)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const found = all();
      if (!found.length) return;
      const focused = control ? found.indexOf(control) : -1;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      keyboard = true;
      at = Math.max(0, Math.min((focused < 0 ? current(found) : focused) + step, found.length - 1));
      if (focused >= 0) found[at]?.focus({ preventScroll: true });
      mark(true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const found = all();
      const row = found[current(found)];
      if (row) (opts.pick ?? ((r: HTMLElement) => r.click()))(row);
    }
  });
  // The pointer moves the highlight too: Enter after it chooses what is under it, as in Obsidian's lists.
  if (shade)
    list.addEventListener('mousemove', (e) => {
      const row = isA(e.target, HTMLElement) ? e.target.closest<HTMLElement>(rows) : null;
      const found = all();
      const i = row ? found.indexOf(row) : -1;
      if (i < 0 || (i === current(found) && !keyboard)) return;
      keyboard = false;
      clearTruncatedMenuText(list.ownerDocument);
      at = i;
      mark();
    });
  const choice = (row?: HTMLElement) =>
    row?.hasClass('is-create') ? null : (row?.dataset.choiceId ?? row?.dataset.choice);
  const refresh = (state?: PickerSearchState) => {
    if (state) resume = state;
    const restoring = resume !== undefined;
    if (resume) {
      const found = all();
      const { choice: saved, keyboard: fromKeyboard } = resume;
      const i = found.findIndex((row) => choice(row) === saved);
      at = i >= 0 ? i : null;
      keyboard = i >= 0 && fromKeyboard;
      resume = undefined;
    }
    mark((opts.scrollResults && shade) || (restoring && (shade || keyboard)));
  };
  return Object.assign(refresh, {
    searchState(input: HTMLInputElement): PickerSearchState {
      const found = all();
      return { query: input.value, choice: choice(found[current(found)]), keyboard };
    },
  });
}

export function closeAllPopovers(): void {
  for (let i = stack.length - 1; i >= 0; i--) stack[i]!.close();
}

export interface MenuRowOptions {
  /** A prevalidated external address; the OS follows the user's native link activation. */
  href?: string;
  icon?: ActionIcon;
  label: string;
  value?: string | number;
  arrow?: boolean;
  danger?: boolean;
  checked?: boolean;
  /** A native on/off switch beside a label that may wrap. */
  toggle?: boolean;
  /** Shown but does nothing (a limit is reached); the reason goes in a hint next to it. */
  disabled?: boolean;
}

/** A menu row: icon, label, then a value and an arrow on the right. */
export function menuRow(
  parent: HTMLElement,
  opts: MenuRowOptions,
  onClick: (row: HTMLElement) => void,
): HTMLElement {
  const row: HTMLElement =
    opts.href && !opts.disabled
      ? parent.createEl('a', { cls: 'buba-base-pop-row', href: opts.href })
      : parent.createDiv({ cls: 'buba-base-pop-row', attr: { role: 'button' } });
  if (opts.danger) row.addClass('is-danger');
  if (opts.disabled) {
    row.addClass('is-disabled');
    row.setAttr('aria-disabled', 'true');
  }
  const icon = row.createSpan({ cls: 'buba-base-pop-icon' });
  if (opts.icon) {
    icon.addClass('buba-menu-option-icon');
    setActionIcon(icon, opts.icon);
  }
  row.createSpan({ cls: 'buba-base-pop-label buba-menu-option-title', text: opts.label });
  if (opts.value !== undefined) {
    const cls = 'buba-base-pop-value buba-menu-option-title';
    row.createSpan({
      cls: typeof opts.value === 'number' ? `${cls} mod-count` : cls,
      text: String(opts.value),
    });
  }
  // Choice rows pass checked even when false, reserving the same right column as rows with a check.
  if (opts.toggle !== undefined) {
    row.addClass('buba-base-toggle-row', 'buba-menu-option-lines');
    const slot = row.createSpan({ cls: 'buba-menu-option-aux' });
    const toggle = slot.createDiv({ cls: 'checkbox-container' + (opts.toggle ? ' is-enabled' : '') });
    const input = toggle.createEl('input', { type: 'checkbox' });
    input.checked = opts.toggle;
    input.disabled = !!opts.disabled;
  } else if (opts.checked)
    setIcon(row.createSpan({ cls: 'buba-base-pop-check buba-menu-option-icon' }), 'check');
  else if (opts.arrow)
    setIcon(row.createSpan({ cls: 'buba-base-pop-arrow buba-menu-option-icon' }), 'chevron-right');
  else if (opts.checked !== undefined) row.createSpan({ cls: 'buba-base-pop-mark buba-menu-option-icon' });
  showTruncatedMenuText(row, '.buba-base-pop-label, .buba-base-pop-value, .buba-base-person-name');
  row.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!opts.disabled) onClick(row);
  });
  if (!opts.disabled) {
    row.tabIndex = 0;
    row.addEventListener('keydown', (event) => {
      if (event.target !== row || (event.key !== 'Enter' && event.key !== ' ')) return;
      if (opts.href && event.key === 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      row.click();
    });
  }
  return row;
}

/** The optional ellipsis is its own keyboard-operable action, separate from a value choice. */
export function optionActions(parent: HTMLElement, label: string, open: (button: HTMLElement) => void): void {
  const button = parent.createEl('button', {
    cls: 'buba-base-pop-btn buba-base-menu-action buba-base-more buba-base-option-control',
    attr: { type: 'button', 'aria-label': label },
  });
  setIcon(button, 'more-horizontal');
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    open(button);
  });
}

/** Heading and divider of a picker page, with a back action when there is a previous page. */
export function popHeader(parent: HTMLElement, title: string, onBack?: () => void): HTMLElement {
  const head = parent.createDiv({ cls: 'buba-base-pop-head' });
  if (onBack) {
    const back = head.createEl('button', {
      cls: 'buba-base-pop-btn buba-base-menu-action',
      attr: { type: 'button', 'aria-label': t('uiBack') },
    });
    setIcon(back, 'arrow-left');
    back.addEventListener('click', (e) => {
      e.stopPropagation();
      onBack();
    });
  }
  head.createSpan({ cls: 'buba-base-pop-title', text: title });
  showTruncatedMenuText(head, '.buba-base-pop-title');
  rule(parent, 'buba-base-pop-head-rule');
  return head;
}

/** One value of a `dropdown`. */
export interface DropdownItem<T extends string> {
  value: T;
  label: string;
}

/* 
                                                                                                                   
                                                                                                                   
                                                                                                                    
 */
export function dropdown<T extends string>(
  app: App,
  parent: HTMLElement,
  opts: {
    items: readonly DropdownItem<T>[];
    value: T;
    onPick: (value: T) => void;
    cls?: string;
    label?: string;
    disabled?: boolean;
    /** Draws a mark before a value (a color's dot), in the button and in the list. */
    mark?: (el: HTMLElement, value: T) => void;
  },
): HTMLElement {
  const btn = parent.createDiv({
    cls: ('buba-base-dropdown ' + (opts.cls ?? '')).trim(),
    attr: { tabindex: opts.disabled ? '-1' : '0', role: 'button', 'aria-haspopup': 'listbox' },
  });
  if (opts.label) btn.setAttr('aria-label', opts.label);
  if (opts.disabled) btn.setAttr('aria-disabled', 'true');
  if (opts.mark) opts.mark(btn.createSpan({ cls: 'buba-base-dropdown-mark' }), opts.value);
  btn.createSpan({
    cls: 'buba-base-dropdown-value',
    text: opts.items.find((i) => i.value === opts.value)?.label ?? '',
  });
  setIcon(btn.createSpan({ cls: 'buba-base-dropdown-chevron' }), 'chevron-down');
  showTruncatedMenuText(btn, '.buba-base-dropdown-value');
  const open = (): void => {
    if (opts.disabled) return;
    const list = new Popover(app, btn, 'buba-base-menu buba-base-dropdown-list');
    list.backTo = btn;
    list.el.setCssProps({ '--buba-base-dropdown-min': `${btn.offsetWidth}px` });
    const at = Math.max(
      0,
      opts.items.findIndex((i) => i.value === opts.value),
    );
    for (const item of opts.items) {
      const row = menuRow(list.el, { label: item.label, checked: item.value === opts.value }, () => {
        list.close();
        if (item.value !== opts.value) opts.onPick(item.value);
      });
      const icon = row.querySelector<HTMLElement>('.buba-base-pop-icon');
      if (icon && opts.mark) opts.mark(icon, item.value);
      else icon?.remove();
    }
    list.el.setAttr('tabindex', '-1');
    pickerKeys(list.el, list.el, '.buba-base-pop-row', { at })();
    list.place(btn);
    list.el.querySelectorAll<HTMLElement>('.buba-base-pop-row')[at]?.scrollIntoView({ block: 'nearest' });
    focusSearch(list.el);
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    open();
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    e.stopPropagation();
    open();
  });
  return btn;
}
