import { EditorView, ViewPlugin } from '@codemirror/view';
import { Notice, setIcon, setTooltip, type App } from 'obsidian';
import { mermaidBlock, mermaidQuote } from '../core/bases/mermaid-block.ts';
import { splitNote } from '../core/bases/page-text.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { QUOTE_MAX } from '../core/storage/journal.ts';
import { DOUBLE_TAP_MS, TAP_SLOP_PX } from '../core/viewer/pinch.ts';
import { TAP_HOLD_MS } from '../core/viewer/tap.ts';
import { copyMermaidText } from './mermaid-copy.ts';
import { openMermaidViewer } from './mermaid-viewer.ts';

const widget = '.cm-embed-block.cm-lang-mermaid';
const graphic = '.mermaid > svg:not(.svg-icon)';
const nativeEdit = ':scope > .embed-actions .edit-block-button, :scope > .edit-block-button';
const controls =
  'button,a,input,textarea,select,summary,[role="button"],[role="link"],[tabindex]:not([tabindex="-1"]),.clickable,.clickable-icon,.embed-action,.embed-actions,.buba-mermaid-actions';

const actions = [
  ['copy', 'copy', 'mermaidCopy'],
  ['edit', 'pencil', 'mermaidEdit'],
  ['open', 'maximize-2', 'mermaidOpen'],
  ['comment', 'message-square', 'pageCommentOnText'],
  ['delete', 'trash-2', 'mermaidDelete'],
] as const;
type Action = (typeof actions)[number][0];

interface Options {
  app: App;
  writable: () => boolean;
  commentsAvailable: () => boolean;
  comment: (block: HTMLElement, quote: string) => void;
}

/** Resolve the widget against this editor's current document, including duplicate diagrams and
 * unsaved edits. Reject nested embeds: their Markdown belongs to a different note. */
function currentBlock(view: EditorView, block: HTMLElement) {
  if (block.parentElement !== view.contentDOM) return null;
  const i = Array.prototype.indexOf.call(view.contentDOM.childNodes, block);
  const from = view.posAtDOM(block);
  const end = view.posAtDOM(view.contentDOM, i + 1);
  const data = mermaidBlock(view.state.doc.sliceString(from, end));
  return data && { ...data, from, to: from + data.markdown.length };
}

/** One observer on the native editor. Obsidian can complete its SVG after the CodeMirror
 * update that created the widget. Only direct widgets and changes inside them need attention. */
export function mermaidActions(opts: Options) {
  return ViewPlugin.define((view) => {
    const root = view.contentDOM;
    const doc = root.ownerDocument;
    const panels = new WeakMap<HTMLElement, HTMLElement>();
    const writable = () => !view.state.readOnly && view.state.facet(EditorView.editable) && opts.writable();

    function act(block: HTMLElement, action: Action, button?: HTMLButtonElement, keyboard = false): void {
      const data = currentBlock(view, block);
      if (!data || !block.querySelector(graphic)) return;
      if (action === 'copy') {
        if (button) void copyMermaidText(button, data.markdown);
      } else if (action === 'open') {
        openMermaidViewer(opts.app, data.source, block, keyboard);
      } else if (writable()) {
        if (action === 'edit') block.querySelector<HTMLElement>(nativeEdit)?.click();
        if (action === 'comment' && opts.commentsAvailable()) {
          const { body, front } = splitNote(view.state.doc.toString());
          const quote = mermaidQuote(body, data.from - front.length, data.markdown, QUOTE_MAX);
          if (quote) opts.comment(block, quote);
          else new Notice(t('mermaidAmbiguous'));
        }
        if (action === 'delete') {
          const to = data.to < view.state.doc.length ? data.to + 1 : data.to;
          view.dispatch({ changes: { from: data.from, to }, userEvent: 'delete.mermaid' });
          view.focus();
        }
      }
    }

    function sync(block: HTMLElement): void {
      if (block.parentElement !== root) return;
      let panel = panels.get(block);
      // The viewer temporarily owns the original SVG. Keep its opener and keyboard focus target.
      if (panel?.parentElement === block && block.querySelector('.buba-mermaid-viewer-placeholder')) return;
      if (!block.querySelector(graphic) || !currentBlock(view, block)) {
        panel?.remove();
        return;
      }
      if (panel?.parentElement !== block) {
        panel = doc.createElement('div');
        panel.className = 'buba-mermaid-actions';
        panel.contentEditable = 'false';
        panel.setAttribute('role', 'group');
        panel.setAttribute('aria-label', t('insMermaid'));
        for (const [action, icon, label] of actions) {
          const button = doc.createElement('button');
          button.type = 'button';
          button.className = 'clickable-icon';
          button.dataset.action = action;
          button.setAttribute('aria-label', t(label));
          setTooltip(button, t(label));
          setIcon(button, icon);
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            act(block, action, button, event.detail === 0);
          });
          panel.append(button);
        }
        // Keep focus and selection in the native editor until a command takes them.
        panel.addEventListener('mousedown', (event) => event.preventDefault());
        panels.set(block, panel);
        block.prepend(panel);
      }
      const canWrite = writable();
      for (const button of panel.querySelectorAll('button')) {
        switch (button.dataset.action) {
          case 'edit':
            button.hidden = !block.querySelector(nativeEdit);
            button.disabled = !canWrite;
            break;
          case 'comment':
            button.disabled = !canWrite || !opts.commentsAvailable();
            break;
          case 'delete':
            button.disabled = !canWrite;
        }
      }
    }

    function containing(target: EventTarget | null): HTMLElement | null {
      return (target as Element | null)?.closest?.<HTMLElement>(widget) ?? null;
    }
    const refresh = (event: Event) => {
      const block = containing(event.target);
      if (block) sync(block);
    };
    const observer = new MutationObserver((records) => {
      const changed = new Set<HTMLElement>();
      for (const record of records) {
        if (record.target === root) {
          for (const node of record.addedNodes)
            if ((node as Element).matches?.(widget)) changed.add(node as HTMLElement);
        } else {
          const block = containing(record.target);
          if (block && !(record.target as Element).closest('.buba-mermaid-actions')) changed.add(block);
        }
      }
      for (const block of changed) sync(block);
    });
    observer.observe(root, { childList: true, subtree: true });
    for (const block of root.querySelectorAll<HTMLElement>(widget)) sync(block);

    // Track completed primary taps only. A drag, long press, selection, second finger, scroll
    // or a gesture on Obsidian's own zoom/link controls breaks the pair.
    type Tap = { id: number; kind: string; block: HTMLElement; x: number; y: number; time: number };
    let down: Tap | null = null;
    let last: Tap | null = null;
    let releasedMouseBlock: HTMLElement | null = null;
    const reset = () => {
      down = last = null;
      releasedMouseBlock = null;
    };
    const diagram = (target: Element | null) => {
      if (!target) return null;
      const block = containing(target);
      if (!block || panels.get(block)?.parentElement !== block) return null;
      // The rendered frame includes padding and empty space beside a narrow SVG. Its toolbar
      // and interactive descendants keep their own gestures; the focusable SVG is the drawing.
      const control = target.closest(controls);
      return control && control !== block && block.contains(control) && !control.matches(graphic)
        ? null
        : block;
    };
    const far = (tap: Tap, event: PointerEvent) =>
      Math.hypot(tap.x - event.clientX, tap.y - event.clientY) >= TAP_SLOP_PX;
    const second = (block: HTMLElement, event: PointerEvent) =>
      last?.block === block &&
      last.kind === event.pointerType &&
      !far(last, event) &&
      event.timeStamp - last.time <= DOUBLE_TAP_MS;
    const start = (event: PointerEvent) => {
      releasedMouseBlock = null;
      const block = diagram(event.target as Element);
      if (
        !block ||
        !event.isPrimary ||
        event.button !== 0 ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (event.pointerType !== 'mouse' && !doc.getSelection()?.isCollapsed)
      )
        return reset();
      down = {
        id: event.pointerId,
        kind: event.pointerType,
        block,
        x: event.clientX,
        y: event.clientY,
        time: event.timeStamp,
      };
    };
    const move = (event: PointerEvent) => {
      if (down && far(down, event)) reset();
    };
    const finish = (event: PointerEvent) => {
      const tap = down;
      if (
        !tap ||
        tap.id !== event.pointerId ||
        far(tap, event) ||
        // Obsidian captures touch pointers on the zoom container. Hit-test the release point
        // so taps on the graphic still work and releases over a native control stay native.
        tap.block !== diagram(doc.elementFromPoint(event.clientX, event.clientY)) ||
        event.timeStamp - tap.time > TAP_HOLD_MS ||
        (tap.kind !== 'mouse' && !doc.getSelection()?.isCollapsed)
      )
        return reset();
      down = null;
      // The OS decides the mouse double-click interval. Its second mousedown can select an
      // SVG word by default. Native dblclick below distinguishes that from selection by drag.
      if (tap.kind === 'mouse') {
        // A native dblclick already identifies the pair, even if a popover consumed the first press.
        releasedMouseBlock = tap.block;
        last = null;
        return;
      }
      if (second(tap.block, event)) {
        reset();
        event.preventDefault();
        // The modal moves the SVG before touchend. Its compatibility click would hit the
        // backdrop and close the viewer. Cancel only this completed double tap.
        if (tap.kind === 'touch') {
          const released = event.timeStamp;
          doc.addEventListener(
            'touchend',
            (end) => {
              const touch = end.changedTouches[0];
              if (
                touch &&
                end.timeStamp - released <= DOUBLE_TAP_MS &&
                Math.hypot(touch.clientX - tap.x, touch.clientY - tap.y) < TAP_SLOP_PX
              )
                end.preventDefault();
            },
            { ...capture, once: true, passive: false },
          );
        }
        act(tap.block, 'open');
      } else last = { ...tap, time: event.timeStamp };
    };
    const listeners = new AbortController();
    const capture = { capture: true, signal: listeners.signal };
    root.addEventListener(
      'dblclick',
      (event) => {
        const block = diagram(event.target as Element);
        if (!block || releasedMouseBlock !== block) return;
        reset();
        event.preventDefault();
        event.stopPropagation();
        const selection = doc.getSelection();
        if (
          selection &&
          !selection.isCollapsed &&
          block.contains(selection.anchorNode) &&
          block.contains(selection.focusNode)
        )
          selection.removeAllRanges();
        act(block, 'open');
      },
      capture,
    );
    root.addEventListener('pointerover', refresh, capture);
    root.addEventListener('focusin', refresh, capture);
    root.addEventListener('pointerdown', start, capture);
    root.addEventListener('pointermove', move, capture);
    root.addEventListener('pointerup', finish, capture);
    root.addEventListener('pointercancel', reset, capture);
    doc.addEventListener('scroll', reset, capture);
    return {
      destroy() {
        observer.disconnect();
        listeners.abort();
        for (const block of root.querySelectorAll<HTMLElement>(widget)) panels.get(block)?.remove();
      },
    };
  });
}
