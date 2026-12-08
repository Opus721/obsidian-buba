//                                                                                                                   
//                                                                                                                  
//                                                                                                              
//                                                                                                            
//                                                                    
//                                                                                                                  
//                                                       
//                                                                                            
//                                                                                                               
import { EditorView } from '@codemirror/view';
import { Notice, Platform, type App, type TFile } from 'obsidian';
import { isDragOutGesture, type DragOutOs } from '../core/actions/drag-out.ts';
import { noteDropText, type NoteLink } from '../core/actions/note-links.ts';
import { dropChange, type DropPlace } from '../core/bases/page-drop.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { hasBubaDragData, readBubaDragPaths } from '../platform/canvas-drag.ts';
import { dragOutAvailable, startDragOut } from '../platform/drag-out.ts';
import { draggedVaultFiles } from '../platform/bases/ui/files.ts';
import { told } from '../platform/bases/ui/refused.ts';
import { isA } from '../platform/dom.ts';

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
}

interface Spot {
  view: EditorView | null;
  place: DropPlace;
  line: { from: number; to: number };
  /** Where the line showing the place is drawn, in window coordinates. */
  y: number;
  left: number;
  width: number;
}

const carriesFiles = (host: PageDropHost, e: DragEvent): boolean => {
  const dt = e.dataTransfer;
  if (!dt) return false;
  return dt.types.includes('Files') || hasBubaDragData(dt) || draggedVaultFiles(host.app).length > 0;
};

/** The drop point in the text: before or after the line under the pointer, or the end below the text. */
function spotAt(area: HTMLElement, x: number, y: number): Spot {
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
  if (y >= content.bottom - 2) return end();
  const px = Math.min(Math.max(x, content.left + 1), content.right - 1);
  const pos = view.posAtCoords({ x: px, y: Math.max(y, content.top + 1) }, false);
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
  const over = (e: DragEvent): void => {
    const area = areaFor(e);
    if (!area || !carriesFiles(host, e) || host.refused()) return hideMarker();
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    const spot = spotAt(area, e.clientX, e.clientY);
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
    if (!area || !carriesFiles(host, e) || host.refused()) return;
    e.preventDefault();
    e.stopPropagation();
    const spot = spotAt(area, e.clientX, e.clientY);
    const dt = e.dataTransfer;
    const system = [...(dt?.files ?? [])];
    const buba = readBubaDragPaths(dt);
    const vault = draggedVaultFiles(app);
    void (async () => {
      let files: TFile[];
      if (vault.length) files = vault;
      else if (buba) files = buba.map((p) => app.vault.getFileByPath(p)).filter((f): f is TFile => !!f);
      else files = await host.save(system);
      insert(host, spot, files);
    })().catch((error: unknown) => {
      console.error('Buba: files not put on the page', error);
      new Notice(t('uploadFailed', { error: String(error) }));
    });
  };
  const leave = (e: DragEvent): void => {
    if (!isA(e.relatedTarget, Node) || !root.contains(e.relatedTarget)) hideMarker();
  };
  // Capture: the page decides before the editor and before the page's own «Files» drop.
  root.addEventListener('dragover', over, true);
  root.addEventListener('drop', drop, true);
  root.addEventListener('dragleave', leave);
  doc.addEventListener('dragend', hideMarker);
  const out = dragOut(host);
  return () => {
    root.removeEventListener('dragover', over, true);
    root.removeEventListener('drop', drop, true);
    root.removeEventListener('dragleave', leave);
    doc.removeEventListener('dragend', hideMarker);
    out();
    hideMarker();
  };
}

/** Puts embeds of `files` at `spot`: through the editor when there is one, else into the file. */
function insert(host: PageDropHost, spot: Spot, files: readonly TFile[]): void {
  const { app } = host;
  const row = host.file();
  const links: NoteLink[] = files.map((f) => ({
    extension: f.extension,
    link: app.fileManager.generateMarkdownLink(f, row.path),
  }));
  const text = noteDropText(links);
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
