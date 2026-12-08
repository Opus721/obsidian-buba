// Historical keys are accepted only from the existing pinned/signed LinkClient channel, never from proof/vault data.
import type { App } from 'obsidian';
import type { GitHubProofTrust } from '../../../../core/link/github-proof.ts';
import { GITHUB_PROOF_KEYS_MAX } from '../../../../core/link/github-proof.ts';
import { exactCanonicalJson, stableJson } from '../../../../core/link/canonical.ts';
import { exportPublicKey, importPublicKey, keyFingerprint } from '../../../../core/link/sign.ts';
import type { LinkClient } from '../client.ts';
import type { PairState, PairStore } from '../state.ts';

export const GITHUB_PROOF_KEY_CACHE = 'buba-github-proof-keys';
interface Cache {
  v: 1;
  origin: string;
  space: string;
  pin: string;
  keys: string[];
}
export interface ProofKeyRead {
  trust: GitHubProofTrust;
  missing: string[];
  why?: string;
}
const binding = (state: PairState | null) =>
  state
    ? stableJson([
        state.url,
        state.origin,
        state.space,
        state.pair,
        state.device,
        state.svc,
        state.serviceKey,
        state.pairedAt,
        state.on,
      ])
    : '';
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const keysOnly = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

const frozenTrust = (trust: GitHubProofTrust): GitHubProofTrust =>
  Object.freeze({
    origin: trust.origin,
    space: trust.space,
    serviceKey: trust.serviceKey,
    ...(trust.historical
      ? {
          historical: Object.freeze({ ...trust.historical, keys: Object.freeze([...trust.historical.keys]) }),
        }
      : {}),
  });

export class DeviceGitHubProofKeys {
  readonly #app: Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>;
  readonly #pairs: Pick<PairStore, 'get' | 'onChange'>;
  readonly #client: Pick<LinkClient, 'call'>;
  readonly #off: () => void;
  #binding: string;
  #generation = 0;
  #disposed = false;
  #blocked = false;
  constructor(
    app: Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>,
    pairs: Pick<PairStore, 'get' | 'onChange'>,
    client: Pick<LinkClient, 'call'>,
  ) {
    this.#app = app;
    this.#pairs = pairs;
    this.#client = client;
    this.#binding = binding(pairs.get());
    this.#off = pairs.onChange((state) => {
      const next = binding(state);
      if (next === this.#binding) return; // contact/clock updates do not replace the pairing identity.
      this.#binding = next;
      this.#generation++;
      try {
        const old: unknown = this.#app.loadLocalStorage(GITHUB_PROOF_KEY_CACHE);
        if (old !== null && old !== undefined && (!object(old) || old.v !== 1)) {
          this.#blocked = true;
          return;
        }
        this.#app.saveLocalStorage(GITHUB_PROOF_KEY_CACHE, null);
        this.#blocked = this.#app.loadLocalStorage(GITHUB_PROOF_KEY_CACHE) !== null;
      } catch {
        this.#blocked = true;
      }
    });
  }
  get generation(): number {
    return this.#generation;
  }
  dispose(): void {
    this.#disposed = true;
    this.#generation++;
    this.#off();
  }
  #current(state: PairState, generation: number) {
    return (
      !this.#disposed &&
      generation === this.#generation &&
      state.on &&
      binding(this.#pairs.get()) === binding(state)
    );
  }
  #empty(scope: { origin: string; space: string }, why: string): ProofKeyRead {
    return {
      trust: frozenTrust({ origin: scope.origin, space: scope.space, serviceKey: null }),
      missing: [],
      why,
    };
  }
  async read(scope: { origin: string; space: string }): Promise<ProofKeyRead> {
    return this.#read({ origin: scope.origin, space: scope.space })
      .then((result) => ({ ...result, trust: frozenTrust(result.trust) }))
      .catch(() => this.#empty(scope, 'github-proof-key-cache-unavailable'));
  }
  async #read(scope: { origin: string; space: string }): Promise<ProofKeyRead> {
    const current = this.#pairs.get(),
      generation = this.#generation;
    if (!current?.on || current.origin !== scope.origin || current.space !== scope.space || this.#disposed)
      return this.#empty(scope, 'github-proof-unpaired');
    const state = { ...current },
      pin = await keyFingerprint(state.serviceKey);
    if (!pin || !this.#current(state, generation)) return this.#empty(scope, 'github-proof-pair-changed');
    const trust: GitHubProofTrust = {
      origin: state.origin,
      space: state.space,
      serviceKey: state.serviceKey,
    };
    const raw: unknown = this.#app.loadLocalStorage(GITHUB_PROOF_KEY_CACHE);
    if (this.#blocked) return { trust, missing: [], why: 'github-proof-key-cache-unavailable' };
    if (raw === null || raw === undefined) return { trust, missing: [] };
    if (
      !object(raw) ||
      raw.v !== 1 ||
      !keysOnly(raw, ['v', 'origin', 'space', 'pin', 'keys']) ||
      !Array.isArray(raw.keys) ||
      raw.keys.length > GITHUB_PROOF_KEYS_MAX ||
      raw.keys.some((key) => typeof key !== 'string')
    )
      return { trust, missing: [], why: 'github-proof-key-cache-version' };
    if (raw.origin !== state.origin || raw.space !== state.space || raw.pin !== pin)
      return { trust, missing: [] };
    const keys: string[] = [];
    for (const text of raw.keys as string[]) {
      const key = text.length <= 344 ? await importPublicKey(text) : null;
      if (!key || (await exportPublicKey(key)) !== text || keys.includes(text))
        return { trust, missing: [], why: 'github-proof-key-cache-shape' };
      keys.push(text);
    }
    if (!this.#current(state, generation)) return this.#empty(scope, 'github-proof-pair-changed');
    trust.historical = Object.freeze({
      origin: state.origin,
      space: state.space,
      pin,
      keys: Object.freeze(keys),
    });
    return { trust: Object.freeze(trust), missing: [] };
  }
  /** One explicit bounded read, no retry timer. Fingerprints select keys; they never assert trust. */
  async ensure(
    scope: { origin: string; space: string },
    fingerprints: readonly string[],
  ): Promise<ProofKeyRead> {
    if (fingerprints.length > GITHUB_PROOF_KEYS_MAX) return this.#empty(scope, 'github-proof-key-batch');
    return this.#ensure({ origin: scope.origin, space: scope.space }, [...fingerprints])
      .then((result) => ({ ...result, trust: frozenTrust(result.trust) }))
      .catch(() => this.#empty(scope, 'github-proof-key-cache-unavailable'));
  }
  async #ensure(
    scope: { origin: string; space: string },
    fingerprints: readonly string[],
  ): Promise<ProofKeyRead> {
    const wanted = [...new Set(fingerprints)];
    if (wanted.length > 32 || wanted.some((value) => !/^[A-Za-z0-9_-]{43}$/.test(value)))
      return this.#empty(scope, 'github-proof-key-batch');
    const generation = this.#generation,
      snapshot = this.#pairs.get();
    if (!snapshot?.on) return this.#empty(scope, 'github-proof-unpaired');
    const state = { ...snapshot },
      cached = await this.read(scope);
    if (!cached.trust.serviceKey || cached.why || !this.#current(state, generation)) return cached;
    const known = new Set<string>();
    for (const key of [cached.trust.serviceKey, ...(cached.trust.historical?.keys ?? [])])
      known.add((await keyFingerprint(key))!);
    const missing = wanted.filter((value) => !known.has(value));
    if (!missing.length) return cached;
    const answer = await this.#client.call(
      '/v1/github/proof-keys',
      JSON.stringify({ fingerprints: missing }),
      'POST',
      { retries: 0 },
    );
    if (!answer.ok || !this.#current(state, generation))
      return this.#empty(scope, 'github-proof-key-response');
    const text = exactCanonicalJson(answer.json, 256 * 1024);
    const value: unknown = text === null ? null : JSON.parse(text);
    if (
      !object(value) ||
      value.v !== 1 ||
      !keysOnly(value, ['v', 'keys', 'missing']) ||
      !Array.isArray(value.keys) ||
      !Array.isArray(value.missing) ||
      value.keys.length > 32 ||
      value.missing.length > 32
    )
      return this.#empty(scope, 'github-proof-key-response');
    const delivered = new Map<string, string>();
    for (const raw of value.keys) {
      const key = typeof raw === 'string' && raw.length <= 344 ? await importPublicKey(raw) : null;
      const fingerprint = key ? await keyFingerprint(raw as string) : null;
      if (
        !key ||
        (await exportPublicKey(key)) !== raw ||
        !fingerprint ||
        !missing.includes(fingerprint) ||
        delivered.has(fingerprint)
      )
        return this.#empty(scope, 'github-proof-key-response');
      delivered.set(fingerprint, raw as string);
    }
    const absent = value.missing as unknown[];
    if (
      absent.some(
        (fingerprint) =>
          typeof fingerprint !== 'string' || !missing.includes(fingerprint) || delivered.has(fingerprint),
      ) ||
      new Set(absent).size !== absent.length ||
      delivered.size + absent.length !== missing.length
    )
      return this.#empty(scope, 'github-proof-key-response');
    const pin = await keyFingerprint(state.serviceKey);
    if (!pin || !this.#current(state, generation)) return this.#empty(scope, 'github-proof-pair-changed');
    const keys = [...new Set([...(cached.trust.historical?.keys ?? []), ...delivered.values()])].slice(
      -GITHUB_PROOF_KEYS_MAX,
    );
    const record: Cache = { v: 1, origin: state.origin, space: state.space, pin, keys };
    this.#app.saveLocalStorage(GITHUB_PROOF_KEY_CACHE, record);
    if (stableJson(this.#app.loadLocalStorage(GITHUB_PROOF_KEY_CACHE)) !== stableJson(record)) {
      this.#blocked = true;
      return this.#empty(scope, 'github-proof-key-cache-not-durable');
    }
    this.#generation++;
    const savedGeneration = this.#generation;
    const result = await this.read(scope);
    if (!this.#current(state, savedGeneration)) return this.#empty(scope, 'github-proof-pair-changed');
    return { ...result, missing: absent as string[] };
  }
}
