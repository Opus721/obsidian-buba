import { Modal, Notice, setIcon, setTooltip, type App } from 'obsidian';
import { mermaidMarkdown } from '../core/bases/mermaid-markdown.ts';
import { t } from '../core/i18n/dict/bases-mermaid-viewer.ts';
import { DOUBLE_TAP_MS, DOUBLE_TAP_PX, TAP_SLOP_PX, refitView, type Frame } from '../core/viewer/pinch.ts';
import { TAP_HOLD_MS } from '../core/viewer/tap.ts';
import {
  fitView,
  panBy,
  wheelFactor,
  zoomAt,
  type Point,
  type Size,
  type ViewState,
} from '../core/viewer/zoom.ts';
import { copyMermaidText } from './mermaid-copy.ts';
import { markBubaModal } from '../platform/ui/buba-modal.ts';
import { setCrossIcon } from '../platform/ui/cross-icon.ts';

function label(button: HTMLButtonElement, text: string): void {
  button.setAttribute('aria-label', text);
  setTooltip(button, text);
}

/** A pinch can suppress Chromium's next compatibility click. Own just the three toolbar buttons'
 * touch releases. Mouse, keyboard and assistive technology still use their normal click. */
function toolbarTouch(container: HTMLElement, bar: HTMLElement): void {
  let press: {
    button: HTMLButtonElement;
    id: number;
    x: number;
    y: number;
    time: number;
    valid: boolean;
  } | null = null;
  container.addEventListener(
    'touchstart',
    (event) => {
      if (press) {
        press.valid = false;
        return;
      }
      const button = (event.target as Element | null)?.closest?.('button');
      const touch = event.changedTouches[0];
      if (!button || !bar.contains(button) || !touch) return;
      press = {
        button,
        id: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        time: event.timeStamp,
        valid: event.touches.length === 1,
      };
    },
    { capture: true, passive: true },
  );
  const moved = (touch: Touch) =>
    !press || Math.hypot(touch.clientX - press.x, touch.clientY - press.y) >= TAP_SLOP_PX;
  container.addEventListener(
    'touchmove',
    (event) => {
      if (!press) return;
      const touch = Array.from(event.touches).find((finger) => finger.identifier === press?.id);
      if (!touch || event.touches.length !== 1 || moved(touch)) press.valid = false;
    },
    { capture: true, passive: true },
  );
  container.addEventListener(
    'touchcancel',
    () => {
      press = null;
    },
    { capture: true, passive: true },
  );
  container.addEventListener(
    'touchend',
    (event) => {
      if (!press) return;
      const touch = Array.from(event.changedTouches).find((finger) => finger.identifier === press?.id);
      if (!touch) return;
      const { button, valid, time } = press;
      const tap =
        valid &&
        !event.touches.length &&
        event.timeStamp - time < TAP_HOLD_MS &&
        !moved(touch) &&
        button.contains(bar.ownerDocument.elementFromPoint(touch.clientX, touch.clientY));
      press = null;
      // Even an interrupted press can end with a browser-generated click (e.g. a long hold).
      if (!event.cancelable) return;
      event.preventDefault();
      if (tap) button.click();
    },
    { capture: true, passive: false },
  );
}
function diagramStage(stage: HTMLElement, artwork: HTMLElement, size: Size): ResizeObserver {
  let frame: Frame;
  let view: ViewState;
  const apply = (next: ViewState): void => {
    view = next;
    artwork.setCssStyles({
      width: `${size.width * view.scale}px`,
      height: `${size.height * view.scale}px`,
      transform: `translate(${view.x}px, ${view.y}px)`,
    });
  };
  const resize = (): void => {
    const box = { width: stage.clientWidth, height: stage.clientHeight };
    if (!box.width || !box.height) return;
    const next = { size, box, fit: fitView(size, box) };
    apply(frame ? refitView(view, frame, next) : next.fit);
    frame = next;
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  const point = (event: MouseEvent): Point => {
    const rect = stage.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  stage.addEventListener(
    'wheel',
    (event) => {
      if (!frame) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frame.box.height : 1;
      apply(zoomAt(view, wheelFactor(event.deltaY * unit), point(event)));
    },
    { passive: false },
  );
  stage.addEventListener('dblclick', (event) => {
    event.preventDefault();
    if (frame) apply(frame.fit);
  });
  stage.addEventListener('keydown', (event) => {
    if (!frame || event.ctrlKey || event.metaKey || event.altKey) return;
    const center = { x: frame.box.width / 2, y: frame.box.height / 2 };
    switch (event.key) {
      case '=':
      case '+':
        apply(zoomAt(view, 1.25, center));
        break;
      case '-':
        apply(zoomAt(view, 1 / 1.25, center));
        break;
      case '0':
      case 'Home':
        apply(frame.fit);
        break;
      case 'ArrowLeft':
        apply(panBy(view, 48, 0));
        break;
      case 'ArrowRight':
        apply(panBy(view, -48, 0));
        break;
      case 'ArrowUp':
        apply(panBy(view, 0, 48));
        break;
      case 'ArrowDown':
        apply(panBy(view, 0, -48));
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  });
  const pointers = new Map<number, Point>();
  type Tap = Point & { time: number };
  let tap: Tap | null = null;
  let previousTap: Tap | null = null;
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  stage.addEventListener('pointerdown', (e) => {
    if (!frame || (e.button !== 0 && e.button !== 1)) return;
    const at = point(e);
    pointers.set(e.pointerId, at);
    tap = e.pointerType === 'touch' && pointers.size === 1 ? { ...at, time: e.timeStamp } : null;
    if (!tap) previousTap = null;
    stage.setPointerCapture(e.pointerId);
    stage.addClass('is-dragging');
    stage.focus({ preventScroll: true });
    e.preventDefault();
  });
  stage.addEventListener('pointermove', (e) => {
    const before = pointers.get(e.pointerId);
    if (!before) return;
    const after = point(e);
    pointers.set(e.pointerId, after);
    if (tap && distance(tap, after) >= TAP_SLOP_PX) tap = previousTap = null;
    if (pointers.size === 1) {
      apply(panBy(view, after.x - before.x, after.y - before.y));
    } else if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== e.pointerId)![1];
      const from = middle(before, other);
      const to = middle(after, other);
      const oldDistance = distance(before, other);
      const newDistance = distance(after, other);
      if (oldDistance && newDistance)
        apply(panBy(zoomAt(view, newDistance / oldDistance, from), to.x - from.x, to.y - from.y));
    }
  });
  const endPointer = (e: PointerEvent): void => {
    if (!pointers.delete(e.pointerId)) return;
    stage.toggleClass('is-dragging', pointers.size > 0);
    const at = point(e);
    if (
      e.type === 'pointerup' &&
      tap &&
      e.timeStamp - tap.time < TAP_HOLD_MS &&
      distance(tap, at) < TAP_SLOP_PX
    ) {
      if (
        previousTap &&
        e.timeStamp - previousTap.time < DOUBLE_TAP_MS &&
        distance(previousTap, at) < DOUBLE_TAP_PX
      ) {
        apply(frame.fit);
        previousTap = null;
      } else previousTap = { ...at, time: e.timeStamp };
    } else previousTap = null;
    tap = null;
  };
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('lostpointercapture', endPointer);
  stage.addEventListener('pointercancel', endPointer);
  return observer;
}

class MermaidViewer extends Modal {
  readonly #source: string;
  readonly #opener: HTMLElement;
  readonly #svg: SVGSVGElement | null;
  #keyboard: boolean;
  #placeholder?: HTMLElement;
  #observer?: ResizeObserver;

  constructor(app: App, source: string, opener: HTMLElement, keyboard: boolean) {
    super(app);
    this.#source = source;
    this.#opener = opener;
    this.#keyboard = keyboard;
    // Only Obsidian's rendered diagram. Permission prompts and editor action icons are never diagrams.
    this.#svg = opener.querySelector('.mermaid > svg:not(.svg-icon)');
    markBubaModal(this, { sheet: false });
  }

  override onOpen(): void {
    this.modalEl.addClass('buba-mermaid-fullscreen');
    const navigation = (keyboard: boolean) => {
      this.#keyboard = keyboard;
      this.modalEl.toggleClass('is-pointer-navigation', !keyboard);
    };
    navigation(this.#keyboard);
    this.containerEl.addEventListener('keydown', () => navigation(true), true);
    this.containerEl.addEventListener('pointerdown', () => navigation(false), true);
    this.modalEl.setAttribute('aria-label', t('title'));
    const bar = this.contentEl.createDiv({ cls: 'buba-mermaid-actions buba-mermaid-viewer-actions' });
    const button = (action: string) =>
      bar.createEl('button', { cls: 'clickable-icon', attr: { type: 'button', 'data-action': action } });
    toolbarTouch(this.containerEl, bar);
    const copy = button('copy');
    setIcon(copy, 'copy');
    const toggle = button('source');
    const close = button('close');
    label(close, t('close'));
    setCrossIcon(close);
    close.addEventListener('click', () => this.close());
    const stage = this.contentEl.createDiv({
      cls: 'buba-mermaid-stage',
      attr: { tabindex: '0', role: 'region', 'aria-label': t('controls') },
    });
    const source = this.contentEl.createEl('pre', {
      cls: 'buba-mermaid-source',
      text: this.#source,
      attr: { tabindex: '0' },
    });
    const svg = this.#svg;
    if (svg && svg.parentElement) {
      // Borrow the original, keeping its marker/filter IDs and Obsidian's Mermaid styles intact.
      // A placeholder keeps the editor's scroll position while this modal owns the diagram.
      const drawn = svg.getBoundingClientRect();
      const box = svg.viewBox.baseVal;
      const size =
        box.width > 0 && box.height > 0 ? box : { width: drawn.width || 1, height: drawn.height || 1 };
      const placeholder = svg.parentElement.createDiv();
      placeholder.className = 'buba-mermaid-viewer-placeholder';
      placeholder.setCssStyles({ width: `${drawn.width}px`, height: `${drawn.height}px` });
      svg.replaceWith(placeholder);
      this.#placeholder = placeholder;
      const artwork = stage.createDiv({ cls: 'buba-mermaid-artwork mermaid' });
      artwork.inert = true;
      artwork.append(svg);
      this.#observer = diagramStage(stage, artwork, size);
    }
    const setMode = (showSource: boolean): void => {
      stage.hidden = showSource;
      source.hidden = !showSource;
      label(copy, t(showSource ? 'copySource' : 'copyDiagram'));
      label(toggle, t(showSource ? 'showDiagram' : 'showSource'));
      setIcon(toggle, showSource ? 'workflow' : 'code-xml');
    };
    const ready = !!this.#placeholder;
    setMode(!ready);
    toggle.disabled = !ready;
    if (!ready) new Notice(t('waiting'));
    toggle.addEventListener('click', () => setMode(!!source.hidden));
    copy.addEventListener('click', () => {
      void copyMermaidText(copy, source.hidden ? mermaidMarkdown(this.#source) : this.#source);
    });
  }

  override open(): void {
    super.open();
    this.contentEl
      .querySelector<HTMLElement>('.buba-mermaid-stage:not([hidden]), .buba-mermaid-source:not([hidden])')
      ?.focus({ preventScroll: true });
  }

  override onClose(): void {
    this.#observer?.disconnect();
    const placeholder = this.#placeholder;
    if (placeholder && this.#svg) {
      if (placeholder.parentElement?.querySelector(':scope > svg')) placeholder.remove();
      else placeholder.replaceWith(this.#svg);
    }
    this.contentEl.empty();
    if (this.#keyboard)
      this.#opener
        .querySelector<HTMLElement>('.buba-mermaid-actions > button[data-action="open"]')
        ?.focus({ preventScroll: true });
  }
}

export function openMermaidViewer(app: App, source: string, opener: HTMLElement, keyboard: boolean): void {
  new MermaidViewer(app, source, opener, keyboard).open();
}
