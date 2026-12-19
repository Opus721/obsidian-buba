//                                                                                                       
//                                                                                                              
//                                                                                                             
//                                                                                                                     
//                                                                                                             
//                                                                                                        
//                                                                                                             
//          
import { collapseMotion, expandMotion } from '../platform/ui/fold-motion.ts';
import { onMiddleClick } from '../platform/middle-click.ts';
import { foldPress } from '../platform/tree-press.ts';
import { addIcon, Menu, Platform, setIcon, type App, type Plugin, type TFile } from 'obsidian';
import type { SectionEntry } from '../core/bases/pages.ts';
import type { Drop, SectionNode } from '../core/bases/section.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { pageLink, type SectionService } from '../platform/bases/section.ts';
import { iconButton } from '../platform/ui/icon-button.ts';
import { copyPathMenu } from '../platform/bases/ui/copy-path.ts';
import { RowMenus, showRowMenu } from '../platform/row-menus.ts';
import type { SectionAction, SectionHost } from '../platform/sections.ts';
import { renderIcon } from '../platform/bases/ui/icon.ts';
import {
  activePageId,
  askDelete,
  askDuplicate,
  BASE_ICON,
  PAGE_ICON,
  askMove,
  sectionLink,
  newBase,
  newPage,
  openCleanup,
  openEntry,
  SECTION_ID,
  section,
  setSection,
  sizeText,
} from './section-actions.ts';
import './section.css';
import { t as tp } from '../core/i18n/dict/bases-phone.ts';
import { told } from '../platform/bases/ui/refused.ts';
import { t as tr } from '../core/i18n/dict/bases-roles.ts';
import { openRoleWindow } from '../platform/bases/ui/role-window.ts';
import { drawFoldTriangle } from '../platform/ui/fold-mark.ts';
import { TASKS_ICON, taskSectionName } from '../core/bases/screens.ts';
import type { TaskScreens } from '../platform/bases/screens.ts';
import { pressByKeys } from '../platform/ui/press-by-keys.ts';
import { ScreensView } from './screens-view.ts';
import { openScreen } from './screens.ts';

/** Local storage key: the pages expanded in the section, on this device. */
const OPEN_KEY = 'buba-section-open';
/** Drag data type of a section row. */
const DRAG_TYPE = 'application/x-buba-section';
/** Part of a row's height at its top and bottom edges where a drop goes before or after it. */
const EDGE = 0.28;

/** The section's place among the tree's sections: the first, above "Files" (30) and "Tags" (40). */
const ORDER = 20;
/** The tree's tab of the section, after the tree's own «All» (0), «Folders» (10) and «Tags» (20). */
const TAB_ID = 'bases';
const TAB_ORDER = 30;
/** «New base» on the section's header: a database with a plus, in Lucide's 24 px grid and stroke. */
const NEW_BASE_ICON = 'buba-database-plus';
const NEW_BASE_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="100" height="100" fill="none" stroke="currentColor" ' +
  'stroke-linecap="round" stroke-linejoin="round">' +
  '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 11 2.92"/><path d="M21 5v7"/>' +
  '<path d="M3 12a9 3 0 0 0 18 0"/><path d="M16 18h6"/><path d="M19 15v6"/></svg>';

/** The section's rows drawn in one tree; several trees (two Buba panels) each have their own. */
class SectionList {
  readonly #app: App;
  readonly #service: SectionService;
  readonly #open: Set<string>;
  readonly #save: () => void;
  readonly #menus: RowMenus;
  readonly #screens: TaskScreens | null;
  readonly root: HTMLElement;
  /** The id being dragged, while a drag from this list goes on. */
  #dragged: string | null = null;
  #lit: { el: HTMLElement; cls: string } | null = null;
  #renaming: string | null = null;
  /** Pages whose items are shrinking after a press; a press waits for the end. */
  readonly #shrinking = new Set<string>();

  constructor(
    app: App,
    service: SectionService,
    el: HTMLElement,
    open: Set<string>,
    save: () => void,
    screens: TaskScreens | null = null,
  ) {
    this.#app = app;
    this.#service = service;
    this.#screens = screens;
    this.#open = open;
    this.#save = save;
    this.root = el.createDiv({ cls: 'buba-section' });
    this.#menus = new RowMenus(el.closest<HTMLElement>('.buba-tree'));
    this.#menus.attach(
      this.root,
      (at) => {
        const id = at.row.dataset.id;
        const node = id ? this.#service.node(id) : null;
        if (!node) return;
        const menu = new Menu();
        this.#fillMenu(menu, node.entry, at.row);
        showRowMenu(menu, at);
      },
      '.tree-item-self[data-id]',
    );
    this.root.addEventListener('click', (evt) => this.#click(evt));
    // The middle button opens an item in a new tab; the press is cancelled so no autoscroll starts.
    onMiddleClick(
      this.root,
      (evt) => {
        const id = this.#rowId(evt);
        return id ? (this.#service.node(id) ?? null) : null;
      },
      (node) => void openEntry(node.entry, true),
    );
    if (!Platform.isMobile) this.#listenDrag();
  }

  #rowId(evt: Event): string | null {
    const self = (evt.target as Element | null)?.closest<HTMLElement>('.tree-item-self[data-id]');
    return self && this.root.contains(self) ? (self.dataset.id ?? null) : null;
  }

  draw(): void {
    if (this.#renaming) return;
    this.root.empty();
    this.#drawTasks();
    const tree = this.#service.tree();
    if (!tree.length) {
      //                                                                                                      
      const self = this.root.createDiv({ cls: 'tree-item' }).createDiv({
        cls: 'tree-item-self is-clickable buba-tree-empty buba-section-new',
        attr: { role: 'button' },
      });
      setIcon(self.createDiv({ cls: 'buba-tree-icon' }), 'plus');
      self.createDiv({ cls: 'tree-item-inner', text: t('newBase') });
      self.addEventListener('click', () => void newBase(null));
      if (this.#screens) this.markActive();
      return;
    }
    for (const node of tree) this.#row(this.root, node);
    this.markActive();
  }

  #row(parent: HTMLElement, node: SectionNode): void {
    const { entry } = node;
    const open = this.#open.has(entry.id) && node.children.length > 0;
    const el = parent.createDiv({ cls: 'tree-item buba-section-item', attr: { 'data-item': entry.id } });
    if (!open) el.addClass('is-collapsed');
    const self = el.createDiv({
      cls: 'tree-item-self is-clickable buba-section-row',
      attr: { 'data-id': entry.id, 'data-kind': entry.kind },
    });
    if (!Platform.isMobile) self.draggable = true;
    // The arrow only shows the state, as a folder's (D-1): the icon folds, the name opens.
    if (node.children.length) {
      self.addClass('mod-collapsible');
      const arrow = self.createDiv({ cls: 'tree-item-icon collapse-icon buba-section-fold' });
      drawFoldTriangle(arrow);
      arrow.toggleClass('is-collapsed', !open);
    }
    const icon = self.createDiv({ cls: 'buba-tree-icon buba-section-icon' });
    renderIcon(icon, entry.icon, entry.kind === 'page' ? PAGE_ICON : BASE_ICON);
    self.createDiv({ cls: 'tree-item-inner', text: entry.title || t('untitled') });
    const actions = self.createDiv({ cls: 'buba-tree-item-actions buba-section-actions' });
    const more = iconButton(
      actions.createDiv({ cls: 'clickable-icon buba-section-more', attr: { 'aria-label': t('more') } }),
    );
    setIcon(more, 'more-horizontal');
    const add = iconButton(
      actions.createDiv({
        cls: 'clickable-icon buba-section-add',
        attr: { 'aria-label': entry.kind === 'page' ? t('addInside') : t('newRow') },
      }),
    );
    setIcon(add, 'plus');
    if (open) this.#children(el, node);
  }

  #children(el: HTMLElement, node: SectionNode): HTMLElement {
    const children = el.createDiv({ cls: 'tree-item-children' });
    for (const child of node.children) this.#row(children, child);
    return children;
  }

  #drawTasks(): void {
    if (!this.#screens) return;
    const box = this.root.createDiv({ cls: 'buba-section-screens' });
    const self = box.createDiv({ cls: 'tree-item' }).createDiv({
      cls: 'tree-item-self is-clickable buba-section-screen',
      attr: { 'data-screen': 'tasks', role: 'button', tabindex: '0' },
    });
    setIcon(self.createDiv({ cls: 'buba-tree-icon buba-section-icon' }), TASKS_ICON);
    self.createDiv({ cls: 'tree-item-inner', text: taskSectionName() });
    pressByKeys(self);
    self.addEventListener('click', (evt) => {
      if (evt.ctrlKey || evt.metaKey || evt.shiftKey || evt.altKey) return;
      void openScreen(this.#app);
    });
    onMiddleClick(
      self,
      () => self,
      () => void openScreen(this.#app, true),
    );
  }

  /** The row of the page or base open in the active tab is highlighted, as the open file in the explorer. */
  markActive(): void {
    const active = !!this.#app.workspace.getActiveViewOfType(ScreensView);
    const tasks = this.root.querySelector<HTMLElement>('.buba-section-screen');
    tasks?.toggleClass('is-active', active);
    if (active) tasks?.setAttribute('aria-current', 'page');
    else tasks?.removeAttribute('aria-current');
    const file = active ? null : this.#app.workspace.getActiveFile();
    for (const self of this.root.querySelectorAll<HTMLElement>('.tree-item-self[data-id]')) {
      const node = this.#service.node(self.dataset.id!);
      const own = node ? this.#service.fileOf(node.entry) : null;
      self.toggleClass('is-active', !!file && own?.path === file.path);
    }
  }

  #click(evt: MouseEvent): void {
    const target = evt.target as Element;
    const id = this.#rowId(evt);
    const node = id ? this.#service.node(id) : null;
    if (!node || !this.#menus.click()) return;
    if (target.closest('.tree-item-inner input')) return;
    const { entry } = node;
    if (target.closest('.buba-section-more')) {
      const menu = new Menu();
      const row = target.closest<HTMLElement>('.tree-item-self')!;
      this.#fillMenu(menu, entry, row);
      showRowMenu(menu, { evt, row });
      return;
    }
    if (target.closest('.buba-section-add')) {
      if (entry.kind === 'page') {
        this.toggle(entry.id, true);
        void newPage(entry.id);
      } else void section()?.openNewRow(entry.id);
      return;
    }
    // As a folder of the Buba tree (D-1, src/platform/tree-press.ts): the icon's zone folds a row with items
    // inside and does nothing on one without; the name, the arrow and the rest open.
    const self = target.closest<HTMLElement>('.tree-item-self')!;
    const parts = {
      arrow: node.children.length ? self.querySelector(':scope > .collapse-icon') : null,
      icon: self.querySelector(':scope > .buba-tree-icon'),
      name: self.querySelector<HTMLElement>(':scope > .tree-item-inner'),
    };
    if (foldPress(parts, target, evt.clientX)) {
      if (node.children.length) this.toggle(entry.id);
      return;
    }
    void openEntry(entry);
  }

  /** Expands or collapses a page in place: its items grow or shrink, as a folder's children (fold-motion.ts). */
  toggle(id: string, open = !this.#open.has(id)): void {
    if (this.#shrinking.has(id)) return;
    if (open) this.#open.add(id);
    else this.#open.delete(id);
    this.#save();
    const el = this.root.querySelector<HTMLElement>(`.buba-section-item[data-item="${CSS.escape(id)}"]`);
    const node = this.#service.node(id);
    if (!el || !node) return;
    const arrow = el.querySelector(':scope > .tree-item-self > .collapse-icon');
    const shown = el.querySelector<HTMLElement>(':scope > .tree-item-children');
    if (open) {
      if (shown || !node.children.length) return;
      el.removeClass('is-collapsed');
      arrow?.removeClass('is-collapsed');
      expandMotion(this.#children(el, node));
      this.markActive();
      return;
    }
    arrow?.addClass('is-collapsed');
    if (!shown) return void el.addClass('is-collapsed');
    this.#shrinking.add(id);
    collapseMotion(shown, () => {
      this.#shrinking.delete(id);
      if (this.#open.has(id)) return;
      shown.remove();
      el.addClass('is-collapsed');
    });
  }

  #fillMenu(menu: Menu, entry: SectionEntry, row: HTMLElement): void {
    menu.addItem((i) =>
      i
        .setTitle(t('itemOpen'))
        .setIcon(entry.kind === 'page' ? PAGE_ICON : BASE_ICON)
        .onClick(() => void openEntry(entry)),
    );
    menu.addItem((i) =>
      i
        .setTitle(t('itemOpenNewTab'))
        .setIcon('file-plus-2')
        .onClick(() => void openEntry(entry, true)),
    );
    menu.addSeparator();
    if (entry.kind === 'page') {
      menu.addItem((i) =>
        i
          .setTitle(t('newPage'))
          .setIcon('file-plus')
          .onClick(() => {
            this.toggle(entry.id, true);
            void newPage(entry.id);
          }),
      );
      menu.addItem((i) =>
        i
          .setTitle(t('newBase'))
          .setIcon(BASE_ICON)
          .onClick(() => {
            this.toggle(entry.id, true);
            void newBase(entry.id);
          }),
      );
      menu.addSeparator();
    }
    const { store } = this.#service;
    const structureLocked = entry.kind === 'base' && !!store.refusal(entry.id, 'structure-write');
    if (!structureLocked)
      menu.addItem((i) =>
        i
          .setTitle(t('itemRename'))
          .setIcon('pencil')
          .onClick(() => this.rename(entry, row)),
      );
    menu.addItem((i) =>
      i
        .setTitle(t('itemDuplicate'))
        .setIcon('copy')
        .onClick(() => askDuplicate(entry)),
    );
    const file = this.#service.fileOf(entry);
    if (file) copyPathMenu(menu, this.#app, row, file, () => sectionLink(entry, file));
    if (!structureLocked)
      menu.addItem((i) =>
        i
          .setTitle(t('itemMoveTo'))
          .setIcon('folder-input')
          .onClick(() => askMove(entry)),
      );
    if (entry.kind === 'base') {
      menu.addSeparator();
      menu.addItem((i) => {
        i.setTitle(sizeText(this.#service, entry.id)).setIcon('hard-drive').setDisabled(true);
      });
      if (!structureLocked)
        menu.addItem((i) =>
          i
            .setTitle(t('cleanUp'))
            .setIcon('brush-cleaning')
            .onClick(() => void openCleanup(entry.id)),
        );
      //                                                                                         
      menu.addItem((i) =>
        i
          .setTitle(tr('roleMenu'))
          .setIcon('list-checks')
          .onClick(() => openRoleWindow(this.#service.app, this.#service.store, entry.id)),
      );
      // The whole base closed against accidental edits, as in its view's tab menu (audit item 14).
      const info = store.base(entry.id);
      if (info && !store.newer(entry.id)) {
        const locked = info.locked === true;
        menu.addItem((i) =>
          i
            .setTitle(t(locked ? 'unlockBase' : 'lockBase'))
            .setIcon(locked ? 'lock-open' : 'lock')
            .onClick(() => void told(store.setLocked(entry.id, !store.base(entry.id)?.locked), 'base lock')),
        );
      }
    }
    menu.addSeparator();
    if (!structureLocked)
      menu.addItem((i) =>
        i
          .setTitle(t('itemDelete'))
          .setIcon('trash-2')
          .setWarning(true)
          .onClick(() => askDelete(entry)),
      );
  }

  /** Rename in place, as Obsidian's file explorer: Enter or leaving the field saves, Esc cancels. */
  rename(entry: SectionEntry, row: HTMLElement): void {
    if (entry.kind === 'base' && this.#service.store.refusal(entry.id, 'structure-write')) return;
    const inner = row.querySelector<HTMLElement>('.tree-item-inner');
    if (!inner) return;
    this.#renaming = entry.id;
    inner.empty();
    inner.createSpan({
      cls: 'buba-section-rename-label',
      text: entry.title || t('untitled'),
      attr: { 'aria-hidden': 'true' },
    });
    const input = inner.createEl('input', {
      cls: 'buba-section-rename',
      attr: { type: 'text', spellcheck: 'false', 'aria-label': t('itemRename') },
    });
    input.value = entry.title;
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      this.#renaming = null;
      const next = input.value.trim();
      if (save && next !== entry.title) void told(this.#service.rename(entry, next), 'rename');
      this.draw();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      //                                                                
      if (!e.isComposing && (e.key === 'Enter' || e.key === 'Escape')) finish(true);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  }

  // ---------- drag ----------

  #listenDrag(): void {
    const root = this.root;
    root.addEventListener('dragstart', (evt) => {
      const id = this.#rowId(evt);
      const node = id ? this.#service.node(id) : null;
      const dt = evt.dataTransfer;
      if (!node || !dt) return;
      this.#dragged = node.entry.id;
      dt.effectAllowed = 'copyMove';
      dt.setData(DRAG_TYPE, node.entry.id);
      // Dropped into a note, a page becomes its link, as a file dragged from the explorer.
      const file = this.#service.fileOf(node.entry);
      // The title as a link's label takes it: a «]]» or a line break from Notion or the bot broke the link.
      if (node.entry.kind === 'page') dt.setData('text/plain', pageLink(node.entry.id, node.entry.title));
      else if (file) dt.setData('text/plain', `![[${file.path}]]`);
    });
    root.addEventListener('dragover', (evt) => {
      const drop = this.#dropAt(evt);
      if (!drop) return this.#light(null);
      evt.preventDefault();
      if (evt.dataTransfer) evt.dataTransfer.dropEffect = 'move';
    });
    root.addEventListener('dragleave', (evt) => {
      if (!root.contains(evt.relatedTarget as Node | null)) this.#light(null);
    });
    root.addEventListener('drop', (evt) => {
      const drop = this.#dropAt(evt);
      this.#light(null);
      const id = this.#dragged;
      this.#dragged = null;
      if (!drop || !id) return;
      evt.preventDefault();
      if (drop.kind === 'inside') this.toggle(drop.target, true);
      void told(this.#service.move(id, drop), 'move');
    });
    root.addEventListener('dragend', () => {
      this.#dragged = null;
      this.#light(null);
    });
  }

  /** Where a drag over the list would drop: the top or bottom edge of a row — before or after; a page's middle — into it. */
  #dropAt(evt: DragEvent): Drop | null {
    if (!this.#dragged || !evt.dataTransfer?.types.includes(DRAG_TYPE)) return null;
    const self = (evt.target as Element | null)?.closest<HTMLElement>('.tree-item-self[data-id]');
    const target = self?.dataset.id;
    if (!self || !target || target === this.#dragged) {
      this.#light(null);
      return null;
    }
    const box = self.getBoundingClientRect();
    const y = (evt.clientY - box.top) / Math.max(1, box.height);
    const page = self.dataset.kind === 'page';
    const kind: Drop['kind'] = page && y > EDGE && y < 1 - EDGE ? 'inside' : y < 0.5 ? 'before' : 'after';
    const drop: Drop = { kind, target };
    // Into its own child: not a place.
    if (isUnder(this.#service, target, this.#dragged)) {
      this.#light(null);
      return null;
    }
    this.#light({ el: self, cls: `is-drop-${kind}` });
    return drop;
  }

  #light(next: { el: HTMLElement; cls: string } | null): void {
    if (this.#lit && (this.#lit.el !== next?.el || this.#lit.cls !== next?.cls))
      this.#lit.el.removeClass(this.#lit.cls);
    this.#lit = next;
    next?.el.addClass(next.cls);
  }
}

function isUnder(service: SectionService, id: string, ancestor: string): boolean {
  for (let at: string | null = id; at; at = service.node(at)?.parent ?? null)
    if (at === ancestor) return true;
  return false;
}

/* 
                                                                                                                  
                                                                                                                   
                                                                                          
 */
export function registerSection(
  plugin: Plugin,
  host: SectionHost | null,
  service: SectionService,
  opts: {
    openPage(file: TFile, o: { newTab?: boolean; focusTitle?: boolean }): Promise<void>;
    openNewRow(baseId: string): Promise<void>;
    screens?: TaskScreens | null;
  },
): void {
  const { app } = plugin;
  const stored = app.loadLocalStorage(OPEN_KEY) as unknown;
  const open = new Set<string>(Array.isArray(stored) ? stored.filter((x) => typeof x === 'string') : []);
  const lists = new Set<SectionList>();
  const save = () => {
    app.saveLocalStorage(OPEN_KEY, [...open]);
  };
  setSection({
    app,
    service,
    host,
    openPage: (file, o) => opts.openPage(file, o),
    openNewRow: (baseId) => opts.openNewRow(baseId),
    expand: (id) => {
      open.add(id);
      save();
      for (const list of lists) list.draw();
    },
  });
  plugin.register(() => setSection(null));
  plugin.register(service.onChange(() => lists.forEach((l) => l.draw())));
  const screens = opts.screens ?? null;
  const mark = () => lists.forEach((l) => l.markActive());
  plugin.registerEvent(app.workspace.on('active-leaf-change', mark));
  plugin.registerEvent(app.workspace.on('file-open', mark));
  if (!host) return;
  addIcon(NEW_BASE_ICON, NEW_BASE_ICON_SVG);
  // The tree on the tab «Bases», in the left panel (G32): a command for a hotkey or a phone's quick action; the
  // ribbon's icon does the same on a phone.
  plugin.addCommand({
    id: 'bases-show-in-tree',
    name: tp('cmdShowInTree'),
    callback: () => host.showTreeTab(TAB_ID),
  });
  plugin.register(
    host.registerTreeTab({
      id: TAB_ID,
      title: tp('treeTab'),
      icon: 'box',
      order: TAB_ORDER,
      sections: [SECTION_ID],
    }),
  );

  // The list of the section in a tree; each drawn list is redrawn on every change.
  const mount = (el: HTMLElement) => {
    const list = new SectionList(app, service, el, open, save, screens);
    lists.add(list);
    list.draw();
    return () => {
      lists.delete(list);
      list.root.remove();
    };
  };
  // "New base" and "New page": icons on the section's header and, in the same order, items of the header's menu.
  const actions: readonly SectionAction[] = [
    { icon: NEW_BASE_ICON, title: t('newBase'), run: () => void newBase(activePageId()) },
    { icon: 'file-plus', title: t('newPage'), run: () => void newPage(activePageId()) },
  ];
  const block = {
    id: SECTION_ID,
    title: t('sectionTitle'),
    order: ORDER,
    actions,
    menu: (menu: Menu) => {
      const parent = activePageId();
      menu.addItem((i) =>
        i
          .setTitle(t('newBase'))
          .setIcon(NEW_BASE_ICON)
          .onClick(() => void newBase(parent)),
      );
      menu.addItem((i) =>
        i
          .setTitle(t('newPage'))
          .setIcon('file-plus')
          .onClick(() => void newPage(parent)),
      );
    },
    render: mount,
  };
  // The section once its items are read, so a vault with bases does not show «+ New base» for a moment.
  let alive = true;
  plugin.register(() => {
    alive = false;
  });
  void service.ready().then(() => {
    if (alive) plugin.register(host.registerTreeSection(block));
  });
}
