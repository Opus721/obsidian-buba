import { EditorSelection, Prec, Transaction, type Text } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { Platform, setIcon } from 'obsidian';
import {
  markdownBlockAt,
  markdownItemInsertion,
  moveMarkdownBlock,
  type MarkdownBlock,
} from '../core/bases/markdown-blocks.ts';
import { t } from '../core/i18n/dict/bases.ts';

import {
  blockGeometry,
  markdownDropAt,
  markdownRailWidth,
  markdownPositionAt,
  ownsMarkdownSurface,
  type MarkdownDropTarget,
} from './markdown-block-geometry.ts';
import { markdownBlockPresentation } from './markdown-block-presentation.ts';
import { blockObjects, showBlockMenu, type BlockHost } from './markdown-block-menu.ts';

type Move = ReturnType<typeof moveMarkdownBlock>;
const visibleHandle = new WeakMap<Document, MarkdownBlockControls>();

/** One editor owns the gesture from pointerdown to pointerup. Never start a native file/text drag. */
export class MarkdownBlockControls {
  readonly view: EditorView;
  readonly writable: () => boolean;
  readonly handle: HTMLButtonElement;
  readonly marker: HTMLElement;
  readonly #events = new AbortController();
  #drag: { source: MarkdownBlock; doc: Text; pointer: number; x: number; y: number; active: boolean } | null =
    null;
  #current: MarkdownBlock | null = null;
  #preview: { from: number; side: MarkdownDropTarget['side']; move: Move } | null = null;
  #cachedDoc: Text | null = null;
  #text = '';
  #frame: number | null = null;
  #hoverFrame: number | null = null;
  #hoverPoint: { x: number; y: number } | null = null;
  #hideTimer: number | null = null;
  readonly #anchorObserver: ResizeObserver | null;
  #observed: Element | null = null;

  readonly host?: BlockHost;
  constructor(view: EditorView, writable: () => boolean, host?: BlockHost) {
    this.host = host;
    this.view = view;
    this.writable = writable;
    const doc = view.dom.ownerDocument;
    view.dom.classList.add('buba-block-editor');
    const Observer = doc.defaultView?.ResizeObserver;
    this.#anchorObserver = Observer ? new Observer(() => this.#refreshHover()) : null;
    // The native Markdown scroller clips the left rail. Keep the two overlays in the same
    // window as the editor, including in Obsidian pop-outs, without widening its text rail.
    const handle = (this.handle = doc.createElement('button'));
    handle.type = 'button';
    handle.classList.add('clickable-icon', 'buba-markdown-block-handle');
    handle.setAttribute('aria-label', t('blockHandle'));
    handle.title = t('blockHandle');
    handle.setAttribute('aria-haspopup', 'menu');
    handle.hidden = true;
    setIcon(handle, 'grip-vertical');
    this.marker = doc.createElement('div');
    this.marker.classList.add('buba-markdown-block-drop');
    this.marker.hidden = true;
    this.marker.setAttribute('aria-hidden', 'true');
    doc.body.append(handle, this.marker);
    const events = { signal: this.#events.signal };
    // The narrow strip left of the text can belong to the page's padding, outside
    // CodeMirror. Observe it without adding an overlay that could consume clicks.
    const hover = (event: PointerEvent) => {
      if (this.#drag || event.buttons || event.pointerType === 'touch') return;
      const hit = event.target as Element | null;
      if (!hit?.closest) return;
      if (this.handle.contains(hit)) {
        this.#hoverPoint = { x: event.clientX, y: event.clientY };
        return this.#keep();
      }
      this.#hoverAt(event.clientX, event.clientY, hit);
    };
    doc.addEventListener('pointerover', hover, { ...events, capture: true, passive: true });
    doc.addEventListener('pointermove', hover, { ...events, capture: true, passive: true });
    doc.addEventListener(
      'pointerout',
      (event) => {
        if (!event.relatedTarget && !this.#drag) {
          this.#hoverPoint = null;
          this.#hide();
        }
      },
      { ...events, capture: true },
    );
    view.dom.addEventListener('focusout', () => this.#hideSoon(), events);
    handle.addEventListener('pointerenter', () => this.#keep(), events);
    handle.addEventListener('pointerleave', () => this.#hideSoon(), events);
    handle.addEventListener('blur', () => this.#hideSoon(), events);
    handle.addEventListener('pointerdown', (e) => this.#start(e), events);
    handle.addEventListener('pointermove', (e) => this.#over(e), events);
    handle.addEventListener('pointerup', (e) => this.#finish(e), events);
    handle.addEventListener(
      'contextmenu',
      (e) => {
        if (!host || !this.#current) return;
        e.preventDefault();
        e.stopPropagation();
        showBlockMenu(view, host, this.#current, { x: e.clientX, y: e.clientY });
      },
      events,
    );
    handle.addEventListener(
      'click',
      (e) => {
        if (!host || !this.#current || e.detail !== 0) return;
        const rect = handle.getBoundingClientRect();
        showBlockMenu(view, host, this.#current, { x: rect.left, y: rect.bottom });
      },
      events,
    );
    handle.addEventListener('lostpointercapture', () => this.#cancel(), events);
    handle.addEventListener('pointercancel', () => this.#cancel(), events);
    handle.addEventListener('dragstart', (e) => e.preventDefault(), events);
    handle.addEventListener('keydown', (e) => this.#moveWithKey(e), events);
    doc.addEventListener(
      'keydown',
      (e) => {
        this.#hoverPoint = null;
        if (e.key === 'Escape' && this.#drag) {
          this.#cancel();
          e.preventDefault();
        }
      },
      { ...events, capture: true },
    );
    const relayout = () => {
      if (this.#drag || !this.#hoverPoint) this.#cancel();
      else this.#refreshHover();
    };
    doc.addEventListener('scroll', relayout, { ...events, capture: true, passive: true });
    doc.defaultView?.addEventListener(
      'blur',
      () => {
        this.#hoverPoint = null;
        this.#cancel();
      },
      events,
    );
    doc.defaultView?.addEventListener('resize', relayout, events);
  }

  #hoverAt(x: number, y: number, hit: Element): void {
    const view = this.view;
    const inside = ownsMarkdownSurface(view, hit);
    const page = view.dom.closest('.buba-base-page');
    const ownMargin = hit.contains(view.dom) && !!page && hit.closest('.buba-base-page') === page;
    if (!inside && !ownMargin) {
      this.#hoverPoint = null;
      return this.#hide();
    }
    this.#hoverPoint = { x, y };
    const block = this.#hoverBlock(x, y, inside);
    if (block) this.#show(block);
    else this.#hide();
  }

  // PDF and other embeds finish layout after the pointer may already be motionless in the rail.
  #refreshHover(): void {
    const win = this.view.dom.ownerDocument.defaultView;
    if (!win || !this.#hoverPoint || this.#hoverFrame !== null || this.#drag) return;
    this.#hoverFrame = win.requestAnimationFrame(() => {
      this.#hoverFrame = null;
      const point = this.#hoverPoint;
      if (!point || this.#drag) return;
      const hit = this.handle.ownerDocument.elementFromPoint(point.x, point.y);
      if (hit && this.handle.contains(hit) && this.#current) {
        // The fixed grip can still cover the stationary pointer at its previous position.
        this.#show(this.#current);
      } else if (hit) this.#hoverAt(point.x, point.y, hit);
    });
  }

  #available(): boolean {
    return (
      !this.view.composing &&
      !this.view.state.readOnly &&
      this.view.state.facet(EditorView.editable) &&
      this.writable()
    );
  }

  #document(): string {
    const doc = this.view.state.doc;
    if (this.#cachedDoc !== doc) {
      this.#cachedDoc = doc;
      this.#text = doc.toString();
    }
    return this.#text;
  }

  #keep(): void {
    if (this.#hideTimer !== null) this.view.dom.ownerDocument.defaultView?.clearTimeout(this.#hideTimer);
    this.#hideTimer = null;
  }

  #observe(anchor: Element | null): void {
    if (this.#observed === anchor) return;
    this.#anchorObserver?.disconnect();
    this.#observed = anchor;
    if (anchor) this.#anchorObserver?.observe(anchor);
  }

  #hide(): void {
    this.#observe(null);
    this.#keep();
    // Pointer events from other panes also reach this document listener.
    if (this.handle.hidden && this.marker.hidden && !this.#current) return;
    this.handle.hidden = true;
    this.marker.hidden = true;
    this.#current = null;
    if (visibleHandle.get(this.handle.ownerDocument) === this)
      visibleHandle.delete(this.handle.ownerDocument);
  }

  #hideSoon(): void {
    this.#keep();
    const win = this.view.dom.ownerDocument.defaultView;
    if (!win || this.#drag) return;
    this.#hideTimer = win.setTimeout(() => {
      if (
        !this.#drag &&
        this.handle !== this.handle.ownerDocument.activeElement &&
        !this.handle.matches(':hover')
      )
        this.#hide();
    }, 140);
  }

  #show(block: MarkdownBlock): void {
    this.#keep();
    if (block.separator || !this.#available()) return this.#hide();
    const { anchor, top, bottom, left, railLeft, gripTop, gripBottom, gripInkHeight } = blockGeometry(
      this.view,
      block,
    );
    const doc = this.view.dom.ownerDocument;
    const page = this.view.dom.closest('.buba-base-page-main')?.getBoundingClientRect();
    const low = Math.max(top, page?.top ?? 0, 0);
    const high = Math.min(bottom, page?.bottom ?? Infinity, doc.defaultView?.innerHeight ?? Infinity);
    const half = Math.min(this.view.defaultLineHeight, Math.max(0, high - low)) / 2;
    const center = (gripTop + gripBottom) / 2;
    // Clip the anchor point only: an optically corrected font box can extend below
    // the block while the actual painted letters are entirely visible.
    const y = center < low ? low + half : Math.min(center, high - Math.min(half, 1));
    const hit = doc.elementFromPoint(left + 2, y);
    if (low >= high || !hit || !this.view.dom.contains(hit)) return this.#hide();
    // Keep separate pointer targets for the root fold arrow and the drag grip.
    const compact = page !== undefined && railLeft - page.left < 48;
    this.view.dom.toggleClass('has-wide-block-rail', !compact);
    this.handle.toggleClass('is-compact-rail', compact);
    this.handle.style.left = Math.max(compact ? 12 : 24, railLeft - (compact ? 15 : 4)) + 'px';
    this.handle.style.top = y + 'px';
    // The grip SVG paints at most 18 of its 24 units vertically. Cap the
    // artwork on small text, retaining the size of the pointer target.
    this.handle.setCssProps({
      '--buba-grip-art-limit': gripInkHeight ? `${(gripInkHeight * 4) / 3}px` : 'none',
    });
    const active = visibleHandle.get(this.handle.ownerDocument);
    if (active && active !== this) {
      if (active.#drag) return;
      active.#hide();
    }
    this.#observe(anchor);
    visibleHandle.set(this.handle.ownerDocument, this);
    this.handle.hidden = false;
    this.#current = block;
  }

  #hoverBlock(x: number, y: number, inside: boolean): MarkdownBlock | null {
    const view = this.view;
    const box = view.dom.getBoundingClientRect();
    if (y < box.top || y >= box.bottom) return null;
    const railWidth = markdownRailWidth;
    if (x < box.left - railWidth || x > box.right) return null;
    const pos = markdownPositionAt(view, x, y, inside);
    const block = markdownBlockAt(this.#document(), pos);
    if (!block || block.separator) return null;
    const bounds = blockGeometry(view, block);
    if (x < Math.min(bounds.railLeft, bounds.left) - railWidth || x > bounds.left + bounds.width) return null;
    if (!inside && x > bounds.left + 2) return null;
    const gap = Math.max(0, bounds.top - y, y - bounds.bottom);
    return gap <= view.defaultLineHeight ? block : null;
  }

  #plan(source: MarkdownBlock, target: MarkdownDropTarget): Move {
    if (this.#preview?.from === target.block.from && this.#preview.side === target.side)
      return this.#preview.move;
    const move = moveMarkdownBlock(this.#document(), source, target.block, target.side);
    this.#preview = { from: target.block.from, side: target.side, move };
    return move;
  }

  #start(e: PointerEvent): void {
    if (
      e.button !== 0 ||
      !e.isPrimary ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      !this.#current ||
      !this.#available()
    )
      return;
    e.preventDefault();
    this.#hoverPoint = null;
    this.#keep();
    this.handle.setPointerCapture(e.pointerId);
    this.#drag = {
      source: this.#current,
      doc: this.view.state.doc,
      pointer: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      active: false,
    };
  }

  #over(e: PointerEvent): void {
    const drag = this.#drag;
    if (!drag || drag.pointer !== e.pointerId) return;
    if (!this.#available() || drag.doc !== this.view.state.doc) return this.#cancel();
    if (!drag.active && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.active = true;
    const target = markdownDropAt(this.view, this.#document(), e.clientX, e.clientY, drag.source);
    this.marker.hidden = !target || !this.#plan(drag.source, target);
    if (target && !this.marker.hidden) {
      this.marker.dataset.side = target.side;
      this.marker.dataset.depth = String(target.depth);
      this.marker.style.left = target.left + 'px';
      this.marker.style.top = target.edge + 'px';
      this.marker.style.width = target.width + 'px';
    }
  }

  #finish(e: PointerEvent): void {
    const drag = this.#drag;
    if (!drag || drag.pointer !== e.pointerId) return;
    const target =
      drag.active && this.#available() && drag.doc === this.view.state.doc
        ? markdownDropAt(this.view, this.#document(), e.clientX, e.clientY, drag.source)
        : null;
    const move = target && this.#plan(drag.source, target);
    this.#cancel();
    if (
      !drag.active &&
      this.host &&
      drag.doc === this.view.state.doc &&
      Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5
    )
      return showBlockMenu(this.view, this.host, drag.source, { x: e.clientX, y: e.clientY });
    this.#apply(move);
  }

  #cancel(): void {
    const drag = this.#drag;
    this.#drag = null;
    this.#preview = null;
    if (drag && this.handle.hasPointerCapture(drag.pointer)) this.handle.releasePointerCapture(drag.pointer);
    this.#hide();
  }

  #apply(move: Move): void {
    if (!move) return;
    const { from, to, insert } = move;
    const sel = this.view.state.selection;
    const selection = EditorSelection.create(
      sel.ranges.map((r) => EditorSelection.range(move.mapOffset(r.anchor), move.mapOffset(r.head))),
      sel.mainIndex,
    );
    this.view.dispatch({ changes: { from, to, insert }, selection, userEvent: 'move.drop' });
    this.view.focus();
  }

  #moveWithKey(e: KeyboardEvent): void {
    const source = this.#current;
    if (!source || !this.#available() || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const dir = e.key === 'ArrowUp' ? -1 : 1,
      doc = this.view.state.doc;
    let number = doc.lineAt(dir < 0 ? source.from : source.to).number + dir;
    while (number >= 1 && number <= doc.lines) {
      const line = doc.line(number);
      const block = markdownBlockAt(this.#document(), line.from);
      if (block && !block.separator) {
        this.#apply(moveMarkdownBlock(this.#document(), source, block, dir < 0 ? 'before' : 'after'));
        return;
      }
      if (line.text.trim()) return;
      number += dir;
    }
  }

  update(update: ViewUpdate): void {
    if (update.docChanged) this.#cancel();
    if (update.geometryChanged || update.viewportChanged) this.#refreshHover();
    if (!(update.focusChanged || update.selectionSet) || this.#drag || !this.view.hasFocus) return;
    const win = this.view.dom.ownerDocument.defaultView;
    if (!win || this.#frame !== null) return;
    // Geometry reads are forbidden in a CM update.
    this.#frame = win.requestAnimationFrame(() => {
      this.#frame = null;
      if (!this.view.hasFocus || this.#drag) return;
      const block = markdownBlockAt(this.#document(), this.view.state.selection.main.head);
      if (block) this.#show(block);
      else this.#hide();
    });
  }

  destroy(): void {
    this.view.dom.removeClass('buba-block-editor', 'has-wide-block-rail');
    this.#events.abort();
    this.#cancel();
    if (this.#frame !== null) this.view.dom.ownerDocument.defaultView?.cancelAnimationFrame(this.#frame);
    if (this.#hoverFrame !== null)
      this.view.dom.ownerDocument.defaultView?.cancelAnimationFrame(this.#hoverFrame);
    this.handle.remove();
    this.marker.remove();
  }
}

export function blockEnter(view: EditorView, soft: boolean): boolean {
  const state = view.state,
    sel = state.selection.main;
  if (
    view.composing ||
    state.readOnly ||
    !state.facet(EditorView.editable) ||
    state.selection.ranges.length !== 1
  )
    return false;
  const doc = state.doc.toString();
  const block = markdownBlockAt(doc, sel.from);
  if (!block || sel.to > block.to) return false;
  // A blank line is an actual Markdown slot. Enter there creates exactly one new
  // line, retaining the visible item's continuation indentation. Native structural
  // commands still own Enter on list markers, the table itself and code fences.
  let insert: string;
  const line = state.doc.lineAt(sel.from);
  if (block.kind === 'blank') {
    const parent = block.parentFrom === undefined ? null : markdownBlockAt(doc, block.parentFrom);
    const column = parent ? (markdownItemInsertion(doc, parent)?.column ?? 0) : 0;
    insert = '\n' + (line.text.slice(0, sel.from - line.from) || ' '.repeat(column));
  } else {
    if (
      block.kind !== 'paragraph' &&
      !(block.kind === 'heading' && !soft && sel.empty && sel.to === block.to)
    )
      return false;
    const continuation = block.parentFrom === undefined ? '' : /^[ \t]*/.exec(line.text)![0];
    insert = (soft ? '\n' : '\n\n') + continuation;
  }
  view.dispatch({
    ...state.replaceSelection(insert),
    scrollIntoView: true,
    annotations: Transaction.userEvent.of('input.type'),
  });
  return true;
}

export function markdownBlockEditing(writable: () => boolean, context?: Omit<BlockHost, 'writable'>) {
  const host = context ? { ...context, writable } : undefined;
  return [
    markdownBlockPresentation,
    host ? Prec.highest(blockObjects(host)) : [],
    Platform.isMobile
      ? Prec.highest(EditorView.domEventHandlers({ dragstart: () => true, drop: () => true }))
      : ViewPlugin.define((view) => new MarkdownBlockControls(view, writable, host)),
    Prec.highest(
      EditorView.domEventHandlers({
        keydown(event, view) {
          if (
            event.key !== 'Enter' ||
            event.defaultPrevented ||
            event.isComposing ||
            event.keyCode === 229 ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey ||
            !writable()
          )
            return false;
          const doc = view.dom.ownerDocument;
          const popup = doc.querySelectorAll<HTMLElement>('.suggestion-container, .cm-tooltip-autocomplete');
          if ([...popup].some((el) => el.getClientRects().length)) return false;
          return blockEnter(view, event.shiftKey);
        },
      }),
    ),
  ];
}
