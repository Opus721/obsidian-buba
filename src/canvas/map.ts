// One map for one open canvas: a button in the canvas's own control column and a panel in its corner.
// The map listens to the canvas's own frame loop (requestFrame) instead of polling, so a still canvas costs nothing.
import { setIcon, setTooltip } from 'obsidian';
import type { CanvasLike } from '../platform/canvas-live.ts';
import {
  anchor,
  boxOf,
  contains,
  fitBox,
  mix,
  mixText,
  pad,
  toMap,
  toWorld,
  union,
  wheelPixels,
  zoomFromPercent,
  zoomPercent,
  type Box,
  type Fit,
} from '../core/canvas-map.ts';
import { t } from '../core/i18n/dict/canvas.ts';
import './map.css';

interface Shape {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

interface Model {
  groups: (Shape & { label: string })[];
  cards: (Shape & { selected: boolean })[];
  edges: { x1: number; y1: number; x2: number; y2: number; color: string }[];
  box: Box | null;
}

interface Palette {
  card: string;
  group: string;
  edge: string;
  accent: string;
  label: string;
  background: string;
  font: string;
  colors: Map<string, string>;
}

/** Padding inside the panel, px: cards at the edge of the canvas keep off the panel's rounded corners. */
const INSET = 8;
/*                                                                                                        */
const SMALL_VIEW = 6;
/** Wheel pixels per one step of Obsidian's zoom (log2 of the scale), as the canvas itself counts them. */
const WHEEL_PER_ZOOM_STEP = 300;
/** A press that moves less than this, px, is a click: the canvas glides to the spot instead of jumping with the hand. */
const CLICK_SLOP = 4;
/** A colour no theme uses: tells an unresolved variable from a real colour. */
const SENTINEL = 'rgb(1, 2, 3)';
/** Group names on the map, px. */
const LABEL_SIZE = 10.5;
/** Between the panel and the edge of the canvas, or anything Obsidian lays over the canvas's bottom, px. */
const GAP = 8;
/**
 * What Obsidian lays over the bottom of a canvas: the status bar (computer), the phone's navigation bar and toolbar,
 * the canvas's own card menu. The panel stands above whichever of them it would otherwise sit on.
 */
const BOTTOM_OBSTACLES = ['.status-bar', '.mobile-navbar', '.mobile-toolbar', '.canvas-card-menu'];

export class CanvasMap {
  /** The window the pending repaint was asked from: a canvas tab can move between Obsidian windows. */
  private frameWin: Window | null = null;
  private readonly group: HTMLElement | null;
  private readonly button: HTMLElement | null;
  private readonly controls: HTMLElement | null;
  private readonly panel: HTMLElement;
  private readonly surface: HTMLCanvasElement;
  private readonly zoomField: HTMLInputElement;
  /** Escape was pressed in the zoom field: leaving it puts the current value back instead of applying the text. */
  private zoomCancelled = false;
  private readonly resize: ResizeObserver;
  /** requestFrame as this canvas had it as its own property before the map, if it had one. */
  private readonly ownRequestFrame: CanvasLike['requestFrame'] | null;
  private readonly wrapper: CanvasLike['requestFrame'];
  private open = false;
  private frame = 0;
  private hash = 0;
  private model: Model = { groups: [], cards: [], edges: [], box: null };
  private palette: Palette | null = null;
  /** Grows each time the colours are read again: the cached layer is redrawn in the new colours. */
  private paletteVersion = 0;
  /** Cards, groups, links and names, drawn once per change (see paint). */
  private readonly layer: HTMLCanvasElement;
  private layerKey = '';
  private fit: Fit | null = null;
  /** While a finger or the mouse is on the map, the map's scale stays put: the frame must not slide under it. */
  private frozen: Fit | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private drag: { grabX: number; grabY: number; startX: number; startY: number; moved: boolean } | null =
    null;
  private pinch: number | null = null;
  private destroyed = false;
  private readonly canvas: CanvasLike;
  private readonly onToggle: () => void;

  constructor(canvas: CanvasLike, initiallyOpen: boolean, onToggle: () => void) {
    this.canvas = canvas;
    this.onToggle = onToggle;
    const wrapper = canvas.wrapperEl;

    const controls = canvas.canvasControlsEl ?? wrapper.querySelector<HTMLElement>('.canvas-controls');
    if (controls) {
      this.group = controls.createDiv({ cls: 'canvas-control-group mod-raised buba-canvas-map-control' });
      this.button = this.group.createDiv({ cls: 'canvas-control-item' });
      setIcon(this.button, 'map');
      setTooltip(this.button, t('mapToggle'), { placement: 'left' });
      this.button.setAttr('aria-label', t('mapToggle'));
      this.button.addEventListener('click', () => this.onToggle());
    } else {
      this.group = null;
      this.button = null;
    }

    // Beside the canvas, not inside it: the canvas takes every pointerdown inside its wrapper before anyone else
    // (a right or middle press there starts its own pan, which the map would never let finish).
    this.panel = createDiv({ cls: 'buba-canvas-map' });
    wrapper.after(this.panel);
    this.panel.setAttr('aria-label', t('mapLabel'));
    this.surface = this.panel.createEl('canvas');
    this.layer = createEl('canvas');
    // The zoom in percent under the map: shows the canvas's scale and takes a typed one.
    const bar = this.panel.createDiv({ cls: 'buba-canvas-map-bar' });
    bar.createSpan({ cls: 'buba-canvas-map-bar-label', text: t('mapZoom') });
    this.zoomField = bar.createEl('input', {
      cls: 'buba-canvas-map-zoom',
      type: 'text',
      attr: { inputmode: 'decimal', spellcheck: 'false', autocomplete: 'off', 'aria-label': t('mapZoom') },
    });
    setTooltip(this.zoomField, t('mapZoomHint'), { placement: 'top' });
    this.listen();

    this.controls = controls;
    this.resize = new ResizeObserver(() => {
      this.place();
      this.schedule();
    });
    this.resize.observe(wrapper);

    // The canvas calls requestFrame for every change worth a repaint: a pan, a zoom step, a moved, added,
    // removed or recoloured card, a new selection. Wrapping it on this one canvas tells the map the same.
    // Without an own property the canvas's class method is looked up on every call, so a plugin that patches the
    // class later still runs. The map's part never throws: it runs inside the canvas's own frame loop.
    const own = Object.prototype.hasOwnProperty.call(canvas, 'requestFrame') ? canvas.requestFrame : null;
    this.ownRequestFrame = own;
    const notify = (): void => {
      try {
        this.schedule();
      } catch (error) {
        console.error('Buba: canvas map could not schedule a repaint', error);
      }
    };
    this.wrapper = function (this: CanvasLike, ...args: unknown[]) {
      const original = own ?? (Object.getPrototypeOf(this) as CanvasLike).requestFrame;
      const result = original.apply(this, args);
      notify();
      return result;
    };
    canvas.requestFrame = this.wrapper;

    this.setOpen(initiallyOpen);
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.button?.toggleClass('is-active', open);
    this.button?.setAttr('aria-pressed', String(open));
    this.panel.toggleClass('is-open', open);
    if (open) {
      this.place();
      this.palette = null;
      this.hash = 0;
      this.schedule();
    }
  }

  /** The status bar or the card menu may have moved (another tab, another pane): the panel finds its corner again. */
  relayout(): void {
    if (this.open && !this.destroyed) this.place();
  }

  /**
   * The panel stands in the bottom right corner of the canvas, its right edge in line with the canvas's own
   * control column, and above whatever Obsidian lays over the bottom of the canvas (BOTTOM_OBSTACLES).
   */
  private place(): void {
    const parent = this.panel.offsetParent ?? this.canvas.wrapperEl;
    const box = parent.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const column = this.controls?.getBoundingClientRect();
    const end = column?.width && column.right <= box.right ? Math.max(box.right - column.right, 0) : GAP;
    const right = box.right - end;
    const left = right - this.panel.offsetWidth;
    let bottom = GAP;
    const doc = this.panel.doc;
    for (const selector of BOTTOM_OBSTACLES) {
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>(selector))) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        // Only what shares the panel's columns and reaches into the bottom of the canvas pushes it up.
        if (r.left >= right || r.right <= left || r.bottom <= box.top || r.top >= box.bottom) continue;
        if (r.top < box.top + box.height / 2) continue;
        bottom = Math.max(bottom, box.bottom - r.top + GAP);
      }
    }
    this.panel.setCssProps({
      '--buba-map-end': `${Math.round(end)}px`,
      '--buba-map-bottom': `${Math.round(bottom)}px`,
    });
  }

  /** Theme or accent changed: colours are read again on the next paint. */
  refreshColors(): void {
    this.palette = null;
    this.schedule();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.frame) this.frameWin?.cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    // Taken back only if nobody wrapped it after the map; otherwise the map's wrapper stays as a plain pass-through.
    if (this.canvas.requestFrame === this.wrapper) {
      if (this.ownRequestFrame) this.canvas.requestFrame = this.ownRequestFrame;
      else delete (this.canvas as Partial<CanvasLike>).requestFrame;
    }
    this.group?.remove();
    this.panel.remove();
  }

  private schedule(): void {
    if (!this.open || this.destroyed) return;
    const win = this.panel.win;
    if (this.frame) {
      if (this.frameWin === win) return;
      // The tab moved to another window: a frame asked from the old one may never come.
      this.frameWin?.cancelAnimationFrame(this.frame);
    }
    this.frameWin = win;
    this.frame = win.requestAnimationFrame(() => {
      this.frame = 0;
      this.frameWin = null;
      this.paint();
    });
  }

  // ---------- reading the canvas ----------

  private contentHash(): number {
    const c = this.canvas;
    let h = mix(c.nodes.size, c.edges.size);
    h = mix(h, c.selection?.size ?? 0);
    for (const n of c.nodes.values()) {
      h = mix(h, n.x);
      h = mix(h, n.y);
      h = mix(h, n.width);
      h = mix(h, n.height);
      h = mixText(h, n.color);
      if (typeof n.label === 'string') h = mixText(h, n.label);
      if (c.selection?.has(n)) h = mix(h, 7);
    }
    for (const e of c.edges.values()) {
      h = mixText(h, e.color);
      h = mixText(h, e.from?.node?.id);
      h = mixText(h, e.from?.side);
      h = mixText(h, e.to?.node?.id);
      h = mixText(h, e.to?.side);
    }
    return h;
  }

  private rebuild(): void {
    const c = this.canvas;
    const groups: Model['groups'] = [];
    const cards: Model['cards'] = [];
    for (const n of c.nodes.values()) {
      const data = typeof n.getData === 'function' ? n.getData() : undefined;
      const shape = { x: n.x, y: n.y, width: n.width, height: n.height, color: n.color ?? '' };
      if (data?.type === 'group') groups.push({ ...shape, label: n.label ?? data.label ?? '' });
      else cards.push({ ...shape, selected: c.selection?.has(n) ?? false });
    }
    const edges: Model['edges'] = [];
    for (const e of c.edges.values()) {
      const from = e.from?.node;
      const to = e.to?.node;
      if (!from || !to) continue;
      const a = anchor(from, e.from?.side);
      const b = anchor(to, e.to?.side);
      edges.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, color: e.color ?? '' });
    }
    this.model = { groups, cards, edges, box: boxOf([...groups, ...cards]) };
  }

  private viewport(): Box {
    return this.canvas.getViewportBBox();
  }

  private readPalette(): Palette {
    // The probe's parent has a colour nothing else uses: a value the theme cannot resolve falls back to it.
    const holder = this.panel.createDiv({ cls: 'buba-canvas-map-probe' });
    holder.setCssStyles({ color: SENTINEL });
    const probe = holder.createDiv();
    const read = (...values: string[]): string => {
      for (const value of values) {
        probe.setCssStyles({ color: '' });
        probe.setCssStyles({ color: value });
        const color = this.panel.win.getComputedStyle(probe).color;
        if (color !== SENTINEL) return color;
      }
      return '';
    };
    const colors = new Map<string, string>();
    // Obsidian 1.14 keeps the preset colours as full colours; older versions and some themes as "r, g, b".
    for (let i = 1; i <= 6; i++) {
      const color = read(`var(--canvas-color-${i})`, `rgb(var(--canvas-color-${i}))`);
      if (color) colors.set(String(i), color);
    }
    const faint = read('var(--text-faint)') || 'rgb(128, 128, 128)';
    const palette: Palette = {
      card: faint,
      group: faint,
      edge: faint,
      accent: read('var(--interactive-accent)', 'var(--color-accent)') || faint,
      label: read('var(--text-normal)') || faint,
      // Name backings take the panel's own fill, which differs between computer and phone (map.css).
      background: this.panel.win.getComputedStyle(this.panel).backgroundColor || 'rgb(30, 30, 30)',
      font: this.panel.win.getComputedStyle(this.panel).fontFamily,
      colors,
    };
    holder.remove();
    this.paletteVersion++;
    return palette;
  }

  private colorOf(color: string, fallback: string): string {
    if (!color) return fallback;
    return this.palette?.colors.get(color) ?? color;
  }

  // ---------- painting ----------

  private paint(): void {
    if (!this.open || this.destroyed) return;
    this.showZoom();
    const hash = this.contentHash();
    if (hash !== this.hash || !this.model.box) {
      this.hash = hash;
      this.rebuild();
    }
    const empty = !this.model.box;
    this.panel.toggleClass('is-empty', empty);
    if (empty) return;

    if (!this.palette) this.palette = this.readPalette();
    const palette = this.palette;

    const cssWidth = this.surface.clientWidth;
    const cssHeight = this.surface.clientHeight;
    if (!cssWidth || !cssHeight) return;
    const dpr = this.panel.win.devicePixelRatio || 1;
    const pxWidth = Math.round(cssWidth * dpr);
    const pxHeight = Math.round(cssHeight * dpr);
    if (this.surface.width !== pxWidth) this.surface.width = pxWidth;
    if (this.surface.height !== pxHeight) this.surface.height = pxHeight;
    const ctx = this.surface.getContext('2d');
    if (!ctx) return;

    const view = this.viewport();
    const fit =
      this.frozen ??
      fitBox(
        union(pad(this.model.box as Box, 0.04), view) as Box,
        cssWidth - INSET * 2,
        cssHeight - INSET * 2,
      );
    this.fit = fit;

    // Cards, groups, links and names change rarely; the visible area moves every frame of a pan. The first
    // are drawn once into a layer and copied, so a pan on a big canvas costs one copy and one rectangle.
    const key = [
      this.hash,
      this.paletteVersion,
      fit.scale,
      fit.offsetX,
      fit.offsetY,
      pxWidth,
      pxHeight,
      dpr,
    ].join('|');
    if (key !== this.layerKey) {
      if (this.layer.width !== pxWidth) this.layer.width = pxWidth;
      if (this.layer.height !== pxHeight) this.layer.height = pxHeight;
      const layer = this.layer.getContext('2d');
      if (!layer) return;
      layer.setTransform(dpr, 0, 0, dpr, 0, 0);
      layer.clearRect(0, 0, cssWidth, cssHeight);
      layer.save();
      layer.translate(INSET, INSET);
      this.drawContent(layer, fit, palette);
      layer.restore();
      this.layerKey = key;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pxWidth, pxHeight);
    ctx.drawImage(this.layer, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    ctx.translate(INSET, INSET);

    // What the screen shows now: a tinted area, no frame line.
    const v1 = toMap(fit, view.minX, view.minY);
    const v2 = toMap(fit, view.maxX, view.maxY);
    const w = v2.x - v1.x;
    const h = v2.y - v1.y;
    ctx.fillStyle = palette.accent;
    if (w >= SMALL_VIEW && h >= SMALL_VIEW) {
      ctx.globalAlpha = 0.2;
      ctx.beginPath();
      ctx.roundRect(v1.x, v1.y, w, h, 2);
      ctx.fill();
    } else {
      //                                                                                                        
      //                                                                                                  
      const cx = (v1.x + v2.x) / 2;
      const cy = (v1.y + v2.y) / 2;
      const side = Math.max(w, h, SMALL_VIEW);
      ctx.globalAlpha = 0.45;
      ctx.fillRect(-INSET, Math.round(cy) - 0.5, cssWidth, 1);
      ctx.fillRect(Math.round(cx) - 0.5, -INSET, 1, cssHeight);
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.roundRect(
        cx - Math.max(w, side) / 2,
        cy - Math.max(h, side) / 2,
        Math.max(w, side),
        Math.max(h, side),
        2,
      );
      ctx.fill();
    }
    ctx.restore();
  }

  private drawContent(ctx: CanvasRenderingContext2D, fit: Fit, palette: Palette): void {
    const rect = (s: { x: number; y: number; width: number; height: number }, radius: number): void => {
      const a = toMap(fit, s.x, s.y);
      const w = Math.max(s.width * fit.scale, 1.5);
      const h = Math.max(s.height * fit.scale, 1.5);
      ctx.beginPath();
      ctx.roundRect(a.x, a.y, w, h, Math.min(radius, w / 2, h / 2));
      ctx.fill();
    };

    for (const g of this.model.groups) {
      ctx.fillStyle = this.colorOf(g.color, palette.group);
      ctx.globalAlpha = g.color ? 0.22 : 0.16;
      rect(g, 3);
    }

    ctx.lineWidth = 1;
    for (const e of this.model.edges) {
      const a = toMap(fit, e.x1, e.y1);
      const b = toMap(fit, e.x2, e.y2);
      ctx.strokeStyle = this.colorOf(e.color, palette.edge);
      ctx.globalAlpha = e.color ? 0.8 : 0.55;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    for (const c of this.model.cards) {
      if (c.selected) {
        ctx.fillStyle = palette.accent;
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = this.colorOf(c.color, palette.card);
        ctx.globalAlpha = c.color ? 0.85 : 0.6;
      }
      rect(c, 2);
    }

    // Group names on a small backing of the panel's own colour: readable over the cards they sit on.
    ctx.font = `500 ${LABEL_SIZE}px ${palette.font}`;
    ctx.textBaseline = 'middle';
    for (const g of this.model.groups) {
      if (!g.label) continue;
      const room = g.width * fit.scale - 4;
      if (room < 28 || g.height * fit.scale < LABEL_SIZE + 4) continue;
      const text = clip(ctx, g.label, room - 8);
      if (!text) continue;
      const a = toMap(fit, g.x, g.y);
      const w = ctx.measureText(text).width + 8;
      ctx.globalAlpha = 0.88;
      ctx.fillStyle = palette.background;
      ctx.beginPath();
      ctx.roundRect(a.x + 2, a.y + 2, w, LABEL_SIZE + 5, 3);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = palette.label;
      ctx.fillText(text, a.x + 6, a.y + 2 + (LABEL_SIZE + 5) / 2 + 0.5);
    }
  }

  // ---------- pointer, wheel, pinch ----------

  private listen(): void {
    const el = this.surface;
    // Presses on the map stay on the map: a double click on a canvas makes a new card.
    for (const type of ['click', 'dblclick', 'contextmenu', 'mousedown', 'touchstart'] as const) {
      this.panel.addEventListener(type, (e) => e.stopPropagation());
    }
    this.panel.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e));
    el.addEventListener('lostpointercapture', (e) => this.onUp(e));
    this.panel.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    el.addEventListener('pointermove', (e) => this.hover(e));

    const field = this.zoomField;
    field.addEventListener('focus', () => {
      this.zoomCancelled = false;
      field.value = String(zoomPercent(this.canvas.tZoom));
      field.select();
    });
    field.addEventListener('keydown', (e) => {
      // Typing a number here is not a canvas shortcut.
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        field.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.zoomCancelled = true;
        field.blur();
      }
    });
    field.addEventListener('blur', () => {
      if (!this.zoomCancelled) this.applyZoom(field.value);
      this.zoomCancelled = false;
      this.showZoom();
    });
  }

  /** The canvas's scale in the field, unless the field is being typed in. */
  private showZoom(): void {
    const field = this.zoomField;
    if (field.doc.activeElement === field) return;
    const text = `${zoomPercent(this.canvas.zoom)}\u00a0%`;
    if (field.value !== text) field.value = text;
  }

  /** A typed percentage: the canvas eases to it around the centre of the screen, as its own zoom buttons do. */
  private applyZoom(text: string): void {
    const zoom = zoomFromPercent(text);
    if (zoom === null) return;
    const delta = zoom - this.canvas.tZoom;
    if (Math.abs(delta) < 1e-6) return;
    this.canvas.zoomBy(delta);
  }

  private worldAt(e: { clientX: number; clientY: number }, fit: Fit): { x: number; y: number } {
    const r = this.surface.getBoundingClientRect();
    return toWorld(fit, e.clientX - r.left - INSET, e.clientY - r.top - INSET);
  }

  private onDown(e: PointerEvent): void {
    e.stopPropagation();
    e.preventDefault();
    // Only the main button moves the canvas; a right or middle press on the map does nothing.
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!this.fit) return;
    try {
      this.surface.setPointerCapture(e.pointerId);
    } catch {
      // A pointer the browser no longer tracks: without capture its release could be missed, so it is not followed.
      return;
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.frozen = this.fit;
    this.panel.addClass('is-dragging');

    if (this.pointers.size === 2) {
      this.drag = null;
      this.pinch = this.spread();
      return;
    }
    if (this.pointers.size > 2) return;

    const at = this.worldAt(e, this.fit);
    const view = this.viewport();
    if (contains(view, at.x, at.y)) {
      // Grabbed the visible area: it follows the pointer from where it was taken.
      this.drag = {
        grabX: at.x - this.canvas.x,
        grabY: at.y - this.canvas.y,
        startX: e.clientX,
        startY: e.clientY,
        moved: true,
      };
    } else {
      // Pointed elsewhere: glide there with the canvas's own animation; dragging on keeps following the pointer.
      // A zoom still easing around a point would hold the canvas where it is: it finishes around the centre.
      this.canvas.zoomCenter = null;
      this.canvas.tx = at.x;
      this.canvas.ty = at.y;
      this.canvas.markViewportChanged();
      // A click glides; only a drag past a few pixels switches to following the pointer exactly.
      this.drag = { grabX: 0, grabY: 0, startX: e.clientX, startY: e.clientY, moved: false };
    }
  }

  private onMove(e: PointerEvent): void {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2 && this.pinch !== null) {
      const spread = this.spread();
      if (spread > 0 && this.pinch > 0) this.canvas.zoomBy(Math.log2(spread / this.pinch));
      this.pinch = spread;
      return;
    }
    if (!this.drag || !this.frozen) return;
    if (!this.drag.moved) {
      if (Math.hypot(e.clientX - this.drag.startX, e.clientY - this.drag.startY) < CLICK_SLOP) return;
      this.drag.moved = true;
    }
    const at = this.worldAt(e, this.frozen);
    this.canvas.panTo(at.x - this.drag.grabX, at.y - this.drag.grabY);
  }

  private onUp(e: PointerEvent): void {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.pointers.size === 2) {
      // A third finger lifted: the pinch goes on with the two left, measured from where they are now.
      this.pinch = this.spread();
      return;
    }
    if (this.pointers.size === 1) {
      // One finger left after a pinch: carry on dragging from where it is now.
      this.pinch = null;
      const [p] = this.pointers.values();
      if (p && this.frozen) {
        const at = this.worldAt({ clientX: p.x, clientY: p.y }, this.frozen);
        this.drag = {
          grabX: at.x - this.canvas.x,
          grabY: at.y - this.canvas.y,
          startX: p.x,
          startY: p.y,
          moved: true,
        };
      }
      return;
    }
    if (this.pointers.size > 0) return;
    this.drag = null;
    this.pinch = null;
    this.frozen = null;
    this.panel.removeClass('is-dragging');
    this.schedule();
  }

  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private onWheel(e: WheelEvent): void {
    if (e.target === this.zoomField && this.zoomField.doc.activeElement === this.zoomField) return;
    e.preventDefault();
    e.stopPropagation();
    const px = wheelPixels(e.deltaY, e.deltaMode);
    if (px) this.canvas.zoomBy(-px / WHEEL_PER_ZOOM_STEP);
  }

  /** Over the visible area the cursor is a hand: that part can be taken and moved. */
  private hover(e: PointerEvent): void {
    if (this.pointers.size || !this.fit) return;
    const at = this.worldAt(e, this.fit);
    this.panel.toggleClass('is-over-view', contains(this.viewport(), at.x, at.y));
  }
}

function clip(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + '…').width <= width) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo) + '…' : '';
}
