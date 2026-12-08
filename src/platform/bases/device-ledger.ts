//                                                                                                               
// receipts and feed marks. IndexedDB keeps feed batches and individual call receipts outside Sync.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { App, DataAdapter } from 'obsidian';
import { newId, textHash } from '../../core/bases/ids.ts';
import { OpsError } from '../../core/bases/ops/errors.ts';
import type { OpsAnswer } from '../../core/bases/ops/types.ts';
import type { Remembered } from '../../core/bases/ops/write.ts';
import { CliError } from '../../core/cli/answer.ts';
import { JOURNAL_DIR } from '../../core/storage/types.ts';

const DATABASE_KEY = 'buba-agent-ledger';
const LEGACY_DIR = `${JOURNAL_DIR}/agents`;
const LEDGER_ID = /^[a-z0-9]{8}$/;
const FEED_BATCH_SIZE = 2048;
const CALL_KEEP_MS = 28 * 24 * 60 * 60 * 1000;

type LegacyAdapter = Pick<DataAdapter, 'exists' | 'list' | 'read'>;
type Call = { idem: string; print: string; at: number } & ({ answer: OpsAnswer } | { pending: string });
type FeedBatch = { from: number; hashes: (string | null)[] };

export interface FeedState {
  id: string;
  next: number;
  /** An old mark is valid only for the sequence prefix imported from the vault. */
  legacy?: { id: string; last: number };
}

interface LedgerSchema extends DBSchema {
  meta: { key: 'feed' | 'calls-imported'; value: FeedState | true };
  feed: { key: number; value: FeedBatch };
  calls: { key: string; value: Call; indexes: { at: number } };
}

type LedgerDb = IDBPDatabase<LedgerSchema>;

function databaseName(app: App, device: string): string {
  let id: unknown = app.loadLocalStorage(DATABASE_KEY);
  if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    app.saveLocalStorage(DATABASE_KEY, id);
    if (app.loadLocalStorage(DATABASE_KEY) !== id) throw new Error('The device ledger ID could not be saved');
  }
  return `${DATABASE_KEY}-${String(id)}-${device}`;
}

/** Bad or newer records remain in the source file. Scan line by line even if an old feed used megabyte lines. */
function* legacyLines(text: string): Generator<Record<string, unknown>> {
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf('\n', start);
    const end = newline === -1 ? text.length : newline;
    try {
      const value: unknown = JSON.parse(text.slice(start, end));
      if (value && typeof value === 'object' && (value as { v?: unknown }).v === 1)
        yield value as Record<string, unknown>;
    } catch {
      // A partial append may have left one invalid line.
    }
    start = end + 1;
  }
}

function feedState(value: FeedState | true | undefined): FeedState {
  if (!value || value === true) throw new Error('Missing feed state');
  return value;
}

const pendingError = (idem: string) =>
  new CliError(
    'internal',
    'The previous attempt may have changed the vault. Check the result before trying again.',
    {
      oid: idem,
    },
  );

export class DeviceLedger {
  readonly #app: App;
  readonly #device: string;
  readonly #now: () => number;
  #db: Promise<LedgerDb> | undefined;
  readonly #numbers = new Map<string, number>();
  #loadedUntil = 1;
  #feedQueue: Promise<unknown> = Promise.resolve();

  constructor(app: App, device: string, now: () => number = Date.now) {
    this.#app = app;
    this.#device = device;
    this.#now = now;
  }

  close(): void {
    void this.#db?.then(
      (db) => db.close(),
      () => {},
    );
  }

  #open(): Promise<LedgerDb> {
    return (this.#db ??= openDB<LedgerSchema>(databaseName(this.#app, this.#device), 1, {
      upgrade(db) {
        db.createObjectStore('meta');
        db.createObjectStore('feed', { keyPath: 'from' });
        db.createObjectStore('calls', { keyPath: 'idem' }).createIndex('at', 'at');
      },
    }).catch((error: unknown) => {
      this.#db = undefined;
      throw error;
    }));
  }

  async #prepareFeed(db: LedgerDb): Promise<FeedState> {
    const known = await db.get('meta', 'feed');
    if (known) return feedState(known);
    const adapter: LegacyAdapter = this.#app.vault.adapter;
    const path = `${LEGACY_DIR}/feed/${this.#device}.jsonl`;
    const batches: FeedBatch[] = [];
    let legacyId: string | undefined;
    let next = 1;
    if (await adapter.exists(path)) {
      for (const record of legacyLines(await adapter.read(path))) {
        const { ledger, from, k } = record;
        if (typeof ledger === 'string' && LEDGER_ID.test(ledger)) {
          legacyId ??= ledger;
        } else if (
          typeof from === 'number' &&
          Number.isSafeInteger(from) &&
          from >= next &&
          Array.isArray(k) &&
          Number.isSafeInteger(from + k.length)
        ) {
          for (let i = 0; i < k.length; i += FEED_BATCH_SIZE) {
            const hashes = k
              .slice(i, i + FEED_BATCH_SIZE)
              .map((hash: unknown) => (typeof hash === 'string' ? hash : null));
            batches.push({ from: from + i, hashes });
          }
          next = from + k.length;
        }
      }
    }
    // Without the old header a prior mark cannot be trusted. A fresh ID also distinguishes any marks from an
    // IndexedDB lost and rebuilt with only its original vault files.
    let id = newId().slice(-8);
    while (id === legacyId) id = newId().slice(-8);
    const initial: FeedState = legacyId
      ? { id, next, legacy: { id: legacyId, last: next - 1 } }
      : { id, next: 1 };
    const tx = db.transaction(['meta', 'feed'], 'readwrite', {
      durability: 'strict',
    });
    const meta = tx.objectStore('meta');
    const existing = await meta.get('feed');
    if (!existing) {
      const feed = tx.objectStore('feed');
      await Promise.all([
        ...(legacyId ? batches.map((batch) => feed.add(batch)) : []),
        meta.add(initial, 'feed'),
        tx.done,
      ]);
    } else await tx.done;
    return existing ? feedState(existing) : initial;
  }

  async ready(): Promise<FeedState> {
    return this.#prepareFeed(await this.#open());
  }

  /** Existing and new feed numbers. Every batch and the new sequence head commit together before returning. */
  number(keys: readonly string[]): Promise<Map<string, number>> {
    const run = this.#feedQueue.then(() => this.#number(keys));
    this.#feedQueue = run.catch(() => undefined);
    return run;
  }

  async #number(keys: readonly string[]): Promise<Map<string, number>> {
    const db = await this.#open();
    await this.#prepareFeed(db);
    const tx = db.transaction(['meta', 'feed'], 'readwrite', {
      durability: 'strict',
    });
    const meta = tx.objectStore('meta');
    const feed = tx.objectStore('feed');
    const [state, latest] = await Promise.all([
      meta.get('feed').then(feedState),
      feed.getAll(IDBKeyRange.lowerBound(this.#loadedUntil)),
    ]);
    // These batches were already on disk. An aborted transaction below can't invalidate the cache of them.
    for (const batch of latest)
      batch.hashes.forEach((hash, i) => {
        if (hash !== null && !this.#numbers.has(hash)) this.#numbers.set(hash, batch.from + i);
      });
    this.#loadedUntil = state.next;
    const numbers = new Map<string, number>();
    const fresh = new Map<string, number>();
    for (const key of keys) {
      const hash = textHash(key);
      let seq = this.#numbers.get(hash) ?? fresh.get(hash);
      if (seq === undefined) {
        seq = state.next + fresh.size;
        fresh.set(hash, seq);
      }
      numbers.set(key, seq);
    }
    if (fresh.size) {
      const hashes = [...fresh.keys()];
      const writes: Promise<unknown>[] = [];
      for (let i = 0; i < hashes.length; i += FEED_BATCH_SIZE)
        writes.push(
          feed.add({
            from: state.next + i,
            hashes: hashes.slice(i, i + FEED_BATCH_SIZE),
          }),
        );
      writes.push(meta.put({ ...state, next: state.next + hashes.length }, 'feed'));
      await Promise.all([...writes, tx.done]);
      for (const [hash, seq] of fresh) this.#numbers.set(hash, seq);
      this.#loadedUntil += fresh.size;
    } else await tx.done;
    return numbers;
  }

  async #prepareCalls(): Promise<LedgerDb> {
    const db = await this.#open();
    if (await db.get('meta', 'calls-imported')) return db;
    const adapter: LegacyAdapter = this.#app.vault.adapter;
    const dir = `${LEGACY_DIR}/calls`;
    const cutoff = this.#now() - CALL_KEEP_MS;
    const firstMonth = new Date(cutoff).toISOString().slice(0, 7);
    const calls = new Map<string, Call>();
    if (await adapter.exists(dir)) {
      for (const path of (await adapter.list(dir)).files) {
        const name = path.slice(path.lastIndexOf('/') + 1);
        const month = name.slice(this.#device.length + 1, -'.jsonl'.length);
        if (name !== `${this.#device}-${month}.jsonl` || !/^\d{4}-\d{2}$/.test(month) || month < firstMonth)
          continue;
        for (const { idem, print, at, answer } of legacyLines(await adapter.read(path))) {
          if (
            typeof idem === 'string' &&
            typeof print === 'string' &&
            typeof at === 'number' &&
            at >= cutoff &&
            answer &&
            typeof answer === 'object' &&
            !Array.isArray(answer) &&
            at >= (calls.get(idem)?.at ?? cutoff)
          )
            calls.set(idem, { idem, print, at, answer: answer as OpsAnswer });
        }
      }
    }
    const tx = db.transaction(['meta', 'calls'], 'readwrite', {
      durability: 'strict',
    });
    const meta = tx.objectStore('meta');
    if (!(await meta.get('calls-imported'))) {
      const store = tx.objectStore('calls');
      await Promise.all([
        ...[...calls.values()].map((call) => store.add(call)),
        meta.add(true, 'calls-imported'),
        tx.done,
      ]);
    } else await tx.done;
    return db;
  }

  async recall(idem: string, print: string): Promise<Remembered | null> {
    const db = await this.#prepareCalls();
    const tx = db.transaction('calls', 'readwrite');
    const cutoff = this.#now() - CALL_KEEP_MS;
    const old = IDBKeyRange.upperBound(cutoff, true);
    // Physically remove expired records, including pending ones. Only the time index is scanned.
    const [call, expired] = await Promise.all([tx.store.get(idem), tx.store.index('at').getAllKeys(old)]);
    await Promise.all([...expired.map((key) => tx.store.delete(key)), tx.done]);
    if (!call || call.at < cutoff) return null;
    if (call.print !== print) throw new OpsError('idem-mismatch', idem);
    if (!('answer' in call)) throw pendingError(idem);
    return { print: call.print, answer: call.answer };
  }

  /** Reserve the key durably before touching the vault, even when a second command window is open. */
  async reserve(idem: string, print: string): Promise<string | Remembered> {
    const db = await this.#prepareCalls();
    const tx = db.transaction('calls', 'readwrite', { durability: 'strict' });
    const known = await tx.store.get(idem);
    const at = this.#now();
    if (known && known.at >= at - CALL_KEEP_MS) {
      await tx.done;
      if (known.print !== print) throw new OpsError('idem-mismatch', idem);
      if (!('answer' in known)) throw pendingError(idem);
      return { print: known.print, answer: known.answer };
    }
    const pending = newId(at);
    await Promise.all([tx.store.put({ idem, print, at, pending }), tx.done]);
    return pending;
  }

  /** A command can release its own reservation when it knows the requested change did not start. */
  async release(idem: string, pending: string): Promise<void> {
    const db = await this.#prepareCalls();
    const tx = db.transaction('calls', 'readwrite', { durability: 'strict' });
    const call = await tx.store.get(idem);
    if (call && 'pending' in call && call.pending === pending)
      await Promise.all([tx.store.delete(idem), tx.done]);
    else await tx.done;
  }

  /** A reply is successful only after the receipt is committed. A failed commit leaves the reservation in place. */
  async complete(idem: string, pending: string, answer: OpsAnswer): Promise<void> {
    const db = await this.#prepareCalls();
    const tx = db.transaction('calls', 'readwrite', { durability: 'strict' });
    const call = await tx.store.get(idem);
    if (!call || !('pending' in call) || call.pending !== pending) {
      await tx.done;
      throw pendingError(idem);
    }
    try {
      await Promise.all([tx.store.put({ idem, print: call.print, at: this.#now(), answer }), tx.done]);
    } catch {
      throw pendingError(idem);
    }
  }
}
