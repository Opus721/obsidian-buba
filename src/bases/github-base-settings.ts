//                                                                                                                
// a local save never fabricates a server ACK. G7 composes githubBaseRows with the existing role/agent rows.
import { ButtonComponent, Modal, Notice, Setting, type App, type Plugin } from 'obsidian';
import { parseBase } from '../core/bases/base.ts';
import { parseField } from '../core/bases/fields.ts';
import {
  defaultGithubConfig,
  evaluateGithubConfig,
  GITHUB_SIGNALS,
  githubStatusChoices,
  githubStatusFingerprint,
  readGithubConfig,
  readGithubStatusRule,
  type GithubConfigState,
  type GithubSignal,
  type GithubStatusRule,
} from '../core/bases/github-config.ts';
import { isLogTime } from '../core/bases/log/line.ts';
import { stableJson } from '../core/link/wire.ts';
import {
  changeFeaturePolicy,
  configAckMatches,
  featurePolicyAckMatches,
  imagesAllowed,
  intersectCapabilities,
  KNOWN_CAPABILITIES,
  readFeaturePolicy,
  readConfigAck,
  type ConfigAck,
  githubPolicyMatches,
  GithubSettingsConflict,
  settingsSourceKey as settingsSnapshotKey,
  type Capability,
  type FeaturePolicy,
} from '../core/link/features.ts';
import { t } from '../core/i18n/dict/bases-github.ts';
import { setBaseSettingsRows, type BaseSettingsRows } from '../platform/bases/ui/role-window.ts';
import {
  githubSettingsStore,
  type GithubSettingsDiskOptions,
} from '../platform/bases/service/github-settings-store.ts';
import { dropdown } from '../platform/bases/ui/popover.ts';
import { markBubaModal } from '../platform/ui/buba-modal.ts';

export const INVALIDATION_REASONS = ['field', 'option', 'ambiguous-option', 'fingerprint'] as const;
export type GithubInvalidationReason = (typeof INVALIDATION_REASONS)[number];
export interface GithubInvalidation {
  at: string;
  reason: GithubInvalidationReason;
  rule: GithubStatusRule;
}
export interface SettingsScope {
  identity: string;
  space: string;
  epoch: string;
}
export interface GithubSettingsSnapshot {
  base: Record<string, unknown>;
  schemas: readonly unknown[];
  policy: unknown;
  /** Opaque generation of actual raw base/schema/policy bytes and service binding. */
  generation: string;
  scope: SettingsScope | null;
  /** Read-only recovery view: positive/config writes stay held, but a checked negative remains available. */
  configurationBlocked?: boolean;
  revokeAfter?: string;
}
export interface FeatureSettingsRuntime {
  scope: SettingsScope | null;
  online: boolean;
  enabled: boolean;
  /** Only capabilities/ACK from the pinned, verified service answer. */
  capabilities: unknown;
  configAck: unknown;
  /** Configuration-only receipt from the owning verified session, including independently checked legacy fallback. */
  policyAck?: unknown;
  /** Owning verified session may retain a prior scoped digest for an exact negative-only receipt. */
  expectedConfigAck?: ConfigAck | null;
}
export type GithubSettingsWrite = {
  expected: GithubSettingsSnapshot;
  cause: 'human' | 'observation';
} & (
  | { mode?: 'configuration'; github: Record<string, unknown>; policy?: FeaturePolicy }
  /** Deny-only: no base/schema/format changes, and no requirement that GitHub is understood. */
  | { mode: 'images-revoke'; policy: FeaturePolicy; github?: never }
);
export interface GithubSettingsPort {
  read(base: string): Promise<GithubSettingsSnapshot>;
  /** Independent policy view; never replays a blocked configuration intent before offering revocation. */
  readImages(base: string): Promise<GithubSettingsSnapshot>;
  /** Durable, queued, guarded against actual source bytes/scope after all awaits; preserve unrelated data. */
  commit(base: string, change: GithubSettingsWrite): Promise<void>;
  runtime(base: string): FeatureSettingsRuntime;
  /** Synchronous cancellation/invalidation of local image work, before the first revoke read/await. */
  stopImages(base: string): void;
  /** Session-owned human intent token; never persisted or transported as consent. */
  beginImagesChoice?(base: string, previousPolicy: unknown): object | null;
  finishImagesChoice?(base: string, token: object, committedPolicy: unknown): void;
  /** Actual source/verified-receipt changes; G7 composes vault, pair and exchange events. */
  onChange?(base: string, listener: () => void): () => void;
  device: string;
  now(): string;
}
export { GithubSettingsConflict } from '../core/link/features.ts';
export { settingsSnapshotKey };
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Inert explanation only. Unknown/future metadata is retained on writes and never supplies a target or rights. */
export function readGithubInvalidation(value: unknown): GithubInvalidation | null {
  if (
    !object(value) ||
    !isLogTime(value.at) ||
    !(INVALIDATION_REASONS as readonly unknown[]).includes(value.reason)
  )
    return null;
  const rule = readGithubStatusRule(value.rule);
  return rule ? { at: value.at, reason: value.reason as GithubInvalidationReason, rule } : null;
}
export type SettingsReception = 'notPaired' | 'offline' | 'unsupported' | 'pending' | 'applied' | 'unknown';
export function settingsReception(
  snapshot: GithubSettingsSnapshot,
  runtime: FeatureSettingsRuntime,
  digest: string | null,
  capability: Capability,
): SettingsReception {
  if (!snapshot.scope || !runtime.scope) return 'notPaired';
  if (stableJson(snapshot.scope) !== stableJson(runtime.scope)) return 'unknown';
  if (!runtime.online || !runtime.enabled) return 'offline';
  if (!intersectCapabilities(KNOWN_CAPABILITIES, runtime.capabilities).includes(capability))
    return 'unsupported';
  const base = parseBase(snapshot.base),
    policy = readFeaturePolicy(snapshot.policy);
  if (!base || !policy || policy.base !== base.id) return 'pending';
  if (capability === 'github-v1') {
    if (snapshot.configurationBlocked || !digest || !githubPolicyMatches(policy, base.id, digest))
      return 'pending';
    // A five-field media/negative receipt cannot stand in for known GitHub configuration readiness.
    // The owning session converts legacy receipts only when it knows the actual sent configuration.
    return featurePolicyAckMatches(runtime.policyAck, {
      base: base.id,
      at: policy.at,
      digest,
      epoch: runtime.scope.epoch,
    })
      ? 'applied'
      : 'pending';
  }
  const images = imagesAllowed(policy, base, runtime.scope);
  const negative = !images && !digest ? readConfigAck(runtime.expectedConfigAck) : null;
  if (!digest) {
    if (
      !negative ||
      negative.images ||
      negative.base !== base.id ||
      negative.at !== policy.at ||
      negative.epoch !== runtime.scope.epoch
    )
      return 'pending';
    return configAckMatches(runtime.configAck, negative) ? 'applied' : 'pending';
  }
  return configAckMatches(runtime.configAck, {
    base: base.id,
    at: policy.at,
    digest,
    images,
    epoch: runtime.scope.epoch,
  })
    ? 'applied'
    : 'pending';
}

/** Writer used by UI and observations. The ordinary entrypoint only enables it with the guarded platform port. */
export class GithubBaseSettings {
  readonly port: GithubSettingsPort;
  constructor(port: GithubSettingsPort) {
    this.port = port;
  }
  async load(base: string): Promise<{ snapshot: GithubSettingsSnapshot; state: GithubConfigState }> {
    const snapshot = structuredClone(await this.port.read(base));
    return { snapshot, state: await evaluateGithubConfig(snapshot.base, snapshot.schemas) };
  }
  async loadImages(base: string): Promise<{ snapshot: GithubSettingsSnapshot; state: GithubConfigState }> {
    const snapshot = structuredClone(await this.port.readImages(base));
    if (snapshot.configurationBlocked)
      return { snapshot, state: { kind: 'unknown', reason: 'configuration' } };
    return { snapshot, state: await evaluateGithubConfig(snapshot.base, snapshot.schemas) };
  }
  async #commit(
    base: string,
    snapshot: GithubSettingsSnapshot,
    github: Record<string, unknown>,
    cause: GithubSettingsWrite['cause'],
  ): Promise<void> {
    const state = await evaluateGithubConfig({ ...snapshot.base, github }, snapshot.schemas);
    if (state.kind !== 'known') throw new Error('GitHub configuration cannot be checked');
    const old = snapshot.policy === null ? undefined : snapshot.policy;
    const policy = changeFeaturePolicy(
      old,
      { kind: 'github', digest: state.digest, preserveImages: true },
      {
        base,
        dev: this.port.device,
        at: this.port.now(),
        ...snapshot.scope,
      },
    );
    await this.port.commit(base, { expected: snapshot, github, ...(policy ? { policy } : {}), cause });
  }
  /** A known observation disables only stale choices. Unknown/incomplete reads never rewrite a configuration. */
  async observe(base: string): Promise<boolean> {
    const { snapshot, state } = await this.load(base);
    if (state.kind !== 'known') return false;
    const raw = object(snapshot.base.github) ? snapshot.base.github : {};
    const github = structuredClone({
      ...raw,
      v: 1,
      rules: { ...state.config.rules, ...(object(raw.rules) ? raw.rules : {}) },
    });
    const invalidated: Record<string, unknown> = object(raw.invalidated)
      ? structuredClone(raw.invalidated)
      : {};
    let changed = false;
    const at = this.port.now();
    if (!isLogTime(at)) throw new RangeError('invalidation time');
    for (const signal of GITHUB_SIGNALS) {
      const rule = state.config.rules[signal],
        reason = state.reasons[signal];
      if (!rule || !(INVALIDATION_REASONS as readonly unknown[]).includes(reason)) continue;
      github.rules[signal] = null;
      const previous = object(invalidated[signal]) ? invalidated[signal] : {};
      invalidated[signal] = {
        ...previous,
        at,
        reason: reason as GithubInvalidationReason,
        rule: { ...rule },
      } satisfies GithubInvalidation;
      changed = true;
    }
    if (!changed) return false;
    await this.#commit(base, snapshot, { ...github, invalidated }, 'observation');
    return true;
  }
  /** Only explicit picks are supplied. Clearing one explanation never restores other signals or selects for them. */
  async saveRules(
    base: string,
    expected: GithubSettingsSnapshot,
    choices: Partial<Record<GithubSignal, string | null>>,
  ): Promise<void> {
    const { snapshot, state } = await this.load(base);
    if (settingsSnapshotKey(snapshot) !== settingsSnapshotKey(expected)) throw new GithubSettingsConflict();
    const info = parseBase(snapshot.base);
    if (state.kind !== 'known' || info?.template !== 'tasks' || info.role?.dev !== true)
      throw new Error('GitHub settings are unavailable for this base');
    const github = object(snapshot.base.github) ? structuredClone(snapshot.base.github) : {};
    const rules: Record<string, unknown> = {
      ...state.config.rules,
      ...(object(github.rules) ? github.rules : {}),
    };
    const invalidated: Record<string, unknown> = object(github.invalidated) ? { ...github.invalidated } : {};
    const fields = snapshot.schemas.map((raw) => parseField(raw)).filter((field) => field !== null);
    for (const signal of GITHUB_SIGNALS) {
      if (!Object.hasOwn(choices, signal)) continue;
      const name = choices[signal];
      if (name === null) rules[signal] = null;
      else {
        const option = githubStatusChoices(info, fields).find((option) => option.name === name);
        const fingerprint = option && (await githubStatusFingerprint(option));
        if (!option || !fingerprint) throw new Error('Choose an existing unambiguous status');
        const rule = { field: info.role.fields.status!, option: option.name, fingerprint };
        const candidate = { ...state.config, rules: { ...state.config.rules, [signal]: rule } };
        const checked = await evaluateGithubConfig({ ...snapshot.base, github: candidate }, snapshot.schemas);
        if (checked.kind !== 'known' || !checked.rules[signal])
          throw new Error('Choose an existing unambiguous status');
        rules[signal] = { ...(object(rules[signal]) ? rules[signal] : {}), ...rule };
      }
      delete invalidated[signal];
    }
    await this.#commit(base, snapshot, { ...github, v: 1, rules, invalidated }, 'human');
  }
  async declare(base: string, expected: GithubSettingsSnapshot): Promise<void> {
    const { snapshot, state } = await this.load(base);
    if (settingsSnapshotKey(snapshot) !== settingsSnapshotKey(expected)) throw new GithubSettingsConflict();
    if (state.kind !== 'known' || !snapshot.scope) throw new Error('Connect the service first');
    await this.#commit(
      base,
      snapshot,
      object(snapshot.base.github)
        ? snapshot.base.github
        : (defaultGithubConfig() as unknown as Record<string, unknown>),
      'human',
    );
  }
  async setImages(base: string, expected: GithubSettingsSnapshot, on: boolean): Promise<void> {
    if (!on) this.port.stopImages(base);
    if (on && expected.configurationBlocked) throw new GithubSettingsConflict();
    const choice = on ? this.port.beginImagesChoice?.(base, expected.policy) : null;
    // A negative choice depends on the supported policy, never on a GitHub parser/hash or status schema.
    const snapshot = structuredClone(await (on ? this.port.read(base) : this.port.readImages(base)));
    const state = on ? await evaluateGithubConfig(snapshot.base, snapshot.schemas) : null;
    if (on && settingsSnapshotKey(snapshot) !== settingsSnapshotKey(expected))
      throw new GithubSettingsConflict();
    const info = parseBase(snapshot.base);
    if (on && (!info || state?.kind !== 'known')) throw new Error('Image consent cannot be checked');
    const runtime = this.port.runtime(base);
    if (
      on &&
      (!snapshot.scope ||
        !info?.agents ||
        !runtime.scope ||
        stableJson(snapshot.scope) !== stableJson(runtime.scope) ||
        !intersectCapabilities(KNOWN_CAPABILITIES, runtime.capabilities).includes('images-v1'))
    )
      throw new Error('Connect a service that supports images');
    const policy = changeFeaturePolicy(
      snapshot.policy === null ? undefined : snapshot.policy,
      { kind: 'images', on },
      {
        base,
        dev: this.port.device,
        at:
          !on && isLogTime(snapshot.revokeAfter) && snapshot.revokeAfter >= this.port.now()
            ? new Date(Date.parse(snapshot.revokeAfter) + 1).toISOString()
            : this.port.now(),
        ...snapshot.scope,
      },
    );
    await this.port.commit(base, {
      expected: snapshot,
      ...(on
        ? {
            github: object(snapshot.base.github)
              ? snapshot.base.github
              : (defaultGithubConfig() as unknown as Record<string, unknown>),
          }
        : { mode: 'images-revoke' as const }),
      policy,
      cause: 'human',
    });
    if (on && choice) {
      const committed = await this.port.readImages(base);
      this.port.finishImagesChoice?.(base, choice, committed.policy);
    }
  }
}

const reasonText = (reason: GithubInvalidationReason): string =>
  t(
    reason === 'field'
      ? 'invalidField'
      : reason === 'option'
        ? 'invalidOption'
        : reason === 'ambiguous-option'
          ? 'invalidAmbiguous'
          : 'invalidFingerprint',
  );

export function githubBaseRows(settings: GithubBaseSettings): BaseSettingsRows {
  return (el, ctx) => {
    const info = ctx.store.base(ctx.baseId);
    if (info?.template !== 'tasks' || info.role?.dev !== true) return;
    new Setting(el)
      .setName(t('title'))
      .setDesc(t('intro'))
      .addButton((button) =>
        button
          .setButtonText(t('configure'))
          .setDisabled(ctx.locked)
          .onClick(() => new GithubBaseSettingsModal(ctx.app, ctx.baseId, settings).open()),
      );
  };
}

export interface GithubNativeRegistration extends GithubSettingsDiskOptions {
  /** Existing upload startup promise, resolved only after store.read/Sync quiet. No duplicate startup timer. */
  whenReady: Promise<void>;
  canObserve(): boolean;
  /** Compose the ordinary existing agent-access rows with the same controller for images. */
  agentRows(settings: GithubBaseSettings): BaseSettingsRows;
}

/** G7 calls this once instead of its previous setBaseSettingsRows block. Uses the real guarded disk adapter. */
export function registerGithubBaseSettings(
  plugin: Plugin,
  options: GithubNativeRegistration,
): GithubBaseSettings {
  const port = githubSettingsStore(options),
    settings = new GithubBaseSettings(port);
  const agent = options.agentRows(settings),
    github = githubBaseRows(settings);
  plugin.register(
    setBaseSettingsRows((el, ctx) => {
      agent(el, ctx);
      github(el, ctx);
    }),
  );
  let stopped = false,
    ready = false;
  const running = new Set<string>(),
    dirty = new Set<string>();
  const observe = (base: string) => {
    if (stopped || !ready || !options.canObserve() || !options.store.base(base)) return;
    if (running.has(base)) {
      dirty.add(base);
      return;
    }
    running.add(base);
    void settings
      .observe(base)
      .catch(() => {
        // The normal window shows the current unknown/pending state. No payload, URL or source bytes are logged.
        console.warn('Buba: GitHub settings observation paused', base);
      })
      .finally(() => {
        running.delete(base);
        if (dirty.delete(base)) observe(base);
      });
  };
  plugin.register(options.store.onChange((base) => observe(base)));
  plugin.register(() => {
    stopped = true;
    port.dispose();
  });
  void options.whenReady
    .then(() => {
      if (stopped) return;
      ready = true;
      for (const base of options.store.bases()) observe(base.id);
    })
    .catch(() => {
      /* Startup was stopped; no automatic settings writes. */
    });
  return settings;
}

export class GithubBaseSettingsModal extends Modal {
  readonly #base: string;
  readonly #settings: GithubBaseSettings;
  #renderId = 0;
  #busy = false;
  #off: (() => void) | undefined;
  #choices: Partial<Record<GithubSignal, string | null>> = {};
  #choiceSnapshot: GithubSettingsSnapshot | null = null;
  constructor(app: App, base: string, settings: GithubBaseSettings) {
    super(app);
    markBubaModal(this);
    this.#base = base;
    this.#settings = settings;
  }
  override onOpen(): void {
    this.#choices = {};
    this.#choiceSnapshot = null;
    this.#off = this.#settings.port.onChange?.(this.#base, () => {
      if (!this.#busy) void this.#draw();
    });
    void this.#draw();
  }
  override onClose(): void {
    this.#off?.();
    this.#off = undefined;
    this.#renderId++;
    this.contentEl.empty();
  }
  async #draw(): Promise<void> {
    const render = ++this.#renderId;
    this.setTitle(t('title'));
    this.contentEl.empty();
    try {
      const { snapshot, state } = await this.#settings.load(this.#base);
      if (render !== this.#renderId) return;
      this.contentEl.createEl('p', { text: t('intro') });
      if (state.kind !== 'known') {
        this.contentEl.createEl('p', { text: t('unknown') });
        return;
      }
      const info = parseBase(snapshot.base)!;
      const fields = snapshot.schemas.map((raw) => parseField(raw)).filter((field) => field !== null);
      const choices = this.#choices;
      const staleDraft =
        this.#choiceSnapshot && settingsSnapshotKey(this.#choiceSnapshot) !== settingsSnapshotKey(snapshot);
      const raw = object(snapshot.base.github) ? snapshot.base.github : {};
      const invalidated = object(raw.invalidated) ? raw.invalidated : {};
      for (const signal of GITHUB_SIGNALS) {
        const invalid = readGithubInvalidation(invalidated[signal]);
        const row = new Setting(this.contentEl)
          .setName(t(signal))
          .setDesc(invalid ? reasonText(invalid.reason) : '');
        dropdown(this.app, row.controlEl, {
          label: t(signal),
          value: Object.hasOwn(choices, signal)
            ? (choices[signal] ?? '')
            : (state.config.rules[signal]?.option ?? ''),
          disabled: this.#busy,
          items: [
            { value: '', label: t('off') },
            ...githubStatusChoices(info, fields).map((option) => ({
              value: option.name,
              label: option.name,
            })),
          ],
          onPick: (value) => {
            this.#choiceSnapshot ??= structuredClone(snapshot);
            choices[signal] = value || null;
          },
        });
      }
      this.contentEl.createEl('p', {
        attr: { role: 'status' },
        text: staleDraft
          ? t('changed')
          : t(
              settingsReception(snapshot, this.#settings.port.runtime(this.#base), state.digest, 'github-v1'),
            ),
      });
      const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
      new ButtonComponent(buttons).setButtonText(t('cancel')).onClick(() => this.close());
      new ButtonComponent(buttons)
        .setButtonText(t('save'))
        .setCta()
        .setDisabled(this.#busy || !!staleDraft)
        .onClick(() => {
          if (this.#busy || !Object.keys(choices).length) return;
          this.#busy = true;
          void this.#settings
            .saveRules(this.#base, this.#choiceSnapshot ?? snapshot, choices)
            .then(
              () => this.close(),
              (error) => {
                new Notice(
                  error instanceof GithubSettingsConflict
                    ? t('changed')
                    : t('failed', { error: String(error) }),
                );
              },
            )
            .finally(() => {
              this.#busy = false;
            });
        });
      if (snapshot.scope)
        new ButtonComponent(buttons)
          .setButtonText(t('redeclare'))
          .setDisabled(this.#busy)
          .onClick(() => {
            if (this.#busy) return;
            this.#busy = true;
            void this.#settings
              .declare(this.#base, snapshot)
              .then(
                () => {
                  this.#busy = false;
                  return this.#draw();
                },
                (error) => new Notice(t('failed', { error: String(error) })),
              )
              .finally(() => {
                this.#busy = false;
              });
          });
    } catch (error) {
      if (render === this.#renderId)
        this.contentEl.createEl('p', { text: t('failed', { error: String(error) }) });
    }
  }
}
