//                                                                                                                     
// of a `obsidian://buba-pair` link. In order, and nothing kept until the last step succeeds:
//
// 1. A device already paired refuses (disconnect first); a vault whose `__buba-data/agents.json` names another space,
//    unless the owner confirmed replacing it, or holds a file this build cannot read, refuses before any request.
// 2. A new key pair is made, its private key not extractable, and put into the device's IndexedDB at once; it is read
//                                                                                                                   
//    key spends no code and leaves the service no pair nobody can use. Every failure after drops the key.
// 3. `POST <service>/<space>/v1/pair`: the code's id, the device's id and name, the public key and the proof of the
//    code's secret (the secret itself does not travel), signed by the key as read back, as `c.<code>`.
// 4. The answer is taken only when its `X-Buba-Key` is the key whose fingerprint is the link's `k` and that key
//    signed it for this very request (`answerKey`, `checkResponse`) — a refusal too. A signed «clock» refusal
//    (`clockRefusal`) gives the clock's correction and one more try. A pair is made only from a 200 for the link's
//    space whose body carries the same key as the header (`checkPairAnswer`); the pair keeps that key.
// 5. `agents.json` is written if the vault had none or the owner confirmed a replacement (a failed write has its own word, `vault-file`), and the pair's
//    state is kept on the device — last, so that a failure before leaves no pair half made.
import { checkPairAnswer, pairRequest, type PairLink } from '../../../core/link/pair-link.ts';
import {
  answerKey,
  checkResponse,
  clockRefusal,
  exportPublicKey,
  subtle,
  utf8,
} from '../../../core/link/sign.ts';
import { bodyJson, sendSigned, type LinkClient, type Net } from './client.ts';
import { makeDeviceKey, type KeyStore } from './keys.ts';
import {
  AGENTS_FILE,
  BindingRecovered,
  BindingRecovery,
  agentsFileText,
  checkVault,
  readAgentsFile,
  type PairState,
  type PairStore,
  type VaultFiles,
} from './state.ts';

export type PairError =
  /** This device is paired already. */
  | 'already'
  /** The vault's `agents.json` names another space. */
  | 'other-vault'
  /** The vault's `agents.json` is not read by this build. */
  | 'unreadable'
  /** The key was not made or not kept: nothing was sent. */
  | 'key'
  /** `agents.json` could not be written. */
  | 'vault-file'
  /** No answer. */
  | 'network'
  /** The service answered but cannot accept a connection right now. */
  | 'unavailable'
  /** The service refused: the code used, late, unknown. */
  | 'refused'
  /** The answer is not the service's of the link: another space, another key, no or a foreign signature. */
  | 'not-service';

export type PairResult =
  { ok: true; state: PairState; recovery?: string } | { ok: false; error: PairError; recovery?: string };

export interface PairDeps {
  net: Net;
  pairs: PairStore;
  keys: KeyStore;
  files: VaultFiles;
  /** This device's id in the logs and its name for the service's list. */
  device: { id: string; name: string };
  now?: () => number;
  /** The old binding shown when the person confirmed a change of service. */
  replace?: string;
}

/** Key stores a pairing runs on now: one pairing at a time, so one window never overwrites another's key. */
const pairing = new WeakSet<KeyStore>();

export async function pairDevice(link: PairLink, deps: PairDeps): Promise<PairResult> {
  if (deps.pairs.get() || pairing.has(deps.keys)) return { ok: false, error: 'already' };
  pairing.add(deps.keys);
  try {
    return await pairNow(link, deps);
  } finally {
    pairing.delete(deps.keys);
  }
}

async function pairNow(link: PairLink, deps: PairDeps): Promise<PairResult> {
  const now = deps.now ?? (() => Date.now());
  const space = link.address.space;
  let current: string | null;
  try {
    current = await deps.files.read(AGENTS_FILE);
  } catch (error) {
    if (error instanceof BindingRecovery) return { ok: false, error: 'vault-file', recovery: error.path };
    return { ok: false, error: 'unreadable' };
  }
  let vault: 'free' | 'same' | { replace: string } = 'free';
  if (current !== null) {
    const read = readAgentsFile(current);
    if (!read.ok) return { ok: false, error: 'unreadable' };
    if (read.space === space) vault = 'same';
    else if (deps.replace === current && deps.files.replace) vault = { replace: current };
    else return { ok: false, error: 'other-vault' };
  }

  // The key is kept first and signs as kept: a store that does not keep it fails here, before any request.
  let keys: CryptoKeyPair;
  let publicKey: string;
  try {
    keys = await keptKey(deps.keys);
    publicKey = await exportPublicKey(keys.publicKey);
  } catch {
    await deps.keys.drop().catch(() => undefined);
    return { ok: false, error: 'key' };
  }
  let paired = false;
  try {
    const result = await pairWith(link, deps, keys, publicKey, vault, now);
    paired = result.ok;
    return result;
  } finally {
    if (!paired) await deps.keys.drop().catch(() => undefined);
  }
}

/**
 * A new device key put into the store and read back from it; the key read back signs and its signature verifies
 * with the public key made: what is kept is a key that works. Throws on any failure.
 */
async function keptKey(store: KeyStore): Promise<CryptoKeyPair> {
  const made = await makeDeviceKey();
  await store.put(made);
  const kept = await store.get();
  if (!kept) throw new Error('the key was not kept');
  const probe = utf8('buba-pair-key-check');
  const algo = { name: 'ECDSA', hash: 'SHA-256' } as const;
  const sig = await subtle().sign(algo, kept.privateKey, probe);
  if (!(await subtle().verify(algo, made.publicKey, sig, probe))) throw new Error('the kept key is another');
  return kept;
}

/** Steps 3–5 with the key kept; a refusal leaves the caller to drop the key. */
async function pairWith(
  link: PairLink,
  deps: PairDeps,
  keys: CryptoKeyPair,
  publicKey: string,
  vault: 'free' | 'same' | { replace: string },
  now: () => number,
): Promise<PairResult> {
  const space = link.address.space;
  const body = JSON.stringify(
    await pairRequest(link, { id: deps.device.id, name: deps.device.name, publicKey }),
  );
  const request = {
    url: `${link.address.url}/v1/pair`,
    path: `/${space}/v1/pair`,
    id: `c.${link.code}`,
    key: keys.privateKey,
    body,
  };

  let shift = 0;
  let checked: Awaited<ReturnType<typeof checkPairAnswer>> | null = null;
  for (let tries = 0; tries < 2; tries++) {
    const sent = await sendSigned(deps.net, { ...request, time: now() + shift });
    if (!sent.answer) return { ok: false, error: 'network' };
    if (sent.answer === 'too-large') return { ok: false, error: 'not-service' };
    const answer = {
      status: sent.answer.status,
      nonce: sent.nonce,
      request: sent.digest,
      body: sent.answer.body,
      headers: sent.answer.headers,
    };
    // The key of the header is held to the link's `k` before any signature is verified with it; an answer it did
    // not sign for this request — a refusal too — is not the service's.
    const key = await answerKey(answer.headers, link.fingerprint);
    if (typeof key === 'string' || !(await checkResponse(key.key, answer)))
      return { ok: false, error: 'not-service' };
    if (answer.status !== 200) {
      if (answer.status === 503) return { ok: false, error: 'unavailable' };
      const clock = clockRefusal(bodyJson(answer.body));
      if (clock === null || tries > 0) return { ok: false, error: 'refused' };
      shift = clock - now();
      continue;
    }
    checked = await checkPairAnswer(link, answer);
    break;
  }
  if (!checked?.ok) return { ok: false, error: checked?.error === 'refused' ? 'refused' : 'not-service' };

  // The switch could have been used in the meantime by another window: one pair per device.
  if (deps.pairs.get()) return { ok: false, error: 'already' };
  let recovery: string | undefined;
  try {
    if (typeof vault === 'object') {
      const replaced = await deps.files.replace?.(AGENTS_FILE, vault.replace, agentsFileText(space));
      if (!replaced?.changed) return { ok: false, error: 'other-vault' };
      recovery = replaced.recovery;
    } else if (vault === 'free') await deps.files.create(AGENTS_FILE, agentsFileText(space));
  } catch (error) {
    if (error instanceof BindingRecovered) return { ok: false, error: 'other-vault' };
    if (error instanceof BindingRecovery) return { ok: false, error: 'vault-file', recovery: error.path };
    // Another device's file may have come with Sync. A first pair can reuse the same binding.
    const again = await checkVault(deps.files, space).catch(() => 'failed' as const);
    if (vault !== 'free' || again !== 'same')
      return {
        ok: false,
        error: again === 'other' ? 'other-vault' : again === 'unreadable' ? 'unreadable' : 'vault-file',
      };
  }
  // Read before committing the local pair; another device can change the file even while the service is answering.
  let confirmed: Awaited<ReturnType<typeof checkVault>>;
  try {
    confirmed = await checkVault(deps.files, space);
  } catch (error) {
    if (error instanceof BindingRecovery) return { ok: false, error: 'vault-file', recovery: error.path };
    confirmed = 'unreadable';
  }
  if (confirmed !== 'same')
    return {
      ok: false,
      error: confirmed === 'unreadable' ? 'unreadable' : 'other-vault',
      ...(recovery ? { recovery } : {}),
    };
  const at = now();
  const state: PairState = {
    v: 1,
    url: link.address.url,
    origin: link.address.origin,
    space,
    pair: checked.answer.pair,
    svc: checked.answer.svc,
    serviceKey: checked.answer.key,
    device: deps.device.id,
    pairedAt: at,
    contactAt: at,
    shift,
    on: true,
  };
  deps.pairs.set(state);
  return { ok: true, state, ...(recovery ? { recovery } : {}) };
}

/*                                                                                                                       */
export const UNPAIR_PATH = '/v1/device/unpair';

/* 
                                                                                                                       
                                                                                                                      
                                                                                                                       
                                                                                                                 
                                                                                             
 */
export async function unpairDevice(deps: {
  pairs: PairStore;
  keys: KeyStore;
  client?: { call: LinkClient['call'] };
}): Promise<{ told: boolean }> {
  let told = false;
  if (deps.client && deps.pairs.get()) {
    try {
      const result = await deps.client.call(UNPAIR_PATH, '{}', 'POST', { retries: 0, off: true });
      // A pair the service ended already (a second farewell, the admin's revoke) is refused `unauthenticated`: done.
      const ended =
        !result.ok && result.refusal?.error === 'unauthenticated' && result.refusal.why !== 'clock';
      told = result.ok || ended;
    } catch (error) {
      console.warn('Buba: the agents’ service was not told of the disconnect', error);
    }
  }
  deps.pairs.set(null);
  await deps.keys.drop();
  return { told };
}
