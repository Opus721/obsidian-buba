//                                                                                                                      
// One device holds the numbering (the latest `num.hold`): it takes the next number itself and gives the other devices a
// reserve of 5, the next one when 3 of the last are used. A row takes a number from the reserve of its device in the
// write that makes it (`num.assign`). Two rows with one number (two holders after a handover, a log lost): the number
// stays with the row whose `num.assign` is first in the log; the other gets a new one from the holder, the old number
// stays its address. A number is never given twice: the highest counts every assign and grant, of deleted rows too.
//
//                                                                                                                   
// with the service's device id, and the holder gives that id a reserve of 200 numbers by an ordinary `num.grant`,
// again when fewer than 100 of them are free. The service puts a number of its reserve into an operation that makes a
// row; the device that applies it writes the `num.assign` (`serviceNumber` says whether it may). An empty reserve —
// the row goes without a number and the holder gives it one, as any row made with an empty reserve. A row of a base
// open to the service whose number is not the one it was told (the service's number not given, or lost to another row
//                                                                                                                    
// `changes`. The line changes no number. No `obsidian`.
import type { OrderedLine } from './fold.ts';
import type { LogLine } from './line.ts';

/** Numbers a reserve holds. */
export const GRANT_SIZE = 5;
/** Numbers of the last reserve used before the next one is given. */
export const REFILL_AFTER = 3;
/* 
                                                                                                                
                                                                                                                         
                                                                                                                    
 */
export const HANDOVER_GAP = 400;
/*                                                                */
export const SERVICE_GRANT_SIZE = 200;
/** The service's reserve is given again when fewer of its numbers than this are free. */
export const SERVICE_REFILL_BELOW = 100;

/** Whether a line of the log says anything of the numbers: `num.*`, and the service opened or closed (`svc.*`). */
export const isNumberLine = (line: { op: string }): boolean =>
  line.op.startsWith('num.') || line.op === 'svc.on' || line.op === 'svc.off';

export interface Grant {
  a: number;
  b: number;
}

export interface NumberState {
  /** The device that gives numbers: the latest `num.hold`; `null` — none yet. */
  holder: string | null;
  /** The highest number given, granted or held from (minus one): the holder's next is above it. */
  max: number;
  /** Number → the row that owns it: the first `num.assign` of it in the log. */
  owner: Map<number, string>;
  /** Row → its number now: the latest number assigned to it that it owns. */
  numbers: Map<string, number>;
  /** Row → every number it was given, in order: the old ones stay its address. */
  past: Map<string, number[]>;
  /** Device → the reserves the holders gave it, in order. */
  grants: Map<string, Grant[]>;
  /** Devices that wrote any line in the log: each of them is given a reserve. */
  devices: Set<string>;
  /** The agents' service the base is open to (the latest `svc.on`, none after a later `svc.off`): it gets a reserve. */
  service: string | null;
  /** Row → its latest `num.moved`: the number it was told, and the one it had then (none — none yet). */
  moved: Map<string, { was: number; now?: number }>;
}

/** The numbers of a base from its log, in the log's order (`foldLines`). */
export function foldNumbers(lines: readonly OrderedLine[]): NumberState {
  const state: NumberState = {
    holder: null,
    max: 0,
    owner: new Map(),
    numbers: new Map(),
    past: new Map(),
    grants: new Map(),
    devices: new Set(),
    service: null,
    moved: new Map(),
  };
  for (const { line } of lines) applyNumberLine(state, line);
  return state;
}

/**
 * One more line, last in the log's order (a line this device just wrote: its time is after every line seen), applied
 * to the numbers as `foldNumbers` would. A row's number is the latest it owns; one whose number another row took
 * first keeps its earlier own one, or none until the holder gives it a new one. The owner of a number never changes,
 * so only the row of the line is read again.
 */
export function applyNumberLine(state: NumberState, line: LogLine): void {
  state.devices.add(line.dev);
  switch (line.op) {
    case 'num.hold': {
      const l = line;
      state.holder = l.dev;
      state.max = Math.max(state.max, l.from - 1);
      break;
    }
    case 'num.grant': {
      const l = line;
      let list = state.grants.get(l.to);
      if (!list) state.grants.set(l.to, (list = []));
      list.push({ a: l.a, b: l.b });
      state.max = Math.max(state.max, l.b);
      break;
    }
    case 'num.assign': {
      const l = line;
      state.max = Math.max(state.max, l.n);
      if (!state.owner.has(l.n)) state.owner.set(l.n, l.row);
      let past = state.past.get(l.row);
      if (!past) state.past.set(l.row, (past = []));
      if (!past.includes(l.n)) past.push(l.n);
      const owned = past.filter((n) => state.owner.get(n) === l.row);
      if (owned.length) state.numbers.set(l.row, owned[owned.length - 1]!);
      else state.numbers.delete(l.row);
      break;
    }
    case 'num.moved':
      state.moved.set(line.row, { was: line.was, ...(line.now === undefined ? {} : { now: line.now }) });
      break;
    case 'svc.on':
      state.service = line.svc;
      break;
    case 'svc.off':
      state.service = null;
      break;
  }
}

/** The numbers of a device's reserves no row took yet, smallest first. */
export function reserve(state: NumberState, device: string): number[] {
  const out: number[] = [];
  for (const g of state.grants.get(device) ?? [])
    for (let n = g.a; n <= g.b; n++) if (!state.owner.has(n) && !out.includes(n)) out.push(n);
  return out.sort((x, y) => x - y);
}

/**
 * The number a new row made on `device` takes now: the holder's next, else the smallest of the device's reserve;
 * `null` — the reserve is empty, the row waits for the holder.
 */
export function nextNumber(state: NumberState, device: string): number | null {
  if (state.holder === device) return state.max + 1;
  return reserve(state, device)[0] ?? null;
}

/** The reserves the holder gives now: a device with none, or one that used `REFILL_AFTER` of its last. */
export function grantsDue(state: NumberState): { to: string; a: number; b: number }[] {
  if (!state.holder) return [];
  const out: { to: string; a: number; b: number }[] = [];
  let next = state.max + 1;
  for (const device of [...state.devices].sort()) {
    if (device === state.holder) continue;
    const list = state.grants.get(device) ?? [];
    const last = list[list.length - 1];
    if (last) {
      let used = 0;
      for (let n = last.a; n <= last.b; n++) if (state.owner.has(n)) used++;
      if (used < REFILL_AFTER) continue;
    }
    out.push({ to: device, a: next, b: next + GRANT_SIZE - 1 });
    next += GRANT_SIZE;
  }
  // The agents' service: 200 numbers, again when fewer than 100 are free (it is no device of the log, never the holder).
  const svc = state.service;
  if (
    svc &&
    svc !== state.holder &&
    !state.devices.has(svc) &&
    reserve(state, svc).length < SERVICE_REFILL_BELOW
  ) {
    out.push({ to: svc, a: next, b: next + SERVICE_GRANT_SIZE - 1 });
    next += SERVICE_GRANT_SIZE;
  }
  return out;
}

/* 
                                                                                                                  
                                                                                                                     
                                                                                                                     
                                                                                                                  
                                                                               
 */
export function serviceNumber(
  state: NumberState,
  svc: string,
  row: string,
  n: number,
): 'ok' | 'none' | 'wait' {
  if (!Number.isSafeInteger(n) || n <= 0) return 'none';
  const owner = state.owner.get(n);
  if (owner !== undefined) return owner === row ? 'ok' : 'none';
  if ((state.grants.get(svc) ?? []).some((g) => n >= g.a && n <= g.b)) return 'ok';
  return n <= state.max ? 'none' : 'wait';
}

/** Rows that exist and have no number (made with an empty reserve, or their number went to another row first). */
export function unnumbered(state: NumberState, rows: Iterable<string>): string[] {
  const out: string[] = [];
  for (const row of rows) if (!state.numbers.has(row)) out.push(row);
  return out;
}

/**
 * Whether a row's note holds a number another device took from its reserve and whose `num.assign` has not come yet
 * (Sync brought the note before that device's log): the holder waits for it instead of giving the row a new one.
 */
export function awaitedNumber(state: NumberState, n: unknown): boolean {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || state.owner.has(n)) return false;
  for (const [device, list] of state.grants)
    if (device !== state.holder && list.some((g) => n >= g.a && n <= g.b)) return true;
  return false;
}

/* 
                                                                                                                    
                                                                                                                        
                                                                                                       
 */
export function movedLine(
  state: NumberState,
  row: string,
  n: number,
): { op: 'num.moved'; row: string; was: number; now: number } | null {
  if (!state.service) return null;
  const said = state.moved.get(row);
  const past = state.past.get(row) ?? [];
  const lost = past.filter((x) => state.owner.get(x) !== row);
  const told = said ? (said.now ?? said.was) : lost[lost.length - 1];
  if (told === undefined || told === n) return null;
  return { op: 'num.moved', row, was: told, now: n };
}

/** Where a device that takes over the numbering starts. */
export function handoverFrom(state: NumberState): number {
  return state.max + HANDOVER_GAP;
}

/**
 * The row a number leads to: the row that owns it now, else the row it was given to before (its address stays);
 * `null` — no row ever had it.
 */
export function rowOfNumber(state: NumberState, n: number): string | null {
  const owner = state.owner.get(n);
  if (owner) return owner;
  for (const [row, past] of state.past) if (past.includes(n)) return row;
  return null;
}

/** The text of a number: `DEV-12`. */
export const numberText = (prefix: string, n: number): string => `${prefix}-${n}`;

/*                                                                                            */
export const isPrefix = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Z][A-Z0-9]{0,6}$/.test(value);

/** `DEV-12` → `{ prefix: 'DEV', n: 12 }`; anything else — `null`. */
export function parseNumberText(text: string): { prefix: string; n: number } | null {
  const m = /^([A-Za-z][A-Za-z0-9]{0,6})-(\d{1,9})$/.exec(text.trim());
  if (!m) return null;
  const n = Number(m[2]);
  return Number.isSafeInteger(n) && n > 0 ? { prefix: m[1]!.toUpperCase(), n } : null;
}

/*                                                                                 */
export const NUMBER_KEY = 'buba-number';

/** Issued numbers use the service key; an older schema may itself have stored a number at its property key. */
export const storedRowNumber = (fm: Readonly<Record<string, unknown>>, key: string | null): unknown =>
  fm[NUMBER_KEY] ?? (key ? fm[key] : undefined);

const NUMBER_ALIAS = /^([A-Z][A-Z0-9]{0,6})-(\d{1,9})$/;

/**
 * The keys a number writes into a row: `buba-number` and the alias `DEV-12` beside the others; the alias of the
 * number it had before — under the letters of now or before — leaves. A field without letters writes no alias.
 */
export function numberChanges(
  fm: Readonly<Record<string, unknown>>,
  field: { prefix?: string; prefixPast?: readonly string[] },
  n: number,
): Record<string, unknown> {
  const letters = new Set([field.prefix, ...(field.prefixPast ?? [])].filter((x): x is string => !!x));
  const raw = fm.aliases;
  //                                                                                                         
  const aliases: unknown[] = Array.isArray(raw)
    ? raw
    : raw === undefined || raw === null || raw === ''
      ? []
      : [raw];
  const kept = aliases.filter((a) => {
    const m = typeof a === 'string' ? NUMBER_ALIAS.exec(a) : null;
    return !m || !letters.has(m[1]!);
  });
  const next = field.prefix ? [...kept, numberText(field.prefix, n)] : kept;
  return { [NUMBER_KEY]: n, aliases: next.length ? next : undefined };
}

/** A row's own keys of a number taken out (a copy, a template, a move gets a new number). */
export function withoutNumber(
  fm: Readonly<Record<string, unknown>>,
  field: { prefix?: string; prefixPast?: readonly string[] },
): Record<string, unknown> {
  const out = { ...fm };
  delete out[NUMBER_KEY];
  const letters = new Set([field.prefix, ...(field.prefixPast ?? [])].filter((x): x is string => !!x));
  // One alias may be written as a plain value, not a list.
  if (out.aliases !== undefined && out.aliases !== null) {
    const list: unknown[] = Array.isArray(out.aliases) ? out.aliases : [out.aliases];
    const kept = list.filter((a) => {
      const m = typeof a === 'string' ? NUMBER_ALIAS.exec(a) : null;
      return !m || !letters.has(m[1]!);
    });
    if (kept.length) out.aliases = kept;
    else delete out.aliases;
  }
  return out;
}
