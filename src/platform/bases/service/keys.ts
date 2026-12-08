//                                                                                                                     
// with a private key nobody can export, this code included (`newDeviceKey`, `src/core/link/sign.ts`). It is kept as
// the key objects themselves in the device's IndexedDB — the browser stores a non-extractable key without ever giving
// its bytes to a script — never in the vault, never in `data.json`, never in local storage: a key that went with Sync
// would sign on any device of the vault. One database per vault on the device, named like the previews' one.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { App } from 'obsidian';
import { newDeviceKey, toHex } from '../../../core/link/sign.ts';

/** Where the device's key pair lives; one pair per vault on the device. */
export interface KeyStore {
  get(): Promise<CryptoKeyPair | null>;
  /** Keeps a pair; a private key that can be exported is refused: it is not a device key. */
  put(pair: CryptoKeyPair): Promise<void>;
  drop(): Promise<void>;
}

/** A new device key pair: the private key is not extractable (checked, not trusted). */
export async function makeDeviceKey(): Promise<CryptoKeyPair> {
  const pair = await newDeviceKey();
  assertDeviceKey(pair);
  return pair;
}

function assertDeviceKey(pair: CryptoKeyPair): void {
  if (pair.privateKey.extractable) throw new Error('a device key must not be extractable');
  if (pair.privateKey.type !== 'private' || pair.publicKey.type !== 'public')
    throw new Error('not a key pair');
}

/** The pair held in memory only: for tests, and the fallback of nothing. */
export function memoryKeyStore(): KeyStore {
  let held: CryptoKeyPair | null = null;
  return {
    get: () => Promise.resolve(held),
    put: (pair) => {
      assertDeviceKey(pair);
      held = pair;
      return Promise.resolve();
    },
    drop: () => {
      held = null;
      return Promise.resolve();
    },
  };
}

const STORE = 'keys';
const RECORD = 'device';
/** Local storage key of the database's id: Obsidian prefixes it with the vault id (measured). */
const DATABASE_KEY = 'buba-link-keys';

interface KeySchema extends DBSchema {
  keys: { key: string; value: CryptoKeyPair };
}

/**
 * Database name `buba-link-<id>`, with a random id written once to the vault's local storage (`app.appId` is not public
 * API): another vault on the same device has its own key.
 */
function databaseName(app: App): string {
  let id: unknown = app.loadLocalStorage(DATABASE_KEY);
  if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) {
    id = toHex(crypto.getRandomValues(new Uint8Array(8)));
    app.saveLocalStorage(DATABASE_KEY, id);
  }
  return `buba-link-${String(id)}`;
}

/** The device's IndexedDB: the key objects as they are, structured-cloned by the browser, never as bytes. */
export function deviceKeyStore(app: App): KeyStore {
  let db: Promise<IDBPDatabase<KeySchema>> | null = null;
  const open = () =>
    (db ??= openDB<KeySchema>(databaseName(app), 1, {
      upgrade(base) {
        base.createObjectStore(STORE);
      },
    }));
  return {
    async get() {
      const pair = await (await open()).get(STORE, RECORD);
      if (!pair?.privateKey || !pair.publicKey || pair.privateKey.extractable) return null;
      return pair;
    },
    async put(pair) {
      assertDeviceKey(pair);
      await (await open()).put(STORE, pair, RECORD);
    },
    async drop() {
      await (await open()).delete(STORE, RECORD);
    },
  };
}
