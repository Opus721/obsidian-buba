//                                                                                                               
// rows (`Setting`), as a plugin's settings look. A role is turned on here by a person, never by an update: the role,
// the letters of the numbers (offered from the base's name), «For development». With the role on: the letters, the
// switch, «Role incomplete» with «Restore the field», who gives the numbers and «Give numbers from this device»,
// «Turn off the role». A base without a role has «History of changes». The acts are the store's (../role.ts).
import { ButtonComponent, Modal, Notice, Setting, type App } from 'obsidian';
import type { TemplateKind } from '../../../core/bases/base.ts';
import {
  missingParts,
  partName,
  prefixProblem,
  roleKind,
  roleName,
  suggestPrefix,
} from '../../../core/bases/base-role.ts';
import { numberText } from '../../../core/bases/log/numbers.ts';
import { LOG_DIR } from '../../../core/bases/log/parts.ts';
import { basePaths } from '../../../core/bases/paths.ts';
import { t as tr } from '../../../core/i18n/dict/bases-roles.ts';
import { markBubaModal } from '../../ui/buba-modal.ts';
import {
  disableDev,
  disableRole,
  enableDev,
  enableRole,
  holdNumbers,
  numberHolder,
  restoreRole,
  setHistory,
  setLetters,
  vaultPrefixes,
} from '../role.ts';
import type { BasesStore } from '../store.ts';
import { confirm } from './confirm.ts';
import { dropdown } from './popover.ts';
import { errorText } from './refused.ts';
import { askOldDevices } from './old-devices.ts';

const KINDS: readonly TemplateKind[] = ['tasks', 'projects', 'areas'];

/** What rows another module adds to the window are drawn with. */
export interface BaseSettingsContext {
  app: App;
  store: BasesStore;
  baseId: string;
  /** A base of a newer Buba: nothing is changed here. */
  locked: boolean;
  /** Draws the window again (after an act, or to put a switch back). */
  render: () => void;
}

/*                                                                                                        */
export type BaseSettingsRows = (el: HTMLElement, ctx: BaseSettingsContext) => void;
let extraRows: BaseSettingsRows | null = null;

/** Sets the rows other modules add; the returned function takes them away. */
export function setBaseSettingsRows(rows: BaseSettingsRows): () => void {
  extraRows = rows;
  return () => {
    if (extraRows === rows) extraRows = null;
  };
}

export class RoleWindow extends Modal {
  readonly #store: BasesStore;
  readonly #baseId: string;
  /** The role picked while none is on, and what goes with it when it is turned on. */
  #kind: TemplateKind | null = null;
  #letters = '';
  #dev = false;
  #busy = false;
  #renderId = 0;
  #footer: HTMLElement | null = null;
  #enableButton: ButtonComponent | null = null;
  #off: (() => void) | null = null;
  /** The lost role was offered (picked in the list) once: the person's own pick is not overridden after. */
  #offered = false;

  constructor(app: App, store: BasesStore, baseId: string) {
    super(app);
    markBubaModal(this);
    this.#store = store;
    this.#baseId = baseId;
    this.modalEl.addClass('buba-role-window');
  }

  override onOpen(): void {
    const info = this.#store.base(this.#baseId);
    this.#kind = info ? roleKind(info) : null;

    // Another device or the explorer changes the base: the window shows it as it is now.
    this.#off = this.#store.onChange((id) => {
      if (id === this.#baseId && !this.#busy) void this.#render();
    });
    this.#footer = this.modalEl.createDiv({ cls: 'modal-button-container' });
    void this.#render();
  }

  override onClose(): void {
    this.#off?.();
    this.#renderId++;
    this.#footer?.remove();
    this.#footer = null;
    this.#enableButton = null;
    this.contentEl.empty();
  }

  /** One act at a time; a refusal is told with its reason and the window shows the base as it is. */
  async #act(work: () => Promise<void>): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      await work();
    } catch (error) {
      console.error('Buba: role not changed', error);
      new Notice(tr('roleFailed', { error: errorText(error) }), 0);
    } finally {
      this.#busy = false;
      await this.#render();
    }
  }

  async #render(): Promise<void> {
    const buttons = this.#footer;
    if (!buttons) return;
    const render = ++this.#renderId;
    const store = this.#store;
    const info = store.base(this.#baseId);
    const el = this.contentEl;
    if (!info) {
      this.close();
      return;
    }
    const holder = await numberHolder(store, this.#baseId);
    const lost = await lostRole(store, this.#baseId);
    if (render !== this.#renderId) return;
    //                                                                                                                  
    if (lost && !this.#offered) {
      this.#offered = true;
      const uid = store.fields(this.#baseId).find((f) => f.type === 'uid');
      this.#kind ??= info.template && KINDS.includes(info.template) ? info.template : uid ? 'tasks' : null;
      if (this.#kind === 'tasks' && !this.#letters) this.#letters = uid?.prefix ?? '';
    }
    el.empty();
    this.setTitle(tr('roleTitle'));
    el.createEl('p', { cls: 'buba-modal-subject', text: info.name });
    const on = roleKind(info);
    const locked = store.refusal(this.#baseId, 'structure-write') !== null;
    const uid = store.fields(this.#baseId).find((f) => f.type === 'uid');

    // Buba's own list (no system dropdowns, bases-own-dropdowns); with the role on, its name — turned off first.
    const roleRow = new Setting(el).setName(tr('roleLabel')).setDesc(on ? tr('roleOnDesc') : tr('roleDesc'));
    if (on || locked)
      roleRow.controlEl.createSpan({ cls: 'buba-role-current', text: on ? roleName(on) : tr('roleNone') });
    else
      dropdown<TemplateKind | ''>(this.app, roleRow.controlEl, {
        items: [
          { value: '', label: tr('roleNone') },
          ...KINDS.map((kind) => ({ value: kind, label: roleName(kind) })),
        ],
        value: this.#kind ?? '',
        label: tr('roleLabel'),
        onPick: (value) => {
          this.#kind = value || null;
          if (this.#kind === 'tasks' && !this.#letters)
            this.#letters = uid?.prefix ?? suggestPrefix(info.name, vaultPrefixes(store));
          void this.#render();
        },
      });

    if (!on && !locked && lost)
      new Setting(el).setName(tr('roleLost')).setDesc(tr('roleLostDesc')).setClass('buba-role-lost');

    const kind = on ?? this.#kind;
    if (kind === 'tasks') this.#lettersRow(el, on ? (uid?.prefix ?? '') : this.#letters, !!on, uid, locked);

    if (kind === 'tasks') {
      const dev = on ? !!info.role?.dev : this.#dev;
      new Setting(el)
        .setName(tr('roleDev'))
        .setDesc(tr('roleDevDesc'))
        .addToggle((tg) =>
          tg
            .setValue(dev)
            .setDisabled(locked)
            .onChange((next) => {
              if (!on) {
                this.#dev = next;
                return;
              }
              void this.#act(() => (next ? enableDev(store, this.#baseId) : disableDev(store, this.#baseId)));
            }),
        );
    }

    if (on) {
      for (const part of missingParts(info, store.fields(this.#baseId)))
        new Setting(el).setName(tr('roleIncomplete', { name: partName(part) })).addButton((b) =>
          b
            .setButtonText(tr('roleRestore'))
            .setDisabled(locked)
            .onClick(() => void this.#act(() => restoreRole(store, this.#baseId))),
        );
    }

    new Setting(el)
      .setName(tr('roleHistory'))
      .setDesc(on ? tr('roleHistoryRole') : tr('roleHistoryDesc'))
      .addToggle((tg) =>
        tg
          .setValue(!!on || !!info.history)
          .setDisabled(!!on || locked)
          .onChange((next) => {
            const act = () => void this.#act(() => setHistory(store, this.#baseId, next));
            //                                                                                                     
            if (next)
              askOldDevices(this.app, store, this.#baseId, tr('roleHistory'), act, () => void this.#render());
            else act();
          }),
      );

    extraRows?.(el, {
      app: this.app,
      store,
      baseId: this.#baseId,
      locked,
      render: () => void this.#render(),
    });

    if (holder) {
      const s = new Setting(el).setName(
        holder === 'here'
          ? tr('roleHolderHere')
          : holder === 'there'
            ? tr('roleHolderThere')
            : tr('roleHolderNone'),
      );
      if (holder !== 'here')
        s.setDesc(tr('roleHoldDesc')).addButton((b) =>
          b
            .setButtonText(tr('roleHold'))
            .setDisabled(locked)
            .onClick(() => void this.#act(() => holdNumbers(store, this.#baseId))),
        );
    }

    buttons.empty();
    this.#enableButton = null;
    buttons.toggleClass('is-hidden', !on && !this.#kind);
    if (on) {
      new ButtonComponent(buttons)
        .setButtonText(tr('roleDisable'))
        .setDestructive()
        .setCta()
        .setDisabled(locked)
        .onClick(() =>
          confirm(
            this.app,
            tr('roleDisableTitle'),
            [info.name, tr('roleDisableText')],
            tr('roleDisable'),
            () => {
              void this.#act(() => disableRole(store, this.#baseId));
            },
          ),
        );
    } else if (this.#kind) {
      const picked = this.#kind;
      const problem = picked === 'tasks' ? prefixProblem(this.#letters, vaultPrefixes(store), uid) : null;
      this.#enableButton = new ButtonComponent(buttons)
        .setButtonText(tr('roleEnable'))
        .setCta()
        .setDisabled(locked || !!problem)
        .onClick(() =>
          askOldDevices(this.app, store, this.#baseId, roleName(picked), () => {
            void this.#act(async () => {
              await enableRole(store, this.#baseId, picked, {
                prefix: picked === 'tasks' ? this.#letters : undefined,
                dev: picked === 'tasks' && this.#dev,
              });
              new Notice(tr('roleSaved', { base: info.name, role: roleName(picked) }));
            });
          }),
        );
    }
  }

  /**
   * The letters of the numbers: offered from the base's name before the role is on, changed after it (the old ones
   * stay an address). A problem is said under the field; the letters are taken on Enter or when the field is left.
   */
  #lettersRow(
    el: HTMLElement,
    value: string,
    on: boolean,
    uid: { prefix?: string; prefixPast?: string[] } | undefined,
    locked: boolean,
  ): void {
    const store = this.#store;
    const example = (letters: string) => numberText(letters || 'DEV', 12);
    const row = new Setting(el)
      .setName(tr('roleLetters'))
      .setDesc(tr('roleLettersDesc', { example: example(value) }));
    row.addText((text) => {
      text.setValue(value).setPlaceholder(suggestPrefix('', [])).setDisabled(locked);
      text.inputEl.maxLength = 7;
      text.inputEl.addClass('buba-role-letters');
      const say = (letters: string) => {
        const problem = prefixProblem(letters, vaultPrefixes(store), uid);
        row.setDesc(problem ?? tr('roleLettersDesc', { example: example(letters) }));
        row.descEl.toggleClass('mod-warning', !!problem);
        return problem;
      };
      text.onChange((raw) => {
        const letters = raw.toUpperCase();
        if (letters !== raw) text.setValue(letters);
        const problem = say(letters);
        if (!on) {
          this.#letters = letters;
          // «Turn on» waits for good letters.
          this.#enableButton?.setDisabled(locked || !!problem);
        }
      });
      if (!on) return;
      const take = () => {
        const letters = text.getValue();
        if (letters === uid?.prefix || say(letters)) return;
        void this.#act(() => setLetters(store, this.#baseId, letters));
      };
      text.inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) take();
      });
      text.inputEl.addEventListener('blur', take);
    });
  }
}

/* 
                                                                                                                      
                                                                                                                       
                                                                                 
 */
export async function lostRole(store: BasesStore, baseId: string): Promise<boolean> {
  const info = store.base(baseId);
  if (!info || roleKind(info) || info.history || (info.version ?? 1) >= 2 || !store.history) return false;
  if (!store.app.vault.getAbstractFileByPath(`${basePaths(baseId, store.root).dir}/${LOG_DIR}`)) return false;
  const lines = await store.history.logs.read(baseId).catch(() => []);
  return lines.some((l) => l.line.op.startsWith('row.'));
}

/** Opens «Role of the base». */
export function openRoleWindow(app: App, store: BasesStore, baseId: string): void {
  new RoleWindow(app, store, baseId).open();
}
