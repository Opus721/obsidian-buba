const DISTANCE = 72;
// Displayed values also act as buttons on tap. Only their own wrapper is exempt, never a link or
// another control inside it. A scrolling strip still owns the drag, even at either end of the strip.
const PROPERTY =
  '.buba-base-page-label, .buba-base-page-value, .buba-base-page-hprop, .buba-base-page-hlabel, .buba-base-page-hvalue';
const CONTROLS =
  'button, a, input, textarea, select, summary, img, video, audio, canvas, iframe, table, ' +
  '.buba-base, .is-editing, .buba-base-drag-handle, .internal-link, .external-link, .cm-hmd-internal-link, .cm-link, .cm-embed-block';
const ROLE_CONTROL =
  '[role="button"], [role="link"], [role="checkbox"], [role="slider"], [role="textbox"], ' +
  '[role="combobox"], [role="spinbutton"], [role="switch"], [role="radio"], [role="option"], ' +
  '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"]';

function element(target: EventTarget | null): HTMLElement | null {
  const node = target as HTMLElement | null;
  return node?.matches ? node : (node?.parentElement ?? null);
}

function freeSurface(root: HTMLElement, target: HTMLElement, focus: Element | null): boolean {
  const editor = target.closest('.cm-editor');
  // The note body is a live editor even while reading. A caret already in it, or any selection, owns the drag.
  const prose = editor?.closest('.buba-base-page-body') && !editor.contains(focus);
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    if (
      el.matches(CONTROLS) ||
      ((el.isContentEditable || el === editor) && !prose) ||
      (el.matches(ROLE_CONTROL) && !el.matches(PROPERTY) && !(prose && el.matches('.cm-content'))) ||
      (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(root.win.getComputedStyle(el).overflowX))
    )
      return false;
    if (el === root) return true;
  }
  return false;
}

/** Use normal focus loss: the page commits fields on blur and keeps an unsent comment in its draft. */
function editing(root: HTMLElement, focus: Element | null): boolean {
  return (
    !!focus &&
    root.contains(focus) &&
    ((focus as HTMLElement).isContentEditable ||
      focus.matches(
        'textarea, .cm-content, input:not([type]), input[type="text"], input[type="number"], input[type="url"], input[type="email"], input[type="tel"], input[type="search"]',
      ))
  );
}

export function swipePageBack(
  root: HTMLElement,
  back: () => void,
  can = () => true,
  panel: () => HTMLElement | null = () => null,
): () => void {
  let start: {
    id: number;
    x: number;
    y: number;
    panel: HTMLElement | null;
    before: string | null;
    wasEditing: boolean;
  } | null = null;
  let pointer: { admitted: boolean; focus: Element | null } | null = null;
  const selected = (): boolean => {
    if (root.doc.getSelection()?.isCollapsed === false) return true;
    const field = root.doc.activeElement as HTMLInputElement | null;
    return (
      !!field &&
      root.contains(field) &&
      field.selectionStart != null &&
      field.selectionStart !== field.selectionEnd
    );
  };
  const reset = (): void => {
    pointer = null;
    if (!start) return;
    if (start.before === null) root.removeAttribute('data-ignore-swipe');
    else root.setAttribute('data-ignore-swipe', start.before);
    start = null;
  };
  // A sheet can consume pointerdown while the following touchstart still targets the page underneath.
  // Record it before the sheet, then admit it only if it reaches the page. Touch events also work when
  // delivered first or by themselves. Capture the editor's focus before it handles a reading tap.
  const observePress = (e: PointerEvent): void => {
    pointer =
      e.pointerType === 'touch' && root.contains(element(e.target))
        ? { admitted: false, focus: root.doc.activeElement }
        : null;
  };
  const press = (e: PointerEvent): void => {
    const target = element(e.target);
    if (pointer && target)
      pointer.admitted = e.isPrimary && !selected() && freeSurface(root, target, pointer.focus);
  };
  const begin = (e: TouchEvent): void => {
    const target = element(e.target);
    const down = pointer;
    reset();
    if (!target || (down && !down.admitted) || e.touches.length !== 1 || selected()) return;
    const focus = down ? down.focus : root.doc.activeElement;
    const wasEditing = editing(root, focus);
    if ((!wasEditing && !can()) || !freeSurface(root, target, focus)) return;
    const touch = e.touches[0]!;
    start = {
      id: touch.identifier,
      x: touch.clientX,
      y: touch.clientY,
      panel: panel(),
      wasEditing,
      before: root.getAttribute('data-ignore-swipe'),
    };
    // Obsidian checks HTML ancestors of the touch target (including targets inside SVG)
    // before starting either drawer. Claim only an admitted gesture, before its bubble listener.
    root.setAttribute('data-ignore-swipe', 'true');
  };
  const move = (e: TouchEvent): void => {
    if (!start) return;
    const touch = e.touches[0];
    if (pointer && !pointer.admitted) return reset();
    if (!touch || e.touches.length !== 1 || touch.identifier !== start.id || selected()) return reset();
    const dx = Math.abs(touch.clientX - start.x);
    const dy = Math.abs(touch.clientY - start.y);
    if (dy >= 12 && dy > dx) return reset();
    if (dx >= 18 && dx > dy * 1.5 && e.cancelable) e.preventDefault();
  };
  const end = (e: TouchEvent): void => {
    const from = start;
    const blocked = pointer && !pointer.admitted;
    reset();
    if (!from || blocked || e.touches.length || selected() || (!from.wasEditing && !can())) return;
    const touch = Array.from(e.changedTouches).find((t) => t.identifier === from.id);
    if (!touch) return;
    // A different Back action can already have dismissed the panel during this touch.
    if (from.panel !== panel()) return;
    const dx = Math.abs(touch.clientX - from.x);
    if (dx >= DISTANCE && dx > Math.abs(touch.clientY - from.y) * 1.5) {
      if (e.cancelable) e.preventDefault();
      // A keyboard dismissal or a rerender may have blurred the field during the gesture. That still
      // consumes this step. A new gesture starts with the new focus and can navigate normally.
      if (from.wasEditing) {
        if (editing(root, root.doc.activeElement)) root.focus({ preventScroll: true });
      } else back();
    }
  };
  const capture = { capture: true, passive: true };
  root.win.addEventListener('pointerdown', observePress, capture);
  root.addEventListener('pointerdown', press, capture);
  root.addEventListener('touchstart', begin, capture);
  root.addEventListener('touchmove', move, { capture: true, passive: false });
  root.addEventListener('touchend', end, { capture: true, passive: false });
  root.addEventListener('touchcancel', reset, capture);
  root.addEventListener('contextmenu', reset, capture);
  return () => {
    reset();
    root.win.removeEventListener('pointerdown', observePress, true);
    root.removeEventListener('pointerdown', press, true);
    root.removeEventListener('touchstart', begin, true);
    root.removeEventListener('touchmove', move, true);
    root.removeEventListener('touchend', end, true);
    root.removeEventListener('touchcancel', reset, true);
    root.removeEventListener('contextmenu', reset, true);
  };
}
