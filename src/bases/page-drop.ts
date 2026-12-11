//                                                                                                                   
//                                                                                                                  
//                                                                                                              
//                                                                                                            
//                                                                    
//                                                                                                                  
//                                                       
//                                                                                            
//                                                                                                               
import { StateEffect, StateField } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { Notice, Platform, type App, type TFile } from 'obsidian';
import { isDragOutGesture, type DragOutOs } from '../core/actions/drag-out.ts';
import { noteDropText, type NoteLink } from '../core/actions/note-links.ts';
import {
  insertMarkdownInBlank,
  insertMarkdownInItem,
  markdownBlockAt,
  moveMarkdownBlock,
  type MarkdownBlock,
} from '../core/bases/markdown-blocks.ts';
import { bodyStart, dropChange, type DropPlace } from '../core/bases/page-drop.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { hasBubaDragData, readBubaDragPaths } from '../platform/canvas-drag.ts';
import { dragOutAvailable, startDragOut } from '../platform/drag-out.ts';
import { draggedVaultFiles } from '../platform/bases/ui/files.ts';
import { told } from '../platform/bases/ui/refused.ts';
import { isA } from '../platform/dom.ts';
import { isMarkdownItem, markdownDropAt } from './markdown-block-geometry.ts';

export interface PageDropHost {
  app: App;
  root: HTMLElement;
  /** The note whose text takes the files: the row, the section page. */
  file(): TFile;
  /** The page text's area while the text is the open tab, else `null` (a tab of another base takes no files). */
  textArea(): HTMLElement | null;
  /** The page takes no files now (its base is locked or could not be read). */
  refused(): boolean;
  /** Saves files from the system for the page and gives them as vault files. */
  save(files: File[]): Promise<TFile[]>;
  /** A row owns its clipboard screenshots and stores them beside its other files. */
  pasteImages?: boolean;
  /** A section page accepts file-only clipboard items, including non-image documents. */
  pasteFiles?: boolean;
}

interface Spot {
  view: EditorView | null;
  place: DropPlace;
  line: { from: number; to: number };
  /** Where the line showing the place is drawn, in window coordinates. */
  y: number;
  left: number;
  width: number;
  target?: { block: MarkdownBlock; side: 'before' | 'inside' | 'after' };
}

/** Obsidian may keep its previous draggable after dragend. A matching transfer also recognizes
 * a file dragged from a vault pop-out; a later external file, URL or text must never reuse it. */
function vaultFilesInTransfer(app: App, dt: DataTransfer, treeDrag: boolean): TFile[] {
  const files = draggedVaultFiles(app);
  if (!files.length || treeDrag) return files;
  const links = (dt.getData('text/uri-list') || dt.getData('text/plain')).trim().split(/\r?\n/);
  if (links.length !== files.length) return [];
  const matches = links.every((link, i) => {
    if (!link.startsWith('obsidian://open?')) return false;
    const url = new URL(link);
    const candidate = url.searchParams.get('file');
    const path = files[i]!.path;
    return (
      url.searchParams.get('vault') === app.vault.getName() &&
      (candidate === path || (path.endsWith('.md') && candidate === path.slice(0, -3)))
    );
  });
  return matches ? files : [];
}

/** The drop point in the text: before or after the line under the pointer, or the end below the text. */
function spotAt(area: HTMLElement, x: number, y: number, movingImage = false): Spot | null {
  const cm = area.querySelector<HTMLElement>('.cm-editor');
  const view = cm ? EditorView.findFromDOM(cm) : null;
  const box = area.getBoundingClientRect();
  if (!view)
    return {
      view: null,
      place: 'end',
      line: { from: 0, to: 0 },
      y: box.bottom,
      left: box.left,
      width: box.width,
    };
  const content = view.contentDOM.getBoundingClientRect();
  const end = (): Spot => ({
    view,
    place: 'end',
    line: { from: 0, to: 0 },
    y: content.bottom,
    left: content.left,
    width: content.width,
  });
  const text = view.state.doc.toString();
  const target = markdownDropAt(view, text, x, y);
  if (target && (movingImage || isMarkdownItem(target.block) || target.block.kind === 'blank')) {
    return {
      view,
      place: target.side === 'before' ? 'before' : 'after',
      line: target.block,
      y: target.edge,
      left: target.left,
      width: target.width,
      target: { block: target.block, side: target.side },
    };
  }
  if (y >= content.bottom - 2) {
    if (!movingImage) return end();
    // Below the editor drops at the note level, even when the last visible
    // content is several levels deep. A drop within that row uses its own level.
    let block = markdownBlockAt(text, text.trimEnd().length);
    while (block?.parentFrom !== undefined) block = markdownBlockAt(text, block.parentFrom);
    return block && !block.separator ? { ...end(), target: { block, side: 'after' } } : null;
  }
  if (movingImage) return null;
  const px = Math.min(Math.max(x, content.left + 1), content.right - 1);
  const pos = view.posAtCoords({ x: px, y: Math.max(y, content.top + 1) }, false);
  const blockAtPointer = markdownBlockAt(text, pos);
  // A refused structured target is not a request to insert beside a list row.
  if (blockAtPointer && (isMarkdownItem(blockAtPointer) || blockAtPointer.kind === 'blank')) return null;
  const block = view.lineBlockAt(pos);
  const top = view.documentTop + block.top;
  const bottom = view.documentTop + block.bottom;
  const before = y < (top + bottom) / 2;
  const line = view.state.doc.lineAt(pos);
  return {
    view,
    place: before ? 'before' : 'after',
    line: { from: line.from, to: line.to },
    y: before ? top : bottom,
    left: content.left,
    width: content.width,
  };
}

/** Use the same structured insertion to check an incoming payload and to commit it. */
function insertAtTarget(doc: string, target: NonNullable<Spot['target']>, text: string) {
  const { block, side } = target;
  if (block.kind === 'blank') return insertMarkdownInBlank(doc, block, text);
  return insertMarkdownInItem(doc, block, text, side);
}

// Keep the paste range tied to its original text while the screenshot is written. Typing inside
// the selection invalidates replacement, and edits elsewhere shift the range along with the text.
type Range = { from: number; to: number };
const trackInsertion = StateEffect.define<{ id: symbol; range: Range | null }>();
const insertionRanges = StateField.define<ReadonlyMap<symbol, Range>>({
  create: () => new Map(),
  update(previous, transaction) {
    if (!previous.size && !transaction.effects.length) return previous;
    const next = new Map(previous);
    const { changes } = transaction;
    if (!changes.empty)
      for (const [id, range] of previous) {
        let touched = false;
        changes.iterChangedRanges((from, to) => {
          if (from < range.to && to > range.from) touched = true;
        });
        if (touched) next.delete(id);
        else {
          const from = changes.mapPos(range.from, 1);
          next.set(id, { from, to: range.from === range.to ? from : changes.mapPos(range.to, -1) });
        }
      }
    for (const effect of transaction.effects)
      if (effect.is(trackInsertion)) {
        if (effect.value.range) next.set(effect.value.id, effect.value.range);
        else next.delete(effect.value.id);
      }
    return next;
  },
});

const pageMove = 'application/x-buba-page-block';

function externalText(dt: DataTransfer): string {
  const links = dt
    .getData('text/uri-list')
    .split(/\r?\n/)
    .filter((s) => s.trim() && !s.startsWith('#'));
  const text = links.length ? links.join('\n') : dt.getData('text/plain');
  return text.trim() ? text : '';
}

/** Wires the page; returns the cleanup. */
export function pageFileDrops(host: PageDropHost): () => void {
  const { root, app } = host;
  const doc = root.doc;
  let marker: HTMLElement | null = null;
  let quiet = 0;
  const hideMarker = (): void => {
    root.win.clearTimeout(quiet);
    marker?.remove();
    marker = null;
  };
  /** The text area when the pointer is on it or below its top edge, inside the page. */
  const areaFor = (e: DragEvent): HTMLElement | null => {
    const area = host.textArea();
    if (!area || !isA(e.target, Node) || !root.contains(e.target)) return null;
    if ((e.target as Element).closest?.('.buba-discussions')) return null;
    return e.clientY >= area.getBoundingClientRect().top ? area : null;
  };
  type Source = {
    view: EditorView;
    doc: EditorView['state']['doc'];
    from: number;
    to: number;
    preview?: { target: NonNullable<Spot['target']>; change: ReturnType<typeof moveMarkdownBlock> };
  };
  let source: Source | null = null;
  let localDrag = false;
  let treeDrag = false;
  const markLocal = (event: DragEvent): void => {
    localDrag = true;
    treeDrag = isA(event.target, Element) && !!event.target.closest('.nav-file');
  };
  const mayCarryText = (area: HTMLElement, event: DragEvent): boolean => {
    const dt = event.dataTransfer;
    return (
      !localDrag &&
      !!dt &&
      (dt.types.includes('text/plain') || dt.types.includes('text/uri-list')) &&
      isA(event.target, Element) &&
      event.target.closest('.cm-editor') === area.querySelector('.cm-editor')
    );
  };
  const start = (e: DragEvent): void => {
    source = null;
    if (e.defaultPrevented || !e.dataTransfer || !isA(e.target, Element)) return;
    const picture = e.target.closest('img:not(.cm-widgetBuffer), .image-embed');
    const area = host.textArea();
    if (!area || !picture || !area.contains(picture)) return;
    const body = picture.closest('.buba-base-page-body');
    if (!body) return;
    const cm = body.querySelector<HTMLElement>('.cm-editor');
    const view = cm ? EditorView.findFromDOM(cm) : null;
    // A nested note or an inline picture with neighbouring text cannot safely be treated as a
    // standalone block. Cancel the native image drag before Chromium can offer it as a new file.
    if (
      view &&
      view.contentDOM.contains(picture) &&
      picture.closest('.cm-editor') === cm &&
      !picture.closest('.markdown-embed:not(.image-embed)')?.closest('.cm-content') &&
      !host.refused() &&
      !view.state.readOnly
    ) {
      const line = view.state.doc.lineAt(view.posAtDOM(picture));
      if (
        /^[ \t]*(?:!\[\[[^[\]]+\]\]|!\[[^[\]]*\]\((?:[^()\s]+|<[^>]+>)\))[ \t]*$/.test(line.text) &&
        line.from >= bodyStart(view.state.doc.toString())
      ) {
        const doc = view.state.doc;
        const block = markdownBlockAt(doc.toString(), line.from);
        if (block?.kind === 'image' && block.from === line.from)
          source = { view, doc, from: block.from, to: block.to };
      }
    }
    if (!source) {
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    e.dataTransfer.clearData();
    e.dataTransfer.setData(pageMove, '1');
    e.dataTransfer.effectAllowed = 'move';
  };
  const end = (): void => {
    source = null;
    localDrag = false;
    treeDrag = false;
    hideMarker();
  };
  const imageMove = (moving: Source, spot: Spot) => {
    if (spot.view !== moving.view || moving.view.state.doc !== moving.doc || moving.view.state.readOnly)
      return null;
    const text = moving.doc.toString();
    if (!spot.target) return null;
    const target = spot.target;
    if (moving.preview?.target.block.from === target.block.from && moving.preview.target.side === target.side)
      return moving.preview.change;
    const image = markdownBlockAt(text, moving.from);
    if (!image || image.kind !== 'image' || image.from !== moving.from || image.to !== moving.to) return null;
    const change = moveMarkdownBlock(text, image, target.block, target.side);
    moving.preview = { target, change };
    return change;
  };
  const over = (e: DragEvent): void => {
    const area = areaFor(e);
    if (!area || host.refused() || e.defaultPrevented) return hideMarker();
    const dt = e.dataTransfer;
    if (!dt) return hideMarker();
    const files = dt.types.includes('Files') || hasBubaDragData(dt) || treeDrag;
    if (!source && !files && !mayCarryText(area, e)) return hideMarker();
    const spot = spotAt(area, e.clientX, e.clientY, source !== null);
    if (!spot || spot.view?.state.readOnly || (source && !imageMove(source, spot))) return hideMarker();
    if (!source && !files && spot.target?.side !== 'inside' && spot.target?.block.kind !== 'blank')
      return hideMarker();
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = source ? 'move' : 'copy';
    marker ??= doc.body.createDiv({ cls: 'buba-page-drop-line' });
    marker.setCssStyles({
      top: `${Math.round(spot.y) - 1}px`,
      left: `${spot.left}px`,
      width: `${spot.width}px`,
    });
    // A drag that leaves the window or is cancelled sends no event here: the line goes once dragover stops.
    root.win.clearTimeout(quiet);
    quiet = root.win.setTimeout(hideMarker, 300);
  };
  const drop = (e: DragEvent): void => {
    const area = areaFor(e);
    hideMarker();
    if (source || e.dataTransfer?.types.includes(pageMove)) {
      e.preventDefault();
      e.stopPropagation();
      const moving = source;
      source = null;
      if (!moving || !area || host.refused()) return;
      const spot = spotAt(area, e.clientX, e.clientY, true);
      const changes = spot && imageMove(moving, spot);
      if (changes) moving.view.dispatch({ changes, userEvent: 'move.drop' });
      return;
    }
    if (!area || host.refused() || e.defaultPrevented) return;
    const dt = e.dataTransfer;
    if (!dt) return;
    const vault = vaultFilesInTransfer(app, dt, treeDrag);
    const hasFiles = dt.types.includes('Files') || hasBubaDragData(dt) || vault.length > 0;
    if (!hasFiles && !mayCarryText(area, e)) return;
    const spot = spotAt(area, e.clientX, e.clientY);
    if (!spot || spot.view?.state.readOnly) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const system = [...dt.files];
    const page = host.file();
    const buba = readBubaDragPaths(dt);
    const text =
      !hasFiles && (spot.target?.side === 'inside' || spot.target?.block.kind === 'blank')
        ? externalText(dt)
        : '';
    if (!text && !system.length && !buba?.length && !vault.length) return;
    e.preventDefault();
    e.stopPropagation();
    const view = spot.view;
    if (view && spot.target) {
      // Refuse the destination before importing physical files. Recheck using
      // the real links and the mapped range after the asynchronous save.
      if (!insertAtTarget(view.state.doc.toString(), spot.target, text || '![[attachment.png]]')) return;
    }
    const rangeId = view && spot.target ? Symbol() : null;
    if (view && rangeId) {
      const track = trackInsertion.of({ id: rangeId, range: spot.line });
      view.dispatch({
        effects: view.state.field(insertionRanges, false)
          ? track
          : [StateEffect.appendConfig.of(insertionRanges), track],
      });
    }
    void (async () => {
      let value = text;
      if (!value) {
        let files: TFile[];
        if (vault.length) files = vault;
        else if (buba) files = buba.map((p) => app.vault.getFileByPath(p)).filter((f): f is TFile => !!f);
        else files = await host.save(system);
        value = fileLinks(app, page, files);
      }
      if (!value || host.file() !== page || host.refused()) return;
      if (view && rangeId && spot.target) {
        const range = view.state.field(insertionRanges, false)?.get(rangeId);
        if (!range || !view.dom.isConnected || view.state.readOnly) throw new Error(t('insertPlaceChanged'));
        const doc = view.state.doc.toString();
        const block = markdownBlockAt(doc, range.from);
        if (
          !block ||
          block.kind !== spot.target.block.kind ||
          block.from !== range.from ||
          block.to !== range.to
        )
          throw new Error(t('insertPlaceChanged'));
        const change = insertAtTarget(doc, { ...spot.target, block }, value);
        if (!change) throw new Error(t('insertPlaceChanged'));
        view.dispatch({
          changes: change,
          selection: { anchor: change.from + change.insert.length },
          userEvent: 'input.drop',
        });
      } else insert(host, spot, value);
    })()
      .catch((error: unknown) => {
        console.error('Buba: files not put on the page', error);
        new Notice(t('uploadFailed', { error: String(error) }));
      })
      .finally(() => {
        if (rangeId && view?.dom.isConnected && view.state.field(insertionRanges, false)?.has(rangeId))
          view.dispatch({ effects: trackInsertion.of({ id: rangeId, range: null }) });
      });
  };
  const paste = (e: ClipboardEvent): void => {
    const data = e.clipboardData;
    if (
      (!host.pasteImages && !host.pasteFiles) ||
      e.defaultPrevented ||
      !data?.files.length ||
      !isA(e.target, Element)
    )
      return;
    const body = e.target.closest('.buba-base-page-body');
    const cm = e.target.closest<HTMLElement>('.cm-editor');
    if (!cm || !body || !host.textArea()?.contains(body) || body.querySelector('.cm-editor') !== cm) return;
    const images = [...data.files];
    if (!host.pasteFiles && !images.every((file) => file.type.startsWith('image/'))) return;
    // Rich text copied from another application can include an image representation of the
    // selection. Preserve the native text paste in that case.
    if (data.getData('text/plain') || data.getData('text/html')) return;
    const view = EditorView.findFromDOM(cm);
    if (!view || !view.contentDOM.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (host.refused() || view.state.readOnly) return;
    const row = host.file();
    const mark = { from: view.state.selection.main.from, to: view.state.selection.main.to };
    if (mark.from < bodyStart(view.state.doc.toString())) return;
    const id = Symbol();
    const track = trackInsertion.of({ id, range: mark });
    view.dispatch({
      effects: view.state.field(insertionRanges, false)
        ? track
        : [StateEffect.appendConfig.of(insertionRanges), track],
    });
    void host
      .save(images)
      .then((files) => {
        if (!files.length) return;
        const range = view.state.field(insertionRanges, false)?.get(id);
        if (
          !range ||
          !view.dom.isConnected ||
          host.file() !== row ||
          host.refused() ||
          view.state.readOnly ||
          range.from < bodyStart(view.state.doc.toString())
        )
          throw new Error(t('insertPlaceChanged'));
        const insert = fileLinks(app, row, files);
        const caret = view.state.selection.main;
        view.dispatch({
          changes: { ...range, insert },
          ...(caret.from === range.from && caret.to === range.to
            ? { selection: { anchor: range.from + insert.length } }
            : {}),
          userEvent: 'input.paste',
        });
      })
      .catch((error: unknown) => {
        new Notice(t('insertFailed', { error: String(error) }));
      })
      .finally(() => {
        if (view.dom.isConnected && view.state.field(insertionRanges, false)?.has(id)) {
          view.dispatch({ effects: trackInsertion.of({ id, range: null }) });
        }
      });
  };
  const leave = (e: DragEvent): void => {
    if (!isA(e.relatedTarget, Node) || !root.contains(e.relatedTarget)) hideMarker();
  };
  root.addEventListener('paste', paste, true);
  if (Platform.isMobile) return () => root.removeEventListener('paste', paste, true);
  // Capture: the page decides before the editor and before the page's own «Files» drop.
  root.addEventListener('dragover', over, true);
  root.addEventListener('drop', drop, true);
  root.addEventListener('dragleave', leave);
  doc.addEventListener('dragstart', markLocal, true);
  doc.addEventListener('dragend', end);
  const out = dragOut(host);
  root.addEventListener('dragstart', start, true);
  return () => {
    root.removeEventListener('dragover', over, true);
    root.removeEventListener('drop', drop, true);
    root.removeEventListener('dragleave', leave);
    doc.removeEventListener('dragstart', markLocal, true);
    doc.removeEventListener('dragend', end);
    root.removeEventListener('dragstart', start, true);
    root.removeEventListener('paste', paste, true);
    out();
    hideMarker();
  };
}

function fileLinks(app: App, row: TFile, files: readonly TFile[]): string {
  return noteDropText(
    files.map((f): NoteLink => ({
      extension: f.extension,
      link: app.fileManager.generateMarkdownLink(f, row.path),
    })),
  );
}

/** Puts embeds of `files` at `spot`: through the editor when there is one, else into the file. */
function insert(host: PageDropHost, spot: Spot, text: string): void {
  const { app } = host;
  const row = host.file();
  if (!text) return;
  const view = spot.view;
  if (view?.dom.isConnected) {
    const change = dropChange(view.state.doc.toString(), spot.line, spot.place, text);
    view.dispatch({ changes: change, selection: { anchor: change.from + change.insert.length } });
    return;
  }
  void told(
    app.vault.process(row, (doc) => {
      const change = dropChange(doc, { from: 0, to: 0 }, 'end', text);
      return doc.slice(0, change.from) + change.insert + doc.slice(change.from);
    }),
    'dropped link',
  );
}

/**
 * Out of Obsidian with Ctrl (Alt on macOS): a press with the key on an embed or a thumbnail makes it draggable; its
 * drag hands the real file to the system. Without the key nothing changes: the editor keeps its own drags.
 */
function dragOut(host: PageDropHost): () => void {
  if (!dragOutAvailable() || Platform.isMobile) return () => {};
  const { root, app } = host;
  const os: DragOutOs = Platform.isMacOS ? 'macos' : Platform.isWin ? 'windows' : 'linux';
  const pathOf = (el: Element | null): string | null => {
    const thumb = el?.closest<HTMLElement>('[data-buba-file]');
    if (thumb?.dataset.bubaFile) return thumb.dataset.bubaFile;
    const embed = el?.closest<HTMLElement>('.internal-embed[src], .image-embed[src]');
    const src = embed?.getAttribute('src');
    if (!src) return null;
    const link = src.split('#')[0]!.split('|')[0]!;
    return app.metadataCache.getFirstLinkpathDest(link, host.file().path)?.path ?? null;
  };
  let armed: HTMLElement | null = null;
  const disarm = (): void => {
    if (armed) armed.draggable = false;
    armed = null;
  };
  const press = (e: PointerEvent): void => {
    disarm();
    if (!isDragOutGesture(e, os)) return;
    const target = isA(e.target, Element) ? e.target : null;
    if (!pathOf(target)) return;
    armed = target!.closest<HTMLElement>('[data-buba-file], .internal-embed, .image-embed');
    if (armed) armed.draggable = true;
  };
  const start = (e: DragEvent): void => {
    if (!isDragOutGesture(e, os)) return;
    const path = pathOf(isA(e.target, Element) ? e.target : null);
    if (!path) return;
    e.preventDefault();
    e.stopPropagation();
    startDragOut(app, [path]);
    disarm();
  };
  root.addEventListener('pointerdown', press, true);
  root.addEventListener('dragstart', start, true);
  root.doc.addEventListener('pointerup', disarm, true);
  return () => {
    root.removeEventListener('pointerdown', press, true);
    root.removeEventListener('dragstart', start, true);
    root.doc.removeEventListener('pointerup', disarm, true);
    disarm();
  };
}
