// A page of the section "Bases and pages" (stage 5), drawn as a row's page (row-page.ts) without the base's
// properties: where it sits (its parent pages, a press opens one), the icon, the title, the discussion (Buba
// comments) and the text in Obsidian's own editor, which writes the text only; files dropped on the text go into it
// (page-drop.ts). The title is `title` and
// `aliases`, never the file name.
import { Component, Notice, Platform, setIcon, TFile, type App } from 'obsidian';
import { FULL_WIDTH_KEY } from '../core/bases/pages.ts';
import type { SectionNode } from '../core/bases/section.ts';
import { ICON_KEY } from '../core/bases/row.ts';
import { t } from '../core/i18n/dict/bases.ts';
import type { SectionService } from '../platform/bases/section.ts';
import { sectionTarget, referenceMark } from '../core/bases/child-blocks.ts';
import { hereTitle } from './here-title.ts';
import { COMMENT_OPEN_EVENT, type CommentOpenDetail } from '../platform/comments/marks.ts';
import {
  commentOnSelection,
  newThreadsState,
  openDiscussions,
  renderPageThreads,
  type DiscussionsOpts,
  type DiscussionsPanel,
  type ThreadsHost,
} from '../platform/comments/threads.ts';
import {
  commentsPlugin,
  discussionsCount,
  onRowComments,
  openThreadOver,
  rowComments,
  selectionRect,
} from '../platform/bases/ui/comments.ts';
import { attachmentTabs, openAttachment, savePageFiles } from '../platform/bases/ui/files.ts';
import { openIconPicker, renderIcon } from '../platform/bases/ui/icon.ts';
import { keepFieldAboveKeyboard, phoneTitleTap, selectPageTitle } from '../platform/bases/ui/keyboard.ts';
import { NoteBody } from './note-body.ts';
import { pageFileDrops } from './page-drop.ts';
import { menuRow, Popover } from '../platform/bases/ui/popover.ts';
import { copyPathRow } from '../platform/bases/ui/copy-path.ts';
import { askBlockMove, askDelete, BASE_ICON, sectionLink, openEntry, PAGE_ICON } from './section-actions.ts';
import { told } from '../platform/bases/ui/refused.ts';
import './section.css';
import './row-page.css';
import { rule } from '../platform/ui/rule.ts';

export interface DocPageOpts {
  focusTitle?: boolean;
  /** A comment to show in «All discussions» once the page is drawn: the page was opened by its link (C6). */
  discussion?: string;
  close(): void;
  openAsNote(): void;
  onTitle?(): void;
}

export class DocPage extends Component {
  readonly app: App;
  readonly service: SectionService;
  readonly root: HTMLElement;
  #file: TFile;
  readonly #opts: DocPageOpts;
  #text: NoteBody | null = null;
  #titleEl: HTMLTextAreaElement | null = null;
  #commitTitle: (() => void) | null = null;
  #crumbEl: HTMLElement | null = null;
  /** The header button «Inside the page»: shown when the page has sub-pages or bases listed as links. */
  #insideEl: HTMLElement | null = null;
  #insidePop: Popover | null = null;
  #commentsOff: (() => void) | null = null;
  readonly #threads = newThreadsState();
  #panel: DiscussionsPanel | null = null;
  #talkEl: HTMLElement | null = null;

  constructor(app: App, service: SectionService, file: TFile, parent: HTMLElement, opts: DocPageOpts) {
    super();
    this.app = app;
    this.service = service;
    this.#file = file;
    this.#opts = opts;
    this.root = parent.createDiv({ cls: 'buba-base-page buba-doc-page' });
    this.root.dataset.mode = 'page';
    // The page a base's view inline in the text sits on (embed-menu.ts: «Show as a sub-page» of its own page).
    this.root.dataset.bubaPage = file.basename;
  }

  get file(): TFile {
    return this.#file;
  }

  get #store() {
    return this.service.store;
  }

  override onload(): void {
    // A comment's attached file: the middle button and its menu open it in a new tab (S4-c).
    this.register(attachmentTabs(this.app, this.root, () => this.#file.path));
    this.#text = this.addChild(
      new NoteBody(this.app, () => this.#file, {
        linkStore: this.#store,
        move: askBlockMove,
        child: (text, from, path) => {
          const id = sectionTarget(path);
          if (!id || this.service.childBlocks(this.#file, text).get(id)?.from !== from) return;
          const entry = this.service.node(id)?.entry;
          if (!entry || entry.parent !== this.#file.basename) return;
          return { id, kind: entry.kind, delete: (valid) => askDelete(entry, undefined, valid) };
        },
        commentsAvailable: () => !!this.#threadsHost(),
        comment: (block, quote) => this.#threadOver(block, { quote }),
      }),
    );
    // The number of open messages on «All discussions», as on a row page.
    this.register(
      onRowComments((paths) => {
        if (this.#talkEl && paths.includes(this.#file.path)) discussionsCount(this.#talkEl, this.#file.path);
      }),
    );
    if (Platform.isPhone || !Platform.isMobile)
      this.registerDomEvent(
        this.root,
        'click',
        (event) => this.#text?.continueBelow(event, !Platform.isMobile),
        {
          capture: true,
        },
      );
    if (Platform.isMobile)
      this.register(
        keepFieldAboveKeyboard(this.root, () => this.root.querySelector<HTMLElement>('.buba-base-page-main')),
      );
    this.registerEvent(
      this.app.metadataCache.on('changed', (f) => {
        if (f.path !== this.#file.path) return;
        this.#refresh();
        this.#width();
        // Keep body references current even when no tree item changed.
        this.#children();
        this.#opts.onTitle?.();
      }),
    );
    this.registerEvent(
      this.app.vault.on('rename', (f, old) => {
        if (old !== this.#file.path || !(f instanceof TFile)) return;
        this.#file = f;
        this.root.dataset.bubaPage = f.basename;
      }),
    );
    // A parent renamed or moved: the path above the title follows; a page added inside shows in the list.
    this.register(
      this.service.onChange(() => {
        this.#crumbs();
        this.#children();
      }),
    );
    // Files dropped on the text go into it at the drop point; with Ctrl, files are dragged out (C11).
    this.register(
      pageFileDrops({
        app: this.app,
        root: this.root,
        file: () => this.#file,
        textArea: () => this.root.querySelector<HTMLElement>('.buba-base-page-tab-body'),
        refused: () => false,
        pasteFiles: true,
        save: (files) => savePageFiles(this.service.store, this.#file, files),
      }),
    );
    if (this.#threadsHost()) {
      this.register(
        commentOnSelection(this.root, '.buba-base-page-tab-body', t('pageCommentOnText'), (quote) =>
          this.#threadOver(selectionRect(this.root.doc), { quote }),
        ),
      );
      this.registerDomEvent(this.root, COMMENT_OPEN_EVENT as keyof HTMLElementEventMap, (e) => {
        const detail = (e as CustomEvent<CommentOpenDetail>).detail;
        if (detail?.thread)
          this.#threadOver(detail.at ?? null, {
            focus: detail.thread,
            ...(detail.threads ? { threads: detail.threads } : {}),
          });
      });
    }
    this.#draw();
    let interacted = false;
    const interaction = () => {
      interacted = true;
    };
    this.registerDomEvent(this.root, 'pointerdown', interaction, { capture: true });
    this.registerDomEvent(this.root, 'keydown', interaction, { capture: true });
    window.setTimeout(() => {
      if (!this.root.isConnected) return;
      if (!interacted) this.#initialFocus();
      // Opened by a comment link (C6): «All discussions» on that comment.
      const linked = this.#opts.discussion;
      if (linked) this.openDiscussions({ focus: linked, comment: linked });
    }, 120);
  }

  override onunload(): void {
    this.#commitTitle?.();
    this.#commentsOff?.();
    this.#commentsOff = null;
    this.#panel?.close();
    this.#panel = null;
    this.#text = null;
    this.root.remove();
  }

  #draw(): void {
    const r = this.root;
    r.empty();
    this.#width();
    const bar = r.createDiv({ cls: 'buba-base-page-bar' });
    this.#crumbEl = bar.createDiv({ cls: 'buba-base-page-crumb buba-doc-crumbs' });
    this.#crumbs();
    bar.createDiv({ cls: 'buba-base-page-bar-gap' });
    //                                                                          
    const inside = bar.createDiv({
      cls: 'buba-base-page-btn buba-doc-inside-btn clickable-icon',
      attr: { 'aria-label': t('pagesInside') },
    });
    setIcon(inside, 'files');
    inside.createSpan({ cls: 'buba-doc-inside-count' });
    inside.addEventListener('click', () => (this.#insidePop ? this.#insidePop.close() : this.#insideMenu()));
    this.#insideEl = inside;
    if (this.#threadsHost()) {
      const talk = bar.createDiv({
        cls: 'buba-base-page-btn clickable-icon',
        attr: { 'aria-label': t('pageDiscussions') },
      });
      setIcon(talk, 'message-square');
      discussionsCount(talk, this.#file.path);
      talk.addEventListener('click', () => (this.#panel ? this.#panel.close() : this.openDiscussions()));
      this.#talkEl = talk;
    }
    const more = bar.createDiv({
      cls: 'buba-base-page-btn clickable-icon',
      attr: { 'aria-label': t('more') },
    });
    setIcon(more, 'more-horizontal');
    more.addEventListener('click', () => this.#moreMenu(more));
    const main = r.createDiv({ cls: 'buba-base-page-main' });
    const doc = main.createDiv({ cls: 'buba-base-page-doc' });
    this.#iconRow(doc.createDiv({ cls: 'buba-base-page-icon' }));
    this.#title(doc);
    //                                                                                                         
    const discussion = doc.createDiv({ cls: 'buba-base-page-discussion' });
    this.#discussion(discussion);
    const body = doc.createDiv({ cls: 'buba-base-page-tab-body' });
    this.#text?.mount(body);
    this.#children();
  }

  insideItems() {
    const children = this.service.node(this.#file.basename)?.children ?? [];
    const direct = new Set(children.map((c) => c.entry.id));
    const cache = this.app.metadataCache.getFileCache(this.#file);
    const seen = new Set<string>();
    const links: { node: SectionNode; file: TFile; target: string }[] = [];
    for (const ref of [...(cache?.links ?? []), ...(cache?.embeds ?? [])].sort(
      (a, b) => (a.position?.start.offset ?? 0) - (b.position?.start.offset ?? 0),
    )) {
      const path = ref.link.split('#')[0]!;
      const file = this.app.metadataCache.getFirstLinkpathDest(path, this.#file.path);
      if (!file || file === this.#file) continue;
      const id = sectionTarget(file.path);
      const target = file.path + ref.link.slice(path.length);
      if (!id || seen.has(target)) continue;
      if (
        direct.has(id) &&
        !ref.original?.includes('|' + referenceMark) &&
        !(file.extension === 'md' && ref.link.includes('#'))
      )
        continue;
      const node = this.service.node(id);
      if (!node) continue;
      seen.add(target);
      links.push({ node, file, target });
    }
    return { children, links, length: children.length + links.length };
  }

  /** The header button follows what is inside: hidden when nothing, the number beside the icon; an open list redraws. */
  #children(): void {
    const el = this.#insideEl;
    if (!el) return;
    const shown = this.insideItems();
    el.toggle(shown.length > 0);
    el.querySelector('.buba-doc-inside-count')?.setText(shown.length ? String(shown.length) : '');
    if (!shown.length) this.#insidePop?.close();
    else if (this.#insidePop) this.#drawInside(this.#insidePop.el, shown);
  }

  /** A press opens the item, the middle button opens it in another tab. */
  #insideMenu(): void {
    const anchor = this.#insideEl;
    if (!anchor) return;
    const pop = new Popover(this.app, anchor, 'buba-base-menu buba-doc-inside', 280);
    this.#insidePop = pop;
    anchor.addClass('is-active');
    pop.onClose = () => {
      if (this.#insidePop === pop) this.#insidePop = null;
      anchor.removeClass('is-active');
    };
    this.#drawInside(pop.el, this.insideItems());
  }

  #drawInside(el: HTMLElement, shown: ReturnType<DocPage['insideItems']>): void {
    el.empty();
    if (shown.children.length) el.createDiv({ cls: 'buba-base-pop-section', text: t('pagesInside') });
    const draw = (c: SectionNode, file?: TFile, target?: string) => {
      const row = el.createDiv({
        cls: 'buba-doc-child',
        attr: { 'data-id': c.entry.id, role: 'link', tabindex: 0 },
      });
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target === row) {
          e.preventDefault();
          row.click();
        }
      });
      const childFile = file ?? this.service.fileOf(c.entry);
      if (childFile) row.dataset.bubaOpen = childFile.path;
      renderIcon(
        row.createSpan({ cls: 'buba-doc-child-icon' }),
        c.entry.icon,
        c.entry.kind === 'page' ? PAGE_ICON : BASE_ICON,
      );
      const label =
        file &&
        hereTitle(this.app, file, () => {
          if (el.isConnected) this.#children();
        });
      const view = target?.slice((file?.path.length ?? 0) + 1);
      const title = c.entry.title || t('untitled');
      const detail = view && shown.links.some((link) => link.node === c && link.target !== target);
      row.createSpan({ cls: 'buba-doc-child-title', text: label || (detail ? title + ' — ' + view : title) });
      const open = (newTab = false) =>
        target
          ? this.app.workspace.openLinkText(target, this.#file.path, newTab)
          : openEntry(c.entry, newTab);
      row.addEventListener('click', () => {
        this.#insidePop?.close();
        void open();
      });
      // The middle button opens it in a new tab.
      row.addEventListener('auxclick', (e) => {
        if (e.button !== 1) return;
        this.#insidePop?.close();
        void open(true);
      });
    };
    for (const child of shown.children) draw(child);
    if (shown.links.length) {
      if (shown.children.length) rule(el);
      el.createDiv({ cls: 'buba-base-pop-section', text: t('linksTo') });
      for (const link of shown.links) draw(link.node, link.file, link.target);
    }
  }

  #refresh(): void {
    this.#iconRow(this.root.querySelector<HTMLElement>('.buba-base-page-icon'));
    const title = this.#store.title(this.#file);
    const input = this.#titleEl;
    if (input && activeDocument.activeElement !== input && input.value !== title) {
      input.value = title;
      this.#fitTitle();
    }
  }

  /** The pages this one sits in, top first; a press opens one. */
  #crumbs(): void {
    const el = this.#crumbEl;
    if (!el) return;
    el.empty();
    const chain: string[] = [];
    for (let at = this.service.node(this.#file.basename)?.parent ?? null; at;) {
      chain.unshift(at);
      at = this.service.node(at)?.parent ?? null;
      if (chain.length > 50) break;
    }
    const icon = el.createSpan({ cls: 'buba-base-page-crumb-icon' });
    setIcon(icon, 'library');
    el.createSpan({ cls: 'buba-doc-crumb-sep', text: t('sectionTitle') });
    for (const id of chain) {
      const node = this.service.node(id);
      if (!node) continue;
      el.createSpan({ cls: 'buba-doc-crumb-sep', text: '/' });
      const link = el.createSpan({ cls: 'buba-doc-crumb', text: node.entry.title || t('untitled') });
      const crumbFile = this.service.fileOf(node.entry);
      if (crumbFile) link.dataset.bubaOpen = crumbFile.path;
      link.addEventListener('click', () => void openEntry(node.entry));
    }
  }

  #moreMenu(anchor: HTMLElement): void {
    const pop = new Popover(this.app, anchor, 'buba-base-menu', 240);
    const entry = this.service.node(this.#file.basename)?.entry;
    const file = this.#file;
    if (entry) copyPathRow(pop, this.app, file, () => sectionLink(entry, file));
    // A page's own setting, off by default (E7): the text and the bases in it take the whole width of the tab.
    const wide = this.#fullWidth();
    menuRow(pop.el, { icon: 'move-horizontal', label: t('pageFullWidth'), checked: wide }, () => {
      pop.close();
      void told(
        this.app.fileManager.processFrontMatter(this.#file, (fm: Record<string, unknown>) => {
          if (wide) delete fm[FULL_WIDTH_KEY];
          else fm[FULL_WIDTH_KEY] = true;
        }),
        'full width',
      );
    });
    menuRow(pop.el, { icon: 'file-text', label: t('openAsNote') }, () => {
      pop.close();
      this.#opts.openAsNote();
    });
    rule(pop.el);
    menuRow(pop.el, { icon: 'trash-2', label: t('deletePage'), danger: true }, () => {
      pop.close();
      if (entry) askDelete(entry, () => this.#opts.close());
    });
  }

  #fullWidth(): boolean {
    return this.app.metadataCache.getFileCache(this.#file)?.frontmatter?.[FULL_WIDTH_KEY] === true;
  }

  #width(): void {
    this.root.toggleClass('is-full-width', this.#fullWidth());
  }

  #iconRow(el: HTMLElement | null): void {
    if (!el) return;
    el.empty();
    const value = this.#store.rowIcon(this.#file);
    const box = el.createDiv({ cls: 'buba-base-page-icon-box' });
    if (!renderIcon(box, value)) {
      box.remove();
      const add = el.createDiv({ cls: 'buba-base-page-addicon' });
      setIcon(add.createSpan(), 'smile-plus');
      add.createSpan({ text: t('addIcon') });
      add.addEventListener('click', () => this.#pickIcon(add));
      return;
    }
    box.addEventListener('click', () => this.#pickIcon(box));
  }

  #pickIcon(anchor: HTMLElement): void {
    openIconPicker(this.app, anchor, this.#store.rowIcon(this.#file), (v) => {
      this.#store.write(this.#file, ICON_KEY, v).catch((e: unknown) => new Notice(String(e)));
    });
  }

  #title(doc: HTMLElement): void {
    const title = doc.createEl('textarea', {
      cls: 'buba-base-page-title',
      attr: { placeholder: t('newPage'), rows: '1', spellcheck: 'false' },
    });
    title.value = this.#store.title(this.#file);
    let initialTitle = this.#opts.focusTitle ? title.value : '';
    title.addEventListener('blur', () => (initialTitle = ''), { once: true });
    this.#titleEl = title;
    if (Platform.isPhone) phoneTitleTap(title);
    title.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      // Enter goes on to the text, as in Notion.
      title.blur();
      this.#text?.focusEnd();
    });
    let edited = false;
    title.addEventListener('input', () => {
      edited = true;
      this.#fitTitle();
    });
    const commit = () => {
      if (!edited) return;
      edited = false;
      const next = title.value.replace(/[\r\n]+/g, ' ').trim() || initialTitle;
      if (!title.value.trim() && initialTitle) title.value = initialTitle;
      if (next === this.#store.title(this.#file)) return;
      void told(this.#store.setTitle(this.#file, next), 'page title').then(() => this.#opts.onTitle?.());
    };
    this.#commitTitle = commit;
    title.addEventListener('change', commit);
    window.requestAnimationFrame(() => this.#fitTitle());
  }

  #fitTitle(): void {
    const el = this.#titleEl;
    if (!el?.isConnected) return;
    el.setCssStyles({ height: '' });
    el.setCssStyles({ height: `${el.scrollHeight}px` });
  }

  #discussion(el: HTMLElement): void {
    const host = this.#threadsHost();
    if (!host) {
      el.remove();
      return;
    }
    this.#commentsOff = renderPageThreads(el.createDiv(), host, this.#threads, {
      title: t('pageComments'),
      openAll: () => (this.#panel ? this.#panel.close() : this.openDiscussions()),
    });
  }

  #threadsHost(): ThreadsHost | null {
    const storage = rowComments();
    const plugin = commentsPlugin();
    if (!storage || !plugin) return null;
    return {
      plugin,
      storage,
      path: () => this.#file.path,
      quoteText: () => this.#text?.quoteText() ?? null,
      revealQuote: (quote) => {
        this.#panel?.close();
        this.root.win.requestAnimationFrame(() => this.#text?.revealQuote(quote));
      },
      openFile: (path) => {
        const f = this.app.vault.getFileByPath(path);
        if (f) openAttachment(this.app, f, false);
      },
    };
  }

  /** The panel starts under the page bar: the bar's buttons and the window's cross stay in reach. */
  #placePanel(): void {
    const bar = this.root.querySelector<HTMLElement>(':scope > .buba-base-page-bar');
    this.#panel?.el.setCssStyles({ top: `${bar?.offsetHeight ?? 0}px` });
  }

  /* 
                                                                                                                    
                                                                                
   */
  #threadOver(
    at: HTMLElement | DOMRect | null,
    opts: { quote?: string; focus?: string; threads?: string[] },
  ): void {
    const host = this.#threadsHost();
    if (!host) return;
    openThreadOver(this.app, at ?? this.root, host, this.#threads, opts);
  }

  /** «All discussions» of the page (C5), over it from the right; `focus` shows a thread, `quote` starts one. */
  openDiscussions(opts: DiscussionsOpts = {}): void {
    if (this.#panel) {
      this.#panel.show(opts);
      return;
    }
    const host = this.#threadsHost();
    if (!host) return;
    const panel = openDiscussions(this.root, host, this.#threads, {
      ...opts,
      onClose: () => {
        if (this.#panel === panel) this.#panel = null;
        this.#talkEl?.removeClass('is-active');
      },
    });
    this.#panel = panel;
    this.#placePanel();
    if (opts.focus) panel.show({ focus: opts.focus, comment: opts.comment });
    this.#talkEl?.addClass('is-active');
  }

  #initialFocus(): void {
    if (this.#opts.focusTitle && this.#titleEl) {
      selectPageTitle(this.#titleEl, Platform.isPhone);
      return;
    }
    const a = activeDocument.activeElement as HTMLElement | null;
    if (a && this.#text?.has(a)) a.blur();
  }
}
