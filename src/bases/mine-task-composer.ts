import { Modal, Platform, setIcon, type App } from 'obsidian';
import { parseLayout } from '../core/bases/page.ts';
import { ICON_KEY } from '../core/bases/row.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { t as taskText } from '../core/i18n/dict/task-creation.ts';
import { BASE_ICON, baseChoiceDetail, renderBaseList } from '../platform/bases/ui/base-picker.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { baseDb } from '../platform/bases/ui/foreign.ts';
import { ChoiceModal } from '../platform/bases/ui/confirm.ts';
import { isIconValue, renderIcon } from '../platform/bases/ui/icon.ts';
import { keepFieldAboveKeyboard, phoneTitleTap, selectPageTitle } from '../platform/bases/ui/keyboard.ts';
import { Popover } from '../platform/bases/ui/popover.ts';
import { markBubaModal } from '../platform/ui/buba-modal.ts';
import { setCrossIcon } from '../platform/ui/cross-icon.ts';
import { textButton } from '../platform/ui/text-button.ts';
import { hasInvalidMineDraftField, invalidMineDraftIssue } from './mine-draft-fields.ts';
import { drawDraftProperties } from './mine-draft-layout.ts';
import { pageWidth, startsNarrow } from './row-page-layout.ts';
import type { MineTaskDraft } from './mine-task-draft.ts';
import './mine-task-composer.css';

type SourceDb = (id: string) => Db | undefined;

class MineDraftModal extends Modal {
  readonly #draft: MineTaskDraft;
  readonly #done: () => void;
  readonly #sourceDb?: SourceDb;
  #page!: HTMLElement;
  #icon!: HTMLElement;
  #heading!: HTMLElement;
  #contentTab!: HTMLElement;
  #size?: ResizeObserver;
  #folds = new Map<string, Map<string, boolean>>();
  #source!: HTMLElement;
  #title!: HTMLTextAreaElement;
  #body!: HTMLTextAreaElement;
  #properties!: HTMLElement;
  #preview!: HTMLElement;
  #error!: HTMLElement;
  #create!: HTMLButtonElement;
  #fieldsOff?: () => void;
  #keyboardOff?: () => void;
  #picker: Popover | null = null;
  #confirming = false;
  #saving = false;
  #previewEpoch = 0;

  constructor(app: App, draft: MineTaskDraft, done: () => void, sourceDb?: SourceDb) {
    super(app);
    this.#draft = draft;
    this.#done = done;
    this.#sourceDb = sourceDb;
    markBubaModal(this, { sheet: false });
  }

  override open(): void {
    super.open();
    // As on a new row page, let Modal.open finish placing native focus before putting the caret in the title.
    if (
      !Platform.isPhone &&
      this.#draft.baseId &&
      (this.contentEl.ownerDocument.activeElement === this.#source || this.#source.tagName !== 'BUTTON')
    )
      selectPageTitle(this.#title, false);
  }

  override onOpen(): void {
    const draft = this.#draft;
    this.modalEl.addClass('buba-base-peek', 'buba-mine-draft');
    this.modalEl.setAttribute('aria-label', taskText('newTask'));
    if (Platform.isPhone) {
      this.modalEl.addClass('is-layer');
      this.containerEl.addClass('buba-row-layer');
    }
    const page = (this.#page = this.contentEl.createDiv({ cls: 'buba-base-page' }));
    const fitWidth = () => page.toggleClass('is-narrow', startsNarrow(Platform.isPhone, page.clientWidth));
    fitWidth();
    if (typeof ResizeObserver !== 'undefined') {
      this.#size = new ResizeObserver(fitWidth);
      this.#size.observe(page);
    }
    const bar = page.createDiv({ cls: 'buba-base-page-bar' });
    if (Platform.isPhone) {
      bar.addClass('buba-row-phone-bar', 'buba-mine-draft-phone-bar');
      this.#addClose(bar, 'mod-raised');
    }
    this.#source = bar.createSpan({
      cls: 'buba-tab has-icon buba-base-page-tab is-active buba-mine-draft-source',
    });
    if (Platform.isPhone) {
      this.#create = bar.createEl('button', {
        cls: 'clickable-icon buba-base-page-btn buba-text-button mod-main buba-mine-draft-create',
        attr: { type: 'button', 'aria-label': t('createOption') },
      });
      setIcon(this.#create, 'arrow-up');
      this.#create.addEventListener('click', () => void this.#submit());
      this.#error = bar.createDiv({ cls: 'buba-mine-draft-error', attr: { role: 'alert' } });
    } else {
      bar.createDiv({ cls: 'buba-base-page-bar-gap' });
      this.#addClose(bar);
    }
    const main = page.createDiv({ cls: 'buba-base-page-main' });
    const doc = main.createDiv({ cls: 'buba-base-page-doc' });
    this.#icon = doc.createDiv({ cls: 'buba-base-page-icon', attr: { 'aria-hidden': 'true' } });
    this.#title = doc.createEl('textarea', {
      cls: 'buba-base-page-title',
      attr: { rows: '1', spellcheck: 'false', 'aria-label': taskText('taskTitle') },
    });
    this.#title.value = draft.title;
    if (Platform.isPhone) phoneTitleTap(this.#title);
    this.#title.addEventListener('input', () => {
      draft.title = this.#title.value;
      this.#fitTitle();
    });
    this.#title.addEventListener('keydown', (evt) => {
      if (evt.key !== 'Enter' || evt.isComposing || evt.metaKey || evt.ctrlKey) return;
      evt.preventDefault();
      this.#body.focus();
    });
    this.#heading = doc.createDiv({ cls: 'buba-base-page-heading' });
    this.#properties = doc.createDiv({ cls: 'buba-base-page-propsblock' });
    this.#contentTab = doc.createDiv({ cls: 'buba-page-tabs-disclosure buba-page-tabs-frame is-open' });
    const strip = this.#contentTab
      .createDiv({ cls: 'buba-page-tabs-items' })
      .createDiv({ cls: 'buba-base-page-tabs' });
    const tab = strip.createEl('button', {
      cls: 'buba-tab has-icon buba-base-page-tab is-active',
      attr: { type: 'button', 'data-tab': 'content' },
    });
    setIcon(tab.createSpan({ cls: 'buba-tab-icon buba-base-page-tab-icon' }), 'file-text');
    tab.createSpan({ cls: 'buba-tab-text', text: t('pageContent') });
    tab.addEventListener('click', () => this.#body.focus());
    const content = doc.createDiv({ cls: 'buba-base-page-tab-body' });
    this.#preview = content.createDiv({ cls: 'buba-mine-draft-template' });
    const text = content.createDiv({ cls: 'buba-base-page-body' });
    this.#body = text.createEl('textarea', {
      cls: 'buba-base-page-text',
      attr: { placeholder: t('writeSomething'), 'aria-label': t('pageContent') },
    });
    this.#body.value = draft.body;
    this.#body.addEventListener('input', () => {
      draft.body = this.#body.value;
    });

    if (!Platform.isPhone) {
      const foot = page.createDiv({ cls: 'buba-mine-draft-footer' });
      this.#error = foot.createDiv({ cls: 'buba-mine-draft-error', attr: { role: 'alert' } });
      this.#create = textButton(foot.createDiv(), t('createOption'), 'main', {
        foot: true,
        onClick: () => void this.#submit(),
      });
    }
    this.scope.register(['Mod'], 'Enter', (evt) => {
      if (evt.isComposing || this.#picker || !this.contentEl.contains(evt.target as Node)) return true;
      void this.#submit();
      return false;
    });
    this.#refresh();
    if (Platform.isPhone) this.#keyboardOff = keepFieldAboveKeyboard(page, () => main);
  }

  #addClose(bar: HTMLElement, variant = ''): void {
    const close = bar.createEl('button', {
      cls: 'clickable-icon buba-base-page-btn mod-close ' + variant,
      attr: { type: 'button', 'aria-label': t('pageClose') },
    });
    setCrossIcon(close);
    close.addEventListener('click', () => this.close());
  }

  #fitTitle(): void {
    if ((this.#title.win as Window & typeof window).CSS?.supports('field-sizing', 'content')) return;
    this.#title.setCssStyles({ height: '' });
    this.#title.setCssStyles({ height: `${this.#title.scrollHeight}px` });
  }

  #refresh(revealProperty?: string): void {
    const draft = this.#draft;
    const item = draft.items.find((candidate) => candidate.id === draft.baseId);
    const choose = draft.canChooseSource;
    if (choose !== (this.#source.tagName === 'BUTTON')) {
      const bar = this.#source.parentElement!;
      const cls = 'buba-tab has-icon buba-base-page-tab is-active buba-mine-draft-source';
      const next = choose
        ? bar.createEl('button', {
            cls,
            attr: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
          })
        : bar.createSpan({ cls });
      if (choose) next.addEventListener('click', () => this.#pickSource());
      this.#source.replaceWith(next);
      this.#source = next;
    }
    this.#source.empty();
    const icon = this.#source.createSpan({ cls: 'buba-tab-icon buba-base-page-tab-icon' });
    icon.setAttr('aria-hidden', 'true');
    renderIcon(icon, item?.info.icon, BASE_ICON);
    const name = item ? item.name || t('untitled') : taskText('chooseBase');
    const text = this.#source.createSpan({ cls: 'buba-tab-text buba-mine-draft-source-text' });
    text.createSpan({ cls: 'buba-mine-draft-source-name', text: name });
    const detail = item && baseChoiceDetail(item, draft.items);
    if (detail) text.createSpan({ cls: 'buba-mine-draft-source-detail', text: detail });
    this.#source.setAttr('aria-label', detail ? `${name}, ${detail}` : name);
    this.#source.title = item
      ? [...item.path, name, ...(detail?.startsWith('#') ? [item.id] : [])].join(' / ')
      : name;
    if (choose) (this.#source as HTMLButtonElement).disabled = draft.published;
    this.#title.readOnly = this.#body.readOnly = draft.published;
    if (this.#title.value !== draft.title) this.#title.value = draft.title;
    this.#title.placeholder = draft.presetTitle || draft.templateName || t('newPage');
    const layout = parseLayout(item?.info.page);
    pageWidth(this.#page, layout);
    this.#contentTab.toggleClass('is-open', layout.structure === 'tabbed' || layout.tabs.length === 1);
    this.#contentTab.inert = !this.#contentTab.hasClass('is-open');
    this.#icon.empty();
    const iconValue = draft.values[ICON_KEY];
    if (isIconValue(iconValue))
      renderIcon(this.#icon.createDiv({ cls: 'buba-base-page-icon-box' }), iconValue);
    this.#fitTitle();
    const current = item && this.#sourceDb?.(item.id);
    const loading = !!item && current?.baseId !== item.id;
    const surfaces = [this.#heading, this.#properties];
    const release = () => {
      for (const el of surfaces) {
        el.removeClass('is-awaiting-fields');
        el.setCssStyles({ minHeight: '' });
      }
    };
    if (loading) {
      for (const el of surfaces) {
        const height = el.offsetHeight;
        if (height) {
          el.setCssStyles({ minHeight: `${height}px` });
          el.addClass('is-awaiting-fields');
        }
      }
    } else release();
    this.#fieldsOff?.();
    this.#heading.empty();
    this.#properties.empty();
    this.#fieldsOff = undefined;
    this.#heading.inert = this.#properties.inert = draft.published;
    this.#create.disabled = !item && !draft.published;
    if (draft.published) {
      const label = taskText('finishCreating');
      if (Platform.isPhone) this.#create.setAttr('aria-label', label);
      else this.#create.setText(label);
    }
    this.#preview.empty();
    const epoch = ++this.#previewEpoch;
    if (item) {
      const draw = (db: Db): void => {
        const folds = this.#folds.get(item.id) ?? new Map<string, boolean>();
        this.#folds.set(item.id, folds);
        this.#fieldsOff = drawDraftProperties(
          this.app,
          draft,
          db,
          revealProperty && layout.hidden.includes(revealProperty)
            ? { ...layout, hidden: layout.hidden.filter((prop) => prop !== revealProperty) }
            : layout,
          this.#heading,
          this.#properties,
          folds,
          this.scope,
        );
        if (revealProperty) this.#focusInvalid(revealProperty);
      };
      if (current?.baseId === item.id) draw(current);
      else {
        // Another base may be selected, or the window dismissed, while its native .base outline is read.
        this.#create.disabled = true;
        void baseDb(this.app, draft.store, item.id, () => {})
          .then(({ db }) => {
            if (epoch !== this.#previewEpoch) return;
            release();
            draw(db);
            this.#create.disabled = false;
          })
          .catch((error: unknown) => {
            if (epoch === this.#previewEpoch) {
              release();
              this.#error.setText(error instanceof Error ? error.message : String(error));
            }
          });
      }
    }
    if (item && draft.templateName) {
      const template = this.#preview.createDiv({
        cls: 'buba-mine-draft-template-name',
        text: taskText('templateFrom', { name: draft.templateName }),
      });
      void draft.templateBody().then(
        (body) => {
          if (epoch === this.#previewEpoch && body)
            this.#preview.createDiv({ cls: 'buba-mine-draft-template-body', text: body });
        },
        () => {
          if (epoch === this.#previewEpoch) template.setText(taskText('templateUnreadable'));
        },
      );
    }
  }

  #pickSource(): void {
    if (this.#saving || this.#draft.published || this.#picker) return;
    // Sources and permissions can change while the unsubmitted page is open.
    if (!this.#draft.canChooseSource) {
      this.#draft.select(this.#draft.baseId);
      this.#refresh();
      return;
    }
    const items = this.#draft.availableSources();
    if (this.#draft.baseId && !items.some((item) => item.id === this.#draft.baseId)) {
      this.#draft.select(null);
      this.#refresh();
      this.#error.setText(taskText('noWritableSource'));
    }
    const picker = new Popover(this.app, this.#source, 'buba-base-picker buba-mine-draft-picker', 340);
    picker.el.setAttrs({ role: 'dialog', 'aria-label': taskText('chooseBase') });
    this.#picker = picker;
    this.#source.setAttr('aria-expanded', 'true');
    picker.backTo = this.#source;
    const stopScrollEdges = renderBaseList(picker.el, items, {
      checked: this.#draft.baseId ?? undefined,
      fadeScrollEdges: true,
      onPick: (item) => {
        picker.close();
        this.#draft.select(item.id);
        this.#refresh();
        const selected = this.#draft.baseId === item.id;
        this.#error.setText(selected ? '' : taskText('noWritableSource'));
        if (selected && !Platform.isPhone) this.#title.focus({ preventScroll: true });
      },
    });
    picker.onClose = () => {
      stopScrollEdges?.();
      this.#picker = null;
      this.#source.setAttr('aria-expanded', 'false');
    };
    picker.reposition();
  }

  #focusInvalid(prop: string): boolean {
    const field = [...this.#page.querySelectorAll<HTMLElement>('[data-prop]')].find(
      (el) => el.dataset.prop === prop,
    );
    const invalid = field?.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-invalid="true"]');
    if (!invalid) return false;
    // Folded groups keep their live editor and unfinished input. Reveal it before native validation takes focus.
    const block = invalid.closest('.buba-base-page-propsblock');
    const group = invalid.closest('.buba-base-page-group');
    for (const head of [
      block?.querySelector<HTMLElement>('.buba-base-page-props-head'),
      group?.querySelector<HTMLElement>('.buba-base-page-group-head'),
    ]) {
      if (head?.getAttribute('aria-expanded') === 'false') head.click();
    }
    invalid.focus();
    invalid.reportValidity();
    return true;
  }

  async #submit(): Promise<void> {
    if (this.#saving || this.#create.disabled || this.#confirming) return;
    const invalid = invalidMineDraftIssue(this.#draft);
    if (invalid) {
      if (!this.#focusInvalid(invalid.prop)) {
        // The base layout may now hide a previously edited field. Reveal it in this draft for correction.
        this.#error.setText(invalid.message);
        this.#refresh(invalid.prop);
      }
      return;
    }
    this.#saving = true;
    this.contentEl.inert = true;
    this.contentEl.setAttr('aria-busy', 'true');
    this.#error.empty();
    try {
      await this.#draft.submit();
    } catch (error) {
      this.#refresh();
      this.#error.setText(error instanceof Error ? error.message : String(error));
      return;
    } finally {
      this.#saving = false;
      this.contentEl.inert = false;
      this.contentEl.removeAttribute('aria-busy');
    }
    super.close();
  }

  onHistoryBack(): void {
    this.close();
  }

  override close(): void {
    if (this.#saving || this.#confirming) return;
    if (this.#picker) {
      this.#picker.close();
      return;
    }
    const discard = () => {
      this.#draft.cancel();
      super.close();
    };
    if ((!this.#draft.dirty && !hasInvalidMineDraftField(this.#draft)) || this.#draft.published) {
      discard();
      return;
    }
    this.#confirming = true;
    const returnFocus = this.contentEl.ownerDocument.activeElement as HTMLElement | null;
    new ChoiceModal(
      this.app,
      taskText('discardDraft'),
      [],
      [{ text: taskText('discard'), value: true, main: 'danger' }],
      (answer) => {
        this.#confirming = false;
        if (answer) discard();
        else if (returnFocus && this.contentEl.contains(returnFocus))
          returnFocus.focus({ preventScroll: true });
      },
      [],
      taskText('returnToDraft'),
    ).open();
  }

  override onClose(): void {
    this.#previewEpoch++;
    this.#picker?.close();
    this.#fieldsOff?.();
    this.#keyboardOff?.();
    this.#size?.disconnect();
    this.contentEl.empty();
    this.#done();
  }
}

/** Resolves when the composer closes. The caller can reveal a saved row in its originating view. */
export function openMineDraft(app: App, draft: MineTaskDraft, sourceDb?: SourceDb): Promise<void> {
  return new Promise((done) => new MineDraftModal(app, draft, done, sourceDb).open());
}
