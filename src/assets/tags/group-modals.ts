// Dialogs of the "All tags" menu: confirmation, a name (new group name or new tag name), and picking a group
// for a tag. Obsidian's `Modal` and `SuggestModal` (https://docs.obsidian.md/Plugins/User+interface/Modals),
//                                                                                                                      
//                                                                                                                 
// names are rendered as text only.
import { ButtonComponent, Modal, SuggestModal, TextComponent, type App } from 'obsidian';
import { t } from '../../core/i18n/dict/tags.ts';
import type { ColorValue } from '../../core/color/value.ts';
import {
  groupChoices,
  type GroupChoice,
  type GroupInfo,
  type MoveChoice,
} from '../../core/tags/group-plan.ts';
import { shortName } from '../../core/tags/groups.ts';
import { colorCss } from '../../core/color/value.ts';
import { renderOptionChip } from '../../platform/ui/chip.ts';
import { barTarget } from '../../platform/ui/bar-button.ts';
import { textButton } from '../../platform/ui/text-button.ts';
import '../inspector/tags-rating.css';
import './name-modal.css';
import { markBubaModal } from '../../platform/ui/buba-modal.ts';

/**
 * Confirmation: lines of text, an action button and "Cancel"; closing without a choice does nothing.
 * `warning` marks an irreversible action, like Obsidian's delete dialog: "Cancel" first, the action as a red
 * button (`setDestructive().setCta()`, as in "Delete files" in src/assets/actions/menu-items.ts). It mimics
 * Obsidian's confirmation dialog: `mod-confirmation` on `containerEl` and `mod-cancel` on "Cancel", as
 * `ConfirmationModal` and `setCancel` set them (both 1.13+ only). On iPhone these make the dialog a bottom sheet without the close button and with "Cancel" at the
 * bottom (Obsidian's app.css, `.is-mobile` and `.is-phone` rules); on desktop these classes have no rules.
 * Buttons are a row in `modalEl` after `contentEl`, as in `ConfirmationModal` and the "What Obsidian needs"
 * dialog (src/assets/settings/setup-window.ts): full width on phones; the row is removed on close.
 */
export class ConfirmModal extends Modal {
  readonly #title: string;
  readonly #lines: readonly string[];
  readonly #action: string;
  readonly #run: () => void;
  readonly #warning: boolean;
  #buttons: HTMLElement | null = null;

  constructor(
    app: App,
    title: string,
    lines: readonly string[],
    action: string,
    run: () => void,
    warning = false,
  ) {
    super(app);
    markBubaModal(this);
    this.#title = title;
    this.#lines = lines;
    this.#action = action;
    this.#run = run;
    this.#warning = warning;
    this.containerEl.addClass('mod-confirmation');
  }

  override onOpen(): void {
    this.setTitle(this.#title);
    for (const line of this.#lines) this.contentEl.createEl('p', { text: line });
    const buttons = (this.#buttons = this.modalEl.createDiv({ cls: 'modal-button-container' }));
    const cancel = () =>
      new ButtonComponent(buttons)
        .setButtonText(t('cancel'))
        .setClass('mod-cancel')
        .onClick(() => this.close());
    if (this.#warning) cancel();
    const action = new ButtonComponent(buttons).setButtonText(this.#action).onClick(() => {
      this.close();
      this.#run();
    });
    if (this.#warning) action.setDestructive().setCta();
    else {
      action.setCta();
      cancel();
    }
  }

  override onClose(): void {
    this.contentEl.empty();
    this.#buttons?.remove();
    this.#buttons = null;
  }
}

/* 
                                                                                                             
                                                                                                            
                                                                                                              
                                                                                                           
                                                                                              
 */
export class MoveChoiceModal extends Modal {
  readonly #title: string;
  readonly #lines: readonly string[];
  readonly #choices: readonly MoveChoice[];
  readonly #color: (tag: string) => ColorValue | null;
  readonly #run: (kept: readonly string[]) => void;
  readonly #kept: string[];
  #buttons: HTMLElement | null = null;

  constructor(
    app: App,
    title: string,
    lines: readonly string[],
    choices: readonly MoveChoice[],
    color: (tag: string) => ColorValue | null,
    run: (kept: readonly string[]) => void,
  ) {
    super(app);
    markBubaModal(this);
    this.#title = title;
    this.#lines = lines;
    this.#choices = choices;
    this.#color = color;
    this.#run = run;
    this.#kept = choices.map((choice) => choice.kept);
    this.containerEl.addClass('mod-confirmation');
  }

  override onOpen(): void {
    this.setTitle(this.#title);
    for (const line of this.#lines) this.contentEl.createEl('p', { text: line });
    const shown = this.#choices.slice(0, MOVE_CHOICE_ROWS);
    const list = this.contentEl.createDiv({ cls: 'buba-move-choices' });
    shown.forEach((choice, at) => {
      const row = list.createDiv({ cls: 'buba-move-choice' });
      const tags = row.createDiv({ cls: 'buba-tags' });
      const chips = choice.tags.map((tag) => {
        const color = this.#color(tag);
        const { chip } = renderOptionChip(tags, {
          cls: 'buba-tag',
          label: shortName(tag),
          labelClass: 'buba-tag-name',
          color: colorCss(color),
          colorValue: color,
          attr: { role: 'button', 'aria-label': tag },
        });
        barTarget(chip, { keepLook: true });
        chip.addEventListener('click', () => {
          const kept = this.#kept[at];
          this.#kept[at] =
            tag === kept && choice.tags.length === 2
              ? (choice.tags.find((other) => other !== tag) ?? tag)
              : tag;
          paint();
        });
        return chip;
      });
      const paint = () =>
        chips.forEach((chip, n) => {
          const kept = choice.tags[n] === this.#kept[at];
          chip.toggleClass('is-dropped', !kept);
          chip.setAttr('aria-pressed', String(kept));
        });
      paint();
      row.createSpan({
        cls: 'buba-move-choice-count',
        text: t('choiceFiles', { count: choice.paths.length }),
      });
    });
    const rest = this.#choices.length - shown.length;
    if (rest > 0) this.contentEl.createEl('p', { text: t('choiceRest', { count: rest }) });
    const buttons = (this.#buttons = this.modalEl.createDiv({ cls: 'modal-button-container' }));
    new ButtonComponent(buttons)
      .setButtonText(t('move'))
      .setCta()
      .onClick(() => {
        this.close();
        this.#run([...this.#kept]);
      });
    new ButtonComponent(buttons)
      .setButtonText(t('cancel'))
      .setClass('mod-cancel')
      .onClick(() => this.close());
  }

  override onClose(): void {
    this.contentEl.empty();
    this.#buttons?.remove();
    this.#buttons = null;
  }
}

/** Rows of `MoveChoiceModal`; the rest keep the tag written last and are one line. */
const MOVE_CHOICE_ROWS = 8;

/* 
                                                                                                                        
                                                                                                               
                                                                                                                    
                                                                                                                  
                                                                                                           
 */
export class NameModal extends Modal {
  readonly #title: string;
  readonly #value: string;
  readonly #button: string;
  readonly #submit: (text: string) => boolean;
  readonly #label: string;
  #input: TextComponent | null = null;

  constructor(
    app: App,
    title: string,
    value: string,
    button: string,
    submit: (text: string) => boolean,
    label = t('newName'),
  ) {
    super(app);
    markBubaModal(this);
    this.#title = title;
    this.#value = value;
    this.#button = button;
    this.#submit = submit;
    this.#label = label;
  }

  override onOpen(): void {
    this.setTitle(this.#title);
    this.modalEl.addClass('buba-name-modal');
    this.#input = new TextComponent(this.contentEl).setValue(this.#value);
    this.#input.inputEl.addClass('buba-name-field');
    this.#input.inputEl.setAttr('aria-label', this.#label);
    const foot = this.contentEl.createDiv({ cls: 'buba-name-foot' });
    textButton(foot, t('cancel'), 'quiet', { foot: true, onClick: () => this.close() });
    textButton(foot, this.#button, 'main', { foot: true, onClick: () => this.#done() });
    this.scope.register([], 'Enter', (evt) => {
      if (evt.isComposing) return;
      this.#done();
      return false;
    });
    this.#input.inputEl.select();
  }

  override onClose(): void {
    this.contentEl.empty();
  }

  #done(): void {
    if (this.#submit(this.#input?.getValue() ?? '')) this.close();
  }
}

/** Picks a group for a tag: existing groups with tag counts, plus "New group "…"" from the typed text. */
export class GroupPickModal extends SuggestModal<GroupChoice> {
  readonly #groups: readonly GroupInfo[];
  readonly #current: string | null;
  readonly #choose: (group: string) => void;

  constructor(
    app: App,
    groups: readonly GroupInfo[],
    current: string | null,
    choose: (group: string) => void,
  ) {
    super(app);
    this.#groups = groups;
    this.#current = current;
    this.#choose = choose;
    this.setPlaceholder(t('groupPickPlaceholder'));
    this.emptyStateText = t('groupPickEmpty');
  }

  override getSuggestions(query: string): GroupChoice[] {
    return groupChoices(query, this.#groups, this.#current);
  }

  override renderSuggestion(item: GroupChoice, el: HTMLElement): void {
    el.addClass('mod-complex', 'buba-menu-option-lines');
    const title = el
      .createDiv({ cls: 'suggestion-content' })
      .createDiv({ cls: 'suggestion-title buba-menu-option-title' });
    if (item.isNew) {
      title.setText(t('newGroupChoice', { group: item.name }));
      return;
    }
    title.setText(item.name);
    el.createDiv({ cls: 'suggestion-aux buba-menu-option-aux' }).createSpan({
      cls: 'suggestion-flair',
      text: String(item.tags),
    });
  }

  override onChooseSuggestion(item: GroupChoice): void {
    this.#choose(item.name);
  }
}
