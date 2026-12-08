// Verified connection state for 1.7. No persisted permission is revived on restart. These receipts only attest
// policy/configuration; operation proof, exact row CAS and observer/media completion remain independent gates.
import type { BaseInfo } from '../../../core/bases/base.ts';
import {
  KNOWN_CAPABILITIES,
  configAckMatches,
  githubPolicyMatches,
  imagesAllowed,
  intersectCapabilities,
  readConfigAck,
  readFeaturePolicy,
  readGithubPolicy,
  readImagesConsent,
  type Capability,
  type ConfigAck,
  type FeaturePolicyAck,
  readFeaturePolicyAck,
  featurePolicyAckMatches,
} from '../../../core/link/features.ts';
import { isWireId, stableJson } from '../../../core/link/wire.ts';
import type { PairState, PairStore } from './state.ts';
import { readMediaLimits, type MediaLimits } from '../../../core/link/media-limits.ts';

export interface FeatureBinding {
  origin: string;
  space: string;
  pair: string;
  device: string;
  serviceKey: string;
}
export interface FeatureCurrent {
  binding: FeatureBinding;
  epoch: string;
  capabilities: readonly Capability[];
  generation: number;
  mediaLimits?: Readonly<MediaLimits>;
}
export interface ScopedConfigDigest {
  base: string;
  binding: FeatureBinding;
  digest: string;
}
export type FeatureInspection =
  | { kind: 'ready'; current: FeatureCurrent; ack: ConfigAck }
  | { kind: 'hold'; reason: 'connection' | 'epoch' | 'capabilities' | 'policy' | 'config-ack' };
export type FeatureConfigurationInspection =
  | { kind: 'ready'; current: FeatureCurrent; ack: FeaturePolicyAck }
  | Extract<FeatureInspection, { kind: 'hold' }>;

interface VerifiedFeatureAnswer {
  epoch?: string;
  capabilities?: unknown;
  configAck?: unknown;
  policyAck?: unknown;
  mediaLimits?: unknown;
}
/** No schema.hash/old-receipt fallback: an unknown owning configuration digest stays unknown. */
export function expectedFeatureAck(
  base: Pick<BaseInfo, 'id' | 'agents'>,
  rawPolicy: unknown,
  digest: string | null,
  context: { space: string; epoch: string },
): ConfigAck | null {
  const policy = readFeaturePolicy(rawPolicy);
  if (!policy?.on || policy.base !== base.id || base.agents !== true || digest === null) return null;
  return readConfigAck({
    base: base.id,
    at: policy.at,
    digest,
    images: imagesAllowed(policy, base, context),
    epoch: context.epoch,
  });
}
export interface SentFeaturePolicy {
  base: string;
  policy: unknown;
  /** Fresh owning evaluation of the exact source schema; unknown never becomes a previous digest. */
  digest?: string | null;
}
const bindingOf = (pair: PairState | null): FeatureBinding | null =>
  pair?.on
    ? {
        origin: pair.origin,
        space: pair.space,
        pair: pair.pair,
        device: pair.device,
        serviceKey: pair.serviceKey,
      }
    : null;

/** One live paired connection. Construct at device startup; dispose with its owner. */
export class DeviceFeatureSession {
  readonly #pairs: PairStore;
  readonly #offer: () => readonly Capability[];
  readonly #offers = new WeakMap<object, { generation: number; signature: string }>();
  #localOffer: Capability[] = [];
  #offerGeneration = 0;
  #witnessedOffers = false;
  readonly #off: () => void;
  #binding: FeatureBinding | null = null;
  #epoch: string | null = null;
  #remote: Capability[] = [];
  #capabilities: Capability[] = [];
  #acks = new Map<string, ConfigAck>();
  #policyAcks = new Map<string, FeaturePolicyAck>();
  #legacyPolicyAcks = new Map<string, FeaturePolicyAck>();
  #appliedDigests = new Map<string, string>();
  #stoppedImages = new Set<string>();
  readonly #imageChoices = new Map<string, object>();
  readonly #choiceDetails = new WeakMap<
    object,
    { binding: string; epoch: string; minimumAt: string | null }
  >();
  #verified = false;
  #online = false;
  #generation = 0;
  #mediaLimits: MediaLimits | null = null;
  #disposed = false;
  readonly #listeners = new Set<() => void>();

  constructor(pairs: PairStore, offer: () => readonly Capability[]) {
    this.#pairs = pairs;
    this.#offer = offer;
    this.#off = pairs.onChange(() => this.#refresh());
    this.#refresh();
  }
  dispose(): void {
    this.#disposed = true;
    this.#off();
    this.#reset();
    this.#listeners.clear();
  }

  /** Actual installed consumers only. A capability neither opens a base nor grants a role. */
  offer(): Capability[] {
    this.#refresh();
    this.#witnessedOffers = true;
    const offered = [...this.#localOffer];
    this.#offers.set(offered, { generation: this.#offerGeneration, signature: stableJson(offered) });
    return offered;
  }
  /** Changes with this current pair/offer, including withdrawal. Transport bookkeeping only, never a grant. */
  offerRevision(): number {
    this.#refresh();
    return this.#offerGeneration;
  }

  invalidate(): void {
    this.#acks.clear();
    this.#policyAcks.clear();
    this.#legacyPolicyAcks.clear();
    this.#changed();
  }
  invalidateEpoch(): void {
    this.#reset(true);
  }
  online(): boolean {
    this.#refresh();
    return this.#online && !!this.#binding;
  }
  connectionFailed(): void {
    if (this.#online) {
      this.#online = false;
      this.#changed();
    }
  }
  /** Intent-time deny before the settings writer's first await; never forget the live epoch needed for revocation. */
  stopImages(base: string): void {
    this.#imageChoices.delete(base);
    this.#stoppedImages.add(base);
    this.#changed();
  }
  beginImagesChoice(base: string, previousPolicy?: unknown): object | null {
    const current = this.current();
    if (!current) return null;
    const previous = readFeaturePolicy(previousPolicy);
    const times = [previous?.base === base ? previous.at : null, this.#acks.get(base)?.at ?? null].filter(
      (at): at is string => at !== null,
    );
    const token = Object.freeze({ base });
    this.#imageChoices.set(base, token);
    this.#choiceDetails.set(token, {
      binding: stableJson(current.binding),
      epoch: current.epoch,
      minimumAt: times.sort().at(-1) ?? null,
    });
    return token;
  }
  finishImagesChoice(base: string, token: unknown, committedPolicy: unknown): boolean {
    if (!token || typeof token !== 'object' || this.#imageChoices.get(base) !== token) return false;
    const choice = this.#choiceDetails.get(token),
      current = this.current(),
      policy = readFeaturePolicy(committedPolicy);
    if (
      !choice ||
      !current ||
      stableJson(current.binding) !== choice.binding ||
      current.epoch !== choice.epoch ||
      !policy ||
      policy.base !== base ||
      (choice.minimumAt !== null && policy.at <= choice.minimumAt) ||
      !imagesAllowed(
        policy,
        { id: base, agents: true },
        { space: current.binding.space, epoch: current.epoch },
      )
    )
      return false;
    this.#imageChoices.delete(base);
    if (this.#stoppedImages.delete(base)) this.#changed();
    return true;
  }
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
  #changed(): void {
    this.#generation++;
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch {
        /* A settings view cannot abort transport invalidation. */
      }
    }
  }

  #reset(keepDigests = false): void {
    this.#offerGeneration++;
    this.#mediaLimits = null;
    this.#epoch = null;
    this.#remote = [];
    this.#capabilities = [];
    this.#acks.clear();
    this.#policyAcks.clear();
    this.#legacyPolicyAcks.clear();
    if (!keepDigests) {
      this.#appliedDigests.clear();
      this.#stoppedImages.clear();
    }
    this.#imageChoices.clear();
    this.#verified = false;
    this.#online = false;
    this.#changed();
  }
  #refresh(): void {
    const binding = this.#disposed ? null : bindingOf(this.#pairs.get());
    if (stableJson(binding) !== stableJson(this.#binding)) {
      this.#binding = binding;
      this.#reset();
    }
    const offered = intersectCapabilities(KNOWN_CAPABILITIES, this.#offer());
    const localChanged = stableJson(offered) !== stableJson(this.#localOffer);
    if (localChanged) {
      this.#localOffer = offered;
      this.#offerGeneration++;
    }
    const capabilities = intersectCapabilities(offered, this.#remote);
    if (this.#capabilities.includes('images-v1') && !capabilities.includes('images-v1')) {
      this.#offerGeneration++;
      this.#witnessedOffers = true;
      // Withdrawal invalidates positive media receipts too. Reinstalling a local consumer cannot revive the
      // old remote offer; configuration-only evidence remains independently usable.
      this.#remote = this.#remote.filter((capability) => capability !== 'images-v1');
      for (const [base, ack] of this.#acks) if (ack.images) this.#acks.delete(base);
    }
    const lostLimits = !capabilities.includes('images-v1') && this.#mediaLimits !== null;
    if (lostLimits) this.#mediaLimits = null;
    if (localChanged || lostLimits || stableJson(capabilities) !== stableJson(this.#capabilities)) {
      this.#capabilities = capabilities;
      this.#changed();
    }
  }

  /** Called only after LinkClient verified the envelope. `offered` is the original offer() snapshot used for this
   * request; a stale/reconstructed offer cannot revive media limits after local support was withdrawn. */
  acceptVerified(
    answer: VerifiedFeatureAnswer,
    sent: readonly SentFeaturePolicy[],
    requestPair: PairState,
    offered: readonly Capability[],
  ): boolean {
    if (this.#disposed) return false;
    this.#refresh();
    if (!this.#binding || stableJson(bindingOf(requestPair)) !== stableJson(this.#binding)) return false;
    const offer = this.#offers.get(offered);
    const currentOffer =
      offer?.generation === this.#offerGeneration && offer.signature === stableJson(offered);
    if ((this.#witnessedOffers || offer) && !currentOffer) return false;
    const before = stableJson([
      this.#epoch,
      this.#remote,
      Object.fromEntries(this.#acks),
      Object.fromEntries(this.#policyAcks),
      Object.fromEntries(this.#legacyPolicyAcks),
      this.#mediaLimits,
      this.#verified,
      this.#online,
    ]);
    if (!isWireId(answer.epoch)) {
      this.#reset();
      return true;
    }
    if (this.#epoch !== answer.epoch) {
      this.#acks.clear();
      this.#policyAcks.clear();
      this.#legacyPolicyAcks.clear();
      this.#epoch = answer.epoch;
    }
    this.#remote = intersectCapabilities(offered, answer.capabilities);
    this.#mediaLimits =
      currentOffer && intersectCapabilities(this.#localOffer, this.#remote).includes('images-v1')
        ? readMediaLimits(answer.mediaLimits)
        : null;
    this.#verified = true;
    this.#online = true;
    // Old peers never imply support. Missing receipts explicitly invalidate the feature path.
    if (!this.#remote.length || answer.configAck === undefined) {
      this.#acks.clear();
      this.#legacyPolicyAcks.clear();
    } else {
      if (!Array.isArray(answer.configAck)) {
        this.#reset();
        return false;
      }
      const acks = answer.configAck.map(readConfigAck);
      if (acks.some((ack) => !ack) || new Set(acks.map((ack) => ack!.base)).size !== acks.length) {
        this.#reset();
        return false;
      }
      const requested = new Map(
        sent.map((entry) => [entry.base, { policy: readFeaturePolicy(entry.policy), digest: entry.digest }]),
      );
      for (const base of requested.keys()) {
        this.#acks.delete(base);
        this.#legacyPolicyAcks.delete(base);
      }
      for (const ack of acks) {
        const known = requested.get(ack!.base),
          policy = known?.policy;
        if (policy?.on && policy.base === ack!.base && policy.at === ack!.at && ack!.epoch === this.#epoch) {
          this.#acks.set(ack!.base, { ...ack! });
          const declaration = readGithubPolicy(policy.github);
          if (
            known?.digest === ack!.digest &&
            (policy.github === undefined ||
              (declaration?.at === policy.at && declaration.digest === ack!.digest)) &&
            (answer.policyAck === undefined || ack!.images)
          ) {
            this.#appliedDigests.set(ack!.base, ack!.digest);
            this.#legacyPolicyAcks.set(ack!.base, {
              base: ack!.base,
              at: ack!.at,
              digest: ack!.digest,
              epoch: ack!.epoch,
            });
          }
        }
      }
    }
    const requested = new Map(
      sent.map((entry) => [entry.base, { policy: readFeaturePolicy(entry.policy), digest: entry.digest }]),
    );
    for (const base of requested.keys()) {
      this.#policyAcks.delete(base);
    }
    if (!this.#remote.length || answer.policyAck === undefined) this.#policyAcks.clear();
    else {
      if (!Array.isArray(answer.policyAck)) {
        this.#reset();
        return false;
      }
      const acks = answer.policyAck.map(readFeaturePolicyAck);
      if (acks.some((ack) => !ack) || new Set(acks.map((ack) => ack!.base)).size !== acks.length) {
        this.#reset();
        return false;
      }
      for (const ack of acks) {
        const known = requested.get(ack!.base),
          policy = known?.policy;
        if (
          policy?.on &&
          policy.base === ack!.base &&
          policy.at === ack!.at &&
          ack!.epoch === this.#epoch &&
          known?.digest === ack!.digest
        ) {
          this.#policyAcks.set(ack!.base, { ...ack! });
          this.#appliedDigests.set(ack!.base, ack!.digest);
        }
      }
    }
    if (
      before !==
      stableJson([
        this.#epoch,
        this.#remote,
        Object.fromEntries(this.#acks),
        Object.fromEntries(this.#policyAcks),
        Object.fromEntries(this.#legacyPolicyAcks),
        this.#mediaLimits,
        this.#verified,
        this.#online,
      ])
    )
      this.#changed();
    this.#refresh();
    return true;
  }

  current(): FeatureCurrent | null {
    this.#refresh();
    return this.#binding && this.#verified && this.#epoch
      ? {
          binding: { ...this.#binding },
          epoch: this.#epoch,
          capabilities: [...this.#capabilities],
          generation: this.#generation,
          ...(this.#mediaLimits ? { mediaLimits: Object.freeze({ ...this.#mediaLimits }) } : {}),
        }
      : null;
  }
  stillCurrent(current: FeatureCurrent): boolean {
    const now = this.current();
    return !!now && stableJson(now) === stableJson(current);
  }
  /** Public configured quotas from the current pinned exchange only; never consent or access. */
  mediaLimits(): MediaLimits | null {
    return this.current() && this.#mediaLimits ? { ...this.#mediaLimits } : null;
  }
  /** A copied signed receipt for display/verification, never an operation permit. */
  acknowledgement(base: string): ConfigAck | null {
    const current = this.current(),
      ack = this.#acks.get(base);
    return current && ack?.epoch === current.epoch ? { ...ack } : null;
  }
  configurationAcknowledgement(base: string): FeaturePolicyAck | null {
    const current = this.current(),
      ack = this.#policyAcks.get(base) ?? this.#legacyPolicyAcks.get(base);
    return current && ack?.epoch === current.epoch ? { ...ack } : null;
  }
  inspectConfiguration(
    base: Pick<BaseInfo, 'id' | 'agents'>,
    rawPolicy: unknown,
    digest: string | null,
    required: readonly Capability[],
  ): FeatureConfigurationInspection {
    const current = this.current();
    if (!current || !this.online()) return { kind: 'hold', reason: 'connection' };
    if (
      required.includes('images-v1') ||
      required.some((capability) => !current.capabilities.includes(capability))
    )
      return { kind: 'hold', reason: 'capabilities' };
    const policy = readFeaturePolicy(rawPolicy);
    if (!policy?.on || policy.base !== base.id || base.agents !== true)
      return { kind: 'hold', reason: 'policy' };
    if (
      digest === null ||
      (required.includes('github-v1') && !githubPolicyMatches(rawPolicy, base.id, digest))
    )
      return { kind: 'hold', reason: 'config-ack' };
    const expected = readFeaturePolicyAck({ base: base.id, at: policy.at, digest, epoch: current.epoch });
    const ack = this.configurationAcknowledgement(base.id);
    return expected && ack && featurePolicyAckMatches(ack, expected)
      ? { kind: 'ready', current, ack }
      : { kind: 'hold', reason: 'config-ack' };
  }
  revocationAcknowledgement(base: string): ConfigAck | null {
    const ack = this.acknowledgement(base);
    return ack && !ack.images && this.#appliedDigests.get(base) === ack.digest ? ack : null;
  }

  /** All five receipt fields, current local opt-in, local scope and negotiated capabilities must match. */
  inspect(
    base: Pick<BaseInfo, 'id' | 'agents'>,
    rawPolicy: unknown,
    digest: string | null,
    required: readonly Capability[],
  ): FeatureInspection {
    const current = this.current();
    if (!current) return { kind: 'hold', reason: this.#binding ? 'epoch' : 'connection' };
    if (required.includes('op-v2') && !this.#online) return { kind: 'hold', reason: 'connection' };
    if (required.some((capability) => !current.capabilities.includes(capability)))
      return { kind: 'hold', reason: 'capabilities' };
    const policy = readFeaturePolicy(rawPolicy);
    if (!policy?.on || policy.base !== base.id || base.agents !== true)
      return { kind: 'hold', reason: 'policy' };
    if (digest === null) return { kind: 'hold', reason: 'config-ack' };
    const context = { space: current.binding.space, epoch: current.epoch };
    const images = imagesAllowed(policy, base, context);
    if (
      (required.includes('images-v1') && (!images || this.#stoppedImages.has(base.id))) ||
      (required.includes('github-v1') && !githubPolicyMatches(policy, base.id, digest))
    )
      return { kind: 'hold', reason: 'policy' };
    const expected = expectedFeatureAck(base, policy, digest, context);
    if (!expected) return { kind: 'hold', reason: 'config-ack' };
    const ack = this.#acks.get(base.id);
    if (!configAckMatches(ack, expected)) return { kind: 'hold', reason: 'config-ack' };
    return { kind: 'ready', current, ack: { ...ack! } };
  }

  /** Negative-only receipt. A previously declared digest cannot authorize GitHub or image bytes. */
  expectedRevocationAck(base: string, rawPolicy: unknown, previous?: ScopedConfigDigest): ConfigAck | null {
    const current = this.current(),
      policy = readFeaturePolicy(rawPolicy);
    const images = policy && readImagesConsent(policy.images);
    if (
      !current ||
      !policy?.on ||
      policy.base !== base ||
      !images ||
      images.on ||
      images.at !== policy.at ||
      images.space !== current.binding.space ||
      images.epoch !== current.epoch
    )
      return null;
    if (previous && (previous.base !== base || stableJson(previous.binding) !== stableJson(current.binding)))
      return null;
    const digest = previous?.digest ?? this.#appliedDigests.get(base);
    return readConfigAck({ base, at: policy.at, digest, images: false, epoch: current.epoch });
  }
  inspectRevocation(
    base: string,
    rawPolicy: unknown,
    previous?: ScopedConfigDigest,
  ):
    | { kind: 'confirmed-denial'; current: FeatureCurrent; ack: ConfigAck }
    | { kind: 'hold'; reason: 'config-ack' } {
    const expected = this.expectedRevocationAck(base, rawPolicy, previous),
      current = this.current();
    if (!expected || !current || !configAckMatches(this.#acks.get(base), expected))
      return { kind: 'hold', reason: 'config-ack' };
    return { kind: 'confirmed-denial', current, ack: expected };
  }
}
