//                                                                                                                      
//
// The pair's state — the service's address and space, the pair's id, the service's public key, the clock's correction,
// the last contact, the link's switch — lives on the device, in the vault's local storage (Obsidian prefixes the key
// with the vault's id): not in the vault, so Sync does not carry it, and not in `data.json`. None of it is secret; the
// device's private key is in IndexedDB (`keys.ts`). Nothing here is written before a person pressed «Connect» in the
// pairing window, so a device that never opened a pairing link has no state and makes no request.
//
// `__buba-data/agents.json` (`{"v":1,"space":"<space>"}`) is the vault's: it says which space of a service this vault
// is paired with, so that a link opened in the wrong vault refuses. It is not a secret either. It is written once, by
// the first device to pair. Explicitly switching services can replace a known file after a successful new pairing.
//                                                        
import type { App } from 'obsidian';
import { isDeviceId, JOURNAL_DIR } from '../../../core/storage/types.ts';
import { readServiceAddress, SERVICE_ID, SPACE } from '../../../core/link/pair-link.ts';
import { fromB64u, randomBytes, toHex } from '../../../core/link/sign.ts';

/** Local storage key of the pair's state. */
export const PAIR_STATE_KEY = 'buba-agents-pair';
/** The vault's file naming the space of the service it is paired with. */
export const AGENTS_FILE = `${JOURNAL_DIR}/agents.json`;
/** The largest `agents.json` read; a bigger one is not this file. */
const AGENTS_FILE_MAX = 4096;

export interface PairState {
  v: 1;
  /** `<origin>/<space>`: every request goes under it, and nowhere else. */
  url: string;
  origin: string;
  space: string;
  /** The pair's id: the device signs as `d.<pair>`. */
  pair: string;
  /** The service's device id in the bases' logs. */
  svc: string;
  /** The service's public key (SPKI, base64url): every answer is checked against it. */
  serviceKey: string;
  /** This device's id in the logs, as it paired. */
  device: string;
  /** When the pair was made, device ms. */
  pairedAt: number;
  /** The last signed answer of the service, device ms; `0` — none since the pair. */
  contactAt: number;
  /** Added to the device's clock when signing: the service's time minus the device's, from a «clock» refusal. */
  shift: number;
  /** The link's switch: off, the device sends nothing and takes nothing. */
  on: boolean;
}

const isMs = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** The state as kept; `null` for anything that is not a whole state of this version. */
export function readPairState(value: unknown): PairState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const s = value as Record<string, unknown>;
  if (s.v !== 1 || typeof s.url !== 'string') return null;
  const address = readServiceAddress(s.url);
  if (!address || address.url !== s.url || s.origin !== address.origin || s.space !== address.space)
    return null;
  if (typeof s.pair !== 'string' || !SERVICE_ID.test(s.pair) || !isDeviceId(s.svc) || !isDeviceId(s.device))
    return null;
  if (typeof s.serviceKey !== 'string' || !fromB64u(s.serviceKey)) return null;
  if (!isMs(s.pairedAt) || !isMs(s.contactAt)) return null;
  if (typeof s.shift !== 'number' || !Number.isSafeInteger(s.shift) || typeof s.on !== 'boolean') return null;
  return {
    v: 1,
    url: address.url,
    origin: address.origin,
    space: address.space,
    pair: s.pair,
    svc: s.svc,
    serviceKey: s.serviceKey,
    device: s.device,
    pairedAt: s.pairedAt,
    contactAt: s.contactAt,
    shift: s.shift,
    on: s.on,
  };
}

/** The device's local storage of this vault: `app.loadLocalStorage` and `app.saveLocalStorage`. */
export interface LocalStore {
  load(key: string): unknown;
  /** `null` removes the key. */
  save(key: string, value: unknown): void;
}

/**
 * The pair's state on this device, with listeners: the settings page draws it, the client stops at once when the
 * switch goes off.
 */
export class PairStore {
  readonly #local: LocalStore;
  readonly #listeners = new Set<(state: PairState | null) => void>();
  #state: PairState | null;

  constructor(local: LocalStore) {
    this.#local = local;
    this.#state = readPairState(local.load(PAIR_STATE_KEY));
  }

  get(): PairState | null {
    return this.#state;
  }

  set(state: PairState | null): void {
    this.#local.save(PAIR_STATE_KEY, state);
    this.#state = state;
    for (const listener of [...this.#listeners]) listener(state);
  }

  /** Changes a pair that exists; without one nothing is written. */
  update(patch: Partial<Pick<PairState, 'contactAt' | 'shift' | 'on'>>): void {
    if (this.#state) this.set({ ...this.#state, ...patch });
  }

  onChange(listener: (state: PairState | null) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/** What `agents.json` says, as far as this build reads it. */
export type AgentsFileRead = { ok: true; space: string } | { ok: false };

/** `agents.json` of version 1 with a space; other keys are allowed and left alone. */
export function readAgentsFile(text: string): AgentsFileRead {
  if (text.length > AGENTS_FILE_MAX) return { ok: false };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ok: false };
  const file = json as Record<string, unknown>;
  if (file.v !== 1 || typeof file.space !== 'string' || !SPACE.test(file.space)) return { ok: false };
  return { ok: true, space: file.space };
}

/** The text of a new `agents.json`. */
export function agentsFileText(space: string): string {
  if (!SPACE.test(space)) throw new RangeError('space is of the wrong shape');
  return `${JSON.stringify({ v: 1, space })}\n`;
}

/** The vault's files as the pairing reads and writes them: `app.vault.adapter`. */
export interface VaultFiles {
  /** The file's text; `null` when there is none. */
  read(path: string): Promise<string | null>;
  /** Writes a new file, making its folder; never called for a file that exists. */
  create(path: string, text: string): Promise<void>;
  /** Replaces the confirmed bytes; a recovery path is reported if the previous file could not be trashed. */
  replace?(path: string, expected: string, text: string): Promise<{ changed: boolean; recovery?: string }>;
}

/** Whether this vault may pair with `space`: no file yet, the same space, or a refusal. */
export type VaultCheck = 'free' | 'same' | 'other' | 'unreadable';

export async function checkVault(files: VaultFiles, space: string): Promise<VaultCheck> {
  const text = await files.read(AGENTS_FILE);
  if (text === null) return 'free';
  const read = readAgentsFile(text);
  if (!read.ok) return 'unreadable';
  return read.space === space ? 'same' : 'other';
}

/** The captured file stays here if the canonical path cannot safely be restored. */
export class BindingRecovery extends Error {
  readonly path: string;

  constructor(path: string, cause: unknown) {
    super('Buba: the service binding is in ' + path, { cause });
    this.path = path;
  }
}

/** The previous operation recovered while a new confirmation was already open. */
export class BindingRecovered extends Error {}

/** A recoverable record written before touching the canonical binding. */
interface BindingIntent {
  v: 1;
  id: string;
  path: string;
  before: string | null;
  after: string;
}

const BINDING_STAGE = `${JOURNAL_DIR}/.agents-pairing`;
const ACTIVE_BINDING = `${BINDING_STAGE}/active.json`;
const operationPath = (kind: 'draft' | 'previous' | 'intent', id: string): string =>
  `${BINDING_STAGE}/${kind}-${id}.json`;
const bindingQueue = new WeakMap<App['vault']['adapter'], Promise<unknown>>();

function readBindingIntent(raw: string | null): BindingIntent | null {
  if (raw === null || raw.length > 16 * AGENTS_FILE_MAX) return null;
  try {
    const r = JSON.parse(raw) as Partial<BindingIntent> | null;
    if (
      r?.v === 1 &&
      r.path === AGENTS_FILE &&
      typeof r.id === 'string' &&
      /^[a-f0-9]{32}$/.test(r.id) &&
      (r.before === null || (typeof r.before === 'string' && readAgentsFile(r.before).ok)) &&
      typeof r.after === 'string' &&
      readAgentsFile(r.after).ok &&
      r.before !== r.after
    )
      return { v: 1, id: r.id, path: r.path, before: r.before, after: r.after };
  } catch {
    // An unreadable intent stops the exchange without changing any file.
  }
  return null;
}

/** Obsidian's adapter.copy refuses a destination that exists; adapter.write and Vault.create do not. */
export function vaultFiles(app: App): VaultFiles {
  const { adapter } = app.vault;
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const previous = bindingQueue.get(adapter) ?? Promise.resolve();
    const next = previous.then(run, run);
    bindingQueue.set(adapter, next);
    return next;
  };
  const ensureDir = async (dir: string) => {
    if (await adapter.exists(dir)) return;
    try {
      await adapter.mkdir(dir);
    } catch (error) {
      if (!(await adapter.exists(dir))) throw error;
    }
  };
  const read = async (path: string): Promise<string | null> => {
    if (!(await adapter.exists(path))) return null;
    const binary = await adapter.readBinary(path);
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(binary);
  };
  const remove = async (path: string) => {
    if (await adapter.exists(path)) await adapter.remove(path);
  };
  const blocked = (why: string, path = BINDING_STAGE) => new BindingRecovery(path, new Error(why));

  async function clear(intent: BindingIntent, raw: string): Promise<void> {
    await remove(operationPath('draft', intent.id));
    await remove(operationPath('intent', intent.id));
    if ((await read(ACTIVE_BINDING)) !== raw) throw blocked('the binding operation record changed');
    await adapter.remove(ACTIVE_BINDING);
  }

  async function settle(intent: BindingIntent, raw: string): Promise<void> {
    if ((await read(ACTIVE_BINDING)) !== raw) throw blocked('the binding operation record changed');
    const captured = operationPath('previous', intent.id);
    let current = await read(AGENTS_FILE);
    const old = await read(captured);
    if (old !== null && old !== intent.before)
      throw blocked('the captured connection differs from the confirmed bytes', captured);

    if (current === null && old !== null) {
      // Only restore to a free pathname, even if another device writes while the copy is starting.
      await adapter.copy(captured, AGENTS_FILE);
      current = await read(AGENTS_FILE);
      if (current !== intent.before)
        throw blocked('the previous connection could not be read back', captured);
    }
    if (current !== intent.before && current !== intent.after)
      throw blocked('another connection occupies the binding path', old === null ? BINDING_STAGE : captured);
    if (old !== null) {
      if ((await read(captured)) !== old) throw blocked('the captured connection changed', captured);
      if ((await read(AGENTS_FILE)) !== current)
        throw blocked('the connection changed during recovery', captured);
      // Another writer can replace the canonical file after readback. Its exact original stays in the trash.
      if (!(await adapter.trashSystem(captured))) await adapter.trashLocal(captured);
    }
    if ((await read(AGENTS_FILE)) !== current) throw blocked('the connection changed during recovery');
    await clear(intent, raw);
  }

  async function recover(): Promise<boolean> {
    if (!(await adapter.exists(BINDING_STAGE))) return false;
    try {
      const raw = await read(ACTIVE_BINDING);
      const { files } = await adapter.list(BINDING_STAGE);
      const captures = files.filter((file) => file.startsWith(BINDING_STAGE + '/previous-'));
      if (raw === null) {
        if (captures.length) throw blocked('the captured connection has no operation record');
        return false;
      }
      const intent = readBindingIntent(raw);
      if (!intent) throw blocked('the binding operation record is damaged or from a newer build');
      if (captures.some((path) => path !== operationPath('previous', intent.id)))
        throw blocked('an unrelated captured connection is present');
      await settle(intent, raw);
      return true;
    } catch (error) {
      if (error instanceof BindingRecovery) throw error;
      throw new BindingRecovery(BINDING_STAGE, error);
    }
  }

  async function publish(before: string | null, after: string): Promise<{ changed: boolean }> {
    // An earlier operation may have completed while the user was confirming this one. Ask them to retry from
    // the recovered vault instead of publishing a second change against its previous state.
    if (await recover()) throw new BindingRecovered('the previous connection was recovered');
    if ((await read(AGENTS_FILE)) !== before) {
      if (before === null) throw new Error('the connection already exists');
      return { changed: false };
    }

    await ensureDir(JOURNAL_DIR);
    await ensureDir(BINDING_STAGE);
    const id = toHex(randomBytes(16));
    const draft = operationPath('draft', id);
    const captured = operationPath('previous', id);
    const stagedIntent = operationPath('intent', id);
    const intent: BindingIntent = { v: 1, id, path: AGENTS_FILE, before, after };
    const raw = JSON.stringify(intent);
    if (!readBindingIntent(raw)) throw blocked('the intended connection is invalid');
    let ownsIntent = false;
    try {
      await adapter.write(draft, after);
      if ((await read(draft)) !== after) throw blocked('the connection draft could not be read back', draft);
      await adapter.write(stagedIntent, raw);
      await adapter.copy(stagedIntent, ACTIVE_BINDING);
      ownsIntent = true;
      if ((await read(ACTIVE_BINDING)) !== raw) throw blocked('the operation record could not be read back');

      if (before !== null) {
        await adapter.rename(AGENTS_FILE, captured);
        if ((await read(captured)) !== before)
          throw blocked('the captured connection differs from the confirmed bytes', captured);
      }
      await adapter.copy(draft, AGENTS_FILE);
      if ((await read(AGENTS_FILE)) !== after)
        throw blocked('the published connection could not be read back');
    } catch (error) {
      if (ownsIntent) {
        // A known rollback or completed publication is safe to settle. Leave all evidence if the files disagree.
        try {
          await settle(intent, raw);
        } catch (recovery) {
          if (recovery instanceof BindingRecovery) throw recovery;
          throw new BindingRecovery((await adapter.exists(captured)) ? captured : BINDING_STAGE, recovery);
        }
      } else if (await adapter.exists(ACTIVE_BINDING)) {
        // An exclusive copy can fail after creating a partial destination. Preserve the draft and intent.
        throw new BindingRecovery(BINDING_STAGE, error);
      } else {
        await remove(stagedIntent);
        await remove(draft);
      }
      throw error;
    }
    try {
      await settle(intent, raw);
    } catch (error) {
      if (error instanceof BindingRecovery) throw error;
      throw new BindingRecovery((await adapter.exists(captured)) ? captured : BINDING_STAGE, error);
    }
    return { changed: true };
  }

  return {
    read: (path) =>
      serial(async () => {
        await recover();
        return read(path);
      }),
    create: (path, text) =>
      serial(async () => {
        if (path !== AGENTS_FILE) throw new RangeError('unexpected connection file path');
        await publish(null, text);
      }),
    replace: (path, expected, text) =>
      serial(async () => {
        if (path !== AGENTS_FILE) throw new RangeError('unexpected connection file path');
        return publish(expected, text);
      }),
  };
}
