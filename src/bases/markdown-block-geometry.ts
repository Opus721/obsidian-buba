import type { EditorView } from '@codemirror/view';
import { markdownBlockAt, markdownItemInsertion, type MarkdownBlock } from '../core/bases/markdown-blocks.ts';

export interface MarkdownDropTarget {
  block: MarkdownBlock;
  side: 'before' | 'after' | 'inside';
  edge: number;
  left: number;
  width: number;
  depth: number;
}

export const markdownRailWidth = 72;
export const isMarkdownItem = (block: MarkdownBlock) =>
  block.kind === 'checklist' || block.kind === 'list-item';

export function ownsMarkdownSurface(view: EditorView, hit: Element) {
  return (
    hit.closest('.cm-editor') === view.dom ||
    hit.closest('.cm-table-widget')?.closest('.cm-editor') === view.dom
  );
}

function painted(el: Element | null | undefined): DOMRect | null {
  const rect = el?.getBoundingClientRect();
  return rect && rect.width > 0 && rect.height > 0 ? rect : null;
}

const textMetricsContexts = new WeakMap<Document, CanvasRenderingContext2D>();

/** The font box includes empty space above and below the glyphs. Get the painted bounds
 * of this text run up to the first visual wrap. */
function inkBounds(node: Node, start: number, rect: DOMRect) {
  const el = node.parentElement;
  const doc = el?.ownerDocument;
  const win = doc?.defaultView;
  if (!el || !doc || !win?.getComputedStyle || !win.HTMLCanvasElement) return null;
  let ctx = textMetricsContexts.get(doc);
  if (!ctx) {
    ctx = doc.createElement('canvas').getContext('2d') ?? undefined;
    if (!ctx) return null;
    textMetricsContexts.set(doc, ctx);
  }
  const style = win.getComputedStyle(el);
  ctx.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
  const text = node.textContent ?? '';
  const range = doc.createRange();
  range.setStart(node, start);
  range.setEnd(node, text.length);
  let end = text.length;
  if (range.getClientRects().length > 1) {
    let lo = start + (text.codePointAt(start)! > 0xffff ? 2 : 1),
      hi = end;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      range.setEnd(node, mid);
      if (range.getClientRects().length === 1) lo = mid;
      else hi = mid - 1;
    }
    end = lo;
  }
  const m = ctx.measureText(text.slice(start, end));
  const baseline = rect.bottom - m.fontBoundingBoxDescent;
  const top = baseline - m.actualBoundingBoxAscent;
  const bottom = baseline + m.actualBoundingBoxDescent;
  return Number.isFinite(top) && Number.isFinite(bottom) && bottom > top ? { top, bottom } : null;
}

interface TextLine {
  rect: DOMRect;
  ink: { top: number; bottom: number } | null;
}

/** Start at the first rendered letter and include the visible text runs on that row.
 * List markers, folding controls and Markdown source punctuation never anchor the grip. */
function firstTextLine(el: Element | null): TextLine | null {
  if (!el) return null;
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, 4 /* SHOW_TEXT */);
  let line: TextLine | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (
      node.parentElement?.closest(
        '.cm-formatting, .cm-indent, .cm-widgetBuffer, .cm-transparent, .cm-fold-indicator, .HyperMD-footnote .cm-hmd-footnote, .cm-list-bullet, .list-bullet, .list-number, [aria-hidden="true"]',
      )
    )
      continue;
    const text = node.nodeValue ?? '';
    const start = text.search(/\S/u);
    if (start < 0) continue;
    const range = doc.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + (text.codePointAt(start)! > 0xffff ? 2 : 1));
    const rect = Array.from(range.getClientRects()).find((r) => r.width > 0 && r.height > 0);
    if (!rect) continue;
    if (line && rect.top >= line.rect.bottom) break;
    const ink = inkBounds(node, start, rect);
    if (!line) line = { rect, ink };
    else if (ink) {
      line.ink = line.ink
        ? { top: Math.min(line.ink.top, ink.top), bottom: Math.max(line.ink.bottom, ink.bottom) }
        : ink;
    }
  }
  return line;
}

const widgetSelector =
  '.buba-page-block-link, .cm-table-widget, .cm-embed-block, .internal-embed, .mermaid, .math-block';

function renderedLine(view: EditorView, pos: number) {
  const at = view.domAtPos(pos);
  let node: Node | null = at.node;
  if (node === view.contentDOM) node = node.childNodes?.[at.offset] ?? null;
  const el = node?.nodeType === 1 ? (node as Element) : node?.parentElement;
  return el?.closest('.cm-line, ' + widgetSelector) ?? null;
}

export function renderedAt(view: EditorView, block: MarkdownBlock): Element | null {
  const line = renderedLine(view, block.from);
  const selector =
    block.kind === 'table'
      ? '.cm-table-widget'
      : block.kind === 'code'
        ? '.mermaid'
        : block.kind === 'image' || block.kind === 'embed' || block.kind === 'math' || block.kind === 'html'
          ? widgetSelector
          : null;
  // A block widget can replace every source character: domAtPos may then return the
  // surrounding cm-content. Match by the native widget position rather than picking the
  // first video/table on the page.
  if (selector) {
    const owned = line?.matches(selector) ? line : line?.querySelector(selector);
    if (owned) return owned;
    for (const candidate of view.contentDOM.querySelectorAll(selector)) {
      if (!ownsMarkdownSurface(view, candidate)) continue;
      const pos = view.posAtDOM(candidate);
      if (pos >= block.from && pos <= block.to) return candidate;
    }
  }
  if (block.kind === 'code') {
    const start = view.state.doc.lineAt(block.from);
    if (/^\s*(?:`{3,}|~{3,})/.test(start.text)) {
      for (let n = start.number + 1; n <= view.state.doc.lineAt(block.to).number; n++) {
        const next = view.state.doc.line(n);
        if (!next.text.trim()) continue;
        return renderedLine(view, Math.min(next.from + 1, next.to)) ?? line;
      }
    }
  }
  return line;
}

function selfOrChild(el: Element | null, selector: string) {
  return el?.matches(selector) ? el : el?.querySelector(selector);
}

/** Bounds are CSS pixels in the native window, like PointerEvent.clientX/Y. Use CM height
 * only for unmounted text and as the extent of multi-line blocks and list subtrees. */
export function blockGeometry(view: EditorView, block: MarkdownBlock) {
  // At an empty separator CM may return the adjacent widget for domAtPos.
  const line = block.kind === 'blank' ? null : renderedAt(view, block);
  const rail = (line ?? view.contentDOM).getBoundingClientRect();
  const cmTop = view.documentTop + view.lineBlockAt(block.from).top;
  const cmBottom = view.documentTop + view.lineBlockAt(Math.max(block.from, block.to - 1)).bottom;
  const table = block.kind === 'table' || block.kind === 'html' ? selfOrChild(line, 'table') : null;
  // The PDF's canvas is one page of a taller viewer; a note embed can itself contain
  // videos and images. Use the frame for composite embeds and the actual player for media.
  let media: Element | null | undefined;
  if (block.kind === 'image' || block.kind === 'embed' || block.kind === 'math' || block.kind === 'rule') {
    media =
      selfOrChild(line, '.buba-page-block-link,.pdf-embed,.canvas-embed,.bases-embed') ??
      selfOrChild(line, 'img:not(.cm-widgetBuffer),video,audio,iframe,hr,mjx-container') ??
      selfOrChild(line, '.internal-embed,.math-block,.cm-embed-block');
  } else if (block.kind === 'code') {
    const diagram = selfOrChild(line, '.mermaid');
    if (diagram) media = diagram.closest('.cm-embed-block.cm-lang-mermaid') ?? diagram;
  }
  const object = painted(table) ?? painted(media);
  const markerRects =
    isMarkdownItem(block) && line
      ? Array.from(line.querySelectorAll('input.task-list-item-checkbox, .list-number, .list-bullet'), (el) =>
          painted(el),
        ).filter((r): r is DOMRect => !!r)
      : [];
  // A numbered task can show both "10." and its checkbox. Its outer rail starts
  // before both; only an unwrapped source marker needs the formatting span fallback.
  const itemMarker =
    markerRects.sort((a, b) => a.left - b.left)[0] ??
    (isMarkdownItem(block) ? painted(line?.querySelector('.cm-formatting-list:not(.cm-indent)')) : null);
  const notePreview = media?.matches('.markdown-embed')
    ? media.querySelector('.markdown-preview-view')
    : null;
  const run = notePreview ? firstTextLine(notePreview) : object ? null : firstTextLine(line ?? null);
  const glyph = run?.rect;
  // The raised label of a footnote stays to the right of the grip, but the ordinary
  // text after it provides the baseline (as a checkbox does for a task).
  const footnoteMarker = line?.matches('.HyperMD-footnote')
    ? painted(line.querySelector('.cm-hmd-footnote'))
    : null;
  // The grip follows the first reading line; the drop target still covers the whole widget.
  const header = media?.querySelector(
    '.buba-link-row-icon, .buba-base-embed-heading .buba-base-document-icon, .bases-header .bases-toolbar-item svg, .pdf-toolbar, .markdown-embed-title, .embed-title',
  );
  const first = painted(table?.querySelector('tr')) ?? object ?? glyph ?? itemMarker ?? footnoteMarker;
  const firstTop = first?.top ?? cmTop;
  const firstBottom =
    first?.bottom ?? (block.kind === 'blank' ? cmBottom : Math.min(cmBottom, cmTop + view.defaultLineHeight));
  const grip = painted(header) ?? (notePreview && glyph) ?? first;
  const gripInk = grip === glyph ? run?.ink : null;
  const gripTop = gripInk?.top ?? grip?.top ?? firstTop;
  const gripBottom =
    object && grip === object && !media?.matches('audio')
      ? Math.min(object.bottom, gripTop + view.defaultLineHeight)
      : (gripInk?.bottom ?? grip?.bottom ?? firstBottom);
  const left = itemMarker?.left ?? object?.left ?? footnoteMarker?.left ?? glyph?.left ?? rail.left;
  // Indent the inside target to the visible text of its parent (also for ordered and
  // custom task markers). A marker-only, empty item has the same native content inset.
  const childLeft =
    glyph && glyph.left > left ? glyph.left : (itemMarker?.right ?? left) + view.defaultCharacterWidth;
  return {
    anchor: table ?? media ?? line,
    // Indentation applies to insertion markers only. Every grip uses the same editor rail.
    railLeft: view.contentDOM.getBoundingClientRect().left,
    top: firstTop,
    bottom: Math.max(firstBottom, object?.bottom ?? cmBottom),
    firstTop,
    firstBottom,
    gripTop,
    gripBottom,
    gripInkHeight: gripInk ? gripInk.bottom - gripInk.top : null,
    handleY: (gripTop + gripBottom) / 2,
    left,
    childLeft,
    width: Math.max(1, view.contentDOM.getBoundingClientRect().right - left),
  };
}

/** During asynchronous layout a PDF or embedded base can already be painted much taller than
 * the CM height map. Inside the left rail probe horizontally into the mounted widget first. */
export function markdownPositionAt(view: EditorView, x: number, y: number, inside: boolean): number {
  const bounds = view.contentDOM.getBoundingClientRect();
  const probeX = inside ? x : Math.min(bounds.right - 1, Math.max(bounds.left + 1, x + markdownRailWidth));
  const hit = view.dom.ownerDocument.elementFromPoint(probeX, y);
  const widget = hit?.closest(widgetSelector);
  if (widget && view.dom.contains(widget) && ownsMarkdownSurface(view, widget)) return view.posAtDOM(widget);
  // Snap to the physical editor row actually hit. posAtCoords may return the start
  // of the next row at a narrow marker or at the end of an indented label.
  const line = hit?.closest('.cm-line');
  if (inside && line && line.parentElement === view.contentDOM) return view.posAtDOM(line, 0);
  return inside ? view.posAtCoords({ x, y }, false) : view.lineBlockAtHeight(y - view.documentTop).from;
}

export function markdownDropAt(
  view: EditorView,
  text: string,
  x: number,
  y: number,
  source?: MarkdownBlock,
): MarkdownDropTarget | null {
  const hit = view.dom.ownerDocument.elementFromPoint(x, y);
  if (!hit) return null;
  const inside = ownsMarkdownSurface(view, hit);
  const page = view.dom.closest('.buba-base-page');
  if (!inside && !(page && hit.closest('.buba-base-page') === page && hit.contains(view.dom))) return null;
  const box = view.dom.getBoundingClientRect();
  if (y < box.top || y >= box.bottom || x < box.left - markdownRailWidth || x > box.right) return null;
  const pos = markdownPositionAt(view, x, y, inside);
  let block = markdownBlockAt(text, pos);
  if (!block || block.separator) return null;
  let geometry = blockGeometry(view, block);
  if (block.kind === 'blank') {
    if (
      !inside &&
      (x < Math.min(geometry.railLeft, geometry.left) - markdownRailWidth || x > geometry.left + 2)
    )
      return null;
    const movingBlank = source?.kind === 'blank';
    const after = movingBlank && y >= geometry.handleY;
    const parent = block.parentFrom === undefined ? null : markdownBlockAt(text, block.parentFrom);
    const left = parent ? blockGeometry(view, parent).childLeft : geometry.left;
    // A content drop fills this exact row. A blank drop keeps both rows, so
    // the insertion edge is chosen by the half of the target under the pointer.
    return {
      block,
      side: after ? 'after' : 'before',
      edge: movingBlank ? (after ? geometry.bottom : geometry.top) : geometry.handleY,
      left,
      width: Math.max(1, geometry.left + geometry.width - left),
      depth: block.depth ?? 0,
    };
  }
  let side: MarkdownDropTarget['side'];
  if (isMarkdownItem(block)) {
    const quarter = (geometry.firstBottom - geometry.firstTop) / 4;
    if (
      x >= geometry.childLeft - 2 &&
      y >= geometry.firstTop + quarter &&
      y <= geometry.firstBottom - quarter
    )
      side = 'inside';
    else side = y < (geometry.firstTop + geometry.firstBottom) / 2 ? 'before' : 'after';
  } else side = y < (geometry.top + geometry.bottom) / 2 ? 'before' : 'after';
  // Moving left across the space between two actual markers addresses the ancestor's
  // sibling level; no guessed tab widths or maximum nesting depth.
  while (block.parentFrom !== undefined) {
    const parent = markdownBlockAt(text, block.parentFrom);
    if (!parent || parent.from === block.from) break;
    const outer = blockGeometry(view, parent);
    if (x >= (geometry.left + outer.left) / 2 || geometry.left <= outer.left) break;
    if (side === 'inside') side = 'after';
    block = parent;
    geometry = outer;
  }
  if (
    !inside &&
    (x < Math.min(geometry.railLeft, geometry.left) - markdownRailWidth || x > geometry.left + 2)
  )
    return null;
  const left = side === 'inside' ? geometry.childLeft : geometry.left;
  let edge = side === 'before' ? geometry.top : geometry.bottom;
  if (side === 'inside') {
    const insertion = markdownItemInsertion(text, block);
    if (!insertion) return null;
    if (insertion.pos < block.to) {
      const next = markdownBlockAt(text, insertion.pos);
      if (next) edge = blockGeometry(view, next).top;
    }
  }
  return {
    block,
    side,
    left,
    width: Math.max(1, geometry.left + geometry.width - left),
    edge,
    depth: (block.depth ?? 0) + (side === 'inside' ? 1 : 0),
  };
}
