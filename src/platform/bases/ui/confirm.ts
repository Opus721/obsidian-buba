// Obsidian's confirmation dialog for the record interface (moved out of the section's actions, section-actions.ts,
// so the shared interface does not reach into the section): Cancel and one or more answers, and `confirm` — a
// yes-or-no question with one red button. The buttons follow the owner's rule — no border, no outline (confirm.css).
import { ButtonComponent, Modal, type App } from 'obsidian';
import { t } from '../../../core/i18n/dict/bases.ts';
import './confirm.css';
import { markBubaModal } from '../../ui/buba-modal.ts';

/** A button of a confirmation: its text and what it answers; `main` is the red or accent one. */
export interface Choice<T> {
  text: string;
  value: T;
  main?: 'danger' | 'cta';
}

/**
 * Obsidian's confirmation dialog (`mod-confirmation`): Cancel and one or more answers. Esc, a close and Cancel
 * answer `null`. The buttons follow the owner's rule — no border, no outline (confirm.css).
 */
export class ChoiceModal<T> extends Modal {
  #answer: T | null = null;
  readonly heading: string;
  readonly lines: readonly string[];
  readonly choices: readonly Choice<T>[];
  readonly done: (answer: T | null) => void;
  readonly list: readonly string[];
  readonly cancelText: string;

  constructor(
    app: App,
    heading: string,
    lines: readonly string[],
    choices: readonly Choice<T>[],
    done: (answer: T | null) => void,
    list: readonly string[] = [],
    cancelText = t('cancel'),
  ) {
    super(app);
    markBubaModal(this);
    this.heading = heading;
    this.lines = lines;
    this.choices = choices;
    this.done = done;
    this.list = list;
    this.cancelText = cancelText;
    this.containerEl.addClass('mod-confirmation', 'buba-section-confirm-host');
    this.modalEl.addClass('buba-section-confirm');
  }

  override onOpen(): void {
    this.setTitle(this.heading);
    for (const line of this.lines) this.contentEl.createEl('p', { text: line });
    if (this.list.length) {
      const ul = this.contentEl.createEl('ul', { cls: 'buba-section-confirm-list' });
      for (const item of this.list) ul.createEl('li', { text: item });
    }
    const buttons = this.modalEl.createDiv({ cls: 'modal-button-container' });
    new ButtonComponent(buttons)
      .setButtonText(this.cancelText)
      .setClass('mod-cancel')
      .onClick(() => this.close());
    for (const choice of this.choices) {
      const b = new ButtonComponent(buttons).setButtonText(choice.text).onClick(() => {
        this.#answer = choice.value;
        this.close();
      });
      if (choice.main === 'danger') b.setDestructive().setCta();
      else if (choice.main === 'cta') b.setCta();
    }
    // Obsidian puts the focus on the first button, and its ring reads as an outline on Cancel: the dialog
    // itself takes the focus (Esc still closes it); Tab goes to the buttons, with the ring, as anywhere.
    this.modalEl.tabIndex = -1;
    window.setTimeout(() => this.modalEl.focus(), 0);
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.#answer);
  }
}

/** A yes-or-no confirmation with one red button; `no` — closed without it. */
export function confirm(
  app: App,
  heading: string,
  lines: readonly string[],
  button: string,
  yes: () => void,
  list: readonly string[] = [],
  no?: () => void,
): void {
  new ChoiceModal(
    app,
    heading,
    lines,
    [{ text: button, value: true, main: 'danger' }],
    (a) => {
      if (a) yes();
      else no?.();
    },
    list,
  ).open();
}
