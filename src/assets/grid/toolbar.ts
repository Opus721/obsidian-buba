// Grid toolbar: the path and the type filter with its quick reset, "View", tile size and its reset. On a
// phone the controls live in ⋮. The view menu is shared by desktop and phone; on desktop only the funnel
// opens type choice. State changes go through setGridState, the filter through TypeFilter; components and
// menu labels are public API.
import { ExtraButtonComponent, SliderComponent, setTooltip, type App, type Menu } from 'obsidian';
import { iconButton } from '../../platform/ui/icon-button.ts';
import { asSegments, barTarget } from '../../platform/ui/bar-button.ts';
import { menuLabel, ownTitle } from '../../platform/menu-title.ts';
import { t } from '../../core/i18n/dict/grid.ts';
import { TILE_SIZE_STEP } from '../../core/layout/tile-size.ts';
import {
  TILE_SIZE_DEFAULT,
  TILE_SIZE_MAX,
  TILE_SIZE_MIN,
  type GridViewState,
} from '../../core/layout/view-state.ts';
import type { BubaAssets } from '../api.ts';
import { pinRootOf } from '../tree/pin-root.ts';
import { crumbs, type Folder } from './navigation.ts';
import {
  createTypeNote,
  noticeHidden,
  filterOn,
  openTypeWindow,
  resetFilter,
  renderTypeNote,
  type TypeFilter,
  type TypeNote,
} from './type-filter.ts';
import './toolbar.css';

type SetGridState = (patch: Partial<GridViewState>) => void;

/**
 * Per-place view: `own` means the place has its own view, different from the common one; actions change the
 * place view memory.
 */
export interface LookControls {
  readonly own: boolean;
  reset(): void;
  makeCommon(): void;
}

/** What the grid view gives the toolbar on every draw. */
export interface ToolbarContext {
  readonly app: App;
  readonly assets: BubaAssets;
  sourceTitle(): string | null;
  /** The view's "File type": choice, filter result, counts for the window. */
  readonly types: TypeFilter;
  /** Per-place view; without it the menu has no place view items. */
  readonly look?: LookControls;
}

/** The desktop "View" menu button above the grid. */
const VIEW_ICON = 'settings-2';
/**
 * "Standard tile size" button right of the slider; the icon is that of the "Restore default" buttons in
 * Obsidian 1.14 settings.
 */
export const SIZE_RESET_ICON = 'rotate-ccw';
/* 
                                                                                                                   
                                                                                                                     
                                                                   
 */
function sizeSlider(el: HTMLElement): SliderComponent {
  const slider = new SliderComponent(el)
    .setLimits(TILE_SIZE_MIN, TILE_SIZE_MAX, TILE_SIZE_STEP)
    .setInstant(true);
  slider.sliderEl.addClass('buba-size-slider');
  const paint = (): void => {
    const at = (slider.getValue() - TILE_SIZE_MIN) / (TILE_SIZE_MAX - TILE_SIZE_MIN);
    slider.sliderEl.setCssProps({ '--buba-slider-at': String(Math.min(1, Math.max(0, at))) });
  };
  const setValue = slider.setValue.bind(slider);
  slider.setValue = (value: number) => {
    setValue(value);
    paint();
    return slider;
  };
  slider.sliderEl.addEventListener('input', paint);
  paint();
  return slider;
}

/**
 * Standard tile size, the one a new folder opens with: the common view's size, or 160 without a common view.
 * The place view memory (place-views.ts) knows it; the toolbar gets it through the connection object, like
 * the vault name, without importing the memory.
 */
const standardSizes = new WeakMap<BubaAssets, () => number>();

/** Called by grid command registration with the same object the grid view passes in `ctx.assets`. */
export function connectStandardSize(assets: BubaAssets, size: () => number): void {
  standardSizes.set(assets, size);
}

/** Standard size for this connection object; 160 if not connected. */
export function standardSizeOf(assets: BubaAssets): number {
  return standardSizes.get(assets)?.() ?? TILE_SIZE_DEFAULT;
}

/** Vault name for the path root, by connection object: the toolbar has no Obsidian access of its own. */
const vaultNames = new WeakMap<BubaAssets, () => string>();

/**
 * Called by toolbar registration (`registerSortKeys`) with the same object the grid view passes in
 * `ctx.assets`.
 */
export function connectToolbar(assets: BubaAssets, vaultName: () => string): void {
  vaultNames.set(assets, vaultName);
}

interface Toolbar {
  /** State and `setGridState` of the last call: element handlers are created once and read them from here. */
  state: GridViewState;
  setGridState: SetGridState;
  ctx: ToolbarContext;
  /** What is drawn now: the path is redrawn only when it changed. */
  shown: { path: string };
  /** Ancestors of the open folder, in Obsidian's view header markup. */
  readonly parents: HTMLElement;
  /** Open folder name or source title, separate from the ancestors, like the file name in a view header. */
  readonly current: HTMLElement;
  /** "PSD · 12 of 340" caption after the place name, grouped with it; visible on a phone too. */
  readonly typesNote: TypeNote;
  /** "File type" funnel, first among the controls; highlighted while the filter is on. */
  readonly types: ExtraButtonComponent;
  readonly resetTypes: ExtraButtonComponent;
  /** "View" button: view and sort menu; highlighted for a place with its own view. */
  readonly view: ExtraButtonComponent;
  readonly size: SliderComponent;
  /** "Standard tile size" after the slider; disabled at standard size, like "Reset filter" with no types. */
  readonly resetSize: ExtraButtonComponent;
}

/** The view's toolbar by its element: elements live as long as the view. */
const toolbars = new WeakMap<HTMLElement, Toolbar>();

/** What the view's toolbar shows now, by its content element: grid buttons and commands share one path. */
export interface ToolbarNow {
  readonly state: GridViewState;
  readonly setGridState: SetGridState;
  readonly ctx: ToolbarContext;
}

/** The toolbar of the view whose `contentEl` is `contentEl`; `null` if not drawn. */
export function toolbarOf(contentEl: HTMLElement): ToolbarNow | null {
  for (const child of Array.from(contentEl.children)) {
    const bar = toolbars.get(child as HTMLElement);
    if (bar) return { state: bar.state, setGridState: bar.setGridState, ctx: bar.ctx };
  }
  return null;
}

/**
 * The desktop control row always has the same elements in the same order: whatever changes in the view,
 * nothing appears or disappears; only button highlights and the slider position change.
 */
export function renderToolbar(
  el: HTMLElement,
  state: GridViewState,
  setGridState: SetGridState,
  ctx: ToolbarContext,
): void {
  const bar = toolbars.get(el) ?? build(el, state, setGridState, ctx);
  bar.state = state;
  bar.setGridState = setGridState;
  bar.ctx = ctx;
  renderPath(bar, ctx.sourceTitle(), vaultNames.get(ctx.assets)?.() ?? '/', pinRootOf(ctx.assets).root());
  renderTypeNote(bar.typesNote, ctx.types);
  //                                                                                                                 
  // left, the number and the slider at its right stay where they were.
  const on = filterOn(ctx.types);
  bar.resetTypes.setDisabled(!on);
  bar.resetTypes.extraSettingsEl.toggle(on);
  asSegments(
    (on ? [bar.resetTypes, bar.types, bar.view] : [bar.types, bar.view]).map((b) => b.extraSettingsEl),
  );
  bar.types.extraSettingsEl.toggleClass('is-on', ctx.types.tally !== null);
  noticeHidden(el, ctx.types.hiddenNew);
  bar.view.extraSettingsEl.toggleClass('is-on', ctx.look?.own === true);
  if (bar.size.getValue() !== state.size) bar.size.setValue(state.size);
  bar.resetSize.setDisabled(state.size === standardSizeOf(ctx.assets));
}

function build(
  el: HTMLElement,
  state: GridViewState,
  setGridState: SetGridState,
  ctx: ToolbarContext,
): Toolbar {
  el.empty();
  const path = el.createDiv({ cls: 'buba-grid-path' });
  const parents = path.createDiv({ cls: 'view-header-title-parent' });
  const title = path.createDiv({ cls: 'buba-grid-path-title' });
  const current = title.createDiv({ cls: 'buba-grid-path-current' });
  const typesNote = createTypeNote(title, path);
  const controls = el.createDiv({ cls: 'buba-grid-toolbar-controls' });
  //                                                                                                                 
  // (src/platform/ui/bar-button.ts), «Reset filter» before them while a filter is set; the tile size — the number,
  // the slider and its reset, no pill.
  const look = controls.createDiv({ cls: 'buba-grid-look-group' });
  const sizing = controls.createDiv({ cls: 'buba-grid-size-group' });

  const resetTypes = new ExtraButtonComponent(look).setIcon('filter-x').setTooltip(t('resetFilter'));
  const types = new ExtraButtonComponent(look).setIcon('filter').setTooltip(t('filter'));
  const view = new ExtraButtonComponent(look).setIcon(VIEW_ICON).setTooltip(t('viewAndSort'));
  for (const control of [resetTypes, types, view])
    barTarget(control.extraSettingsEl, { nativeKeyboard: true });
  const size = sizeSlider(sizing);
  setTooltip(size.sliderEl, t('tileSize'));
  const resetSize = new ExtraButtonComponent(sizing)
    .setIcon(SIZE_RESET_ICON)
    .setTooltip(t('tileSizeDefault'));
  resetSize.extraSettingsEl.addClass('buba-size-reset');
  // «Standard tile size» is a small Buba icon button (src/platform/ui/icon-button.css).
  iconButton(resetSize.extraSettingsEl, 'small');

  const bar: Toolbar = {
    state,
    setGridState,
    ctx,
    shown: { path: '' },
    parents,
    current,
    typesNote,
    types,
    resetTypes,
    view,
    size,
    resetSize,
  };
  //                                                                       
  types.onClick(() => openTypeWindow(bar.ctx.app, bar.ctx.types, look));
  resetTypes.onClick(() => resetFilter(bar.ctx.types));
  view.onClick(() => openViewMenu(bar));
  resetSize.onClick(() => {
    const standard = standardSizeOf(bar.ctx.assets);
    if (standard !== bar.state.size) bar.setGridState({ size: standard });
  });
  size.onChange((value) => {
    if (value !== bar.state.size) bar.setGridState({ size: value });
  });
  toolbars.set(el, bar);
  return bar;
}

/** Desktop uses the same settings picker as the grid's entry in the phone More menu. */
async function openViewMenu(bar: Toolbar): Promise<void> {
  const button = bar.view.extraSettingsEl;
  if (button.hasClass('has-active-menu')) return;
  button.addClass('has-active-menu');
  try {
    const { openGridViewMenu } = await import('./view-menu.ts');
    if (!button.isConnected) {
      button.removeClass('has-active-menu');
      return;
    }
    const menu = openGridViewMenu({
      anchor: button,
      state: bar.state,
      ctx: bar.ctx,
      setGridState: (patch) => bar.setGridState(patch),
    });
    menu.onClose = () => button.removeClass('has-active-menu');
  } catch (error) {
    button.removeClass('has-active-menu');
    console.error('Buba: grid settings did not open', error);
  }
}

/* 
                                                                                                                  
                                                                     
                                                                                                              
                                                                                                  
 */
function renderPath(bar: Toolbar, title: string | null, vaultName: string, root: string | null): void {
  const parts: readonly { label: string; folder?: Folder }[] =
    title === null ? crumbs(bar.state.folder, vaultName, root) : [{ label: title }];
  const shown = JSON.stringify(parts);
  if (shown === bar.shown.path) return;
  bar.shown.path = shown;
  bar.parents.empty();
  for (const { label, folder } of parts.slice(0, -1)) {
    const crumb = bar.parents.createSpan({ cls: 'view-header-breadcrumb', text: label });
    if (folder !== undefined) crumb.addEventListener('click', () => bar.setGridState({ folder }));
    bar.parents.createSpan({ cls: 'view-header-breadcrumb-separator', text: '/' });
  }
  bar.current.setText(parts.at(-1)?.label ?? '');
}

/** Add one Buba entry to the mixed host menu. Its other entries and handlers are unchanged. */
export function paneMenu(
  menu: Menu,
  state: GridViewState,
  setGridState: SetGridState,
  ctx: ToolbarContext,
  anchor: HTMLElement,
): void {
  menu.addItem((item) =>
    item
      .setSection('buba-grid-look')
      .setTitle(ownTitle(t('viewAndSort')))
      .setIcon(VIEW_ICON)
      .onClick(() => {
        // Wait for Obsidian to close the host menu and restore focus before the Buba sheet takes it.
        anchor.win.setTimeout(() => {
          void import('./view-menu.ts')
            .then(({ openGridViewMenu }) => {
              if (!anchor.isConnected) return;
              openGridViewMenu({
                anchor,
                state,
                ctx,
                setGridState,
                fileType: () => openTypeWindow(ctx.app, ctx.types),
                sizePanel: (parent, at, apply) => renderSizePanel(parent, at, apply, ctx),
              });
            })
            .catch((error) => console.error('Buba: grid settings did not open', error));
        }, 0);
      }),
  );
}

/** The phone's tile-size page has the same slider and reset as the toolbar. */
function renderSizePanel(
  parent: HTMLElement,
  state: GridViewState,
  setGridState: SetGridState,
  ctx: ToolbarContext,
): void {
  const standard = standardSizeOf(ctx.assets);
  let size = state.size;
  const row = parent.createDiv({ cls: 'buba-grid-size' });
  const slider = sizeSlider(row);
  setTooltip(slider.sliderEl, t('tileSize'));
  const reset = new ExtraButtonComponent(row).setIcon(SIZE_RESET_ICON).setTooltip(t('tileSizeDefault'));
  iconButton(reset.extraSettingsEl);
  reset.extraSettingsEl.addClass('buba-size-reset');
  const apply = (value: number): void => {
    reset.setDisabled(value === standard);
    if (value !== size) setGridState({ size: (size = value) });
  };
  slider.setValue(size).onChange(apply);
  reset.setDisabled(size === standard).onClick(() => {
    slider.setValue(standard);
    apply(standard);
  });
}

/**
 * Desktop "More" already has these actions directly; the configuration picker exposes them on either device.
 */
export function lookMenu(menu: Menu, look: LookControls, mixed = false, labelled = !mixed): void {
  const own = (title: string) => (mixed ? ownTitle(title) : title);
  if (!look.own) return;
  if (labelled)
    menu.addItem((it) =>
      it
        .setSection('buba-grid-look')
        .setTitle(menuLabel(t('menuFolderView')))
        .setIsLabel(true),
    );
  menu.addItem((it) =>
    it
      .setSection('buba-grid-look')
      .setTitle(own(t('lookReset')))
      .setIcon('rotate-ccw')
      .onClick(() => look.reset()),
  );
  menu.addItem((it) =>
    it
      .setSection('buba-grid-look')
      .setTitle(own(t('lookMakeDefault')))
      .setIcon('copy-check')
      .onClick(() => look.makeCommon()),
  );
}
