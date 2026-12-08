//                                                                                                               
// «Role of the base». It names this vault, the service's address as the link gives it, and what will go; nothing
// happens until «Connect» is pressed. While the pairing runs both buttons wait; the outcome is a notice.
import { Modal, Notice, Setting, ButtonComponent, type App } from 'obsidian';
import { t } from '../core/i18n/dict/bases-agents.ts';
import type { PairLink } from '../core/link/pair-link.ts';
import type { PairError, PairResult } from '../platform/bases/service/pairing.ts';
import { AGENTS_FILE } from '../platform/bases/service/state.ts';
import { markBubaModal } from '../platform/ui/buba-modal.ts';

/** The notice of a refused pairing. */
export function pairErrorText(error: PairError, vault: string): string {
  switch (error) {
    case 'already':
      return t('pairAlready');
    case 'other-vault':
      return t('pairOtherVault', { vault });
    case 'unreadable':
      return t('pairUnreadable', { path: AGENTS_FILE });
    case 'key':
      return t('pairKeyFailed');
    case 'vault-file':
      return t('pairVaultFile', { path: AGENTS_FILE });
    case 'network':
      return t('pairNetwork');
    case 'unavailable':
      return t('pairUnavailable');
    case 'refused':
      return t('pairRefused');
    case 'not-service':
      return t('pairNotService');
  }
}

export class PairModal extends Modal {
  readonly #link: PairLink;
  readonly #connect: () => Promise<PairResult>;
  readonly #replacement: string | undefined;
  #busy = false;

  constructor(app: App, link: PairLink, connect: () => Promise<PairResult>, replacement?: string) {
    super(app);
    markBubaModal(this);
    this.#link = link;
    this.#connect = connect;
    this.#replacement = replacement;
    this.modalEl.addClass('buba-pair-window');
  }

  override onOpen(): void {
    const el = this.contentEl;
    const vault = this.app.vault.getName();
    this.setTitle(t(this.#replacement ? 'pairChangeTitle' : 'pairTitle'));
    if (this.#replacement)
      el.createEl('p', { text: t('pairChangeText', { vault, current: this.#replacement }) });
    el.createEl('p', { text: t('pairIntro') });
    new Setting(el).setName(t('pairVault')).controlEl.createSpan({ text: vault });
    new Setting(el).setName(t('pairService')).controlEl.createSpan({ text: this.#link.address.url });
    new Setting(el).setName(t('pairWhat')).setDesc(t('pairWhatDesc'));

    const buttons = this.modalEl.createDiv({ cls: 'modal-button-container' });
    const cancel = new ButtonComponent(buttons).setButtonText(t('pairCancel')).onClick(() => this.close());
    const connect = new ButtonComponent(buttons)
      .setButtonText(t(this.#replacement ? 'pairChange' : 'pairConnect'))
      .setCta()
      .setDisabled(!!this.#replacement)
      .onClick(() => {
        if (this.#busy) return;
        this.#busy = true;
        cancel.setDisabled(true);
        connect.setDisabled(true).setButtonText(t('pairBusy'));
        void this.#connect()
          .then(
            (result) => {
              if (result.ok) new Notice(t('pairDone', { address: result.state.url }));
              else new Notice(pairErrorText(result.error, vault), 0);
              if (result.recovery) new Notice(t('pairBindingRecovery', { path: result.recovery }), 0);
            },
            (error: unknown) => {
              console.error('Buba: pairing with the agents’ service failed', error);
              new Notice(t('pairNetwork'), 0);
            },
          )
          .finally(() => this.close());
      });
    if (this.#replacement) {
      new Setting(el)
        .setName(t('pairChangeConfirm'))
        .addToggle((toggle) => toggle.onChange((confirmed) => connect.setDisabled(!confirmed || this.#busy)));
    }
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
