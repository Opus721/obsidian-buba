//                                                                                                                
//                                                                                                                  
//                                                                                                           
//                                                                                                     
import { setIcon, SuggestModal, type App } from 'obsidian';
import { searchBases, type BaseChoice } from '../../../core/bases/base-pick.ts';
import type { BaseInfo } from '../../../core/bases/base.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as sourceText } from '../../../core/i18n/dict/task-sources.ts';
import { t as taskText } from '../../../core/i18n/dict/task-creation.ts';
import { watchScrollEdges } from '../../ui/scroll-edge.ts';
import type { SectionService } from '../section.ts';
import type { BasesStore } from '../store.ts';
import { renderIcon } from './icon.ts';
import { focusSearch, pickerKeys } from './popover.ts';
import './base-picker.css';

export interface BaseItem extends BaseChoice {
  info: BaseInfo;
}

/** The icon of a base without its own. */
export const BASE_ICON = 'table-2';

/** The section's tree, given by the section when it starts (section-actions.ts `setSection`); none without it. */
let sectionService: SectionService | null = null;

export function setBaseSection(service: SectionService | null): void {
  sectionService = service;
}

/** The pages a base sits in, top first (the section's tree; none when the section is not there). */
function pathOf(info: BaseInfo): string[] {
  const service = sectionService;
  const out: string[] = [];
  for (let at = info.parent ?? null; at && service && out.length < 20;) {
    const node = service.node(at);
    if (!node || node.entry.kind !== 'page') break;
    out.unshift(node.entry.title || t('untitled'));
    at = node.parent ?? null;
  }
  return out;
}

/** Every base of the vault with where it sits, by name. */
export function baseItems(store: BasesStore, keep: (info: BaseInfo) => boolean = () => true): BaseItem[] {
  return store
    .bases()
    .filter(keep)
    .map((info) => ({ id: info.id, name: info.name, path: pathOf(info), info }));
}

const samePart = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** The shortest suffix that identifies this parent; a short stable ID separates actual siblings of one name. */
export function baseChoiceDetail(item: BaseItem, items: readonly BaseItem[]): string {
  const others = items.filter((other) => item.id !== other.id && samePart(item.name, other.name));
  if (!others.length) return '';
  const path = item.path;
  for (let parts = 1; parts <= path.length; parts++) {
    const suffix = path.slice(-parts);
    if (
      others.every(
        (other) =>
          other.path.length < parts ||
          !suffix.every((part, i) => samePart(part, other.path[other.path.length - parts + i]!)),
      )
    )
      return suffix.join(' / ');
  }
  const siblings = others.filter(
    (other) => other.path.length === path.length && path.every((part, i) => samePart(part, other.path[i]!)),
  );
  if (!siblings.length) return [taskText('baseRoot'), ...path].join(' / ');
  return shortId(item, siblings);
}

function shortId(item: BaseItem, siblings: BaseItem[]): string {
  for (let length = 4; length < item.id.length; length++) {
    for (const piece of [item.id.slice(0, length), item.id.slice(-length)]) {
      if (siblings.every((other) => !other.id.startsWith(piece) && !other.id.endsWith(piece)))
        return '#' + piece;
    }
  }
  return '#' + item.id;
}

/** Resolve identical visible paths before filtering, so searching never changes a source's label. */
export function prepareBaseChoices(items: readonly BaseItem[]): BaseItem[] {
  const groups = new Map<string, BaseItem[]>();
  const entries = items.map((item) => {
    const path = item.path.length ? item.path : [sourceText('root')];
    const key = JSON.stringify(
      [item.name || t('untitled'), ...path].map((s) => s.trim().toLocaleLowerCase()),
    );
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
    return { item, path, group };
  });
  return entries.map(({ item, path, group }) => ({
    ...item,
    path:
      group.length > 1
        ? [
            ...path,
            shortId(
              item,
              group.filter((other) => other.id !== item.id),
            ),
          ]
        : path,
  }));
}

/** A pasted breadcrumb matches the same words as a typed search. */
export function searchBaseChoices<T extends BaseItem>(items: readonly T[], query: string): T[] {
  return searchBases(items, query.replace(/\s*\/\s*/g, ' '));
}

/** The source row owns its icon, text and trailing mark. The host owns its selection and activation. */
export function renderBaseItem(
  el: HTMLElement,
  item: BaseItem,
  mode: 'single' | 'multiple' | 'remove' = 'single',
): void {
  el.addClass('buba-base-choice', 'buba-menu-option-lines');
  renderIcon(
    el.createSpan({ cls: 'buba-base-choice-icon buba-menu-option-icon', attr: { 'aria-hidden': 'true' } }),
    item.info.icon,
    BASE_ICON,
  );
  const text = el.createDiv({ cls: 'buba-base-choice-text' });
  text.createDiv({ cls: 'buba-base-choice-name buba-menu-option-title', text: item.name || t('untitled') });
  const path = item.path.join(' / ') || sourceText('root');
  text.createDiv({
    cls: 'buba-base-choice-path buba-menu-option-detail',
    text: path,
    attr: { title: path },
  });
  const mark = el.createSpan({
    cls: 'buba-base-choice-mark buba-menu-option-aux',
    attr: { 'aria-hidden': 'true' },
  });
  if (mode === 'remove') {
    mark.addClass('mod-remove');
    setIcon(mark, 'x');
  } else {
    mark.createSpan({ cls: 'buba-base-choice-check buba-square-check' });
    if (mode === 'multiple') el.setAttr('role', 'checkbox');
  }
}

export interface BaseListOpts {
  /** The base chosen now: a check mark. */
  checked?: string;
  fadeScrollEdges?: boolean;
  onPick(item: BaseItem): void;
}

/**
 * The list of bases in a panel: a search field on top, each base with its icon and path; Enter takes the first
 * one shown. `items` — the bases to offer.
 */
export function renderBaseList(
  el: HTMLElement,
  items: readonly BaseItem[],
  opts: BaseListOpts,
): (() => void) | undefined {
  const box = el.createDiv({ cls: 'buba-base-choice-box' });
  const input = box.createEl('input', {
    cls: 'buba-base-picker-input',
    attr: { placeholder: t('findBase'), 'aria-label': t('findBase'), type: 'search' },
  });
  const list = box.createDiv({ cls: 'buba-base-choice-list' });
  const rows = opts.fadeScrollEdges ? list.createDiv() : list;
  const edges = opts.fadeScrollEdges ? watchScrollEdges(list, rows, true) : undefined;
  const choices = prepareBaseChoices(items);
  const draw = (): void => {
    rows.empty();
    const found = searchBaseChoices(choices, input.value);
    for (const item of found) {
      const row = rows.createDiv({ cls: 'buba-base-choice-row' });
      row.tabIndex = 0;
      row.setAttr('role', 'button');
      row.addEventListener('keydown', (evt) => {
        if (evt.key === ' ') {
          evt.preventDefault();
          row.click();
        }
      });
      const current = item.id === opts.checked;
      if (current) {
        row.addClass('is-checked');
        row.setAttr('aria-current', 'true');
      }
      renderBaseItem(row, item);
      row.addEventListener('click', () => opts.onPick(item));
    }
    if (!found.length)
      rows.createDiv({
        cls: 'buba-base-pop-hint',
        text: items.length ? t('noBasesFound') : t('noOtherBases'),
      });
    edges?.update();
  };
  input.addEventListener('input', draw);
  draw();
  pickerKeys(box, list, '.buba-base-choice-row', { scrollResults: true })();
  focusSearch(input);
  return edges?.stop;
}

/** Obsidian's suggestion window over the bases: the same rows, the same search. */
export class BaseSuggestModal extends SuggestModal<BaseItem> {
  readonly #items: BaseItem[];
  readonly #pick: (item: BaseItem) => void;
  #keyWindow: Window | null = null;

  constructor(app: App, items: BaseItem[], placeholder: string, pick: (item: BaseItem) => void) {
    super(app);
    this.#items = prepareBaseChoices(items);
    this.#pick = pick;
    this.setPlaceholder(placeholder);
    this.emptyStateText = t('noBasesFound');
    this.modalEl.addClass('buba-base-choice-modal');
    // Obsidian sets .is-selected on its first suggestion even before the user navigates.
    const results = this.resultContainerEl;
    this.inputEl.addEventListener('input', () => results.removeClass('is-keyboard-navigation'));
    results.addEventListener('pointermove', () => results.removeClass('is-keyboard-navigation'));
  }

  #markKeyboard = (event: KeyboardEvent): void => {
    if (
      event.target === this.inputEl &&
      !event.isComposing &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp')
    )
      this.resultContainerEl.addClass('is-keyboard-navigation');
  };

  override onOpen(): Promise<void> | void {
    const ready = super.onOpen();
    // Obsidian's window keymap handles the arrow and stops it before it reaches the prompt or the input.
    this.#keyWindow = this.inputEl.ownerDocument.defaultView;
    this.#keyWindow?.addEventListener('keydown', this.#markKeyboard, true);
    return ready;
  }

  override onClose(): void {
    this.#keyWindow?.removeEventListener('keydown', this.#markKeyboard, true);
    this.#keyWindow = null;
    this.resultContainerEl.removeClass('is-keyboard-navigation');
    super.onClose();
  }

  getSuggestions(query: string): BaseItem[] {
    return searchBaseChoices(this.#items, query);
  }

  renderSuggestion(item: BaseItem, el: HTMLElement): void {
    renderBaseItem(el, item);
  }

  onChooseSuggestion(item: BaseItem): void {
    this.#pick(item);
  }
}
