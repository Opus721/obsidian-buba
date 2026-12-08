//                                                                                                            
// random tail of six base36 characters. Unique without devices agreeing on anything (36^6 ids per
// millisecond), sortable by creation time as plain strings, and safe as a file name on every system: only
// `0-9a-z`, so case-insensitive file systems never see two ids as one.

/** Length of the time part: nine base36 digits hold milliseconds until the year 5188. */
export const ID_TIME_LENGTH = 9;
/** Length of the random tail. */
export const ID_TAIL_LENGTH = 6;
const ID = /^[0-9a-z]{15}$/;

/** Random integers from 0 to 35, one per tail character; `crypto` where there is one. */
function randomDigits(count: number): number[] {
  const bytes = new Uint8Array(count);
  // The global `crypto` of Obsidian's window and of Node alike; `typeof` keeps a runtime without it working.
  const cryptoApi: Crypto | undefined = typeof crypto === 'undefined' ? undefined : crypto;
  if (cryptoApi?.getRandomValues) cryptoApi.getRandomValues(bytes);
  else for (let i = 0; i < count; i++) bytes[i] = Math.floor(Math.random() * 256);
  // 252 = 7 × 36: values above it would favour the first digits, so they are mapped by plain modulo of a
  // fresh Math.random draw instead; the bias left is invisible at this length.
  return [...bytes].map((byte) => (byte < 252 ? byte % 36 : Math.floor(Math.random() * 36)));
}

function timePart(ms: number): string {
  const clamped = Math.max(0, Math.min(Math.floor(ms), 36 ** ID_TIME_LENGTH - 1));
  return clamped.toString(36).padStart(ID_TIME_LENGTH, '0');
}

/** A new id for something created at `now` (milliseconds). */
export function newId(now: number = Date.now(), digits: (count: number) => number[] = randomDigits): string {
  return (
    timePart(now) +
    digits(ID_TAIL_LENGTH)
      .map((d) => (Math.abs(Math.floor(d)) % 36).toString(36))
      .join('')
  );
}

/** FNV-1a over UTF-16 code units: a stable 32-bit hash for seeded ids. */
function fnv1a(text: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** A short stable hash of a text, two FNV-1a passes in base36: equal texts, equal hashes. */
export function textHash(text: string): string {
  const a = fnv1a(text);
  return a.toString(36) + fnv1a(text, a ^ 0x5bd1e995).toString(36);
}

/**
 * An id that is the same for the same `time` and `seed`: the prototype migration names rows by it, so a run
 * stopped half way and started again writes the same files instead of second copies.
 */
export function seededId(time: number, seed: string): string {
  const a = fnv1a(seed);
  const b = fnv1a(seed, a ^ 0x5bd1e995);
  const tail = ((a % 36 ** 3) * 36 ** 3 + (b % 36 ** 3)).toString(36).padStart(ID_TAIL_LENGTH, '0');
  return timePart(time) + tail.slice(-ID_TAIL_LENGTH);
}

/** Whether `text` is an id of this format. */
export function isId(text: unknown): text is string {
  return typeof text === 'string' && ID.test(text);
}

/** Creation time of an id, milliseconds; `NaN` for anything else. */
export function idTime(id: string): number {
  return isId(id) ? parseInt(id.slice(0, ID_TIME_LENGTH), 36) : Number.NaN;
}
