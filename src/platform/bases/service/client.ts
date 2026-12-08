//                                                                                                                    
// through Obsidian's `requestUrl` (it works on a computer and a phone and is not held to the page's origin), only once
// the device is paired, only to the address of the pairing link, each request signed by the device's key, each answer
// taken only when the service's key signed it for that very request (`checkResponse` over the request's digest). An
// answer without that signature — a refusal included — is not read at all. The key comes with every answer in
// `X-Buba-Key` and is taken only when its fingerprint is the one of the key the pair keeps (`answerKey`), before any
// signature is verified with it.
//
// Clock: a signed «clock» refusal — `unauthenticated` with `why: "clock"` and the service's time `now`
// (`clockRefusal`) — gives the difference the device keeps (`PairState.shift`); it signs with its clock plus it, and
// sends again once. Retries: a lost answer, a 5xx, `unavailable` and `rate-limit` are
// sent again after 5 s, then twice as long each time up to 5 minutes (`retryDelay`) — or after the `retryAfter` a
// signed refusal asks for, when that is longer — as a new request: new nonce, the same body (an operation's `idem` is
// in the body, so a repeat writes nothing twice).
//
// A refusal the service made before it read the body is bound to the request's head (`answerBinding`), and is read
// as a refusal. An answer of 400 and over that is not the service's for this request is `unverified` with its status
//                                                                                                                  
//                                                                                              
//
// The link's switch (`PairState.on`) is read before every request and after every answer: turned off, no new request
// leaves, a wait for a retry ends at once, and an answer that arrives after it is dropped unread.
import { requestUrl } from 'obsidian';
import { WIRE_MAX } from '../../../core/link/wire.ts';
import {
  answerBinding,
  answerKey,
  clockRefusal,
  keyFingerprint,
  newNonce,
  requestDigest,
  requestHeadDigest,
  signRequest,
  utf8,
} from '../../../core/link/sign.ts';
import type { KeyStore } from './keys.ts';
import type { PairState, PairStore } from './state.ts';

export interface NetRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  /** Empty for `GET`. */
  body: string;
}

export interface NetAnswer {
  status: number;
  headers: Record<string, string>;
  /** The body's bytes as they came: the signature is over them. */
  body: Uint8Array;
}

/** One HTTP exchange; throws when there was no answer. */
export type Net = (request: NetRequest) => Promise<NetAnswer>;

/** The plugin's network: Obsidian's `requestUrl` buffers the whole response, including a 4xx or 5xx. */
export const obsidianNet: Net = async (request) => {
  const answer = await requestUrl({
    url: request.url,
    method: request.method,
    headers: request.headers,
    ...(request.method === 'POST' ? { body: request.body, contentType: 'application/json' } : {}),
    throw: false,
  });
  return { status: answer.status, headers: answer.headers, body: new Uint8Array(answer.arrayBuffer) };
};

/** The first wait before a retry; each next one is twice as long, up to `RETRY_MAX_MS`. */
export const RETRY_FIRST_MS = 5_000;
export const RETRY_MAX_MS = 5 * 60_000;
/** Retries of one call after the first request. */
export const CALL_RETRIES = 3;

/** The wait before retry number `attempt` (from 0). */
export function retryDelay(attempt: number): number {
  return Math.min(RETRY_FIRST_MS * 2 ** Math.max(0, attempt), RETRY_MAX_MS);
}

/** The path of a call under the service's space: `/v1/…` of plain lower-case words, nothing else. */
const CALL_PATH = /^\/v1(\/[a-z0-9-]+)+$/;

/* 
                                                                                                                      
                                                                
 */
export interface Refusal {
  /** `error.code`. */
  error: string;
  why?: string;
  /** The service's time, in a «clock» refusal. */
  now?: number;
  /** Seconds the service asks to wait before the next try (`rate-limit`, `unavailable`). */
  retryAfter?: number;
  /** Bounded signed quota discriminator, never a provider message/path. */
  reason?: string;
  /** The actual positive quota limit refused by this service. */
  limit?: number;
}

export type CallResult =
  | { ok: true; status: number; body: Uint8Array; json: unknown }
  /**
   * `off` — the link's switch is off (or went off during the call); `unpaired` — no pair or no key on this device;
   * `path` — not a call path; `too-large` — the body is over the exchange's limit; `network` — no answer after the
   * retries; `signature` — a 2xx answer, or one with a key not the pair's, not signed by the service for this
   * request, not read; `unverified` — a refusal (400 and over) the client cannot verify, with its status: a proxy, an
   * old service; `refused` — a signed refusal of the service, with its word.
   */
  | {
      ok: false;
      error:
        | 'off'
        | 'unpaired'
        | 'path'
        | 'too-large'
        | 'network'
        | 'signature'
        | 'unverified'
        | 'refused'
        | 'withheld';
      status?: number;
      refusal?: Refusal | null;
    };

/** JSON of a body; `undefined` when it is not JSON. */
export function bodyJson(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    return undefined;
  }
}

/** The refusal a signed body names; `null` when it names none. */
export function readRefusal(json: unknown): Refusal | null {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;
  const r = json as Record<string, unknown>;
  const code = (r.error as { code?: unknown } | null | undefined)?.code;
  if (r.ok !== false || typeof code !== 'string' || !WORD.test(code)) return null;
  const out: Refusal = { error: code };
  if (typeof r.why === 'string' && WORD.test(r.why)) out.why = r.why;
  if (typeof r.now === 'number' && Number.isSafeInteger(r.now) && r.now > 0) out.now = r.now;
  if (typeof r.retryAfter === 'number' && Number.isSafeInteger(r.retryAfter) && r.retryAfter > 0)
    out.retryAfter = r.retryAfter;
  if (typeof r.reason === 'string' && WORD.test(r.reason)) out.reason = r.reason;
  if (typeof r.limit === 'number' && Number.isSafeInteger(r.limit) && r.limit > 0) out.limit = r.limit;
  return out;
}

/** A code or a reason of a refusal: one short word. */
const WORD = /^[a-z][a-z-]{0,63}$/;

/**
 * One request signed with `key` as `id`, and what its answer must sign: the digest of the request, or of its head
 * for a refusal made before the body was read (`answerBinding`).
 */
export async function sendSigned(
  net: Net,
  request: {
    url: string;
    path: string;
    id: string;
    key: CryptoKey;
    body: string;
    time: number;
    method?: 'GET' | 'POST';
  },
  prepare?: () => Promise<void>,
  canSend?: () => boolean,
): Promise<{
  answer: NetAnswer | 'too-large' | null;
  withheld?: true;
  nonce: string;
  digest: string;
  head: string;
}> {
  // A known-invalid prepared projection never creates another nonce/signature/digest. Recheck again after crypto.
  if (canSend && !canSend()) return { answer: null, withheld: true, nonce: '', digest: '', head: '' };
  const method = request.method ?? 'POST';
  const nonce = newNonce();
  const parts = { id: request.id, method, path: request.path, time: request.time, nonce };
  const signed = await signRequest(request.key, { ...parts, body: request.body });
  const digest = await requestDigest({ ...parts, body: request.body });
  const head = await requestHeadDigest(parts);
  if (prepare) await prepare();
  if (canSend && !canSend()) return { answer: null, withheld: true, nonce, digest, head };
  let answer: NetAnswer | 'too-large' | null;
  try {
    answer = await net({
      url: request.url,
      method,
      headers: method === 'POST' ? { ...signed, 'Content-Type': 'application/json' } : signed,
      body: request.body,
    });
    // requestUrl only exposes the buffered body. Bound the work after download, before hashing or parsing it.
    if (answer.body.byteLength > WIRE_MAX) answer = 'too-large';
  } catch {
    answer = null;
  }
  return { answer, nonce, digest, head };
}

export interface ClientDeps {
  net: Net;
  pairs: PairStore;
  keys: KeyStore;
  /** The device's clock, ms. */
  now?: () => number;
  /** A wait before a retry; the client ends it early when the switch goes off. */
  sleep?: (ms: number) => Promise<void>;
  retries?: number;
}

/** How one call goes, apart from the client's defaults. */
export interface CallOptions {
  retries?: number;
  off?: boolean;
  /** Refresh an already signed request's preconditions before each attempt. */
  prepare?: () => Promise<void>;
  /** Last synchronous check, followed immediately by the network call. */
  canSend?: () => boolean;
}

const windowSleep = (ms: number): Promise<void> => new Promise((done) => window.setTimeout(done, ms));

/** The device's signed calls to the service it is paired with. */
export class LinkClient {
  readonly #net: Net;
  readonly #pairs: PairStore;
  readonly #keys: KeyStore;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #retries: number;
  /** Waits for a retry: each ends with `false` the moment the switch goes off. */
  readonly #waits = new Set<(go: boolean) => void>();
  /** The fingerprint of the key the pair keeps: an answer's `X-Buba-Key` is held to it. */
  #fingerprint: { text: string; print: string | null } | null = null;
  readonly #off: () => void;

  constructor(deps: ClientDeps) {
    this.#net = deps.net;
    this.#pairs = deps.pairs;
    this.#keys = deps.keys;
    this.#now = deps.now ?? (() => Date.now());
    this.#sleep = deps.sleep ?? windowSleep;
    this.#retries = deps.retries ?? CALL_RETRIES;
    this.#off = deps.pairs.onChange((state) => {
      if (state?.on) return;
      for (const wait of [...this.#waits]) wait(false);
    });
  }

  /** Stops listening to the pair; waits end as if the switch went off. */
  dispose(): void {
    this.#off();
    for (const wait of [...this.#waits]) wait(false);
  }

  /** Whether the call that started under `state` may go on: the same pair, still on (`off` — on or not). */
  #live(state: PairState, off = false): boolean {
    const now = this.#pairs.get();
    return (
      (off || !!now?.on) &&
      now?.pair === state.pair &&
      now.url === state.url &&
      now.device === state.device &&
      now.serviceKey === state.serviceKey
    );
  }

  async #fingerprintOf(text: string): Promise<string | null> {
    if (this.#fingerprint?.text !== text) this.#fingerprint = { text, print: await keyFingerprint(text) };
    return this.#fingerprint.print;
  }

  /** `true` after `ms`; `false` at once when the switch goes off first. */
  #wait(ms: number): Promise<boolean> {
    return new Promise((done) => {
      const end = (go: boolean) => {
        if (!this.#waits.delete(end)) return;
        done(go);
      };
      this.#waits.add(end);
      void this.#sleep(ms).then(() => end(true));
    });
  }

  /** `GET <service>/<space>/v1/status`, signed: the service's build, time and who this device is to it. */
  status(): Promise<CallResult> {
    return this.call('/v1/status', '', 'GET');
  }

  /**
   * `POST <service>/<space><path>` with a JSON body, signed; the answer only when the service signed it. `options`:
   * `retries` — instead of the client's; `off` — the call goes with the link's switch off too (the device's farewell).
   */
  async call(
    path: string,
    body: string,
    method: 'GET' | 'POST' = 'POST',
    options: CallOptions = {},
  ): Promise<CallResult> {
    const retries = options.retries ?? this.#retries;
    const off = options.off === true;
    if (!CALL_PATH.test(path)) return { ok: false, error: 'path' };
    if (method === 'GET' && body !== '') return { ok: false, error: 'path' };
    if (utf8(body).length > WIRE_MAX) return { ok: false, error: 'too-large' };
    let clockTold = false;
    let last: CallResult = { ok: false, error: 'network' };
    for (let attempt = 0; ;) {
      const state = this.#pairs.get();
      if (!state) return { ok: false, error: 'unpaired' };
      if (!state.on && !off) return { ok: false, error: 'off' };
      const keys = await this.#keys.get();
      const fingerprint = await this.#fingerprintOf(state.serviceKey);
      if (!keys || !fingerprint) return { ok: false, error: 'unpaired' };
      if (!this.#live(state, off)) return { ok: false, error: 'off' };
      // The address is the pair's and only the pair's: the path is under its space, nothing else is added.
      const url = `${state.url}${path}`;
      const signedPath = `/${state.space}${path}`;
      const parsed = new URL(url);
      if (parsed.origin !== state.origin || parsed.pathname !== signedPath)
        return { ok: false, error: 'path' };
      const { answer, withheld, nonce, digest, head } = await sendSigned(
        this.#net,
        {
          url,
          path: signedPath,
          id: `d.${state.pair}`,
          key: keys.privateKey,
          body,
          time: this.#now() + state.shift,
          method,
        },
        options.prepare,
        () => this.#live(state, off) && (options.canSend?.() ?? true),
      );
      if (!this.#live(state, off)) return { ok: false, error: 'off' };
      if (withheld) return { ok: false, error: 'withheld' };
      if (answer === 'too-large') return { ok: false, error: 'too-large' };
      if (answer) {
        // The answer's key is the pair's, or nothing of the answer is read.
        const serviceKey = await answerKey(answer.headers, fingerprint);
        const signed =
          typeof serviceKey !== 'string' &&
          (await answerBinding(serviceKey.key, {
            status: answer.status,
            nonce,
            request: digest,
            head,
            body: answer.body,
            headers: answer.headers,
          }));
        if (!this.#live(state, off)) return { ok: false, error: 'off' };
        if (!signed) {
          // A success unsigned, or any answer with a key not the pair's: not the service's, not read.
          if (answer.status < 400 || serviceKey === 'wrong')
            return { ok: false, error: 'signature', status: answer.status };
          // A refusal nobody can verify — a proxy's page, a gateway — is tried again, as no answer is.
          last = { ok: false, error: 'unverified', status: answer.status };
        } else {
          this.#pairs.update({ contactAt: this.#now() });
          const json = bodyJson(answer.body);
          if (answer.status >= 200 && answer.status < 300)
            return { ok: true, status: answer.status, body: answer.body, json };
          const refusal = readRefusal(json);
          const serviceNow = clockRefusal(json);
          if (serviceNow !== null && !clockTold) {
            // Told once per call: a service that keeps saying «clock» is not followed round and round.
            clockTold = true;
            this.#pairs.update({ shift: serviceNow - this.#now() });
            continue;
          }
          last = { ok: false, error: 'refused', status: answer.status, refusal };
          const passing =
            answer.status >= 500 || refusal?.error === 'unavailable' || refusal?.error === 'rate-limit';
          if (!passing) return last;
        }
      } else last = { ok: false, error: 'network' };
      if (attempt >= retries) return last;
      // The wait the service asked for, when it is longer than the client's own (at most `RETRY_MAX_MS`).
      const asked = last.ok ? 0 : Math.min((last.refusal?.retryAfter ?? 0) * 1000, RETRY_MAX_MS);
      if (!(await this.#wait(Math.max(retryDelay(attempt), asked)))) return { ok: false, error: 'off' };
      attempt++;
    }
  }
}
