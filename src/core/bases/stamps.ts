// «Created» and «Last edited» of a row (G22): read-only fields over the stamps the module writes in the row itself —
// `buba-created` when it is made, `buba-edited` when a person or an agent changes it through Buba. Both are UTC ISO
// moments; a view reads them as the wall clock of this device (`YYYY-MM-DDTHH:MM`), the way every date of a base is
// stored, so filters, sorting, groups and colours treat them as dates. The file's own times are never used: Sync and
//                                                      
import { knownTime, SEED_TIME } from './created.ts';
import { parseCivil } from './dates.ts';
import type { FieldSchema, FieldType, StampType } from './fields.ts';
import { idTime } from './ids.ts';
import { CREATED_KEY, EDITED_KEY, type Frontmatter } from './row.ts';

/** The start of a stamp: what is after it — a Sync merge gone wrong — is not read (`knownTime` reads so too). */
/** About a year: a moment before the seed's year is over is no stamp. */
const YEAR_MS = 365 * 86_400_000;
const STAMP = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?/;

const pad = (n: number) => String(n).padStart(2, '0');

/** A moment as the wall clock of this device: `2026-11-06T09:42`. */
export function civilMoment(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Stamps read once: a view reads every row's on each redraw, and 50 000 `Date`s there cost tens of ms. */
const read = new Map<string, string | null>();
const READ_MAX = 100_000;
/** How often the zone of this device is looked at: what was read in another zone is read again. */
const ZONE_CHECK_MS = 1000;
let zone = new Date().getTimezoneOffset();
let zoneSeen = Date.now();

/** The device moved to another zone (a flight, a change in the system settings): the stamps read are read anew. */
function zoneNow(): void {
  const now = Date.now();
  if (now - zoneSeen < ZONE_CHECK_MS) return;
  zoneSeen = now;
  const offset = new Date(now).getTimezoneOffset();
  if (offset === zone) return;
  zone = offset;
  read.clear();
}

/**
 * A written stamp as a view shows it: a moment with its zone in this device's wall clock; a date or a time without a
 * zone as it is (a note adopted with «Created: 2024-05-01»); `null` for none, the seed time (1970, «unknown», D2) and
 * anything that is no date.
 */
export function stampText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  zoneNow();
  const hit = read.get(value);
  if (hit !== undefined) return hit;
  let out: string | null = null;
  const m = STAMP.exec(value.trim());
  // A tail after a whole time is not read (a Sync conflict marker); a match that stops inside a time is no time — two
  // stamps merged by Sync (`2026-04-242T…` must not read as the 24th).
  if (m && !/^\s*[\dT:.+\-Z]/.test(value.trim().slice(m[0].length))) {
    const text = m[0];
    if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(text)) {
      const ms = Date.parse(text.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
      // The seed time (1970) and anything before it read as unknown: a merge of two stamps by Sync can make a year
      //                                                    
      out = Number.isFinite(ms) && ms > SEED_TIME + YEAR_MS ? civilMoment(ms) : null;
    } else out = parseCivil(text) ? text.replace(' ', 'T').slice(0, 16) : null;
  }
  if (read.size >= READ_MAX) read.clear();
  read.set(value, out);
  return out;
}

/** A quarter of an hour: every zone of the world is a whole number of them off UTC. */
const QUARTER_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;
/** A moment with its zone written: `Z`, `+03:00`, `+0300`. */
const ZONED = /(?:Z|[+-]\d{2}:?\d{2})$/;

/**
 * Whether `buba-created` is the row's own creation time, not a Sync merge of two «Last edited» stamps written over it
 * (G02): the same moment as the row's id, or — a row of a repeating template (`occurrenceRowId`) — the same wall
 * clock: its id holds the occurrence's day and hour read as UTC, its stamp the moment in the zone of the device that
 * made it, so the two are whole quarter hours apart, at most a zone's span; a date without a zone (an adopted note's
 * «Created: 2024-05-01») is read as UTC as its seeded id was (`knownTime`).
 */
function ownCreated(value: unknown, idMs: number): boolean {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!ZONED.test(text)) return knownTime(text) === idMs;
  const ms = Date.parse(text.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (ms === idMs) return true;
  const apart = ms - idMs;
  return (
    Number.isFinite(apart) &&
    idMs % 60_000 === 0 &&
    apart % QUARTER_MS === 0 &&
    apart >= -14 * HOUR_MS &&
    apart <= 12 * HOUR_MS
  );
}

/** A day: an id's time later than now by more than a clock's error is no time. */
const DAY_MS = 86_400_000;

/**
 * The time in a row's id, ms, when it holds one: `null` for a seeded id with no time (1970), a name not an id and an
 * id of a time to come — written by hand or by another tool, not made by `newId` at a moment.
 */
function idMoment(rowId: string): number | null {
  const ms = idTime(rowId);
  return Number.isFinite(ms) && ms > SEED_TIME + YEAR_MS && ms <= Date.now() + DAY_MS ? ms : null;
}

/**
 * «Created» of a row as a view shows it (G02). The time in the row's id first: Buba's ids are made at the moment the
 * row is (`newId`), the Notion transfer's at the page's creation in Notion (`notionId`), a migration's and an
 * adoption's at the date written in the note — and Sync's merge cannot reach a file's name. `buba-created` is read
 * where it is the row's own (`ownCreated`: a row of a schedule, an adopted note's date without a zone), and where the
 * id has no time: a seeded id (no date was known), a note whose name is no id.
 */
function createdText(fm: Frontmatter, rowId: string): string | null {
  const id = idMoment(rowId);
  const written = fm[CREATED_KEY];
  if (id !== null && !ownCreated(written, id)) return civilMoment(id);
  return stampText(written) ?? (id === null ? null : civilMoment(id));
}

/**
 * The value of a stamp field for a row: «Created» — `createdText`; «Last edited» — `buba-edited`, else «Created»: a
 * row never changed was last changed when it was made. An edit before the row was made — a copy an older build made
 * with its original's stamp — reads as «Created». `null` — not known (a row of the pilot without a time, D2). The one
 * reading of both for the views, their sorting, filters, groups, sums and colours, the rollups and the agent's CLI.
 */
export function stampValue(type: StampType, fm: Frontmatter, rowId: string): string | null {
  const key = `\u0001${rowId}\u0001${typeof fm[CREATED_KEY] === 'string' ? fm[CREATED_KEY] : ''}`;
  zoneNow();
  let created = read.get(key);
  if (created === undefined) {
    created = createdText(fm, rowId);
    if (read.size >= READ_MAX) read.clear();
    read.set(key, created);
  }
  if (type === 'edited') {
    const edited = stampText(fm[EDITED_KEY]);
    // Both are `YYYY-MM-DD[THH:MM]` of the same clock: they compare as text.
    if (edited && (!created || edited >= created)) return edited;
  }
  return created;
}

/** How far a stamp in a row may be ahead of this device's clock and still be taken as later: clocks of devices differ. */
const AHEAD_MS = 10 * 60_000;

/**
 * Whether «Last edited» in a row (`current`) stays rather than a new `stamp` (G02): it is later — an edit on another
 * device, a save of the page stamped while an older one was owed — so the stamp would move the time back. A time
 * ahead of `now` by more than clocks differ is no edit's (a merge of two stamps by Sync can make one): written over.
 */
export function keepsStamp(current: unknown, stamp: string, now: number): boolean {
  if (typeof current !== 'string' || !ZONED.test(current.trim())) return false;
  const at = Date.parse(
    current
      .trim()
      .replace(' ', 'T')
      .replace(/([+-]\d{2})(\d{2})$/, '$1:$2'),
  );
  const next = Date.parse(stamp);
  return Number.isFinite(at) && Number.isFinite(next) && at > next && at <= now + AHEAD_MS;
}

/** At most one «Last edited» stamp this often for the text of an open row page (G22). */
export const TEXT_STAMP_MS = 60_000;

/** The clock of `TextStamps`: the time, and a call later (cancelled by what it returns). */
export interface StampClock {
  now(): number;
  later(run: () => void, ms: number): () => void;
}

const SYSTEM_CLOCK: StampClock = {
  now: () => Date.now(),
  later: (run, ms) => {
    const id = window.setTimeout(run, ms);
    return () => window.clearTimeout(id);
  },
};

/**
 * When the text of a row page stamps «Last edited» (G22): the first save at once, then at most once a `gap` — never a
 * write per key typed. A save in between is owed: it is stamped with its own time (the last of them) when the gap is
 * over, or when the page closes, whichever comes first — never with the time of the closing.
 */
export class TextStamps {
  #last = Number.NEGATIVE_INFINITY;
  /** The time of the last save not stamped yet. */
  #owed: number | null = null;
  #cancel: (() => void) | null = null;
  readonly #stamp: (at: number) => void;
  readonly #gap: number;
  readonly #clock: StampClock;

  constructor(stamp: (at: number) => void, gap = TEXT_STAMP_MS, clock: StampClock = SYSTEM_CLOCK) {
    this.#stamp = stamp;
    this.#gap = gap;
    this.#clock = clock;
  }

  /** The text was saved: stamped now, or owed until the gap is over. */
  saved(): void {
    const now = this.#clock.now();
    if (now - this.#last >= this.#gap) {
      this.#cancel?.();
      this.#cancel = null;
      this.#owed = null;
      this.#last = now;
      this.#stamp(now);
      return;
    }
    this.#owed = now;
    this.#cancel ??= this.#clock.later(
      () => {
        this.#cancel = null;
        this.#pay();
      },
      this.#last + this.#gap - now,
    );
  }

  /**
   * The page closes, or the module unloads: a save not stamped yet is stamped now, with its own time — through `to`
   * when given (the window reloads and no write would be waited for: the time is kept to be stamped at next start).
   */
  close(to?: (at: number) => void): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#pay(to);
  }

  #pay(to: (at: number) => void = this.#stamp): void {
    const at = this.#owed;
    if (at === null) return;
    this.#owed = null;
    this.#last = this.#clock.now();
    to(at);
  }
}

// ---------- a row two devices stamped at once ----------

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const STAMP_LINE = /^(["']?)(buba-created|buba-edited)\1[ \t]*:[ \t]*(.*?)[ \t]*$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;

/** The time of a stamp line's value, written as Buba writes it (a moment with its zone); `NaN` for anything else. */
function lineTime(value: string): number {
  const bare = value.replace(/^(["'])(.*)\1$/, '$2');
  return MOMENT.test(bare) ? Date.parse(bare.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : Number.NaN;
}

/**
 * The time a stamp line of the note's own text holds (`buba-edited`, `buba-created`), read from the file and not from
 * a cache that may not have read it again yet; the latest of lines kept twice; `null` — none, or no moment.
 */
export function writtenStamp(text: string, key: typeof EDITED_KEY | typeof CREATED_KEY): number | null {
  const m = FRONT.exec(text);
  if (!m) return null;
  let out: number | null = null;
  for (const line of m[1]!.split(/\r?\n/)) {
    const hit = STAMP_LINE.exec(line);
    if (hit?.[2] !== key) continue;
    const at = lineTime(hit[3]!);
    if (Number.isFinite(at) && (out === null || at > out)) out = at;
  }
  return out;
}

/** A line of the properties naming a key Buba writes; the value after the colon. */
const KEY_LINE = /^(["']?)(buba-id|title|aliases)\1[ \t]*:[ \t]*(.*?)[ \t]*$/;

/** A YAML scalar as written on a line: its quotes taken off. */
function unquoted(raw: string): string {
  if (/^".*"$/.test(raw))
    try {
      return JSON.parse(raw) as string;
    } catch {
      return raw.slice(1, -1);
    }
  return /^'.*'$/.test(raw) ? raw.slice(1, -1).replace(/''/g, "'") : raw;
}

/* 
                                                                                                                      
                                                                                         
 */
const GLUED = /\d{1,2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z["']?$/;

/**
 * What this device knows of a row's names when a merge left two (G02 R5): `own` — the name it wrote itself and Sync
 * has not brought back since (this device's rename); `read` — the name it last read the row by.
 */
export interface NameHints {
  own?: string;
  read?: string;
}

/** The items of a YAML flow list (`[a, "b, c"]`) as written, quotes kept; `[]` for what is no flow list. */
function flowItems(text: string): string[] {
  const body = /^\[(.*)\]$/s.exec(text.trim())?.[1];
  if (body === undefined) return [];
  const out: string[] = [];
  let cur = '';
  let quote = '';
  for (const ch of body) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

/** A line under a key that belongs to it: an item of its list, or a continuation. */
const UNDER = /^([ \t]|-[ \t]|-$)/;

/**
 * A row whose properties hold `buba-edited` or `buba-created` twice (G22): two devices put their first stamp on the
 * same row before Sync ran, and Sync's merge of the note kept both lines — YAML then reads no properties at all, the
 * row shows no title and no values, and every write fails. One line of each is kept: the later «Last edited», the
 * earlier «Created»; a line of the key that holds no moment (a piece of the other stamp the merge left) goes too.
 *
 * The same merge of a row renamed on one device while the other changed it (G02 R2–R5) can keep two `title` and
 * two `aliases`, a piece of a stamp glued to an alias, and cut `buba-id` in two. Where the merge puts the rename
 * depends on the names themselves (a name ending in digits often goes below the old one), so the choice uses what
 * this device knows (`hints`): the name it wrote itself, else the name that is not the one it read, else the first.
 * Nothing is lost whichever stays: `aliases` is written again with the kept name first, the other name right after
 * it, then every alias of every block, in block or flow style, once — without an alias a piece of a stamp is glued to
 * (the text before is also in the copy
 * the store's repair makes). Of `buba-id` the line that holds the row's id (`rowId`, its file name) stays. Nothing
 * else changes, byte for byte. `null` — no such duplicate, or none of the lines of a stamp holds a moment Buba
 * writes, or none of `buba-id` the row's id (nothing is guessed). `front` — the properties as they will be, for the
 * caller to check that YAML reads them; `renamed` — two names were there, `kept` and `other` — which.
 */
export function repairStampKeys(
  text: string,
  rowId?: string,
  hints: NameHints = {},
): { text: string; front: string; renamed: boolean; kept?: string; other?: string } | null {
  const m = FRONT.exec(text);
  if (!m) return null;
  const nl = text.startsWith('---\r\n') ? '\r\n' : '\n';
  const lines = m[1]!.split(/\r?\n/);
  const at = new Map<string, number[]>();
  const named = new Map<string, number[]>();
  lines.forEach((line, i) => {
    const key = STAMP_LINE.exec(line)?.[2];
    if (key) at.set(key, [...(at.get(key) ?? []), i]);
    const own = KEY_LINE.exec(line)?.[2];
    if (own) named.set(own, [...(named.get(own) ?? []), i]);
  });
  const drop = new Set<number>();
  const raw = (i: number) => KEY_LINE.exec(lines[i]!)![3]!;
  const ids = named.get('buba-id') ?? [];
  if (ids.length > 1) {
    const keep = ids.find((i) => rowId !== undefined && unquoted(raw(i)) === rowId);
    if (keep === undefined) return null;
    for (const i of ids) if (i !== keep) drop.add(i);
  }
  // Two names: one stays, the others go under it into `aliases`, written again.
  const titles = named.get('title') ?? [];
  const blocks = named.get('aliases') ?? [];
  const renamed = titles.length > 1;
  let under: { at: number; lines: string[] } | null = null;
  let kept: number | undefined;
  if (renamed || blocks.length > 1) {
    const values = titles.map((i) => unquoted(raw(i)));
    // This device's own rename; else not the name it read (the other device's rename); else the first.
    let pick = hints.own ? values.indexOf(hints.own) : -1;
    if (pick < 0 && hints.read !== undefined && values.includes(hints.read))
      pick = values.findIndex((v) => v !== hints.read);
    kept = titles[Math.max(pick, 0)];
    for (const i of titles) if (i !== kept) drop.add(i);
    const names = new Set(values);
    const seen = new Set<string>();
    const items: string[][] = [];
    // The other names first, as they were written: nothing the owner named the row is lost.
    for (const i of titles)
      if (i !== kept && raw(i) && !seen.has(unquoted(raw(i))) && unquoted(raw(i)) !== unquoted(raw(kept!))) {
        seen.add(unquoted(raw(i)));
        items.push([raw(i)]);
      }
    // Only an alias a piece of a stamp is glued to goes: a piece of a name the merge cut stays, one stray alias, for
    //                                                                                         
    const add = (item: string): string[] | null => {
      const v = unquoted(item);
      if (!v || names.has(v) || GLUED.test(v) || seen.has(v)) return null;
      seen.add(v);
      const entry = [item];
      items.push(entry);
      return entry;
    };
    for (const b of blocks) {
      drop.add(b);
      let flow = raw(b);
      let last: string[] | null = null;
      for (let j = b + 1; j < lines.length && UNDER.test(lines[j]!); j++) {
        drop.add(j);
        const line = lines[j]!.trim();
        if (flow) flow += ` ${line}`;
        else if (line.startsWith('-')) last = add(line.replace(/^-[ \t]*/, ''));
        // A line that goes on the item above it.
        else last?.push(line);
      }
      if (flow) for (const item of flowItems(flow)) add(item);
    }
    const list = (kept !== undefined && raw(kept) ? [[raw(kept)]] : []).concat(items);
    const at = kept ?? blocks[0];
    if (at !== undefined && list.length)
      under = {
        at,
        lines: [
          'aliases:',
          ...list.flatMap(([one, ...more]) => [`  - ${one}`, ...more.map((l) => `    ${l}`)]),
        ],
      };
  }
  for (const [key, list] of at) {
    if (list.length < 2) continue;
    const times = list.map((i) => lineTime(STAMP_LINE.exec(lines[i]!)![3]!));
    // A line that holds no moment is a piece of the other stamp Sync's merge left (G02 R2), when another holds one.
    const moments = times.filter((x) => Number.isFinite(x));
    if (!moments.length) return null;
    const best = key === EDITED_KEY ? Math.max(...moments) : Math.min(...moments);
    // Of equal times the last line stays.
    const keep = list[times.lastIndexOf(best)]!;
    for (const i of list) if (i !== keep) drop.add(i);
  }
  if (!drop.size) return null;
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (!drop.has(i)) out.push(line);
    if (under?.at === i) out.push(...under.lines);
  });
  const front = out.join(nl);
  const start = nl.length + 3;
  const result = { text: text.slice(0, start) + front + text.slice(start + m[1]!.length), front, renamed };
  if (!renamed || kept === undefined) return result;
  const name = unquoted(raw(kept));
  const other = titles.map((i) => unquoted(raw(i))).find((v) => v !== name);
  return other === undefined ? result : { ...result, kept: name, other };
}

/**
 * Types whose empty property may turn into a stamp in its place (G22, review r2 of b2-stamps): a value stored in each
 * row and nothing more. Not a relation (its other side would be left without it), a rollup or a formula (nothing in
 * the rows says it is set up), a status or a priority, a property with options (they would be lost for good).
 */
const STAMP_FROM: ReadonlySet<FieldType> = new Set<FieldType>([
  'text',
  'number',
  'date',
  'checkbox',
  'url',
  'email',
  'phone',
  'select',
  'multi',
]);

/** Whether `field`, holding no value, may become a stamp in its place; the rest are refused, nothing is guessed. */
export function stampConvertible(
  field: Pick<FieldSchema, 'type' | 'options' | 'reverseOf' | 'fixed'>,
): boolean {
  return STAMP_FROM.has(field.type) && !field.fixed && !field.reverseOf && !field.options?.length;
}
