//                                                                                                                
// five minutes of the service's clock, so a nonce kept ten minutes from its arrival outlives every request that could
// still carry it: a replay inside the window meets it here, one after the window meets the clock check.
//
// Bounds. Only a request whose signature verifies reaches the memory (`checkRequest`), and a signer is a known device
// or role key, or the device of a live pairing code that proved it knows the code's secret (`checkPairRequest`). Each
// signer has its own bound, `NONCE_SIGNER_MAX`: one key past its rate cannot take the places of the others. Past the
// bound of the whole memory new requests are refused, never an old nonce dropped early.
//
// The clock. The memory keeps the latest service time it saw; the time check of a request is made against the later
// of it and the service's clock now (`clockAt`), so a clock stepping back (NTP putting a fast clock right) neither
// brings forgotten nonces back to life nor lets a request of the «fast» period in a second time.
//
// A restart. The memory lives in the service's process, and a restart forgets it. The rule chosen (rather than a store
// of nonces): a memory made at `started` refuses, until `started + NONCE_MEMORY_MS`, every request whose time is
// before `started + TIME_WINDOW_MS` (`starting`). A request the previous process could have taken was signed at most
// five minutes after its arrival (the window), so before `started + 5 min`; it stays valid at most five minutes after
// its time, so until `started + 10 min`. After a start the service is thus closed for about five minutes (a client
// signs with the service's time and is refused as `unavailable` until its time reaches `started + 5 min`), and nothing
// signed before the start passes again.
import { TIME_WINDOW_MS } from './sign.ts';

/** How long a nonce is remembered after it arrived. */
export const NONCE_MEMORY_MS = 10 * 60_000;
/**
 * Upper bound of remembered nonces: 600 calls a minute per key over ten minutes is 6 000 a key, so this holds some
 * thirty busy keys. Past it new requests are refused, never an old nonce dropped early.
 */
export const NONCE_MEMORY_MAX = 200_000;
/*                                                                                                          */
export const NONCE_SIGNER_MAX = 6_000;

/**
 * `new` — remembered now; `seen` — already here (a replay); `full` — the memory holds its maximum; `busy` — this
 * signer holds its maximum; `starting` — the memory is new and the request could have been taken before it was made.
 * Only `new` remembers anything.
 */
export type Remembered = 'new' | 'seen' | 'full' | 'busy' | 'starting';

export interface NonceMemoryOptions {
  /** The service's time when this memory was made: the start of the process. Required, so no start forgets the rule. */
  started: number;
  keepMs?: number;
  max?: number;
  maxPerSigner?: number;
}

export class NonceMemory {
  /** `<signer>\n<nonce>` → arrival; insertion order is arrival order, since arrivals never go back. */
  readonly #seen = new Map<string, number>();
  readonly #bySigner = new Map<string, number>();
  #latest = -Infinity;
  readonly #started: number;
  readonly #keepMs: number;
  readonly #max: number;
  readonly #maxPerSigner: number;

  constructor(options: NonceMemoryOptions) {
    this.#started = options.started;
    this.#keepMs = options.keepMs ?? NONCE_MEMORY_MS;
    this.#max = options.max ?? NONCE_MEMORY_MAX;
    this.#maxPerSigner = options.maxPerSigner ?? NONCE_SIGNER_MAX;
  }

  /** The clock a request's time is checked against: the later of the service's clock now and the latest it saw. */
  clockAt(now: number): number {
    return Math.max(now, this.#latest);
  }

  /**
   * Remembers the nonce of a signer for a request signed at `time`, the service's clock being `now`. A nonce is
   * scoped by its signer, so one key cannot spend another's nonce in advance.
   */
  remember(signer: string, nonce: string, now: number, time: number): Remembered {
    // A clock that steps back does not bring old nonces back to life or keep them longer.
    this.#latest = Math.max(this.#latest, now);
    this.#forget();
    if (this.#latest < this.#started + this.#keepMs && time < this.#started + TIME_WINDOW_MS)
      return 'starting';
    const key = `${signer}\n${nonce}`;
    if (this.#seen.has(key)) return 'seen';
    const own = this.#bySigner.get(signer) ?? 0;
    if (own >= this.#maxPerSigner) return 'busy';
    if (this.#seen.size >= this.#max) return 'full';
    this.#seen.set(key, this.#latest);
    this.#bySigner.set(signer, own + 1);
    return 'new';
  }

  /** Nonces remembered now. */
  get size(): number {
    this.#forget();
    return this.#seen.size;
  }

  /** Nonces of one signer remembered now. */
  sizeOf(signer: string): number {
    this.#forget();
    return this.#bySigner.get(signer) ?? 0;
  }

  #forget(): void {
    const before = this.#latest - this.#keepMs;
    for (const [key, at] of this.#seen) {
      if (at >= before) break;
      this.#seen.delete(key);
      const signer = key.slice(0, key.indexOf('\n'));
      const left = (this.#bySigner.get(signer) ?? 1) - 1;
      if (left > 0) this.#bySigner.set(signer, left);
      else this.#bySigner.delete(signer);
    }
  }
}
