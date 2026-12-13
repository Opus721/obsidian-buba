import {
  EditorView,
  ViewPlugin,
  Decoration,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { type App, type TFile, Menu, Notice, Platform } from 'obsidian';
import { linkRow } from '../platform/ui/link-row.ts';
import { StateEffect } from '@codemirror/state';
import { LongPress, pressTimeStamp } from '../core/gestures/long-press.ts';
import { type MarkdownBlock, markdownBlockAt, adjacentMove } from '../core/bases/markdown-blocks.ts';
import { blockLink, blockRemoval } from '../core/bases/page-block.ts';
import { writeClipboardText } from '../platform/clipboard.ts';
import { onMiddleClick } from '../platform/middle-click.ts';
import { pageIdOf, pagePath } from '../core/bases/pages.ts';
import { isId } from '../core/bases/ids.ts';
import { titleOf } from '../core/bases/row.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { ownsMarkdownSurface, renderedAt } from './markdown-block-geometry.ts';
import { pageViewLink } from './page-view-link.ts';

export interface BlockHost {
  app: App;
  file: TFile;
  writable: () => boolean;
}

function objectLink(host: BlockHost, line: string) {
  const link = blockLink(line);
  if (!link) return null;
  const { app, file } = host;
  const target =
    app.vault.getFileByPath(link.path) ??
    app.metadataCache.getFirstLinkpathDest(link.path, file.path) ??
    (isId(link.path) ? app.vault.getFileByPath(pagePath(link.path)) : null);
  const base = (target?.extension ?? link.path.split('.').pop())?.toLowerCase() === 'base';
  const page = !!pageIdOf(target?.path ?? link.path);
  if (!base && !page && !link.expanded && (!target || target.extension === 'md')) return null;
  return { ...link, targetFile: target, base, page };
}

type ObjectLink = NonNullable<ReturnType<typeof objectLink>>;

function openTarget(host: BlockHost, link: ObjectLink, newTab = false) {
  const file = link.targetFile;
  if (!file || host.app.vault.getFileByPath(file.path) !== file) {
    new Notice(t('blockUnavailable'));
    return;
  }
  void host.app.workspace.openLinkText(
    file.path + link.target.slice(link.path.length),
    host.file.path,
    newTab,
  );
}

/** Read the tab of this occurrence. Other embeds of the same base can have a different active view. */
function activeView(view: EditorView, block: MarkdownBlock, explicit: boolean) {
  const active = renderedAt(view, block)?.querySelector<HTMLElement>('.buba-base-tab.is-active[data-view]');
  if (!explicit && active?.dataset.index === '0') return undefined;
  return active?.dataset;
}

/** One line, one address. Keep any tab the user selected since expanding this occurrence. */
export async function toggleBlock(view: EditorView, block: MarkdownBlock, host: BlockHost) {
  const doc = view.state.doc;
  const line = doc.lineAt(block.from);
  const link = blockLink(line.text);
  if (!link) return;
  const from = block.from + link.offset;
  const selected = link.expanded ? activeView(view, block, link.target !== link.path) : undefined;
  let edit = { from, to: from + Number(link.expanded), insert: link.expanded ? '' : '!' };
  if (selected?.view && link.target !== link.path + '#' + selected.view) {
    const current = () =>
      view.state.doc === doc && canEdit(view, host) && activeView(view, block, true)?.view === selected.view;
    try {
      const file = objectLink(host, line.text)?.targetFile;
      if (!file) throw new Error(t('blockUnavailable'));
      const address = await pageViewLink(
        host.app,
        file,
        selected.view,
        Number(selected.index),
        link.alias || file.basename,
        current,
      );
      if (!current()) throw new Error(t('insertPlaceChanged'));
      edit = { from, to: line.to, insert: address };
    } catch (error) {
      new Notice(t('insertFailed', { error: String(error) }));
      return;
    }
  }
  const end = block.to === doc.length;
  // A cursor inside an embed shows its Markdown. Never move it back into hidden frontmatter.
  const change = view.state.changes([edit, ...(end ? [{ from: block.to, insert: '\n' }] : [])]);
  view.dispatch({ changes: change, selection: { anchor: change.mapPos(block.to) + 1 }, userEvent: 'input' });
}

type Point = { x: number; y: number };

function canEdit(view: EditorView, host: BlockHost) {
  return (
    view.dom.isConnected &&
    !view.composing &&
    !view.state.readOnly &&
    view.state.facet(EditorView.editable) &&
    host.writable()
  );
}

/** Never write a stale range, in particular after awaiting the system clipboard. */
export function showBlockMenu(view: EditorView, host: BlockHost, block: MarkdownBlock, at: Point) {
  if (!canEdit(view, host) || block.separator) return;
  const doc = view.state.doc;
  const source = doc.sliceString(block.from, block.to);
  const link =
    block.kind === 'embed' || block.kind === 'image' ? objectLink(host, doc.lineAt(block.from).text) : null;
  const current = () => {
    if (view.state.doc === doc && canEdit(view, host)) return true;
    new Notice(t('insertPlaceChanged'));
    return false;
  };
  const remove = () => {
    if (!current()) return;
    view.dispatch({ changes: blockRemoval(doc.toString(), block), userEvent: 'delete' });
  };
  const copy = async (cut: boolean) => {
    if (!current()) return;
    try {
      await writeClipboardText(source, view.dom.win);
    } catch (error) {
      new Notice(t('copyFailed', { error: String(error) }));
      return;
    }
    if (cut) remove();
  };
  const menu = new Menu();
  if (link?.targetFile) {
    menu.addItem((i) =>
      i
        .setIcon('arrow-up-right')
        .setTitle(t('open'))
        .onClick(() => openTarget(host, link)),
    );
    if (link.base)
      menu.addItem((i) =>
        i
          .setIcon(link.expanded ? 'file-text' : 'table-2')
          .setTitle(t(link.expanded ? 'blockCompact' : 'blockInline'))
          .onClick(() => {
            if (current()) void toggleBlock(view, block, host);
          }),
      );
    menu.addSeparator();
  }
  if (source) {
    menu.addItem((i) =>
      i
        .setIcon('scissors')
        .setTitle(t('blockCut'))
        .onClick(() => copy(true)),
    );
    menu.addItem((i) =>
      i
        .setIcon('copy')
        .setTitle(t('blockCopy'))
        .onClick(() => copy(false)),
    );
  }
  if (Platform.isMobile) {
    for (const direction of [-1, 1] as const) {
      const move = adjacentMove(doc.toString(), block, direction);
      if (!move) continue;
      menu.addItem((i) =>
        i
          .setTitle(t(direction === -1 ? 'blockUp' : 'blockDown'))
          .setIcon(direction === -1 ? 'arrow-up' : 'arrow-down')
          .onClick(() => {
            if (!current()) return;
            const { from, to, insert } = move;
            view.dispatch({ changes: { from, to, insert }, userEvent: 'move.drop' });
          }),
      );
    }
  }
  menu.addSeparator();
  menu.addItem((i) => i.setIcon('minus-circle').setTitle(t('blockRemove')).setWarning(true).onClick(remove));
  menu.showAtPosition(at, view.dom.ownerDocument);
}

class CompactLink extends WidgetType {
  readonly host: BlockHost;
  readonly link: ObjectLink;
  readonly title: string;
  constructor(host: BlockHost, link: ObjectLink, title: string) {
    super();
    this.host = host;
    this.link = link;
    this.title = title;
  }
  override eq(other: CompactLink) {
    return (
      this.title === other.title &&
      this.link.target === other.link.target &&
      this.link.targetFile === other.link.targetFile
    );
  }
  override toDOM(view: EditorView) {
    const icon = this.link.base ? 'table-2' : this.link.page ? 'file-text' : 'paperclip';
    const { row: el, open, more } = linkRow(this.title, icon, t('more'));
    el.addClass('buba-page-block-link');
    open.addClass('buba-page-block-open');
    more.addClass('buba-page-block-more');
    open.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey) {
        // Selecting the source can detach the widget before the page's background click handler runs.
        event.preventDefault();
        event.stopPropagation();
        const block = blockAtElement(view, el);
        if (block) {
          view.dispatch({ selection: { anchor: block.from, head: block.to } });
          view.focus();
        }
        return;
      }
      openTarget(this.host, this.link);
    });
    onMiddleClick(
      open,
      () => this.link,
      (link) => openTarget(this.host, link, true),
    );
    more.addEventListener('click', () => {
      const rect = more.getBoundingClientRect();
      const block = blockAtElement(view, el);
      if (block) showBlockMenu(view, this.host, block, { x: rect.left, y: rect.bottom });
    });
    return el;
  }
}

function compactLinks(view: EditorView, host: BlockHost, paths: Set<string>) {
  const doc = view.state.doc;
  paths.clear();
  const marks = [];
  let previous = 0;
  for (const range of view.visibleRanges) {
    const last = doc.lineAt(range.to).number;
    for (let n = Math.max(previous + 1, doc.lineAt(range.from).number); n <= last; n++) {
      const line = doc.line(n);
      if (!line.text.trimStart().startsWith('[[')) continue;
      const link = objectLink(host, line.text);
      if (!link || link.expanded || markdownBlockAt(doc.toString(), line.from)?.kind !== 'embed') continue;
      const file = link.targetFile;
      paths.add(link.path);
      if (file) paths.add(file.path);
      const title = file && link.page ? titleOf(host.app.metadataCache.getFileCache(file)?.frontmatter) : '';
      const label = title || link.alias || file?.basename || link.path;
      const widget = new CompactLink(
        host,
        link,
        !file && link.base ? t('baseDeletedNamed', { name: label }) : label,
      );
      marks.push(Decoration.replace({ widget, inclusive: true }).range(line.from + link.offset, line.to));
    }
    previous = last;
  }
  return Decoration.set(marks);
}

function blockAtElement(view: EditorView, target: Element) {
  if (!ownsMarkdownSurface(view, target) || !view.contentDOM.contains(target)) return null;
  const node = target.closest('.buba-page-block-link,.cm-embed-block,.internal-embed,.cm-line');
  if (!node || !view.contentDOM.contains(node)) return null;
  const doc = view.state.doc;
  const block = markdownBlockAt(doc.toString(), view.posAtDOM(node));
  if (!block || (block.kind !== 'embed' && block.kind !== 'image')) return null;
  return block;
}

const editors = new WeakMap<EditorView, BlockHost>();
const refreshLinks = StateEffect.define<null>();

/** Resolve the exact occurrence behind a toolbar, never all embeds of the same base. */
export function inlineBaseActions(anchor: HTMLElement) {
  const widget = anchor.closest<HTMLElement>('.internal-embed');
  const view = widget && EditorView.findFromDOM(widget);
  if (!view) return null;
  const host = editors.get(view);
  if (!host || !canEdit(view, host)) return null;
  const doc = view.state.doc;
  const block = blockAtElement(view, widget);
  if (!block || block.kind !== 'embed') return null;
  const link = objectLink(host, doc.lineAt(block.from).text);
  if (!link?.base || !link.expanded) return null;
  return {
    open: () => openTarget(host, link),
    collapse: () => {
      if (view.state.doc === doc && canEdit(view, host)) void toggleBlock(view, block, host);
      else new Notice(t('insertPlaceChanged'));
    },
  };
}

function menuBlock(view: EditorView, host: BlockHost, event: Event) {
  const target = event.target as Element | null;
  if (
    !target?.closest ||
    target.closest(
      'input,textarea,.buba-base-cell,.buba-base-hcell,.buba-base-card,.buba-base-list-row,.buba-base-tab',
    )
  )
    return null;
  const block = blockAtElement(view, target);
  if (!block || !canEdit(view, host)) return null;
  if (block.kind === 'embed' && !objectLink(host, view.state.doc.lineAt(block.from).text)) return null;
  return block;
}

/** WebKit can omit contextmenu. Commit a hold only after release, while the same object is under the finger. */
function iosHold(view: EditorView, host: BlockHost, signal: AbortSignal) {
  const press = new LongPress();
  const options = { capture: true, signal, passive: true };
  const clock = view.dom.win.performance;
  const at = (e: Event) => pressTimeStamp(e.timeStamp, clock.timeOrigin);
  let held: { doc: typeof view.state.doc; block: MarkdownBlock; id: number } | undefined;
  const cancel = () => {
    held = undefined;
    press.cancel(clock.now());
  };
  view.dom.addEventListener(
    'touchstart',
    (e) => {
      cancel();
      const finger = e.touches[0];
      const block = e.touches.length === 1 && menuBlock(view, host, e);
      if (!finger || !block) return;
      held = { doc: view.state.doc, block, id: finger.identifier };
      press.start(finger.clientX, finger.clientY, at(e));
    },
    options,
  );
  view.dom.addEventListener(
    'touchmove',
    (e) => {
      const finger = e.touches[0];
      if (!held || !finger || e.touches.length !== 1 || finger.identifier !== held.id) return cancel();
      press.move(finger.clientX, finger.clientY);
    },
    options,
  );
  view.dom.addEventListener('touchcancel', cancel, options);
  view.dom.ownerDocument.addEventListener('scroll', cancel, options);
  view.dom.addEventListener(
    'touchend',
    (e) => {
      const finger = e.changedTouches[0];
      const active = held;
      held = undefined;
      if (!active || !finger || finger.identifier !== active.id || active.doc !== view.state.doc)
        return cancel();
      press.move(finger.clientX, finger.clientY);
      const show = press.due(at(e));
      if (press.end(at(e)) === 'long' && e.cancelable) e.preventDefault();
      if (show) showBlockMenu(view, host, active.block, { x: finger.clientX, y: finger.clientY });
    },
    { capture: true, signal, passive: false },
  );
  return press;
}

/** Only the embedding editor owns a block. Keep native selection and menus inside ordinary text and table cells. */
export function blockObjects(host: BlockHost) {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      readonly events = new AbortController();
      readonly paths = new Set<string>();
      readonly view: EditorView;
      constructor(view: EditorView) {
        this.view = view;
        editors.set(view, host);
        this.decorations = compactLinks(view, host, this.paths);
        const { vault, metadataCache } = host.app;
        const refresh = (path: string) => {
          if (
            !this.paths.size ||
            !(this.paths.has(path) || this.paths.has(path.slice(path.lastIndexOf('/') + 1)))
          )
            return;
          queueMicrotask(() => {
            if (!this.events.signal.aborted && view.dom.isConnected)
              view.dispatch({ effects: refreshLinks.of(null) });
          });
        };
        const ref = metadataCache.on('changed', (file) => refresh(file.path));
        const refs = [
          vault.on('create', (file) => refresh(file.path)),
          vault.on('delete', (file) => refresh(file.path)),
          vault.on('rename', (file, old) => {
            refresh(old);
            refresh(file.path);
          }),
        ];
        this.events.signal.addEventListener('abort', () => {
          metadataCache.offref(ref);
          for (const listener of refs) vault.offref(listener);
        });
        const events = { signal: this.events.signal, capture: true };
        const press = Platform.isIosApp ? iosHold(view, host, events.signal) : null;
        view.dom.addEventListener(
          'contextmenu',
          (e) => {
            const block = menuBlock(view, host, e);
            if (!block) return;
            e.preventDefault();
            e.stopPropagation();
            if (press && !press.nativeMenu(view.dom.win.performance.now())) return;
            showBlockMenu(view, host, block, { x: e.clientX, y: e.clientY });
          },
          events,
        );
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.viewportChanged ||
          u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshLinks)))
        )
          this.decorations = compactLinks(u.view, host, this.paths);
      }
      destroy() {
        editors.delete(this.view);
        this.events.abort();
      }
    },
    { decorations: (v) => v.decorations },
  );
  return [plugin, EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none)];
}
