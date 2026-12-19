// Menus as in Notion: view settings (the sliders button) and field settings (a click on a column header).
import { childCountButton, renderChildLinks } from './card-subitems.ts';
import { DATE_STYLES, TIME_STYLES, type DateStyle, type TimeStyle } from '../../../core/bases/dates.ts';
import { Notice, Platform, setIcon, setTooltip } from 'obsidian';
import {
  fullProp,
  isDateLike,
  isMarkField,
  isStampType,
  MENU_TYPE_GROUPS,
  menuType,
  menuTypeIcon,
  menuTypeLabel,
  NUMBER_FORMATS,
  propName,
  TITLE_PROP,
  type FieldSchema,
  type MenuType,
  type NumberFormat,
  type RollupConfig,
} from '../../../core/bases/fields.ts';
import { type GroupPrefs } from '../../../core/bases/groups.ts';
import type { OpenMode } from '../../../core/bases/page.ts';
import { aroundTitle } from '../../../core/bases/order.ts';
import { autoPin, pinColumnsOf } from '../../../core/bases/list-plan.ts';
import type { ColorRule } from '../../../core/bases/conditional.ts';
import {
  SUBITEMS_INCLUDE,
  SUBITEMS_SHOW,
  type SubitemsMode,
  type SubitemsInclude,
  type SubitemsShow,
} from '../../../core/bases/subitems.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as tc } from '../../../core/i18n/dict/bases-cleanup.ts';
import { t as ts } from '../../../core/i18n/dict/bases-stamps.ts';
import { t as tr } from '../../../core/i18n/dict/bases-roles.ts';
import { t as tm } from '../../../core/i18n/dict/bases-milestones.ts';
import { milestoneField, milestonesFor } from './milestone-ui.ts';
import { prefixProblem, roleTypeRefusal } from '../../../core/bases/base-role.ts';
import { setLetters, vaultPrefixes } from '../role.ts';
import { addOption, openOptionEditor, optionLabel, showDate } from './cells.ts';
import { CURRENCIES, isCurrency } from '../../../core/bases/currency.ts';
import { currencyName, formatNumber } from '../../../core/bases/values.ts';
import { peopleDirectory } from './people-directory.ts';
import { optionGrip, optionRuns } from './option-order.ts';
import { optionSetsRow } from './option-sets.ts';
import {
  defaultRow,
  labelToggle,
  optionNameInput,
  peopleLimit,
  relationRows,
  relationPresentation,
  relationViewPresentation,
  rollupRows,
  statusRows,
  type FieldNav,
} from './field-extra.ts';
import { baseItems, renderBaseList } from './base-picker.ts';
import { canDuplicateProperty, duplicateProperty, retype, stampInstead } from './mass-edit.ts';
import { askDeleteProperty, canDeleteProperty } from './field-delete.ts';
import type { Db } from './db.ts';
import { openIconPicker, renderIcon } from './icon.ts';
import type { CardLayout, CardSize, ListDensity } from './ctx.ts';
import { propertyVisibilityRows } from './property-visibility.ts';
import { toggleRow } from './setting-rows.ts';
export { choiceRow, toggleRow } from './setting-rows.ts';
import { viewSortRows } from './view-sort-rows.ts';
import { groupMembersRows, groupMethodRow, groupOrderRow, type GroupListItem } from './group-settings.ts';
import { prepareSettingsPage } from './settings-motion.ts';
import {
  densityLabel,
  listDensityRows,
  listOpenRows,
  listPinRows,
  OPEN_ICONS,
  openLabel,
} from './list-settings.ts';
import type { FilterParent } from './filter-panel.ts';
import { dropdown, focusSearch, menuRow, optionActions, pickerKeys, popHeader, Popover } from './popover.ts';
import { ruleProps, rulesPages } from './rules.ts';
import { errorText, told } from './refused.ts';
import { askOldDevices, writableByOld } from './old-devices.ts';
import { importCsv } from './csv-import.ts';
import { bindHistoryKeys, historyOf } from './history.ts';
import { rule } from '../../ui/rule.ts';
import { actionCross } from '../../ui/cross-icon.ts';
import { segmented } from '../../ui/segmented.ts';
import { showTruncatedMenuText } from '../../ui/menu-row.ts';

export type Layout = 'table' | 'board' | 'list';

export const LAYOUTS: { id: Layout; label: () => string; icon: string }[] = [
  { id: 'table', label: () => t('layoutTable'), icon: 'table-2' },
  { id: 'board', label: () => t('layoutBoard'), icon: 'square-kanban' },
  { id: 'list', label: () => t('layoutList'), icon: 'list' },
];

const dateStyleLabel = (style: DateStyle): string =>
  ({
    default: t('dateStyleDefault'),
    relative: t('dateStyleRelative'),
    long: t('dateStyleLong'),
    numeric: t('dateStyleNumeric'),
    short: t('dateStyleShort'),
    iso: t('dateStyleIso'),
  })[style];
const timeStyleLabel = (style: TimeStyle): string =>
  ({
    default: t('timeStyleDefault'),
    '24h': t('timeStyle24'),
    '12h': t('timeStyle12'),
    hidden: t('timeStyleHidden'),
  })[style];

/*                                                                                       */
const formatLabel = (format: NumberFormat): string =>
  format === 'plain' ? t('formatPlain') : format === 'percent' ? t('formatPercent') : currencyName(format);
/* 
                                                                                                                 
                                              
 */
const formatTail = (format: NumberFormat): string | undefined => {
  if (!isCurrency(format)) return undefined;
  const { sign, code } = CURRENCIES[format];
  return sign === code ? code : `${sign} ${code}`;
};

export interface SortRule {
  property: string;
  direction: 'ASC' | 'DESC';
}

export type { GroupListItem } from './group-settings.ts';

/** What the menus need from the view. */
export interface MenuHost {
  db: Db;
  layout(): Layout;
  setLayout(l: Layout): void;
  cover(): string | null;
  setCover(prop: string | null): void;
  boardProp(): string | null;
  boardProps(): string[];
  /** A board's sub-groups (its swimlanes): the view's sub-grouping. */
  laneProp(): string | null;
  colorColumns(): boolean;
  setColorColumns(on: boolean): void;
  laneLines(): boolean;
  setLaneLines(on: boolean): void;
  colorRules(): ColorRule[];
  setColorRules(rules: ColorRule[]): void;
  /** `listener` runs when Bases reports the view again (its settings or data changed); returns the undo. */
  onConfigChange(listener: () => void): () => void;
  /** Rules of the view's one filter (Bases' and the module's) and of the filter of all views. */
  filterCount(): number;
  /** Opens the filter panel (filter-panel.ts) under Obsidian's «Filter» button; `prop` — with a new rule for it. */
  openFilter(anchor?: HTMLElement, prop?: string, parent?: FilterParent): void;
  cardLayout(): CardLayout;
  setCardLayout(v: CardLayout): void;
  cardSize(): CardSize;
  setCardSize(v: CardSize): void;
  cardIcon(): boolean;
  setCardIcon(on: boolean): void;
  wrapText(): boolean;
  setWrapText(on: boolean): void;
  locked(): boolean;
  /** Base-wide protection of view settings; a view's own lock can still be opened or duplicated. */
  viewStructureLocked(): boolean;
  setLocked(on: boolean): void;
  /** Where the view is shown: embedded from the base's file, from its own file, a base block in a note, or itself. */
  embedKind(): 'file' | 'here' | 'block' | 'own';
  showBaseTitle(): boolean;
  setShowBaseTitle(on: boolean): void;
  /** «Related to this page»: the relation key, `null` for any link, `undefined` — off. */
  relatedHere(): string | null | undefined;
  setRelatedHere(key: string | null | undefined): Promise<void>;
  clickToolbar(cls: string): void;
  toolbarBadge(cls: string): string;
  currentViewName(): string;
  viewNames(): string[];
  renameView(name: string): Promise<void>;
  duplicateView(): Promise<void>;
  deleteView(): Promise<void>;
  getSort(): SortRule[];
  setSort(sort: SortRule[]): void;
  setSortProperty(prop: string, direction: 'ASC' | 'DESC'): void;
  groupBy(): string | null;
  setGroupBy(prop: string | null, direction?: 'ASC' | 'DESC'): void;
  groupDirection(): 'ASC' | 'DESC';
  /** How a board shows sub-items (B13). */
  boardSubItems(): 'card' | 'flat' | 'off';
  setBoardSubItems(mode: 'card' | 'flat' | 'off'): void;
  boardSubItemsInclude(): SubitemsInclude;
  setBoardSubItemsInclude(value: SubitemsInclude): void;
  /** Straight lines between groups of a list or table (B12), off by default. */
  groupLines(): boolean;
  setGroupLines(on: boolean): void;
  /*                                                                                                */
  verticalLines(): boolean;
  setVerticalLines(on: boolean): void;
  subGroupBy(): string | null;
  setSubGroupBy(prop: string | null): void;
  alignColumns(): boolean;
  setAlignColumns(on: boolean): void;
  /*                                                                           */
  listPin(): string | false | null;
  setListPin(pin: string | false | null): void;
  phoneTwoLines(): boolean;
  setPhoneTwoLines(on: boolean): void;
  listHoverReveal(): boolean;
  setListHoverReveal(on: boolean): void;
  listDensity(): ListDensity;
  setListDensity(v: ListDensity): void;
  listAvailableProps(): string[];
  phoneShown(): string[];
  setPhonePropertyOrder(order: string[]): void;
  relationCountProps?(): string[];
  setRelationCount?(prop: string, on: boolean): void;
  shown(): string[];
  setShownOrder(order: string[]): void;
  /** Columns of a table that stay at its left edge while it scrolls sideways (Notion's «Freeze up to column»). */
  frozenColumns(): number;
  setFrozenColumns(n: number): void;
  /** Whether the table's first `n` columns fit frozen in its width now (rows-layout.ts `fitsFrozen`). */
  fitsFrozen(n: number): boolean;
  groupPrefs(prop: string): GroupPrefs;
  setGroupPrefs(prop: string, prefs: GroupPrefs): void;
  groupList(prop: string): GroupListItem[];
  /** Opens the field settings at its header after the view re-renders. */
  editFieldLater(prop: string): void;
  /** Where rows open from this view: a window in the center or a full page. */
  openRowsIn(): OpenMode;
  setOpenRowsIn(mode: OpenMode): void;
}

/** Icon of a field type, for headers and lists. */
export function typeIcon(db: Db, prop: string): string {
  const schema = db.schema(prop);
  return milestoneField(schema) ? 'diamond' : menuTypeIcon(menuType(schema));
}

let propertyNotice: Notice | undefined;

/** A phone has no hover. Reveal only a clipped name, without taking the tap away from its existing editor. */
export function revealPropertyName(label: HTMLElement, text: HTMLElement): void {
  if (!Platform.isPhone) return;
  label.addEventListener('click', () => {
    if (text.scrollWidth <= text.clientWidth) return;
    propertyNotice?.hide();
    propertyNotice = new Notice(text.textContent ?? '');
  });
}

/** Icon of a property: its own or its type's. */
export function propIcon(el: HTMLElement, db: Db, prop: string): void {
  renderIcon(el, db.schema(prop).icon, typeIcon(db, prop));
}

/** Creates a property at once, without questions, and opens its settings at its header. */
export function createProperty(host: MenuHost): void {
  const prop = host.db.createProp();
  if (prop) host.editFieldLater(prop);
}

/**
 * «+» in a table's header, as in Notion (acceptance 31.10, second pass): a window with the name and the list of
 * types first; a type picked (or Enter — a text) makes the property with that name and type, and its settings open
 * at its header. Esc or a click away makes nothing.
 */
export function openNewProperty(
  host: Pick<MenuHost, 'db' | 'editFieldLater'>,
  anchor: HTMLElement,
  /** Made on a row page: shown in the view only where Notion shows it (a table). */
  place: 'view' | 'page' | 'group' = 'view',
): void {
  const pop = new Popover(host.db.app, anchor, 'buba-base-menu buba-base-settings buba-base-new-prop', 280);
  if (place !== 'view') pop.backTo = anchor;
  newPropertyPage(host.db, pop.el, {
    page: place !== 'view',
    confirmCreate: place !== 'view',
    inGroup: place === 'group',
    close: () => pop.close(),
    made: (prop) => {
      pop.close();
      return () => host.editFieldLater(prop);
    },
  });
  pop.place(anchor);
}

/* 
                                                                                                                 
                                                                                                                  
                                                                                      
 */
export function newPropertyPage(
  db: Db,
  el: HTMLElement,
  opts: {
    page?: boolean;
    confirmCreate?: boolean;
    inGroup?: boolean;
    back?: () => void;
    close: () => void;
    made: (prop: string) => () => void;
  },
): void {
  el.empty();
  popHeader(el, t('newProperty'), opts.back);
  const name = el.createEl('input', {
    type: 'text',
    cls: 'buba-base-picker-input buba-base-new-prop-name',
    attr: {
      placeholder: t('propertyNamePlaceholder'),
      'aria-label': t('propertyNamePlaceholder'),
      spellcheck: 'false',
    },
  });
  let made = false;
  const make = (type: MenuType): void => {
    if (made) return;
    made = true;
    const show = !opts.page || db.view.showsNewProps?.() !== false;
    const typed = name.value;
    let write: Promise<unknown> | undefined;
    const observe = opts.confirmCreate
      ? (saved: Promise<unknown>) => {
          write = saved;
        }
      : undefined;
    const finish = (prop: string | null, typeField?: () => Promise<boolean>): void => {
      if (!prop) return opts.close();
      if (!opts.confirmCreate) {
        const next = opts.made(prop);
        if (typeField) void typeField().then(next);
        else next();
        return;
      }
      void Promise.resolve(write).then(
        async () => {
          if (typeField && !(await typeField().catch(() => false))) {
            const actualType = menuTypeLabel(menuType(db.schema(prop)));
            new Notice(t('pagePropertyTypeFailed', { name: db.displayName(prop), type: actualType }));
          }
          opts.made(prop)();
        },
        () => {
          made = false;
          new Notice(t('pagePropertyCreateFailed'));
        },
      );
    };
    // «Created», «Last edited» (G22): a field over the row's own stamp, made with that key at once.
    if (isStampType(type)) {
      const stamp = db.createStamp(type, typed, show, observe);
      finish(stamp);
      return;
    }
    //                                                                                     
    if (type === 'uid') {
      const go = (): void => {
        const number = db.createNumber(typed, show, observe);
        finish(number);
      };
      if (!writableByOld(db.store, db.baseId)) return go();
      //                                                                              
      opts.close();
      askOldDevices(db.app, db.store, db.baseId, tr('roleNumber'), go);
      return;
    }
    //                                                                                        
    if (type === 'mark') {
      const mark = db.createMark(typed, show, observe);
      finish(mark);
      return;
    }
    const prop = db.createProp(typed, show, observe);
    finish(prop, type === 'text' || !prop ? undefined : () => retype(db, prop, type, 'new'));
  };
  // The types scroll under the name, which stays in sight (the list is taller than a small window).
  const types = el.createDiv({ cls: 'buba-base-new-prop-types' });
  for (const group of MENU_TYPE_GROUPS) {
    types.createDiv({ cls: 'buba-base-pop-section', text: t(group.key) });
    for (const type of group.types)
      menuRow(types, { icon: menuTypeIcon(type), label: menuTypeLabel(type) }, () => make(type));
    if (group.key === 'typesAdvanced') {
      const service = milestonesFor(db);
      const eligibility = service?.describeBinding(db.baseId);
      if (service && (eligibility?.kind === 'eligible' || (eligibility?.kind === 'ready' && !opts.inGroup)))
        menuRow(types, { icon: 'diamond', label: tm('milestone'), disabled: eligibility.readonly }, () => {
          if (made) return;
          made = true;
          const label =
            name.value.trim() ||
            tm(db.store.base(db.baseId)?.template === 'projects' ? 'milestones' : 'milestone');
          void service
            .ensureProperty(db.baseId, { label, expected: eligibility.expected })
            .then((binding) => {
              const device = db.view.deviceOrder ?? db.view;
              if (
                (!opts.page || db.view.showsNewProps?.() !== false) &&
                !device.getOrder().includes(binding.field.prop)
              )
                device.setOrder([...device.getOrder(), binding.field.prop]);
              opts.made(binding.field.prop)();
            })
            .catch(() => {
              made = false;
              new Notice(tm('failed'));
            });
        });
    }
  }
  name.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    make('text');
  });
  focusSearch(name);
}

let refocusAddOption = false;

/** Properties of the base for lists: the title first. */
function sortedProps(db: Db): string[] {
  const all = db.knownProps().filter((p) => !p.startsWith('file.'));
  return all.sort((a, b) => (a === TITLE_PROP ? -1 : b === TITLE_PROP ? 1 : 0));
}

/** Which grouping a groups page sets: table and list groups, board sub-groups (lanes) or board columns. */
type GroupKind = 'group' | 'sub';

/** A page opened directly from the «Sort» button or from a field's settings. */
type SettingsPage = 'sort' | 'fields';

/* 
                                                                                                                  
                                                                                       
 */
export function openViewSettings(
  host: MenuHost,
  anchor: HTMLElement,
  start?: SettingsPage,
  /** A panel already open (a field's settings at its header): its «←» shows the list of properties in it. */
  into?: Popover,
  /** Reports an explicit removal of the last sort from this menu. */
  onSortRemoved?: () => void,
  mobileActions?: (pop: Popover, body: HTMLElement) => void,
  canEditSort?: () => boolean,
): Popover {
  const db = host.db;
  const pop = into ?? new Popover(db.app, anchor, 'buba-base-menu buba-base-settings', 320);
  const offHistory = bindHistoryKeys(pop.scope, undefined, historyOf(db.store));
  const openedView = host.currentViewName();
  const currentFieldView = fieldViewContext(host);
  // Opened by the Sort shortcut: Esc gives the focus back to it, as Obsidian's menu did.
  // Obsidian's toolbar item is a box around its focusable button.
  if (start && !into)
    pop.backTo = anchor.matches('[tabindex]')
      ? anchor
      : (anchor.querySelector<HTMLElement>('[tabindex]') ?? anchor);
  const close = () => pop.close();
  let current: (() => void) | null = null;
  /** A page's search: what is typed, and the row its keys highlight; a page drawn again (a toggle) keeps both. */
  let query = '';
  let picked = 0;
  let focusMovedProp: string | null = null;
  let focusSortAdd = false;
  /**
   * A search field at the top of a page of properties or rules, as Notion's property lists (G02 R2, F4): it takes
   * the focus, filters the page's rows as you type, ↑ ↓ move over them and Enter picks one — the row's click, or
   * the button its `data-pick` names (a property's eye). A row with `data-keep` («Add sort») is never filtered out.
   */
  const searchRows = (placeholder: string, same: boolean): void => {
    if (!same) {
      query = '';
      picked = 0;
    }
    const input = pop.el.createEl('input', {
      cls: 'buba-base-picker-input buba-base-settings-search',
      attr: { type: 'text', placeholder, 'aria-label': placeholder },
    });
    input.value = query;
    //                                                                     
    const head =
      pop.el.querySelector('.buba-base-pop-head-rule') ?? pop.el.querySelector('.buba-base-pop-head');
    if (head) head.after(input);
    else pop.el.prepend(input);
    const filter = () => {
      const q = input.value.trim().toLowerCase();
      for (const row of Array.from(pop.el.querySelectorAll<HTMLElement>('.buba-base-pop-row'))) {
        if (row.dataset.keep) continue;
        row.toggleClass('is-filtered-out', !!q && !(row.textContent ?? '').toLowerCase().includes(q));
      }
    };
    filter();
    input.addEventListener('input', () => {
      query = input.value;
      filter();
    });
    pickerKeys(input, pop.el, '.buba-base-pop-row', {
      skip: (row) =>
        row.hasClass('is-filtered-out') ||
        row.hasClass('is-disabled') ||
        row.hasClass('buba-base-choice-row'),
      at: picked,
      moved: (at) => (picked = at),
      pick: (row) => (row.dataset.pick ? row.querySelector<HTMLElement>(row.dataset.pick) : row)?.click(),
    })();
    const moved =
      focusMovedProp &&
      [...pop.el.querySelectorAll<HTMLElement>('.buba-base-sort-row')]
        .find((row) => row.dataset.prop === focusMovedProp)
        ?.querySelector<HTMLElement>('.buba-base-drag-handle');
    focusMovedProp = null;
    if (moved) moved.focus({ preventScroll: true });
    else focusSearch(input);
  };
  /**
   * The keys of a page with no search (the Sort rules, a few at most): the page under its header takes the focus, ↑ ↓
   * move over its rows and Enter picks one, as in a page with a search (G02 review R4). A box of its own, drawn anew
   * with the page: the panel's element stays, and keys bound on it would be bound once more on each drawing.
   */
  const keyRows = (same: boolean): void => {
    if (!same) picked = 0;
    const head = pop.el.querySelector('.buba-base-pop-head');
    const line = pop.el.querySelector('.buba-base-pop-head-rule');
    const box = createDiv({ cls: 'buba-base-settings-keys', attr: { tabindex: '-1' } });
    for (const child of Array.from(pop.el.children))
      if (child !== head && child !== line) box.appendChild(child);
    pop.el.appendChild(box);
    pickerKeys(box, box, '.buba-base-pop-row', {
      skip: (row) => row.hasClass('is-disabled') || row.hasClass('buba-base-choice-row'),
      at: picked,
      moved: (at) => (picked = at),
      pick: (row) => (row.dataset.pick ? row.querySelector<HTMLElement>(row.dataset.pick) : row)?.click(),
    })();
    const add = focusSortAdd ? box.querySelector<HTMLElement>('[data-setting="sort-add"]') : null;
    focusSortAdd = false;
    if (add) add.focus({ preventScroll: true });
    else focusSearch(box);
  };
  /** The placeholder of the search field the page being drawn asked for (`searchable`); none, no field. */
  let find: string | null = null;
  /** A page that lists properties or rules asks for a search field at its top (`searchRows`). */
  const searchable = (placeholder: string): void => void (find = placeholder);
  /** A page with no search takes the keys itself (`keyRows`). */
  let keyed = false;
  /** Whether a page stood already: a panel handed over (`into`) stands where it was. */
  let placed = !!into;
  let drawn: (() => void) | undefined;
  const page = (fill: (el: HTMLElement) => void, self?: () => void) => {
    if (pop.isClosed) return;
    // Another page starts at its top; the same page drawn again (after a toggle) keeps its scroll.
    const same = !!self && self === drawn;
    const top = same ? pop.el.scrollTop : 0;
    const present = prepareSettingsPage(pop.el, placed && !same);
    drawn = self;
    if (self) current = self;
    onRules = false;
    onSort = false;
    pop.el.empty();
    find = null;
    keyed = false;
    fill(pop.el);
    if (find) searchRows(find, same);
    else if (keyed) keyRows(same);
    pop.el.scrollTop = top;
    //                                                                                                        
    pop.place(anchor, placed);
    placed = true;
    present();
  };
  const later = (show: () => void) => {
    const owner = pop.el.firstElementChild;
    window.setTimeout(() => {
      if (!pop.isClosed && owner === pop.el.firstElementChild) show();
    }, 80);
  };
  /** Redraws the current page once the view took a change (Bases writes the `.base` file asynchronously). */
  const again = () => later(() => current?.());
  /** A view setting change; refused with a notice while the view is locked. */
  const guard = (fn: () => void) => () => {
    if (host.locked()) {
      new Notice(t('viewLockedNotice'));
      return;
    }
    fn();
  };

  const backToSetting = (
    setting: 'filter' | 'sort' | 'visibility' | 'phone-visibility' | 'properties',
  ): void => {
    main();
    const row = pop.el.querySelector<HTMLElement>(`[data-setting="${setting}"]`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  };

  const main = (): void =>
    page((el) => {
      popHeader(el, t('viewSettings'));
      const locked = host.locked();
      const structureLocked = host.viewStructureLocked();
      const name = el.createEl('input', {
        cls: 'buba-base-picker-input buba-base-view-name',
        value: host.currentViewName(),
      });
      name.disabled = locked;
      name.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') name.blur();
      });
      name.addEventListener('change', () => void host.renameView(name.value.trim()));
      if (locked) {
        const note = el.createDiv({ cls: 'buba-base-pop-hint buba-base-locked-hint' });
        setIcon(note.createSpan(), 'lock');
        note.createSpan({ text: structureLocked ? db.lockedNotice() : t('viewLockedHint') });
      }
      const body = el.createDiv({ cls: 'buba-base-settings-body' + (locked ? ' is-locked' : '') });
      //                                                                                                         
      const section = (key: 'viewSectionShow' | 'viewSectionLook' | 'viewSectionBase'): void =>
        void body.createDiv({ cls: 'buba-base-pop-section', text: t(key) });
      section('viewSectionShow');
      const layout = LAYOUTS.find((l) => l.id === host.layout())!;
      const chooseLayout = () =>
        menuRow(
          body,
          { icon: layout.icon, label: t('layout'), value: layout.label(), arrow: true },
          guard(layoutPage),
        );
      const chooseVisibility = () => {
        menuRow(
          body,
          {
            icon: 'eye',
            label: t(host.layout() === 'list' ? 'desktopPropertyVisibility' : 'propertyVisibility'),
            value: host.shown().length,
            arrow: true,
          },
          guard(() => visibilityPage()),
        ).setAttr('data-setting', 'visibility');
        if (host.layout() === 'list') {
          const phoneVisibility = menuRow(
            body,
            {
              icon: 'smartphone',
              label: t(Platform.isPhone ? 'phonePropertyVisibility' : 'phoneFields'),
              value: host.phoneShown().filter((p) => p !== TITLE_PROP).length,
              arrow: true,
            },
            guard(phoneVisibilityPage),
          );
          phoneVisibility.setAttr('data-setting', 'phone-visibility');
          phoneVisibility.addClass('buba-base-phone-fields-setting', 'buba-menu-option-lines');
        }
      };
      // One filter as in Notion (block B): Bases' rules and the module's in one panel.
      const filters = host.filterCount();
      const chooseFilter = () => {
        menuRow(
          body,
          { icon: 'list-filter', label: t('filter'), value: filters || undefined, arrow: true },
          guard(() => {
            current = null; // The filter redraws its own rules while it owns the panel.
            drawn = undefined;
            host.openFilter(anchor, undefined, { pop, back: () => backToSetting('filter') });
          }),
        ).setAttr('data-setting', 'filter');
      };
      const sorts = host.getSort();
      const chooseSort = () => {
        menuRow(
          body,
          {
            icon: 'arrow-up-down',
            label: t('sort'),
            value: sorts.length || undefined,
            arrow: true,
          },
          guard(sortPage),
        ).setAttr('data-setting', 'sort');
      };
      // Grouping, as Notion (B8): a board's columns are the view's grouping; sub-groups are the board's alone;
      const board = host.layout() === 'board';
      const group = board ? host.boardProp() : host.groupBy() ? fullProp(host.groupBy()!) : null;
      const chooseGroup = () =>
        menuRow(
          body,
          {
            icon: 'rows-3',
            label: t('group'),
            value: group ? db.displayName(group) : t('none'),
            arrow: true,
          },
          guard(() => groupPage('group')),
        );
      if (mobileActions) {
        chooseFilter();
        chooseSort();
        chooseGroup();
        chooseVisibility();
        chooseLayout();
      } else {
        chooseLayout();
        chooseVisibility();
        chooseFilter();
      }
      //                                                                                                         
      const embed = host.embedKind();
      if (embed !== 'own') {
        const here = host.relatedHere();
        menuRow(
          body,
          {
            icon: 'link',
            label: t('relatedHere'),
            value:
              here === undefined ? '' : here === null ? t('relatedHereAny') : db.displayName(`note.${here}`),
            arrow: true,
          },
          guard(() => relatedHerePage(embed)),
        );
      }
      if (!mobileActions) {
        chooseSort();
        chooseGroup();
      }
      if (board) {
        const sub = host.laneProp();
        menuRow(
          body,
          {
            icon: 'list-tree',
            label: t('subgroups'),
            value: sub ? db.displayName(sub) : t('none'),
            arrow: true,
          },
          guard(() => groupPage('sub')),
        );
      }
      if (board) menuRow(body, { icon: 'square-kanban', label: t('cards'), arrow: true }, guard(cardsPage));
      const rules = host.colorRules();
      menuRow(
        body,
        {
          icon: 'paintbrush',
          label: t('conditionalColor'),
          value: rules.length ? String(rules.length) : '',
          arrow: true,
        },
        guard(rulesPage),
      );
      section('viewSectionLook');
      if (embed !== 'own' && db.store.base(db.baseId))
        toggleRow(body, { icon: 'heading', label: t('showBaseTitle') }, host.showBaseTitle(), (on) => {
          if (host.locked() || openedView !== host.currentViewName()) return;
          host.setShowBaseTitle(on);
          again();
        });
      if (host.layout() === 'table')
        toggleRow(body, { icon: 'columns-3', label: t('verticalLines') }, host.verticalLines(), (on) => {
          if (locked) return;
          host.setVerticalLines(on);
          again();
        });
      //                                                                                                             
      //                                                                                                            
      if (host.layout() === 'list' && !Platform.isPhone) {
        const pin = host.listPin();
        menuRow(
          body,
          {
            icon: 'pin',
            label: t('pinnedColumn'),
            value: pin === false ? t('none') : pin === null ? t('pinAuto') : db.displayName(pin),
            arrow: true,
          },
          guard(pinPage),
        );
      }
      //                                                                                                        
      if (host.layout() === 'list' && !Platform.isPhone) {
        menuRow(
          body,
          {
            icon: 'align-justify',
            label: t('listDensity'),
            value: densityLabel(host.listDensity()),
            arrow: true,
          },
          guard(densityPage),
        );
        toggleRow(
          body,
          { icon: 'mouse-pointer', label: t('listHoverReveal') },
          host.listHoverReveal(),
          (on) => {
            if (host.locked() || openedView !== host.currentViewName()) return;
            host.setListHoverReveal(on);
            again();
          },
        );
      }
      //                                                                                                      
      if (host.layout() === 'list')
        toggleRow(body, { icon: 'smartphone', label: t('phoneTwoLines') }, host.phoneTwoLines(), (on) => {
          if (locked) return;
          host.setPhoneTwoLines(on);
          again();
        });
      //                                                                                                       
      //                                                                   
      const open = host.openRowsIn();
      if (!Platform.isPhone)
        menuRow(
          body,
          { icon: OPEN_ICONS[open], label: t('pageOpenIn'), value: openLabel(open), arrow: true },
          guard(openPage),
        );
      toggleRow(body, { icon: 'smile', label: t('rowIcons') }, db.rowIcons(), (on) => {
        void told(db.setRowIcons(on).then(again), 'row icons');
      });
      section('viewSectionBase');
      // Sub-items as in Notion: the base's own "Parent item" relation; on, the base's «Sub-items» page says how the
      // table and the list show them (E4); the board stays as its own settings say.
      if (!db.subitemsField())
        toggleRow(body, { icon: 'list-tree', label: t('subItems') }, false, (on) => {
          if (db.structureRefused()) return;
          void told(
            db
              .setSubitems(on)
              .then((saved) => (saved && on && db.subitemsField() ? subitemsPage() : again())),
            'sub-items',
          );
        });
      else
        menuRow(
          body,
          {
            icon: 'list-tree',
            label: t('subItems'),
            value: board ? t(BOARD_SUB_SHOW[host.boardSubItems()]) : subShowLabel(db.subitemsMode().show),
            arrow: true,
          },
          subitemsPage,
        );
      // The base's own icon (base.json): shown before the view tabs; the same picker as rows and fields.
      const baseRow = menuRow(
        body,
        { label: t('baseIcon'), value: db.baseIcon() ? '' : t('none') },
        guard(() =>
          openIconPicker(db.app, baseRow, db.baseIcon(), (v) => {
            void told(
              db.setBaseIcon(v).then(() => {
                renderIcon(baseIcon, v, 'database');
                baseRow.querySelector('.buba-base-pop-value')?.setText(v ? '' : t('none'));
              }),
              'base icon',
            );
          }),
        ),
      );
      const baseIcon = baseRow.querySelector<HTMLElement>('.buba-base-pop-icon')!;
      renderIcon(baseIcon, db.baseIcon(), 'database');
      el.createDiv({ cls: 'buba-base-pop-sep' });
      toggleRow(el, { icon: 'lock', label: t('lockView'), disabled: structureLocked }, locked, (on) => {
        host.setLocked(on);
        again();
      });
      menuRow(el, { icon: 'list', label: t('editProperties'), arrow: true }, propsPage).setAttr(
        'data-setting',
        'properties',
      );
      // As Notion's «Merge with CSV»: a table from Excel becomes rows of the base (csv-import.ts).
      if (!db.baseLocked())
        menuRow(el, { icon: 'file-spreadsheet', label: t('csvImport') }, (row) => {
          const win = row.win;
          close();
          importCsv(db, win);
        });
      menuRow(el, { icon: 'copy', label: t('duplicateView'), disabled: structureLocked }, () => {
        close();
        void host.duplicateView();
      });
      if (structureLocked && !db.store.refusal(db.baseId, 'lock-change'))
        menuRow(el, { icon: 'lock-open', label: t('unlockBase') }, () => {
          close();
          void told(db.setBaseLocked(false), 'base lock');
        });
      mobileActions?.(pop, el);
      if (host.viewNames().length > 1 && !locked) {
        let armed = false;
        rule(el);
        const del = menuRow(el, { icon: 'trash-2', label: t('deleteView'), danger: true }, () => {
          if (!armed) {
            armed = true;
            del.querySelector('.buba-base-pop-label')?.setText(t('deleteViewConfirm'));
            return;
          }
          close();
          void host.deleteView();
        });
      }
    }, main);

  /**
   * Conditional color: the rules of this view, first match wins (rules.ts). A page of the rules open while the
   * list changes outside (a hand edit of the `.base`, another pane) is drawn again from the new list (review 3,
   * P-12); the panel's own writes are not a change.
   */
  let onRules = false;
  let onSort = false;
  let rulesSeen = JSON.stringify(host.colorRules());
  let sortSeen = JSON.stringify(host.getSort());
  const offSettings = host.onConfigChange(() => {
    if (pop.isClosed) return;
    const rulesNow = JSON.stringify(host.colorRules());
    const sortNow = JSON.stringify(host.getSort());
    const changed = (onRules && rulesNow !== rulesSeen) || (onSort && sortNow !== sortSeen);
    rulesSeen = rulesNow;
    sortSeen = sortNow;
    if (changed) current?.();
  });
  const closed = pop.onClose;
  pop.onClose = () => {
    offSettings();
    offHistory();
    closed?.();
  };
  const rulesPage = rulesPages({
    db,
    rules: () => host.colorRules(),
    setRules: (rules) => {
      host.setColorRules(rules);
      rulesSeen = JSON.stringify(host.colorRules());
    },
    page: (fill, self) => {
      page(fill, self);
      onRules = true;
    },
    again,
    back: () => main(),
    close,
    typeIcon: (p) => typeIcon(db, p),
    props: () => ruleProps(sortedProps(db)),
  });

  /** «Related to this page»: off, any link to the page, or one relation of the base pointing at it. */
  const relatedHerePage = (embed: 'file' | 'here' | 'block'): void => {
    const draw = () =>
      page((el) => {
        popHeader(el, t('relatedHere'), main);
        if (embed === 'block') {
          el.createDiv({ cls: 'buba-base-pop-hint', text: t('relatedHereNoEmbed') });
          return;
        }
        el.createDiv({ cls: 'buba-base-pop-hint', text: t('relatedHereHint') });
        const current = host.relatedHere();
        // The embed of the base's own file turns into an embed of a new file: this view goes with the old embed, so
        // the menu closes.
        const set = (key: string | null | undefined) => {
          if (embed === 'file') close();
          void host.setRelatedHere(key).then(again);
        };
        menuRow(el, { icon: actionCross, label: t('none'), checked: current === undefined }, () =>
          set(undefined),
        );
        menuRow(el, { icon: 'link', label: t('relatedHereAny'), checked: current === null }, () => set(null));
        for (const p of db.knownProps()) {
          const s = db.schema(p);
          if (s.type !== 'relation' || s.reverseOf || !p.startsWith('note.')) continue;
          const key = p.slice('note.'.length);
          menuRow(
            el,
            {
              icon: menuTypeIcon('relation'),
              label: t('relatedHereVia', { name: db.displayName(p) }),
              checked: current === key,
            },
            () => set(key),
          );
        }
      }, draw);
    draw();
  };

  const layoutPage = (): void =>
    page((el) => {
      popHeader(el, t('layout'), main);
      const grid = el.createDiv({ cls: 'buba-base-layouts' });
      for (const l of LAYOUTS) {
        const b = grid.createDiv({ cls: 'buba-base-layout' + (host.layout() === l.id ? ' is-active' : '') });
        setIcon(b.createDiv({ cls: 'buba-base-layout-icon' }), l.icon);
        b.createDiv({ text: l.label() });
        b.addEventListener('click', () => {
          host.setLayout(l.id);
          again();
        });
      }
    }, layoutPage);

  const densityPage = (): void =>
    page((el) => {
      popHeader(el, t('listDensity'), main);
      listDensityRows(el, host.listDensity(), (density) => {
        host.setListDensity(density);
        again();
      });
    }, densityPage);

  const pinPage = (): void =>
    page((el) => {
      popHeader(el, t('pinnedColumn'), main);
      listPinRows(
        el,
        pinColumnsOf(aroundTitle(host.shown()).after, (p) => db.schema(p)),
        host.listPin(),
        (p) => db.displayName(p),
        (next) => {
          host.setListPin(next);
          again();
        },
      );
    }, pinPage);

  const openPage = (): void =>
    page((el) => {
      popHeader(el, t('pageOpenIn'), main);
      listOpenRows(el, host.openRowsIn(), (mode) => {
        host.setOpenRowsIn(mode);
        again();
      });
    }, openPage);

  /**
   * Sub-items of the base (E4, C08, C09), as Notion's «Sub-items»: how the table and the list show them, which rows,
   * a line on what that shows; «Turn sub-items off». Saved in base.json at once: every view of the base follows.
   */
  const subitemsPage = (): void =>
    page((el) => {
      popHeader(el, t('subitemsSettings'), main);
      const board = host.layout() === 'board';
      const mode = db.subitemsMode();
      const display = board ? host.boardSubItems() : mode.show;
      const include = board ? (display === 'card' ? 'parents' : host.boardSubItemsInclude()) : mode.include;
      const locked = board ? host.locked() || db.structureLocked() : db.structureLocked();
      const viewName = host.currentViewName();
      const boardChange = (change: () => void) => {
        if (
          host.currentViewName() !== viewName ||
          host.layout() !== 'board' ||
          host.locked() ||
          !db.subitemsField() ||
          db.structureRefused()
        )
          return;
        change();
        again();
      };
      const set = (next: Partial<SubitemsMode>) => {
        if (!db.subitemsField() || db.structureRefused()) return;
        void told(db.setSubitemsMode({ ...db.subitemsMode(), ...next }).then(again), 'sub-items mode');
      };
      el.createDiv({ cls: 'buba-base-pop-hint', text: t(board ? 'subitemsBoardScope' : 'subitemsScope') });
      if (!board) {
        listSubitemSettings(el, db.app, host.layout() === 'table' ? 'table' : 'list', mode, locked, set);
      } else {
        subitemPreview(el, 'board', display);
        subitemChoice(
          el,
          db.app,
          locked,
          t('subShow'),
          host.boardSubItems(),
          (['card', 'flat', 'off'] as const).map((value) => ({ value, label: t(BOARD_SUB_SHOW[value]) })),
          t(
            display === 'card'
              ? 'subBoardCardHint'
              : display === 'off'
                ? 'subShowOffHint'
                : 'subShowFlatHint',
          ),
          (value) => boardChange(() => host.setBoardSubItems(value)),
        );
        if (display !== 'off') {
          subitemPreview(el, 'board', display, include);
          const includes = display === 'card' ? (['parents'] as const) : SUBITEMS_INCLUDE;
          subitemChoice(
            el,
            db.app,
            locked,
            t('subInclude'),
            include,
            includes.map((value) => ({ value, label: t(SUB_INCLUDE[value]) })),
            t(display === 'card' ? 'subBoardCardHint' : SUB_FLAT_INCLUDE_HINT[include]),
            (value) => boardChange(() => host.setBoardSubItemsInclude(value)),
          );
        }
      }
      rule(el);
      menuRow(el, { icon: 'list-tree', label: t('subTurnOff'), disabled: db.structureLocked() }, () => {
        if (!db.subitemsField() || db.structureRefused()) return;
        void told(
          db.setSubitems(false).then((saved) => (saved ? main() : again())),
          'sub-items',
        );
      });
      el.createDiv({ cls: 'buba-base-pop-hint', text: t('subTurnOffHint') });
    }, subitemsPage);

  /** Shown properties in their order (drag to reorder, the eye hides), then the hidden ones (the eye shows). */
  const phoneVisibilityPage = (): void => visibilityPage(true);
  const visibilityPage = (phone = false): void =>
    page(
      (el) => {
        popHeader(
          el,
          t(
            phone
              ? 'phonePropertyVisibility'
              : host.layout() === 'list'
                ? 'desktopPropertyVisibility'
                : 'propertyVisibility',
          ),
          () => backToSetting(phone ? 'phone-visibility' : 'visibility'),
        );
        searchable(t('filterSearchProperty'));
        const shown = phone ? host.phoneShown() : host.shown();
        const write = (order: string[]): void => {
          if (host.locked() || openedView !== host.currentViewName()) return;
          if (phone) host.setPhonePropertyOrder(order);
          else host.setShownOrder(order);
          again();
        };
        if (phone)
          menuRow(el, { icon: 'monitor', label: t('copyDesktopProperties') }, () => write(host.shown()));
        const listed = host.layout() === 'list';
        propertyVisibilityRows(el, {
          shown,
          candidates: listed ? host.listAvailableProps() : sortedProps(db),
          listed,
          phone,
          schema: (p) => db.schema(p),
          labelFor: (p) => db.displayName(p),
          icon: (p) => typeIcon(db, p),
          write: (order, moved) => {
            if (host.locked() || openedView !== host.currentViewName()) return;
            if (moved) focusMovedProp = moved;
            write(order);
          },
          pin: {
            value: host.listPin(),
            write: (prop) => {
              host.setListPin(prop);
              again();
            },
          },
        });
      },
      phone ? phoneVisibilityPage : visibilityPage,
    );

  const canWriteSort = (displayed: readonly SortRule[]): boolean => {
    if (
      canEditSort &&
      (!canEditSort() || host.locked() || openedView !== host.currentViewName() || db.structureRefused())
    )
      return false;
    const current = host.getSort();
    if (
      current.length === displayed.length &&
      current.every(
        (rule, i) => rule.property === displayed[i]?.property && rule.direction === displayed[i].direction,
      )
    )
      return true;
    again();
    return false;
  };

  const sortPage = (): void =>
    page((el) => {
      onSort = true;
      popHeader(el, t('sort'), start === 'sort' ? undefined : () => backToSetting('sort'));
      // No search over the rules, a few at most: the list of properties «Add sort» opens has one (G02 review R3). The
      // page takes the keys itself (R4).
      keyed = true;
      const sorts = host.getSort();
      viewSortRows(el, {
        sorts,
        prop: (s) => fullProp(s.property),
        label: (prop) => db.displayName(prop),
        icon: (prop) => typeIcon(db, prop),
        write: (next) => {
          if (!canWriteSort(sorts)) return;
          host.setSort(next);
          if (!next.length && !host.getSort().length) onSortRemoved?.();
          again();
        },
        add: () =>
          sortByPage(() => {
            focusSortAdd = true;
            sortPage();
          }),
      });
    }, sortPage);

  /** The property a new sort goes by: the base's own, those not sorted by yet. */
  const sortByPage = (back?: () => void): void => {
    const draw = (): void =>
      page((el) => {
        popHeader(el, t('sortBy'), back);
        searchable(t('filterSearchProperty'));
        const sorts = host.getSort();
        for (const p of sortedProps(db).filter((p) => !sorts.some((s) => fullProp(s.property) === p))) {
          menuRow(el, { icon: typeIcon(db, p), label: db.displayName(p) }, () => {
            if (!canWriteSort(sorts)) return;
            host.setSort([...sorts, { property: p, direction: 'ASC' }]);
            later(sortPage);
          });
        }
      }, draw);
    draw();
  };

  /**
   * Grouping of the view, as Notion's «Group» (B6, B8): the property, how its type groups (a date by day, week,
   * month, year or when; a status by option or group; a text whole or by its first letter), the order of the
   * groups (by the value either way, or by hand once dragged — «Reset» goes back), hiding empty ones, and the
   * groups themselves with an eye each and «Hide all» / «Show all». `sub` — a board's sub-groups (its lanes).
   */
  const groupPage = (kind: GroupKind): void => {
    const self = groupSelf[kind];
    const board = host.layout() === 'board';
    page((el) => {
      popHeader(el, kind === 'sub' ? t('subgroups') : t('group'), main);
      searchable(t('search'));
      const prop =
        kind === 'sub'
          ? host.laneProp()
          : board
            ? host.boardProp()
            : host.groupBy()
              ? fullProp(host.groupBy()!)
              : null;
      menuRow(
        el,
        {
          icon: 'rows-3',
          label: kind === 'sub' ? t('subgroupBy') : t('groupBy'),
          value: prop ? db.displayName(prop) : t('none'),
          arrow: true,
        },
        () => propChoice(kind, self),
      );
      if (!prop) return;
      const prefs = host.groupPrefs(prop);
      const type = db.schema(prop).type;
      const setPrefs = (next: GroupPrefs) => {
        host.setGroupPrefs(prop, next);
        again();
      };
      groupMethodRow(el, {
        type,
        prefs: () => host.groupPrefs(prop),
        draw: page,
        back: self,
        write: setPrefs,
      });
      const own = kind === 'group' && !(board && !host.groupBy());
      groupOrderRow(el, {
        prefs,
        descending: own ? host.groupDirection() === 'DESC' : !!prefs.desc,
        draw: page,
        back: self,
        pick: (id) => {
          const now = host.groupPrefs(prop);
          if (id === 'manual')
            host.setGroupPrefs(prop, { ...now, order: host.groupList(prop).map((g) => g.key) });
          else {
            const next = { ...now, order: [] as string[] };
            if (own) host.setGroupBy(prop, id === 'desc' ? 'DESC' : 'ASC');
            else if (id === 'desc') next.desc = true;
            else delete next.desc;
            host.setGroupPrefs(prop, next);
          }
          later(self);
        },
      });
      toggleRow(el, { icon: 'eye-off', label: t('hideEmptyGroups') }, prefs.hideEmpty, (on) =>
        setPrefs({ ...host.groupPrefs(prop), hideEmpty: on }),
      );
      if (!board && kind === 'group')
        toggleRow(el, { icon: 'separator-horizontal', label: t('groupLines') }, host.groupLines(), (on) => {
          host.setGroupLines(on);
          again();
        });
      groupMembersRows(el, host.groupList(prop), () => host.groupPrefs(prop), setPrefs);
    }, self);
  };

  const groupSelf: Record<GroupKind, () => void> = {
    group: () => groupPage('group'),
    sub: () => groupPage('sub'),
  };

  /** Which property a grouping goes by; a board's columns need one, its sub-groups not. */
  const propChoice = (kind: GroupKind, back: () => void): void =>
    page((el) => {
      const board = host.layout() === 'board';
      popHeader(el, kind === 'sub' ? t('subgroupBy') : t('groupBy'), back);
      searchable(t('filterSearchProperty'));
      const cur =
        kind === 'sub'
          ? host.laneProp()
          : board
            ? host.boardProp()
            : host.groupBy()
              ? fullProp(host.groupBy()!)
              : null;
      if (kind === 'sub' || !board)
        menuRow(el, { icon: 'circle-slash', label: t('none'), checked: !cur }, () => {
          if (kind === 'sub') host.setSubGroupBy(null);
          else host.setGroupBy(null);
          later(back);
        });
      const props = board
        ? host.boardProps().filter((p) => kind !== 'sub' || p !== host.boardProp())
        : sortedProps(db).filter((p) => p !== TITLE_PROP);
      for (const p of props)
        menuRow(el, { icon: typeIcon(db, p), label: db.displayName(p), checked: cur === p }, () => {
          if (kind === 'sub') host.setSubGroupBy(p);
          else host.setGroupBy(p);
          later(back);
        });
    });

  /** Board cards: layout, size, page icon, text wrapping, cover, column color. */
  const cardsPage = (): void =>
    page((el) => {
      popHeader(el, t('cards'), main);
      const layoutRow = el.createDiv({ cls: 'buba-base-pop-row buba-base-choice-row' });
      layoutRow.createSpan({ cls: 'buba-base-pop-label', text: t('cardLayout') });
      const layoutOption = (value: CardLayout, label: string, icon: string) => ({
        value,
        label,
        renderIcon: (item: HTMLElement) => {
          setIcon(item, icon);
          setTooltip(item, label);
        },
      });
      const layout = segmented<CardLayout>(
        layoutRow,
        [
          layoutOption('compact', t('cardCompact'), 'rows-3'),
          layoutOption('linear', t('cardHeaderFields'), 'panel-top'),
        ],
        host.cardLayout(),
        (v) => host.setCardLayout(v),
        'mod-icons',
      );
      layout.el.setAttr('aria-label', t('cardLayout'));
      const sizeRow = el.createDiv({ cls: 'buba-base-pop-row buba-base-choice-row' });
      sizeRow.createSpan({ cls: 'buba-base-pop-label', text: t('cardSize') });
      const size = segmented<CardSize>(
        sizeRow,
        [
          { value: 's', label: 'S' },
          { value: 'm', label: 'M' },
          { value: 'l', label: 'L' },
        ],
        host.cardSize(),
        (v) => host.setCardSize(v),
        'mod-short',
      );
      size.el.setAttr('aria-label', t('cardSize'));
      toggleRow(el, { icon: 'file-text', label: t('showPageIcon') }, host.cardIcon(), (on) => {
        host.setCardIcon(on);
        again();
      });
      toggleRow(el, { icon: 'wrap-text', label: t('wrapText') }, host.wrapText(), (on) => {
        host.setWrapText(on);
        again();
      });
      toggleRow(el, { icon: 'palette', label: t('colorColumns') }, host.colorColumns(), (on) => {
        host.setColorColumns(on);
        again();
      });
      toggleRow(el, { icon: 'separator-horizontal', label: t('laneLines') }, host.laneLines(), (on) => {
        host.setLaneLines(on);
        again();
      });
      const cover = host.cover();
      menuRow(
        el,
        {
          icon: 'image',
          label: t('cardCover'),
          value: cover ? db.displayName(cover) : t('none'),
          arrow: true,
        },
        coverPage,
      );
    }, cardsPage);

  const coverPage = (): void =>
    page((el) => {
      popHeader(el, t('cardCover'), cardsPage);
      const cur = host.cover();
      menuRow(el, { icon: 'circle-slash', label: t('none'), checked: !cur }, () => {
        host.setCover(null);
        again();
      });
      for (const p of sortedProps(db).filter((p) => db.schema(p).type === 'files')) {
        menuRow(el, { icon: 'paperclip', label: db.displayName(p), checked: cur === p }, () => {
          host.setCover(p);
          again();
        });
      }
    }, coverPage);

  const backToField = (prop: string) => {
    propsPage();
    focusListedField(pop.el, prop);
  };

  const showField = (prop: string, focusName = false) => {
    if (pop.isClosed || !currentFieldView()) return close();
    const present = prepareSettingsPage(pop.el, true);
    drawn = undefined;
    current = null;
    pop.el.scrollTop = 0;
    fieldPage(host, pop.el, prop, backToField, close, () => pop.place(anchor, true), focusName);
    present();
  };

  const propsPage = (): void =>
    page((el) => {
      popHeader(el, t('editProperties'), () => backToSetting('properties'));
      // Native metadata has view settings too, once the owner has included its column.
      const fileProps = [...host.shown(), ...db.view.getOrder()].filter((p) => p.startsWith('file.'));
      for (const p of [...sortedProps(db), ...new Set(fileProps)]) {
        menuRow(el, { icon: typeIcon(db, p), label: db.displayName(p), arrow: true }, () =>
          showField(p),
        ).dataset.prop = p;
      }
      // The name and the type first, as «+» in a table's header: every type, «Created» and «Last edited» too (G22).
      // A page of this panel, not a window of its own: it stays where the panel stands, «←» goes back to the list,
      //                                                                                             
      menuRow(el, { icon: 'plus', label: t('newProperty') }, newPropPage);
    }, propsPage);

  const newPropPage = (): void =>
    page((el) => {
      newPropertyPage(db, el, {
        back: propsPage,
        close,
        made: (prop) => () => showField(prop, true),
      });
    }, newPropPage);

  // Nothing sorted yet: the toolbar's Sort opens the list of properties to pick, as Notion's.
  if (start && !host.locked()) {
    if (start === 'sort') (host.getSort().length ? sortPage : sortByPage)();
    else propsPage();
  } else main();
  return pop;
}

function focusListedField(el: HTMLElement, prop: string): void {
  const row = [...el.querySelectorAll<HTMLElement>('.buba-base-pop-row')].find(
    (item) => item.dataset.prop === prop,
  );
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'nearest' });
}

/** What the settings of one field need from where they are opened: a view, or a row page (no view actions). */
export type FieldHost = Pick<
  MenuHost,
  | 'db'
  | 'locked'
  | 'layout'
  | 'boardProps'
  | 'setCover'
  | 'setGroupBy'
  | 'setSortProperty'
  | 'openFilter'
  | 'editFieldLater'
  | 'shown'
  | 'frozenColumns'
  | 'setFrozenColumns'
  | 'fitsFrozen'
  | 'listPin'
  | 'setListPin'
  | 'relationCountProps'
  | 'setRelationCount'
> &
  Partial<Pick<MenuHost, 'setShownOrder' | 'setPhonePropertyOrder' | 'phoneShown'>>;

/** Bind the actions (including redraws and subpages) to the view that opened the editor. */
function fieldViewContext(host: FieldHost | Pick<FieldHost, 'db'>): () => boolean {
  const access = host.db.view;
  const scope = access?.valuePickerScope?.();
  return () =>
    !access?.gone?.() &&
    scope === access?.valuePickerScope?.() &&
    (!('locked' in host) || !access?.fieldHost || access.fieldHost() === host);
}

/** Settings of one field, in place of the panel's content. */
export function fieldPage(
  host: FieldHost | Pick<FieldHost, 'db'>,
  el: HTMLElement,
  prop: string,
  back: ((prop: string) => void) | undefined,
  close: () => void,
  replace: () => void,
  focusName = false,
  current = fieldViewContext(host),
): void {
  const db = host.db;
  if (!current()) return close();
  const view = 'locked' in host ? host : undefined;
  const draw = (field = prop, transition = false) => {
    const present = prepareSettingsPage(el, transition);
    const top = transition ? 0 : el.scrollTop;
    fieldPage(host, el, field, back, close, replace, false, current);
    el.scrollTop = top;
    present();
  };
  const backToProperty = () => draw(prop, true);
  const enterPage = () => {
    const present = prepareSettingsPage(el, true);
    el.empty();
    el.scrollTop = 0;
    return () => {
      replace();
      present();
    };
  };
  const again = () => {
    const page = el.firstElementChild;
    window.setTimeout(() => {
      if (el.isConnected && !el.inert && page === el.firstElementChild) draw(prop, page !== header);
    }, 60);
  };
  const panel = el.closest<HTMLElement>('.buba-base-pop') ?? el;
  panel.removeClass('buba-base-format-page');
  el.empty();
  const header = popHeader(el, t('property'), back && (() => (current() ? back(prop) : close())));
  // Naming an empty property changes its key while its menu stays mounted.
  // Keep this editor's snapshot in sync without modifying the stored schema.
  const s = { ...db.schema(prop) };
  const sameField = () => current() && db.schema(prop).id === s.id && db.schema(prop).type === s.type;
  const nav: FieldNav = {
    db,
    el,
    get prop() {
      return prop;
    },
    back: backToProperty,
    close,
    replace,
    again,
  };
  // A locked base: the field is shown, not changed; sorting and grouping are the view's (audit item 14).
  if (db.structureLocked()) {
    const row = el.createDiv({ cls: 'buba-base-field-name' });
    propIcon(row.createSpan({ cls: 'buba-base-pop-icon buba-base-field-icon' }), db, prop);
    row.createEl('input', { cls: 'buba-base-picker-input', value: db.displayName(prop) }).disabled = true;
    if (s.type === 'rollup') rollupRows(nav, s);
    else {
      const note = el.createDiv({ cls: 'buba-base-pop-hint buba-base-locked-hint' });
      setIcon(note.createSpan(), 'lock');
      note.createSpan({ text: db.lockedNotice() });
    }
    el.createDiv({ cls: 'buba-base-pop-sep' });
    if (view && !view.locked()) viewActions(view);
    replace();
    return;
  }
  const nameRow = el.createDiv({ cls: 'buba-base-field-name' });
  const iconBtn = nameRow.createSpan({
    cls: 'buba-base-pop-icon buba-base-field-icon',
    attr: { 'aria-label': t('icon') },
  });
  propIcon(iconBtn, db, prop);
  iconBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openIconPicker(db.app, iconBtn, s.icon, (v) => {
      db.saveSchema(prop, { ...db.schema(prop), icon: v ?? undefined });
      again();
    });
  });
  const name = nameRow.createEl('input', { cls: 'buba-base-picker-input', value: db.displayName(prop) });
  if (focusName)
    window.setTimeout(() => {
      name.focus();
      name.select();
    }, 40);
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') name.blur();
  });
  /** «Property in notes: …» at the end of the page; a rename here writes a new key, and the hint shows it at once. */
  let keyHint: HTMLElement | null = null;
  name.addEventListener('change', () => {
    if (!sameField() || db.structureRefused()) return close();
    prop = db.renameProp(prop, name.value);
    s.prop = prop;
    keyHint?.setText(t('propertyKey', { key: propName(prop) }));
  });

  const isNote = prop.startsWith('note.') && prop !== TITLE_PROP;
  const milestone = milestoneField(s);
  // The other side of a two-way relation keeps its type: it is turned off from its own side.
  // A stamp (G22) keeps its type: the row says so, and the other types do not offer it.
  //                                                                                                
  const roleBars = isNote ? roleTypeRefusal(db.store.base(db.baseId), s) : null;
  if (milestone)
    menuRow(
      el,
      { icon: 'diamond', label: t('type'), value: tm('milestone') },
      () => new Notice(tm('typeFixed')),
    );
  else if (isNote && (isStampType(s.type) || menuType(s) === 'mark' || s.type === 'uid' || roleBars))
    menuRow(
      el,
      { icon: 'shapes', label: t('type'), value: menuTypeLabel(menuType(s)) },
      () => new Notice(roleBars ?? (s.type === 'uid' ? tr('uidTypeFixed') : ts('stampTypeFixed'))),
    );
  else if (isNote && !s.reverseOf) {
    menuRow(el, { icon: 'shapes', label: t('type'), value: menuTypeLabel(menuType(s)), arrow: true }, () => {
      const present = enterPage();
      const head = popHeader(el, t('fieldType'), backToProperty);
      // «Mark» is made as a new field only: a property's values never become the files' marks.
      // «Mark» and «ID» are made as new fields only: a property's values never become marks or numbers.
      for (const type of MENU_TYPE_GROUPS.flatMap((g) => g.types).filter(
        (each) => each !== 'mark' && each !== 'uid',
      )) {
        const group = MENU_TYPE_GROUPS.find((g) => g.types[0] === type);
        if (group) el.createDiv({ cls: 'buba-base-pop-section', text: t(group.key) });
        const label = menuTypeLabel(type);
        menuRow(el, { icon: menuTypeIcon(type), label, checked: menuType(s) === type }, () => {
          if (menuType(db.schema(prop)) === type || db.structureRefused()) return again();
          // «Created», «Last edited» (G22): made in place of a property that holds nothing yet.
          if (isStampType(type)) {
            void stampInstead(db, prop, type).then((made) => {
              if (!el.contains(head)) return;
              if (!made) return again();
              prop = made;
              draw(made, true);
            });
            return;
          }
          // The values follow as a mass edit (src/bases/mass-edit.ts): converted as Notion converts them, in
          // portions with progress and «Undo»; values met become options of a select, people of «People».
          void retype(db, prop, type).then(() => {
            if (!el.contains(head)) return;
            // A relation without a base is useless: ask at once which base.
            if (type === 'relation' && !db.schema(prop).target) targetPage();
            else again();
          });
        });
      }
      present();
    });
  }
  function targetPage(): void {
    const present = enterPage();
    const head = popHeader(el, t('relatedBase'), backToProperty);
    // Each base with its own icon, where it sits and a search (E1, C83).
    renderBaseList(el, baseItems(db.store), {
      checked: db.schema(prop).target,
      onPick: (b) => {
        const cur = db.schema(prop);
        if (cur.target === b.id || db.structureRefused()) return again();
        const reverse = db.reverseOf(cur);
        if (reverse && db.structureRefused(reverse.baseId)) return again();
        // The other side lived in the old base: it goes with the old target.
        void told(
          db.setTwoWay(prop, false).then(() => {
            const next = { ...db.schema(prop), target: b.id };
            delete next.pickerProps;
            delete next.pickerFilter;
            delete next.pickerGroup;
            delete next.pickerSort;
            delete next.pickerDescending;
            db.saveSchema(prop, next);
            if (el.contains(head)) again();
          }),
          'relation target',
        );
      },
    });
    present();
  }
  if (s.type === 'relation' && !s.reverseOf && !milestone)
    menuRow(
      el,
      {
        icon: 'database',
        label: t('relatedTo'),
        value: s.target ? db.store.baseName(s.target) : t('notChosen'),
        arrow: true,
      },
      targetPage,
    );
  if (s.type === 'relation') relationPresentation(nav, s);
  if (s.type === 'relation' && !milestone) relationRows(nav, s);
  if (s.type === 'status') statusRows(nav, s);
  if (s.type === 'priority') labelToggle(nav, s);
  if (s.type === 'uid') {
    const row = el.createEl('label', { cls: 'buba-base-field-name' });
    row.createSpan({ text: tr('roleLetters') });
    const input = row.createEl('input', {
      cls: 'buba-base-picker-input',
      value: s.prefix ?? '',
      attr: { maxlength: '7', spellcheck: 'false' },
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) input.blur();
    });
    async function savePrefix() {
      const field = db.schema(prop);
      const letters = input.value.trim().toUpperCase();
      input.value = field.prefix ?? '';
      if (db.structureRefused() || field.type !== 'uid' || letters === field.prefix) return;
      const problem = prefixProblem(letters, vaultPrefixes(db.store), field);
      if (problem) return void new Notice(problem);
      input.disabled = true;
      try {
        await setLetters(db.store, db.baseId, letters);
        input.value = letters;
      } catch (error) {
        new Notice(errorText(error));
      } finally {
        input.disabled = false;
      }
    }
    input.addEventListener('change', () => void savePrefix());
  }
  // What a new row gets (audit item 6); a status has its own, among its groups.
  if (isNote && s.type !== 'status' && !milestone) defaultRow(nav, s);
  if (s.people && (s.type === 'select' || s.type === 'multi')) peopleLimit(nav, s);
  // «Labels» (D-5): a multi-select's options gathered in groups, «only one of the group».
  if (s.type === 'multi' && !s.people) optionSetsRow(nav, s);
  if (s.type === 'rollup') rollupRows(nav, s);
  // A percent of a status group leaves cancelled rows out (core/bases/rollup.ts, G23): said where there are any.
  if (s.type === 'rollup' && s.rollup?.fn === 'percentGroup' && countsCancelled(db, s.rollup))
    el.createDiv({ cls: 'buba-base-pop-hint', text: tc('rollupCancelledHint') });
  if (s.type === 'number' || s.type === 'formula') {
    const current = s.format ?? 'plain';
    menuRow(el, { icon: 'hash', label: t('numberFormat'), value: formatLabel(current), arrow: true }, () => {
      const present = enterPage();
      //                                                                                       
      panel.addClass('buba-base-format-page');
      popHeader(el, t('numberFormat'), backToProperty);
      //                                                                                
      for (const x of NUMBER_FORMATS) {
        if (x === NUMBER_FORMATS[2])
          el.createDiv({ cls: 'buba-base-pop-section', text: t('formatCurrencies') });
        const row = menuRow(el, { label: formatLabel(x), checked: current === x }, () => {
          db.saveSchema(prop, { ...db.schema(prop), format: x });
          again();
        });
        // The sign and the code stand right after the name, 8 from it; only the tick is at the right edge.
        const tail = formatTail(x);
        if (tail) {
          row.addClass('mod-tail');
          row
            .querySelector('.buba-base-pop-label')
            ?.after(createSpan({ cls: 'buba-base-pop-tail', text: tail }));
        }
      }
      present();
    });
    //                                                                                        
    const digits = s.decimals;
    const digitsLabel = (d: number | undefined) => (d === undefined ? t('decimalsAsTyped') : String(d));
    menuRow(el, { icon: 'decimal', label: t('decimals'), value: digitsLabel(digits), arrow: true }, () => {
      const present = enterPage();
      panel.addClass('buba-base-format-page');
      popHeader(el, t('decimals'), backToProperty);
      for (const d of [undefined, 0, 1, 2, 3, 4]) {
        menuRow(
          el,
          {
            label: digitsLabel(d),
            value: formatNumber(1234.5678, s.format, undefined, d),
            checked: digits === d,
          },
          () => {
            const next: FieldSchema = { ...db.schema(prop) };
            if (d === undefined) delete next.decimals;
            else next.decimals = d;
            db.saveSchema(prop, next);
            again();
          },
        );
      }
      present();
    });
  }
  if (isDateLike(s.type)) {
    // Only the display changes: the stored date stays `YYYY-MM-DD[THH:MM]` (core/bases/dates.ts).
    const choose = <K extends 'dateFormat' | 'timeFormat'>(
      key: K,
      title: string,
      icon: string,
      values: readonly NonNullable<FieldSchema[K]>[],
      label: (v: NonNullable<FieldSchema[K]>) => string,
    ): void => {
      const current = (s[key] ?? 'default') as NonNullable<FieldSchema[K]>;
      menuRow(el, { icon, label: title, value: label(current), arrow: true }, () => {
        const present = enterPage();
        popHeader(el, title, backToProperty);
        // The sample is tomorrow at 14:30: every style shows something, relative ones a word.
        const d = new Date(Date.now() + 86_400_000);
        const sample = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T14:30`;
        for (const x of values) {
          const shown = showDate({ ...db.schema(prop), [key]: x }, sample);
          menuRow(el, { label: label(x), value: shown, checked: current === x }, () => {
            const next: FieldSchema = { ...db.schema(prop) };
            if (x === 'default') delete next[key];
            else next[key] = x;
            db.saveSchema(prop, next);
            again();
          });
        }
        present();
      });
    };
    choose('dateFormat', t('dateFormatLabel'), 'calendar', DATE_STYLES, dateStyleLabel);
    choose('timeFormat', t('timeFormatLabel'), 'clock', TIME_STYLES, timeStyleLabel);
    if (s.type === 'date') {
      const enabled = s.highlightNearDates !== false;
      const row = toggleRow(el, { icon: 'palette', label: t('highlightNearDates') }, enabled, (on) => {
        const next = { ...db.schema(prop) };
        if (on) delete next.highlightNearDates;
        else next.highlightNearDates = false;
        db.saveSchema(prop, next);
        again();
      });
      row.setAttrs({ role: 'switch', 'aria-checked': String(enabled) });
      row.querySelector('input')?.setAttrs({ tabindex: '-1', 'aria-hidden': 'true' });
    }
  }
  if (isStampType(s.type)) el.createDiv({ cls: 'buba-base-pop-hint', text: ts('stampHint') });
  if (s.people && (s.type === 'select' || s.type === 'multi')) peopleDirectory(nav);
  else if (s.type === 'select' || s.type === 'multi') {
    el.createDiv({ cls: 'buba-base-pop-section', text: t('options') });
    const list = el.createDiv({ cls: 'buba-base-field-options' });
    optionRuns(
      list,
      db,
      s,
      s.options ?? [],
      true,
      (box, o) => {
        const row = box.createDiv({ cls: 'buba-base-picker-row buba-base-option-control' });
        optionGrip(row);
        optionLabel(row, s, o.name, o.color);
        optionActions(row, o.name, (button) => openOptionEditor(db, button, prop, o, again));
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          row.querySelector<HTMLElement>('.buba-base-menu-action')?.click();
        });
      },
      again,
    );
    if (!isMarkField(s)) {
      const add = optionNameInput(list, 'label');
      // After an option is added the menu re-renders: the cursor goes back to the field to type the next one.
      if (refocusAddOption) {
        refocusAddOption = false;
        window.setTimeout(() => add.focus(), 30);
      }
      add.addEventListener('keydown', (e) => {
        const value = add.value.trim();
        if (e.key !== 'Enter' || e.isComposing || !value || !sameField()) return;
        if (!addOption(db, prop, value)) return;
        refocusAddOption = true;
        again();
      });
    }
  }
  el.createDiv({ cls: 'buba-base-pop-sep' });
  // View settings from a field: not while the view is locked.
  if (view && !view.locked()) viewActions(view);
  function finishViewAction(action: () => void): void {
    if (!header.isConnected || !el.contains(header)) return;
    close();
    if (sameField() && view && !view.locked()) action();
  }
  function viewActions(host: FieldHost): void {
    if (
      s.type === 'relation' &&
      host.relationCountProps &&
      host.setRelationCount &&
      ['list', 'table'].includes(host.layout())
    ) {
      relationViewPresentation(nav, host.relationCountProps().includes(prop), (on) => {
        if (!sameField() || host.locked()) return close();
        host.setRelationCount!(prop, on);
        again();
      });
    }
    // «Filter» first, as in Notion's column menu (audit 31.10): the view's filter with a rule for this property.
    menuRow(el, { icon: 'list-filter', label: t('filter') }, () => {
      finishViewAction(() => host.openFilter(undefined, prop));
    });
    menuRow(el, { icon: 'arrow-up', label: t('sortAsc') }, () => {
      finishViewAction(() => host.setSortProperty(prop, 'ASC'));
    });
    menuRow(el, { icon: 'arrow-down', label: t('sortDesc') }, () => {
      finishViewAction(() => host.setSortProperty(prop, 'DESC'));
    });
    if (prop !== TITLE_PROP && (host.layout() !== 'board' || host.boardProps().includes(prop)))
      menuRow(el, { icon: 'rows-3', label: t('groupByField') }, () => {
        finishViewAction(() => host.setGroupBy(prop));
      });
    if (s.type === 'files' && host.layout() === 'board')
      menuRow(el, { icon: 'image', label: t('makeCover') }, () => {
        finishViewAction(() => host.setCover(prop));
      });
    // «Freeze up to column», as Notion's: the columns up to this one stay at the left edge while the table scrolls
    // sideways — offered where they fit, not on a phone's narrow table; on the last of them, «Unfreeze columns»
    // (audit 31.10).
    const at = host.layout() === 'table' ? host.shown().indexOf(prop) : -1;
    const last = at >= 0 && host.frozenColumns() === at + 1;
    if (at >= 0 && (last || host.fitsFrozen(at + 1))) {
      menuRow(
        el,
        { icon: last ? 'pin-off' : 'pin', label: t(last ? 'unfreezeColumns' : 'freezeUpTo') },
        () => {
          finishViewAction(() => host.setFrozenColumns(last ? 0 : at + 1));
        },
      ).addClass('is-pin-command');
    }
    //                                                                                                 
    const cols =
      host.layout() === 'list' && !Platform.isPhone
        ? pinColumnsOf(aroundTitle(host.shown()).after, (p) => db.schema(p))
        : [];
    if (cols.some((c) => c.prop === prop)) {
      const pin = host.listPin();
      const pinned =
        pin === false ? null : pin !== null && cols.some((c) => c.prop === pin) ? pin : autoPin(cols);
      const on = pinned === prop;
      menuRow(el, { icon: on ? 'pin-off' : 'pin', label: t(on ? 'unpinColumn' : 'pinColumn') }, () => {
        finishViewAction(() => host.setListPin(on ? false : prop));
      });
    }
    if (prop !== TITLE_PROP)
      menuRow(el, { icon: 'eye-off', label: t('hideInView') }, () => {
        finishViewAction(() => {
          const without = (order: string[]) => order.filter((x) => fullProp(x) !== prop);
          if (host.layout() === 'list' && Platform.isPhone && host.setPhonePropertyOrder && host.phoneShown)
            host.setPhonePropertyOrder(without(host.phoneShown()));
          else if (host.setShownOrder) host.setShownOrder(without(host.shown()));
          else {
            const device = db.view.deviceOrder ?? db.view;
            device.setOrder(without(device.getOrder()));
          }
        });
      });
  }
  // The end of Notion's column menu (audit 31.10): «Insert left», «Insert right» — a column of a table — and
  // «Duplicate property», wherever the property's menu opens.
  const insert = view && !view.locked() && view.layout() === 'table' && !db.structureLocked();
  const duplicate = !milestone && canDuplicateProperty(db, prop);
  if (insert || duplicate) rule(el);
  if (insert) {
    menuRow(el, { icon: 'arrow-left-to-line', label: t('insertLeft') }, () => {
      finishViewAction(() => insertBeside(view, prop, 'left'));
    });
    menuRow(el, { icon: 'arrow-right-to-line', label: t('insertRight') }, () => {
      finishViewAction(() => insertBeside(view, prop, 'right'));
    });
  }
  if (duplicate)
    menuRow(el, { icon: 'copy', label: t('duplicateProperty') }, () => {
      close();
      if (sameField()) void duplicateProperty(db, prop);
    });
  // «Delete property» with a confirmation that it is for good (C8, D7).
  if (canDeleteProperty(db, prop))
    menuRow(el, { icon: 'trash-2', label: t('deleteProperty'), danger: true }, () => {
      close();
      if (sameField()) askDeleteProperty(db, prop);
    });
  if (isNote)
    keyHint = el.createDiv({ cls: 'buba-base-pop-hint', text: t('propertyKey', { key: propName(prop) }) });
  replace();
}

/** Whether the status a percent rollup reads has a cancelled option, which the percent leaves out. */
function countsCancelled(db: Db, cfg: RollupConfig): boolean {
  const target = db.relatedBase(db.schema(cfg.relation));
  if (!target) return false;
  return !!db
    .other(target)
    .schema(cfg.prop)
    .options?.some((o) => o.kind === 'cancelled');
}

/** «Insert left / right» of a column: a new text property beside it, its settings open with the name selected. */
function insertBeside(host: FieldHost, prop: string, side: 'left' | 'right'): void {
  const db = host.db;
  const made = db.createProp();
  if (!made) return;
  const order = db.view.getOrder().filter((p) => fullProp(p) !== made);
  const at = order.findIndex((p) => fullProp(p) === prop);
  order.splice(at < 0 ? order.length : side === 'left' ? at : at + 1, 0, made);
  db.view.setOrder(order);
  host.editFieldLater(made);
}

/** A click on a column header. */
export function openFieldMenu(host: MenuHost, anchor: HTMLElement, prop: string, focusName = false): void {
  const pop = new Popover(host.db.app, anchor, 'buba-base-menu buba-base-settings', 280);
  //                                                                                                      
  fieldPage(
    host,
    pop.el,
    prop,
    (field) => {
      openViewSettings(host, anchor, 'fields', pop);
      focusListedField(pop.el, field);
    },
    () => pop.close(),
    () => pop.place(anchor, true),
    focusName,
  );
}

// ---------- sub-items (E4) ----------

const BOARD_SUB_SHOW = {
  card: 'boardSubItemsCard',
  flat: 'boardSubItemsFlat',
  off: 'boardSubItemsOff',
} as const;
const SUB_FLAT_INCLUDE_HINT = {
  parents: 'subFlatParentsHint',
  all: 'subFlatAllHint',
  subs: 'subFlatSubsHint',
} as const;

/** The same family shown in the selected display, then as the inclusion filter would return it. */
function subitemPreview(
  el: HTMLElement,
  layout: Layout,
  display: SubitemsShow | 'card',
  include?: SubitemsInclude,
): void {
  const preview = el.createDiv({
    cls: `buba-base-sub-preview mod-${layout}`,
    attr: { 'aria-hidden': 'true' },
  });
  const row = (parent: HTMLElement, title: string, icon: string, indent = false) => {
    const box = parent.createDiv({ cls: 'buba-base-sub-example' + (indent ? ' is-child' : '') });
    setIcon(box.createSpan({ cls: 'buba-base-sub-glyph' }), icon);
    box.createSpan({ text: title });
    return box;
  };
  if (layout === 'board') {
    preview.inert = true;
    const parent = include !== 'subs' ? row(preview, t('parentItem'), 'file') : null;
    if (display === 'card' && parent) {
      renderChildLinks(parent, 2, (index) => ({ title: t('subExampleChild', { n: index + 1 }) }));
      return;
    }
    if (display === 'flat' && parent) {
      childCountButton(parent.createDiv({ cls: 'buba-base-sub-example-inside' }), 2);
      if (include === 'parents') return;
    }
    for (const n of [1, 2]) {
      const child = row(preview, t('subExampleChild', { n }), 'file');
      if (display === 'flat') {
        const parentLink = child.createDiv({
          cls: 'buba-base-sub-example-inside buba-base-sub-example-hint',
        });
        setIcon(parentLink.createSpan({ cls: 'buba-base-sub-glyph' }), 'corner-left-up');
        parentLink.createSpan({ text: t('parentItem') });
        child.prepend(parentLink);
      }
    }
    return;
  }
  const nested = display === 'nested';
  const withParent = nested || include !== 'subs';
  const parent = withParent ? row(preview, t('parentItem'), nested ? 'chevron-down' : 'file') : null;
  if (display === 'flat' && include === 'parents') {
    parent?.createSpan({ cls: 'buba-base-sub-example-hint', text: '↳ 2' });
    return;
  }
  if (nested && (include === 'all' || include === 'subs')) parent?.addClass('is-context');
  for (const n of [1, 2]) {
    const child = row(preview, t('subExampleChild', { n }), nested ? 'corner-down-right' : 'file', nested);
    if (nested && include === 'parents') child.addClass('is-context');
  }
  if (display === 'nested' && include === 'all') row(preview, t('parentItem') + ' 2', 'file');
}

const SUB_SHOW = { nested: 'subShowNested', flat: 'subShowFlat', off: 'subShowOff' } as const;
const SUB_SHOW_HINT = {
  nested: 'subShowNestedHint',
  flat: 'subShowFlatHint',
  off: 'subShowOffHint',
} as const;
const SUB_INCLUDE = { parents: 'subIncParents', all: 'subIncAll', subs: 'subIncSubs' } as const;
const SUB_INCLUDE_HINT = {
  parents: 'subIncParentsHint',
  all: 'subIncAllHint',
  subs: 'subIncSubsHint',
} as const;

export const subShowLabel = (show: SubitemsShow): string => t(SUB_SHOW[show]);

export function subitemChoice<T extends string>(
  el: HTMLElement,
  app: Db['app'],
  locked: boolean,
  label: string,
  value: T,
  items: readonly { value: T; label: string }[],
  hint: string,
  onPick: (value: T) => void,
): void {
  const row = el.createDiv({ cls: 'buba-base-pop-row buba-base-choice-row buba-base-subitems-choice' });
  row.createSpan({ cls: 'buba-base-pop-label', text: label });
  dropdown(app, row, { label, value, items, onPick, disabled: locked || items.length === 1 });
  showTruncatedMenuText(row, '.buba-base-pop-label');
  el.createDiv({ cls: 'buba-base-pop-hint', text: hint });
}

export function listSubitemSettings(
  el: HTMLElement,
  app: Db['app'],
  layout: 'table' | 'list',
  mode: SubitemsMode,
  locked: boolean,
  pick: (patch: Partial<SubitemsMode>) => void,
): void {
  subitemPreview(el, layout, mode.show);
  subitemChoice(
    el,
    app,
    locked,
    t('subShow'),
    mode.show,
    SUBITEMS_SHOW.map((value) => ({ value, label: subShowLabel(value) })),
    t(SUB_SHOW_HINT[mode.show]),
    (show) => pick({ show }),
  );
  if (mode.show === 'off') return;
  subitemPreview(el, layout, mode.show, mode.include);
  subitemChoice(
    el,
    app,
    locked,
    t('subInclude'),
    mode.include,
    SUBITEMS_INCLUDE.map((value) => ({ value, label: t(SUB_INCLUDE[value]) })),
    t(mode.show === 'flat' ? SUB_FLAT_INCLUDE_HINT[mode.include] : SUB_INCLUDE_HINT[mode.include]),
    (include) => pick({ include }),
  );
}
