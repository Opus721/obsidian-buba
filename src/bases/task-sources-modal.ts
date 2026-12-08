import { ButtonComponent, Modal, Platform, SearchComponent, type App } from 'obsidian';
import { t as basesText } from '../core/i18n/dict/bases.ts';
import { t } from '../core/i18n/dict/task-sources.ts';
import {
  prepareBaseChoices,
  renderBaseItem,
  searchBaseChoices,
  type BaseItem,
} from '../platform/bases/ui/base-picker.ts';
import { focusSearch } from '../platform/bases/ui/popover.ts';
import { markBubaModal } from '../platform/ui/buba-modal.ts';
import { watchScrollEdges } from '../platform/ui/scroll-edge.ts';
import './task-sources.css';

interface TaskSourcesOptions {
  sources: readonly BaseItem[];
  selectedIds: readonly string[];
  onSave(ids: string[]): Promise<void>;
}

export function openTaskSourcesModal(app: App, options: TaskSourcesOptions): Modal {
  const modal = new TaskSourcesModal(app, options);
  modal.open();
  return modal;
}

class TaskSourcesModal extends Modal {
  readonly #sources: readonly BaseItem[];
  readonly #selectable: readonly BaseItem[];
  readonly #draft: Set<string>;
  readonly #save: TaskSourcesOptions['onSave'];
  #saving = false;
  #footer?: HTMLElement;
  #stopScrollEdges?: () => void;

  constructor(app: App, options: TaskSourcesOptions) {
    super(app);
    this.#selectable = prepareBaseChoices(options.sources);
    this.#draft = new Set(options.selectedIds);
    const available = new Set(this.#selectable.map(({ id }) => id));
    const unavailable = [...this.#draft]
      .filter((id) => !available.has(id))
      .map((id) => {
        const name = t('unavailable');
        return { id, name, path: [id], info: { id, name, icon: 'circle-alert' } };
      });
    this.#sources = [...this.#selectable, ...unavailable];
    this.#save = (ids) => options.onSave(ids);
    markBubaModal(this);
    this.modalEl.addClass('buba-task-sources');
  }

  override onOpen(): void {
    this.setTitle(t('title'));
    const controls = this.contentEl.createDiv({ cls: 'buba-task-source-controls' });
    const search = new SearchComponent(controls.createDiv({ cls: 'buba-task-source-search' }));
    search.setPlaceholder(t('search'));
    search.inputEl.setAttr('aria-label', t('search'));

    const groups = controls.createDiv({ cls: 'buba-task-source-groups' });
    groups.setCssProps({ '--buba-task-source-rows': String(Math.max(1, this.#sources.length)) });
    const all = groups.createEl('section', { attr: { 'aria-label': t('all') } });
    all.createEl('h2', { cls: 'buba-task-source-heading', text: t('all') });
    const options = createSourceList(all, 'buba-task-source-options');
    const selected = groups.createEl('section');
    const count = selected.createEl('h2', {
      cls: 'buba-task-source-heading',
      attr: { 'aria-live': 'polite' },
    });
    const chosen = createSourceList(selected, 'buba-task-source-selected');
    this.#stopScrollEdges = () => {
      options.stop();
      chosen.stop();
    };

    const visible = new Map<string, HTMLButtonElement>();
    const updateCheck = (id: string): void => {
      visible.get(id)?.setAttr('aria-checked', String(this.#draft.has(id)));
    };
    const drawSelected = (): void => {
      chosen.rows.empty();
      const sources = this.#sources.filter(({ id }) => this.#draft.has(id));
      count.setText(t('selected', { count: sources.length }));
      for (const source of sources) {
        const row = this.#row(chosen.rows, source, 'remove');
        const name = row.querySelector('.buba-base-choice-name')?.textContent ?? source.name;
        row.setAttr('aria-label', t('remove', { name: [name, ...source.path].join(' / ') }));
        row.addEventListener('click', () => {
          if (this.#saving) return;
          this.#draft.delete(source.id);
          updateCheck(source.id);
          const restoreFocus = row === row.ownerDocument.activeElement;
          const neighbor = row.nextElementSibling ?? row.previousElementSibling;
          row.remove();
          count.setText(t('selected', { count: chosen.rows.childElementCount }));
          if (!chosen.rows.childElementCount) this.#empty(chosen.rows, t('noneSelected'));
          chosen.update();
          if (!restoreFocus) return;
          const next = (neighbor as HTMLButtonElement | null) ?? visible.get(source.id);
          (next ?? (Platform.isPhone ? this.modalEl : search.inputEl)).focus({ preventScroll: true });
        });
      }
      if (!sources.length) this.#empty(chosen.rows, t('noneSelected'));
      chosen.update();
    };

    const drawOptions = (query: string): void => {
      options.rows.empty();
      visible.clear();
      const found = searchBaseChoices(this.#selectable, query);
      for (const source of found) {
        const row = this.#row(options.rows, source, 'multiple');
        visible.set(source.id, row);
        updateCheck(source.id);
        row.addEventListener('click', () => {
          if (this.#saving) return;
          if (this.#draft.has(source.id)) this.#draft.delete(source.id);
          else this.#draft.add(source.id);
          updateCheck(source.id);
          drawSelected();
        });
      }
      if (!found.length) this.#empty(options.rows, this.#selectable.length ? t('noMatches') : t('noSources'));
      options.update();
    };
    search.onChange(drawOptions);
    search.inputEl.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' || event.isComposing) return;
      const first = visible.values().next().value;
      if (!first) return;
      event.preventDefault();
      first.focus();
    });

    const error = this.contentEl.createDiv({
      cls: 'buba-task-source-error',
      attr: { role: 'alert' },
    });
    const footer = (this.#footer = this.modalEl.createDiv({ cls: 'modal-button-container' }));
    const cancel = new ButtonComponent(footer)
      .setButtonText(basesText('cancel'))
      .setClass('mod-cancel')
      .onClick(() => this.close());
    const save = new ButtonComponent(footer)
      .setButtonText(t('save'))
      .setCta()
      .onClick(async () => {
        if (this.#saving) return;
        this.#saving = controls.inert = true;
        cancel.setDisabled(true);
        save.setDisabled(true);
        error.empty();
        try {
          const ids = this.#sources.filter(({ id }) => this.#draft.has(id)).map(({ id }) => id);
          await this.#save(ids);
        } catch {
          error.setText(t('saveFailed'));
          controls.inert = false;
          cancel.setDisabled(false);
          save.setDisabled(false);
          save.buttonEl.focus();
          return;
        } finally {
          this.#saving = false;
        }
        this.close();
      });

    drawOptions('');
    drawSelected();
    this.modalEl.tabIndex = -1;
    focusSearch(search.inputEl);
  }

  override close(): void {
    if (!this.#saving) super.close();
  }

  override onClose(): void {
    this.#stopScrollEdges?.();
    this.#stopScrollEdges = undefined;
    this.contentEl.empty();
    this.#footer?.remove();
  }

  #row(list: HTMLElement, source: BaseItem, mode: 'multiple' | 'remove'): HTMLButtonElement {
    const row = list.createEl('button', { cls: 'buba-task-source-row', type: 'button' });
    renderBaseItem(row, source, mode);
    return row;
  }

  #empty(list: HTMLElement, text: string): void {
    list.createDiv({ cls: 'buba-task-source-empty', text });
  }
}

function createSourceList(section: HTMLElement, cls: string) {
  const list = section.createDiv({ cls: ['buba-task-source-list', cls] });
  const rows = list.createDiv({ cls: 'buba-task-source-rows' });
  return { rows, ...watchScrollEdges(list, rows) };
}
