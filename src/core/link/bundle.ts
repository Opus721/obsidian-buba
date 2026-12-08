//                                                                                                                  
// in one line, put into one variable of the cloud environment, `BUBA_AGENTS`. The service makes it once, on the
// one-time setup page; the agents' client reads it, takes the key of the role named by `as=` and signs with it.
//
//   buba-agents-v1.<base64url of JSON {"u":"<service address>","k":"<fingerprint>","keys":{"<role>":{"id":"<key id>","key":"<PKCS #8, base64url>"}}}>
//
// The prefix makes the line exact for a secret scanner (`BUNDLE_PATTERN`). The bundle is the one place a role's
//                                                                                                                  
// printing, logging or `JSON.stringify` of a read bundle shows no key, and no refusal repeats the text it was given.
import { readServiceAddress, SERVICE_ID, type ServiceAddress } from './pair-link.ts';
import { fromB64u, importPrivateKey, newKeyForExport, toB64u, utf8, type Bytes } from './sign.ts';

export const BUNDLE_PREFIX = 'buba-agents-v1.';
/** What a secret scanner looks for. */
export const BUNDLE_PATTERN = /buba-agents-v1\.[A-Za-z0-9_-]{40,}/;
/**
 * How every PKCS #8 P-256 private key begins in base64 (and base64url): the role keys inside a decoded bundle, the
 * service's key file. Built from two parts at run time (a build would join two literals into one), so that no file of
 * the repository holds the line for a scanner to find.
 */
export const PKCS8_P256_START = ['MIGHAgEAMBMGByqGSM49', 'AgEGCCqGSM49AwEHBG0w'].join('');

/** Whether a text holds a bundle, or a private key as a bundle or the service's key file holds it. */
export function holdsAgentKey(text: string): boolean {
  return BUNDLE_PATTERN.test(text) || text.includes(PKCS8_P256_START);
}

/** The environment variable that holds the bundle. */
export const BUNDLE_VARIABLE = 'BUBA_AGENTS';

/*                                                                                               */
export const AGENT_ROLES = [
  'manager',
  'planner',
  'builder',
  'reviewer',
  'tester',
  'integrator',
  'reader',
] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export function isAgentRole(value: unknown): value is AgentRole {
  return typeof value === 'string' && (AGENT_ROLES as readonly string[]).includes(value);
}

/** Whether a role may call a writing operation: every role but `reader`. */
export function roleWrites(role: AgentRole): boolean {
  return role !== 'reader';
}

const FINGERPRINT = /^[A-Za-z0-9_-]{43}$/;
/** A PKCS #8 P-256 key is about 140 bytes; anything far longer is not one. */
const KEY_MAX_BYTES = 512;

export interface RoleKey {
  /** The key's id at the service: the request signs as `k.<id>`. */
  id: string;
  pkcs8: Uint8Array;
}

/** The line of a bundle (the service's setup page writes it). */
export function encodeBundle(bundle: {
  url: string;
  fingerprint: string;
  keys: Partial<Record<AgentRole, RoleKey>>;
}): string {
  const address = readServiceAddress(bundle.url);
  if (!address)
    throw new RangeError('service address must be https://<host>/<space> or http://127.0.0.1/<space>');
  if (!FINGERPRINT.test(bundle.fingerprint)) throw new RangeError('fingerprint is of the wrong shape');
  const keys: Record<string, { id: string; key: string }> = {};
  for (const role of AGENT_ROLES) {
    const key = bundle.keys[role];
    if (!key) continue;
    if (!SERVICE_ID.test(key.id)) throw new RangeError(`key id of ${role} is of the wrong shape`);
    keys[role] = { id: key.id, key: toB64u(key.pkcs8) };
  }
  if (Object.keys(keys).length === 0) throw new RangeError('a bundle holds at least one role key');
  const json = JSON.stringify({ u: address.url, k: bundle.fingerprint, keys });
  return BUNDLE_PREFIX + toB64u(utf8(json));
}

/** A read bundle: what it is for and which roles it holds. The keys themselves are not on it. */
export interface AgentsBundle {
  readonly address: ServiceAddress;
  readonly fingerprint: string;
  readonly roles: readonly AgentRole[];
}

/** The keys of each read bundle, kept off the object so nothing that prints the bundle prints a key. */
const KEYS = new WeakMap<AgentsBundle, ReadonlyMap<AgentRole, { id: string; pkcs8: Bytes }>>();

export type BundleRead =
  | { ok: true; bundle: AgentsBundle }
  /**
   * `missing` — no bundle (the variable is empty or unset); `not-bundle` — not the line of a bundle; `address` — the
   * address is not a service address; `fingerprint` — no fingerprint of the service key; `keys` — a key of the wrong
   * shape, or no role key at all.
   */
  | { ok: false; error: 'missing' | 'not-bundle' | 'address' | 'fingerprint' | 'keys' };

/**
 * Reads the bundle from the variable's text. Roles a newer service adds are passed over; a known role whose key
 * is of the wrong shape refuses the whole bundle, rather than leave an agent signing as someone else.
 */
export function parseBundle(text: string | undefined): BundleRead {
  const line = (text ?? '').trim();
  if (!line) return { ok: false, error: 'missing' };
  if (!line.startsWith(BUNDLE_PREFIX)) return { ok: false, error: 'not-bundle' };
  const raw = fromB64u(line.slice(BUNDLE_PREFIX.length));
  let json: unknown;
  try {
    json = raw ? JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) : null;
  } catch {
    json = null;
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    return { ok: false, error: 'not-bundle' };
  const body = json as Record<string, unknown>;
  const address = typeof body.u === 'string' ? readServiceAddress(body.u) : null;
  if (!address) return { ok: false, error: 'address' };
  if (typeof body.k !== 'string' || !FINGERPRINT.test(body.k) || !fromB64u(body.k))
    return { ok: false, error: 'fingerprint' };
  if (typeof body.keys !== 'object' || body.keys === null || Array.isArray(body.keys))
    return { ok: false, error: 'keys' };
  const keys = new Map<AgentRole, { id: string; pkcs8: Bytes }>();
  for (const [role, value] of Object.entries(body.keys as Record<string, unknown>)) {
    if (!isAgentRole(role)) continue;
    const entry = value as Record<string, unknown> | null;
    const id = entry?.id;
    const pkcs8 = typeof entry?.key === 'string' ? fromB64u(entry.key) : null;
    if (
      typeof id !== 'string' ||
      !SERVICE_ID.test(id) ||
      !pkcs8 ||
      !pkcs8.length ||
      pkcs8.length > KEY_MAX_BYTES
    )
      return { ok: false, error: 'keys' };
    keys.set(role, { id, pkcs8 });
  }
  if (keys.size === 0) return { ok: false, error: 'keys' };
  const bundle: AgentsBundle = Object.freeze({
    address,
    fingerprint: body.k,
    roles: Object.freeze(AGENT_ROLES.filter((role) => keys.has(role))),
  });
  KEYS.set(bundle, keys);
  return { ok: true, bundle };
}

/**
 * The signer of a role from a read bundle: the id for `X-Buba-Id` and a non-extractable signing key. `null` when
 * the bundle has no such role or its key does not import.
 */
export async function roleSigner(
  bundle: AgentsBundle,
  role: AgentRole,
): Promise<{ id: string; key: CryptoKey } | null> {
  const entry = KEYS.get(bundle)?.get(role);
  if (!entry) return null;
  const key = await importPrivateKey(entry.pkcs8);
  return key ? { id: `k.${entry.id}`, key } : null;
}

/**
 * A new role key for the service: the public key it keeps and the PKCS #8 bytes that go into the bundle once and
 * nowhere else.
 */
export async function newRoleKey(): Promise<{ publicKey: string; pkcs8: Bytes }> {
  return newKeyForExport();
}
