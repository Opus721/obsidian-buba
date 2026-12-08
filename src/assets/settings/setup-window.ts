// "What Obsidian needs" window: new recommendations at `onLayoutReady` (src/core/settings/setup.ts), shown
// again by a button in the Buba settings. Only the buttons record "shown": the close button, Esc and a tap
// outside record nothing. It is an Obsidian confirmation modal (`mod-confirmation`): at the bottom and
// without a close button on a phone, buttons in a row in `modalEl`, like Obsidian's confirmation dialogs. The
// window changes the user's Obsidian settings, so no button has focus on open, as in Obsidian's settings
// window: Enter and Space do nothing until the user clicks or tabs to a button.
import { ButtonComponent, Modal, Notice, type App, type Plugin } from 'obsidian';
import { t } from '../../core/i18n/dict/settings.ts';
import {
  enabling,
  recommendPlan,
  setupPlan,
  type Recommendation,
  type SetupItem,
} from '../../core/settings/setup.ts';
import { JOURNAL_DIR } from '../../core/storage/types.ts';
import { linksSettingAnswered, saveLinksSettingAnswer } from '../../platform/files/links-setting.ts';
import {
  applyRecommendation,
  coreFlag,
  enableCoreFlag,
  markShown,
  recommendedValues,
  shownItems,
} from '../../platform/setup.ts';
import { groupTitle } from '../../platform/ui/section-title.ts';
import './setup-window.css';
import { markBubaModal } from '../../platform/ui/buba-modal.ts';

type Copy = { title: string; help: string; path: string };

/** Paths use Obsidian's own setting names; the service folder stays in its original spelling. */
const TEXT: Record<SetupItem | Recommendation, () => Copy> = {
  alwaysUpdateLinks: () => ({
    title: t('setupLinksTitle'),
    help: t('setupLinksHelp'),
    path: t('setupLinksPath'),
  }),
  showUnsupportedFiles: () => ({
    title: t('setupFilesTitle'),
    help: t('setupFilesHelp', { folder: JOURNAL_DIR }),
    path: t('setupFilesPath'),
  }),
  sync: () => ({
    title: t('setupSyncTitle'),
    help: t('setupSyncHelp', { folder: JOURNAL_DIR }),
    path: t('setupSyncPath'),
  }),
  attachmentsHere: () => ({
    title: t('setupAttachmentsTitle'),
    help: t('setupAttachmentsHelp'),
    path: t('setupAttachmentsPath'),
  }),
  notesHere: () => ({
    title: t('setupNotesTitle'),
    help: t('setupNotesHelp'),
    path: t('setupNotesPath'),
  }),
};

const windows = new WeakMap<App, SetupModal>();

function showSetupWindow(app: App, items: SetupItem[], recommended: Recommendation[]): void {
  windows.get(app)?.close();
  const modal = new SetupModal(app, items, recommended, () => windows.delete(app));
  windows.set(app, modal);
  modal.open();
}

/** Explicit re-check: the settings that are off now and the Sync reminder, regardless of earlier answers. */
export function openSetupWindow(app: App): void {
  showSetupWindow(
    app,
    setupPlan({
      shown: [],
      links: coreFlag(app, 'alwaysUpdateLinks'),
      linksAnswered: false,
      unsupported: coreFlag(app, 'showUnsupportedFiles'),
    }),
    recommendPlan([], recommendedValues(app)),
  );
}

export function registerSetupWindow(plugin: Plugin): void {
  const { app } = plugin;
  app.workspace.onLayoutReady(() => {
    const items = setupPlan({
      shown: shownItems(app),
      links: coreFlag(app, 'alwaysUpdateLinks'),
      linksAnswered: linksSettingAnswered(app),
      unsupported: coreFlag(app, 'showUnsupportedFiles'),
    });
    const recommended = recommendPlan(shownItems(app), recommendedValues(app));
    if (!items.length && !recommended.length) return;
    showSetupWindow(app, items, recommended);
  });
  // The plugin was disabled while the window is open: it closes without an answer.
  plugin.register(() => windows.get(app)?.close());
}

type Answer = 'enable' | 'decline' | 'seen';

class SetupModal extends Modal {
  readonly #items: SetupItem[];
  readonly #recommended: Recommendation[];
  /** Recommendations ticked: all at first, the person unticks what they don't want. */
  readonly #ticked = new Set<Recommendation>();
  readonly #closed: () => void;
  #answer: Answer | null = null;
  #buttons: HTMLElement | null = null;
  /*                                                                         */
  #required: HTMLElement | null = null;
  #recommendTitle: HTMLElement | null = null;
  readonly #ticks = new Map<Recommendation, HTMLInputElement>();
  /*                                                                            */
  readonly #groupsDone = new Set<'required' | 'recommended'>();

  constructor(app: App, items: SetupItem[], recommended: Recommendation[], closed: () => void) {
    super(app);
    markBubaModal(this);
    this.#items = items;
    this.#recommended = recommended;
    for (const id of recommended) this.#ticked.add(id);
    this.#closed = closed;
  }

  // With a physical keyboard Obsidian 1.12–1.14 focuses the first button right after `onOpen`, inside
  // `open()`.
  override open(): void {
    super.open();
    const focused = this.modalEl.doc.activeElement as HTMLElement | SVGElement | null;
    if (focused && this.modalEl.contains(focused)) focused.blur();
  }

  override onOpen(): void {
    this.containerEl.addClass('mod-confirmation');
    this.modalEl.addClass('buba-setup');
    this.setTitle(t('groupObsidian'));
    //                                                                                                                     
    //                                                                                                                
    if (this.#items.length) {
      const enable = enabling(this.#items).length
        ? { text: t('setupEnableAll'), onClick: () => void this.#enableRequired() }
        : undefined;
      this.#required = groupTitle(this.contentEl, t('setupRequired'), 'buba-setup-group', {
        first: true,
        action: enable,
      });
      for (const item of this.#items) {
        const row = this.contentEl.createDiv({ cls: 'buba-setup-item' });
        const { title, help, path } = TEXT[item]();
        row.createDiv({ cls: 'buba-setup-title', text: title });
        row.createDiv({ cls: 'buba-setup-help', text: help });
        row.createDiv({ cls: 'buba-setup-path', text: path });
      }
    }
    if (this.#recommended.length) {
      this.#recommendTitle = groupTitle(this.contentEl, t('setupRecommend'), 'buba-setup-group', {
        first: !this.#items.length,
        action: { text: t('setupEnableAll'), onClick: () => void this.#enableRecommended() },
      });
      for (const id of this.#recommended) {
        const { title, help, path } = TEXT[id]();
        const row = this.contentEl.createDiv({ cls: 'buba-setup-item buba-setup-recommend' });
        const label = row.createEl('label', { cls: 'buba-setup-choice' });
        const tick = label.createEl('input', {
          type: 'checkbox',
          cls: 'buba-square-check',
          attr: { 'aria-describedby': 'buba-setup-help-' + id + ' buba-setup-path-' + id },
        });
        label.createSpan({ cls: 'buba-setup-title', text: title });
        row.createDiv({ cls: 'buba-setup-help', text: help, attr: { id: 'buba-setup-help-' + id } });
        row.createDiv({ cls: 'buba-setup-path', text: path, attr: { id: 'buba-setup-path-' + id } });
        tick.checked = true;
        this.#ticks.set(id, tick);
        tick.addEventListener('change', () => {
          if (tick.checked) this.#ticked.add(id);
          else this.#ticked.delete(id);
        });
      }
    }
    this.contentEl.createEl('p', { cls: 'buba-setup-later', text: t('setupLater') });
    const buttons = (this.#buttons = this.modalEl.createDiv({ cls: 'modal-button-container' }));
    if (enabling(this.#items).length || this.#recommended.length) {
      new ButtonComponent(buttons)
        .setButtonText(t('enable'))
        .setCta()
        .onClick(() => this.#choose('enable'));
      new ButtonComponent(buttons)
        .setButtonText(t('setupDecline'))
        .setClass('mod-cancel')
        .onClick(() => this.#choose('decline'));
    } else {
      new ButtonComponent(buttons)
        .setButtonText(t('setupGotIt'))
        .setCta()
        .onClick(() => this.#choose('seen'));
    }
  }

  override onClose(): void {
    this.contentEl.empty();
    this.#buttons?.remove();
    this.#buttons = null;
    this.#closed();
  }

  /*                                                                     */
  #done(title: HTMLElement | null): void {
    const action = title?.querySelector<HTMLElement>('.buba-group-title-action');
    if (!action) return;
    action.setText(t('setupEnabledAll'));
    action.addClass('is-done');
    action.removeAttribute('role');
  }

  /*                                                                                                */
  async #enableRequired(): Promise<void> {
    if (this.#answer || this.#groupsDone.has('required')) return;
    this.#groupsDone.add('required');
    const { app } = this;
    const keys = enabling(this.#items);
    markShown(app, this.#items);
    if (this.#items.includes('alwaysUpdateLinks')) saveLinksSettingAnswer(app, 'enable');
    let failed = false;
    for (const key of keys)
      if (coreFlag(app, key) !== true && !(await enableCoreFlag(app, key))) failed = true;
    new Notice(t(failed ? 'setupFailed' : 'setupDone'));
    this.#done(this.#required);
  }

  /*                                                                               */
  async #enableRecommended(): Promise<void> {
    if (this.#answer || this.#groupsDone.has('recommended')) return;
    this.#groupsDone.add('recommended');
    const { app } = this;
    for (const [id, tick] of this.#ticks) {
      tick.checked = true;
      this.#ticked.add(id);
    }
    markShown(app, this.#recommended);
    let failed = false;
    for (const id of this.#recommended) if (!(await applyRecommendation(app, id))) failed = true;
    new Notice(t(failed ? 'setupFailed' : 'setupDone'));
    this.#done(this.#recommendTitle);
  }

  async #choose(answer: Answer): Promise<void> {
    if (this.#answer) return;
    this.#answer = answer;
    const { app } = this;
    //                                                                                          
    const items = this.#groupsDone.has('required') ? [] : this.#items;
    const ticked = this.#groupsDone.has('recommended')
      ? []
      : this.#recommended.filter((id) => this.#ticked.has(id));
    markShown(app, [...this.#items, ...this.#recommended]);
    if (answer !== 'seen' && items.includes('alwaysUpdateLinks')) saveLinksSettingAnswer(app, answer);
    this.close();
    if (answer !== 'enable') return;
    // Read the value at "Enable" time: Sync may have brought app.json while the window was open; a flag that
    // is already on is not written.
    let failed = false;
    for (const key of enabling(items))
      if (coreFlag(app, key) !== true && !(await enableCoreFlag(app, key))) failed = true;
    for (const id of ticked) if (!(await applyRecommendation(app, id))) failed = true;
    if (enabling(items).length || ticked.length) new Notice(t(failed ? 'setupFailed' : 'setupDone'));
  }
}
