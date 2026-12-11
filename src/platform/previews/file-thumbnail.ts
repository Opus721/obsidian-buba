import { Platform, setIcon, type App, type TFile } from 'obsidian';
import { previewBuilds, previewKind } from './plan.ts';
import type { PreviewStore } from './store.ts';

export const IMAGE_EXT: ReadonlySet<string> = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'svg',
  'avif',
]);

export function isImage(f: TFile): boolean {
  return IMAGE_EXT.has(f.extension.toLowerCase());
}

/** Lucide icon of a file (or of an extension). */
export function fileIcon(f: TFile | string): string {
  const e = (typeof f === 'string' ? f : f.extension).toLowerCase();
  if (IMAGE_EXT.has(e)) return 'image';
  if (['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(e)) return 'file-video';
  if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(e)) return 'file-audio';
  if (e === 'pdf') return 'file-text';
  if (['zip', 'rar', '7z'].includes(e)) return 'file-archive';
  if (['xls', 'xlsx', 'csv'].includes(e)) return 'file-spreadsheet';
  return 'file';
}

// ---------- previews ----------

/**
 * Buba's preview store (src/platform/previews, as the asset grid uses it): a 512 px picture of an image, a video
 * frame, the first PDF page, a PSD's own thumbnail, kept on the device. Set by index.ts; without it (tests) the
 * picture is read whole as before.
 */
let previews: PreviewStore | null = null;
/** Thumbnails on screen by file path; a preview that gets ready is put into those still drawn. */
const drawn = new Map<string, Set<HTMLElement>>();
/** The module's one request to the store: the store keeps one list per consumer. */
const CONSUMER = { name: 'bases' };
let asking = 0;

/** Hands the module the preview store; returns the undo (plugin unload). */
export function setPreviews(store: PreviewStore): () => void {
  previews = store;
  const offReady = store.onReady((path) => redraw(path));
  const offRemoved = store.onRemoved((path) => redraw(path));
  return () => {
    offReady();
    offRemoved();
    window.cancelAnimationFrame(asking);
    store.want([], CONSUMER);
    drawn.clear();
    previews = null;
  };
}

/** Whether the store makes a preview of `f` (an image, a video, a PDF, a PSD…). */
export function hasPreview(f: TFile): boolean {
  return !!previewKind(f.extension) && previewBuilds(f.extension, Platform.isIosApp);
}

/**
 * Asks the store for the previews of the thumbnails on screen — only those: rows the view no longer draws
 * (scrolled away, closed) leave the list at the next ask, once a frame.
 */
function askSoon(): void {
  if (asking || !previews) return;
  asking = window.requestAnimationFrame(() => {
    asking = 0;
    for (const [path, els] of drawn) {
      for (const el of els) if (!el.isConnected) els.delete(el);
      if (!els.size) drawn.delete(path);
    }
    previews?.want([...drawn.keys()], CONSUMER);
  });
}

/** The event a thumbnail sends up when its picture comes after it was drawn (a phone's board shows the cover then). */
export const PICTURE_EVENT = 'buba-base-picture';

function redraw(path: string): void {
  const els = drawn.get(path);
  if (!els) return;
  for (const el of els) {
    if (!el.isConnected) continue;
    const had = el.hasClass('has-preview');
    picture(el, path);
    if (had !== el.hasClass('has-preview'))
      el.dispatchEvent(new CustomEvent(PICTURE_EVENT, { bubbles: true }));
  }
}

/** The picture of a thumbnail: the preview when the device has it, the file's icon until then (or for good). */
function picture(el: HTMLElement, path: string): void {
  const ready = previews?.get(path);
  el.querySelector(':scope > .buba-base-thumb-picture')?.remove();
  const box = el.createDiv({ cls: 'buba-base-thumb-picture' });
  el.prepend(box);
  el.toggleClass('has-preview', !!ready);
  if (ready) {
    const img = box.createEl('img', { attr: { src: ready.url, alt: '', draggable: 'false' } });
    if (ready.width > 0 && ready.height > 0) img.style.aspectRatio = `${ready.width} / ${ready.height}`;
  } else setIcon(box.createSpan({ cls: 'buba-base-thumb-icon' }), fileIcon(el.dataset.ext ?? ''));
}

/** A thumbnail of a file with no picture: its icon and its extension. */
function fileTile(el: HTMLElement, f: TFile): void {
  el.addClass('is-file');
  setIcon(el.createSpan({ cls: 'buba-base-thumb-icon' }), fileIcon(f.extension.toLowerCase()));
  el.createSpan({ cls: 'buba-base-thumb-ext', text: f.extension.toUpperCase() });
}

/**
 * A thumbnail: the device preview of a picture, a video (with a play mark), a PDF (with its extension); an SVG is
 * itself; anything else an icon with its extension. Previews are asked for only while the thumbnail is on screen.
 */
export function renderThumb(app: App, parent: HTMLElement, f: TFile, cls = 'buba-base-thumb'): HTMLElement {
  const el = parent.createDiv({ cls });
  el.setAttr('aria-label', f.name);
  const ext = f.extension.toLowerCase();
  if (previews && hasPreview(f)) {
    el.dataset.ext = ext;
    el.addClass('is-preview');
    picture(el, f.path);
    let els = drawn.get(f.path);
    if (!els) drawn.set(f.path, (els = new Set()));
    els.add(el);
    askSoon();
    if (fileIcon(ext) === 'file-video')
      setIcon(el.createSpan({ cls: 'buba-base-thumb-badge mod-play' }), 'play');
    else if (!isImage(f)) el.createSpan({ cls: 'buba-base-thumb-badge', text: f.extension.toUpperCase() });
  } else if (isImage(f)) {
    const img = el.createEl('img', {
      attr: { src: app.vault.getResourcePath(f), loading: 'lazy', draggable: 'false' },
    });
    //                                                                                                    
    //                                         
    img.addEventListener(
      'error',
      () => {
        img.remove();
        fileTile(el, f);
      },
      { once: true },
    );
  } else fileTile(el, f);
  return el;
}
