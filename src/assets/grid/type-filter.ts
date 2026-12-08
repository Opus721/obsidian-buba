// "File type" above the grid: a window with checkboxes for the types in the open place, a "PSD · 12 of 340"
// caption in the path row, and a notice about new files the filter hid. The grid view (view.ts) keeps the
// choice in its memory; the window changes it only through `set`. The window is an Obsidian `Modal`, like
// "Tile size…" (toolbar.ts); the checkboxes are native `input[type=checkbox]`, as in
// the Bases properties list. Type labels come from file names, so they are text only.
import { Modal, Notice, Platform, SearchComponent, setIcon, ToggleComponent, type App } from 'obsidian';
import { t } from '../../core/i18n/dict/grid.ts';
import { matchTypes, typeCaption, typeLabel, type TypeCount } from '../../core/filter/file-types.ts';
import type { FilterOption, GridFilterSection } from '../../core/filter/grid-filter.ts';
import './type-filter.css';
import { colorCircle } from '../../platform/ui/color-dot.ts';
import { groupTitle } from '../../platform/ui/section-title.ts';
import { rule } from '../../platform/ui/rule.ts';
import { colorCss } from '../../core/color/value.ts';
import { renderOptionChip } from '../../platform/ui/chip.ts';

// The empty result uses Obsidian's wording (`setting.third-party-plugin.label-no-results-found`): key
// `noTypesFound`.

/** What the toolbar knows about the view's filter; a new object on every draw. */
export interface TypeFilter {
  /** Checked types; empty means all. */
  readonly selected: ReadonlySet<string>;
  /** Kept for the current tab only; by default the filter is cleared on moving to another place. */
  readonly keep: boolean;
  setKeep(keep: boolean): void;
  /** How many files are shown and how many the place has; `null` without a filter. */
  readonly tally: { readonly shown: number; readonly total: number } | null;
  /** How many new files of the place the filter hid since the last draw. */
  readonly hiddenNew: number;
  /** Types in the open place with their file counts; one pass over the place per call. */
  counts(): TypeCount[];
  /** Sets the choice: the view redraws the grid and the toolbar. */
  set(types: ReadonlySet<string>): void;
  /* 
                                                                                                                     
                      
   */
  readonly sections?: readonly FilterSectionState[];
  /** Values of section `id` in the place, with their counts; one pass over the place per call. */
  options?(id: string): FilterOption[];
  /** Sets the choice of section `id`: the view redraws the grid and the toolbar. */
  setSection?(id: string, values: ReadonlySet<string>): void;
  /** The checked values of every section as the caption names them, after the types. */
  readonly sectionNames?: readonly string[];
  /** «Reset filter»: types and every section at once; without it, only the types. */
  clear?(): void;
}

/** Whether anything is checked: a type or a value of a section. */
export const filterOn = (filter: TypeFilter): boolean =>
  filter.selected.size > 0 || (filter.sections ?? []).some((state) => state.selected.size > 0);

/** «Reset filter»: types and sections. */
export function resetFilter(filter: TypeFilter): void {
  if (filter.clear) filter.clear();
  else filter.set(new Set());
}

/** A module's section of the window and what is checked in it. */
export interface FilterSectionState {
  readonly section: GridFilterSection;
  readonly selected: ReadonlySet<string>;
}

/**
 * "File type" window: "All types" with the count of all files in the place, then each type with its count.
 * "All types" is checked while the choice is empty; checking it clears the choice. Checking a type shows only
 * checked types; unchecking the last one shows all again. The choice applies at once and the window stays
 * open, like the slider of the tile size window.
 *
 * Above the list is a "Find type" field (`SearchComponent`, like the search above the checkboxes of the Bases
 * "Properties" menu): each keystroke keeps the types whose label contains the query (`matchTypes`). Rows are
 * not recreated, so checks on hidden types stay and apply; "All types" is a reset, not a type, and is always
 * visible. With no match, "No results found." shows as Obsidian's empty suggestion row. Every opening starts
 * with an empty field and the full list. The field gets focus on desktop only: on a phone tapping the field
 * brings up the keyboard, as with Obsidian's `autoSelect` (its physical keyboard check is not public API,
 * hence `Platform.isMobile`). Clicking or tapping a row does not move focus (`row`).
 */
export function openTypeWindow(app: App, filter: TypeFilter, anchor?: HTMLElement): void {
  const sections = filter.sections ?? [];
  //                                                                                                         
  const modal = new Modal(app).setTitle(sections.length ? t('filter') : t('fileType'));
  modal.modalEl.addClass('buba-types-modal');
  //                                                                                                               
  // right edge on the group's, 4 below; no dimming, no cross — a click outside and Esc close it, as before. The head
  //                                                                                          
  const picker = anchor && !Platform.isMobile ? anchor : null;
  if (picker) {
    modal.modalEl.addClass('is-picker');
    //                                                                                                             
    modal.containerEl.addClass('buba-types-picker');
    rule(modal.contentEl, 'buba-types-rule');
  }
  const keep = modal.contentEl.createDiv({ cls: 'buba-types-keep' });
  keep.createSpan({ text: t('keepOnNavigate') });
  new ToggleComponent(keep)
    .setValue(filter.keep)
    .setTooltip(t('keepOnNavigate'))
    .onChange((value) => filter.setKeep(value));
  const search = new SearchComponent(modal.contentEl).setPlaceholder(
    sections.length ? t('findInFilter') : t('findType'),
  );
  const counts = filter.counts();
  const selected = new Set(filter.selected);
  const list = modal.contentEl.createDiv({ cls: 'buba-types' });
  if (sections.length) groupTitle(list, t('filterType'), 'buba-types-head', { first: true });
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  const all = row(list, t('allTypes'), total);
  all.label.addClass('mod-all');
  const rows = counts.map(({ type, count }) => ({ type, ...row(list, typeLabel(type), count) }));
  const nothing = list.createDiv({ cls: 'suggestion-empty', text: t('noTypesFound') });
  const types = rows.map(({ type }) => type);
  const find = (query: string): void => {
    const found = new Set(matchTypes(types, query));
    for (const { type, label } of rows) label.toggle(found.has(type));
    nothing.toggle(found.size === 0 && query.trim() !== '');
  };
  search.onChange(find);
  find('');
  const sync = (): void => {
    all.box.checked = selected.size === 0;
    for (const { type, box } of rows) box.checked = selected.has(type);
  };
  all.box.addEventListener('change', () => {
    if (selected.size > 0) {
      selected.clear();
      filter.set(new Set(selected));
    }
    sync();
  });
  for (const { type, box } of rows) {
    box.addEventListener('change', () => {
      if (box.checked) selected.add(type);
      else selected.delete(type);
      filter.set(new Set(selected));
      sync();
    });
  }
  sync();
  for (const state of sections) drawSection(list, filter, state);
  modal.open();
  if (picker) placeUnder(modal, picker);
  if (!Platform.isMobile) search.inputEl.focus();
}

/* 
                                                                                                                      
                                                                                                                       
                                                           
 */
function placeUnder(modal: Modal, anchor: HTMLElement): void {
  const win = modal.modalEl;
  const view = win.ownerDocument?.defaultView;
  if (!view) return;
  const place = (): void => {
    const r = anchor.getBoundingClientRect();
    const edge = 8;
    const gap = 4;
    const w = win.offsetWidth;
    const h = win.offsetHeight;
    const left = Math.max(edge, Math.min(r.right - w, view.innerWidth - w - edge));
    const top = Math.max(edge, Math.min(r.bottom + gap, view.innerHeight - h - edge));
    win.setCssProps({ '--buba-types-left': `${left}px`, '--buba-types-top': `${top}px` });
  };
  // Moving a split can move the anchor without changing its size. The toolbar and window can also
  // change size independently (wrapping controls or a filtered list).
  const observer = new view.ResizeObserver(place);
  observer.observe(win);
  observer.observe(anchor);
  const toolbar = anchor.closest('.buba-grid-toolbar');
  if (toolbar) observer.observe(toolbar);
  const workspace = modal.app.workspace;
  const resized = workspace.on('resize', place);
  const layout = workspace.on('layout-change', place);
  view.addEventListener('resize', place);
  modal.onClose = () => {
    observer.disconnect();
    workspace.offref(resized);
    workspace.offref(layout);
    view.removeEventListener('resize', place);
  };
  place();
}

/* 
                                                                                                                      
                                                                                                                     
                                                                                                                     
                                                           
 */
function drawSection(list: HTMLElement, filter: TypeFilter, state: FilterSectionState): void {
  const { section } = state;
  const options = [...(filter.options?.(section.id) ?? [])];
  const shown = new Set(options.map((option) => option.value));
  for (const value of state.selected)
    if (!shown.has(value))
      options.push(
        section.missingOption?.(value) ?? { value, label: section.caption?.(value) ?? value, count: 0 },
      );
  if (!options.length) return;
  groupTitle(list, section.title, 'buba-types-head');
  const selected = new Set(state.selected);
  const toggle = (value: string, on: boolean): void => {
    if (on) selected.add(value);
    else selected.delete(value);
    filter.setSection?.(section.id, new Set(selected));
  };
  const coloured = options.filter((option) => option.color);
  const circles = coloured.length ? list.createDiv({ cls: 'buba-color-circles buba-types-circles' }) : null;
  if (circles && options.some((option) => !option.color)) circles.addClass('has-following-row');
  for (const option of options) {
    if (option.color && circles) {
      const circle = colorCircle(circles, option.color, `${option.label} · ${option.count}`);
      circle.toggleClass('is-active', selected.has(option.value));
      const press = (): void => {
        const on = !selected.has(option.value);
        circle.toggleClass('is-active', on);
        toggle(option.value, on);
      };
      circle.addEventListener('mousedown', (event) => event.preventDefault());
      circle.addEventListener('click', press);
      circle.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        press();
      });
      continue;
    }
    const { box } = row(list, option.label, option.count, option);
    box.checked = selected.has(option.value);
    box.addEventListener('change', () => toggle(option.value, box.checked));
  }
}

/**
 * A window row: the whole row is the checkbox label, a tap anywhere on it toggles the box. The row does not
 * take focus, like the items of the Bases "Properties" menu (`mousedown` → `preventDefault`): on desktop
 * typing after a click goes into "Find type", on a phone a row tap neither raises nor hides the keyboard. A
 * label itself forwards a click to its checkbox and focuses it (Chromium), so a click off the checkbox is
 * cancelled and passed to the box.
 */
function row(
  list: HTMLElement,
  name: string,
  count: number,
  look: Pick<FilterOption, 'dot' | 'stars'> = {},
): { label: HTMLElement; box: HTMLInputElement } {
  const label = list.createEl('label', { cls: 'buba-types-row' });
  const box = label.createEl('input', { cls: 'buba-square-check', attr: { type: 'checkbox' } });
  if (look.dot !== undefined) {
    renderOptionChip(label, {
      label: name,
      cls: 'buba-types-tag',
      color: colorCss(look.dot),
      colorValue: look.dot,
    });
  } else {
    if (look.stars) {
      const stars = label.createSpan({ cls: 'buba-types-stars', attr: { 'aria-label': name } });
      for (let i = 0; i < look.stars; i++) setIcon(stars.createSpan({ cls: 'buba-types-star' }), 'star');
    }
    label.createSpan({ cls: look.stars ? 'buba-types-name is-hidden' : 'buba-types-name', text: name });
  }
  label.createSpan({ cls: 'buba-types-count', text: String(count) });
  label.addEventListener('mousedown', (event) => event.preventDefault());
  label.addEventListener('click', (event) => {
    if (event.target === box) return;
    event.preventDefault();
    box.click();
  });
  return { label, box };
}

/** Filter caption in the path row: "PSD · 12 of 340" (types and counts) plus a separate empty-result note. */
export interface TypeNote {
  /** Types and counts, grouped with the place name. */
  readonly el: HTMLElement;
  readonly names: HTMLElement;
  readonly tally: HTMLElement;
  /** Empty result note, after the group; shrinks first. */
  readonly empty: HTMLElement;
}

/**
 * Filter caption: types and counts go into `title`, the group with the place name; the note goes into `path`,
 * after the group. Types and counts are separate parts: long types shrink with an ellipsis, counts never do
 * (type-filter.css).
 */
export function createTypeNote(title: HTMLElement, path: HTMLElement): TypeNote {
  const el = title.createDiv({ cls: 'buba-grid-types' });
  const names = el.createSpan({ cls: 'buba-grid-types-names' });
  const tally = el.createSpan({ cls: 'buba-grid-types-tally' });
  const empty = path.createDiv({ cls: 'buba-grid-types-empty' });
  return { el, names, tally, empty };
}

/**
 * Filter caption in the path row: when on, "PSD · 12 of 340" and, if nothing is shown, the note, which
 * shrinks first on a narrow screen while the counts stay visible; when off, no caption.
 */
export function renderTypeNote(note: TypeNote, filter: TypeFilter): void {
  const { tally } = filter;
  const caption = tally && typeCaption(filter.selected, tally.shown, tally.total, filter.sectionNames ?? []);
  note.el.toggle(caption !== null);
  note.names.setText(caption?.names ?? '');
  note.tally.setText(caption?.tally ?? '');
  note.empty.toggle(!!caption?.tail);
  note.empty.setText(caption?.tail ?? '');
}

/** One notice per wave of hidden new files: while the last one is on screen, its count grows. */
const hiddenNotices = new WeakMap<HTMLElement, { notice: Notice; count: number }>();

const hiddenText = (count: number): string => t('hiddenNewFiles', { count });

/**
 * New files of the place hidden by the filter get an Obsidian notice; `el` is the view's toolbar, so each tab
 * has its own notice. A grid that is not on screen (a background tab, hidden by Obsidian with
 * `display: none`) stays quiet: a file pasted into a note is no reason to notify about a grid nobody sees;
 * its caption will say "12 of 341" when the user comes back.
 */
export function noticeHidden(el: HTMLElement, count: number): void {
  if (count <= 0 || !el.isShown()) return;
  const last = hiddenNotices.get(el);
  if (last && last.notice.containerEl?.isConnected) {
    last.count += count;
    last.notice.setMessage(hiddenText(last.count));
    return;
  }
  hiddenNotices.set(el, { notice: new Notice(hiddenText(count)), count });
}
