// A field being typed in on a page of the module stays above the keyboard and Obsidian's editing bar on a phone
// (R7-2). The keyboard covers the window there without making it smaller (Obsidian says how tall it is in
// `--keyboard-height`), so neither the browser nor the editor scrolls the line out from under it: the page does,
// when the field gets the focus, when the keyboard comes up and as the text grows.
import { EditorView } from '@codemirror/view';
import { Prec, type EditorState, type Extension } from '@codemirror/state';

/** How far above the keyboard or the editing bar the line being typed stands. */
const MARGIN_PX = 16;
const BODY_GAP_PX = 4;
/** The keyboard takes this long to come up after a field gets the focus. */
const SETTLE_MS = 350;

// Only page bodies whose mobile page owns the scroll participate. A command such as Enter can change
// CodeMirror without a DOM input or keyup. Queue the same frame as native input, and consume only that
// transaction's automatic caret scroll. Searches, explicit navigation, selections and other editors stay native.
const pageFrames = new WeakMap<HTMLElement, () => void>();
export function bodyTypingScroll(body: HTMLElement): Extension {
  const root = body.closest<HTMLElement>('.buba-base-page');
  const queue = root && pageFrames.get(root);
  if (!root || !queue) return [];
  let pending: EditorState | undefined;
  return [
    EditorView.updateListener.of(({ view, transactions, state }) => {
      if (!view.hasFocus || !state.selection.main.empty) return;
      if (!transactions.some((tr) => tr.docChanged && (tr.isUserEvent('input') || tr.isUserEvent('delete'))))
        return;
      if (transactions.some((tr) => tr.scrollIntoView)) pending = state;
      queue();
    }),
    Prec.highest(
      EditorView.scrollHandler.of((view, range, options) => {
        if (pending !== view.state) return false;
        pending = undefined;
        return (
          view.hasFocus &&
          range.empty &&
          range.head === view.state.selection.main.head &&
          options.y === 'nearest' &&
          pageFrames.get(root) === queue
        );
      }),
    ),
  ];
}

/** Preselect before focus. Calling select() on an already focused textarea can reveal its far end again. */
export function selectPageTitle(title: HTMLTextAreaElement, phone: boolean): void {
  title.setSelectionRange(0, title.value.length, 'backward');
  title.focus({ preventScroll: phone });
}

/** A tap's compatibility mousedown precedes native focus and caret placement. Keep the latter, but let the
 * keyboard helper reveal a covered line instead of first scrolling the whole title into view. */
export function phoneTitleTap(title: HTMLTextAreaElement): void {
  title.addEventListener('mousedown', (event) => {
    if (event.button === 0 && !title.readOnly && title.doc.activeElement !== title)
      title.focus({ preventScroll: true });
  });
}

/** A textarea's insertion line, including wrapping and its own scroll, rather than its potentially very tall box. */
function textareaCaret(el: HTMLTextAreaElement): DOMRect {
  const box = el.getBoundingClientRect();
  if (!(box.width > 0)) return box;
  const style = el.win.getComputedStyle(el);
  const mirror = el.doc.body.createDiv({ cls: 'buba-base-caret-mirror', attr: { 'aria-hidden': 'true' } });
  const copy: Partial<CSSStyleDeclaration> = {};
  for (const prop of [
    'boxSizing',
    'borderTopWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'borderRightWidth',
    'borderStyle',
    'paddingTop',
    'paddingBottom',
    'paddingLeft',
    'paddingRight',
    'fontFamily',
    'fontSize',
    'fontWeight',
    'fontStyle',
    'fontVariant',
    'lineHeight',
    'letterSpacing',
    'wordSpacing',
    'textIndent',
    'textAlign',
    'textTransform',
    'direction',
    'tabSize',
    'wordBreak',
  ] as const)
    copy[prop] = style[prop];
  mirror.setCssStyles({ ...copy, width: `${box.width}px` });
  try {
    const at = el.selectionDirection === 'backward' ? el.selectionStart : el.selectionEnd;
    mirror.textContent = el.value.slice(0, at ?? 0);
    const point = mirror.createSpan({ text: '\u200b' }).getBoundingClientRect();
    if (!(point.height > 0)) return box;
    const height = parseFloat(style.lineHeight) || point.height;
    let top = box.top + point.top - mirror.getBoundingClientRect().top - el.scrollTop;
    // Resizing the viewport can leave a textarea's own caret outside its internally scrolled window.
    const above = box.top + (parseFloat(style.borderTopWidth) || 0);
    const below = box.bottom - (parseFloat(style.borderBottomWidth) || 0);
    if (top < above) {
      el.scrollTop -= above - top;
      top = above;
    } else if (top + height > below && box.height >= height) {
      el.scrollTop += top + height - below;
      top = below - height;
    }
    return { ...box, top, bottom: top + height, height };
  } finally {
    mirror.remove();
  }
}

/** The top of what covers the window from below: the keyboard and Obsidian's editing bar above it. */
function coveredFrom(win: Window, expandedHeight: number): number {
  const doc = win.document;
  const keyboard =
    parseFloat(win.getComputedStyle(doc.documentElement).getPropertyValue('--keyboard-height')) || 0;
  // Some native hosts shrink the layout viewport as well as reporting the keyboard height. That part is already
  // outside the pane and must not be subtracted twice.
  const resized = Math.max(0, expandedHeight - win.innerHeight);
  let top = win.innerHeight - Math.max(0, keyboard - resized);
  const view = win.visualViewport;
  if (view) top = Math.min(top, view.offsetTop + view.height);
  const bar = doc.querySelector<HTMLElement>('.mobile-toolbar');
  // A fixed toolbar can have no offsetParent even though it covers the last line.
  if (bar && win.getComputedStyle(bar).visibility !== 'hidden') {
    const r = bar.getBoundingClientRect();
    if (r.height > 0 && r.top < top) top = r.top;
  }
  return top;
}

/**
 * Where the caret is: the line of the selection in an editor, else the field itself; `null` for what takes no typing.
 * The row page itself takes the focus an existing row opens with, and a tap on it (G02 review F6): with no caret in
 * it, the selection's line was its own whole box, and the page was scrolled 390 px to keep its bottom above a keyboard
 * that was not there — a new row's title went off the screen as a sheet closed (G02 review R3).
 */
function caretBox(el: Element): DOMRect | null {
  if (el.instanceOf(HTMLTextAreaElement)) return textareaCaret(el);
  if (el.instanceOf(HTMLInputElement)) return el.getBoundingClientRect();
  if (!el.instanceOf(HTMLElement) || !el.isContentEditable) return null;
  // The DOM selection can span the entire text, or have no rectangle on an empty CodeMirror line.
  // Ask the native editor for the actual insertion point instead of scrolling its whole content box.
  const cm = el.closest<HTMLElement>('.cm-editor');
  if (cm) {
    const view = EditorView.findFromDOM(cm);
    if (!view || view.contentDOM !== el || !view.state.selection.main.empty) return null;
    const point = view.coordsAtPos(view.state.selection.main.head);
    // A virtualized or composing line can be temporarily unmeasurable. Its DOM selection may then be
    // rooted at .cm-content, whose top is the beginning of the entire note.
    return point && point.bottom > point.top ? (point as DOMRect) : null;
  }
  const sel = el.ownerDocument.getSelection();
  if (!sel || !sel.rangeCount || !sel.focusNode || !el.contains(sel.focusNode)) return null;
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  if (rect.height > 0) return rect;
  // A caret in an empty line has no box: its line has.
  const node = sel.focusNode.instanceOf(Element) ? sel.focusNode : sel.focusNode.parentElement;
  return node?.closest('.cm-line, p, li, div')?.getBoundingClientRect() ?? null;
}

/**
 * Keeps the field being typed in under `root` above the keyboard by scrolling `scroller()`. Returns the
 * unsubscribe.
 */
export function keepFieldAboveKeyboard(
  root: HTMLElement,
  scroller: () => HTMLElement | null,
  reservePageSpace = true,
): () => void {
  const win = root.win;
  let timer = 0;
  let frame = 0;
  let disposed = false;
  let expandedHeight = win.innerHeight;
  const reveal = () => {
    if (disposed || !root.isConnected) return;
    const pane = scroller();
    if (!pane) return;
    const keyboard =
      parseFloat(win.getComputedStyle(root.doc.documentElement).getPropertyValue('--keyboard-height')) || 0;
    if (!keyboard) expandedHeight = win.innerHeight;
    const paneBox = pane.getBoundingClientRect();
    const bottom = Math.min(paneBox.bottom, coveredFrom(win, expandedHeight));
    const top = Math.max(paneBox.top, win.visualViewport?.offsetTop ?? 0);
    // During native keyboard animation the toolbar can cross or briefly cover the entire pane.
    if (bottom <= top) return;
    // The keyboard can cover a full-height webview or resize it. Reserve only the actual covered part, so the
    // last line (and a comment's Send below its textarea) can always be reached in either host configuration.
    if (reservePageSpace)
      root.setCssProps({
        '--buba-page-keyboard-space': `${Math.max(0, paneBox.bottom - bottom)}px`,
      });
    const el = root.doc.activeElement;
    if (!el || !pane.contains(el)) return;
    const box = caretBox(el);
    if (!box) return;
    // Follow the actual line, including an empty one after Enter. Reserving the next wrap here
    // moved the picture and text above the caret even when typing within a visible line.
    if (el.matches('.buba-base-page-body .cm-content')) {
      const spare = bottom - top - (box.bottom - box.top);
      if (spare < 0) return; // The toolbar can briefly leave less than one line during animation.
      const gap = Math.min(BODY_GAP_PX, spare / 2);
      if (box.bottom + gap > bottom) pane.scrollBy({ top: Math.ceil(box.bottom + gap - bottom) });
      else if (box.top < top) pane.scrollBy({ top: box.top - top - gap });
      return;
    }
    // A composer includes the controls under its field: keeping only its caret visible hid Send on iOS.
    const composer = el.closest('.buba-composer-box');
    const controls = composer?.getBoundingClientRect();
    const end =
      controls && controls.bottom - box.top <= bottom - top - 2 * MARGIN_PX
        ? Math.max(box.bottom, controls.bottom)
        : box.bottom;
    if (end > bottom) pane.scrollBy({ top: end + MARGIN_PX - bottom });
    else if (box.top < top) pane.scrollBy({ top: box.top - top - MARGIN_PX });
  };
  const typed = () => {
    if (frame) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      reveal();
    });
  };
  pageFrames.set(root, typed);
  const soon = () => {
    win.clearTimeout(timer);
    if (root.doc.activeElement?.closest('.buba-base-page-body .cm-editor')) typed();
    else {
      win.cancelAnimationFrame(frame);
      frame = 0;
      timer = win.setTimeout(reveal, SETTLE_MS);
    }
  };
  root.addEventListener('focusin', soon);
  root.addEventListener('input', typed);
  root.addEventListener('keyup', typed);
  win.addEventListener('keyboardDidShow', soon);
  win.addEventListener('keyboardDidHide', soon);
  win.visualViewport?.addEventListener('resize', soon);
  win.visualViewport?.addEventListener('scroll', soon);
  return () => {
    disposed = true;
    pageFrames.delete(root);
    win.clearTimeout(timer);
    win.cancelAnimationFrame(frame);
    if (reservePageSpace) root.setCssProps({ '--buba-page-keyboard-space': '' });
    root.removeEventListener('focusin', soon);
    root.removeEventListener('input', typed);
    root.removeEventListener('keyup', typed);
    win.removeEventListener('keyboardDidShow', soon);
    win.removeEventListener('keyboardDidHide', soon);
    win.visualViewport?.removeEventListener('resize', soon);
    win.visualViewport?.removeEventListener('scroll', soon);
  };
}
