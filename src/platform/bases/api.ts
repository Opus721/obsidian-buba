//                                                                                                        
// controller, the view config and the query result. Documented members are used as typed; the few
// undocumented ones the prototype proved necessary (view tabs, the toolbar, property display names, the
// in-memory `.base` save) are read through the narrow `…Internals` shapes below, each with a fallback, so a
// change in Obsidian breaks one file and degrades to the documented behaviour instead of throwing.
import { t } from '../../core/i18n/dict/bases.ts';
import {
  BasesView,
  parseYaml,
  type App,
  type BasesEntry,
  type BasesEntryGroup,
  type BasesPropertyId,
  type BasesQueryResult,
  type BasesSortConfig,
  type Events,
  type Plugin,
  type QueryController,
  type TFile,
  type WorkspaceLeaf,
} from 'obsidian';
import { safeCell } from '../../core/bases/export-cells.ts';
import { sameValue } from '../../core/bases/backup.ts';
import type { ViewAt } from '../../core/bases/view-list.ts';
import { baseRefusalAt } from './read-only.ts';
import type { DropView } from './drop-view-sort.ts';
import { RowFormatLatches } from './row-format.ts';

/** Property configuration in the `properties` section of a `.base` file, as Bases keeps it in memory. */
interface PropertyConfigInternals {
  displayName?: string;
}

interface QueryInternals {
  file?: TFile | null;
  filters?: { serialize?(): unknown };
  properties?: Record<string, PropertyConfigInternals | undefined>;
  views?: ConfigInternals[];
  getPropertyConfig?(prop: string): PropertyConfigInternals | undefined;
  getViewConfig?(name: string): unknown;
  toString(): string;
  clone?(): QueryInternals;
  saveFn?: (query: QueryInternals) => void;
  save?(): void;
}

interface ControllerInternals {
  app?: App;
  viewHeaderEl?: HTMLElement;
  viewName?: string;
  events?: Pick<Events, 'on' | 'offref'>;
  /** The note the base is shown for: Bases' `this` (the embedding note, or the `.base` itself). */
  currentFile?: TFile | null;
  query?: QueryInternals;
  setQuery?(query: QueryInternals): void;
  getQueryViewNames?(): string[];
  selectView?(name: string): void;
  /** Bases' recompute of the view's data (filter, sort, properties, groups), debounced 50 ms; then `onDataUpdated`. */
  requestNotifyView?: NotifyRequest;
  /** The recompute itself, at once: builds the view's `data` (sorted, cut to the view's limit) and reports it. */
  notifyView?(): void;
  /** The view Bases shows now. */
  view?: unknown;
  /** The toolbar's search: its text narrows the rows of whatever the controller shows next (S2-2). */
  getSearchQuery?(): string | null;
  updateSearchQuery?(query?: string | null): void;
  searchMenu?: SearchMenuInternals;
  resultsMenu?: {
    view?: BasesView;
    viewConfig?: unknown;
    resultCount?: number;
    toolbarItem?: { enabled?: boolean };
  };
  /** Where the search was last opened: the module's mark on the controller. */
  bubaSearchAt?: string;
}

/** Bases' search bar of a controller (1.14): `close()` hides it and clears the search. */
interface SearchMenuInternals {
  _isOpen?: boolean;
  inputEl?: HTMLInputElement;
  searchBarEl?: HTMLElement;
  close?(): void;
  /** The module's listeners are on it. */
  bubaScoped?: boolean;
}

type NotifyRequest = ((...args: unknown[]) => unknown) & { cancel?(): unknown; run?(): unknown };

interface ConfigInternals {
  name?: unknown;
  type?: unknown;
  order?: unknown;
  get?(key: string): unknown;
  set?(key: string, value: unknown): void;
  getLimit?(): number;
  setLimit?(limit: number): void;
  groupBy?: { property?: string; direction?: string } | null;
  sort?: BasesSortConfig[];
  filters?: { serialize?(): unknown };
  setOrder?(order: string[]): void;
  setGroupBy?(group: { property: string; direction: 'ASC' | 'DESC' } | null): void;
  setSortProperty?(prop: string, direction: 'ASC' | 'DESC'): void;
  getSummaryKey?(prop: string): string | null;
  setSummaryKey?(prop: string, key: string | null): void;
}

type FilterScope = 'base' | 'view';

export interface ViewFilterState {
  filters: unknown;
  own: unknown;
  any: boolean;
}

interface OpenBaseEditor {
  file?: TFile | null;
  controller?: ControllerInternals;
  lastSavedData?: string;
  data?: string;
  savePromise?: Promise<void> | null;
  saving?: boolean;
  saveAgain?: boolean;
  save?(): Promise<void>;
  getViewData?(): string;
  setViewData?(data: string, clear: boolean): void;
}

function filterState(query: QueryInternals, config: ConfigInternals, scope: FilterScope): ViewFilterState {
  return {
    filters: (scope === 'base' ? query : config).filters?.serialize?.() ?? null,
    own: scope === 'view' ? (config.get?.('bubaFilter') ?? null) : null,
    any: scope === 'view' && config.get?.('bubaFilterAny') === true,
  };
}

function replaceNativeFilter(
  query: QueryInternals,
  config: ConfigInternals,
  filters: unknown,
  scope: FilterScope,
): boolean {
  const Query = query.constructor as { parse?(data: unknown): QueryInternals };
  if (typeof Query.parse !== 'function') return false;
  const parsed =
    filters == null
      ? undefined
      : scope === 'base'
        ? Query.parse({ filters, views: [{ type: 'table', name: 'filter' }] }).filters
        : Query.parse({ views: [{ type: 'table', name: 'filter', filters }] }).views?.[0]?.filters;
  if (filters != null && !parsed) return false;
  const holder = scope === 'base' ? query : config;
  const previous = holder.filters;
  holder.filters = parsed;
  if (sameValue(holder.filters?.serialize?.() ?? null, filters ?? null)) return true;
  holder.filters = previous;
  return false;
}

/** Text of a Bases value: `toString()` of the value, empty for none, null and errors. */
export function valueText(value: unknown): string {
  if (value === null || value === undefined) return '';
  try {
    const text = (value as { toString(): string }).toString();
    return text === 'null' ? '' : text;
  } catch {
    return '';
  }
}

/** A view's scroll place, kept in the tab's history (`BasesHostView.getEphemeralState`). */
export interface ScrollPlace {
  top: number;
  left: number;
}

/** One row of the query result: the note file and its value of a property (formula, file property). */
export interface Entry {
  file: TFile;
  text(prop: string): string;
}

const entryOf = (entry: BasesEntry): Entry => ({
  file: entry.file,
  text: (prop) => {
    try {
      return valueText(entry.getValue(prop as BasesPropertyId));
    } catch {
      return '';
    }
  },
});

export interface Group {
  /** Group key as text, `''` for the group of rows without a value. */
  key: string;
  hasKey: boolean;
  entries: Entry[];
}

export interface BaseResultsAction {
  name?: string;
  getName?(): string;
  icon?: string;
  destructive?: boolean;
  callback(): void | Promise<void>;
}

export interface BaseResults {
  current(): boolean;
  canWrite(): boolean;
  limit(): number;
  total(): number;
  setLimit(limit: number): boolean;
  copy(): void;
  actions: readonly BaseResultsAction[];
}

/**
 * A Bases view of the module: the documented `BasesView` plus typed access to the controller, the config and
 * the result. The module's view (src/bases/view.ts) extends it and never touches Bases itself.
 */
export abstract class BasesHostView extends BasesView {
  readonly #controller: QueryController & ControllerInternals;
  readonly #raw = new WeakMap<object, BasesEntry>();

  protected constructor(controller: QueryController) {
    super(controller);
    this.#controller = controller;
    // Obsidian 1.10–1.14 sets `app` on the view; the controller has it too.
    if (!this.app && this.#controller.app) this.app = this.#controller.app;
  }

  get #query(): QueryInternals | undefined {
    return this.#controller.query;
  }

  /** A delayed data-only draw may ask the same native controller for its final, freshly parsed projection. */
  protected canRefreshData(): boolean {
    return this.#controller.view === this && typeof this.#controller.notifyView === 'function';
  }

  protected refreshData(): boolean {
    if (!this.canRefreshData()) return false;
    this.#controller.notifyView!();
    return true;
  }

  /**
   * Holds Bases' recompute of this view's data while `hold()` says so (review 5B, R5B-2): on any change Bases
   * filters, sorts and reads the properties of every row again, at most every 50 ms — while Obsidian indexes the
   * vault, that is for nearly every file, a quarter of the indexing's time with a 10 000-row base open, for data
   * the view does not draw until indexing ends. `flush` makes the held request (`true` when one was held);
   * `off` gives Bases its own back. Without the internal, nothing is held.
   */
  protected holdNotify(hold: () => boolean): { flush(): boolean; off(): void } {
    const c = this.#controller;
    const own = c.requestNotifyView;
    if (typeof own !== 'function') return { flush: () => false, off: () => undefined };
    let held = false;
    const guarded: NotifyRequest = Object.assign(
      (...args: unknown[]) => {
        if (!hold()) return own.apply(c, args);
        held = true;
        return undefined;
      },
      { cancel: () => own.cancel?.(), run: () => own.run?.() },
    );
    c.requestNotifyView = guarded;
    return {
      flush: () => {
        if (!held) return false;
        held = false;
        own.call(c);
        return true;
      },
      off: () => {
        if (c.requestNotifyView === guarded) c.requestNotifyView = own;
      },
    };
  }

  get #config(): ConfigInternals | undefined {
    return this.config;
  }

  /**
   * Gate saved configuration before mutating Obsidian's in-memory query. The Buba view also knows the
   * base being shown (which can differ from the path owner) and the view's own lock.
   */
  protected writesRefused(): boolean {
    const file = this.baseFile();
    return !!file && !!this.app && baseRefusalAt(this.app, file.path, 'view-write') !== null;
  }

  /** The native Results page's config, total and clipboard action. Keep the current view and config together. */
  protected resultsBinding(): BaseResults | null {
    const results = this.#controller.resultsMenu;
    const config = this.#config;
    const native = this as unknown as {
      copyToClipboard?(): void;
      getViewActions?(): BaseResultsAction[];
    };
    if (
      !results ||
      typeof config?.getLimit !== 'function' ||
      typeof config.setLimit !== 'function' ||
      typeof native.copyToClipboard !== 'function'
    )
      return null;
    const current = () =>
      this.#controller.resultsMenu === results &&
      results.view === this &&
      results.viewConfig === config &&
      this.#config === config &&
      results.toolbarItem?.enabled !== false;
    if (!current()) return null;
    const canWrite = () => current() && !this.writesRefused();
    return {
      current,
      canWrite,
      limit: () => config.getLimit!(),
      total: () => results.resultCount ?? 0,
      setLimit: (limit) => {
        if (
          !canWrite() ||
          this.commitRefused() ||
          !Number.isFinite(limit) ||
          limit < 0 ||
          !Number.isInteger(limit)
        )
          return false;
        if (limit !== config.getLimit!()) config.setLimit!(limit);
        return true;
      },
      copy: () => {
        if (current()) native.copyToClipboard!();
      },
      actions: native.getViewActions?.() ?? [],
    };
  }

  /** Bases' result of this view without its limit: the module cuts the rows after its own filter. */
  #whole: BasesQueryResult | null = null;
  #takingWhole = false;
  /** Bases did not report the uncut recompute at once (another Obsidian): this view keeps Bases' cut rows. */
  #wholeOff = false;

  /* 
                                                                                                                  
                                                                                                                     
                                                                                                               
                                                                                                                
                                                                                                                   
                                                                                                                     
                                                                                 
   */
  protected takeWholeResult(): boolean {
    if (this.#takingWhole) {
      this.#whole = this.data ?? null;
      return true;
    }
    this.#whole = null;
    const c = this.#controller;
    const config = this.#config;
    if (
      this.#wholeOff ||
      !config ||
      !(this.viewLimit() > 0) ||
      Object.hasOwn(config, 'getLimit') ||
      typeof c.notifyView !== 'function' ||
      c.view !== this ||
      typeof c.viewName !== 'string' ||
      c.query?.getViewConfig?.(c.viewName) !== config
    )
      return false;
    const cut = this.data;
    this.#takingWhole = true;
    try {
      Object.defineProperty(config, 'getLimit', { value: () => 0, configurable: true });
      c.notifyView();
    } catch (error) {
      this.#whole = null;
      console.error('Buba: the rows without the limit were not read', error);
    } finally {
      delete (config as { getLimit?: unknown }).getLimit;
      this.#takingWhole = false;
      this.data = cut;
    }
    if (!this.#whole) {
      this.#wholeOff = true;
      console.warn('Buba: Bases did not report the uncut rows at once; this view keeps its cut rows');
    }
    return false;
  }

  /**
   * The rows the view shows, in its order, after its own filter and the limit of «Results»; `null` — not drawn yet.
   * Copying and the CSV take exactly these (`exportTable`).
   */
  protected shownRows(): Entry[] | null {
    return null;
  }

  /** The view's limit of «Results» (0 — none), as stored. */
  protected viewLimit(): number {
    try {
      const limit = this.#config?.getLimit?.() ?? 0;
      return Number.isInteger(limit) && limit > 0 ? limit : 0;
    } catch {
      return 0;
    }
  }

  /** Bases' result the rows are drawn from: without the limit while the view has one (`takeWholeResult`). */
  protected rowsData(): BasesQueryResult | undefined {
    return this.#whole ?? this.data;
  }

  /** Mutation-only check; display/lock rendering keeps the RAM-only writesRefused policy above. */
  protected commitRefused(): boolean {
    return (!!this.app && !RowFormatLatches.of(this.app).beforeCommit()) || this.writesRefused();
  }

  /**
   * Bases (1.10–1.14, outside the API's types) asks the shown view for its ephemeral state when the tab's history
   * step is saved and when another view of the base is chosen, and gives it back on back, forward and a return to
   * that view — Obsidian's own board view keeps its scroll there. Without it, back from a row opened in the same
   * tab (a phone opens every row so) showed the base from its top.
   */
  getEphemeralState(): Record<string, unknown> {
    const scroll = this.scrollPlace();
    return scroll ? { scroll } : {};
  }

  setEphemeralState(state: unknown): void {
    const scroll =
      typeof state === 'object' && state !== null ? (state as { scroll?: unknown }).scroll : null;
    const { top, left } = (typeof scroll === 'object' && scroll !== null ? scroll : {}) as Record<
      string,
      unknown
    >;
    if (typeof top === 'number' && typeof left === 'number') this.restoreScrollPlace({ top, left });
  }

  /* 
                                                                                                              
                                                                                                            
                                                                                                                
                                                                                                                      
                                                                                                                     
                                                                              
   */
  exportTable(): unknown {
    const own = (Object.getPrototypeOf(BasesHostView.prototype) as { exportTable?: () => unknown })
      .exportTable;
    // Obsidian's table is made from `data`: for that call it is Bases' result with the view's rows in it.
    const cut = this.data;
    const source = this.rowsData();
    const shown = this.shownRows();
    // A row kept on screen after an edit took it out of Bases' result has no entry of Bases: it is not in the table.
    const rows = shown?.map((e) => this.#raw.get(e)).filter((e): e is BasesEntry => !!e) ?? null;
    if (source && rows)
      this.data = Object.create(source, {
        data: { value: rows, writable: true, configurable: true },
        groupedDataCache: { value: null, writable: true, configurable: true },
      }) as BasesQueryResult;
    let table: { header?: unknown; body?: unknown } | undefined;
    let props: BasesPropertyId[];
    let entries: BasesEntry[];
    try {
      table = own?.call(this) as { header?: unknown; body?: unknown } | undefined;
      props = this.data?.properties ?? [];
      entries = this.data?.data ?? [];
    } finally {
      this.data = cut;
    }
    if (!table) return table;
    const { header, body } = table;
    if (!Array.isArray(header) || !Array.isArray(body)) return table;
    //                                                                                                                
    //                                                                                                       
    const safe = (v: unknown) => (typeof v === 'string' ? safeCell(v) : v);
    const safeRow = (row: unknown): unknown => (Array.isArray(row) ? row.map(safe) : safe(row));
    if (header.length !== props.length || body.length !== entries.length) {
      table.header = header.map(safe);
      table.body = body.map(safeRow);
      return table;
    }
    const names: unknown[] = header;
    table.header = props.map((p, i) => safe(this.exportName(p) || names[i]));
    table.body = (body as unknown[]).map((row: unknown, r): unknown => {
      const file = entries[r]?.file;
      if (!file || !Array.isArray(row) || row.length !== props.length) return safeRow(row);
      const cells: unknown[] = row;
      return props.map((p, i) => safe(this.exportCell(file, p) ?? cells[i]));
    });
    return table;
  }

  /** The name of a column in a copied or exported table; empty keeps Obsidian's. */
  protected exportName(_prop: BasesPropertyId): string {
    return '';
  }

  /** A cell of a copied or exported table; `null` keeps Obsidian's text. */
  protected exportCell(_file: TFile, _prop: BasesPropertyId): string | null {
    return null;
  }

  /** Where the view is scrolled now; null while nothing is drawn. */
  protected abstract scrollPlace(): ScrollPlace | null;

  /** Puts the view back where `getEphemeralState` found it, once its rows are drawn. */
  protected abstract restoreScrollPlace(place: ScrollPlace): void;

  /** Bases toolbar over the view, where the module puts its view tabs and buttons. */
  headerEl(): HTMLElement | null {
    return this.#controller.viewHeaderEl ?? null;
  }

  /** The note Bases' `this.file` stands for: the note a base is embedded in, or the `.base` file opened. */
  thisFile(): TFile | null {
    return this.#controller.currentFile ?? null;
  }

  /** The `.base` file shown (for an embed, the embedded file). */
  baseFile(): TFile | null {
    return this.#query?.file ?? null;
  }

  viewNames(): string[] {
    try {
      return this.#controller.getQueryViewNames?.() ?? [];
    } catch {
      return [];
    }
  }

  /**
   * A setting of the view at `index` of this `.base` as Bases keeps it in memory (the layout for a tab's icon, the lock);
   * `undefined` when Bases does not expose it.
   */
  viewSetting(index: number, key: 'layout' | 'locked'): unknown {
    try {
      const view = this.#query?.views?.[index] as Record<string, unknown> | undefined;
      const own = view?.[key];
      if (own !== undefined) return own;
      const data = (view as { data?: Record<string, unknown> } | undefined)?.data;
      return data?.[key];
    } catch {
      return undefined;
    }
  }

  /**
   * The search belongs to one view of one base, as in Notion (acceptance 31.10, S2-2). Bases keep the search text in
   * the controller of the tab, not in the view: opening another base or another view in the same tab narrowed its
   * rows by the old text — «No rows» where there are rows — and the bar stayed open everywhere. Here: another base,
   * another note it is shown for or another view of it starts without a search and with the bar closed; a bar left
   * empty closes when it loses the focus, and its clear button closes it at once. Without the internals, nothing.
   */
  protected searchContext(): string {
    const c = this.#controller;
    return JSON.stringify([c.currentFile?.path, this.baseFile()?.path, c.viewName]);
  }

  protected scopeSearch(): void {
    const c = this.#controller;
    const menu = c.searchMenu;
    try {
      const at = this.searchContext();
      if (c.bubaSearchAt !== at) {
        const first = c.bubaSearchAt === undefined;
        c.bubaSearchAt = at;
        // A tab opened afresh shows its base without a search too (the bar was left open before a restart).
        if (!first || c.getSearchQuery?.() || menu?._isOpen) {
          if (menu?._isOpen) menu.close?.();
          if (menu?.inputEl) menu.inputEl.value = '';
          if (c.getSearchQuery?.()) c.updateSearchQuery?.(null);
        }
      }
      const input = menu?.inputEl;
      if (!menu || !input || menu.bubaScoped) return;
      menu.bubaScoped = true;
      input.addEventListener('blur', () => {
        if (!input.value && menu._isOpen) menu.close?.();
      });
      const clear = input.parentElement?.querySelector('.search-input-clear-button');
      clear?.addEventListener('click', () => window.setTimeout(() => menu.close?.(), 0));
    } catch {
      // Another Obsidian: its own search, as it is.
    }
  }

  /** Clears the toolbar's search and closes its bar, as its own clear button does. */
  clearSearch(): void {
    try {
      const c = this.#controller;
      const menu = c.searchMenu;
      if (menu?.inputEl) menu.inputEl.value = '';
      if (menu?._isOpen) menu.close?.();
      if (c.getSearchQuery?.()) c.updateSearchQuery?.(null);
    } catch {
      // Another Obsidian: its own search, as it is.
    }
  }

  /** Whether the toolbar's search narrows the rows now. */
  searching(): boolean {
    try {
      return !!this.#controller.getSearchQuery?.();
    } catch {
      return false;
    }
  }

  /**
   * Everything the person set on the shown view, as text: Bases' own serialization of its config (1.10–1.15, outside
   * the API's types). `null` without it — the caller then cannot tell two configs apart.
   */
  protected configKey(): string | null {
    try {
      const config = this.config as unknown as { serialize?(): unknown } | undefined;
      return typeof config?.serialize === 'function' ? JSON.stringify(config.serialize()) : null;
    } catch {
      return null;
    }
  }

  /** The toolbar's search as typed, trimmed; `''` when none. */
  searchText(): string {
    try {
      return (this.#controller.getSearchQuery?.() ?? '').trim();
    } catch {
      return '';
    }
  }

  currentViewName(): string {
    return this.#controller.viewName ?? this.config?.name ?? '';
  }

  selectView(name: string): void {
    this.#controller.selectView?.(name);
  }

  /** Clicks a button of the Bases toolbar by its class: filters live in Obsidian's own window. */
  clickToolbar(cls: string): void {
    const h = this.headerEl();
    const button =
      h?.querySelector<HTMLElement>(`.${cls} .text-icon-button`) ?? h?.querySelector<HTMLElement>(`.${cls}`);
    button?.click();
  }

  /** Text of a toolbar badge (the number of filters), or `''`. */
  toolbarBadge(cls: string): string {
    return this.headerEl()?.querySelector(`.${cls} .toolbar-badge`)?.textContent ?? '';
  }

  /** Serialized filter of the base (`which = 'base'`) or of this view. */
  filters(which: 'base' | 'view'): unknown {
    try {
      return which === 'base' ? this.#query?.filters?.serialize?.() : this.#config?.filters?.serialize?.();
    } catch {
      return undefined;
    }
  }

  /**
   * Replaces this view's filter (`null` — none) and saves the `.base`. The filter is built by Bases' own parser of a
   * `.base` (the query's static `parse`), so it is the same object Obsidian's filter window makes; then read back:
   * `false` when the parser is missing, refuses, or the view does not hold what was written.
   */
  setViewFilters(filters: unknown, scope: 'view' | 'base' = 'view'): boolean {
    const config = this.#config;
    const query = this.#query;
    if (!config || !query || this.commitRefused()) return false;
    try {
      if (!replaceNativeFilter(query, config, filters, scope)) return false;
      this.saveBase();
      return true;
    } catch {
      return false;
    }
  }

  protected filterState(scope: FilterScope): ViewFilterState | null {
    const config = this.#config;
    const query = this.#query;
    return query && config ? filterState(query, config, scope) : null;
  }

  /** Replay from the live query, so pending settings outside the filter are kept in the saved file. */
  protected async replayFilter(
    file: TFile,
    at: ViewAt,
    scope: FilterScope,
    expected: ViewFilterState,
    next: ViewFilterState,
  ): Promise<boolean> {
    return this.#replaySettings(file, at, (query, config) => {
      if (!sameValue(filterState(query, config, scope), expected)) return false;
      if (scope === 'view' && !config.set) return false;
      if (!replaceNativeFilter(query, config, next.filters, scope)) return false;
      if (scope === 'view') {
        config.set?.('bubaFilter', next.own);
        config.set?.('bubaFilterAny', next.any || null);
      }
      return sameValue(filterState(query, config, scope), next);
    });
  }

  protected viewOptions(keys: readonly string[], config = this.#config): Record<string, unknown> {
    return Object.fromEntries(
      keys.map((key) => [
        key,
        structuredClone(
          (key === 'order' ? config?.order : key === 'groupBy' ? config?.groupBy : config?.get?.(key)) ??
            null,
        ),
      ]),
    );
  }

  protected replayViewOptions(
    file: TFile,
    at: ViewAt,
    expected: Record<string, unknown>,
    next: Record<string, unknown>,
  ): Promise<boolean> {
    return this.#replaySettings(file, at, (_query, config) => {
      const keys = Object.keys(expected);
      if (!sameValue(this.viewOptions(keys, config), expected)) return false;
      for (const key of keys) {
        const value = structuredClone(next[key]);
        if (key === 'order') config.order = value ?? undefined;
        else if (key === 'groupBy') config.groupBy = value as ConfigInternals['groupBy'];
        else if (config.set) config.set(key, value);
        else return false;
      }
      return sameValue(this.viewOptions(keys, config), next);
    });
  }

  protected replaySort(
    file: TFile,
    at: ViewAt,
    expected: BasesSortConfig[],
    next: BasesSortConfig[],
  ): Promise<boolean> {
    return this.#replaySettings(file, at, (_query, config) => {
      if (!sameValue(config.sort ?? [], expected)) return false;
      config.sort = structuredClone(next);
      return true;
    });
  }

  async #replaySettings(
    file: TFile,
    at: ViewAt,
    apply: (query: QueryInternals, config: ConfigInternals) => boolean,
  ): Promise<boolean> {
    const path = file.path;
    const editors = this.app.workspace
      .getLeavesOfType('bases')
      .map((leaf) => leaf.view as unknown as OpenBaseEditor)
      .filter((view) => view.file === file);
    const editor = editors.find((view) => view.controller === this.#controller) ?? editors[0];
    const controller = editor?.controller ?? this.#controller;
    const query = controller.query;
    const config = query?.views?.[at.index];
    const current = () =>
      this.app.vault.getFileByPath(path) === file &&
      controller.query === query &&
      query?.file === file &&
      query.views?.[at.index] === config &&
      config?.name === at.name &&
      config.type === this.type &&
      config.get?.('locked') !== true;
    if (!config || !query || !current() || (!editor && (controller.view !== this || !controller.setQuery)))
      return false;
    await Promise.all(editors.flatMap((view) => (view.savePromise ? [view.savePromise] : [])));
    const disk = await this.app.vault.read(file);
    if (!current() || !RowFormatLatches.of(this.app).beforeCommit()) return false;
    if (baseRefusalAt(this.app, path, 'view-write', disk)) return false;
    const buffers = editors.map((view) => ({ view, text: view.getViewData?.() }));
    for (const { view, text: live } of buffers) {
      // Another pane may have a pending edit. The owner may be dirty, but only over the disk revision it read.
      const saved = view === editor ? view.lastSavedData : live;
      // TextFileView in Obsidian 1.15.1 serializes saves with two flags. A busy save is retryable.
      if (view.saving === true || view.savePromise) throw new Error(t('viewSaveBusy'));
      if (
        (view.savePromise !== null && !(view.saving === false && view.save)) ||
        !view.setViewData ||
        live === undefined ||
        saved === undefined ||
        !sameValue(parseYaml(saved), parseYaml(disk))
      )
        return false;
    }
    const live = query.toString();
    if (!editor && !sameValue(parseYaml(live), parseYaml(disk))) return false;
    const draft = query.clone?.();
    const target = draft?.views?.[at.index];
    if (!draft || !target || !apply(draft, target)) return false;
    const next = draft.toString();

    // Block the native debounced save with the contract the open TextFileView actually implements.
    let release!: () => void;
    const saving = new Promise<void>((resolve) => (release = resolve));
    for (const { view } of buffers) {
      if (view.savePromise === null) view.savePromise = saving;
      else view.saving = true;
    }
    const changed = new Error('The base changed while replaying a view setting');
    try {
      await this.app.vault.process(file, (text) => {
        if (
          text !== disk ||
          !current() ||
          query.toString() !== live ||
          !RowFormatLatches.of(this.app).beforeCommit() ||
          baseRefusalAt(this.app, path, 'view-write', text) ||
          buffers.some(({ view, text }) => view.file !== file || view.getViewData?.() !== text)
        )
          throw changed;
        return next;
      });
      for (const { view, text } of buffers) {
        if (view.file !== file) continue;
        if (view.getViewData?.() === text) view.setViewData?.(next, false);
        view.lastSavedData = next;
        view.data = next;
      }
      if (!editor && current() && query.toString() === live) {
        draft.file = file;
        draft.saveFn = query.saveFn;
        controller.setQuery?.(draft);
      }
      return true;
    } catch (error) {
      if (error === changed) return false;
      throw error;
    } finally {
      const queued: OpenBaseEditor[] = [];
      for (const { view } of buffers) {
        if (view.savePromise === saving) view.savePromise = null;
        else if (view.savePromise === undefined && view.saving === true) {
          view.saving = false;
          if (view.saveAgain) queued.push(view);
        }
      }
      release();
      await Promise.all(queued.map((view) => view.save?.() ?? Promise.resolve()));
    }
  }

  /** Writes the in-memory `.base` back to its file after a change made through the internals below. */
  saveBase(): void {
    if (this.commitRefused()) return;
    this.#query?.save?.();
  }

  /** Properties named in the `properties` section and in the orders of all views of this `.base`. */
  declaredProps(): string[] {
    const out: string[] = [];
    for (const [prop, config] of Object.entries(this.#query?.properties ?? {}))
      if (config?.displayName) out.push(prop);
    for (const view of this.#query?.views ?? [])
      if (Array.isArray(view.order)) for (const p of view.order) if (typeof p === 'string') out.push(p);
    return out;
  }

  getOrder(): string[] {
    try {
      return this.config?.getOrder() ?? [];
    } catch {
      return [];
    }
  }

  setOrder(order: string[]): void {
    if (this.commitRefused()) return;
    if (this.#config?.setOrder) this.#config.setOrder(order);
    else this.config?.set('order', order);
  }

  get(key: string): unknown {
    return this.config?.get(key);
  }

  set(key: string, value: unknown): void {
    if (this.commitRefused()) return;
    this.config?.set(key, value ?? null);
  }

  protected changeViewLock(on: boolean): void {
    const file = this.baseFile();
    if (
      this.app &&
      (!RowFormatLatches.of(this.app).beforeCommit() ||
        (file && baseRefusalAt(this.app, file.path, 'lock-change')))
    )
      return;
    this.config?.set('locked', on ? true : null);
  }

  protected onRowDropViewChanged(changed: () => void): () => void {
    const events = this.#controller.events;
    if (!events?.on || !events.offref) return () => undefined;
    const ref = events.on('view-changed', changed);
    return () => events.offref(ref);
  }

  protected rowDropView(): DropView | null {
    const file = this.baseFile();
    const name = this.currentViewName();
    return file?.extension === 'base' && name ? { file, path: file.path, name, type: this.type } : null;
  }
  getSort(): BasesSortConfig[] {
    try {
      return this.config?.getSort() ?? [];
    } catch {
      return [];
    }
  }

  setSort(sort: { property: string; direction: 'ASC' | 'DESC' }[]): void {
    const config = this.#config;
    if (!config || this.commitRefused()) return;
    const before = structuredClone(this.getSort());
    config.sort = sort as BasesSortConfig[];
    this.saveBase();
    this.sortChanged(before);
  }

  setSortProperty(prop: string, direction: 'ASC' | 'DESC'): void {
    if (this.commitRefused()) return;
    if (!this.#config?.setSortProperty) return this.setSort([{ property: prop, direction }]);
    const before = structuredClone(this.getSort());
    this.#config.setSortProperty(prop, direction);
    this.sortChanged(before);
  }

  protected sortChanged(_before: BasesSortConfig[]): void {}

  groupBy(): string | null {
    return this.#config?.groupBy?.property ?? null;
  }

  /** Direction of the view's grouping: `DESC` lists the groups backwards. */
  groupDirection(): 'ASC' | 'DESC' {
    return this.#config?.groupBy?.direction === 'DESC' ? 'DESC' : 'ASC';
  }

  setGroupBy(prop: string | null, direction: 'ASC' | 'DESC' = 'ASC'): void {
    if (this.commitRefused()) return;
    this.#config?.setGroupBy?.(prop ? { property: prop, direction } : null);
  }

  summaryKey(prop: string): string | null {
    return this.#config?.getSummaryKey?.(prop) ?? null;
  }

  setSummaryKey(prop: string, key: string | null): void {
    if (this.commitRefused()) return;
    this.#config?.setSummaryKey?.(prop, key);
  }

  /** Label of a property as Bases shows it: its `displayName`, else its name. */
  displayName(prop: string): string {
    try {
      return this.config?.getDisplayName(prop as BasesPropertyId) ?? prop;
    } catch {
      return prop;
    }
  }

  /** Sets or clears the `displayName` of a property in the `.base` file. */
  setDisplayName(prop: string, name: string | null): void {
    if (this.commitRefused()) return;
    const config = this.#query?.getPropertyConfig?.(prop);
    if (!config) return;
    config.displayName = name || undefined;
    this.saveBase();
  }

  /** Rows of the result, sorted by the view; not cut to the view's limit (`rowsData`). */
  entries(): Entry[] {
    return (this.rowsData()?.data ?? []).map((e) => this.#wrap(e));
  }

  /** Rows grouped by the view's group property; one group with an empty key when the view has none. */
  groups(): Group[] {
    const grouped: BasesEntryGroup[] = this.rowsData()?.groupedData ?? [];
    return grouped.map((g) => {
      const hasKey = g.hasKey();
      return { key: hasKey ? valueText(g.key) : '', hasKey, entries: g.entries.map((e) => this.#wrap(e)) };
    });
  }

  /** A view summary (`Sum`, `Average`…) of a property over some rows of the result, as text. */
  summary(entries: Entry[], prop: string, key: string): string {
    try {
      const raw = entries.map((e) => this.#raw.get(e)).filter((e): e is BasesEntry => !!e);
      return valueText(this.data.getSummaryValue(this.#controller, raw, prop as BasesPropertyId, key));
    } catch {
      return '';
    }
  }

  #wrap(entry: BasesEntry): Entry {
    const wrapped = entryOf(entry);
    this.#raw.set(wrapped, entry);
    return wrapped;
  }
}

/* 
                                                                                                              
                                                                            
  
                                                                                                                      
                                                                                                                  
                                                                                                                    
                                                                                                                       
                                                                                                                      
                                                                                                             
 */
export function registerBaseView(
  plugin: Plugin,
  id: string,
  options: {
    name: string;
    icon: string;
    factory: (controller: QueryController, containerEl: HTMLElement) => BasesView;
    owns: (view: unknown) => boolean;
    gone?: () => void;
  },
): boolean {
  const { app } = plugin;
  // Registered before the type: a plugin's cleanups run last first, so this one runs once the type is taken off — the
  // tabs built anew get no view of the code that goes.
  plugin.register(() => {
    options.gone?.();
    void rebuildForeignBaseViews(app, id, () => false, false);
  });
  let registered: boolean;
  try {
    registered = plugin.registerBasesView(id, {
      name: options.name,
      icon: options.icon,
      factory: options.factory,
    });
  } catch (error) {
    console.error('Buba: Bases view not registered', error);
    return false;
  }
  // At Obsidian's start no tab is drawn yet: nothing to look through.
  if (registered && app.workspace.layoutReady)
    app.workspace.onLayoutReady(() => void rebuildForeignBaseViews(app, id, options.owns, true));
  return registered;
}

/** What a tab's view is made of, read to find the Bases views in it: Obsidian's `Component` children. */
interface ComponentInternals {
  _children?: unknown[];
}

/** A Bases controller as it is found in a tab: the view it shows now and the views its `.base` has. */
interface FoundController {
  view?: { type?: unknown } | null;
  viewName?: string;
  events?: Pick<Events, 'on' | 'offref'>;
  query?: { views?: { name?: unknown; type?: unknown }[] };
  viewContainerEl?: unknown;
}

/** How many components of a tab are looked through for Bases controllers at most (an inline base is 2–3 deep). */
const FIND_LIMIT = 2_000;

/** The Bases controllers of a tab: its own (a `.base` open in it) and those of the bases inline in its note. */
function controllersOf(leaf: WorkspaceLeaf): FoundController[] {
  const found: FoundController[] = [];
  const seen = new Set<unknown>();
  const queue: unknown[] = [leaf.view];
  while (queue.length && seen.size < FIND_LIMIT) {
    const at = queue.shift();
    if (!at || typeof at !== 'object' || seen.has(at)) continue;
    seen.add(at);
    const c = at as FoundController & ComponentInternals;
    if (c.viewContainerEl && c.query && 'viewName' in c) found.push(c);
    else if (Array.isArray(c._children)) queue.push(...c._children);
  }
  return found;
}

/** The view type a controller's `.base` asks for in the view it shows: what Bases draws once the type is there. */
function askedType(c: FoundController): unknown {
  const views = c.query?.views ?? [];
  return (views.find((v) => v.name === c.viewName) ?? views[0])?.type;
}

/**
 * Builds anew the tabs with a Bases view of `viewType` that `owns` disowns, and, with `unknown`, those whose `.base`
 * asks for `viewType` but which show Obsidian's «Unknown view type» (drawn while the type was off). `rebuildView` keeps
 * the tab's state and place; a `.base` tab whose type is not registered throws as it sets the place — it shows
 * Obsidian's message by then. Returns the number of tabs built anew.
 */
export async function rebuildForeignBaseViews(
  app: App,
  viewType: string,
  owns: (view: unknown) => boolean,
  unknown: boolean,
): Promise<number> {
  const foreign = (c: FoundController): boolean =>
    c.view ? c.view.type === viewType && !owns(c.view) : unknown && askedType(c) === viewType;
  const stale: WorkspaceLeaf[] = [];
  app.workspace.iterateAllLeaves((leaf) => {
    if (controllersOf(leaf).some(foreign)) stale.push(leaf);
  });
  for (const leaf of stale) {
    const rebuildable = leaf as WorkspaceLeaf & { rebuildView?: (this: WorkspaceLeaf) => Promise<void> };
    if (!rebuildable.rebuildView) continue;
    try {
      await rebuildable.rebuildView();
    } catch (error) {
      // Thrown with the view of the gone code taken out (the type is off): only a view left over is a failure.
      if (controllersOf(leaf).some((c) => c.view && foreign(c)))
        console.error('Buba: a base tab not built anew', error);
    }
  }
  return stale.length;
}
