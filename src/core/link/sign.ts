//                                                                                                            
// WebCrypto. One code for the plugin on a computer and a phone, for the service and for the agents' client, so this
// module and the others of `src/core/link/` import neither `obsidian` nor `node:*`: only the global `crypto`
// (`subtle` and `getRandomValues`), `TextEncoder` and `URL`, which all three have.
//
// A request carries `X-Buba-Id` (`d.<pair>` for a device, `k.<key>` for a role key, `c.<code>` for the one pairing
// request, signed by the device's new key and checked only by `checkPairRequest` of `pair-link.ts`), `X-Buba-Time` (ms), `X-Buba-Nonce` (16 random bytes, hex) and
// `X-Buba-Sig` (the raw 64-byte r‖s signature WebCrypto gives, base64url) over
//
//   buba-v1\n<signer id>\n<METHOD>\n<path with query>\n<time>\n<nonce>\n<sha256 of the body, hex>
//
// The path is the request target exactly as sent and routed: the space (`/<space>/v1/…`) and the operation are in
// it, the body hash covers the rest, so everything that gives a request its meaning is signed. The service routes
// by the very string it checked and reads no other header for meaning. The answer is signed by the service's key
// over
//
//   buba-v1\n<status>\n<nonce of the request>\n<sha256 of the request's signed string, hex>\n<sha256 of the body, hex>
//
// (the request's digest, `requestDigest`): an answer to another request — another signer's with the same nonce
// included — or an old one replayed does not verify. Every answer carries the service's public key in `X-Buba-Key`;
// a client holds only its fingerprint (the `k` of the pairing link, the agents' bundle) and takes the key only when
// the fingerprint is that one (`answerKey`), before it verifies anything with it.
//
// A refusal the service makes before it has read the body (a body over the limit) is bound to the request's head
// instead: the same answer string with `requestHeadDigest` in the place of the digest (`answerBinding`). The
// signer id, method, path, time and nonce are bound. The head has no body hash, so a refusal is not an outcome.
//
// A refusal of the clock is the service's `unauthenticated` with `why: "clock"` and the service's time `now` (ms),
// signed like every answer (`clockRefusal`): the client keeps the difference and signs once more.
//
//                                                                                                                 
// serialize it. A role key and the service's own key are made by the service once, exported as PKCS #8 once (the
// role key into the agents' bundle shown on a one-time page, `bundle.ts`; the service key into its secrets folder),
// and imported back non-extractable for signing. A public key travels as base64url of its SPKI DER; its fingerprint
// is base64url of SHA-256 over those DER bytes (43 characters), the `k` of the pairing link.
import type { NonceMemory } from './replay.ts';

/** The first line of every signed string: a new way of signing gets a new word, never a new meaning of this one. */
export const SIGN_VERSION = 'buba-v1';
/** A request whose time is further than this from the service's clock is refused with the service's time. */
export const TIME_WINDOW_MS = 5 * 60_000;

/** Header names as sent; looked up without regard to case. */
export const HEADER = {
  id: 'X-Buba-Id',
  time: 'X-Buba-Time',
  nonce: 'X-Buba-Nonce',
  sig: 'X-Buba-Sig',
  /** On every answer of the service: its public key, base64url of the SPKI DER (`answerKey`). */
  key: 'X-Buba-Key',
} as const;

export type Bytes = Uint8Array<ArrayBuffer>;

const KEY_ALGO = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN_ALGO = { name: 'ECDSA', hash: 'SHA-256' } as const;
/** P-256 r‖s as WebCrypto gives and takes it (IEEE P1363). */
const SIG_BYTES = 64;
const NONCE_BYTES = 16;

const SIGNER = /^[dkc]\.[A-Za-z0-9_-]{1,64}$/;
const METHOD = /^[A-Z]{1,16}$/;
/** Printable ASCII without space: a line break in the path would forge the lines after it. */
const PATH = /^\/[\x21-\x7e]*$/;
const TIME = /^(0|[1-9]\d{0,15})$/;
const NONCE = /^[0-9a-f]{32}$/;
const HASH = /^[0-9a-f]{64}$/;

export function subtle(): SubtleCrypto {
  const api = typeof crypto === 'undefined' ? undefined : crypto.subtle;
  if (!api) throw new Error('WebCrypto is not available here');
  return api;
}

/** `count` random bytes from `crypto.getRandomValues`, the only source of randomness of the link. */
export function randomBytes(count: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(count));
}

export function utf8(text: string): Bytes {
  return new TextEncoder().encode(text);
}

/** A copy backed by a plain `ArrayBuffer`, as WebCrypto wants it (a view given by Node may share a pool). */
function own(bytes: Uint8Array): Bytes {
  return new Uint8Array(bytes);
}

export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Base64url without padding. */
export function toB64u(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += B64U[(n >> 18) & 63]! + B64U[(n >> 12) & 63]! + B64U[(n >> 6) & 63]! + B64U[n & 63]!;
  }
  if (bytes.length - i === 1) {
    const n = bytes[i]! << 16;
    out += B64U[(n >> 18) & 63]! + B64U[(n >> 12) & 63]!;
  } else if (bytes.length - i === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out += B64U[(n >> 18) & 63]! + B64U[(n >> 12) & 63]! + B64U[(n >> 6) & 63]!;
  }
  return out;
}

/**
 * Base64url without padding back to bytes; `null` for anything else. Only the one spelling `toB64u` gives is taken
 * (the unused low bits of the last character must be zero), so one value has one text and two texts never pass as one.
 */
export function fromB64u(text: string): Bytes | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let value = 0;
  let bits = 0;
  let at = 0;
  for (const char of text) {
    value = (value << 6) | B64U.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (value >> bits) & 255;
      value &= (1 << bits) - 1;
    }
  }
  return value === 0 ? out : null;
}

/**
 * Equality of two byte strings in time that depends only on their length (which is never the secret here): for
 * fingerprints, proofs and anything a guess could be measured against.
 */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** `equalBytes` over the UTF-8 of two texts. */
export function equalText(a: string, b: string): boolean {
  return equalBytes(utf8(a), utf8(b));
}

export async function sha256(bytes: Uint8Array | string): Promise<Bytes> {
  const data = typeof bytes === 'string' ? utf8(bytes) : own(bytes);
  return new Uint8Array(await subtle().digest('SHA-256', data));
}

/** SHA-256 of a body, hex: the last line of a signed string. An empty body is the hash of no bytes. */
export async function sha256Hex(body: Uint8Array | string): Promise<string> {
  return toHex(await sha256(body));
}

/** A new nonce: 16 random bytes, hex. */
export function newNonce(): string {
  return toHex(randomBytes(NONCE_BYTES));
}

/** A device's key pair: the private key cannot be exported by anyone, this code included. */
export async function newDeviceKey(): Promise<CryptoKeyPair> {
  return subtle().generateKey(KEY_ALGO, false, ['sign', 'verify']);
}

/* 
                                                                                                                 
                                                                                                                
                                                                      
 */
export async function newKeyForExport(): Promise<{ publicKey: string; pkcs8: Bytes }> {
  const pair = await subtle().generateKey(KEY_ALGO, true, ['sign', 'verify']);
  const pkcs8 = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey));
  return { publicKey: await exportPublicKey(pair.publicKey), pkcs8 };
}

/** A PKCS #8 P-256 private key as a non-extractable signing key; `null` when the bytes are not one. */
export async function importPrivateKey(pkcs8: Uint8Array): Promise<CryptoKey | null> {
  try {
    return await subtle().importKey('pkcs8', own(pkcs8), KEY_ALGO, false, ['sign']);
  } catch {
    return null;
  }
}

/** A public key as base64url of its SPKI DER. */
export async function exportPublicKey(key: CryptoKey): Promise<string> {
  return toB64u(new Uint8Array(await subtle().exportKey('spki', key)));
}

/** A public key from its text; `null` when the text is not a P-256 public key. */
export async function importPublicKey(text: string): Promise<CryptoKey | null> {
  const der = fromB64u(text);
  if (!der || der.length === 0 || der.length > 256) return null;
  try {
    return await subtle().importKey('spki', der, KEY_ALGO, true, ['verify']);
  } catch {
    return null;
  }
}

/** The fingerprint of a public key text: base64url of SHA-256 over its SPKI DER; `null` when it is not a key. */
export async function keyFingerprint(publicKey: string): Promise<string | null> {
  const key = await importPublicKey(publicKey);
  if (!key) return null;
  return toB64u(await sha256(new Uint8Array(await subtle().exportKey('spki', key))));
}

interface RequestHead {
  /** `d.<pair>`, `k.<key>` or `c.<code>`. */
  id: string;
  method: string;
  /** The request target as sent: path and query, no host. */
  path: string;
  /** Milliseconds since 1970 by the signer's clock plus its correction. */
  time: number;
  nonce: string;
}

export interface RequestParts extends RequestHead {
  /** `sha256Hex` of the body. */
  bodyHash: string;
}

function checkedHead(parts: RequestHead): string[] {
  const time = String(parts.time);
  if (!SIGNER.test(parts.id)) throw new RangeError('signer id must be d.<pair>, k.<key> or c.<code>');
  if (!METHOD.test(parts.method)) throw new RangeError('method must be upper-case letters');
  if (!PATH.test(parts.path)) throw new RangeError('path must start with / and hold printable ASCII only');
  if (!Number.isSafeInteger(parts.time) || !TIME.test(time)) throw new RangeError('time must be whole ms');
  if (!NONCE.test(parts.nonce)) throw new RangeError('nonce must be 32 hex characters');
  return [parts.id, parts.method, parts.path, time, parts.nonce];
}

/** The string a request signs. A part of the wrong shape is the caller's bug and throws. */
export function requestString(parts: RequestParts): string {
  if (!HASH.test(parts.bodyHash)) throw new RangeError('body hash must be 64 hex characters');
  return [SIGN_VERSION, ...checkedHead(parts), parts.bodyHash].join('\n');
}

/**
 * The digest of a request: SHA-256 hex of the string it signed. The answer signs it, so an answer is bound to the
 * whole request it answers. The client computes it from what it sent, the service takes it from its check
 * (`RequestCheck.digest`).
 */
export async function requestDigest(request: RequestHead & { body: Uint8Array | string }): Promise<string> {
  return sha256Hex(requestString({ ...request, bodyHash: await sha256Hex(request.body) }));
}

/** The first line of a request's head (`requestHeadDigest`): a word of its own, never a request's string. */
export const HEAD_VERSION = 'buba-v1-head';

/**
 * The digest of a request's head: SHA-256 hex of `buba-v1-head\n<signer id>\n<METHOD>\n<path>\n<time>\n<nonce>`. The service
 * signs a refusal it made before reading the body over it (a body over the limit); the client computes it from what
 * it sent. It binds everything of the request but its body.
 */
export async function requestHeadDigest(request: RequestHead): Promise<string> {
  return sha256Hex([HEAD_VERSION, ...checkedHead(request)].join('\n'));
}

export interface ResponseParts {
  status: number;
  /** The nonce of the request this answers. */
  nonce: string;
  /** The digest of the request this answers (`requestDigest`). */
  request: string;
  bodyHash: string;
}

/** The string an answer signs. */
export function responseString(parts: ResponseParts): string {
  if (!Number.isInteger(parts.status) || parts.status < 100 || parts.status > 599)
    throw new RangeError('status must be an HTTP status');
  if (!NONCE.test(parts.nonce)) throw new RangeError('nonce must be 32 hex characters');
  if (!HASH.test(parts.request)) throw new RangeError('request digest must be 64 hex characters');
  if (!HASH.test(parts.bodyHash)) throw new RangeError('body hash must be 64 hex characters');
  return [SIGN_VERSION, String(parts.status), parts.nonce, parts.request, parts.bodyHash].join('\n');
}

/** Domain-separated callers supply their own exact signed text; same raw P-256 primitive as link requests. */
export async function signText(key: CryptoKey, text: string): Promise<string> {
  return toB64u(new Uint8Array(await subtle().sign(SIGN_ALGO, key, utf8(text))));
}

export async function verifyText(key: CryptoKey, sig: string, text: string): Promise<boolean> {
  const raw = fromB64u(sig);
  if (!raw || raw.length !== SIG_BYTES) return false;
  try {
    return await subtle().verify(SIGN_ALGO, key, raw, utf8(text));
  } catch {
    return false;
  }
}

export interface SignedRequest {
  /** `d.<pair>`, `k.<key>` or `c.<code>`. */
  id: string;
  method: string;
  path: string;
  body: Uint8Array | string;
  /** The signer's clock plus its correction from the last «clock» refusal. */
  time: number;
  /** A fresh one when absent. A retry of the same operation is a new request: new nonce, same `idem`. */
  nonce?: string;
}

/** The four headers of a signed request. */
export async function signRequest(key: CryptoKey, request: SignedRequest): Promise<Record<string, string>> {
  const nonce = request.nonce ?? newNonce();
  const text = requestString({
    ...request,
    nonce,
    bodyHash: await sha256Hex(request.body),
  });
  return {
    [HEADER.id]: request.id,
    [HEADER.time]: String(request.time),
    [HEADER.nonce]: nonce,
    [HEADER.sig]: await signText(key, text),
  };
}

/** Headers as a server or `requestUrl` gives them: any case; a repeated header comes as a list. */
export type HeaderBag = Record<string, string | readonly string[] | undefined>;

/** One header by name, any case; `null` when it is absent or given more than once. */
export function header(headers: HeaderBag, name: string): string | null {
  const want = name.toLowerCase();
  let found: string | null = null;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== want || value === undefined) continue;
    if (found !== null || typeof value !== 'string') return null;
    found = value;
  }
  return found;
}

export type RequestCheck =
  | {
      ok: true;
      id: string;
      time: number;
      nonce: string;
      /** The request's digest (`requestDigest`): the answer signs it. */
      digest: string;
    }
  /**
   * `headers` — a signing header is missing or of the wrong shape; `key` — no key by that id (unknown, revoked,
   * expired: the caller tells those apart before; a pairing signer `c.<code>` given to `checkRequest`, or one of no
   * live code given to `checkPairRequest`); `signature` — the signature does not match; `proof` — a pairing request
   * whose proof is not the code's; `replay` — the nonce was already used.
   */
  | { ok: false; error: 'unauthenticated'; why: 'headers' | 'key' | 'signature' | 'proof' | 'replay' }
  /**
   * Time off by more than five minutes; `now` is the service's time (the later of its clock and the latest it saw,
   * `NonceMemory.clockAt`), from which the signer takes its correction.
   */
  | { ok: false; error: 'clock'; now: number }
  /**
   * `full` — the memory of nonces is full: refused rather than forgotten, a forgotten nonce could be replayed;
   * `starting` — the service started less than ten minutes ago and the request could have been taken before the
   * start (`replay.ts`). Both pass later.
   */
  | { ok: false; error: 'unavailable'; why: 'full' | 'starting' }
  /** The signer holds its own maximum of nonces (`NONCE_SIGNER_MAX`): it is past its rate. */
  | { ok: false; error: 'rate-limit' };

export interface RequestToCheck {
  method: string;
  /** The request target exactly as it came and as the service routes it. */
  path: string;
  headers: HeaderBag;
  body: Uint8Array | string;
  /** The service's clock. */
  now: number;
  /**
   * The public key of a device (`d.<pair>`) or a role key (`k.<key>`), or `null`. It is never asked for a pairing
   * signer `c.<code>`: `checkRequest` refuses that one, `checkPairRequest` (`pair-link.ts`) checks it against a live
   * code.
   */
  keyOf: (id: string) => CryptoKey | null | Promise<CryptoKey | null>;
  nonces: NonceMemory;
}

/**
 * Checks a request of a device or a role key in this order: the headers' shape, the signature, the time, the nonce.
 * Only a signed request learns the service's time or spends a place in the nonce memory, and a nonce is remembered
 * only once all the rest passed, so a refused request can be sent again with a corrected time and a new nonce. A
 * pairing request (`c.<code>`) is refused here as `key`: its key comes in its own body, so anyone can sign one, and
 * only `checkPairRequest`, which holds it to a live code and its proof, may let it reach the nonce memory.
 */
export async function checkRequest(request: RequestToCheck): Promise<RequestCheck> {
  return checkSigned(request, (id) => (id.startsWith('c.') ? null : request.keyOf(id)));
}

/**
 * The check of `checkRequest` with the key `keyOf` finds for any signer, and `admit` — the last check before the nonce
 * is remembered (the pairing proof). Only `checkPairRequest` calls it.
 */
export async function checkSigned(
  request: Omit<RequestToCheck, 'keyOf'>,
  keyOf: (id: string) => CryptoKey | null | Promise<CryptoKey | null>,
  admit?: () => boolean | Promise<boolean>,
): Promise<RequestCheck> {
  const id = header(request.headers, HEADER.id);
  const timeText = header(request.headers, HEADER.time);
  const nonce = header(request.headers, HEADER.nonce);
  const sig = header(request.headers, HEADER.sig);
  const time = timeText !== null && TIME.test(timeText) ? Number(timeText) : NaN;
  if (
    id === null ||
    !SIGNER.test(id) ||
    !Number.isSafeInteger(time) ||
    nonce === null ||
    !NONCE.test(nonce) ||
    sig === null ||
    !METHOD.test(request.method) ||
    !PATH.test(request.path)
  )
    return { ok: false, error: 'unauthenticated', why: 'headers' };
  const key = await keyOf(id);
  if (!key) return { ok: false, error: 'unauthenticated', why: 'key' };
  const text = requestString({
    id,
    method: request.method,
    path: request.path,
    time,
    nonce,
    bodyHash: await sha256Hex(request.body),
  });
  if (!(await verifyText(key, sig, text))) return { ok: false, error: 'unauthenticated', why: 'signature' };
  // Against the later of the clock and the latest time seen: a clock stepped back lets no old request in again.
  const clock = request.nonces.clockAt(request.now);
  if (Math.abs(clock - time) > TIME_WINDOW_MS) return { ok: false, error: 'clock', now: clock };
  if (admit && !(await admit())) return { ok: false, error: 'unauthenticated', why: 'proof' };
  const seen = request.nonces.remember(id, nonce, request.now, time);
  if (seen === 'seen') return { ok: false, error: 'unauthenticated', why: 'replay' };
  if (seen === 'full' || seen === 'starting') return { ok: false, error: 'unavailable', why: seen };
  if (seen === 'busy') return { ok: false, error: 'rate-limit' };
  return { ok: true, id, time, nonce, digest: await sha256Hex(text) };
}

/** The `X-Buba-Sig` of an answer, signed by the service's key; `request` — the digest `checkRequest` gave. */
export async function signResponse(
  key: CryptoKey,
  answer: { status: number; nonce: string; request: string; body: Uint8Array | string },
): Promise<string> {
  const text = responseString({
    status: answer.status,
    nonce: answer.nonce,
    request: answer.request,
    bodyHash: await sha256Hex(answer.body),
  });
  return signText(key, text);
}

/**
 * Whether an answer is the service's answer to the request with `nonce` and digest `request` (`requestDigest` of what
 * was sent). The plugin and the agents' client take no answer for which this is false, a refusal included.
 */
export async function checkResponse(
  key: CryptoKey,
  answer: { status: number; nonce: string; request: string; body: Uint8Array | string; headers: HeaderBag },
): Promise<boolean> {
  const sig = header(answer.headers, HEADER.sig);
  if (sig === null || !NONCE.test(answer.nonce) || !HASH.test(answer.request)) return false;
  if (!Number.isInteger(answer.status) || answer.status < 100 || answer.status > 599) return false;
  const text = responseString({
    status: answer.status,
    nonce: answer.nonce,
    request: answer.request,
    bodyHash: await sha256Hex(answer.body),
  });
  return verifyText(key, sig, text);
}

/**
 * What an answer is bound to: `request` — the whole request sent (`checkResponse` over its digest); `head` — its head
 * only, a refusal the service made before reading the body (`requestHeadDigest`); `false` — neither, not taken.
 */
export async function answerBinding(
  key: CryptoKey,
  answer: {
    status: number;
    nonce: string;
    request: string;
    head: string;
    body: Uint8Array | string;
    headers: HeaderBag;
  },
): Promise<'request' | 'head' | false> {
  if (await checkResponse(key, answer)) return 'request';
  if (answer.status >= 400 && (await checkResponse(key, { ...answer, request: answer.head }))) return 'head';
  return false;
}

/**
 * The service's public key an answer carries in `X-Buba-Key`, taken only when its fingerprint is `fingerprint` (the
 * `k` of the pairing link, the agents' bundle, or the fingerprint of the key a pair keeps). `missing` — no such
 * header; `wrong` — a key of someone else, or not a key: nothing of the answer is read.
 */
export async function answerKey(
  headers: HeaderBag,
  fingerprint: string,
): Promise<{ text: string; key: CryptoKey } | 'missing' | 'wrong'> {
  const text = header(headers, HEADER.key);
  if (text === null) return 'missing';
  const print = await keyFingerprint(text);
  if (!print || !equalText(print, fingerprint)) return 'wrong';
  const key = await importPublicKey(text);
  return key ? { text, key } : 'wrong';
}

/* 
                                                                                         
                                                                                                                 
                                                                      
 */
export function clockRefusal(json: unknown): number | null {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;
  const a = json as Record<string, unknown>;
  const error = a.error as { code?: unknown } | null | undefined;
  if (a.ok !== false || typeof error !== 'object' || error === null || error.code !== 'unauthenticated')
    return null;
  if (a.why !== 'clock') return null;
  return typeof a.now === 'number' && Number.isSafeInteger(a.now) && a.now > 0 ? a.now : null;
}
