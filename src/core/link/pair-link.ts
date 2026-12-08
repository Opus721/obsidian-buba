//                                                       
//
//   obsidian://buba-pair?v=1&u=<service address with its space>&c=<code id>.<secret>&k=<fingerprint of the service key>
//
// Buba goes only to the address of this link. `https://` is taken; `http://` only for `127.0.0.1`, the service run
// on the same computer without a rented server. The code lives ten minutes and works once (the service keeps that).
// Its secret never goes over the network: the device proves it knows it by an HMAC-SHA-256 under the secret of
//
//   buba-pair-v1\n<device id>\n<public key of the device>
//
// in the pairing request, which is signed by the device's new key (signer `c.<code id>`) and which the service checks
// with `checkPairRequest` — the code live and unused, the proof right, before its nonce is remembered. The answer names the pair
// and carries the service's public key — the same key as its `X-Buba-Key`, which every answer of the service carries
// — and is signed by that key; the device takes it only when the key's fingerprint is the `k` of the link, the header
// names the same key and the signature verifies, so a link to a stranger's service or a forged answer makes no pair.
import { isDeviceId } from '../storage/types.ts';
import {
  checkSigned,
  equalBytes,
  equalText,
  fromB64u,
  checkResponse,
  header,
  HEADER,
  importPublicKey,
  keyFingerprint,
  randomBytes,
  subtle,
  toB64u,
  utf8,
  type HeaderBag,
  type RequestCheck,
  type RequestToCheck,
} from './sign.ts';

const PREFIX = 'obsidian://buba-pair';
/** The link's version: a newer one is refused, not half read. */
export const PAIR_LINK_VERSION = '1';
/** How long a pairing code works after the service made it. */
export const PAIR_CODE_MS = 10 * 60_000;
/** The first line of the string the pairing proof signs. */
export const PAIR_PROOF_VERSION = 'buba-pair-v1';

/*                                                                                 */
export const SPACE = /^[a-z0-9][a-z0-9-]{0,31}$/;
/** Ids the service gives: pairing codes, pairs, role keys. */
export const SERVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;
/** The secret of a pairing code: 32 random bytes, base64url. */
const SECRET_BYTES = 32;
const FINGERPRINT = /^[A-Za-z0-9_-]{43}$/;
const PROOF = /^[A-Za-z0-9_-]{43}$/;

export interface ServiceAddress {
  /** `<origin>/<space>`, no slash at the end: what requests are made under. */
  url: string;
  origin: string;
  space: string;
}

/**
 * A service address with its space; `null` unless it is `https://<host>/<space>` or `http://127.0.0.1[:port]/<space>`
 * with no user, query or fragment. `http://localhost` is refused too: a name can be made to point elsewhere.
 */
export function readServiceAddress(text: string): ServiceAddress | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) return null;
  if (url.username || url.password || url.search || url.hash || text.includes('?') || text.includes('#'))
    return null;
  const space = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  if (space === undefined || !SPACE.test(space)) return null;
  return { url: `${url.origin}/${space}`, origin: url.origin, space };
}

export interface PairLink {
  address: ServiceAddress;
  code: string;
  /** Base64url of the code's 32 secret bytes. */
  secret: string;
  /** Fingerprint of the service's public key. */
  fingerprint: string;
}

export type PairLinkRead =
  | { ok: true; link: PairLink }
  | { ok: false; error: 'not-pair-link' | 'version' | 'address' | 'code' | 'key' };

function readCode(text: string): { code: string; secret: string } | null {
  const dot = text.indexOf('.');
  if (dot < 0) return null;
  const code = text.slice(0, dot);
  const secret = text.slice(dot + 1);
  if (!SERVICE_ID.test(code) || fromB64u(secret)?.length !== SECRET_BYTES) return null;
  return { code, secret };
}

/**
 * The link from the parameters Obsidian's protocol handler gives (`registerObsidianProtocolHandler('buba-pair', …)`
 * hands them already decoded) or that `parsePairLink` read. Parameters this version does not know are left alone.
 */
export function readPairParams(params: Readonly<Record<string, string | undefined>>): PairLinkRead {
  if (params.v !== PAIR_LINK_VERSION) return { ok: false, error: 'version' };
  const address = readServiceAddress(params.u ?? '');
  if (!address) return { ok: false, error: 'address' };
  const code = readCode(params.c ?? '');
  if (!code) return { ok: false, error: 'code' };
  const fingerprint = params.k ?? '';
  if (!FINGERPRINT.test(fingerprint) || !fromB64u(fingerprint)) return { ok: false, error: 'key' };
  return { ok: true, link: { address, ...code, fingerprint } };
}

/** The link from its text. A parameter given twice refuses the link: which one counts would be a guess. */
export function parsePairLink(text: string): PairLinkRead {
  const trimmed = text.trim();
  let rest: string;
  if (trimmed.startsWith(`${PREFIX}?`)) rest = trimmed.slice(PREFIX.length + 1);
  else if (trimmed.startsWith(`${PREFIX}/?`)) rest = trimmed.slice(PREFIX.length + 2);
  else return { ok: false, error: 'not-pair-link' };
  const query = new URLSearchParams(rest.split('#')[0]);
  const params: Record<string, string> = {};
  const errors = { v: 'version', u: 'address', c: 'code', k: 'key' } as const;
  for (const name of ['v', 'u', 'c', 'k'] as const) {
    const values = query.getAll(name);
    if (values.length > 1) return { ok: false, error: errors[name] };
    if (values[0] !== undefined) params[name] = values[0];
  }
  return readPairParams(params);
}

/** The text of a link (the service's setup page writes it). */
export function writePairLink(link: {
  url: string;
  code: string;
  secret: string;
  fingerprint: string;
}): string {
  const address = readServiceAddress(link.url);
  if (!address)
    throw new RangeError('service address must be https://<host>/<space> or http://127.0.0.1/<space>');
  if (!readCode(`${link.code}.${link.secret}`)) throw new RangeError('pairing code is of the wrong shape');
  if (!FINGERPRINT.test(link.fingerprint)) throw new RangeError('fingerprint is of the wrong shape');
  const query = new URLSearchParams({
    v: PAIR_LINK_VERSION,
    u: address.url,
    c: `${link.code}.${link.secret}`,
    k: link.fingerprint,
  });
  return `${PREFIX}?${query.toString()}`;
}

/** A new pairing code for the service: an id it is looked up by and the secret the link carries. */
export function newPairCode(): { code: string; secret: string } {
  return { code: toB64u(randomBytes(9)), secret: toB64u(randomBytes(SECRET_BYTES)) };
}

async function proofKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey | null> {
  const raw = fromB64u(secret);
  if (raw?.length !== SECRET_BYTES) return null;
  return subtle().importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

function proofText(device: string, publicKey: string): string {
  return `${PAIR_PROOF_VERSION}\n${device}\n${publicKey}`;
}

/** The proof that the device holds the code's secret, base64url. */
export async function pairProof(secret: string, device: string, publicKey: string): Promise<string> {
  const key = await proofKey(secret, 'sign');
  if (!key) throw new RangeError('pairing secret is of the wrong shape');
  return toB64u(new Uint8Array(await subtle().sign('HMAC', key, utf8(proofText(device, publicKey)))));
}

/** Whether a proof is the code's for this device and key; compared by WebCrypto in constant time. */
export async function checkPairProof(
  secret: string,
  device: string,
  publicKey: string,
  proof: string,
): Promise<boolean> {
  const key = await proofKey(secret, 'verify');
  const raw = PROOF.test(proof) ? fromB64u(proof) : null;
  if (!key || !raw) return false;
  return subtle().verify('HMAC', key, raw, utf8(proofText(device, publicKey)));
}

/** The body of `POST /<space>/v1/pair`. */
export interface PairRequest {
  v: 1;
  /** The code's id; its secret stays on the device. */
  code: string;
  device: string;
  /** The device's name as the person sees it in the service's list. */
  name: string;
  /** The device's new public key. */
  key: string;
  proof: string;
}

const NAME_MAX = 100;

function isName(value: unknown): value is string {
  // No control characters: the name is shown and logged by the service.
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= NAME_MAX &&
    ![...value].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)
  );
}

/** The pairing request of a device for a link. */
export async function pairRequest(
  link: PairLink,
  device: { id: string; name: string; publicKey: string },
): Promise<PairRequest> {
  if (!isDeviceId(device.id)) throw new RangeError('device id must be 8 characters [a-z0-9]');
  if (!isName(device.name))
    throw new RangeError('device name must be 1 to 100 characters, no control characters');
  return {
    v: 1,
    code: link.code,
    device: device.id,
    name: device.name,
    key: device.publicKey,
    proof: await pairProof(link.secret, device.id, device.publicKey),
  };
}

/** A pairing request as the service receives it; `null` when it is of the wrong shape. Proof is checked apart. */
export function readPairRequest(value: unknown): PairRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (r.v !== 1 || typeof r.code !== 'string' || !SERVICE_ID.test(r.code)) return null;
  if (!isDeviceId(r.device) || !isName(r.name)) return null;
  if (typeof r.key !== 'string' || !fromB64u(r.key) || typeof r.proof !== 'string' || !PROOF.test(r.proof))
    return null;
  return { v: 1, code: r.code, device: r.device, name: r.name, key: r.key, proof: r.proof };
}

/** The service's answer to a pairing request. */
export interface PairAnswer {
  v: 1;
  /** The pair's id: the device signs as `d.<pair>` from now on. */
  pair: string;
  /** The service's device id in the bases' logs (`svc.on {svc}`). */
  svc: string;
  space: string;
  /** The service's public key. */
  key: string;
}

/** An answer of the wrong shape is `null`. */
export function readPairAnswer(value: unknown): PairAnswer | null {
  if (typeof value !== 'object' || value === null) return null;
  const a = value as Record<string, unknown>;
  if (a.v !== 1 || typeof a.pair !== 'string' || !SERVICE_ID.test(a.pair) || !isDeviceId(a.svc)) return null;
  if (typeof a.space !== 'string' || !SPACE.test(a.space) || typeof a.key !== 'string' || !fromB64u(a.key))
    return null;
  return { v: 1, pair: a.pair, svc: a.svc, space: a.space, key: a.key };
}

export interface PairRequestToCheck extends Omit<RequestToCheck, 'keyOf'> {
  /**
   * The secret of the pairing code `code` while it is live and unused (made less than `PAIR_CODE_MS` ago, never
   * paired with), else `null`. The service marks the code used once this check is `ok`.
   */
  codeSecret: (code: string) => string | null | Promise<string | null>;
}

export type PairRequestCheck =
  | (Extract<RequestCheck, { ok: true }> & { request: PairRequest })
  | Exclude<RequestCheck, { ok: true }>
  /** The body is no pairing request. */
  | { ok: false; error: 'validation' };

/**
 * The service's check of `POST /<space>/v1/pair`. The pairing signer is `c.<code>` and its key comes in the body, so
 * anyone can sign one: it is taken only when the body's `code` is the code of the signer id, that code is live and
 * unused (`codeSecret`), the body's key verifies the signature, the time is within the window and the proof is the
 * code's — and only then is its nonce remembered. A made-up code, someone else's code id with a wrong proof, or a body
 * naming another code than the signer id spend no place in the nonce memory. The proof is checked here, so a request
 * this lets through is a pairing to make.
 */
export async function checkPairRequest(request: PairRequestToCheck): Promise<PairRequestCheck> {
  let json: unknown;
  try {
    const text = typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body);
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: 'validation' };
  }
  const pair = readPairRequest(json);
  if (!pair) return { ok: false, error: 'validation' };
  let secret: string | null = null;
  const checked = await checkSigned(
    request,
    async (id) => {
      if (id !== `c.${pair.code}`) return null;
      secret = await request.codeSecret(pair.code);
      return secret === null ? null : importPublicKey(pair.key);
    },
    () => secret !== null && checkPairProof(secret, pair.device, pair.key, pair.proof),
  );
  return checked.ok ? { ...checked, request: pair } : checked;
}

export type PairAnswerCheck =
  | { ok: true; answer: PairAnswer; serviceKey: CryptoKey }
  /**
   * `refused` — not a 200; `answer` — not a pairing answer; `space` — the answer is for another space than the
   * link's; `service-key` — the key is not the one the link names, or not the one of the answer's `X-Buba-Key`;
   * `signature` — the answer is not signed by it.
   */
  | { ok: false; error: 'refused' | 'answer' | 'space' | 'service-key' | 'signature' };

/**
 * Takes the answer to the pairing request whose nonce is `nonce` and digest `request` (`requestDigest` of what was
 * sent), or says why there is no pair. Nothing about the pair is kept by the caller unless this is `ok`.
 */
export async function checkPairAnswer(
  link: PairLink,
  response: { status: number; nonce: string; request: string; body: Uint8Array | string; headers: HeaderBag },
): Promise<PairAnswerCheck> {
  if (response.status !== 200) return { ok: false, error: 'refused' };
  let json: unknown;
  try {
    const text = typeof response.body === 'string' ? response.body : new TextDecoder().decode(response.body);
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: 'answer' };
  }
  const answer = readPairAnswer(json);
  if (!answer) return { ok: false, error: 'answer' };
  if (answer.space !== link.address.space) return { ok: false, error: 'space' };
  const fingerprint = await keyFingerprint(answer.key);
  if (!fingerprint || !equalBytes(utf8(fingerprint), utf8(link.fingerprint)))
    return { ok: false, error: 'service-key' };
  const sent = header(response.headers, HEADER.key);
  if (sent === null || !equalText(sent, answer.key)) return { ok: false, error: 'service-key' };
  const serviceKey = await importPublicKey(answer.key);
  if (!serviceKey || !(await checkResponse(serviceKey, response))) return { ok: false, error: 'signature' };
  return { ok: true, answer, serviceKey };
}
