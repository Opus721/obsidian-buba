// Compose the approved G0 rules with a live pair/generation. A capability alone grants no bytes.
import {
  configAckMatches,
  imagesAllowed,
  intersectCapabilities,
  readFeaturePolicy,
  type ConfigAck,
} from '../../../../core/link/features.ts';
import { MediaError, readMediaLimits, type MediaLimits, type MediaScope } from './protocol.ts';

export interface MediaRuntimeSnapshot {
  pair: { id: string; space: string; on: boolean } | null;
  /** Owner runtime bumps this on pair/policy/epoch/config changes, including changes back to an earlier value. */
  generation: string;
  localCapabilities: unknown;
  /** Only the owner of the verified signed response may populate this envelope. */
  verifiedStatus: {
    pair: string;
    space: string;
    epoch: string;
    capabilities: unknown;
    configAck: unknown;
    limits?: unknown;
  } | null;
  base: { id: string; agents?: boolean };
  policy: unknown;
  expectedConfigAck: ConfigAck | null;
  connection: 'on' | 'off' | 'offline' | 'error';
}
export interface MediaRuntimePort {
  current(scope: MediaScope): MediaRuntimeSnapshot;
  refresh(scope: MediaScope): Promise<MediaRuntimeSnapshot>;
}
export interface MediaGrant {
  pair: string;
  space: string;
  epoch: string;
  generation: string;
  consentAt: string;
  digest: string;
  limits: MediaLimits;
}
export type MediaDenial = 'capability' | 'access' | 'unconfirmed' | 'pair' | 'epoch';
export function mediaGrant(snapshot: MediaRuntimeSnapshot, scope: MediaScope): MediaGrant | MediaDenial {
  const { pair, verifiedStatus: status, expectedConfigAck: expected } = snapshot;
  if (!pair?.on || snapshot.connection === 'off') return 'pair';
  if (!status || status.pair !== pair.id || status.space !== pair.space) return 'epoch';
  if (!intersectCapabilities(snapshot.localCapabilities, status.capabilities).includes('images-v1'))
    return 'capability';
  const policy = readFeaturePolicy(snapshot.policy);
  if (
    snapshot.base.id !== scope.base ||
    !policy ||
    !imagesAllowed(
      policy,
      { id: snapshot.base.id, ...(snapshot.base.agents === true ? { agents: true } : {}) },
      { space: status.space, epoch: status.epoch },
    )
  )
    return 'access';
  if (
    !expected ||
    !expected.images ||
    expected.base !== scope.base ||
    expected.at !== policy.at ||
    expected.epoch !== status.epoch ||
    !configAckMatches(status.configAck, expected)
  )
    return 'unconfirmed';
  let limits: MediaLimits;
  try {
    limits = readMediaLimits(status.limits);
  } catch {
    return 'unconfirmed';
  }
  return {
    pair: pair.id,
    space: pair.space,
    epoch: status.epoch,
    generation: snapshot.generation,
    consentAt: policy.at,
    digest: expected.digest,
    limits,
  };
}
export function sameGrant(a: MediaGrant, b: MediaGrant): boolean {
  return (
    a.pair === b.pair &&
    a.space === b.space &&
    a.epoch === b.epoch &&
    a.generation === b.generation &&
    a.consentAt === b.consentAt &&
    a.digest === b.digest &&
    JSON.stringify(a.limits) === JSON.stringify(b.limits)
  );
}
export class MediaAccess {
  readonly #port: MediaRuntimePort;
  readonly #grantReader: typeof mediaGrant;
  readonly #stops = new Map<string, number>();
  constructor(port: MediaRuntimePort, grantReader: typeof mediaGrant = mediaGrant) {
    this.#port = port;
    this.#grantReader = grantReader;
  }
  stop(base: string): void {
    this.#stops.set(base, (this.#stops.get(base) ?? 0) + 1);
  }
  version(base: string): number {
    return this.#stops.get(base) ?? 0;
  }
  online(scope: MediaScope): boolean {
    return this.#port.current(scope).connection === 'on';
  }
  current(scope: MediaScope): MediaGrant {
    return this.#read(this.#port.current(scope), scope);
  }
  async acquire(scope: MediaScope): Promise<MediaGrant> {
    const generation = this.version(scope.base);
    const fresh = this.#read(await this.#port.refresh(scope), scope);
    if (generation !== this.version(scope.base))
      throw new MediaError('stopped', 'Image access changed while reading policy');
    this.assert(scope, fresh, generation);
    return fresh;
  }
  assert(scope: MediaScope, wanted: MediaGrant, stoppedAt: number): void {
    if (stoppedAt !== this.version(scope.base) || !sameGrant(this.current(scope), wanted))
      throw new MediaError('stopped', 'Image access, pair or service epoch changed');
  }
  async refresh(scope: MediaScope, wanted: MediaGrant, stoppedAt: number): Promise<void> {
    const now = this.#read(await this.#port.refresh(scope), scope);
    this.assert(scope, wanted, stoppedAt);
    if (!sameGrant(now, wanted)) throw new MediaError('stopped', 'Image access changed before transfer');
  }
  revocationPending(scope: MediaScope): boolean {
    const s = this.#port.current(scope),
      expected = s.expectedConfigAck;
    return (
      !!expected &&
      expected.images === false &&
      (expected.base !== scope.base ||
        !s.verifiedStatus ||
        s.verifiedStatus.pair !== s.pair?.id ||
        s.verifiedStatus.space !== s.pair?.space ||
        s.verifiedStatus.epoch !== expected.epoch ||
        !configAckMatches(s.verifiedStatus.configAck, expected))
    );
  }
  #read(snapshot: MediaRuntimeSnapshot, scope: MediaScope): MediaGrant {
    const result = this.#grantReader(snapshot, scope);
    if (typeof result === 'string') throw new MediaError(result, `Image transfer stopped: ${result}`);
    return result;
  }
}
