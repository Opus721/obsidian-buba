//                                                                                                                      
// «History of changes», seen once the vault is paired with the agents' service (or the base is open already). Turning it
// on asks first in a window that says what will go; turning it off is at once. Only a person changes it: no command and
// no answer of the service calls `setAgentsOpen`.
//
// The act writes two things: the record of the person's act for this base's id outside its folder (`opened.ts`, the rule
//                                                                                                                       
// so the order matters only for what a failure leaves: opening writes the record first, closing `base.json` first.
import { ButtonComponent, Modal, Notice, Setting, type App } from 'obsidian';
import type { BaseInfo } from '../core/bases/base.ts';
import { t } from '../core/i18n/dict/bases-agents-open.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { OpenRecordNewer, writeOpened, type OpenFiles } from '../platform/bases/service/opened.ts';
import type { BaseSettingsContext, BaseSettingsRows } from '../platform/bases/ui/role-window.ts';
import { askOldDevices } from '../platform/bases/ui/old-devices.ts';
import { errorText } from '../platform/bases/ui/refused.ts';
import { markBubaModal } from '../platform/ui/buba-modal.ts';
import { ChoiceModal } from '../platform/bases/ui/confirm.ts';
import {
  imagesAllowed,
  intersectCapabilities,
  KNOWN_CAPABILITIES,
  readFeaturePolicy,
  readImagesConsent,
} from '../core/link/features.ts';
import { t as tg } from '../core/i18n/dict/bases-github.ts';
import { t as tm } from '../core/i18n/dict/bases-media.ts';
import { settingsReception, type GithubBaseSettings } from './github-base-settings.ts';

/** A base's info with «open to agents» on or off; a newer build's word for it goes: the person said. */
export function withAgents(info: BaseInfo, on: boolean): BaseInfo {
  const next: BaseInfo = { ...info };
  if (on) next.agents = next.history = true;
  else delete next.agents;
  if (next.unread && 'agents' in next.unread) {
    const { agents: _said, ...rest } = next.unread;
    if (Object.keys(rest).length) next.unread = rest;
    else delete next.unread;
  }
  return next;
}

/** A person's act on the switch: the record of the act and `base.json`. */
export async function setAgentsOpen(
  store: BasesStore,
  files: OpenFiles,
  baseId: string,
  on: boolean,
  device: string,
  now: number = Date.now(),
): Promise<void> {
  store.refuse(baseId, 'structure-write');
  const info = store.base(baseId);
  if (!info) throw new Error(`no base ${baseId}`);
  const at = new Date(now).toISOString();
  if (on) {
    await writeOpened(files, baseId, true, at, device);
    await store.saveBase(withAgents(info, true));
  } else {
    await store.saveBase(withAgents(info, false));
    await writeOpened(files, baseId, false, at, device);
  }
}

export interface SwitchDeps {
  files: OpenFiles;
  device: string;
  /** The records as last read (`opened.ts`); `refresh` reads them again. */
  opened(): ReadonlyMap<string, boolean>;
  refresh(): Promise<void>;
  /** A record this build does not read stands for the base: the switch is not changed here. */
  newerRecord(baseId: string): boolean;
  /** The vault is paired with the service: this device, or another one (`agents.json`). */
  paired(): boolean;
  /** The service's address when this device is paired. */
  serviceUrl(): string | null;
  /** G7 installs the guarded feature writer together with the compatible readers/transport. */
  features?: GithubBaseSettings;
}

/** The rows the window «Role of the base» gets: «Open to agents». */
export function agentsRows(deps: SwitchDeps): BaseSettingsRows {
  return (el, ctx) => {
    const info = ctx.store.base(ctx.baseId);
    if (!info) return;
    const record = deps.opened().get(ctx.baseId);
    const on = info.agents === true && record === true;
    if (!on && !info.agents && record === undefined && !deps.paired()) return;
    const newer = deps.newerRecord(ctx.baseId);
    const row = new Setting(el)
      .setName(t('agentsSwitch'))
      .setDesc(
        newer ? t('agentsSwitchNewer') : info.agents && !on ? t('agentsSwitchCopy') : t('agentsSwitchDesc'),
      );
    row.addToggle((tg) =>
      tg
        .setValue(on)
        .setDisabled(ctx.locked || newer)
        .onChange((next) => {
          if (!next) {
            void act(ctx, deps, false);
            return;
          }
          // Asked first: the window says what goes. Cancel puts the switch back.
          const ask = () =>
            new AgentsOpenModal(ctx.app, info.name, deps.serviceUrl(), (yes) =>
              yes ? void act(ctx, deps, true) : ctx.render(),
            ).open();
          // The history comes on with it: devices with Buba 1.4 are asked about first, as for the history itself.
          askOldDevices(ctx.app, ctx.store, ctx.baseId, t('agentsSwitch'), ask, () => ctx.render());
        }),
    );
    if (deps.features) imagesRows(deps.features)(el, ctx);
  };
}

/** Explicit opt-in beside agent access; a negative action is local immediately, its server receipt is separate. */
export function imagesRows(settings: GithubBaseSettings): BaseSettingsRows {
  return (el, ctx) => {
    const holder = el.createDiv();
    let off: (() => void) | undefined;
    off = settings.port.onChange?.(ctx.baseId, () => {
      off?.();
      if (holder.isConnected) ctx.render();
    });
    void settings.loadImages(ctx.baseId).then(
      ({ snapshot, state }) => {
        if (!holder.isConnected) return;
        const info = ctx.store.base(ctx.baseId);
        if (!info) return;
        const runtime = settings.port.runtime(ctx.baseId);
        const scope = runtime.scope;
        const on = !!scope && imagesAllowed(snapshot.policy, info, scope);
        const policy = readFeaturePolicy(snapshot.policy);
        const consent = policy && readImagesConsent(policy.images);
        const reception = settingsReception(
          snapshot,
          runtime,
          state.kind === 'known' ? state.digest : null,
          'images-v1',
        );
        const canEnable =
          !snapshot.configurationBlocked &&
          !!scope &&
          info.agents === true &&
          state.kind === 'known' &&
          intersectCapabilities(KNOWN_CAPABILITIES, runtime.capabilities).includes('images-v1');
        const detail = snapshot.configurationBlocked
          ? tm('recovery')
          : on
            ? tg(reception)
            : consent?.on
              ? tm('consentNeeded')
              : consent
                ? tm(reception === 'applied' ? 'revoked' : 'revokedPending')
                : tm('off');
        const row = new Setting(holder).setName(tm('images')).setDesc(tm('description'));
        holder.createEl('p', { attr: { role: 'status' }, text: detail });
        const act = async (next: boolean) => {
          try {
            await settings.setImages(ctx.baseId, snapshot, next);
          } catch (error) {
            new Notice(tg('failed', { error: String(error) }));
          } finally {
            ctx.render();
          }
        };
        row.addToggle((toggle) =>
          toggle
            .setValue(on)
            .setDisabled(!on && (ctx.locked || !canEnable))
            .onChange((next) => {
              if (!next) {
                void act(false);
                return;
              }
              new ChoiceModal(
                ctx.app,
                tm('enableTitle'),
                [info.name, tm('description')],
                [{ text: tm('enable'), value: true, main: 'cta' }],
                (yes) => (yes ? void act(true) : ctx.render()),
              ).open();
            }),
        );
        if (!on && consent?.on === true)
          row.addButton((button) => button.setButtonText(tm('revoke')).onClick(() => void act(false)));
      },
      (error) => {
        if (holder.isConnected) holder.createEl('p', { text: tg('failed', { error: String(error) }) });
      },
    );
  };
}

async function act(ctx: BaseSettingsContext, deps: SwitchDeps, on: boolean): Promise<void> {
  const name = ctx.store.baseName(ctx.baseId);
  try {
    await setAgentsOpen(ctx.store, deps.files, ctx.baseId, on, deps.device);
    new Notice(on ? t('agentsOpened', { base: name }) : t('agentsClosed', { base: name }));
  } catch (error) {
    if (!(error instanceof OpenRecordNewer)) console.error('Buba: access of agents not changed', error);
    new Notice(t('agentsFailed', { error: errorText(error) }), 0);
  } finally {
    await deps.refresh().catch(() => undefined);
    ctx.render();
  }
}

/*                                                                                                                  */
export class AgentsOpenModal extends Modal {
  readonly #base: string;
  readonly #url: string | null;
  readonly #done: (yes: boolean) => void;
  #answered = false;

  constructor(app: App, base: string, url: string | null, done: (yes: boolean) => void) {
    super(app);
    markBubaModal(this);
    this.#base = base;
    this.#url = url;
    this.#done = done;
    this.modalEl.addClass('buba-agents-window');
  }

  #answer(yes: boolean): void {
    if (this.#answered) return;
    this.#answered = true;
    this.#done(yes);
  }

  override onOpen(): void {
    const el = this.contentEl;
    this.setTitle(t('agentsTitle'));
    el.createEl('p', { cls: 'buba-modal-subject', text: this.#base });
    el.createEl('p', { text: t('agentsIntro') });
    new Setting(el)
      .setName(t('agentsService'))
      .controlEl.createSpan({ text: this.#url ?? t('agentsServiceAny') });
    new Setting(el).setName(t('agentsWhat')).setDesc(t('agentsWhatDesc'));
    new Setting(el).setName(t('agentsNot')).setDesc(t('agentsNotDesc'));
    new Setting(el).setName(t('agentsClose')).setDesc(t('agentsCloseDesc'));
    const buttons = this.modalEl.createDiv({ cls: 'modal-button-container' });
    new ButtonComponent(buttons).setButtonText(t('agentsCancel')).onClick(() => this.close());
    new ButtonComponent(buttons)
      .setButtonText(t('agentsOpen'))
      .setCta()
      .onClick(() => {
        this.#answer(true);
        this.close();
      });
  }

  override onClose(): void {
    this.contentEl.empty();
    // Closed any other way — the cross, Esc, «Cancel» — is «no».
    this.#answer(false);
  }
}
