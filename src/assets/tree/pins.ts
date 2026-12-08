//                                                                                                                
// the «All folders» row of its «Files» section, the menu of a pinned row and the «Pin folder» / «Unpin folder»
// items of the folder menu. A pinned row shows the folder's icon and color and its name, no count; its icon by x
// and its text by y are those of a folder row at the top level (the same cells and classes). With «Path of pinned
// folders» on (Settings → Buba) the parent's path follows the name, faint: the row always draws it, a body class
// shows it (src/platform/tree-look.ts), so the setting applies at once. Only pins whose folders exist on this
//                                                                                                                 
// its header and 4 rows, never under 4 (pins-model.ts: `PIN_SHARE`, `TREE_KEEP_ROWS`, `PIN_MIN_ROWS`). All pins
// fit — all show, no «N more»; else `B − 1` and «N more», never «1 more». The view measures and gives `B`
// (`setRows`); the rows are redrawn only when what they show changes. The chosen pin is always visible, last when
// it is behind «N more». «N more» opens and closes only by a press (and «Move down» past the last shown), never by
// a resize; it is kept in the leaf state (`pinsOpen`). The set and order of pins are shared data (storage `pin`,
// the ranks of pins-model.ts); which pin is chosen is the tree view's (its leaf state).
import { Menu, Notice, Platform, setIcon, type App, type TFolder } from 'obsidian';
import { colorCss } from '../../core/color/value.ts';
import { t } from '../../core/i18n/dict/tree.ts';
import { treeFolderIcon } from '../../core/icon/choices.ts';
import type { FolderLook, PinnedFolder } from '../../core/storage/types.ts';
import { ownTitle } from '../../platform/menu-title.ts';
import { RowMenus, showRowMenu } from '../../platform/row-menus.ts';
import { setRowAdd, type RowAdd } from '../../platform/row-add.ts';
import { contrastClasses } from '../../platform/color/dot.ts';
import { addCopyFolderLink } from '../folder-links.ts';
import { pickColor, pickIcon, type FolderLookStorage } from './folder-menu.ts';
import {
  addedPinRanks,
  canPin,
  PIN_LIMIT,
  PIN_ROWS_DEFAULT,
  pinsShown,
  steppedPinRanks,
  visiblePins,
} from './pins-model.ts';
import './pins.css';

/** The menu section of «Pin folder» and «Unpin folder»: its items are drawn in the accent color (pins.css). */
export const PIN_SECTION = 'buba-pin';
/*                                                                                                      */
const PIN_TEXT = 'buba-menu-pin';
const UNPIN_TEXT = 'buba-menu-unpin';
const LOW_CONTRAST = ['mod-low-contrast-light', 'mod-low-contrast-dark'];

/** Storage with pins: without them (journals failed, an old storage) there are no pins and no pin items. */
export function pinStorage(storage: FolderLookStorage | undefined): FolderLookStorage | null {
  return storage && typeof storage.pinnedFolders === 'function' ? storage : null;
}

/** Whether folder `path` exists in this vault. */
const existsIn =
  (app: App) =>
  (path: string): boolean =>
    app.vault.getFolderByPath(path) !== null;

/*                                                      */
export function shownPins(app: App, storage: FolderLookStorage | undefined): PinnedFolder[] {
  const pins = pinStorage(storage);
  return pins ? visiblePins(pins.pinnedFolders(), existsIn(app)) : [];
}

/** A pin write; on failure a notice, details in the console, and `false`. */
async function write(run: () => Promise<void>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    console.error('Buba: pinned folders not saved', error);
    new Notice(t('pinFailed'));
    return false;
  }
}

/** Ranks of one or several pins: one write either way. */
function writeRanks(storage: FolderLookStorage, list: readonly PinnedFolder[]): Promise<void> {
  const [one] = list;
  if (list.length === 1 && one) return storage.setFolderPin(one.path, one.rank);
  return list.length ? storage.setFolderPins(list) : Promise.resolve();
}

/* 
                                                                                                                   
                                                                          
 */
export function pinFolder(storage: FolderLookStorage, folder: TFolder): void {
  const ranks = addedPinRanks(storage.pinnedFolders(), folder.path);
  void write(() => writeRanks(storage, ranks));
}

export function unpinFolder(storage: FolderLookStorage, path: string): void {
  void write(() => storage.setFolderPin(path, null));
}

/* 
                                                                                                                
                                                                      
 */
export function addPinItem(
  menu: Menu,
  app: App,
  storage: FolderLookStorage | undefined,
  folder: TFolder,
): void {
  const pins = pinStorage(storage);
  if (!pins) return;
  const all = pins.pinnedFolders();
  if (all.some((pin) => pin.path === folder.path)) {
    menu.addItem((item) =>
      item
        .setSection(PIN_SECTION)
        .setTitle(ownTitle(t('unpinFolderItem'), UNPIN_TEXT))
        .setIcon('pin-off')
        .onClick(() => unpinFolder(pins, folder.path)),
    );
    return;
  }
  const free = canPin(all, existsIn(app));
  //                                                                                                   
  const count = Math.min(visiblePins(all, existsIn(app)).length, PIN_LIMIT);
  menu.addItem((item) => {
    item
      .setSection(PIN_SECTION)
      .setTitle(
        ownTitle(free ? t('pinFolderItem') : t('pinFolderFull', { count, limit: PIN_LIMIT }), PIN_TEXT),
      )
      .setIcon('pin')
      .onClick(() => {
        if (canPin(pins.pinnedFolders(), existsIn(app))) pinFolder(pins, folder);
      });
    if (!free) item.setDisabled(true);
  });
}

/** What the pins section needs from the tree view. */
export interface PinsHost {
  readonly app: App;
  storage(): FolderLookStorage | undefined;
  /** The chosen pin, `null` for «All folders». */
  chosen(): string | null;
  /** Whether the «Folders» tab is open: only there «All folders» is shown and can be the chosen row. */
  showsFolders(): boolean;
  /** A press on a pinned row (`pin`) or on «All folders» (`null`). */
  choose(pin: string | null): void;
  /** Whether Obsidian knows icon `id`. */
  knows(id: string): boolean;
  /** The "+" of «All folders»: a new folder in the vault root. */
  readonly newRootFolder: RowAdd;
  /** «N more» opened or closed: the leaf state is saved (`pinsOpen`). */
  opened(): void;
}

/** The rows of the «Pinned» section and «All folders», redrawn on any pin or look change. */
export class PinsSection {
  readonly #host: PinsHost;
  readonly #menus: RowMenus;
  /** «N more» is open. */
  #open = false;
  #body: HTMLElement | null = null;
  #allFolders: HTMLElement | null = null;
  /** Drawn pinned rows by path. */
  #rows = new Map<string, HTMLElement>();
  /**
   * Steps off while «N more» is closed and the chosen pin stands last in front of it, out of its place: on it both
   * («Move up»/«Move down» change the order behind «N more» and show nothing), on the row above it «Move down»
   * (it would go behind «N more» and vanish). With «N more» open every row is in its place.
   */
  #offSteps = new Map<string, readonly (-1 | 1)[]>();
  #lit: HTMLElement | null = null;
  /** The section's rows `B`, «N more» among them (pins-model.ts, `nextPinRows`); before a measure, today's look. */
  #sectionRows: number = Platform.isPhone ? PIN_ROWS_DEFAULT.phone : PIN_ROWS_DEFAULT.desktop;
  /** What the last draw showed: «N more» open, and how many pins in front of it while closed; `''` before. */
  #drawn = '';
  /** `B` was measured or read back from the leaf state: the leaf state keeps it (`pinRowsFields`). */
  #measured = false;

  constructor(host: PinsHost, tree: HTMLElement | null = null) {
    this.#host = host;
    this.#menus = new RowMenus(tree);
  }

  /** «All folders», the last row of the «Files» section; shown only in the «Folders» tab (pins.css). */
  drawAllFolders(container: HTMLElement): void {
    const self = container
      .createDiv({ cls: 'tree-item buba-tree-all-folders' })
      .createDiv({ cls: 'tree-item-self is-clickable', attr: { 'data-all-folders': '' } });
    setIcon(self.createDiv({ cls: 'buba-tree-icon' }), 'folders');
    self.createDiv({ cls: 'tree-item-inner', text: t('allFolders') });
    self.addEventListener('click', () => {
      if (this.#menus.click()) this.#host.choose(null);
    });
    if (!Platform.isMobile) setRowAdd(self, this.#host.newRootFolder);
    this.#allFolders = self;
    this.mark();
  }

  /** The body of the «Pinned» section; its rows are drawn now and on `draw`. */
  mount(body: HTMLElement): void {
    this.#body = body;
    this.#menus.attach(body, (at) => this.#menu(at.row.dataset.pin ?? '', at), '.tree-item-self[data-pin]');
    body.addEventListener('click', (evt) => {
      const self = (evt.target as Element | null)?.closest?.<HTMLElement>('.tree-item-self');
      if (!self || !body.contains(self) || !this.#menus.click()) return;
      if (self.dataset.pin !== undefined) this.#host.choose(self.dataset.pin);
      else if (self.hasClass('buba-tree-pin-more')) {
        this.#open = !this.#open;
        this.draw();
        this.#host.opened();
      }
    });
    this.draw();
  }

  /** The pins shown on this device, in their order. */
  pins(): PinnedFolder[] {
    return shownPins(this.#host.app, this.#host.storage());
  }

  /** Redraws the pinned rows: the pins, their looks, the choice or the device changed. */
  draw(): void {
    const body = this.#body;
    if (!body) return;
    body.empty();
    this.#rows.clear();
    this.#offSteps.clear();
    this.#lit = null;
    const pins = this.pins();
    const limit = pinsShown(pins.length, this.#sectionRows);
    this.#drawn = this.#look(pins.length);
    const chosen = this.#host.chosen();
    let list = pins.map((pin) => pin.path);
    const more = pins.length > limit;
    if (more && !this.#open) {
      list = list.slice(0, limit);
      // The chosen pin stays in sight: behind «N more» it takes the last place shown.
      if (chosen !== null && !list.includes(chosen) && pins.some((pin) => pin.path === chosen)) {
        list[limit - 1] = chosen;
        this.#offSteps.set(chosen, [-1, 1]);
        if (limit > 1) this.#offSteps.set(list[limit - 2]!, [1]);
      }
    }
    for (const path of list) this.#drawPin(body, path);
    if (more) this.#drawMore(body, pins.length - limit);
    this.mark();
  }

  /** The section's rows `B`. */
  rows(): number {
    return this.#sectionRows;
  }

  /** «N more» is open. */
  isOpen(): boolean {
    return this.#open;
  }

  /** `B` measured last (or read back from the leaf state), `null` before any. */
  measured(): number | null {
    return this.#measured ? this.#sectionRows : null;
  }

  /** The section has `rows` rows now: the pinned rows are redrawn only when what they show changed. */
  setRows(rows: number): void {
    this.#measured = true;
    if (rows === this.#sectionRows) return;
    this.#sectionRows = rows;
    if (this.#body && this.#drawn !== '' && this.#look(this.pins().length) !== this.#drawn) this.draw();
  }

  /** «N more» open or closed from the leaf state; redrawn when it changed. */
  setOpen(open: boolean): void {
    if (open === this.#open) return;
    this.#open = open;
    if (this.#body) this.draw();
  }

  /**
   * The step of the pinned rows on screen, px: from the first two drawn, 0 when fewer than two or not shown (another
   * tab, the section closed).
   */
  pitch(): number {
    const [first, second] = this.#rows.values();
    if (!first || !second) return 0;
    const pitch = second.getBoundingClientRect().top - first.getBoundingClientRect().top;
    return pitch > 0 ? pitch : 0;
  }

  /** The pinned rows' height on screen, px (0 when not shown): the fixed block less them is the rest of it. */
  height(): number {
    return this.#body?.getBoundingClientRect().height ?? 0;
  }

  /** What `total` pins look like in the section now: «N more» open and whether it is there, or how many show. */
  #look(total: number): string {
    return this.#open ? `open:${total > this.#sectionRows}` : `closed:${pinsShown(total, this.#sectionRows)}`;
  }

  /** The chosen row is marked as the open folder's row; also after the tab changed. */
  mark(): void {
    const chosen = this.#host.chosen();
    for (const [path, self] of this.#rows) self.toggleClass('is-active', path === chosen);
    this.#allFolders?.toggleClass('is-active', chosen === null && this.#host.showsFolders());
  }

  /** Marks pinned row `path` as the place a drop goes (`null` takes the mark away). */
  light(path: string | null): void {
    const row = path === null ? null : (this.#rows.get(path) ?? null);
    if (row === this.#lit) return;
    this.#lit?.removeClass('is-being-dragged-over');
    this.#lit = row;
    row?.addClass('is-being-dragged-over');
  }

  stop(): void {
    this.#menus.stop();
  }

  #drawPin(body: HTMLElement, path: string): void {
    const item = body.createDiv({ cls: 'tree-item buba-tree-pin' });
    const self = item.createDiv({ cls: 'tree-item-self is-clickable', attr: { 'data-pin': path } });
    const icon = self.createDiv({ cls: 'buba-tree-icon' });
    const slash = path.lastIndexOf('/');
    self.createDiv({ cls: 'tree-item-inner', text: path.slice(slash + 1) });
    if (slash !== -1)
      self.createDiv({ cls: 'buba-tree-pin-parent', text: path.slice(0, slash).split('/').join(' / ') });
    paintFolderIcon(icon, item, this.#host.storage()?.folderLook(path) ?? null, (id) => this.#host.knows(id));
    this.#rows.set(path, self);
  }

  /**
   * A pin just moved stays in sight: «Move down» on the last row shown in front of «N more» takes it behind, so the
   * list opens instead of hiding what the person just moved.
   */
  #keepShown(path: string): void {
    if (this.#open) return;
    const pins = this.pins();
    if (pins.findIndex((pin) => pin.path === path) < pinsShown(pins.length, this.#sectionRows)) return;
    this.#open = true;
    this.draw();
    this.#host.opened();
  }

  #drawMore(body: HTMLElement, hidden: number): void {
    const self = body
      .createDiv({ cls: 'tree-item' })
      .createDiv({ cls: 'tree-item-self is-clickable buba-tree-pin-more', attr: { role: 'button' } });
    setIcon(self.createDiv({ cls: 'buba-tree-icon' }), this.#open ? 'chevron-up' : 'chevron-down');
    self.createDiv({
      cls: 'tree-item-inner',
      text: this.#open ? t('pinsLess') : t('pinsMore', { count: hidden }),
    });
  }

  /**
   * The pinned row's menu: «Move up», «Move down» (among the pins shown on this device), «Folder icon…», «Folder
   * color…», «Copy link», «Unpin folder» in the accent color; Obsidian draws a line between the sections.
   */
  #menu(path: string, at: Parameters<typeof showRowMenu>[1]): void {
    const { app } = this.#host;
    const storage = pinStorage(this.#host.storage());
    const folder = app.vault.getFolderByPath(path);
    if (!storage || !folder) return;
    const menu = new Menu();
    const exists = existsIn(app);
    const off = this.#offSteps.get(path) ?? [];
    for (const [title, icon, step] of [
      ['pinUp', 'arrow-up', -1],
      ['pinDown', 'arrow-down', 1],
    ] as const) {
      // The ranks are counted at the press: sync may have reread the journals while the menu was open.
      const ranks = () => steppedPinRanks(storage.pinnedFolders(), path, step, exists);
      menu.addItem((item) => {
        item
          .setSection('buba-pin-move')
          .setTitle(ownTitle(t(title)))
          .setIcon(icon)
          .onClick(
            () =>
              void write(() => writeRanks(storage, ranks())).then((done) => done && this.#keepShown(path)),
          );
        if (off.includes(step) || !ranks().length) item.setDisabled(true);
      });
    }
    menu.addItem((item) =>
      item
        .setSection('view')
        .setTitle(ownTitle(t('folderIconItem')))
        .setIcon('shapes')
        .onClick(() => pickIcon(app, storage, folder)),
    );
    menu.addItem((item) =>
      item
        .setSection('view')
        .setTitle(ownTitle(t('folderColorItem')))
        .setIcon('palette')
        .onClick(() => pickColor(app, storage, folder, at.row)),
    );
    addCopyFolderLink(menu, app, folder);
    menu.addItem((item) =>
      item
        .setSection(PIN_SECTION)
        .setTitle(ownTitle(t('unpinFolderItem'), UNPIN_TEXT))
        .setIcon('pin-off')
        .onClick(() => unpinFolder(storage, path)),
    );
    showRowMenu(menu, at);
  }
}

/**
 * A pinned folder's icon in its look, as a folder row's (view.ts `#paint`): the folder's icon or the closed
 * folder, its color on the icon and the row, the outline classes for a color hard to see on the theme.
 */
function paintFolderIcon(
  el: HTMLElement,
  row: HTMLElement,
  look: FolderLook | null,
  knows: (id: string) => boolean,
): void {
  setIcon(el, treeFolderIcon(look?.icon ?? null, knows, false));
  const color = colorCss(look?.color ?? null);
  el.toggleClass('mod-color', color !== null);
  el.setCssProps({ '--buba-color': color ?? '' });
  row.toggleClass('mod-folder-color', color !== null);
  row.setCssProps({ '--buba-color': color ?? 'initial' });
  const low = contrastClasses(look?.color ?? null);
  for (const cls of LOW_CONTRAST) {
    el.toggleClass(cls, low.includes(cls));
    row.toggleClass(cls, low.includes(cls));
  }
}
