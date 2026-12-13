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
import {
  editorInfoField,
  EditorSuggest,
  MarkdownRenderChild,
  Notice,
  SuggestModal,
  setIcon,
  type App,
  type Editor,
  type EditorPosition,
  type EditorSuggestContext,
  type EditorSuggestTriggerInfo,
  type Menu,
  type MenuItem,
  type Plugin,
  type TFile,
} from 'obsidian';
import { compactBaseLink } from '../core/bases/page-block.ts';
import { pageViewLink } from './page-view-link.ts';
import {
  blockEdit,
  INSERT_ITEMS,
  insertText,
  outline,
  searchInsert,
  slashAt,
  TOC_BLOCK,
  type InsertItem,
  type InsertKind,
} from '../core/bases/page-insert.ts';
import { locate } from '../core/bases/paths.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { takeOverBaseInsert } from '../platform/bases/insert-base.ts';
import { pageLink, type SectionService } from '../platform/bases/section.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { readBaseYaml } from '../platform/bases/yaml.ts';
import { baseItems, BaseSuggestModal } from '../platform/bases/ui/base-picker.ts';
import { referenceMark } from '../core/bases/child-blocks.ts';
import { newPage, pickLinkedPage } from './section-actions.ts';
import './page-insert.css';

interface InsertCtx {
  app: App;
  store: BasesStore;
  service: SectionService;
}

const LABEL_KEYS = {
  text: 'insText',
  h1: 'insH1',
  h2: 'insH2',
  h3: 'insH3',
  bullet: 'insBullet',
  number: 'insNumber',
  todo: 'insTodo',
  quote: 'insQuote',
  callout: 'insCallout',
  table: 'insTable',
  divider: 'insDivider',
  code: 'insCode',
  mermaid: 'insMermaid',
  toc: 'insToc',
  page: 'insPage',
  pageLink: 'insPageLink',
  base: 'insBase',
  baseView: 'insBaseView',
} as const satisfies Record<InsertKind, string>;

export const insertLabel = (kind: InsertKind): string => t(LABEL_KEYS[kind]);

const WORD_KEYS = {
  page: 'insWordsPage',
  pageLink: 'insPageLink',
  base: 'insWordsBase',
  baseView: 'insWordsBaseView',
  text: 'insWordsText',
  h1: 'insWordsH1',
  h2: 'insWordsH2',
  h3: 'insWordsH3',
  bullet: 'insWordsBullet',
  number: 'insWordsNumber',
  todo: 'insWordsTodo',
  quote: 'insWordsQuote',
  callout: 'insWordsCallout',
  table: 'insWordsTable',
  divider: 'insWordsDivider',
  code: 'insWordsCode',
  mermaid: 'insWordsMermaid',
  toc: 'insWordsToc',
} as const satisfies Record<InsertKind, string>;

/** An item's label and its other words in the interface's language: what the «/» search finds it by. */
const searchText = (kind: InsertKind): string => `${t(LABEL_KEYS[kind])} ${t(WORD_KEYS[kind])}`;

/** The section page `file` is, by its id; `null` — not a page of the section. */
function pageIdOf(ctx: InsertCtx, file: TFile): string | null {
  return ctx.service.pageFile(file.basename)?.path === file.path ? file.basename : null;
}

/** Whether the note is a page of the module: a page of the section or a row's page. */
export function moduleText(ctx: InsertCtx, file: TFile | null | undefined): file is TFile {
  if (!file || file.extension !== 'md') return false;
  return locate(file.path)?.kind === 'row' || pageIdOf(ctx, file) !== null;
}

/** The items the page offers: «Page» only on a page of the section (a row's page has no sub-pages). */
function itemsFor(ctx: InsertCtx, file: TFile): InsertItem[] {
  const page = pageIdOf(ctx, file) !== null;
  return INSERT_ITEMS.filter((it) => it.kind !== 'page' || page);
}

// ---------- doing it ----------

interface InsertRange {
  start: EditorPosition;
  end: EditorPosition;
}

function cursorRange(editor: Editor): InsertRange {
  const at = editor.getCursor();
  return { start: at, end: at };
}

function applyBlock(editor: Editor, kind: InsertKind, range: InsertRange, block = insertText(kind)): void {
  const { line } = range.start;
  const old = editor.getLine(line);
  const previous = line > 0 ? editor.getLine(line - 1) : null;
  const edit = blockEdit(old, range.start.ch, range.end.ch, previous, kind, block);
  const lines = edit.text.slice(0, edit.cursor).split('\n');
  const caret = { line: line + lines.length - 1, ch: lines[lines.length - 1]!.length };
  editor.focus();
  editor.transaction(
    {
      changes: [{ from: { line, ch: 0 }, to: { line, ch: old.length }, text: edit.text }],
      selection: { from: caret },
    },
    'input.complete',
  );
  // Live Preview mounts a nested editor for a table cell after the table's change. A selection-only
  // transaction lets that new widget take focus, just as Obsidian's own Insert table command does.
  if (kind === 'table') editor.setCursor(caret);
}

// A base or view picker can outlive a cursor movement, another edit, or even the originating note.
interface Bookmark {
  from: number;
  to: number;
}
const bookmarks = new WeakMap<EditorView, Bookmark>();
const trackInsert = EditorView.updateListener.of(({ view, changes, docChanged }) => {
  const mark = bookmarks.get(view);
  if (!mark || !docChanged) return;
  changes.iterChangedRanges((from, to) => {
    if (from < mark.to && to > mark.from) bookmarks.delete(view);
  });
  const collapsed = mark.from === mark.to;
  mark.from = changes.mapPos(mark.from, 1);
  mark.to = collapsed ? mark.from : changes.mapPos(mark.to, -1);
});

function deferredRange(app: App, editor: Editor, file: TFile, range: InsertRange): () => InsertRange {
  const view = (editor as Editor & { cm?: EditorView }).cm;
  const mark = { from: editor.posToOffset(range.start), to: editor.posToOffset(range.end) };
  const query = editor.getRange(range.start, range.end);
  if (view) bookmarks.set(view, mark);
  return () => {
    if (
      !view?.dom.isConnected ||
      app.vault.getFileByPath(file.path) !== file ||
      view.state.field(editorInfoField, false)?.file !== file ||
      bookmarks.get(view) !== mark ||
      view.state.sliceDoc(mark.from, mark.to) !== query
    )
      throw new Error(t('insertPlaceChanged'));
    return { start: editor.offsetToPos(mark.from), end: editor.offsetToPos(mark.to) };
  };
}

function insertLinkBlock(editor: Editor, kind: InsertKind, link: string, range: InsertRange): void {
  const text = link + '\n';
  applyBlock(editor, kind, range, { text, cursor: text.length });
}

/** A new base inside the page, or at the top when editing a row. */
async function newBaseHere(
  ctx: InsertCtx,
  editor: Editor,
  file: TFile,
  range = cursorRange(editor),
): Promise<void> {
  try {
    const place = deferredRange(ctx.app, editor, file, range);
    place();
    const { file: base } = await ctx.service.createBase(pageIdOf(ctx, file), t('newBase'), { embed: false });
    const link = compactBaseLink(base.path, base.basename);
    if (!link) throw new Error(t('insertPlaceChanged'));
    insertLinkBlock(editor, 'base', link, place());
  } catch (error) {
    console.error('Buba: base not inserted', error);
    new Notice(t('insertFailed', { error: String(error) }));
  }
}

/** Which view of a base: the only one at once, else Obsidian's suggestion window of its views. */
class ViewModal extends SuggestModal<{ name: string; index: number }> {
  readonly #views: { name: string; index: number }[];
  readonly #pick: (index: number) => void;

  constructor(app: App, views: { name: string; index: number }[], pick: (index: number) => void) {
    super(app);
    this.#views = views;
    this.#pick = pick;
    this.setPlaceholder(t('pickView'));
  }

  getSuggestions(query: string): { name: string; index: number }[] {
    const q = query.trim().toLocaleLowerCase();
    return this.#views.filter((v) => v.name.toLocaleLowerCase().includes(q));
  }

  renderSuggestion(v: { name: string; index: number }, el: HTMLElement): void {
    el.addClass('buba-menu-option-lines');
    el.createDiv({ cls: 'buba-menu-option-title', text: v.name });
  }

  onChooseSuggestion(v: { name: string; index: number }): void {
    this.#pick(v.index);
  }
}

/**
 * Use Obsidian's view subpath so the same view and its settings survive either display mode.
 */
function baseViewHere(ctx: InsertCtx, editor: Editor, file: TFile, range: InsertRange): void {
  const place = deferredRange(ctx.app, editor, file, range);
  const { app } = ctx;
  new BaseSuggestModal(app, baseItems(ctx.store), t('pickBaseForView'), (item) => {
    const file = ctx.store.baseFile(item.id);
    if (!file) return;
    void readBaseYaml(app, file)
      .then((yaml) => {
        const views = (Array.isArray(yaml.views) ? (yaml.views as unknown[]) : []).map((v, index) => {
          const name = (v as { name?: unknown } | null)?.name;
          return { name: typeof name === 'string' && name ? name : t('untitled'), index };
        });
        const put = async (index: number) => {
          try {
            const link = await pageViewLink(
              app,
              file,
              views[index]?.name,
              index,
              referenceMark + file.basename,
              () => !!place(),
            );
            insertLinkBlock(editor, 'baseView', link, place());
          } catch (error) {
            console.error('Buba: view not inserted', error);
            new Notice(t('insertFailed', { error: String(error) }));
          }
        };
        if (views.length > 1) new ViewModal(app, views, (i) => void put(i)).open();
        else void put(0);
      })
      .catch((error: unknown) => new Notice(t('insertFailed', { error: String(error) })));
  }).open();
}

function run(
  ctx: InsertCtx,
  kind: InsertKind,
  editor: Editor,
  file: TFile,
  range = cursorRange(editor),
): void {
  if (kind === 'base') return void newBaseHere(ctx, editor, file, range);
  if (kind === 'baseView') return baseViewHere(ctx, editor, file, range);
  if (kind === 'pageLink') {
    const place = deferredRange(ctx.app, editor, file, range);
    return pickLinkedPage(ctx.app, ctx.service, file, (id, title) => {
      try {
        insertLinkBlock(editor, 'page', pageLink(id, referenceMark + title), place());
      } catch (error) {
        new Notice(t('insertFailed', { error: String(error) }));
      }
    });
  }
  if (kind === 'page') {
    const id = pageIdOf(ctx, file);
    if (id) {
      const place = deferredRange(ctx.app, editor, file, range);
      void newPage(id, (child) => {
        try {
          insertLinkBlock(editor, 'page', pageLink(child.basename, t('newPage')), place());
          return true;
        } catch (error) {
          // The new child is still reachable from the tree and the parent's header.
          new Notice(t('insertFailed', { error: String(error) }));
          return false;
        }
      });
    }
    return;
  }
  applyBlock(editor, kind, range);
}

// ---------- «/» ----------

class SlashSuggest extends EditorSuggest<InsertItem> {
  readonly #ctx: InsertCtx;

  constructor(ctx: InsertCtx) {
    super(ctx.app);
    this.#ctx = ctx;
    this.limit = 50;
    this.setInstructions([
      { command: '↑↓', purpose: t('slashMove') },
      { command: '↵', purpose: t('slashInsert') },
      { command: 'esc', purpose: t('slashClose') },
    ]);
  }

  onTrigger(cursor: EditorPosition, editor: Editor, file: TFile | null): EditorSuggestTriggerInfo | null {
    if (!moduleText(this.#ctx, file)) return null;
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const at = slashAt(before);
    if (!at) return null;
    return { start: { line: cursor.line, ch: at.from }, end: cursor, query: at.query };
  }

  getSuggestions(context: EditorSuggestContext): InsertItem[] {
    const file = context.file;
    if (!moduleText(this.#ctx, file)) return [];
    return searchInsert(itemsFor(this.#ctx, file), context.query, searchText);
  }

  renderSuggestion(item: InsertItem, el: HTMLElement): void {
    el.addClass('mod-complex', 'buba-slash-item', 'buba-menu-option-lines');
    setIcon(el.createDiv({ cls: 'suggestion-icon buba-slash-icon buba-menu-option-icon' }), item.icon);
    el.createDiv({ cls: 'suggestion-content' }).createDiv({
      cls: 'suggestion-title buba-menu-option-title',
      text: insertLabel(item.kind),
    });
    if (item.hint)
      el.createDiv({ cls: 'suggestion-aux buba-menu-option-aux' }).createSpan({
        cls: 'suggestion-hotkey',
        text: item.hint,
      });
  }

  selectSuggestion(item: InsertItem): void {
    const c = this.context;
    if (!c) return;
    this.close();
    run(this.#ctx, item.kind, c.editor, c.file, c);
  }
}

// ---------- the long context menu ----------

interface MenuInternals {
  dom?: HTMLElement;
  scrollEl?: HTMLElement;
  items?: unknown[];
  submenuConfigs?: Record<string, unknown>;
}

/** Obsidian's sections of the editor menu the long menu opens up, with the heading each gets. */
const OPENED = [
  { prefix: 'selection.format', label: 'menuFormatting' },
  { prefix: 'selection.paragraph', label: 'menuParagraph' },
  { prefix: 'selection.insert', label: 'menuInsert' },
] as const;

const sectionOf = (item: unknown): string => (item as { section?: unknown }).section as string;

/**
 * The editor's context menu on a page of the module (C43): Obsidian's «Formatting», «Paragraph» and «Insert» items in
 * the menu itself under a heading each, not in sub-menus; «Insert» also has the module's page, bases and contents, in
 * place of Obsidian's «New base» (a bare base of the whole vault). Obsidian's items keep their own actions. Without
 * the menu's internals (another Obsidian) the module's items are added and the sub-menus stay.
 */
function longMenu(ctx: InsertCtx, menu: Menu, editor: Editor, file: TFile): void {
  const inner = menu as Menu & MenuInternals;
  const items = inner.items;
  const own = itemsFor(ctx, file).filter((it) =>
    ['page', 'pageLink', 'base', 'baseView', 'toc', 'mermaid'].includes(it.kind),
  );
  // Obsidian's «New base» (Bases plugin): the module's «New base» takes its place.
  if (items)
    for (let i = items.length - 1; i >= 0; i--) {
      const dom = (items[i] as { dom?: HTMLElement }).dom;
      if (sectionOf(items[i]) === 'selection.insert.advanced' && dom?.querySelector('.lucide-layout-list'))
        items.splice(i, 1);
    }
  for (const it of own)
    menu.addItem((m) =>
      m
        .setSection('selection.insert.advanced')
        .setTitle(insertLabel(it.kind))
        .setIcon(it.icon)
        .onClick(() => run(ctx, it.kind, editor, file)),
    );
  if (!items || !inner.submenuConfigs) return;
  // Obsidian scrolls a tall menu proportionally to mouse Y on mousemove, and scrolls a
  // partially visible selected item on pointerover. Preserve position across hover handlers;
  // explicit wheel, scrollbar, touch and arrow-key scrolling stay native.
  const { dom, scrollEl } = inner;
  if (dom && scrollEl) {
    scrollEl.addClass('buba-page-menu-scroll');
    for (const event of ['mousemove', 'pointerover'] as const) {
      let before = 0;
      dom.addEventListener(
        event,
        () => {
          before = scrollEl.scrollTop;
        },
        true,
      );
      dom.addEventListener(event, (e) => {
        if (!e.buttons && scrollEl.scrollTop !== before) scrollEl.scrollTop = before;
      });
    }
  }
  // «Formatting» is one item with a sub-menu of its own (not a section's sub-menu): its items come up into the menu.
  const fmt = items.findIndex(
    (x) => sectionOf(x) === 'selection.format' && (x as { submenu?: unknown }).submenu,
  );
  const sub = fmt >= 0 ? (items[fmt] as { submenu?: MenuInternals }).submenu?.items : undefined;
  if (sub) {
    const up = sub.filter((x) => typeof sectionOf(x) === 'string');
    for (const x of up) {
      (x as { menu?: unknown }).menu = menu;
      (x as MenuItem).setSection('selection.format');
    }
    items.splice(fmt, 1, ...up);
  }
  for (const { prefix, label } of OPENED) {
    delete inner.submenuConfigs[prefix];
    const first = items.findIndex((x) => {
      const s = sectionOf(x);
      return typeof s === 'string' && (s === prefix || s.startsWith(`${prefix}.`));
    });
    if (first < 0) continue;
    let head: MenuItem | null = null;
    menu.addItem((m) => {
      head = m
        .setSection(sectionOf(items[first]))
        .setTitle(createFragment((f) => f.createSpan({ cls: 'buba-menu-label-accent', text: t(label) })))
        .setIsLabel(true);
    });
    // The heading goes first among its section's items: the menu keeps their order within a section.
    if (head) items.splice(first, 0, items.splice(items.indexOf(head), 1)[0]);
  }
}

// ---------- the contents block ----------

/**
 * Scrolls the editor or the reading view that holds `el` to the page's heading `index`; with `focus`, the cursor
 * goes to the heading too (the block in the text), without it the page only scrolls (the side contents, E9).
 */
export function scrollToHeading(app: App, el: HTMLElement, file: TFile, index: number, focus = true): void {
  const heading = app.metadataCache.getFileCache(file)?.headings?.[index];
  if (!heading) return;
  const cm = el.closest<HTMLElement>('.cm-editor');
  const view = cm ? EditorView.findFromDOM(cm) : null;
  if (view) {
    const line = Math.min(heading.position.start.line + 1, view.state.doc.lines);
    const pos = view.state.doc.line(line).from;
    const effects = EditorView.scrollIntoView(pos, { y: 'start', yMargin: 24 });
    view.dispatch(focus ? { selection: { anchor: pos }, effects } : { effects });
    if (focus) view.focus();
    return;
  }
  const doc = el.closest('.markdown-preview-view, .markdown-reading-view');
  const all = doc ? [...doc.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')] : [];
  all[index]?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

/** The «Table of contents» block: the page's headings, a press scrolls to one; drawn anew as the headings change. */
class TocBlock extends MarkdownRenderChild {
  readonly #app: App;
  readonly #path: string;

  constructor(app: App, el: HTMLElement, path: string) {
    super(el);
    this.#app = app;
    this.#path = path;
  }

  override onload(): void {
    this.#draw();
    this.registerEvent(
      this.#app.metadataCache.on('changed', (f) => {
        if (f.path === this.#path) this.#draw();
      }),
    );
  }

  #draw(): void {
    const app = this.#app;
    const file = app.vault.getFileByPath(this.#path);
    const box = this.containerEl;
    box.empty();
    box.addClass('buba-toc-block');
    const items = file ? outline(app.metadataCache.getFileCache(file)?.headings ?? []) : [];
    if (!items.length) {
      box.createDiv({ cls: 'buba-toc-empty', text: t('tocEmpty') });
      return;
    }
    for (const it of items) {
      const row = box.createDiv({ cls: 'buba-toc-row', text: it.text });
      row.setCssProps({ '--buba-toc-depth': String(it.depth) });
      row.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (file) scrollToHeading(app, box, file, it.index);
      });
    }
  }
}

export function registerPageInsert(plugin: Plugin, store: BasesStore, service: SectionService): void {
  const ctx: InsertCtx = { app: plugin.app, store, service };
  plugin.registerEditorExtension(trackInsert);
  plugin.registerEditorSuggest(new SlashSuggest(ctx));
  plugin.registerEvent(
    plugin.app.workspace.on('editor-menu', (menu, editor, info) => {
      if (moduleText(ctx, info.file)) longMenu(ctx, menu, editor, info.file);
    }),
  );
  const undo = takeOverBaseInsert(
    plugin.app,
    (f) => moduleText(ctx, f),
    (editor, f) => newBaseHere(ctx, editor, f),
  );
  if (undo) plugin.register(undo);
  plugin.registerMarkdownCodeBlockProcessor(TOC_BLOCK, (_src, el, md) =>
    md.addChild(new TocBlock(plugin.app, el.createDiv(), md.sourcePath)),
  );
}
