import { setIcon, type App } from 'obsidian';
import { t } from '../../../core/i18n/dict/bases.ts';
import { menuRow, Popover, popHeader } from './popover.ts';
import './mobile-toolbar.css';

export interface MobileToolbarOptions {
  viewName: string;
  viewIcon?: string;
  lock: { label: string; locked: boolean; toggle?(): void };
  filterCount: number;
  canCreate: boolean;
  selection?: { count: number; done(): void; openActions(anchor: HTMLElement): void };
  openViews(anchor: HTMLElement): void;
  openSettings(anchor: HTMLElement): void;
  newRow(): void;
  onCreateShown?(): void;
}

interface MobileToolbar {
  options: MobileToolbarOptions;
  el: HTMLElement;
  views: HTMLButtonElement;
  name: HTMLElement;
  layout: HTMLElement;
  lock: HTMLButtonElement;
  settings: HTMLButtonElement;
  filter: HTMLElement;
  create: HTMLButtonElement;
  selection: HTMLElement;
  count: HTMLElement;
  searchRow: HTMLElement | null;
  observer: MutationObserver | null;
  widthObserver: ResizeObserver | null;
}

const toolbars = new WeakMap<HTMLElement, MobileToolbar>();

/** At least 64 px for the name after the four 44 px actions, arrow, gaps, and picker padding. */
const COMPACT_EMBED_TOOLBAR_WIDTH = 282;

/** Shared trailing controls for both the ordinary Bases toolbar and a standalone list. */
export function mobileToolbarButtons(el: HTMLElement) {
  const button = (name: string, label: string, icon: string) => {
    const target = el.createEl('button', { type: 'button', cls: name, attr: { 'aria-label': label } });
    setIcon(target, icon);
    return target;
  };
  const search = button('buba-mobile-search', t('search'), 'search');
  const settings = button('buba-mobile-settings', t('viewSettings'), 'sliders-horizontal');
  const filter = settings.createSpan({ cls: 'buba-mobile-filter-dot', attr: { 'aria-hidden': 'true' } });
  const create = button('buba-mobile-create', t('newRowButton'), 'plus');
  return { search, settings, filter, create };
}

export function mobileSearchCancel(row: HTMLElement, close: () => void): void {
  row
    .createEl('button', { type: 'button', cls: 'buba-mobile-search-cancel', text: t('cancel') })
    .addEventListener('click', close);
}

/** Re-activating Find keeps the current input, selection and query. */
export function refocusListSearch(event: MouseEvent | KeyboardEvent, row: HTMLElement): void {
  if (event.defaultPrevented || row.hidden || row.style.display === 'none') return;
  if (
    event.type === 'keydown' &&
    'key' in event &&
    (event.isComposing || (event.key !== 'Enter' && event.key !== ' '))
  )
    return;
  if ('button' in event && event.button !== 0) return;
  const input = row.querySelector<HTMLInputElement>('input');
  if (!input || input.disabled) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  input.focus({ preventScroll: true });
}

/** The phone toolbar reuses the native search field and shortcuts. */
export function mountMobileToolbar(bar: HTMLElement, options: MobileToolbarOptions): void {
  let state = toolbars.get(bar);
  const mounted = !state;
  if (!state) {
    const el = bar.createDiv({ cls: 'buba-mobile-toolbar' });
    const button = (cls: string, label: string, parent = el): HTMLButtonElement =>
      parent.createEl('button', { type: 'button', cls, attr: { 'aria-label': label } });
    const viewControls = el.createDiv({ cls: 'buba-mobile-view-controls' });
    const views = button('buba-mobile-views', t('mobileViews'), viewControls);
    const layout = views.createSpan({ cls: 'buba-mobile-layout', attr: { 'aria-hidden': 'true' } });
    const name = views.createSpan({ cls: 'buba-mobile-view-name' });
    setIcon(
      views.createSpan({ cls: 'buba-mobile-view-arrow', attr: { 'aria-hidden': 'true' } }),
      'chevron-down',
    );
    const lock = button('buba-mobile-lock', options.lock.label, viewControls);
    const { search, settings, filter, create } = mobileToolbarButtons(el);
    const selection = el.createDiv({ cls: 'buba-mobile-selection' });
    const count = selection.createSpan({ cls: 'buba-mobile-selection-count' });
    count.setAttr('aria-live', 'polite');
    const actions = selection.createEl('button', {
      type: 'button',
      attr: { 'aria-label': t('mobileActions') },
    });
    setIcon(actions, 'more-horizontal');
    const done = selection.createEl('button', { type: 'button', text: t('mobileDone') });
    state = {
      options,
      el,
      views,
      name,
      layout,
      lock,
      settings,
      filter,
      create,
      selection,
      count,
      searchRow: null,
      observer: null,
      widthObserver: null,
    };
    const toolbar = state;
    views.addEventListener('click', () => toolbar.options.openViews(views));
    lock.addEventListener('click', () => toolbar.options.lock.toggle?.());
    settings.addEventListener('click', () => toolbar.options.openSettings(settings));
    search.addEventListener('click', () => clickNative(bar, '.bases-toolbar-search', search));
    create.addEventListener('click', () => toolbar.options.newRow());
    actions.addEventListener('click', () => toolbar.options.selection?.openActions(actions));
    done.addEventListener('click', () => toolbar.options.selection?.done());
    toolbars.set(bar, toolbar);
    bar.addClass('has-buba-mobile-toolbar');
    bindSearch(bar, toolbar, search);
  }
  state.options = options;
  if (state.name.textContent !== options.viewName) state.name.setText(options.viewName);
  if (state.layout.dataset.icon !== options.viewIcon) {
    state.layout.empty();
    state.layout.dataset.icon = options.viewIcon ?? '';
    if (options.viewIcon) setIcon(state.layout, options.viewIcon);
  }
  state.layout.hidden = !options.viewIcon;
  state.views.setAttr('aria-label', `${t('mobileViews')} — ${options.viewName}`);
  const lockIcon = options.lock.locked ? 'lock' : 'lock-open';
  if (state.lock.dataset.icon !== lockIcon) {
    setIcon(state.lock, lockIcon);
    state.lock.dataset.icon = lockIcon;
  }
  state.lock.setAttr('aria-label', options.lock.label);
  state.lock.setAttr('title', options.lock.label);
  state.lock.setAttr('aria-disabled', String(!options.lock.toggle));
  const rules = options.filterCount;
  state.filter.hidden = !rules;
  state.settings.setAttr(
    'aria-label',
    rules ? `${t('viewSettings')} — ${t('filterCount', { count: rules })}` : t('viewSettings'),
  );
  state.create.disabled = !options.canCreate;
  const wasSelecting = state.el.hasClass('is-selecting');
  state.el.toggleClass('is-selecting', !!options.selection);
  if (options.selection) state.count.setText(t('rowsChosen', { count: options.selection.count }));
  else if ((mounted || wasSelecting) && !bar.closest('.is-buba-mobile-searching')) options.onCreateShown?.();
}

export function unmountMobileToolbar(header: HTMLElement): void {
  const bar = header.matches('.has-buba-mobile-toolbar')
    ? header
    : header.querySelector<HTMLElement>('.has-buba-mobile-toolbar');
  if (!bar) return;
  const state = toolbars.get(bar);
  state?.observer?.disconnect();
  state?.widthObserver?.disconnect();
  state?.searchRow?.removeClass('buba-mobile-search-row');
  state?.searchRow?.querySelector('.buba-mobile-search-cancel')?.remove();
  state?.el.remove();
  bar.closest('.bases-header')?.removeClass('is-buba-mobile-searching', 'is-buba-mobile-compact');
  toolbars.delete(bar);
  bar.removeClass('has-buba-mobile-toolbar');
}

/** Search replaces the actions while open. Obsidian still owns query and Escape. */
function bindSearch(bar: HTMLElement, state: MobileToolbar, trigger: HTMLElement): void {
  const header = bar.closest<HTMLElement>('.bases-header') ?? bar;
  const search = header.nextElementSibling;
  if (!search?.instanceOf(HTMLElement) || !search.hasClass('bases-search-row')) return;
  state.searchRow = search;
  search.addClass('buba-mobile-search-row');
  mobileSearchCancel(search, () => {
    clickNative(bar, '.bases-toolbar-search', trigger);
    trigger.win.requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
  });
  const embedded = !!header.closest('.bases-embed');
  const fit = () => {
    // Search can hide the toolbar; keep its previous arrangement until the controls are visible again.
    if (!embedded || header.hasClass('is-buba-mobile-searching')) return;
    const width = state.el.clientWidth;
    if (width > 0) header.toggleClass('is-buba-mobile-compact', width < COMPACT_EMBED_TOOLBAR_WIDTH);
  };
  if (embedded) {
    const win = bar.win as Window & typeof window;
    state.widthObserver = new win.ResizeObserver(fit);
    state.widthObserver.observe(state.el);
  }
  const sync = () => {
    const wasSearching = header.hasClass('is-buba-mobile-searching');
    const searching = search.style.display !== 'none';
    header.toggleClass('is-buba-mobile-searching', searching);
    fit();
    if (wasSearching && !searching && !state.el.hasClass('is-selecting')) state.options.onCreateShown?.();
  };
  state.observer = new MutationObserver(sync);
  state.observer.observe(search, { attributes: true, attributeFilter: ['style'] });
  sync();
}

/* 
                                                                                                                
                                                                                             
 */
export function clickNative(
  bar: HTMLElement,
  selector: string,
  anchor: HTMLElement,
  /**
   * Keep the stand-in in place while Obsidian's menu of the control is open: that menu follows its button's place on
   * every frame it draws, and the hidden button would put it in the screen's corner (C12, live pass 15.11).
   */
  hold = false,
): void {
  const control = bar.querySelector<HTMLElement>(selector);
  if (!control) return;
  const r = anchor.getBoundingClientRect();
  control.parentElement?.addClass('has-buba-mobile-native-anchor');
  control.addClass('buba-mobile-native-anchor');
  control.setCssProps({
    '--buba-native-top': `${r.top}px`,
    '--buba-native-left': `${r.left}px`,
    '--buba-native-width': `${r.width}px`,
    '--buba-native-height': `${r.height}px`,
  });
  // A view's container holds its fixed boxes (`container-type` contains layout): the box stood one header lower than
  // asked and a menu opened from it hung below the door (C12, live pass 15.11). Moved by what it is off.
  const at = control.getBoundingClientRect();
  if (Math.abs(at.top - r.top) > 0.5 || Math.abs(at.left - r.left) > 0.5)
    control.setCssProps({
      '--buba-native-top': `${2 * r.top - at.top}px`,
      '--buba-native-left': `${2 * r.left - at.left}px`,
    });
  const done = () => {
    control.parentElement?.removeClass('has-buba-mobile-native-anchor');
    control.removeClass('buba-mobile-native-anchor');
    control.setCssProps({
      '--buba-native-top': '',
      '--buba-native-left': '',
      '--buba-native-width': '',
      '--buba-native-height': '',
    });
  };
  try {
    // At the trigger, not at the screen's corner: Obsidian opens some menus where the click was.
    const target = control.querySelector<HTMLElement>('.text-icon-button') ?? control;
    target.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        view: target.win,
        clientX: r.left,
        clientY: r.bottom,
      }),
    );
  } finally {
    if (!hold) done();
    else {
      const doc = control.ownerDocument;
      const open = () => !!doc.querySelector('.menu.bases-toolbar-menu');
      const wait = () => (open() ? control.win.setTimeout(wait, 200) : done());
      control.win.requestAnimationFrame(wait);
    }
  }
}

export interface MobileViewOption {
  label: string;
  icon: string;
  selected: boolean;
  select: () => void;
}

export function openMobileViews(
  app: App,
  anchor: HTMLElement,
  views: readonly MobileViewOption[],
  actions: { add?: () => void; manage?: () => void },
): void {
  const pop = new Popover(app, anchor, 'buba-base-menu buba-mobile-view-sheet');
  pop.backTo = anchor;
  popHeader(pop.el, t('mobileViews'));
  const choose = (action: () => void) => () => {
    pop.close();
    action();
  };
  for (const view of views)
    menuRow(pop.el, { icon: view.icon, label: view.label, checked: view.selected }, choose(view.select));
  if (actions.manage)
    menuRow(pop.el, { icon: 'more-horizontal', label: t('manageView'), arrow: true }, choose(actions.manage));
  if (actions.add) menuRow(pop.el, { icon: 'plus', label: t('newView'), arrow: true }, choose(actions.add));
  pop.el.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
}

export interface MobileToolbarActions {
  bar: HTMLElement;
  anchor: HTMLElement;
  selectionOn: boolean;
  results?(): boolean;
  selectRows?: () => void;
  /** Includes the base role, embed actions and CSV fallback when Results is unavailable. */
  more?: () => void;
  quickAdd?: () => void;
  templates?: () => void;
}

/** A folded Results item is intentionally offscreen. Its enabled button still opens from View settings. */
export function availableResultsItem(bar: HTMLElement | null, folded: boolean): HTMLElement | null {
  const item = bar?.querySelector<HTMLElement>('.bases-toolbar-results-menu');
  const button = item?.querySelector<HTMLElement>('.text-icon-button');
  if (!item || !button) return null;
  const unavailable = '[hidden], [disabled], [aria-disabled="true"], .is-disabled, .is-hidden';
  if (item.matches(unavailable) || button.matches(unavailable)) return null;
  if (item.style.display === 'none' || button.style.display === 'none') return null;
  return folded || button.isShown() ? item : null;
}

export function appendMobileToolbarActions(
  pop: Popover,
  body: HTMLElement,
  actions: MobileToolbarActions,
): void {
  pop.backTo = actions.anchor;
  const run = (action: () => void) => () => {
    pop.close();
    action();
  };
  const results = actions.results ? availableResultsItem(actions.bar, true) : null;
  //                                                                                                        
  if (results || actions.selectRows || actions.more)
    body.createDiv({ cls: 'buba-base-pop-section', text: t('mobileActions') });
  if (results) {
    const count = results.querySelector('.text-button-label')?.textContent?.trim();
    menuRow(
      body,
      { icon: 'list', label: t('mobileResults'), value: count, arrow: true },
      run(() => {
        if (!actions.results?.()) clickNative(actions.bar, '.bases-toolbar-results-menu', actions.anchor);
      }),
    );
  }
  if (actions.selectRows)
    menuRow(
      body,
      { icon: 'list-checks', label: t('mobileRowSelection'), checked: actions.selectionOn },
      run(actions.selectRows),
    );
  if (actions.more)
    menuRow(body, { icon: 'more-horizontal', label: t('more'), arrow: true }, run(actions.more));
  if (actions.quickAdd || actions.templates) {
    body.createDiv({ cls: 'buba-base-pop-section', text: t('mobileCreate') });
    if (actions.quickAdd)
      menuRow(body, { icon: 'list-plus', label: t('quickAddButton'), arrow: true }, run(actions.quickAdd));
    if (actions.templates)
      menuRow(body, { icon: 'file-text', label: t('templatesButton'), arrow: true }, run(actions.templates));
  }
}

/** Use the existing template behavior without showing its desktop trigger. */
export function openMobileTemplates(bar: HTMLElement, anchor: HTMLElement): void {
  clickNative(bar, '.buba-base-new-more', anchor);
}

export function openMobileSelectionActions(
  app: App,
  anchor: HTMLElement,
  actions: readonly { icon: string; label: string; run(): void }[],
): void {
  const pop = new Popover(app, anchor, 'buba-base-menu');
  pop.backTo = anchor;
  popHeader(pop.el, t('mobileActions'));
  for (const action of actions)
    menuRow(pop.el, { icon: action.icon, label: action.label }, () => {
      pop.close();
      action.run();
    });
}
