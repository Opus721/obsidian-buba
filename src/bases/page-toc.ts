//                                                                                                                    
//                                                                                                                   
//                                                                                                            
//                                                                             
import { Component, Platform, type App, type TFile } from 'obsidian';
import { EditorView } from '@codemirror/view';
import { currentHeading, outline, type OutlineItem } from '../core/bases/page-insert.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { scrollToHeading } from './page-insert.ts';
import './page-toc.css';

/** Fewer headings than this: no contents, there is nothing to find. */
const MIN_HEADINGS = 2;

export class PageToc extends Component {
  readonly #app: App;
  readonly #file: () => TFile;
  /** The editor's box (note-body.ts): the headings are found in it. */
  readonly #body: () => HTMLElement | null;
  readonly #el: HTMLElement;
  #items: OutlineItem[] = [];
  #scroller: HTMLElement | null = null;
  #frame = 0;
  #settle = 0;
  readonly #onScroll = (): void => {
    // The editor draws the lines it scrolled to after the scroll: lit again once the page has settled.
    window.clearTimeout(this.#settle);
    this.#settle = window.setTimeout(() => this.#light(), 250);
    if (this.#frame) return;
    this.#frame = window.requestAnimationFrame(() => {
      this.#frame = 0;
      this.#light();
    });
  };

  constructor(app: App, file: () => TFile, body: () => HTMLElement | null) {
    super();
    this.#app = app;
    this.#file = file;
    this.#body = body;
    this.#el = createDiv({ cls: 'buba-page-toc', attr: { 'aria-label': t('tocTitle') } });
  }

  override onload(): void {
    this.registerEvent(
      this.#app.metadataCache.on('changed', (f) => {
        if (f.path === this.#file().path) this.#draw();
      }),
    );
  }

  override onunload(): void {
    this.#listen(null);
    if (this.#frame) window.cancelAnimationFrame(this.#frame);
    window.clearTimeout(this.#settle);
    this.#el.remove();
  }

  /** Shows the contents on the page around `host` (the editor's place), at its right edge. */
  attach(host: HTMLElement): void {
    // A phone has no room at the side; its pages scroll by the finger.
    if (Platform.isPhone) return;
    const page = host.closest<HTMLElement>('.buba-base-page');
    if (!page) return;
    page.addClass('has-toc');
    if (this.#el.parentElement !== page) page.appendChild(this.#el);
    this.#listen(page.querySelector<HTMLElement>('.buba-base-page-main'));
    this.#draw();
    // The editor is made after the first attach: the heading being read is lit once it is there.
    window.setTimeout(() => this.#light(), 400);
  }

  /** The text is not shown (another tab of a row's page): neither are its contents. */
  detach(): void {
    this.#listen(null);
    this.#el.detach();
  }

  #listen(scroller: HTMLElement | null): void {
    if (this.#scroller === scroller) return;
    this.#scroller?.removeEventListener('scroll', this.#onScroll);
    this.#scroller = scroller;
    scroller?.addEventListener('scroll', this.#onScroll, { passive: true });
  }

  #draw(): void {
    const el = this.#el;
    const file = this.#file();
    this.#items = outline(this.#app.metadataCache.getFileCache(file)?.headings ?? []);
    el.empty();
    el.toggle(this.#items.length >= MIN_HEADINGS);
    if (this.#items.length < MIN_HEADINGS) return;
    const bars = el.createDiv({ cls: 'buba-page-toc-bars' });
    const panel = el.createDiv({ cls: 'buba-page-toc-pop' });
    for (const it of this.#items) {
      bars.createDiv({ cls: 'buba-page-toc-bar' }).setCssProps({ '--buba-toc-depth': String(it.depth) });
      const row = panel.createDiv({ cls: 'buba-page-toc-row', attr: { title: it.text } });
      row.createSpan({ cls: 'buba-page-toc-row-text', text: it.text });
      row.setCssProps({ '--buba-toc-depth': String(it.depth) });
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        this.#go(it.index);
      });
    }
    this.#light();
  }

  #go(index: number): void {
    const content = this.#body()?.querySelector<HTMLElement>('.cm-content');
    if (content) scrollToHeading(this.#app, content, this.#file(), index, false);
  }

  /** Lights the heading being read: the last one above the top of the page's view. */
  #light(): void {
    const view = this.#view();
    const scroller = this.#scroller;
    if (!view || !scroller) return;
    const headings = this.#app.metadataCache.getFileCache(this.#file())?.headings ?? [];
    const doc = view.state.doc;
    const tops = this.#items.map((it) => {
      const h = headings[it.index];
      const line = Math.min((h?.position.start.line ?? 0) + 1, doc.lines);
      return view.documentTop + view.lineBlockAt(doc.line(line).from).top;
    });
    const box = scroller.getBoundingClientRect();
    // Scrolled to the end, the last headings cannot reach the top: the last one in sight is the one being read.
    const end = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    const at = currentHeading(tops, end ? box.bottom - 48 : box.top + 48);
    const mark = (cls: string) =>
      this.#el.querySelectorAll<HTMLElement>(cls).forEach((x, i) => x.toggleClass('is-current', i === at));
    mark('.buba-page-toc-bar');
    mark('.buba-page-toc-row');
  }

  #view(): EditorView | null {
    const cm = this.#body()?.querySelector<HTMLElement>('.cm-editor');
    return cm ? EditorView.findFromDOM(cm) : null;
  }
}
