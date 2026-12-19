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
import { hereTitle } from './here-title.ts';
import {
  mentions,
  attachmentEmbed,
  isOwnedAttachment,
  attachmentAction,
  prepareAttachmentTrash,
} from '../platform/bases/block-attachment.ts';
import { rowComments } from '../platform/bases/ui/comments.ts';
import { confirm } from '../platform/bases/ui/confirm.ts';
import { trashLine } from '../core/actions/trash-text.ts';
import { splitNote } from '../core/bases/page-text.ts';
import { StateEffect, Transaction } from '@codemirror/state';
import { LongPress, pressTimeStamp } from '../core/gestures/long-press.ts';
import { type MarkdownBlock, markdownBlockAt, adjacentMove } from '../core/bases/markdown-blocks.ts';
import { blockLink, blockRemoval } from '../core/bases/page-block.ts';
import { writeClipboardText } from '../platform/clipboard.ts';
import { onMiddleClick } from '../platform/middle-click.ts';
import { pageIdOf, pagePath } from '../core/bases/pages.ts';
import { isId } from '../core/bases/ids.ts';
import { renderIcon } from '../platform/bases/ui/icon.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { ICON_KEY, titleOf } from '../core/bases/row.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { ownsMarkdownSurface, renderedAt } from './markdown-block-geometry.ts';
import { pageViewLink } from './page-view-link.ts';
import type { BlockMove } from '../platform/bases/block-move.ts';

export interface BlockHost {
  move?: (request: BlockMove) => void;
  checkSource?: (text: string) => void;
  linkStore?: Pick<BasesStore, 'baseIdOf' | 'base' | 'onChange'>;
  app: App;
  file: TFile;
  writable: () => boolean;
  liveUse?: (mentions: (text: string) => boolean) => boolean;
  flush?: () => Promise<void>;
  child?: (
    text: string,
    from: number,
    path: string,
  ) => { id: string; kind: 'page' | 'base'; delete: (current: () => boolean) => void } | undefined;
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

function blockActions(view: EditorView, host: BlockHost, block: MarkdownBlock) {
  const doc = view.state.doc;
  const source = doc.sliceString(block.from, block.to);
  const link =
    block.kind === 'embed' || block.kind === 'image' ? objectLink(host, doc.lineAt(block.from).text) : null;
  const current = () => {
    if (view.state.doc === doc && canEdit(view, host)) return true;
    new Notice(t('insertPlaceChanged'));
    return false;
  };
  const child = link?.targetFile && host.child?.(doc.toString(), block.from, link.targetFile.path);
  const file =
    (block.kind === 'embed' || block.kind === 'image') && host.flush && !child
      ? attachmentEmbed(host.app, host.file, source)
      : null;
  const owned = file && isOwnedAttachment(host.file, file) ? file : null;
  const remove = () => {
    if (!current()) return;
    view.dispatch({ changes: blockRemoval(doc.toString(), block), userEvent: 'delete' });
  };
  const destroy = async () => {
    if (!current()) return;
    if (!child && !owned) return remove();
    await host.flush?.();
    if (!current()) return;
    if (child) return child.delete(current);
    if (!owned) return;
    const refs = rowComments();
    const trash = prepareAttachmentTrash(host.app, host.file, owned, refs);
    const shared = () => host.liveUse?.((text) => mentions(owned, text));
    const action =
      (await trash.ready) && !shared()
        ? await attachmentAction(host.app, host.file, owned, doc.toString(), block.from, block.to, refs)
        : 'shared';
    if (!current()) return;
    if (action !== 'trash') {
      remove();
      new Notice(t('fileKept'));
      return;
    }
    confirm(
      host.app,
      t('fileDeleteQuestion', { name: owned.name }),
      [trashLine(trash.option, true).text, t('noFileUndo')],
      t('deleteConfirm'),
      () => {
        if (!current()) return;
        view.dispatch({
          changes: blockRemoval(doc.toString(), block),
          annotations: Transaction.addToHistory.of(false),
        });
        const body = splitNote(view.state.doc.toString()).body;
        const stillCurrent = () =>
          !shared() && canEdit(view, host) && splitNote(view.state.doc.toString()).body === body;
        void host.flush!()
          .then(async () => {
            const saved = (await host.app.vault.read(host.file)).replace(/\r\n/g, '\n');
            if (splitNote(saved).body !== body || !(await trash(saved, stillCurrent)))
              new Notice(t('fileKept'));
          })
          .catch(() => new Notice(t('fileKept')));
      },
    );
  };

  const move =
    host.move && host.flush && !block.separator
      ? () => {
          if (!current()) return;
          const active =
            link?.base && link.expanded ? activeView(view, block, link.target !== link.path) : undefined;
          const selected = active?.view;
          const index = Number(active?.index);
          const target = link?.targetFile ?? undefined;
          const path = target?.path;
          const label =
            target &&
            (hereTitle(host.app, target, () => {}) ||
              titleOf(host.app.metadataCache.getFileCache(target)?.frontmatter ?? {}));
          const valid = () =>
            view.state.doc === doc &&
            canEdit(view, host) &&
            target?.path === path &&
            (!link || objectLink(host, doc.lineAt(block.from).text)?.targetFile === link.targetFile);
          host.move?.({
            file: host.file,
            text: doc.toString(),
            block,
            childId: child?.id,
            target,
            label,
            current: valid,
            flush: host.flush!,
            checkSource: host.checkSource,
            viewLink:
              target && link && selected && link.target !== link.path + '#' + selected
                ? async () =>
                    '!' +
                    (await pageViewLink(
                      host.app,
                      target,
                      selected,
                      index,
                      link.alias || label || target.basename,
                      valid,
                    ))
                : undefined,
          });
        }
      : undefined;
  return { doc, source, link, current, child, owned, remove, destroy, move };
}

/** At the first body line Backspace would target the hidden YAML delimiter.
 * Remove exactly one empty line forward and keep the following widget intact. */
export function deleteLeadingBlank(view: EditorView, key: string): boolean {
  const { doc, selection } = view.state;
  const { from, empty } = selection.main;
  if (!empty || selection.ranges.length !== 1 || view.composing || view.state.readOnly) return false;
  const line = doc.lineAt(from);
  if (line.text.trim() || line.to === doc.length) return false;
  const { front, body } = splitNote(doc.toString());
  if (line.from !== front.length || !body.trim() || (key !== 'Backspace' && key !== 'Delete')) return false;
  view.dispatch({
    changes: { from: line.from, to: line.to + 1 },
    selection: { anchor: line.from },
    userEvent: 'delete.forward',
  });
  return true;
}

// A selected object, or a key facing the edge of an atomic object. Never interpret a
// multi-block text selection, undo, composition or cut as authorization to delete files.
function deleteObject(view: EditorView, host: BlockHost, e: KeyboardEvent) {
  if (
    (e.key !== 'Backspace' && e.key !== 'Delete') ||
    e.isComposing ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    e.shiftKey ||
    !canEdit(view, host)
  )
    return false;
  const { doc, selection } = view.state;
  if (selection.ranges.length !== 1) return false;
  if (!e.defaultPrevented && deleteLeadingBlank(view, e.key)) return true;
  const { from, to, empty } = selection.main;
  const line = doc.lineAt(from);
  if (!line.text.trimStart().match(/^!?\[/)) return false;
  const block = markdownBlockAt(doc.toString(), from);
  if (!block || (block.kind !== 'embed' && block.kind !== 'image')) return false;
  if (empty ? from !== (e.key === 'Delete' ? block.from : block.to) : from !== block.from || to !== block.to)
    return false;
  const actions = blockActions(view, host, block);
  if (!actions.child && !actions.owned) return false;
  if (!e.repeat)
    void actions.destroy().catch((error) => new Notice(t('insertFailed', { error: String(error) })));
  return true;
}

/** Never write a stale range, in particular after awaiting the system clipboard. */
export function showBlockMenu(view: EditorView, host: BlockHost, block: MarkdownBlock, at: Point) {
  if (!canEdit(view, host) || block.separator) return;
  const { doc, source, link, current, child, owned, remove, destroy, move } = blockActions(view, host, block);
  const copy = async (cut: boolean) => {
    if (!current()) return;
    try {
      const copied =
        child && link
          ? source.replace(
              /(!?)\[\[[^\n]+?\]\]/,
              (_, bang: string) =>
                bang +
                '[[' +
                link.target +
                '|↗ ' +
                (link.alias || link.targetFile?.basename || link.path) +
                ']]',
            )
          : source;
      await writeClipboardText(copied, view.dom.win);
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
    if (!child)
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
  if (move) menu.addItem((i) => i.setIcon('folder-input').setTitle(t('itemMoveTo')).onClick(move));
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
  const title = child
    ? t(child.kind === 'page' ? 'deletePage' : 'blockDeleteBase')
    : owned
      ? t('blockDeleteFile')
      : t('blockRemove');
  menu.addItem((i) =>
    i
      .setIcon(child || owned ? 'trash' : 'minus-circle')
      .setTitle(title)
      .setWarning(true)
      .onClick(
        () => void destroy().catch((error) => new Notice(t('insertFailed', { error: String(error) }))),
      ),
  );
  menu.showAtPosition(at, view.dom.ownerDocument);
}

class CompactLink extends WidgetType {
  readonly host: BlockHost;
  readonly link: ObjectLink;
  readonly title: string;
  readonly icon: unknown;
  constructor(host: BlockHost, link: ObjectLink, title: string, icon: unknown) {
    super();
    this.host = host;
    this.link = link;
    this.title = title;
    this.icon = icon;
  }
  override eq(other: CompactLink) {
    return (
      this.icon === other.icon &&
      this.title === other.title &&
      this.link.target === other.link.target &&
      this.link.targetFile === other.link.targetFile
    );
  }
  override toDOM(view: EditorView) {
    const icon = this.link.base ? 'table-2' : this.link.page ? 'file-text' : 'paperclip';
    const { row: el, open, icon: slot, more } = linkRow(this.title, t('more'));
    renderIcon(slot, this.icon, icon);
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
      const fm = file && link.page ? host.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
      const title = fm ? titleOf(fm) : '';
      const base = file && link.base ? host.linkStore?.baseIdOf(file.path) : null;
      if (base) paths.add('base:' + base);
      const local =
        file &&
        hereTitle(host.app, file, () => {
          if (view.dom.isConnected && editors.has(view)) view.dispatch({ effects: refreshLinks.of(null) });
        });
      const label = local || title || link.alias?.replace(/^↗ /, '') || file?.basename || link.path;
      const widget = new CompactLink(
        host,
        link,
        !file && link.base ? t('baseDeletedNamed', { name: label }) : label,
        base ? host.linkStore?.base(base)?.icon : fm?.[ICON_KEY],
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
    move: blockActions(view, host, block).move,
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
        const offBase = host.linkStore?.onChange((id) => refresh('base:' + id));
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
          offBase?.();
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
  return [
    plugin,
    EditorView.domEventHandlers({ keydown: (e, v) => deleteObject(v, host, e) }),
    EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none),
  ];
}
