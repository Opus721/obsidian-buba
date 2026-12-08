// Durable device-local FIFO, never a Sync file or a memory fallback. Failed persistence leaves eligibility unknown.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { App } from 'obsidian';
import { exactCanonicalJson, stableJson } from '../../../../core/link/canonical.ts';
import { statusId } from '../../../../core/link/status-anchor.ts';
import { isDeviceId } from '../../../../core/storage/types.ts';
import type {
  ObservationBaseline,
  ObservationRecord,
  ObservationScope,
  ObservationStorageScope,
  GitHubStatusIntent,
} from './types.ts';
import { snapshotStorageScope, snapshotScope, unboundScope } from './types.ts';
import { ObservationCoherence } from './coherence.ts';
import { readStatusIntent } from './intent.ts';

export const OBSERVATION_LIMITS = {
  count: 256,
  rowBytes: 1024 * 1024,
  totalBytes: 32 * 1024 * 1024,
} as const;
const DATABASE_KEY = 'buba-github-observations';
type Limits = { count: number; rowBytes: number; totalBytes: number };
interface Schema extends DBSchema {
  rows: { key: string; value: ObservationRecord };
  meta: { key: 'totals'; value: { bytes: number; overflow: boolean; intentKeys?: string[] } };
  pauses: { key: string; value: true };
  channels: { key: string; value: true };
}
const keyOf = (scope: ObservationStorageScope) =>
  'kind' in scope
    ? JSON.stringify(['unbound', scope.base, scope.row, scope.field])
    : JSON.stringify([scope.origin, scope.space, scope.base, scope.row, scope.field]);
const size = (record: ObservationRecord) => new TextEncoder().encode(stableJson(record)).byteLength;
const rowKey = (scope: ObservationStorageScope) =>
  'kind' in scope
    ? JSON.stringify(['unbound', scope.base, scope.row])
    : JSON.stringify([scope.origin, scope.space, scope.base, scope.row]);
const empty = (scope: ObservationStorageScope): ObservationRecord => ({
  v: 1,
  scope: structuredClone(scope),
  generation: 0,
  nextSequence: 1,
  baseline: null,
  pending: [],
  paused: false,
  overflow: false,
});
const checkScope = (scope: ObservationStorageScope) => {
  if ('kind' in scope) {
    if (scope.kind !== 'unbound' || ![scope.base, scope.row, scope.field].every(statusId))
      throw new Error('github-observation-scope');
    return;
  }
  let url: URL;
  try {
    url = new URL(scope.origin);
  } catch {
    throw new Error('github-observation-scope');
  }
  if (
    url.origin !== scope.origin ||
    url.username ||
    url.password ||
    !['https:', 'http:'].includes(url.protocol) ||
    ![scope.space, scope.base, scope.row, scope.field].every(statusId)
  )
    throw new Error('github-observation-scope');
};
const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
function identity(app: App): string | null {
  const value: unknown = app.loadLocalStorage(DATABASE_KEY);
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !/^[0-9a-f]{32}$/.test(value))
    throw new Error('github-observation-identity');
  return value;
}

const refuse = async (tx: { abort(): void; done: Promise<unknown> }, why: string): Promise<never> => {
  tx.abort();
  try {
    await tx.done;
  } catch {
    /* Complete the failed transaction before reporting unknown. */
  }
  throw new Error(why);
};

export class DeviceObservationStore {
  readonly #app: App;
  #name = '';
  readonly #device: string;
  readonly #identity: string | null;
  readonly #channel = randomId();
  readonly #dirty = new Set<string>();
  readonly #lost = new Set<string>();
  readonly #failed = new Set<string>();
  readonly #limits: Limits;
  #db: Promise<IDBPDatabase<Schema>> | undefined;
  #initializing: Promise<void> | undefined;
  #coherence: ObservationCoherence | undefined;
  #intentCoherence: ObservationCoherence | undefined;
  #intentQueue: Promise<unknown> = Promise.resolve();
  #channels: string[] = [];
  #registered = false;
  #witness: object | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #closed = false;
  #globalHeld = false;
  readonly #busy = new Map<string, number>();
  readonly #versions = new Map<string, number>();
  constructor(app: App, device: string, limits: Limits = OBSERVATION_LIMITS) {
    this.#app = app;
    if (!isDeviceId(device)) throw new Error('github-observation-device');
    this.#device = device;
    const id = identity(app); // Present malformed evidence is preserved, never mistaken for a new installation.
    this.#identity = id;
    if (id) this.#name = `${DATABASE_KEY}-${id}-${device}`;
    for (const key of ['count', 'rowBytes', 'totalBytes'] as const)
      if (!Number.isSafeInteger(limits[key]) || limits[key] < 1 || limits[key] > OBSERVATION_LIMITS[key])
        throw new Error('github-observation-limits');
    this.#limits = { ...limits };
  }
  get device(): string {
    return this.#device;
  }
  #saveDirty(): void {
    if (!this.#registered) return; // Initial registration persists this exact frozen intent under the handoff.
    this.#persistDirty();
  }
  #persistDirty(): void {
    const value = [...this.#dirty].sort();
    const key = this.#channelKey(this.#channel);
    this.#app.saveLocalStorage(key, value);
    if (stableJson(this.#app.loadLocalStorage(key)) !== stableJson(value))
      throw new Error('github-observation-intent-not-durable');
  }
  #channelKey(channel: string) {
    return `${this.#name}-pending-${channel}`;
  }
  #otherProducersSettled(keys: readonly string[]): boolean {
    try {
      for (const channel of this.#channels) {
        if (channel === this.#channel) continue;
        const value: unknown = this.#app.loadLocalStorage(this.#channelKey(channel));
        if (
          !Array.isArray(value) ||
          !value.every((key) => typeof key === 'string') ||
          keys.some((key) => value.includes(key))
        )
          return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  async #initialize(): Promise<void> {
    if (
      this.#app.loadLocalStorage(`${DATABASE_KEY}-initialization-failed`) !== undefined &&
      this.#app.loadLocalStorage(`${DATABASE_KEY}-initialization-failed`) !== null
    )
      throw new Error('github-observation-initialization-failed');
    // A neutral strict transaction serializes first initialization across windows before a name exists.
    const lock = await openDB(`${DATABASE_KEY}-identity`, 1, {
      upgrade(db) {
        db.createObjectStore('lock');
      },
    });
    try {
      const tx = lock.transaction('lock', 'readwrite', { durability: 'strict' });
      await tx.store.get('identity');
      let id = identity(this.#app);
      if (this.#identity && id !== this.#identity) throw new Error('github-observation-identity-changed');
      if (!id) {
        id = randomId();
        this.#app.saveLocalStorage(DATABASE_KEY, id);
        if (identity(this.#app) !== id) throw new Error('github-observation-identity-not-durable');
      }
      this.#name = `${DATABASE_KEY}-${id}-${this.#device}`;
      await tx.done;
    } finally {
      lock.close();
    }
    this.#db = openDB<Schema>(this.#name, 2, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('rows')) db.createObjectStore('rows');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('pauses')) db.createObjectStore('pauses');
        if (!db.objectStoreNames.contains('channels')) db.createObjectStore('channels');
      },
    });
    const db = await this.#db;
    this.#coherence = new ObservationCoherence(`${this.#name}-coherence`);
    this.#intentCoherence = new ObservationCoherence(`${this.#name}-intent-lock`);
    await this.#coherence.write(async () => {
      const tx = db.transaction('channels', 'readwrite', { durability: 'strict' });
      this.#persistDirty();
      await tx.store.put(true, this.#channel);
      await tx.done;
      this.#registered = true;
    });
    // Legacy pre-release producer hints are never discarded merely because the protocol acquired private channels.
    const legacy: unknown = this.#app.loadLocalStorage(`${this.#name}-pending`);
    if (legacy !== null && legacy !== undefined) {
      if (!Array.isArray(legacy) || !legacy.every((key) => typeof key === 'string'))
        throw new Error('github-observation-dirty-record');
      for (const key of legacy) this.#lost.add(key);
    }
  }
  async ready(): Promise<void> {
    if (this.#closed) return Promise.reject(new Error('github-observation-closed'));
    await (this.#initializing ??= this.#initialize());
    for (let attempt = 0; attempt < 8; attempt++) {
      const witness = await this.#coherence!.ready();
      if (this.#witness === witness) return;
      const db = await this.#db!,
        tx = db.transaction('channels');
      const [channels, values] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll()]);
      await tx.done;
      if (
        channels.length > 256 ||
        !channels.every((id) => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)) ||
        !values.every((value) => value === true)
      )
        throw new Error('github-observation-channel');
      if (!this.#coherence!.current(witness)) continue;
      this.#channels = channels;
      this.#witness = witness;
      return;
    }
    throw new Error('github-observation-generation');
  }
  async #open() {
    await this.ready();
    return await this.#db!;
  }
  witness(): object | null {
    return this.#witness;
  }
  current(witness: object | null): boolean {
    return !!witness && this.#witness === witness && this.#coherence?.current(witness) === true;
  }
  #write<T>(run: () => Promise<T>): Promise<T> {
    const work = this.#queue.then(async () => {
      await this.ready();
      const result = await this.#coherence!.write(run);
      await this.ready();
      return result;
    });
    this.#queue = work.catch(() => {});
    return work;
  }
  async close(): Promise<void> {
    await this.#queue.catch(() => {});
    if (this.#registered && !this.#dirty.size && !this.#failed.size) {
      try {
        await this.#coherence!.write(async () => {
          await (await this.#db!).delete('channels', this.#channel);
        });
        this.#app.saveLocalStorage(this.#channelKey(this.#channel), undefined);
      } catch {
        /* An empty registered channel can safely remain; uncertainty is never erased. */
      }
    }
    this.#closed = true;
    this.#coherence?.close();
    this.#intentCoherence?.close();
    try {
      (await this.#db)?.close();
    } catch {
      /* The durable uncertainty marker remains; disposal grants nothing. */
    }
    this.#db = undefined;
  }
  /** Called synchronously before the first await: an event makes every previously prepared token unusable. */
  #start(key: string): (success: boolean) => void {
    if (this.#closed) throw new Error('github-observation-closed');
    this.#versions.set(key, (this.#versions.get(key) ?? 0) + 1);
    this.#busy.set(key, (this.#busy.get(key) ?? 0) + 1);
    this.#dirty.add(key);
    try {
      this.#saveDirty();
    } catch (error) {
      this.#failed.add(key);
      this.#busy.set(key, this.#busy.get(key)! - 1);
      throw error;
    }
    return (success) => {
      if (!success) {
        this.#failed.add(key);
        if (!this.#registered) this.#app.saveLocalStorage(`${DATABASE_KEY}-initialization-failed`, true);
      }
      this.#busy.set(key, this.#busy.get(key)! - 1);
      if (!this.#busy.get(key) && !this.#lost.has(key) && !this.#failed.has(key)) {
        this.#dirty.delete(key);
        try {
          this.#saveDirty();
        } catch (error) {
          this.#failed.add(key);
          throw error;
        }
      }
    };
  }
  revision(scope: ObservationStorageScope): number {
    return this.#versions.get(keyOf(scope)) ?? 0;
  }
  settled(scope: ObservationStorageScope): boolean {
    const key = keyOf(scope);
    if (!this.current(this.#witness)) return false;
    try {
      if (
        this.#app.loadLocalStorage(`${DATABASE_KEY}-initialization-failed`) !== undefined &&
        this.#app.loadLocalStorage(`${DATABASE_KEY}-initialization-failed`) !== null
      )
        return false;
      const id = identity(this.#app);
      if (!id || this.#name !== `${DATABASE_KEY}-${id}-${this.#device}`) return false;
      for (const channel of this.#channels) {
        const value: unknown = this.#app.loadLocalStorage(this.#channelKey(channel));
        if (!Array.isArray(value) || !value.every((item) => typeof item === 'string') || value.includes(key))
          return false;
      }
    } catch {
      return false;
    }
    return (
      !this.#closed &&
      !this.#globalHeld &&
      !this.#busy.get(key) &&
      !this.#failed.has(key) &&
      !this.#lost.has(key)
    );
  }
  async read(scope: ObservationStorageScope): Promise<ObservationRecord> {
    scope = snapshotStorageScope(scope);
    checkScope(scope);
    const db = await this.#open();
    const stored = await db.get('rows', keyOf(scope)),
      record = stored ?? empty(scope);
    const totals = await db.get('meta', 'totals');
    if (!totals && (stored || (await db.count('rows')) > 0)) throw new Error('github-observation-totals');
    if (
      totals &&
      (!Number.isSafeInteger(totals.bytes) || totals.bytes < 0 || typeof totals.overflow !== 'boolean')
    )
      throw new Error('github-observation-totals');
    const pause = await db.get('pauses', rowKey(scope));
    if (pause !== undefined && pause !== true) throw new Error('github-observation-pause');
    if (pause) record.paused = true;
    if (totals?.overflow) {
      this.#globalHeld = true;
      record.overflow = true;
    }
    if (
      record.v !== 1 ||
      keyOf(record.scope) !== keyOf(scope) ||
      ('kind' in scope && record.baseline !== null) ||
      !Number.isSafeInteger(record.generation) ||
      record.generation < 0
    )
      throw new Error('github-observation-record');
    return structuredClone(record);
  }
  /** Serialized across windows with this exact logical device. No journal author can race the same intent. */
  serializeIntent<T>(run: () => Promise<T>): Promise<T> {
    const work = this.#intentQueue.then(async () => {
      await this.ready();
      return this.#intentCoherence!.write(run);
    });
    this.#intentQueue = work.catch(() => {});
    return work;
  }
  #checkedIntentKeys(value: unknown): string[] {
    if (!Array.isArray(value) || value.length > this.#limits.count)
      throw new Error('github-observation-intent-index');
    const candidates: readonly unknown[] = value;
    const keys: string[] = [];
    for (const key of candidates) {
      if (typeof key !== 'string' || key.length > 4096) throw new Error('github-observation-intent-index');
      keys.push(key);
    }
    if (new Set(keys).size !== keys.length) throw new Error('github-observation-intent-index');
    return keys;
  }
  async #intentKeys(): Promise<string[]> {
    const db = await this.#open(),
      saved = await db.get('meta', 'totals');
    if (saved?.intentKeys !== undefined) return this.#checkedIntentKeys(saved.intentKeys);
    if (!saved) {
      if ((await db.count('rows')) === 0) return [];
      throw new Error('github-observation-totals');
    }
    // One lazy migration in the existing meta record. Subsequent ordinary rounds load only active intent rows.
    return this.#write(async () => {
      const tx = db.transaction(['rows', 'meta'], 'readwrite', { durability: 'strict' });
      const rows = tx.objectStore('rows'),
        meta = tx.objectStore('meta'),
        totals = await meta.get('totals');
      if (totals?.intentKeys !== undefined) {
        const keys = this.#checkedIntentKeys(totals.intentKeys);
        await tx.done;
        return keys;
      }
      const [keys, records] = await Promise.all([rows.getAllKeys(), rows.getAll()]);
      const active = this.#checkedIntentKeys(keys.filter((_, index) => records[index]?.intent !== undefined));
      if (!totals) {
        if (records.length) return refuse(tx, 'github-observation-totals');
        await tx.done;
        return [];
      }
      await meta.put({ ...totals, intentKeys: active }, 'totals');
      await tx.done;
      return active;
    });
  }
  async intents(): Promise<GitHubStatusIntent[]> {
    const keys = await this.#intentKeys(),
      db = await this.#open(),
      tx = db.transaction('rows');
    const records = await Promise.all(keys.map((key) => tx.store.get(key)));
    await tx.done;
    const result: GitHubStatusIntent[] = [];
    for (const record of records)
      if (record?.intent !== undefined) {
        const intent = await readStatusIntent(record.intent).catch(() => null);
        // A damaged private row remains untouched and pending; it cannot suppress other independent rows.
        if (
          !intent ||
          intent.device !== this.#device ||
          !record.scope ||
          typeof record.scope !== 'object' ||
          keyOf(intent.scope) !== keyOf(record.scope)
        )
          continue;
        result.push(intent);
        if (result.length > this.#limits.count) throw new Error('github-observation-intent-limit');
      }
    return result;
  }
  /** First authorized reservation wins. Different evidence is retained pending, never replaced or evicted. */
  async reserveIntent(
    scope: ObservationScope,
    candidate: GitHubStatusIntent,
  ): Promise<GitHubStatusIntent | null> {
    scope = snapshotScope(scope);
    checkScope(scope);
    const frozen = await readStatusIntent(candidate);
    if (!frozen || frozen.device !== this.#device || keyOf(frozen.scope) !== keyOf(scope)) return null;
    await this.#intentKeys();
    const key = keyOf(scope),
      finish = this.#start(key);
    let success = false;
    try {
      const db = await this.#open();
      const result = await this.#write(async () => {
        const tx = db.transaction(['rows', 'meta'], 'readwrite', { durability: 'strict' });
        const rows = tx.objectStore('rows'),
          meta = tx.objectStore('meta');
        const record = await rows.get(key),
          totals = await meta.get('totals');
        if (
          !record ||
          record.v !== 1 ||
          !record.baseline ||
          record.paused ||
          record.overflow ||
          !totals ||
          totals.overflow ||
          !Number.isSafeInteger(totals.bytes) ||
          totals.bytes < 0
        ) {
          await tx.done;
          return null;
        }
        if (record.intent !== undefined) {
          await tx.done;
          return structuredClone(record.intent);
        }
        const intentKeys = this.#checkedIntentKeys(totals.intentKeys);
        if (!intentKeys.includes(key) && intentKeys.length >= this.#limits.count) {
          await tx.done;
          return null;
        }
        const next = { ...record, generation: record.generation + 1, intent: frozen };
        const bytes = totals.bytes - size(record) + size(next);
        if (size(next) > this.#limits.rowBytes || bytes > this.#limits.totalBytes) {
          await tx.done;
          return null;
        }
        await rows.put(next, key);
        await meta.put({ ...totals, bytes, intentKeys: [...new Set([...intentKeys, key])] }, 'totals');
        await tx.done;
        return structuredClone(frozen);
      });
      success = true;
      if (!result) return null;
      const parsed = await readStatusIntent(result);
      const reread = (await this.read(scope)).intent;
      return parsed && stableJson(parsed) === stableJson(reread) ? parsed : null;
    } finally {
      finish(success);
    }
  }
  /** Clear only after ordinary full observable completion. Preserves the FIFO and all observation state. */
  async finishIntent(scope: ObservationScope, digest: string): Promise<void> {
    await this.#intentKeys();
    const key = keyOf(scope),
      finish = this.#start(key);
    let success = false;
    try {
      const db = await this.#open();
      await this.#write(async () => {
        const tx = db.transaction(['rows', 'meta'], 'readwrite', { durability: 'strict' });
        const rows = tx.objectStore('rows'),
          meta = tx.objectStore('meta');
        const record = await rows.get(key),
          totals = await meta.get('totals');
        if (!record || record.intent?.intentSha256 !== digest) {
          await tx.done;
          return;
        }
        if (!totals || totals.overflow) return refuse(tx, 'github-observation-totals');
        const next = { ...record, generation: record.generation + 1 };
        delete next.intent;
        await rows.put(next, key);
        await meta.put(
          {
            ...totals,
            bytes: totals.bytes - size(record) + size(next),
            intentKeys: this.#checkedIntentKeys(totals.intentKeys).filter((value) => value !== key),
          },
          'totals',
        );
        await tx.done;
      });
      success = true;
    } finally {
      finish(success);
    }
  }
  async capture(
    scope: ObservationStorageScope,
    input: { now: unknown; receipt: unknown; authored?: boolean; was?: unknown; confirmed?: boolean },
  ): Promise<void> {
    scope = snapshotStorageScope(scope);
    checkScope(scope);
    // Freeze before IndexedDB awaits; no later caller mutation can replace an observed transition.
    const frozen = exactCanonicalJson(
      {
        now: input.now ?? null,
        receipt: input.receipt ?? null,
        authored: input.authored === true,
        confirmed: input.confirmed !== false,
        ...(Object.hasOwn(input, 'was') ? { was: input.was ?? null } : {}),
      },
      this.#limits.rowBytes,
    );
    const key = keyOf(scope),
      finish = this.#start(key);
    let success = false;
    try {
      const db = await this.#open();
      await this.#write(async () => {
        const tx = db.transaction(['rows', 'meta', 'pauses'], 'readwrite', { durability: 'strict' });
        const rows = tx.objectStore('rows'),
          meta = tx.objectStore('meta');
        const stored = await rows.get(key),
          previous = stored ?? empty(scope),
          record = structuredClone(previous);
        const savedTotals = await meta.get('totals');
        if (!savedTotals && (await rows.count()) > 0) await refuse(tx, 'github-observation-totals');
        const totals = savedTotals ?? { bytes: 0, overflow: false, intentKeys: [] };
        if (!Number.isSafeInteger(totals.bytes) || totals.bytes < 0 || typeof totals.overflow !== 'boolean') {
          await refuse(tx, 'github-observation-totals');
        }
        if (totals.overflow && !stored) {
          await tx.done;
          success = true;
          return;
        }
        if (record.v !== 1) {
          await refuse(tx, 'github-observation-record');
        }
        if (
          !Number.isSafeInteger(record.generation) ||
          record.generation < 0 ||
          record.generation >= Number.MAX_SAFE_INTEGER ||
          !Number.isSafeInteger(record.nextSequence) ||
          record.nextSequence < 1 ||
          record.nextSequence >= Number.MAX_SAFE_INTEGER ||
          !Array.isArray(record.pending) ||
          record.pending.length > this.#limits.count
        ) {
          await refuse(tx, 'github-observation-record');
        }
        record.generation++;
        if (frozen === null || record.overflow || totals.overflow) record.overflow = true;
        else {
          const value = JSON.parse(frozen) as {
            now: unknown;
            receipt: unknown;
            authored: boolean;
            confirmed: boolean;
            was?: unknown;
          };
          const tail = record.pending.at(-1);
          const last = tail ? tail.now : record.baseline?.value;
          const lastReceipt = tail ? tail.receipt : record.baseline?.observedReceipt;
          if (
            last !== undefined &&
            stableJson(last) === stableJson(value.now) &&
            stableJson(lastReceipt ?? null) === stableJson(value.receipt) &&
            !value.authored
          ) {
            // Repeated cache deliveries are not a new observed intent. A→B→A is never collapsed.
            if (tail && value.confirmed) tail.confirmed = true;
          } else {
            const known = Object.hasOwn(value, 'was') || last !== undefined;
            const was = Object.hasOwn(value, 'was') ? value.was : last;
            const id =
              'obs' +
              Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
                byte.toString(16).padStart(2, '0'),
              ).join('');
            record.pending.push({
              id,
              sequence: record.nextSequence++,
              was: was ?? null,
              wasKnown: known,
              now: value.now,
              receipt: value.receipt,
              authored: value.authored,
              confirmed: value.confirmed,
            });
          }
        }
        const nextBytes = size(record),
          oldBytes = stored ? size(previous) : 0;
        if (
          record.pending.length > this.#limits.count ||
          nextBytes > this.#limits.rowBytes ||
          totals.bytes - oldBytes + nextBytes > this.#limits.totalBytes
        ) {
          // Preserve the entire existing FIFO; a durable latch records the unrepresentable boundary. Never evict/TTL
          // old evidence or later turn an overflow into a known empty queue.
          record.pending = previous.pending;
          record.nextSequence = previous.nextSequence;
          record.overflow = true;
          if (totals.bytes - oldBytes + nextBytes > this.#limits.totalBytes) {
            totals.overflow = true;
            this.#globalHeld = true;
            if (!stored) {
              await meta.put(totals, 'totals');
              await tx.done;
              success = true;
              return;
            }
          }
        }
        totals.bytes = Math.max(0, totals.bytes - oldBytes + size(record));
        await rows.put(record, key);
        await meta.put(totals, 'totals');
        await tx.done;
        success = true;
      });
    } finally {
      finish(success);
    }
  }
  async commit(
    scope: ObservationScope,
    generation: number,
    change: {
      baseline: ObservationBaseline;
      remove: number;
      paused: boolean;
      adopt?: {
        generation: number;
        pin: string;
        epoch: string;
        boundFirstSight?: string;
        current(): boolean;
      };
    },
  ): Promise<ObservationRecord | null> {
    scope = snapshotStorageScope(scope) as ObservationScope;
    checkScope(scope);
    if ('kind' in scope) throw new Error('github-observation-unbound-scope');
    const baseline = structuredClone(change.baseline),
      adoption = change.adopt ? { ...change.adopt } : undefined,
      remove = change.remove,
      paused = change.paused;
    const unboundKey = keyOf(unboundScope(scope));
    const key = keyOf(scope),
      finish = this.#start(key);
    const finishUnbound = adoption ? this.#start(unboundKey) : null;
    const revision = this.revision(scope),
      unboundRevision = this.revision(unboundScope(scope));
    let success = false;
    try {
      const db = await this.#open();
      return await this.#write(async () => {
        const tx = db.transaction(['rows', 'meta', 'pauses'], 'readwrite', { durability: 'strict' });
        try {
          const rows = tx.objectStore('rows'),
            meta = tx.objectStore('meta');
          const stored = await rows.get(key),
            record = stored ?? (adoption ? empty(scope) : undefined);
          const unbound = adoption ? await rows.get(unboundKey) : undefined;
          const unboundBytes = unbound ? size(unbound) : 0;
          const boundFirstSight = !!(
            adoption?.boundFirstSight &&
            record &&
            !record.baseline &&
            record.pending.length === 1 &&
            record.pending[0]!.id === adoption.boundFirstSight &&
            !record.pending[0]!.wasKnown &&
            !record.pending[0]!.authored &&
            unbound?.pending.length &&
            stableJson(record.pending[0]!.now) === stableJson(unbound.pending.at(-1)!.now) &&
            stableJson(record.pending[0]!.receipt) === stableJson(unbound.pending.at(-1)!.receipt)
          );
          if (
            !record ||
            record.v !== 1 ||
            record.generation !== generation ||
            record.overflow ||
            !Number.isSafeInteger(remove) ||
            remove < 0 ||
            (adoption
              ? !unbound ||
                unbound.v !== 1 ||
                unbound.baseline !== null ||
                unbound.generation !== adoption.generation ||
                unbound.overflow ||
                !unbound.pending.length ||
                remove !== unbound.pending.length ||
                (!boundFirstSight &&
                  (record.pending.length !== 0 || adoption.boundFirstSight !== undefined)) ||
                (unbound.adopted && stableJson(unbound.adopted.scope) !== stableJson(scope))
              : remove > record.pending.length)
          ) {
            await tx.done;
            success = true;
            return null;
          }
          const next: ObservationRecord = {
            ...record,
            generation: record.generation + 1,
            baseline,
            pending: adoption ? [] : record.pending.slice(remove),
            nextSequence: adoption
              ? Math.max(record.nextSequence, unbound!.nextSequence)
              : record.nextSequence,
            paused: record.paused || paused || (await tx.objectStore('pauses').get(rowKey(scope))) === true,
          };
          const adopted: ObservationRecord | null = adoption
            ? {
                ...unbound!,
                generation: unbound!.generation + 1,
                pending: [],
                adopted: {
                  v: 1,
                  scope: snapshotScope(scope),
                  pin: adoption.pin,
                  epoch: adoption.epoch,
                  generation: next.generation,
                  lastSequence: unbound!.nextSequence - 1,
                },
              }
            : null;
          const totals = await meta.get('totals');
          if (
            !totals ||
            !Number.isSafeInteger(totals.bytes) ||
            totals.bytes < 0 ||
            typeof totals.overflow !== 'boolean'
          )
            return await refuse(tx, 'github-observation-totals');
          const nextTotal =
            totals.bytes -
            (stored ? size(record) : 0) +
            size(next) +
            (adopted ? size(adopted) - unboundBytes : 0);
          if (
            totals.overflow ||
            size(next) > this.#limits.rowBytes ||
            (adopted && size(adopted) > this.#limits.rowBytes) ||
            nextTotal > this.#limits.totalBytes
          ) {
            if (adoption) {
              unbound!.overflow = true;
              unbound!.generation++;
              totals.bytes = Math.max(0, totals.bytes + size(unbound!) - unboundBytes);
              if (nextTotal > this.#limits.totalBytes) {
                totals.overflow = true;
                this.#globalHeld = true;
              }
              await rows.put(unbound!, unboundKey);
              await meta.put(totals, 'totals');
              await tx.done;
              success = true;
              return null;
            }
            record.overflow = true;
            record.generation++;
            await rows.put(record, key);
            await tx.done;
            success = true;
            return null;
          }
          const current = () => {
            try {
              return (
                !adoption ||
                (adoption.current() &&
                  this.revision(scope) === revision &&
                  this.revision(unboundScope(scope)) === unboundRevision &&
                  this.#otherProducersSettled([key, unboundKey]))
              );
            } catch {
              return false;
            }
          };
          if (!current()) {
            await tx.done;
            success = true;
            return null;
          }
          totals.bytes = Math.max(0, nextTotal);
          await rows.put(next, key);
          if (adopted) await rows.put(adopted, unboundKey);
          if (next.paused) await tx.objectStore('pauses').put(true, rowKey(scope));
          await meta.put(totals, 'totals');
          if (!current()) {
            tx.abort();
            await tx.done.catch(() => {});
            success = true;
            return null;
          }
          await tx.done;
          success = true;
          return structuredClone(next);
        } catch (error) {
          try {
            tx.abort();
          } catch {
            /* Already aborted or committed. */
          }
          await tx.done.catch(() => {});
          throw error;
        }
      });
    } finally {
      finish(success);
      finishUnbound?.(success);
    }
  }
}
