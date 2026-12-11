// "Customize page" (Notion's "Customize layout"): a panel beside the row page that changes the layout of every
// row of the base, while the page shows the result at once. The heading's pinned properties in their order in
// a single row or wrapping; simple or tabbed, with tabs of other bases; where each property stands — heading, a panel
// group, no group, hidden; the person's groups; switches for the discussion, property icons and full width; and
// where rows of this base open from links. Every change is saved to base.json at once (src/core/bases/page.ts).
import { t as tr } from '../core/i18n/dict/bases-roles.ts';
import { Notice, Platform, setIcon, type App } from 'obsidian';
import { fieldLabel, noteKey, TYPE_ICONS, type FieldSchema, type FieldType } from '../core/bases/fields.ts';
import {
  addGroup,
  deleteGroup,
  editGroup,
  freshId,
  GROUPS_MAX,
  moveTab,
  withPinnedLabels,
  OPEN_MODES,
  TABS_MAX,
  placeOf,
  placeProps,
  removeTab,
  renameTab,
  moveGroupProperty,
  reorderPlace,
  setPlace,
  tabOffers,
  tabBinding,
  type BaseTab,
  type PageLayout,
  type PageTab,
  type OpenMode,
  type Place,
} from '../core/bases/page.ts';
import { t } from '../core/i18n/dict/bases.ts';
import {
  baseItems,
  prepareBaseChoices,
  renderBaseItem,
  searchBaseChoices,
  type BaseItem,
} from '../platform/bases/ui/base-picker.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { makeSortable } from '../platform/bases/ui/drag.ts';
import { renderIcon } from '../platform/bases/ui/icon.ts';
import { toggleRow, typeIcon } from '../platform/bases/ui/menus.ts';
import { actionCross, setActionIcon, type ActionIcon } from '../platform/ui/cross-icon.ts';
import { groupTitle, sectionTitle } from '../platform/ui/section-title.ts';
import { segmented } from '../platform/ui/segmented.ts';
import { swipePageBack } from '../platform/ui/page-swipe.ts';
import { textButton } from '../platform/ui/text-button.ts';
import { tabName } from './page-tabs.ts';
import { repairTabBinding } from './page-tab-link.ts';
import {
  menuRow,
  pickerKeys,
  popHeader,
  Popover,
  valuePickerSearch,
  type MenuRowOptions,
  type PickerSearchState,
} from '../platform/bases/ui/popover.ts';
import { connectPropertyGroups } from './page-editor-drag.ts';
import './page-editor.css';

export const ADD_TAB_CLASS = 'buba-base-page-editor-addtab';

/** Icons and labels of the two places a row opens (the same as in the view settings). */
export const OPEN_MODE_LOOK: Record<OpenMode, { icon: string; label: () => string }> = {
  center: { icon: 'app-window', label: () => t('openCenter') },
  page: { icon: 'maximize-2', label: () => t('openPage') },
};

export interface PageEditorHost {
  app: App;
  db: Db;
  layout(): PageLayout;
  save(next: PageLayout): void;
  propertyAction(groupId: string | null): PagePropertyAction;
  /** Properties the page can show, in the base's order. */
  props(): string[];
  addTab(anchor: HTMLElement): void;
  openFirstTabChooser(): void;
  close(): void;
}

export interface PagePropertyAction {
  label: string;
  icon: string;
  open: (anchor: HTMLElement) => void;
}

export interface PageEditorSheet {
  readonly el: HTMLElement;
  readonly isClosed: boolean;
  /** Redraws a saved layout in the existing sheet, preserving its scroll position and entrance. */
  render(): void;
  setStructure(mode: PageLayout['structure']): void;
  close(): void;
}

/** The phone uses the same bottom sheet, focus, Back stack and dismissal as every property picker. */
export function openPageEditorSheet(anchor: HTMLElement, host: PageEditorHost): PageEditorSheet {
  const pop = new Popover(host.app, anchor, 'buba-base-page-editor buba-base-page-editor-sheet');
  const off = swipePageBack(
    pop.el,
    () => pop.close(),
    () => !pop.isClosed && !pop.el.doc.body.hasClass('buba-base-dragging'),
    () => pop.el,
  );
  pop.onClose = () => {
    off();
    host.close();
  };
  let update: ReturnType<typeof renderPageEditor>;
  const render = () => {
    if (pop.isClosed) return;
    const top = pop.el.scrollTop;
    pop.el.empty();
    update = renderPageEditor(pop.el, { ...host, close: () => pop.close() });
    pop.el.scrollTop = top;
  };
  render();
  return {
    el: pop.el,
    get isClosed() {
      return pop.isClosed;
    },
    render,
    setStructure: (mode) => update(mode),
    close: () => pop.close(),
  };
}

/** Types whose values can link to a page: what "related to this page" can look in. */
const LINK_TYPES: readonly FieldType[] = ['relation', 'text', 'multi'];

/*                                                                                          */
function section(el: HTMLElement, title: string): HTMLElement {
  return sectionTitle(el, title, 'buba-base-page-editor-section');
}

/** A group inside a section: 12/500 quiet, 16 before it, on the rows' left edge. */
function group(el: HTMLElement, title: string): HTMLElement {
  return groupTitle(el, title, 'buba-base-page-editor-sub', { inset: true });
}

function grip(row: HTMLElement): void {
  if (Platform.isMobile) return;
  setIcon(
    row.createSpan({ cls: 'buba-base-drag-handle', attr: { 'aria-label': t('dragToMove') } }),
    'grip-vertical',
  );
}

/** A small icon button inside a row, in the marks' column; it never starts a drag. */
function rowButton(row: HTMLElement, icon: ActionIcon, label: string, onClick: () => void): HTMLElement {
  const b = row.createEl('button', {
    cls: 'buba-base-pop-btn buba-base-no-drag',
    attr: { type: 'button', 'aria-label': label },
  });
  setActionIcon(b, icon);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

/** A row with its value at the right and an arrow; a click lists the choices in a small window under it. */
function choiceMenu<T extends string>(
  el: HTMLElement,
  host: PageEditorHost,
  look: { icon: string; label: string },
  choices: readonly { id: T; label: string; icon?: string }[],
  current: T,
  onPick: (id: T) => void,
): void {
  const value = choices.find((c) => c.id === current)?.label ?? '';
  const row = menuRow(el, { icon: look.icon, label: look.label, value, arrow: true }, () => {
    const pop = new Popover(host.app, row, 'buba-base-menu buba-base-page-choices', 220);
    for (const c of choices)
      menuRow(pop.el, { icon: c.icon, label: c.label, checked: c.id === current }, () => {
        pop.close();
        if (c.id !== current) onPick(c.id);
      });
  });
}

/** New disclosures paint their saved state immediately. Only a change on the existing node can animate. */
export function syncTabsDisclosure(el: HTMLElement, open: boolean, animate = false): void {
  if (animate && el.hasClass('is-open') !== open) el.addClass('has-motion');
  el.inert = !open;
  el.toggleClass('is-open', open);
}

export function renderPageEditor(
  panel: HTMLElement,
  host: PageEditorHost,
): (mode: PageLayout['structure']) => void {
  const el = panel.createDiv({ cls: 'buba-page-editor-content' });
  const { db } = host;
  const layout = host.layout();
  const props = host.props();
  const head = el.createDiv({ cls: 'buba-base-page-editor-head' });
  head.createSpan({ cls: 'buba-base-page-editor-title', text: t('pageCustomize') });
  textButton(head, t('pageDone'), 'main', { onClick: () => host.close() }, 'buba-base-page-done');

  //                                                                                                               
  // each row has its pin, so there is no «Pin a property» row.
  section(el, t('pageProperties'));
  toggleRow(el, { icon: 'chevrons-down-up', label: t('pagePropsCollapsed') }, layout.propsCollapsed, (on) =>
    host.save({ ...host.layout(), propsCollapsed: on }),
  );
  const placed = placeProps(layout, props);
  const heading = placed.heading;
  if (heading.length) {
    group(el, t('pagePinnedGroup'));
    const pinned = el.createDiv({ cls: 'buba-base-sort-list' });
    for (const prop of heading) {
      const row = pinned.createDiv({ cls: 'buba-base-pop-row buba-base-sort-row' });
      grip(row);
      setIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), typeIcon(db, prop));
      row.createSpan({ cls: 'buba-base-pop-label', text: db.displayName(prop) });
      row.setAttribute('data-place-prop', prop);
      const more = rowButton(row, 'more-horizontal', t('pagePlace'), () => placeMenu(host, more, prop));
      more.addClass('buba-base-page-editor-more');
      rowButton(row, 'pin', t('pageUnpin'), () =>
        host.save(setPlace(host.layout(), prop, { kind: 'group', id: null })),
      ).addClass('buba-base-vis-pin', 'is-pinned');
    }
    if (!Platform.isMobile)
      makeSortable(pinned, {
        acceptDrop: (event) =>
          pinned.contains(pinned.ownerDocument.elementFromPoint(event.clientX, event.clientY)),
        item: '.buba-base-sort-row',
        handle: '.buba-base-drag-handle',
        onDrop: (from, to) => {
          // The list shows only existing properties: indexes are taken back to the stored list.
          const shown = placeProps(host.layout(), host.props()).heading;
          const all = host.layout().heading;
          host.save(
            reorderPlace(
              host.layout(),
              { kind: 'heading' },
              all.indexOf(shown[from]!),
              all.indexOf(shown[to]!),
            ),
          );
        },
      });
  }
  const free = placed.groups.find((g) => g.group === null)?.props ?? [];
  const freeSection = el.createDiv({ cls: 'buba-page-prop-section' });
  freeSection.setAttribute('data-property-section', '');
  placeList(freeSection, host, t('pageNoGroup'), { kind: 'group', id: null }, free, true);
  propertyAction(freeSection, host, null);
  for (const { group: g, props: list } of placed.groups) {
    if (!g) continue;
    const section = el.createDiv({ cls: 'buba-page-prop-section' });
    section.setAttribute('data-property-section', g.id);
    const box = section.createDiv({ cls: 'buba-base-page-editor-group' });
    const name = box.createEl('input', {
      cls: 'buba-base-picker-input',
      value: g.name,
      attr: { placeholder: t('pageGroupName'), 'aria-label': t('pageGroupName'), maxlength: '100' },
    });
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') name.blur();
    });
    name.addEventListener('change', () => host.save(editGroup(host.layout(), g.id, { name: name.value })));
    rowButton(box, 'trash-2', t('pageDeleteGroup'), () => host.save(deleteGroup(host.layout(), g.id)));
    placeList(section, host, null, { kind: 'group', id: g.id }, list, true);
    propertyAction(section, host, g.id);
  }
  if (!Platform.isMobile)
    connectPropertyGroups(panel, el, (prop, id, before) => {
      const current = host.layout();
      const next = moveGroupProperty(current, host.props(), prop, id, before);
      if (next !== current) host.save(next);
    });
  menuRow(
    el,
    { icon: 'list-plus', label: t('pageNewGroup'), disabled: layout.groups.length >= GROUPS_MAX },
    () => {
      const current = host.layout();
      const id = freshId('g', (candidate) => current.groups.some((group) => group.id === candidate));
      const stem = t('pageNewGroup');
      let label = stem;
      for (let number = 2; current.groups.some((group) => group.name === label); number++)
        label = `${stem} ${number}`;
      const next = addGroup(current, id, label);
      if (next === current) return;
      const scope = panel.closest('.buba-base-page') ?? panel;
      host.save(next);
      window.setTimeout(() => {
        const last = scope.querySelector<HTMLInputElement>(`[data-property-section="${id}"] input`);
        last?.focus();
        last?.select();
      }, 60);
    },
  ).addClass('mod-quiet');
  const hidden = layout.hidden.filter((p) => props.includes(p));
  if (hidden.length) placeList(el, host, t('pageHidden'), { kind: 'hidden' }, hidden, false);

  //                                                                                             
  const tabsHead = section(el, t('pageTabsSection'));
  tabsHead.addClass('has-action');
  const modes = segmented(
    tabsHead,
    [
      { value: 'simple', label: t('pageSimple') },
      { value: 'tabbed', label: t('pageTabbed') },
    ],
    layout.structure,
    (id) => {
      host.save({ ...host.layout(), structure: id });
      if (id === 'tabbed' && host.layout().tabs.length < 2) host.openFirstTabChooser();
    },
  );
  const disclosure = el.createDiv({ cls: 'buba-page-tabs-disclosure' });
  syncTabsDisclosure(disclosure, layout.structure === 'tabbed');
  const tabItems = disclosure.createDiv({ cls: 'buba-page-tabs-items' });
  const tabs = tabItems.createDiv({ cls: 'buba-base-sort-list' });
  for (const tab of layout.tabs) tabRow(tabs, host, tab);
  if (!Platform.isMobile)
    makeSortable(tabs, {
      item: '.buba-base-sort-row',
      handle: '.buba-base-drag-handle',
      onDrop: (from, to) => host.save(moveTab(host.layout(), from, to)),
    });
  const addTab = pageEditorAction(
    tabItems,
    { icon: 'plus', label: t('pageAddTab'), disabled: layout.tabs.length >= TABS_MAX },
    (anchor) => host.addTab(anchor),
  );
  addTab.addClass(ADD_TAB_CLASS);
  addTab.setAttribute('aria-haspopup', 'true');

  // The page: discussion, the pinned layout, icons, width.
  section(el, t('pagePage'));
  toggleRow(el, { icon: 'message-square', label: t('pageDiscussion') }, layout.discussion, (on) =>
    host.save({ ...host.layout(), discussion: on }),
  );
  //                                                                           
  if (layout.discussion && host.db.store.base(host.db.baseId)?.history)
    toggleRow(el, { icon: 'history', label: tr('histShow') }, layout.history, (on) =>
      host.save({ ...host.layout(), history: on }),
    );
  choiceMenu(
    el,
    host,
    { icon: 'pin', label: t('pinnedLayout') },
    [
      { id: 'row', label: t('pinnedLayoutRow') },
      { id: 'wrap', label: t('pinnedLayoutWrap') },
    ],
    layout.pinnedLayout,
    (pinnedLayout) => host.save({ ...host.layout(), pinnedLayout }),
  );
  if (layout.pinnedLayout === 'row') {
    toggleRow(el, { icon: 'captions', label: t('pinnedShowLabels') }, layout.labels, (on) =>
      host.save(withPinnedLabels(host.layout(), on ? 'shown' : 'hidden')),
    );
  }
  choiceMenu(
    el,
    host,
    { icon: 'tags', label: t('pinnedTagDisplay') },
    [
      { id: 'grouped', label: t('pinnedTagsGrouped') },
      { id: 'individual', label: t('pinnedTagsIndividual') },
    ],
    layout.pinnedTagDisplay,
    (pinnedTagDisplay) => host.save({ ...host.layout(), pinnedTagDisplay }),
  );
  toggleRow(el, { icon: 'shapes', label: t('pagePropIcons') }, layout.propIcons, (on) =>
    host.save({ ...host.layout(), propIcons: on }),
  );
  toggleRow(el, { icon: 'move-horizontal', label: t('pageFullWidth') }, layout.fullWidth, (on) =>
    host.save({ ...host.layout(), fullWidth: on }),
  );
  // Where rows of this base open from links: one row with its value, as in the view settings.
  section(el, t('pageOpenIn'));
  choiceMenu(
    el,
    host,
    { icon: OPEN_MODE_LOOK[layout.openIn].icon, label: t('pageOpenHow') },
    OPEN_MODES.map((m) => ({ id: m, label: OPEN_MODE_LOOK[m].label(), icon: OPEN_MODE_LOOK[m].icon })),
    layout.openIn,
    (m) => host.save({ ...host.layout(), openIn: m }),
  );
  return (mode: PageLayout['structure']) => {
    // Keep the scrolled range even near the bottom when the rows above the last setting fold away.
    if (panel.scrollTop > 0) el.style.minHeight = `${panel.scrollTop + panel.clientHeight}px`;
    modes.set(mode);
    syncTabsDisclosure(disclosure, mode === 'tabbed', true);
  };
}

/** A tab in the editor: the grip, its icon and name (a base tab's name can be changed), a cross to remove it. */
function tabRow(list: HTMLElement, host: PageEditorHost, tab: PageTab): void {
  const row = list.createDiv({ cls: 'buba-base-pop-row buba-base-sort-row' });
  grip(row);
  if (tab.kind === 'content') {
    setIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), 'file-text');
    row.createSpan({ cls: 'buba-base-pop-label', text: t('pageContent') });
    return;
  }
  renderIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), host.db.store.base(tab.base)?.icon, 'table-2');
  const name = row.createEl('input', {
    cls: 'buba-base-page-editor-tabname buba-base-no-drag',
    value: tabName(host.db.store, tab),
    attr: { 'aria-label': t('pageTabName') },
  });
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') name.blur();
  });
  name.addEventListener('change', () => {
    const next = name.value.trim();
    host.save(renameTab(host.layout(), tab.id, next === host.db.store.baseName(tab.base) ? '' : next));
  });
  row.createSpan({ cls: 'buba-base-pop-value', text: tab.key });
  const binding = () => tabBinding(host.db.baseId, tab, (id) => host.db.store.fields(id));
  const target = binding();
  if (target !== 'valid') {
    const repair = (choice: Pick<BaseTab, 'base' | 'key'>) =>
      void repairTabBinding(host.db, tab, choice).catch(
        (error: unknown) => new Notice(t('pageSaveFailed', { error: String(error) })),
      );
    const hint =
      target === 'manual'
        ? t('pageTabRepairManual')
        : t('pageTabRepair', { base: host.db.store.baseName(target.base), key: target.key });
    menuRow(row, { icon: 'link', label: hint }, (button) => {
      const latest = binding();
      if (latest === 'valid') return;
      if (latest === 'manual') {
        openAddTab(
          host.app,
          host.db,
          button,
          () => host.layout().tabs.filter((old) => old.id !== tab.id),
          repair,
        );
      } else if (target !== 'manual' && latest.base === target.base && latest.key === target.key)
        repair(latest);
    }).addClass('buba-base-page-editor-repair');
  }
  rowButton(row, actionCross, t('pageDeleteTab'), () => host.save(removeTab(host.layout(), tab.id)));
}

/** The properties of one place; a group's and the heading's can be dragged into a new order. */
function placeList(
  el: HTMLElement,
  host: PageEditorHost,
  title: string | null,
  place: Place,
  props: string[],
  sortable: boolean,
): void {
  if (title) group(el, title);
  const list = el.createDiv({ cls: 'buba-base-sort-list' });
  for (const prop of props) {
    const row = list.createDiv({ cls: 'buba-base-pop-row buba-base-sort-row' });
    row.setAttribute('data-place-prop', prop);
    if (sortable && !Platform.isMobile) {
      row.setAttribute('data-group-prop', prop);
      grip(row);
      const handle = row.querySelector<HTMLElement>('.buba-base-drag-handle')!;
      handle.tabIndex = 0;
      handle.setAttribute('role', 'button');
      handle.setAttribute('aria-label', t('moveShownProperty', { name: host.db.displayName(prop) }));
      handle.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          placeMenu(host, handle, prop);
          return;
        }
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const current = host.layout();
        const where = placeOf(current, prop);
        if (where.kind !== 'group') return;
        const order =
          placeProps(current, host.props()).groups.find(({ group }) => (group?.id ?? null) === where.id)
            ?.props ?? [];
        const idx = order.indexOf(prop);
        if (idx < 0 || (event.key === 'ArrowUp' ? idx === 0 : idx === order.length - 1)) return;
        const next = moveGroupProperty(
          current,
          host.props(),
          prop,
          where.id,
          order[event.key === 'ArrowUp' ? idx - 1 : idx + 2] ?? null,
        );
        const scope = handle.closest('.buba-base-page') ?? handle.closest('.buba-base-page-editor');
        host.save(next);
        const target = [...(scope?.querySelectorAll<HTMLElement>('[data-group-prop]') ?? [])].find(
          (r) => r.dataset.groupProp === prop,
        );
        target?.querySelector<HTMLElement>('.buba-base-drag-handle')?.focus({ preventScroll: true });
      });
    }
    setIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), typeIcon(host.db, prop));
    row.createSpan({ cls: 'buba-base-pop-label', text: host.db.displayName(prop) });
    // «…» beside the mark; the mark at the right edge: a faint crossed pin on the row under the pointer (pin it),
    // a hidden one's crossed eye (show it).
    const more = rowButton(row, 'more-horizontal', t('pagePlace'), () => placeMenu(host, more, prop));
    more.addClass('buba-base-page-editor-more');
    if (place.kind === 'hidden')
      rowButton(row, 'eye-off', t('showProperty'), () =>
        host.save(setPlace(host.layout(), prop, { kind: 'group', id: null })),
      ).addClass('buba-base-page-editor-eye');
    else
      rowButton(row, 'pin-off', t('pagePin'), () =>
        host.save(setPlace(host.layout(), prop, { kind: 'heading' })),
      ).addClass('buba-base-vis-pin');
  }
}

/** An action on the same icon and label rails as the sortable rows above it. */
function pageEditorAction(
  parent: HTMLElement,
  look: Pick<MenuRowOptions, 'icon' | 'label' | 'disabled'>,
  open: (anchor: HTMLElement) => void,
): HTMLElement {
  const row = menuRow(parent, look, open);
  row.addClass('buba-base-page-editor-action', 'mod-quiet');
  return row;
}

function propertyAction(el: HTMLElement, host: PageEditorHost, groupId: string | null): void {
  const { icon, label, open } = host.propertyAction(groupId);
  const add = pageEditorAction(el, { icon, label }, open);
  add.addClass('buba-base-page-editor-addprop');
  add.setAttribute('data-page-add-group', groupId ?? '');
}

/** Where a property stands: the heading, a group, no group, hidden. */
function placeMenu(host: PageEditorHost, anchor: HTMLElement, prop: string): void {
  const pop = new Popover(host.app, anchor, 'buba-base-menu buba-base-page-choices', 240);
  pop.backTo = anchor;
  popHeader(pop.el, host.db.displayName(prop));
  const panel = anchor.closest('.buba-base-page-editor');
  const page = anchor.closest('.buba-base-page');
  const now = placeOf(host.layout(), prop);
  const same = (p: Place) =>
    p.kind === now.kind && (p.kind !== 'group' || (now.kind === 'group' && now.id === p.id));
  const go = (p: Place) => () => {
    pop.close();
    const current = host.layout();
    if (
      !host.props().includes(prop) ||
      (p.kind === 'group' && p.id !== null && !current.groups.some((g) => g.id === p.id))
    )
      return;
    if (same(p)) return;
    host.save(setPlace(current, prop, p));
    const scope = page?.querySelector('.buba-base-page-editor:not(.is-exiting)') ?? panel;
    const row = [...(scope?.querySelectorAll<HTMLElement>('[data-place-prop]') ?? [])].find(
      (r) => r.dataset.placeProp === prop,
    );
    row?.querySelector<HTMLElement>('.buba-base-page-editor-more')?.focus({ preventScroll: true });
  };
  const heading: Place = { kind: 'heading' };
  menuRow(pop.el, { icon: 'pin', label: t('pageHeading'), checked: same(heading) }, go(heading));
  const targets = new Map<HTMLElement, HTMLElement>();
  const groupChoice = (id: string | null, icon: string, label: string) => {
    const place: Place = { kind: 'group', id };
    const option = menuRow(pop.el, { icon, label, checked: same(place) }, go(place));
    const section = [...(panel?.querySelectorAll<HTMLElement>('[data-property-section]') ?? [])].find(
      (el) => el.dataset.propertySection === (id ?? ''),
    );
    if (section && !section.querySelector('[data-group-prop]')) targets.set(option, section);
  };
  groupChoice(null, 'panel-right', t('pageNoGroup'));
  for (const g of host.layout().groups) {
    const name = g.name || t('pageNoGroup');
    const peers = host.layout().groups.filter((group) => (group.name || t('pageNoGroup')) === name);
    const label =
      peers.length > 1
        ? t('pageGroupChoice', {
            name,
            index: peers.findIndex((group) => group.id === g.id) + 1,
            count: peers.length,
          })
        : name;
    groupChoice(g.id, 'list', label);
  }
  const hidden: Place = { kind: 'hidden' };
  menuRow(pop.el, { icon: 'eye-off', label: t('pageHide'), checked: same(hidden) }, go(hidden));
  pop.el.tabIndex = -1;
  // Keyboard selection shows the same insertion line as a pointer hovering over an empty section.
  const markTarget = () => {
    for (const [option, section] of targets)
      section.toggleClass(
        'is-keyboard-drop-end',
        option.hasClass('is-keyboard-current') || option.matches(':focus-visible'),
      );
  };
  pop.onClose = () => {
    for (const section of targets.values()) section.removeClass('is-keyboard-drop-end');
  };
  pickerKeys(pop.el, pop.el, '.buba-base-pop-row', { moved: markTarget, scrollResults: true })();
  if (!Platform.isPhone) pop.el.focus({ preventScroll: true });
}

/**
 * "+" for a tab: first the relations of other bases (and of this one) whose rows link to this base, then any
 * base and the property of it that links to the page.
 */
export function openAddTab(
  app: App,
  db: Db,
  anchor: HTMLElement,
  getExisting: () => readonly PageTab[],
  onAdd: (tab: BaseTab) => void,
): Popover {
  type Link = Pick<BaseTab, 'base' | 'key'>;
  type MenuChoice = {
    look: MenuRowOptions;
    icon: unknown;
    fallback: string;
    pick(row: HTMLElement): void;
    terms: string[];
  };
  type BaseChoice = BaseItem & { pick(row: HTMLElement): void };
  type SearchRow = MenuChoice | BaseChoice;
  type SearchGroup = { title?: string; find(query: string): SearchRow[] };
  const store = db.store;
  const pop = new Popover(
    app,
    anchor,
    'buba-base-menu buba-base-page-choices buba-base-value-picker buba-base-tab-chooser',
    280,
  );
  pop.backTo = anchor;
  pop.el.tabIndex = -1;
  const head = pop.el.createDiv();
  const input = valuePickerSearch(pop.el, t('findBase'), () => undefined);
  input.setAttribute('type', 'search');
  const list = pop.el.createDiv({ cls: 'buba-base-picker-list' });
  const hint = pop.el.createDiv({ cls: 'buba-base-pop-hint', attr: { role: 'status' } });
  const rowSelector = '.buba-base-pop-row, .buba-base-choice-row';
  const batch = 48;
  let groups: SearchGroup[] = [];
  let empty = '';
  let matches: { row: SearchRow; heading?: string }[] = [];
  let mounted = 0;
  const fold = (value: string) => value.toLocaleLowerCase();
  const append = (through = mounted + batch): void => {
    for (const { row, heading } of matches.slice(mounted, through)) {
      if (heading) list.createDiv({ cls: 'buba-base-pop-section', text: heading });
      const pick = (el: HTMLElement) => {
        if (!pop.isClosed && el.isConnected) row.pick(el);
      };
      if ('info' in row) {
        const el = list.createEl('button', { cls: 'buba-base-choice-row is-option', type: 'button' });
        el.dataset.choiceId = row.id;
        renderBaseItem(el, row, 'single');
        setIcon(
          el.createSpan({
            cls: 'buba-base-pop-arrow buba-menu-option-icon',
            attr: { 'aria-hidden': 'true' },
          }),
          'chevron-right',
        );
        el.addEventListener('click', (event) => {
          event.stopPropagation();
          pick(el);
        });
      } else {
        const el = menuRow(list, row.look, pick);
        renderIcon(el.querySelector<HTMLElement>('.buba-base-pop-icon')!, row.icon, row.fallback);
      }
      mounted++;
    }
  };
  // Both scrolling and the shared arrow/focus navigation can reach the next batch, with no result limit.
  list.addEventListener(
    'scroll',
    () => {
      if (list.scrollHeight - list.scrollTop - list.clientHeight < list.clientHeight) append();
    },
    { passive: true },
  );
  const mark = pickerKeys(pop.el, list, rowSelector, {
    scrollResults: true,
    moved: (at) => {
      if (at >= mounted - 2) append();
    },
  });
  const filter = (selection?: string | null): void => {
    const query = input.value.trim();
    matches = groups.flatMap((group) =>
      group.find(query).map((row, i) => ({ row, heading: i === 0 ? group.title : undefined })),
    );
    list.empty();
    mounted = 0;
    hint.hidden = matches.length > 0;
    hint.setText(matches.length ? '' : empty);
    const selected =
      selection == null ? -1 : matches.findIndex(({ row }) => 'info' in row && row.id === selection);
    append(Math.max(batch, selected + 1));
    // A tall window can fit the initial batch without scrolling.
    while (mounted < matches.length && list.clientHeight > 0 && list.scrollHeight <= list.clientHeight)
      append();
    list.scrollTop = 0;
    pop.reposition();
  };
  input.addEventListener('input', () => filter());

  const option = (
    look: MenuRowOptions,
    icon: unknown,
    fallback: string,
    pick: (row: HTMLElement) => void,
    extraTerms: string[] = [],
  ): MenuChoice => ({ look, icon, fallback, pick, terms: [look.label, ...extraTerms].map(fold) });
  const menuGroup = (rows: MenuChoice[], title?: string): SearchGroup => ({
    title,
    find(query) {
      const term = fold(query);
      return rows.filter(({ terms }) => terms.some((value) => value.includes(term)));
    },
  });
  const start: PickerSearchState = { query: '', keyboard: false };
  const show = (
    page: { title: string; placeholder: string; groups: SearchGroup[]; empty: string; back?: () => void },
    state = start,
    focusChoice = false,
  ): void => {
    head.empty();
    popHeader(head, page.title, page.back);
    input.setAttrs({ placeholder: page.placeholder, 'aria-label': page.placeholder });
    groups = page.groups;
    empty = page.empty;
    input.value = state.query;
    filter(state.choice);
    mark(state);
    const row = focusChoice
      ? [...list.querySelectorAll<HTMLElement>(rowSelector)].find(
          (el) => el.dataset.choiceId === state.choice,
        )
      : undefined;
    (row ?? (Platform.isPhone ? pop.el : input)).focus({ preventScroll: true });
  };

  // The index and relation offers are stable while searching. Check the live binding only on activation.
  const bases = prepareBaseChoices(baseItems(store));
  const schema = new Map(bases.map(({ id }) => [id, store.fields(id)] as const));
  const indexedFields = (id: string) => schema.get(id) ?? [];
  const existing = getExisting();
  const offers = tabOffers(db.baseId, [...schema], existing);
  const same = (a: Link, b: Link) => a.base === b.base && a.key === b.key;
  const hasTab = (tabs: readonly PageTab[], link: Link) =>
    tabs.some((tab) => tab.kind === 'base' && same(tab, link));
  const resolve = (source: Link, fields: typeof indexedFields) => {
    const binding = tabBinding(db.baseId, source, fields);
    return binding === 'manual' ? undefined : binding === 'valid' ? source : binding;
  };
  const add = (source: Link, expected: Link, field: FieldSchema) => {
    if (!anchor.isConnected) return;
    const fields = store.fields(source.base);
    const current = fields.find((item) => noteKey(item.prop) === source.key);
    if (!current || current.id !== field.id || current.type !== field.type) return;
    const live = resolve(source, (id) => (id === source.base ? fields : store.fields(id)));
    const tabs = getExisting();
    if (!live || !same(live, expected) || hasTab(tabs, live)) return;
    const id = freshId('t', (x) => tabs.some((tab) => tab.id === x));
    pop.close();
    onAdd({ id, kind: 'base', base: live.base, key: live.key });
  };
  const main = (state = start, focusChoice = false): void => {
    show(
      { title: t('pageAddTab'), placeholder: t('findBase'), groups: baseGroups, empty: t('noBasesFound') },
      state,
      focusChoice,
    );
  };
  const keys = (base: string, back: () => void): void => {
    const rows: MenuChoice[] = [];
    for (const f of indexedFields(base)) {
      const key = noteKey(f.prop);
      if (!key || !LINK_TYPES.includes(f.type)) continue;
      const source = { base, key };
      const target = resolve(source, indexedFields);
      if (!target || hasTab(existing, target)) continue;
      rows.push(
        option(
          { label: fieldLabel(f), value: same(source, target) ? undefined : store.baseName(target.base) },
          f.icon,
          TYPE_ICONS[f.type],
          () => add(source, target, f),
          [key],
        ),
      );
    }
    show({
      title: t('pageTabKey'),
      placeholder: t('pageFindLinkProp'),
      groups: [menuGroup(rows)],
      empty: rows.length ? t('nothingFound') : t('pageNoLinkProps'),
      back,
    });
  };
  const baseInfo = new Map(bases.map(({ id, info }) => [id, info]));
  const recommended: MenuChoice[] = [];
  for (const offer of offers) {
    const base = baseInfo.get(offer.base);
    const field = indexedFields(offer.base).find((item) => item.prop === offer.prop);
    if (!base || !field) continue;
    recommended.push(
      option({ label: base.name, value: offer.key }, base.icon, 'table-2', () => add(offer, offer, field), [
        offer.key,
        fieldLabel(field),
      ]),
    );
  }
  const general = bases.map((base): BaseChoice => ({
    ...base,
    pick(row) {
      const previous = { ...mark.searchState(input), choice: base.id };
      const focusRow = row.ownerDocument.activeElement === row && row.matches(':focus-visible');
      const scroll = list.scrollTop;
      keys(base.id, () => {
        main(previous, focusRow);
        list.scrollTop = scroll;
      });
    },
  }));
  const baseGroups: SearchGroup[] = [
    menuGroup(recommended, t('pageTabOffers')),
    { title: t('pageOtherBase'), find: (query) => searchBaseChoices(general, query) },
  ];
  main();
  pop.place(anchor, true);
  return pop;
}
