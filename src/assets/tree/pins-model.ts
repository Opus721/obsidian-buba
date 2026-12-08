//                                                                                                                
// before «N more» (the rule `PIN_SHARE`…`PIN_HYST` below), which pin the tree shows after the main grid moved
//                                                                                                                                                                                                  
// "where I was in each" are the device's own, as the expanded folders. Ranks stay short: a new pin takes a key
// between the last one and nothing (`keyBetween`, one more character every few pins, not every pin as with
// `keyAtEnd`), and a rank longer than `MAX_PIN_RANK` rewrites the ranks of all pins in one write. A moved pin with
// no room between its neighbours (equal ranks of pins added at once on two devices) rewrites only the fewest
// neighbours that make room, as `placeRows` of rank.ts: a rewritten rank is a newer line for that pin, and it
// would bring back a pin unpinned meanwhile on another device.
import { isRank, keyBetween } from '../../core/bases/rank.ts';
import { movedPath } from '../../core/layout/view-state.ts';
import { ROOT } from '../../platform/files/file-index.ts';

/*                                                                      */
export const PIN_LIMIT = 20;

//                                                                                                            
//                                                                                                                 

/** The share of the tree panel's height given to the pinned rows. */
export const PIN_SHARE = 1 / 3;
/** Rows the folder tree keeps under the fixed block whatever the share says: its header and 4 rows. */
export const TREE_KEEP_ROWS = 5;
/** The fewest rows of the section: 3 pins and «N more». */
export const PIN_MIN_ROWS = 4;
/** A row is added when it fits whole, taken away when more than this part of a row is missing. */
export const PIN_HYST = 0.25;
/** `B` before anything was measured (today's look: 5 and «N more», 3 and «N more»). */
export const PIN_ROWS_DEFAULT = { desktop: 6, phone: 4 } as const;

/** What `B` is counted from, px. */
export interface PinRoom {
  /** The tree view's content height under the tabs. */
  panel: number;
  /** The fixed block («Files», «Pinned» and their headers) less the pinned rows: the count never feeds itself. */
  other: number;
  /** The step of a level-zero folder row: the row and the gap to the next one. */
  row: number;
}

/**
 * Rows the section may take, a fraction: the share of the panel, but no more than leaves the tree its rows;
 * `null` when the panel or a row is not measured (a hidden view, a closed phone drawer).
 */
export function pinRowsRaw({ panel, other, row }: PinRoom): number | null {
  if (!(panel > 0) || !(row > 0) || !Number.isFinite(panel) || !Number.isFinite(row)) return null;
  const left = panel - (Number.isFinite(other) && other > 0 ? other : 0) - TREE_KEEP_ROWS * row;
  return Math.min(panel * PIN_SHARE, left) / row;
}

/**
 * The section's rows `B` after the room became `raw` rows, from `B` before (`prev`): it grows only when one more
 * row fits whole and shrinks only when more than `PIN_HYST` of a row is missing, so it does not blink at a
 * boundary; never under `PIN_MIN_ROWS`. Not measured (`null`) — `prev` stays.
 */
export function nextPinRows(prev: number, raw: number | null): number {
  if (raw === null || !Number.isFinite(raw)) return prev;
  if (raw >= prev + 1 || raw < prev - PIN_HYST) return Math.max(PIN_MIN_ROWS, Math.floor(raw));
  return prev;
}

/**
 * How many of `total` pins show while «N more» is closed in a section of `rows` rows: all when they fit (no
 * «N more» row), else one fewer than the rows — «N more» takes the last, and hides 2 or more, never 1.
 */
export function pinsShown(total: number, rows: number): number {
  if (!(total > 0)) return 0;
  const room = Math.max(PIN_MIN_ROWS, Math.floor(rows));
  return total <= room ? total : room - 1;
}

/**
 * Whether the «Folders» tab scrolls as one column (the fixed block and the folders in one scroll): when the panel
 * `panel` px high cannot hold the folders' section at its CSS minimum (`foldersMin`, px, its margin counted) and one
 * whole row of the fixed block (`row`), the block's own scroll (the yield rule) would trap what is in it, and a
 * too-short panel would clip the folders. One column (`now`) is left only when `PIN_HYST` of a row more fits, so a
 * window held at the boundary does not switch back and forth. Not measured (no height, no row) — `null`: the
 * column stays as it is.
 */
export function foldersOneColumn(
  panel: number,
  foldersMin: number,
  row: number,
  now: boolean,
): boolean | null {
  if (!(panel > 0) || !(row > 0) || !Number.isFinite(panel) || !Number.isFinite(row)) return null;
  const min = Number.isFinite(foldersMin) && foldersMin > 0 ? foldersMin : 0;
  return panel < min + row * (now ? 1 + PIN_HYST : 1);
}

/**
 * Where the fields of the «Folders» tab stand after it changes between two fields and one column (a phone turned):
 * the folders keep their place — the folder row at the top of their field stays at the top. Two fields → one column:
 * the column scrolls to the folders' body (`bodyTop`, px from the column's top, as it lies in one column) and on by
 * the folders' own scroll (`folders`); nothing scrolled in the folders — the column from its top. One column → two
 * fields: the folders' body scrolls by as much of it as the column had scrolled past (`column` − `bodyTop`, never
 * below 0); the fixed block starts from its top. A field asked past its end is held there by the browser.
 */
export function columnScroll(
  toOne: boolean,
  { column, folders, bodyTop }: { column: number; folders: number; bodyTop: number },
): { column: number; folders: number; block: number } {
  const top = Number.isFinite(bodyTop) ? Math.max(0, bodyTop) : 0;
  const at = (n: number): number => (Number.isFinite(n) ? Math.max(0, n) : 0);
  if (toOne) return { column: at(folders) > 0 ? top + at(folders) : 0, folders: 0, block: 0 };
  return { column: 0, folders: Math.max(0, at(column) - top), block: 0 };
}

/** The most rows `B` read back from a leaf state: more is not a section of a tree panel. */
export const PIN_ROWS_MAX = 200;

/**
 * `B` measured last, from the leaf state (`pinRows`): the section draws it at once when the tree opens again, before
 * its first measure, so it does not show today's look and jump a frame later. No key or a value no measure gives —
 * `null`, today's look until the measure (layouts before it).
 */
export function pinRowsFromState(state: unknown): number | null {
  const rows = typeof state === 'object' && state !== null ? (state as { pinRows?: unknown }).pinRows : null;
  return typeof rows === 'number' && Number.isInteger(rows) && rows >= PIN_MIN_ROWS && rows <= PIN_ROWS_MAX
    ? rows
    : null;
}

/**
 * The leaf state's field for `B`: written only once measured (or read back), and only with the layout Obsidian saves
 * anyway — a size change asks for no save of its own.
 */
export function pinRowsFields(rows: number | null): Record<string, unknown> {
  return rows === null ? {} : { pinRows: rows };
}

/** «N more» open, from the leaf state (`pinsOpen`; no key — closed, as layouts before it). */
export function pinsOpenFromState(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { pinsOpen?: unknown }).pinsOpen === true;
}

/** The leaf state's field for «N more»: closed writes nothing, so old layouts read the same. */
export function pinsOpenFields(open: boolean): Record<string, unknown> {
  return open ? { pinsOpen: true } : {};
}

/** The longest rank written for a pin; a longer one rewrites the ranks of all pins (`freshPinRanks`). */
export const MAX_PIN_RANK = 32;

/** A pinned folder and its place in the row. */
export interface Pin {
  path: string;
  rank: string;
}

/**
 * What the main grid shows, for the follow rule: a folder path, `ROOT` for the vault root, `null` for anything
 * that is not a folder (all files, a tag, a module source, a main view that is not a grid).
 */
export type GridPlace = string | null;

/** Whether `path` is `pin` or lies inside it. */
export function insidePin(path: string, pin: string): boolean {
  return path === pin || path.startsWith(`${pin}/`);
}

/** The deepest pin holding `path`, `null` when none does. */
export function deepestPin(path: string, pins: readonly string[]): string | null {
  let best: string | null = null;
  for (const pin of pins) if (insidePin(path, pin) && (best === null || pin.length > best.length)) best = pin;
  return best;
}

/* 
                                                                                                               
                                                                                                               
                                                                                        
 */
export function pinAfterNavigation(
  active: string | null,
  place: GridPlace,
  pins: readonly string[],
): string | null {
  if (active === null) return null;
  const kept = pins.includes(active);
  //                                                                                                            
  if (place === null) return kept ? active : null;
  if (kept && place !== ROOT && insidePin(place, active)) return active;
  return place === ROOT ? null : deepestPin(place, pins);
}

/** Pins in row order: by rank, equal ranks by path; broken ranks go last, by path. */
export function pinOrder(pins: readonly Pin[]): Pin[] {
  return [...pins].sort((a, b) => {
    const ra = isRank(a.rank) ? a.rank : null;
    const rb = isRank(b.rank) ? b.rank : null;
    if (ra !== rb) {
      if (ra === null) return 1;
      if (rb === null) return -1;
      return ra < rb ? -1 : 1;
    }
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
}

/*                                                                                    */
export function visiblePins(pins: readonly Pin[], exists: (path: string) => boolean): Pin[] {
  return pins.filter((pin) => exists(pin.path));
}

/*                                                                                                    */
export function canPin(pins: readonly Pin[], exists: (path: string) => boolean): boolean {
  return visiblePins(pins, exists).length < PIN_LIMIT;
}

/**
 * `count` short ranks in ascending order, spread evenly over the keys of the fewest characters that hold them:
 * one character for up to 35 pins, two for up to 1 295.
 */
export function freshPinRanks(count: number): string[] {
  let span = 36;
  let width = 1;
  for (; span < count + 1; width++) span *= 36;
  const out: string[] = [];
  for (let i = 1; i <= count; i++) {
    const key = Math.floor((i * span) / (count + 1))
      .toString(36)
      .padStart(width, '0');
    // A key never ends in `0` (`isRank`); dropping trailing zeros keeps keys of one width in their order.
    out.push(key.replace(/0+$/, ''));
  }
  return out;
}

/** Every pin of `order` with a fresh short rank, in that order: one write for the whole row. */
function reranked(order: readonly Pin[]): Pin[] {
  const ranks = freshPinRanks(order.length);
  return order.map((pin, i) => ({ path: pin.path, rank: ranks[i]! }));
}

/** A key between `prev` and `next` short enough to write, else `null`. */
function shortKey(prev: string | null, next: string | null): string | null {
  if ((prev !== null && !isRank(prev)) || (next !== null && !isRank(next))) return null;
  const key = keyBetween(prev, next);
  return key !== null && key.length <= MAX_PIN_RANK ? key : null;
}

/** The rank of the last pin of a row in order whose rank is valid, `null` for none. */
function lastRank(row: readonly Pin[]): string | null {
  return row.filter((pin) => isRank(pin.rank)).at(-1)?.rank ?? null;
}

/**
 * `count` ascending keys strictly between `lo` and `hi` (`null`: no bound), each split in the middle of what is
 * left: `'none'` when no key fits between them (equal bounds, `x` and `x0…`), `'long'` when one would be longer
 * than `MAX_PIN_RANK`.
 */
function keysBetween(lo: string | null, hi: string | null, count: number): string[] | 'none' | 'long' {
  if (count === 0) return [];
  if ((lo !== null && !isRank(lo)) || (hi !== null && !isRank(hi))) return 'none';
  const mid = keyBetween(lo, hi);
  if (mid === null) return 'none';
  if (mid.length > MAX_PIN_RANK) return 'long';
  const half = Math.floor((count - 1) / 2);
  const below = keysBetween(lo, mid, half);
  if (typeof below === 'string') return below;
  const above = keysBetween(mid, hi, count - 1 - half);
  if (typeof above === 'string') return above;
  return [...below, mid, ...above];
}

/** Widest run of neighbours rewritten to make room for a moved pin before the whole row is (`movedPinRanks`). */
const MAX_RUN = 32;

/**
 * Ranks to write for pinning `path` at the end of the row `pins`: its one rank after the last pin, or, when that
 * rank would be longer than `MAX_PIN_RANK`, fresh ranks of every pin and the new one, in one write.
 */
export function addedPinRanks(pins: readonly Pin[], path: string): Pin[] {
  const row = pinOrder(pins.filter((pin) => pin.path !== path));
  const one = shortKey(lastRank(row), null);
  if (one !== null && row.every((pin) => isRank(pin.rank))) return [{ path, rank: one }];
  return reranked([...row, { path, rank: '' }]);
}

/**
 * Ranks to write after the pin at `from` of the row `order` moved to `to` (indexes in the row after the move):
 * one rank between its new neighbours; when they leave no room (equal ranks), the moved pin and the fewest
 * neighbours next to it get ranks between the nearest pins that do, nearer to the start first; when a rank would
 * be longer than `MAX_PIN_RANK`, every pin gets a fresh short rank in the new order, in one write. Nothing for a
 * move in place.
 */
export function movedPinRanks(order: readonly Pin[], from: number, to: number): Pin[] {
  if (from === to || from < 0 || from >= order.length || to < 0 || to >= order.length) return [];
  const next = [...order];
  const [moved] = next.splice(from, 1);
  if (!moved) return [];
  next.splice(to, 0, moved);
  const rank = (at: number): string | null => (at < 0 || at >= next.length ? null : next[at]!.rank);
  // A run `start…end` around the moved pin gets new ranks between the pins just outside it.
  for (let size = 1; size <= Math.min(next.length - 1, MAX_RUN); size++)
    for (let start = Math.max(0, to - size + 1); start <= to && start + size <= next.length; start++) {
      const keys = keysBetween(rank(start - 1), rank(start + size), size);
      if (keys === 'long') return reranked(next);
      if (keys === 'none') continue;
      return next
        .slice(start, start + size)
        .map((pin, i) => ({ path: pin.path, rank: keys[i]! }))
        .filter((pin, i) => pin.rank !== next[start + i]!.rank || i + start === to);
    }
  return reranked(next);
}

/* 
                                                                                                                  
                                                                                                                   
                                 
 */
export function steppedPinRanks(
  order: readonly Pin[],
  path: string,
  step: -1 | 1,
  exists: (path: string) => boolean,
): Pin[] {
  const from = order.findIndex((pin) => pin.path === path);
  if (from < 0) return [];
  let to = from + step;
  while (to >= 0 && to < order.length && !exists(order[to]!.path)) to += step;
  if (to < 0 || to >= order.length) return [];
  return movedPinRanks(order, from, to);
}

/** The device's part of pinned folders in the tree's leaf state. */
export interface PinState {
  /** The chosen pin; `null` — «All folders». */
  pin: string | null;
  /** The folder last shown inside each pin. */
  places: Record<string, string>;
}

const isPath = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value !== ROOT;

/** From the leaf state `{ pin, pinPlaces }`; a layout from before pins, or a broken one, gives «All folders». */
export function pinStateFromState(state: unknown): PinState {
  const raw = typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {};
  const places: Record<string, string> = {};
  const list = raw.pinPlaces;
  if (typeof list === 'object' && list !== null && !Array.isArray(list)) {
    for (const [pin, folder] of Object.entries(list).slice(0, PIN_LIMIT * 2))
      if (isPath(pin) && isPath(folder) && insidePin(folder, pin)) places[pin] = folder;
  }
  return { pin: isPath(raw.pin) ? raw.pin : null, places };
}

/**
 * The leaf state's fields; «All folders» and no places write nothing, so old layouts read the same. Places are kept
 * for `pins` and the chosen pin (its folder may be renamed and the pin not moved yet); `pins` `null` (storage did
 * not open) keeps them all, as they were.
 */
export function pinStateFields(state: PinState, pins: readonly string[] | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (state.pin !== null) out.pin = state.pin;
  const places = Object.entries(state.places).filter(
    ([pin]) => pins === null || pins.includes(pin) || pin === state.pin,
  );
  if (places.length) out.pinPlaces = Object.fromEntries(places.slice(0, PIN_LIMIT * 2));
  return out;
}

/** The folder a pin opens: where one was in it last, if that folder still exists inside it, else the pin. */
export function pinOpensAt(pin: string, state: PinState, exists: (path: string) => boolean): string {
  const last = state.places[pin];
  return last !== undefined && insidePin(last, pin) && exists(last) ? last : pin;
}

/** The state after the grid showed `folder` inside the chosen pin: it is where one was in that pin. */
export function withPlace(state: PinState, folder: GridPlace): PinState {
  if (state.pin === null || folder === null || folder === ROOT || !insidePin(folder, state.pin)) return state;
  if (state.places[state.pin] === folder) return state;
  return { ...state, places: { ...state.places, [state.pin]: folder } };
}

/*                                                                                              */
export function renamePinState(state: PinState, from: string, to: string): PinState {
  return movePinState(state, (path) => movedPath(path, from, to));
}

/** Each path of the state, the chosen pin and the pins and folders of the places, through `move` (one rule for all). */
export function movePinState(state: PinState, move: (path: string) => string): PinState {
  const places: Record<string, string> = {};
  for (const [pin, folder] of Object.entries(state.places)) places[move(pin)] = move(folder);
  return { pin: state.pin === null ? null : move(state.pin), places };
}

/* 
                                                                                                            
                                                                                                             
                                                                                  
 */
export function followPinState(
  state: PinState,
  shown: readonly string[],
  follow: (path: string) => string | null,
): PinState {
  let next = state;
  const paths = [...(state.pin === null ? [] : [state.pin]), ...Object.keys(state.places)];
  for (const from of new Set(paths)) {
    if (shown.includes(from)) continue;
    const to = follow(from);
    if (to === null || to === from || !shown.includes(to)) continue;
    // The pin it went to already has a place of its own: only the choice follows.
    if (next.places[to] !== undefined) {
      const { [from]: _gone, ...places } = next.places;
      next = { pin: next.pin === from ? to : next.pin, places };
    } else next = renamePinState(next, from, to);
  }
  return next;
}
