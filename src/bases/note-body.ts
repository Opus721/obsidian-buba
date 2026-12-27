// The text of a note on a page of the module — a row's page and a section page alike: Obsidian's own editor, as
// for a note on a canvas, writing the text only (review 3, P-3). Made once and moved between redraws of the
// page, so typing never loses the cursor; a note changed outside never replaces typed text (review 9, R9-4;
//                                                                                                    
import { StateEffect, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { Component, Notice, type App, type TFile } from 'obsidian';
import {
  joinNote,
  outsideEdits,
  savedBody,
  savedNote,
  splitNote,
  withBody,
} from '../core/bases/page-text.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { showDateTime } from '../platform/bases/ui/cells.ts';
import { isA } from '../platform/dom.ts';
import { PageToc } from './page-toc.ts';
import { taskText } from './task-text.ts';
import { trackPageText } from '../platform/bases/page-files.ts';
import { markdownBlockEditing } from './markdown-block-editing.ts';
import { mermaidActions } from './mermaid-actions.ts';
import { quoteInNote } from '../core/comments/comments.ts';
import { told } from '../platform/bases/ui/refused.ts';
import { TextStamps, type StampClock } from '../core/bases/stamps.ts';
import { afterPaint } from '../platform/ui/frame.ts';
import { bodyTypingScroll } from '../platform/bases/ui/keyboard.ts';
import './mermaid.css';
import './markdown-block-editing.css';

/** The embedded Markdown editor, as Obsidian 1.10–1.14 builds it for canvas notes and embeds. */
interface MarkdownEmbed {
  dirty?: boolean;
  text?: string;
  /** What the embed last read or wrote: a `changed` report with the same text is its own. */
  data?: string | null;
  lastSavedData?: string | null;
  editable?: boolean;
  /** Obsidian's save two seconds after the last key: called, it waits again; `cancel` drops it. */
  requestSave?: { (): void; cancel?(): void };
  save?(text: string | undefined, clear?: boolean): Promise<void>;
  toggleMode?(): void;
  /** Obsidian's own answer to the note's `changed` report: a reload of the whole note when it is clean. */
  onFileChanged?(...args: unknown[]): void;
  load(): void;
  unload(): void;
  loadFile?(): Promise<void>;
  showEditor(): void;
  editMode?: { editor?: EmbedEditor; focus?(): void };
  editor?: EmbedEditor;
}
interface EmbedEditor {
  focus(): void;
  lastLine(): number;
  getLine(n: number): string;
  setCursor(pos: { line: number; ch: number }): void;
  getValue(): string;
  offsetToPos(offset: number): { line: number; ch: number };
  setSelection?(anchor: { line: number; ch: number }, head: { line: number; ch: number }): void;
  scrollIntoView?(
    range: { from: { line: number; ch: number }; to: { line: number; ch: number } },
    center?: boolean,
  ): void;
  replaceRange(text: string, from: { line: number; ch: number }, to?: { line: number; ch: number }): void;
}
type EmbedFactory = (
  ctx: { app: App; containerEl: HTMLElement; state: object },
  file: TFile,
  sub: string,
) => MarkdownEmbed;

/** What a page asks of its text editor beyond the text. */
export interface NoteBodyOptions {
  move?: import('./markdown-block-menu.ts').BlockHost['move'];
  linkStore?: import('./markdown-block-menu.ts').BlockHost['linkStore'];
  child?: import('./markdown-block-menu.ts').BlockHost['child'];
  commentsAvailable?: () => boolean;
  comment?: (block: HTMLElement, quote: string) => void;
  /**
   * «Last edited» of a row (G22): called after the text was saved, at most once a minute, with the time of the save it
   * stamps — a save owed in between when the minute is over, the page closes or the module unloads
   * (core/bases/stamps.ts `TextStamps`); a section page has none.
   */
  stamp?: (at: number, current?: () => boolean) => Promise<void>;
  /** The clock of the stamps: the system's; a test's own. */
  clock?: StampClock;
  /* 
                                                                                                                  
                                       
   */
  readOnly?: () => boolean;
  /** Reads the row format from the bytes being saved, including a marker delivered by Sync while editing. */
  refuseFormat?: (file: TFile, text: string) => void;
}

/** Text editors whose row may owe a «Last edited», with their note: stamped when the module goes. */
const live = new Map<TextStamps, () => TFile>();
const editors = new Set<NoteBody>();
/** Stamps written and not finished yet: what Obsidian's quit waits for. */
const pending = new Set<Promise<void>>();

/**
 * The module unloads, or Obsidian quits (G22): every save of a row's text not stamped yet is stamped now, with its own
 * time. Resolves when those writes are done — Obsidian's `quit` waits for it.
 */
async function flushEditors(seal: boolean): Promise<void> {
  for (const editor of editors) void editor.flush(seal);
  if (seal) editors.clear();
  for (const s of live.keys()) s.close();
  live.clear();
  // Closing a dirty editor can enqueue its stamp only after the body save finishes.
  while (pending.size) await Promise.allSettled([...pending]);
}

export function flushTextStamps(): Promise<void> {
  return flushEditors(false);
}

/** Schema callbacks retire now; the captured row witness stays until every existing text debt has settled. */
export function disposeAfterTextStamps(store: {
  dispose(rows?: Promise<void>): Promise<void>;
}): Promise<void> {
  return store.dispose(flushEditors(true));
}

/** Where the times owed when the window reloads wait for the next start (this vault, this device). */
export const OWED_STAMPS_KEY = 'buba-bases-owed-stamps';

/** One «Last edited» owed when the window went: the note and the time of its save. */
export interface OwedStamp {
  path: string;
  at: number;
}

/**
 * The window reloads (Obsidian's «Reload app» or a plugin's reload — no `quit`, and no write started now would be
 * waited for): the times owed are kept in `save`, synchronously, to be stamped at the next start (`payOwedStamps`).
 */
export function keepOwedStamps(save: (owed: OwedStamp[]) => void): void {
  const owed: OwedStamp[] = [];
  for (const [s, file] of live) s.close((at) => owed.push({ path: file().path, at }));
  if (owed.length) save(owed);
}

/**
 * At start: the times kept when the window reloaded are stamped, each only if the row's «Last edited» is older (an
 * edit since, on this device or another, stays). On unload, leave the remaining work for the next start.
 */
export async function payOwedStamps(
  owed: unknown,
  row: (path: string) => TFile | null,
  edited: (file: TFile) => number | null | Promise<number | null>,
  stamp: (file: TFile, at: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (!Array.isArray(owed)) return;
  for (const item of owed as Partial<OwedStamp>[]) {
    if (signal?.aborted) return;
    if (typeof item?.path !== 'string' || typeof item.at !== 'number' || !Number.isFinite(item.at)) continue;
    const file = row(item.path);
    if (!file) continue;
    const now = await edited(file);
    if (signal?.aborted) return;
    if (now !== null && now >= item.at) continue;
    await stamp(file, item.at).catch((error: unknown) =>
      console.error('Buba: «Last edited» not stamped', error),
    );
  }
}

export class NoteBody extends Component {
  readonly app: App;
  readonly #file: () => TFile;
  readonly #stamps: TextStamps | null;
  readonly #readOnly: () => boolean;
  readonly #refuseFormat: NoteBodyOptions['refuseFormat'];
  readonly #options: NoteBodyOptions;
  #embed: MarkdownEmbed | null = null;
  /** The editor's box: made once, moved between redraws. */
  el: HTMLElement | null = null;
  /* 
                                                                                                                    
                                                                                                   
   */
  #base = '';
  /** Reads of the note and the editor's writes, one at a time: a read never sees a write half done. */
  #queue: Promise<unknown> = Promise.resolve();
  /** The editor held the focus when the page took it out for a redraw. */
  #hadFocus = false;
  #flushing: Promise<void> | null = null;
  readonly #saves = new Set<Promise<void>>();
  #sealed = false;
  #stampCurrent: (() => boolean) | undefined;
  /** The page's contents at its right edge (E9). */
  #toc: PageToc | null = null;
  /** A loaded native preview below the viewport; an explicit edit or outside change starts its editor now. */
  #activateEditor: ((reconcile?: boolean) => void) | null = null;
  #cancelEditorWait: (() => void) | null = null;
  #cancelHeaderWait: (() => void) | null = null;
  #changedWhileLoading = false;
  #revealWhenReady: { line: number } | { quote: string } | null = null;
  #stopReveal?: () => void;
  #focusWhenReady: { edge: 'start' | 'end'; doc: Document; from: Element | null } | null = null;

  constructor(app: App, file: () => TFile, opts: NoteBodyOptions = {}) {
    super();
    this.app = app;
    this.#file = file;
    this.#readOnly = opts.readOnly ?? (() => false);
    this.#refuseFormat = opts.refuseFormat;
    this.#options = opts;
    const stamp = opts.stamp;
    this.#stamps = stamp
      ? new TextStamps(
          (at) => {
            const current = this.#stampCurrent;
            let writing: Promise<void>;
            try {
              writing = stamp(at, current);
            } catch (error) {
              writing = Promise.reject(
                error instanceof Error ? error : new Error('Buba: stamp callback failed', { cause: error }),
              );
            }
            const run = writing
              .catch((error: unknown) => console.error('Buba: «Last edited» not stamped', error))
              .finally(() => pending.delete(run));
            pending.add(run);
          },
          undefined,
          opts.clock,
        )
      : null;
    if (this.#stamps) {
      live.set(this.#stamps, file);
      editors.add(this);
    }
  }

  /** The row's «Last edited» after a save of its text, or the one owed when the page closes (G22). */
  #stamped(closing: boolean, current?: () => boolean): void {
    if (!this.#stamps) return;
    if (!closing) {
      this.#stampCurrent = current;
      live.set(this.#stamps, this.#file);
      editors.add(this);
      return this.#stamps.saved();
    }
    this.#stamps.close();
    live.delete(this.#stamps);
    if (this.#sealed) editors.delete(this);
  }

  override onload(): void {
    editors.add(this);
    this.register(trackPageText(this.app, () => this.quoteText()));
    this.#toc = this.addChild(new PageToc(this.app, this.#file, () => this.el));
    this.registerEvent(
      this.app.metadataCache.on('changed', (f) => {
        if (f.path !== this.#file().path) return;
        if (this.el && !this.#embed) this.#changedWhileLoading = true;
        void this.#serial(() => this.#outside());
      }),
    );
  }

  /** Saves dirty text while the embed is alive, then settles the stamp for that save. Shared with teardown. */
  flush(seal = false): Promise<void> {
    if (this.#flushing && (!seal || this.#sealed)) return this.#flushing;
    let saving: Promise<void> | undefined;
    try {
      if (!this.#sealed && this.#embed?.dirty) {
        this.#embed.requestSave?.cancel?.();
        saving = this.#embed.save?.(this.#embed.text, true);
      }
    } catch (error) {
      saving = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    if (seal) this.#sealed = true;
    // A save not stamped yet gets its «Last edited» now, after the last text is written (G22) — and when that write
    // fails, the saves before it still are, and the page leaves the list of the module's editors either way (G02).
    const saves = new Set(this.#saves);
    if (this.#flushing) saves.add(this.#flushing);
    if (saving) saves.add(saving);
    const run = Promise.allSettled([...saves])
      .then((results) => {
        for (const result of results)
          if (result.status === 'rejected')
            console.error('Buba: the row text not saved as the page closed', result.reason);
      })
      .then(() => this.#stamped(true))
      .finally(() => {
        pending.delete(run);
        if (this.#flushing === run) this.#flushing = null;
      });
    pending.add(run);
    this.#flushing = run;
    return run;
  }

  #trackSave(write: Promise<void>): Promise<void> {
    const run = write.finally(() => this.#saves.delete(run));
    this.#saves.add(run);
    // This waiter reports completion, not success: the returned save and flush retain the actual rejection.
    const settled = run
      .then(
        () => {},
        () => {},
      )
      .finally(() => pending.delete(settled));
    pending.add(settled);
    return run;
  }

  override onunload(): void {
    editors.delete(this);
    this.#stopReveal?.();
    this.#revealWhenReady = null;
    this.#activateEditor = null;
    this.#focusWhenReady = null;
    this.#cancelEditorWait?.();
    this.#cancelEditorWait = null;
    this.#cancelHeaderWait?.();
    void this.flush(true);
    try {
      this.#embed?.unload();
    } catch {
      // the editor is already gone
    }
    this.#embed = null;
    this.el = null;
  }

  /* 
                                                                                                                      
                                                                                                                        
   */
  mount(host: HTMLElement, later = false): void {
    this.#toc?.attach(host);
    if (this.el) {
      host.appendChild(this.el);
      // Moved while typed in: the focus comes back, the cursor where it was.
      if (this.#hadFocus) this.#editor()?.focus();
      this.#hadFocus = false;
      return;
    }
    const el = (this.el = host.createDiv({ cls: 'buba-base-page-body' }));
    if (!later) return void this.#render(el);
    const cancel = afterPaint(el.win, () => {
      // The page closed meanwhile: `onunload` dropped the box.
      if (this.el === el) void this.#render(el, true);
    });
    this.register(cancel);
  }

  detach(): void {
    this.#toc?.detach();
    this.#hadFocus = this.has(activeDocument.activeElement);
    this.el?.detach();
  }

  /** Whether the editor holds the focus. */
  has(el: Element | null): boolean {
    return !!el && !!this.el?.contains(el);
  }

  /** Only the empty space on the text's rail below its last rendered line belongs to the editor. */
  continueBelow(event: MouseEvent, newParagraph = false): void {
    const body = this.el;
    if (
      !body?.isConnected ||
      this.#readOnly() ||
      this.#sealed ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      body.parentElement?.hasClass('buba-base-page-tab-view')
    )
      return;
    const target = event.target as HTMLElement | null;
    const bounds = body.getBoundingClientRect();
    if (
      !target?.matches(
        '.buba-base-page-main, .buba-base-page-doc, .buba-base-page-tab-body, .buba-base-page-body, .markdown-embed-content, .markdown-source-view, .cm-editor, .cm-scroller, .cm-sizer, .cm-content',
      ) ||
      !(target.contains(body) || body.contains(target)) ||
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top
    )
      return;
    this.#activateEditor?.();
    const cm = body.querySelector<HTMLElement>('.cm-editor');
    const view = cm && EditorView.findFromDOM(cm);
    if (!view || view.state.readOnly || !view.state.facet(EditorView.editable)) return;
    const end = view.state.doc.length;
    // cm-content can itself have bottom padding. Only the native last line/block marks where the text ends.
    if (event.clientY < view.documentTop + view.lineBlockAt(end).bottom) return;
    const line = view.state.doc.lineAt(end);
    const last = view.contentDOM.lastElementChild;
    const media =
      '.internal-embed, .cm-embed-block, img:not(.cm-widgetBuffer), video, audio, iframe, table, pre, hr';
    // Selection can expose the source of an embed or divider. The final --- can also close frontmatter.
    const trimmed = line.text.trim();
    const blockEnd = /^(?:`{3,}|~{3,}|(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
    const boundary = blockEnd.test(trimmed);
    const afterBlock =
      trimmed && (boundary || trimmed.startsWith('![') || last?.matches(media) || last?.querySelector(media));
    let insert = afterBlock ? '\n' : '';
    if (newParagraph) {
      // A single newline after a task/list item or ordinary prose is a Markdown continuation.
      // A closing fence or frontmatter delimiter already ends its block. Reuse existing blank lines.
      const previous = line.number > 1 ? view.state.doc.line(line.number - 1).text.trim() : '';
      if (trimmed) insert = boundary ? '\n' : '\n\n';
      else if (previous && !blockEnd.test(previous)) insert = '\n';
    }
    event.preventDefault();
    event.stopPropagation();
    view.dispatch({
      ...(insert ? { changes: { from: end, insert }, userEvent: 'input' } : {}),
      selection: { anchor: end + insert.length },
    });
    view.focus();
  }

  /** Puts the cursor at the end of the text. */
  focusEnd(): void {
    this.#activateEditor?.();
    const ed = this.#editor();
    if (!ed) {
      if (!this.#sealed && !this.#readOnly())
        this.#focusWhenReady = { edge: 'end', doc: activeDocument, from: activeDocument.activeElement };
      return;
    }
    this.#focusWhenReady = null;
    ed.focus();
    const last = ed.lastLine();
    ed.setCursor({ line: last, ch: ed.getLine(last).length });
  }

  /** Puts the cursor at the start of the text, after the properties (RI-2: Enter in a row's title). */
  focusStart(): void {
    this.#activateEditor?.();
    const ed = this.#editor();
    if (!ed) {
      if (!this.#sealed && !this.#readOnly())
        this.#focusWhenReady = { edge: 'start', doc: activeDocument, from: activeDocument.activeElement };
      return;
    }
    this.#focusWhenReady = null;
    ed.focus();
    const value = ed.getValue();
    let front = splitNote(value).front.length;
    // A note that ends on its properties' closing line: the text starts on a new line after it.
    if (front > 0 && front === value.length && !value.endsWith('\n')) {
      ed.replaceRange('\n', ed.offsetToPos(front));
      front += 1;
    }
    ed.setCursor(ed.offsetToPos(front));
  }

  /** The current body, including unsaved typing; quoted history must never point into frontmatter. */
  quoteText(): string | null {
    const value = this.#editor()?.getValue() ?? this.#embed?.data;
    return value == null ? null : splitNote(value).body;
  }

  /** Navigate only if this exact quote still has one place. Native selection reveals folded ancestors. */
  revealQuote(quote: string): void {
    if (quote) this.#reveal({ quote });
  }

  /** Open a resolved heading or block as soon as the native editor is mounted, without taking focus. */
  revealLine(line: number): void {
    this.#reveal({ line });
  }

  #reveal(target: { line: number } | { quote: string }): void {
    this.#stopReveal?.();
    this.#revealWhenReady = target;
    this.#activateEditor?.();
    this.#showPendingReveal();
  }

  #showPendingReveal(): void {
    const target = this.#revealWhenReady;
    if (!target) return;
    let position: number | null = null;
    if ('quote' in target) {
      const editor = this.#editor();
      if (!editor) return;
      this.#revealWhenReady = null;
      const range = quoteInNote(target.quote, editor.getValue());
      if (!range) return;
      position = range.from;
      const from = editor.offsetToPos(range.from);
      const to = editor.offsetToPos(range.to);
      editor.setSelection?.(from, to);
      editor.scrollIntoView?.({ from, to }, true);
    }
    const cm = this.el?.querySelector<HTMLElement>('.cm-editor');
    const view = cm && EditorView.findFromDOM(cm);
    const pane = cm?.closest<HTMLElement>('.buba-base-page-main');
    if (!view || !pane) return;
    if ('line' in target) {
      this.#revealWhenReady = null;
      if (target.line >= view.state.doc.lines) return;
      position = view.state.doc.line(target.line + 1).from;
    }
    if (position === null) return;
    // The whole card scrolls, not the embedded editor's own viewport. Measure the target after CM's layout.
    const measure = {
      read: () => {
        if (position > view.state.doc.length || !pane.contains(view.dom)) return null;
        const rect = view.coordsAtPos(position);
        const top = rect?.top ?? view.documentTop + view.lineBlockAt(position).top;
        const box = pane.getBoundingClientRect();
        return { move: top - box.top - 24, visible: !!rect && top >= box.top && top < box.bottom };
      },
      write: (target: { move: number; visible: boolean } | null) => {
        if (!target || this.#stopReveal !== stop) return;
        const previous = pane.scrollTop;
        pane.scrollTop += target.move;
        if (target.visible && Math.abs(previous - pane.scrollTop) < 1) stop();
      },
    };
    const align = () => view.requestMeasure(measure);
    // The initial page height can clamp the scroll before CM has laid out the requested block.
    const size = new ResizeObserver(align);
    const stop = () => {
      size.disconnect();
      pane.removeEventListener('scroll', align);
      for (const event of ['pointerdown', 'wheel', 'keydown']) pane.removeEventListener(event, stop, true);
      this.#stopReveal = undefined;
    };
    this.#stopReveal = stop;
    size.observe(view.contentDOM);
    if (pane.firstElementChild) size.observe(pane.firstElementChild);
    pane.addEventListener('scroll', align);
    for (const event of ['pointerdown', 'wheel', 'keydown']) pane.addEventListener(event, stop, true);
    align();
  }

  #editor(): EmbedEditor | undefined {
    return this.#embed?.editMode?.editor ?? this.#embed?.editor;
  }

  /** Enter waited for loading; moving to another field/window cancels that request. */
  #wantedFocus(): 'start' | 'end' | null {
    const wanted = this.#focusWhenReady;
    if (wanted && (activeDocument !== wanted.doc || wanted.doc.activeElement !== wanted.from)) {
      this.#focusWhenReady = null;
      return null;
    }
    return wanted?.edge ?? null;
  }

  #serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(job, job);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /**
   * The text is Obsidian's real editor, as for a note on a canvas: click and type. Its title and properties are
   * hidden — they are above, on the page.
   */
  async #render(el: HTMLElement, later = false): Promise<void> {
    const registry = (
      this.app as App & { embedRegistry?: { embedByExtension?: Record<string, EmbedFactory> } }
    ).embedRegistry;
    const make = registry?.embedByExtension?.md;
    if (make) {
      try {
        const file = this.#file();
        const embed = make({ app: this.app, containerEl: el, state: {} }, file, '');
        // The note changed outside is this page's to take (`#outside`): Obsidian's embed would reload the whole
        // note over the cursor when it thinks nothing is typed, and keep its old copy when it thinks something is.
        // Read-only, there is no editor and no cursor: Obsidian's own reload shows the note as Sync or an agent
        // left it (review of 1.4.0, S3).
        if (typeof embed.onFileChanged === 'function') {
          const own = embed.onFileChanged.bind(embed);
          embed.onFileChanged = (...args) => {
            if (this.#readOnly()) own(...args);
          };
        }
        embed.load();
        await embed.loadFile?.();
        //                                                                                                                 
        if (later) await new Promise((go) => el.win.setTimeout(go, 0));
        if (this.el !== el) {
          // The page closed meanwhile: the editor made for it goes with it.
          embed.unload();
          return;
        }
        this.#textOnly(embed);
        this.#base = embed.data ?? '';
        this.#embed = embed;
        const activate = (reconcile = true): void => {
          if (this.#activateEditor !== activate) return;
          this.#activateEditor = null;
          this.#cancelEditorWait?.();
          this.#cancelEditorWait = null;
          if (this.el !== el || this.#sealed) return;
          try {
            embed.editable = !this.#readOnly();
            // Shown without focus (RF-2); explicit focus then addresses the actual editor.
            el.hide();
            if (embed.editable) {
              embed.showEditor();
              // Completion styling is optional; its setup must never unload a working native editor or
              // switch its save path to the plain-text fallback.
              try {
                const cm = el.querySelector<HTMLElement>('.cm-editor');
                const view = cm ? EditorView.findFromDOM(cm) : null;
                view?.dispatch({
                  effects: StateEffect.appendConfig.of([
                    taskText,
                    markdownBlockEditing(() => !this.#sealed && !this.#readOnly() && this.#identity(file)(), {
                      app: this.app,
                      file,
                      linkStore: this.#options.linkStore,
                      move:
                        this.#options.move &&
                        ((request) =>
                          this.#options.move?.({
                            ...request,
                            ready: (destination) =>
                              ![...editors].some(
                                (editor) =>
                                  editor !== this &&
                                  editor.app === this.app &&
                                  (editor.#file() === destination || editor.#file() === file) &&
                                  (editor.#embed?.dirty || editor.#saves.size > 0),
                              ),
                          })),
                      checkSource: (data) => this.#refuseFormat?.(file, data),
                      child: this.#options.child,
                      liveUse: (mentions) =>
                        [...editors].some(
                          (editor) =>
                            editor !== this && editor.app === this.app && mentions(editor.quoteText() ?? ''),
                        ),
                      flush: () => this.flush(),
                    }),
                    bodyTypingScroll(el),
                    mermaidActions({
                      app: this.app,
                      writable: () => !this.#sealed && !this.#readOnly() && this.#identity(file)(),
                      commentsAvailable: this.#options.commentsAvailable ?? (() => false),
                      comment: (block, quote) => this.#options.comment?.(block, quote),
                    }),
                  ]),
                });
              } catch (error) {
                console.warn('Buba: task completion styling unavailable', error);
              }
            }
            const mode = embed.editMode;
            const focus = mode?.focus?.bind(mode);
            if (mode && focus) mode.focus = () => void (mode.focus = focus);
          } catch (error) {
            void this.#fallback(el, error);
            return;
          } finally {
            el.show();
          }
          const wanted = this.#wantedFocus();
          this.#focusWhenReady = null;
          if (wanted === 'start') this.focusStart();
          if (wanted === 'end') this.focusEnd();
          this.#showPendingReveal();
          if (reconcile) void this.#serial(() => this.#outside());
        };
        this.#activateEditor = activate;
        // Long discussions put the text well below the screen. Keep the native preview, but don't build an
        // invisible CodeMirror editor. A single geometry read selects this path; short visible pages stay eager.
        const win = el.win as Window & {
          IntersectionObserver?: typeof IntersectionObserver;
          MutationObserver?: typeof MutationObserver;
        };
        // Keep Obsidian's original first gesture for tasks, links and embedded controls. Hidden native header
        // controls aren't the note body. Async Markdown postprocessors may add an action after loadFile returns.
        const previewActions =
          'input,button,select,textarea,a,summary,[role="button"],[contenteditable]:not([contenteditable="false" i]),.buba-toc-row,.internal-embed,img,video,audio,canvas';
        const interactive = (): boolean =>
          [...el.querySelectorAll(previewActions)].some((node) => {
            if (node.closest('.metadata-container,.inline-title,.embed-title,.markdown-embed-link'))
              return false;
            // Native frontmatter also owns a copy button. Only a genuinely hidden native header is omitted:
            // a visible YAML header and a code block in the note retain their original eager editor/action.
            const header = node.closest('.el-pre.mod-frontmatter.mod-ui');
            if (header) {
              let hidden = false;
              for (
                let at: Element | null = node === header ? header : node.parentElement;
                at && at !== el;
                at = at.parentElement
              ) {
                const style = win.getComputedStyle(at);
                if (style.display === 'none') return false;
                if (style.visibility === 'hidden') hidden = true;
              }
              // A descendant can override inherited visibility:hidden; its visible native action stays eager.
              if (hidden && win.getComputedStyle(node).visibility === 'hidden') return false;
            }
            return true;
          });
        const bounds =
          later && typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        const far = bounds && bounds.height > 0 && bounds.top >= win.innerHeight + 200;
        let pointer: { x: number; y: number } | null = null;
        if (
          !this.#readOnly() &&
          !this.#changedWhileLoading &&
          !this.#wantedFocus() &&
          this.#revealWhenReady === null &&
          far &&
          win.IntersectionObserver &&
          win.MutationObserver &&
          !interactive()
        ) {
          embed.editable = false;
          const observer = new win.IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) activate();
            },
            { rootMargin: '200px 0px' },
          );
          const styledHeaders = new WeakSet<Element>();
          const watchHeaderStyles = (): void => {
            for (const header of el.querySelectorAll('.el-pre.mod-frontmatter.mod-ui'))
              for (const part of [header, ...header.querySelectorAll(previewActions)])
                for (let at: Element | null = part; at && at !== el; at = at.parentElement)
                  if (!styledHeaders.has(at)) {
                    styledHeaders.add(at);
                    content.observe(at, { attributes: true, attributeFilter: ['style'] });
                  }
          };
          const content = new win.MutationObserver(() => {
            watchHeaderStyles();
            if (interactive()) activate();
          });
          const intent = (event: PointerEvent): void => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            pointer = { x: event.clientX, y: event.clientY };
            activate();
            const cm = el.querySelector<HTMLElement>('.cm-editor');
            const view = cm ? EditorView.findFromDOM(cm) : null;
            if (view) {
              view.dispatch({ selection: { anchor: view.posAtCoords(pointer, false) } });
              view.focus();
            } else this.focusEnd();
          };
          const focus = (): void => this.focusStart();
          el.addEventListener('pointerdown', intent, true);
          el.addEventListener('focusin', focus, true);
          this.#cancelEditorWait = () => {
            observer.disconnect();
            content.disconnect();
            el.removeEventListener('pointerdown', intent, true);
            el.removeEventListener('focusin', focus, true);
          };
          observer.observe(el);
          content.observe(el, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['role', 'contenteditable', 'href', 'class'],
          });
          watchHeaderStyles();
        } else activate(false);
        el.dataset.placeholder = t('writeSomething');
        this.#markEmpty();
        el.addEventListener('click', (e) => {
          if (pointer) {
            const same = Math.abs(e.clientX - pointer.x) < 5 && Math.abs(e.clientY - pointer.y) < 5;
            pointer = null;
            if (same) return;
          }
          // A click on the empty space under the text puts the cursor at the end.
          // An embedded table can replace the clicked value with an input before this click bubbles here.
          // Use the original path so a detached value is never mistaken for empty space below the note.
          const path = e.composedPath();
          if (path.some((node) => isA(node, HTMLElement) && node.hasClass('cm-content'))) return;
          const target = e.target as HTMLElement;
          // Obsidian removes the Mermaid widget when its edit button selects the source.
          // The original event path still identifies the block after its button is detached.
          if (
            target.closest('.edit-block-button') &&
            path.some((node) => isA(node, HTMLElement) && node.hasClass('cm-lang-mermaid'))
          )
            return;
          this.focusEnd();
        });
        // A change while the editor was being made. A deferred preview starts on its first outside change,
        // using this same preimage and merge path; no asynchronous native preview reload can overwrite typing.
        if (!this.#activateEditor) void this.#serial(() => this.#outside());
        return;
      } catch (err) {
        return this.#fallback(el, err);
      }
    }
    return this.#plainText(el);
  }

  async #fallback(el: HTMLElement, error: unknown): Promise<void> {
    console.warn('Buba: embedded editor unavailable, plain text box instead', error);
    this.#activateEditor = null;
    this.#cancelEditorWait?.();
    this.#cancelEditorWait = null;
    try {
      this.#embed?.unload();
    } catch {
      // A partially initialized native editor may already have disposed its view.
    }
    this.#embed = null;
    el.show();
    el.empty();
    return this.#plainText(el);
  }

  async #plainText(el: HTMLElement): Promise<void> {
    // Fallback: a plain text box.
    const file = this.#file();
    const text = await this.app.vault.read(file);
    if (this.el !== el || this.#sealed) return;
    const ta = el.createEl('textarea', {
      cls: 'buba-base-page-text',
      attr: { placeholder: t('writeSomething') },
    });
    ta.value = splitNote(text).body;
    const wanted = this.#wantedFocus();
    if (wanted) {
      const at = wanted === 'start' ? 0 : ta.value.length;
      this.#focusWhenReady = null;
      ta.focus();
      ta.setSelectionRange(at, at);
    }
    if (this.#readOnly()) ta.readOnly = true;
    let base = text;
    ta.addEventListener('change', () => {
      if (this.#sealed || this.#readOnly()) return;
      const file = this.#file();
      const current = this.#identity(file);
      const value = ta.value;
      let next = base;
      void told(
        this.#trackSave(
          this.app.vault
            .process(file, (cur) => {
              if (!current()) throw new Error('Buba: row identity changed before text save');
              this.#refuseFormat?.(file, cur);
              // The box holds the text alone: a `---` block at its start is the text's, not properties.
              const r = savedBody(cur, value, base, this.#title);
              next = r.merged ? joinNote(splitNote(cur).front, value) : r.text;
              if (r.merged && ta.value === value) {
                ta.value = splitNote(r.text).body;
                next = r.text;
              }
              this.#bothKept(r.both);
              return r.text;
            })
            .then(() => {
              base = next;
              this.#stamped(false, current);
            }),
        ),
        'page text',
      );
    });
  }

  /* 
                                                                                                        
                                                                                                             
                                                                                                                 
                                                                                                               
                                                                                                                
                                                                                                                
                                                                                                           
                                                                                                           
   */
  #textOnly(embed: MarkdownEmbed): void {
    const save = embed.save?.bind(embed);
    let revision = 0;
    const write = async (text: string | undefined, clear = false): Promise<void> => {
      const draft = ++revision;
      const file = this.#file();
      const current = this.#identity(file);
      //                                                                            
      if (this.#readOnly()) {
        embed.requestSave?.cancel?.();
        embed.dirty = false;
        return;
      }
      if (!clear) {
        if (!current()) return;
        if (this.#refuseFormat) {
          // Obsidian's draft save also sets CodeMirror's text. A slow format check must never replay
          // an earlier keystroke over a newer edit. Keep the draft available to close/autosave now,
          // but only let the still-current, checked revision through to the native quick preview.
          text ??= this.#editor()?.getValue() ?? embed.text ?? '';
          embed.text = text;
          embed.dirty = true;
          embed.requestSave?.();
          const data = await this.app.vault.read(file);
          if (this.#sealed || draft !== revision || !embed.dirty || !current() || this.#readOnly()) return;
          this.#refuseFormat(file, data);
          if (this.#editor()?.getValue() !== text) return;
        }
        await save?.(text, false);
        this.#markEmpty();
        return;
      }
      const value = text ?? embed.text ?? '';
      embed.requestSave?.cancel?.();
      embed.text = value;
      embed.dirty = false;
      if (!this.app.vault.getFileByPath(file.path)) return;
      let saved = false;
      let merged = false;
      await this.#serial(async () => {
        let written = '';
        let next = '';
        let both = 0;
        try {
          await this.app.vault.process(file, (cur) => {
            if (!current()) throw new Error('Buba: row identity changed before text save');
            this.#refuseFormat?.(file, cur);
            const r = savedNote(cur, value, this.#base, this.#title);
            ({ merged, both } = r);
            // Merged: the base is what the editor gave to write; the file's own lines reach the editor after
            // the write, as an outside change — even when more was typed meanwhile.
            next = r.merged ? withBody(cur, value) : r.text;
            return (written = r.text);
          });
        } catch (error) {
          embed.dirty = true;
          console.error('Buba: page text not saved', error);
          new Notice(t('pageTextNotSaved', { error: String(error) }));
          return;
        }
        this.#base = next;
        embed.data = written;
        embed.lastSavedData = written;
        saved = true;
        this.#bothKept(both);
      });
      if (saved && merged) void this.#serial(() => this.#outside());
      if (saved) this.#stamped(false, current);
    };
    embed.save = (text, clear = false) =>
      this.#sealed ? Promise.resolve() : this.#trackSave(write(text, clear));
    embed.toggleMode = () => this.#editor()?.focus();
  }

  #identity(file: TFile): () => boolean {
    const path = file.path;
    return () => file.path === path && this.#file() === file && this.app.vault.getFileByPath(path) === file;
  }

  /** The title of the block that keeps the other version: the words and the time of the merge, as Buba writes it. */
  readonly #title = (): string => t('otherVersion', { when: showDateTime(Date.now()) });

  /*                                                                                                             */
  #bothKept(count: number): void {
    if (count > 0) new Notice(t('bothVersionsKept'), 10_000);
  }

  /** An empty text shows a hint where to write, as Notion's empty page (review 3, P-5). */
  #markEmpty(): void {
    const text = this.#embed?.text ?? '';
    this.el?.toggleClass('is-empty', splitNote(text).body.trim() === '');
  }

  /* 
                                                                                                            
                                                                                                              
                                                                                                           
                                                                                                                
                                                                                                            
                                                                                                                
                                                              
   */
  async #outside(): Promise<void> {
    const file = this.#file();
    this.#activateEditor?.(false);
    const current = this.#identity(file);
    if (!this.#embed || !current()) return;
    const data = await this.app.vault.read(file);
    const e = this.#embed;
    const ed = this.#editor();
    if (!e || !ed || this.#sealed || !current()) return;
    const value = ed.getValue();
    const { edits, synced, merged, both = 0 } = outsideEdits(value, this.#base, data, this.#title);
    const cm = (ed as EmbedEditor & { cm?: EditorView }).cm;
    // A save stamps buba-edited. Replacing hidden YAML during native input can replay the last character
    // after the caret. Saves already take properties from disk. Defer only a header-only editor patch and
    // reread on blur (one listener even across many saves), never a body change or a merge.
    if (cm?.hasFocus && !merged && edits.length === 1 && edits[0]!.from === 0) {
      const front = splitNote(value).front;
      if (front && edits[0]!.to === front.length) {
        this.#cancelHeaderWait?.();
        const resume = () => {
          cancel();
          void this.#serial(async () => {
            if (!this.#sealed && this.#embed === e && current()) await this.#outside();
          });
        };
        const cancel = () => {
          cm.contentDOM.removeEventListener('blur', resume);
          this.#cancelHeaderWait = null;
        };
        this.#cancelHeaderWait = cancel;
        cm.contentDOM.addEventListener('blur', resume);
        return;
      }
    }
    this.#cancelHeaderWait?.();
    //                                                                                                      
    //                                                                                              
    //                                                                                                           
    const keep = edits.length ? scrollPlaces(this.el) : [];
    if (cm?.dispatch && edits.length)
      cm.dispatch({
        changes: edits.map((x) => ({ from: x.from, to: x.to, insert: x.insert })),
        annotations: Transaction.addToHistory.of(false),
      });
    else for (const x of edits) ed.replaceRange(x.insert, ed.offsetToPos(x.from), ed.offsetToPos(x.to));
    // CodeMirror scrolls on its next measure, a frame later. A newer keystroke owns its own scroll.
    const syncedState = cm?.state;
    const back = (): void => {
      if (cm?.state !== syncedState) return;
      for (const [el, top] of keep) el.scrollTop = top;
    };
    if (keep.length) {
      back();
      window.requestAnimationFrame(() => {
        back();
        window.requestAnimationFrame(back);
      });
    }
    if (synced) {
      // The editor is the file: nothing to save, and Obsidian's embed takes the file as its own.
      e.requestSave?.cancel?.();
      e.dirty = false;
      e.text = ed.getValue();
      e.data = e.lastSavedData = this.#base = data;
    } else if (merged) {
      // The editor holds everything the file has: the file is the new base; the merge is saved the usual way.
      this.#base = data;
      e.text = ed.getValue();
      e.dirty = true;
      e.requestSave?.();
    }
    this.#bothKept(both);
    this.#markEmpty();
  }
}

/** The scrolled boxes around `el` with how far each is scrolled, to put them back after an edit. */
function scrollPlaces(el: HTMLElement | null): [HTMLElement, number][] {
  const out: [HTMLElement, number][] = [];
  for (let at = el?.parentElement ?? null; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight) out.push([at, at.scrollTop]);
  return out;
}
