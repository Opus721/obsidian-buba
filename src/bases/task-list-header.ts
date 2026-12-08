import { Platform, SearchComponent, setIcon } from 'obsidian';
import { planBar, type BarFit } from '../core/bases/bar-plan.ts';
import { taskSectionName } from '../core/bases/screens.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { t as tr } from '../core/i18n/dict/bases-roles.ts';
import { t as ts } from '../core/i18n/dict/task-sources.ts';
import {
  mobileSearchCancel,
  mobileToolbarButtons,
  refocusListSearch,
} from '../platform/bases/ui/mobile-toolbar.ts';
import { asSegments, barTarget } from '../platform/ui/bar-button.ts';

type MenuPage = 'filters' | 'sort';

interface TaskHeaderActions {
  search(value: string): void;
  menu(anchor: HTMLElement, page?: MenuPage): void;
  sources(): void;
  create(): void;
}

function button(parent: HTMLElement, cls: string, label: string, icon: string): HTMLButtonElement {
  const target = parent.createEl('button', { type: 'button', cls, attr: { 'aria-label': label } });
  setIcon(target, icon);
  return target;
}

export class TaskListHeader {
  readonly #head: HTMLElement;
  readonly #row: HTMLElement;
  readonly #input: HTMLInputElement;
  readonly #lens: HTMLElement;
  readonly #count: HTMLElement;
  readonly #settings: HTMLElement;
  readonly #filterDot?: HTMLElement;
  readonly #sort?: HTMLElement;
  readonly #filter?: HTMLElement;
  readonly #observer?: ResizeObserver;

  constructor(root: HTMLElement, actions: TaskHeaderActions) {
    const phone = Platform.isPhone;
    const head = (this.#head = root.createDiv({
      cls: 'bases-header buba-base-header has-buba-list-search buba-task-header',
    }));
    const bar = head.createDiv({ cls: phone ? 'buba-mobile-toolbar' : 'buba-task-toolbar' });
    const title = bar.createDiv({ cls: 'buba-task-heading' }).createSpan({
      cls: 'buba-screen-title buba-mobile-view-name',
      text: taskSectionName(),
      attr: { title: taskSectionName() },
    });
    const desktopButton = (parent: HTMLElement, cls: string, label: string, icon: string) =>
      barTarget(button(parent, 'clickable-icon buba-bar-button ' + cls, label, icon));
    const tools = phone ? bar : bar.createDiv({ cls: 'buba-task-tools' });
    const sources = () => {
      const target = (phone ? button : desktopButton)(tools, 'buba-screen-bases', ts('title'), 'database');
      target.setAttr('aria-haspopup', 'dialog');
      target.addEventListener('click', () => actions.sources());
    };
    let create: HTMLElement;
    if (phone) {
      sources();
      const buttons = mobileToolbarButtons(tools);
      this.#lens = buttons.search;
      this.#settings = buttons.settings;
      this.#filterDot = buttons.filter;
      create = buttons.create;
    } else {
      const group = tools.createDiv({ cls: 'buba-task-segments' });
      this.#sort = desktopButton(group, 'buba-screen-quick', t('sort'), 'arrow-up-down');
      this.#filter = desktopButton(group, 'buba-screen-quick', t('filter'), 'list-filter');
      this.#settings = desktopButton(group, 'buba-screen-settings', t('viewSettings'), 'sliders-horizontal');
      const segments = [this.#sort, this.#filter, this.#settings];
      asSegments(segments);
      for (const [target, page] of [
        [this.#sort, 'sort'],
        [this.#filter, 'filters'],
      ] as const) {
        target.setAttr('aria-haspopup', 'dialog');
        target.addEventListener('click', () => actions.menu(target, page));
      }
      sources();
      this.#lens = desktopButton(tools, 'buba-task-search-button', t('search'), 'search');
      create = desktopButton(tools, 'buba-screen-new', t('newRowButton'), 'plus');

      // The list has just one permanent title. Its only folding stage is the normal settings door.
      let stage: BarFit | null = null;
      this.#observer = new ResizeObserver(([size]) => {
        const room = size?.contentRect.width ?? 0;
        if (!room) return;
        head.removeClass('is-folded');
        asSegments(segments);
        const gap = parseFloat(bar.win.getComputedStyle(bar).columnGap) || 0;
        stage = planBar(room, [title.scrollWidth + tools.getBoundingClientRect().width + gap, 0], stage);
        if (stage) {
          if (segments.slice(0, 2).includes(head.ownerDocument.activeElement as HTMLElement))
            this.#settings.focus({ preventScroll: true });
          head.addClass('is-folded');
          asSegments([this.#settings]);
        }
      });
      this.#observer.observe(head);
    }
    this.#lens.addClass('buba-task-search-button');
    this.#settings.addClass('buba-screen-settings');
    this.#settings.setAttr('aria-haspopup', 'dialog');
    this.#settings.addEventListener('click', () => actions.menu(this.#settings));
    create.addClass('buba-screen-new');
    create.addEventListener('click', () => actions.create());

    const row = (this.#row = root.createDiv({ cls: 'bases-search-row buba-task-search-row' }));
    const field = new SearchComponent(row.createDiv({ cls: 'document-search-input' }));
    field.setPlaceholder(tr('screenSearch'));
    const input = (this.#input = field.inputEl);
    input.setAttr('aria-label', tr('screenSearch'));
    input.setAttr('enterkeyhint', 'search');
    input.spellcheck = false;
    this.#count = input.parentElement!.createSpan({
      cls: 'document-search-count',
      attr: { 'aria-live': 'polite' },
    });
    field.onChange((value) => actions.search(value));
    const cancel = () => {
      input.value = '';
      this.#show(false);
      actions.search('');
      this.#lens.focus({ preventScroll: true });
    };
    if (phone) {
      row.addClass('buba-mobile-search-row');
      mobileSearchCancel(row, cancel);
    }
    row.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    });
    for (const event of ['pointerdown', 'click', 'keydown'] as const)
      this.#lens.addEventListener(event, (evt) => refocusListSearch(evt, row), { capture: true });
    this.#lens.addEventListener('click', () => {
      this.#show(true);
      input.focus({ preventScroll: true });
    });
    this.#show(false);
  }

  #show(show: boolean): void {
    this.#row.style.display = show ? '' : 'none';
    this.#head.toggleClass('is-buba-mobile-searching', show && Platform.isPhone);
    this.#lens.setAttr('aria-expanded', String(show));
  }

  restoreSearch(value: string): void {
    this.#input.value = value;
    this.#show(!!value);
  }

  update(results: number, filters: number, sorted: boolean, grouped: boolean): void {
    this.#count.setText(t('resultCount', { count: results }));
    this.#filter?.toggleClass('is-active', filters > 0);
    this.#filter?.setAttr('aria-label', filters ? t('filterCount', { count: filters }) : t('filter'));
    this.#sort?.toggleClass('is-active', sorted);
    this.#settings.toggleClass('has-view-rules', !!filters || sorted || grouped);
    this.#settings.setAttr(
      'aria-label',
      filters ? t('viewSettings') + ' — ' + t('filterCount', { count: filters }) : t('viewSettings'),
    );
    if (this.#filterDot) this.#filterDot.hidden = !filters;
  }

  destroy(): void {
    this.#observer?.disconnect();
  }
}
