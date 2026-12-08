//                                                                                                                
//                                                                                                                
//                                                                                                             
//                                                                                                              
//                                                                                                            

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

/** The frontmatter key of a row's place in the manual order. */
export const RANK_KEY = 'buba-rank';

const digit = (c: string | undefined): number => (c === undefined ? -1 : DIGITS.indexOf(c));

/** Whether `value` can be a key: `0-9a-z` only, not ending in `0` (a key `x0` has no key between `x` and it). */
export function isRank(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-z]*[1-9a-z]$/.test(value) && value.length <= 256;
}

/** A row's key: its rank when it has a valid one, else its id. */
export function rankOf(rank: unknown, id: string): string {
  return isRank(rank) ? rank : id;
}

/**
 * A key strictly between `a` and `b` as plain strings (`null` — no bound on that side); `null` when there is none:
 * `a` is `b` with only zeros after it (`1` and `10`), or `a` is not below `b`. The key never ends in `0`.
 */
export function keyBetween(a: string | null, b: string | null): string | null {
  const lo = a ?? '';
  if (b !== null && !(lo < b)) return null;
  let hi = b;
  let out = '';
  for (let i = 0; i < 200; i++) {
    const da = i < lo.length ? digit(lo[i]) : 0;
    // `hi` ran out at the same place as `lo` holds only zeros: nothing lies between.
    if (hi !== null && i >= hi.length) return null;
    const db = hi === null ? BASE : digit(hi[i]);
    if (da < 0 || db < 0) return null;
    if (da === db) {
      out += DIGITS[da];
      continue;
    }
    if (db - da > 1) return out + DIGITS[Math.floor((da + db) / 2)];
    // Neighbouring digits: keep `lo`'s, and above it any key is below `hi`.
    out += DIGITS[da];
    hi = null;
  }
  return null;
}

/** Length of a row id (core/bases/ids.ts): nine characters of time, six of a random tail. */
const ID_LENGTH = 15;

/*                                                                                                             */
const PLAIN = /^[0-9a-z]+$/;

/* 
                                                                                                              
                                                                                                                     
                                                                                                                  
                                                                                                           
 */
export function keyAtEnd(prev: string | null): string {
  return (prev ?? '0').padEnd(ID_LENGTH, '0') + 'i';
}

/** A bounded successor for repeated table appends. Increment a fixed-width base36 number, so a run
 * of new notes after a seeded id does not grow the key on every click. At an all-z prefix, open another
 * six digits. A filename outside the alphabet can still have a successor if a valid prefix can advance. */
export function appendRank(tail: string): string | null {
  const limit = 256;
  let prefix = '';
  for (const c of tail.slice(0, limit)) {
    if (!DIGITS.includes(c)) {
      const higher = [...DIGITS].find((d) => d > c);
      if (higher) return prefix + (higher === '0' ? '1' : higher);
      break;
    }
    prefix += c;
  }
  // Keep room for a later drag between even very long imported keys. Advance the first ID-width
  // prefix that can advance; only an all-z prefix needs more digits.
  let width = ID_LENGTH;
  while (width < prefix.length && /^z+$/.test(prefix.slice(0, width))) width += 6;
  const digits = prefix.slice(0, width).padEnd(ID_LENGTH, '0');
  for (let i = digits.length - 1; i >= 0; i--) {
    const next = DIGITS[digit(digits[i]) + 1];
    if (!next) continue;
    const key = digits.slice(0, i) + next;
    // Padding keeps a carry (…yz → …z1) from consuming a digit of headroom.
    const candidate = i === digits.length - 1 ? key : key.padEnd(digits.length - 1, '0') + '1';
    if (candidate > tail) return candidate;
  }
  if (prefix !== tail || prefix.length >= limit) return null;
  return prefix + '1'.padStart(Math.min(6, limit - prefix.length), '0');
}

/** Make room at an exhausted edge without renumbering the normal prefix. Keep old ties in path order. */
export function compactAppendTail(rows: readonly Ranked[]): Map<string, string> {
  const ordered = byRank(
    rows,
    (row) => row.key,
    (row) => row.path,
  );
  for (let first = ordered.length - 1; first >= 0; first--) {
    let key: string | null = ordered[first - 1]?.key ?? '';
    const changes = new Map<string, string>();
    for (let i = first; i < ordered.length; i++) {
      key = appendRank(key);
      if (key === null) break;
      changes.set(ordered[i]!.path, key);
    }
    if (key !== null && appendRank(key) !== null) return changes;
  }
  return new Map();
}

/** A key right after `prev` and before `next` (`null` — the end, `keyAtEnd`); `null` when none fits between. */
export function keyAfter(prev: string | null, next: string | null): string | null {
  return next === null ? keyAtEnd(prev) : keyBetween(prev, next);
}

/** One row in the order as shown: its path and its key. */
export interface Ranked {
  path: string;
  key: string;
}

/** `count` keys in a row strictly between `lo` and `hi`, ascending; `null` when they do not fit. */
function spread(lo: string | null, hi: string | null, count: number): string[] | null {
  const out: string[] = [];
  let prev = lo;
  for (let i = 0; i < count; i++) {
    const key = keyAfter(prev, hi);
    if (key === null) return null;
    out.push(key);
    prev = key;
  }
  return out;
}

/* 
                                                                                                               
                                                                                                                   
                                                                                                                 
                                                                                                                    
                                                                                                                  
 */
export function placeRows(
  order: readonly Ranked[],
  moved: readonly string[],
  at: number,
): Map<string, string> {
  const set = new Set(moved);
  const rest = order.filter((r) => !set.has(r.path));
  const out = new Map<string, string>();
  // Every row moved: they keep their order among themselves, nothing changes.
  if (!rest.length) return out;
  // The place counted in `order` becomes a place among the rows that stay.
  let place = 0;
  for (let i = 0; i < Math.min(at, order.length); i++) if (!set.has(order[i]!.path)) place++;
  const ordered = order.filter((r) => set.has(r.path)).map((r) => r.path);
  const plain = (i: number) => PLAIN.test(rest[i]!.key);
  // The nearest rows above and below the place whose keys can bound new ones; rows between them get keys.
  let lo = place - 1;
  while (lo >= 0 && !plain(lo)) lo--;
  let hi = place;
  while (hi < rest.length && !plain(hi)) hi++;
  for (;;) {
    const paths = [
      ...rest.slice(lo + 1, place).map((r) => r.path),
      ...ordered,
      ...rest.slice(place, hi).map((r) => r.path),
    ];
    const keys = spread(
      lo >= 0 ? rest[lo]!.key : null,
      hi < rest.length ? rest[hi]!.key : null,
      paths.length,
    );
    if (keys) {
      paths.forEach((p, i) => out.set(p, keys[i]!));
      return out;
    }
    // Nothing fits below the row at `hi`: it gets a key of its own too, under the next one.
    hi++;
    while (hi < rest.length && !plain(hi)) hi++;
  }
}

/** Rows in their manual order: by key, then by path for two equal keys. */
export function byRank<T>(items: readonly T[], key: (item: T) => string, path: (item: T) => string): T[] {
  return items
    .map((item) => ({ item, k: key(item), p: path(item) }))
    .sort((x, y) => (x.k < y.k ? -1 : x.k > y.k ? 1 : x.p < y.p ? -1 : x.p > y.p ? 1 : 0))
    .map((x) => x.item);
}

/**
 * The manual order of a view kept between its redraws (G40): each row's key is worked out again only when its note's
 * `version` changed, and the order is sorted again only when a row, its place or its key did. A redraw of 50 000
 * rows read every note's `buba-rank` and sorted them all — 150 ms on each edit of any value.
 */
export class RankOrder {
  readonly #keys = new Map<string, { v: number; k: string }>();

  /**
   * `max` — how many notes' keys are kept at most: past it only the rows of the last order stay. Rows of other views
   * of the base (another filter) are kept below it; notes renamed again and again do not grow it without end.
   */
  readonly max: number;

  constructor(max = 100_000) {
    this.max = max;
  }

  /** How many notes' keys are kept. */
  get size(): number {
    return this.#keys.size;
  }

  /** A note deleted or renamed away: its key is not kept (a note made later at its path is read anew). */
  forget(path: string): void {
    this.#keys.delete(path);
  }
  /** The last order: each row's key, and the rows sorted. Bases may give the same rows in another order. */
  #last: { keys: Map<string, string>; sorted: string[] } | null = null;

  order<T>(
    items: readonly T[],
    path: (item: T) => string,
    version: (path: string) => number,
    key: (item: T) => string,
  ): T[] {
    const n = items.length;
    const keys = new Map<string, string>();
    const byPath = new Map<string, T>();
    for (let i = 0; i < n; i++) {
      const item = items[i]!;
      const p = path(item);
      const v = version(p);
      let c = this.#keys.get(p);
      if (!c || c.v !== v) this.#keys.set(p, (c = { v, k: key(item) }));
      keys.set(p, c.k);
      byPath.set(p, item);
    }
    if (this.#keys.size > this.max)
      for (const p of [...this.#keys.keys()]) if (!keys.has(p)) this.#keys.delete(p);
    // The same rows with the same keys: the same order, whatever order they came in.
    const last = this.#last;
    let same = !!last && last.keys.size === keys.size && byPath.size === n;
    if (same)
      for (const [p, k] of keys)
        if (last!.keys.get(p) !== k) {
          same = false;
          break;
        }
    if (same) return last!.sorted.map((p) => byPath.get(p)!);
    // A row twice in the items (no view gives one so) keeps every copy, in the order the items have them.
    if (byPath.size !== n) return byRank(items, (t) => keys.get(path(t))!, path);
    const sorted = [...keys]
      .sort(([p, x], [q, y]) => (x !== y ? (x < y ? -1 : 1) : p < q ? -1 : p > q ? 1 : 0))
      .map(([p]) => p);
    this.#last = { keys, sorted };
    return sorted.map((p) => byPath.get(p)!);
  }
}

/**
 * A card dropped into a column of a board in its manual order (B9 with A5): `order` — the cards of the column as
 * shown, `moved` — the card, in it or come from another column, `before` — the card it was dropped above (`null` —
 * at the end). The keys to write, or `null` when the card stays where it was.
 */
export function dropAt(
  order: readonly Ranked[],
  moved: Ranked,
  before: string | null,
): Map<string, string> | null {
  const cur = order.findIndex((r) => r.path === moved.path);
  let at = before === null ? order.length : order.findIndex((r) => r.path === before);
  if (at < 0) at = order.length;
  if (cur >= 0 && (at === cur || at === cur + 1)) return null;
  // A card from another column joins this one at its end, then goes to its place.
  return placeRows(cur < 0 ? [...order, moved] : order, [moved.path], at);
}
