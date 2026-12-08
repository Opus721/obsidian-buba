// Current paired reads for the device's native operation path. UI connection snapshots are never an input.
import {
  GITHUB_REPOSITORY_STATUS_MAX_AGE_MS,
  readGitHubRepositoryStatus,
  type GitHubRepositoryStatus,
} from '../../../core/github/connection.ts';
import { isLogValue, type LogValue } from '../../../core/bases/log/value.ts';
import { exactCanonicalJson, stableJson } from '../../../core/link/canonical.ts';
import { readOpContext, type OpContext } from '../../../core/link/op-context.ts';
import {
  parseStatusAnchor,
  statusId,
  statusObject,
  type KnownStatusAnchor,
} from '../../../core/link/status-anchor.ts';
import type { LinkClient } from './client.ts';
import type { DeviceFeatureSession, FeatureCurrent } from './feature-session.ts';
import type { PairStore } from './state.ts';
import type { GitHubOpV2 } from '../../../core/link/op-v2.ts';
import { operationHash } from '../../../core/link/op-context.ts';
import { gitHubStatusProofHash } from '../../../core/link/github-proof.ts';
import { sameStatusAnchor } from '../../../core/link/status-anchor.ts';

export interface DeviceStatusScope {
  base: string;
  row: string;
  field: string;
}
export interface PairedRowStatus {
  scope: DeviceStatusScope;
  epoch: string;
  generation: number;
  value: LogValue;
  anchor: KnownStatusAnchor;
  current(): boolean;
}
export interface PairedRepositoryStatus {
  status: GitHubRepositoryStatus & { state: 'verified'; authorizationFence: number };
  current(): boolean;
}
/** A narrow journal-only witness cannot stand in for known row state or a frontmatter write grant. */
export interface PairedHistoryWitness {
  kind: 'journal-only';
  anchor: KnownStatusAnchor;
  configDigest: string;
  policyAt: string;
  issuanceSha256: string;
  generation: string;
  current(): boolean;
}
const MAX_READ = 16 * 1024;
const MAX_TRACKED = 256;
const safeGeneration = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** No persistent or global permission cache. Every prepare/completion obtains a new nonce-bound server read. */
export class DeviceGitHubReads {
  readonly #requests = new Map<string, object>();
  readonly #authorities = new Map<string, { signature: string; token: object }>();
  readonly #client: Pick<LinkClient, 'call'>;
  readonly #features: DeviceFeatureSession;
  readonly #pairs: PairStore;
  readonly #now: () => number;
  readonly #scope: { current(): boolean; open(base: string): boolean };
  #disposed = false;
  constructor(
    client: Pick<LinkClient, 'call'>,
    features: DeviceFeatureSession,
    pairs: PairStore,
    scope: { current(): boolean; open(base: string): boolean },
    now: () => number = Date.now,
  ) {
    this.#client = client;
    this.#features = features;
    this.#pairs = pairs;
    this.#scope = scope;
    this.#now = now;
  }

  dispose(): void {
    this.#disposed = true;
    this.#requests.clear();
    this.#authorities.clear();
  }

  #begin(
    key: string,
  ): { context: FeatureCurrent; current: () => boolean; scopeCurrent: () => boolean } | null {
    const context = this.#features.current();
    if (this.#disposed || !context || !this.#features.online() || !this.#scope.current()) return null;
    // Eviction invalidates an older ticket rather than allowing an unbounded per-row cache.
    if (!this.#requests.has(key) && this.#requests.size >= MAX_TRACKED) {
      const oldest = this.#requests.keys().next().value!;
      this.#requests.delete(oldest);
      this.#authorities.delete(oldest);
    }
    const token = {};
    this.#requests.set(key, token);
    const started = this.#now();
    const scopeCurrent = () =>
      !this.#disposed &&
      this.#scope.current() &&
      this.#features.online() &&
      this.#features.stillCurrent(context) &&
      this.#now() >= started &&
      this.#now() - started <= GITHUB_REPOSITORY_STATUS_MAX_AGE_MS;
    return {
      context,
      scopeCurrent,
      current: () => scopeCurrent() && this.#requests.get(key) === token,
    };
  }

  /** Installation comes from the signed full-operation context. G0 separately verifies its hash and principal. */
  async repository(raw: OpContext): Promise<PairedRepositoryStatus | null> {
    const issued = readOpContext(raw);
    if (!issued || issued.binding.kind !== 'github') return null;
    const binding = issued.binding;
    const key = `repo:${binding.installationId}/${binding.repositoryId}`;
    const pending = this.#begin(key);
    if (
      !pending ||
      issued.space !== pending.context.binding.space ||
      issued.epoch !== pending.context.epoch ||
      issued.recipient !== pending.context.binding.pair
    )
      return null;
    const response = await this.#client.call(
      '/v1/github/status',
      JSON.stringify({
        v: 1,
        mode: 'repository',
        space: issued.space,
        installationId: binding.installationId,
        repositoryId: binding.repositoryId,
      }),
      'POST',
      { retries: 0, canSend: pending.current },
    );
    // Late responses cannot overwrite a newer denial/verification. Accepted equal grants keep their existing
    // short-lived witnesses, so two operation completions for the same repository do not revoke each other.
    if (!pending.current()) return null;
    const deny = () => {
      this.#authorities.delete(key);
      return null;
    };
    if (!response.ok || response.body.byteLength > MAX_READ) return deny();
    const status = readGitHubRepositoryStatus(response.json);
    if (
      !status ||
      status.state !== 'verified' ||
      status.space !== issued.space ||
      status.epoch !== issued.epoch ||
      status.installationId !== binding.installationId ||
      status.repositoryId !== binding.repositoryId ||
      status.authorizationFence !== binding.authorizationFence ||
      status.checkedAt === null
    )
      return deny();
    const checked = Date.parse(status.checkedAt);
    // checkedAt is in the service clock domain; the pair owns the clock correction used by LinkClient.
    // The round-trip ticket bounds local lifetime independently. Excessively future timestamps are refused too.
    const current = pending.context;
    const pairTime = this.#now() + this.#clockShift(current);
    if (
      !Number.isFinite(pairTime) ||
      checked > pairTime ||
      pairTime - checked > GITHUB_REPOSITORY_STATUS_MAX_AGE_MS
    )
      return deny();
    const signature = stableJson([
      status.space,
      status.epoch,
      status.installationId,
      status.repositoryId,
      status.authorizationFence,
      status.bindingFingerprint,
    ]);
    const previous = this.#authorities.get(key);
    const authority = previous?.signature === signature ? previous : { signature, token: {} };
    this.#authorities.set(key, authority);
    return {
      status: Object.freeze({ ...status }) as PairedRepositoryStatus['status'],
      current: () =>
        pending.scopeCurrent() &&
        this.#authorities.get(key)?.token === authority.token &&
        this.#now() + this.#clockShift(current) >= checked &&
        this.#now() + this.#clockShift(current) - checked <= GITHUB_REPOSITORY_STATUS_MAX_AGE_MS,
    };
  }

  #clockShift(current: FeatureCurrent): number {
    const pair = this.#pairs.get(),
      binding = current.binding;
    return pair?.on &&
      pair.pair === binding.pair &&
      pair.origin === binding.origin &&
      pair.space === binding.space &&
      pair.device === binding.device &&
      pair.serviceKey === binding.serviceKey
      ? pair.shift
      : NaN;
  }

  async historyWitness(op: GitHubOpV2, raw: OpContext): Promise<PairedHistoryWitness | null> {
    const issued = readOpContext(raw),
      step = op.do[0];
    if (
      !issued ||
      issued.binding.kind !== 'github' ||
      !op.githubProof ||
      op.do.length !== 1 ||
      step?.k !== 'set' ||
      !this.#scope.open(op.base)
    )
      return null;
    const operation = await operationHash(op),
      proofSha256 = await gitHubStatusProofHash(op.githubProof);
    if (!operation || operation !== issued.operationHash || !proofSha256) return null;
    const pending = this.#begin(`history:${JSON.stringify([op.base, op.row, step.f, op.oid])}`);
    if (
      !pending ||
      !pending.context.capabilities.includes('github-history-witness-v1') ||
      issued.space !== pending.context.binding.space ||
      issued.epoch !== pending.context.epoch ||
      issued.recipient !== pending.context.binding.pair
    )
      return null;
    const current = () => pending.current() && this.#scope.open(op.base);
    const response = await this.#client.call(
      '/v1/github/status',
      JSON.stringify({
        v: 1,
        mode: 'status-history-witness-v1',
        base: op.base,
        row: op.row,
        field: step.f,
        oid: op.oid,
        operationHash: operation,
        proofSha256,
      }),
      'POST',
      { retries: 0, canSend: current },
    );
    if (!current() || !response.ok || response.body.byteLength > MAX_READ) return null;
    const value = response.json;
    if (
      !statusObject(value) ||
      value.v !== 1 ||
      value.mode !== 'status-history-witness-v1' ||
      value.kind !== 'journal-only' ||
      value.space !== issued.space ||
      value.epoch !== issued.epoch ||
      value.recipient !== issued.recipient ||
      value.base !== op.base ||
      value.row !== op.row ||
      value.field !== step.f ||
      value.oid !== op.oid ||
      value.operationHash !== operation ||
      value.proofSha256 !== proofSha256 ||
      value.authorizationFence !== issued.binding.authorizationFence ||
      value.configDigest !== op.source.configDigest ||
      typeof value.policyAt !== 'string' ||
      !/^[a-f0-9]{64}$/.test(String(value.issuanceSha256)) ||
      typeof value.generation !== 'string' ||
      !value.generation ||
      value.generation.length > 256 ||
      !statusObject(value.snapshot) ||
      Object.keys(value.snapshot).sort().join(',') !== 'kind,sha256' ||
      !['confirmed-preimage', 'owned-postimage'].includes(String(value.snapshot.kind)) ||
      !/^[a-f0-9]{64}$/.test(String(value.snapshot.sha256)) ||
      Object.keys(value).some(
        (key) =>
          ![
            'ok',
            'v',
            'mode',
            'kind',
            'space',
            'epoch',
            'recipient',
            'base',
            'row',
            'field',
            'oid',
            'operationHash',
            'proofSha256',
            'issuanceSha256',
            'authorizationFence',
            'configDigest',
            'policyAt',
            'anchor',
            'generation',
            'snapshot',
          ].includes(key),
      )
    )
      return null;
    const anchor = parseStatusAnchor(value.anchor, step.f);
    if (!anchor || !sameStatusAnchor(anchor, op.source.statusAnchor, step.f)) return null;
    return Object.freeze({
      kind: 'journal-only',
      anchor: Object.freeze(anchor),
      configDigest: value.configDigest,
      policyAt: value.policyAt,
      issuanceSha256: value.issuanceSha256 as string,
      generation: value.generation,
      current,
    });
  }

  /** Only literal, independently committed server state. A held reply has no value-bearing return object. */
  async row(input: DeviceStatusScope): Promise<PairedRowStatus | null> {
    const { base, row, field } = input;
    if (![base, row, field].every(statusId) || !this.#scope.open(base)) return null;
    const pending = this.#begin(`row:${JSON.stringify([base, row, field])}`);
    if (!pending) return null;
    const current = () => pending.current() && this.#scope.open(base);
    const response = await this.#client.call(
      '/v1/github/status',
      JSON.stringify({
        v: 1,
        mode: 'row-status',
        base,
        row,
        field,
      }),
      'POST',
      { retries: 0, canSend: current },
    );
    if (!current() || !response.ok || response.body.byteLength > MAX_READ) return null;
    const value = response.json;
    if (
      !statusObject(value) ||
      value.v !== 1 ||
      value.mode !== 'row-status' ||
      value.state !== 'known' ||
      value.space !== pending.context.binding.space ||
      value.epoch !== pending.context.epoch ||
      value.base !== base ||
      value.row !== row ||
      value.field !== field ||
      !safeGeneration(value.generation) ||
      Object.keys(value).some(
        (key) =>
          ![
            'ok',
            'v',
            'mode',
            'state',
            'space',
            'epoch',
            'base',
            'row',
            'field',
            'generation',
            'value',
            'anchor',
          ].includes(key),
      ) ||
      !Object.hasOwn(value, 'value') ||
      !isLogValue(value.value) ||
      (value.value !== null && typeof value.value === 'object') ||
      exactCanonicalJson(value.value, 8 * 1024) === null
    )
      return null;
    const anchor = parseStatusAnchor(value.anchor, field);
    if (!anchor) return null;
    return Object.freeze({
      scope: Object.freeze({ base, row, field }),
      epoch: value.epoch,
      generation: value.generation,
      value: value.value,
      anchor: Object.freeze(anchor),
      current,
    });
  }
}
