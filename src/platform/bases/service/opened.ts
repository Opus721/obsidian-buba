//                                                                                                                 
// bound to the base's id, not to its file: `agents: true` in `base.json` opens a base only when the person's act of
// opening is recorded for that very id outside the base's folder — here, one small file per base in
// `__buba-data/agents-open/`. A copy of a base's folder (Buba 1.5.0's «Duplicate» keeps `agents` in the copy's
// `base.json` under a new id; a folder copied by hand) does not carry the record, so the copy stays closed until a
// person opens it. The record is the vault's, so Sync carries it: opened on the computer, the phone sends the base too.
// One file per base: two devices opening two bases at once never write one file.
//
// A record is `{"v":1,"base":"<id>","on":true|false,"at":"<time>","dev":"<device>"}`. Turned off, the record stays
// with `on: false` — the trace that the id was opened once, so a device that sent nothing still tells the service to
// drop it. A record this build does not read (another version, damaged, a read that failed) is never written over
//                                                                                                                    
// goes into or out of the base, nothing of it is sent and it is not closed at the service — only a record read
// `on: false` closes. The record's `at` goes with the base, so the service keeps the latest word of open and closed.
import { isLogTime } from '../../../core/bases/log/line.ts';
import { JOURNAL_DIR } from '../../../core/storage/types.ts';

/** The folder of the records. */
export const OPEN_DIR = `${JOURNAL_DIR}/agents-open`;
/** The largest record read; a bigger file is not one. */
const RECORD_MAX = 4096;
/** A base id as a file name: letters and digits only (`ids.ts`), never a path. */
const BASE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const openRecordPath = (baseId: string): string => `${OPEN_DIR}/${baseId}.json`;

/**
 * What a record says: opened or closed, and when (`at`: a time in the log's form, `null` — none that reads); `unknown`
 * — a file this build does not read.
 */
export type OpenRead = { on: boolean; at: string | null } | 'unknown';

export function readOpenRecord(text: string, baseId: string): OpenRead {
  const record = parseOpenRecord(text, baseId);
  return record ? { on: record.on, at: isLogTime(record.at) ? record.at : null } : 'unknown';
}

function parseOpenRecord(text: string, baseId: string): (Record<string, unknown> & { on: boolean }) | null {
  if (text.length > RECORD_MAX) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;
  const r = json as Record<string, unknown>;
  if (r.v !== 1 || r.base !== baseId || typeof r.on !== 'boolean') return null;
  return { ...r, on: r.on };
}

export function openRecordText(baseId: string, on: boolean, at: string, dev: string): string {
  if (!BASE_ID.test(baseId)) throw new RangeError('base id is of the wrong shape');
  return `${JSON.stringify({ v: 1, base: baseId, on, at, dev })}\n`;
}

/** The vault's files as the records are read and written: `app.vault.adapter`, or a map in tests. */
export interface OpenFiles {
  /** Paths of the files in `OPEN_DIR`; none when there is no folder. */
  list(): Promise<string[]>;
  /** A file's text; `null` — none. */
  read(path: string): Promise<string | null>;
  /** Writes a file whole, making the folder. */
  write(path: string, text: string): Promise<void>;
}

/** Whole original control record for feature negotiation. This is evidence to validate, never a grant by itself. */
export async function readOpenPolicyRecord(
  files: OpenFiles,
  baseId: string,
): Promise<Record<string, unknown> | null> {
  if (!BASE_ID.test(baseId)) return null;
  const text = await files.read(openRecordPath(baseId));
  return text === null ? null : parseOpenRecord(text, baseId);
}

/**
 * Every record of the vault, as said: base id → opened or closed and when; `unknown` — a record this build does not
 * read, or one whose read failed. A base with no record is not in the map.
 */
export async function readOpenWords(files: OpenFiles): Promise<Map<string, OpenRead>> {
  const out = new Map<string, OpenRead>();
  for (const path of await files.list()) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (!name.endsWith('.json')) continue;
    const baseId = name.slice(0, -'.json'.length);
    if (!BASE_ID.test(baseId)) continue;
    let text: string | null;
    try {
      text = await files.read(path);
    } catch {
      out.set(baseId, 'unknown');
      continue;
    }
    if (text === null) continue;
    out.set(baseId, readOpenRecord(text, baseId));
  }
  return out;
}

/** Every record of the vault: base id → opened or not; `newer` — the ids whose record this build does not read. */
export async function readOpenRecords(
  files: OpenFiles,
): Promise<{ opened: Map<string, boolean>; newer: Set<string> }> {
  const opened = new Map<string, boolean>();
  const newer = new Set<string>();
  for (const [baseId, read] of await readOpenWords(files))
    if (read === 'unknown') newer.add(baseId);
    else opened.set(baseId, read.on);
  return { opened, newer };
}

/** Base id → opened or not. A record this build does not read is left out: the base is not open (nor said closed). */
export async function readOpened(files: OpenFiles): Promise<Map<string, boolean>> {
  return (await readOpenRecords(files)).opened;
}

/** A record of a newer Buba stands in the way: the switch is not changed here. */
export class OpenRecordNewer extends Error {
  constructor(path: string) {
    super(`${path} is written by a newer Buba`);
  }
}

/** Records a person's act on the switch; a file this build does not read is not written over. */
export async function writeOpened(
  files: OpenFiles,
  baseId: string,
  on: boolean,
  at: string,
  dev: string,
): Promise<void> {
  if (!BASE_ID.test(baseId)) throw new RangeError('base id is of the wrong shape');
  const path = openRecordPath(baseId);
  const had = await files.read(path);
  const previous = had === null ? null : parseOpenRecord(had, baseId);
  if (had !== null && previous === null) throw new OpenRecordNewer(path);
  if (!isLogTime(at)) throw new RangeError('switch time is of the wrong shape');
  const nextAt =
    isLogTime(previous?.at) && previous.at >= at ? new Date(Date.parse(previous.at) + 1).toISOString() : at;
  if (!isLogTime(nextAt)) throw new RangeError('switch time is out of range');
  const text = JSON.stringify({ ...previous, v: 1, base: baseId, on, at: nextAt, dev }) + '\n';
  if (text.length > RECORD_MAX) throw new RangeError('switch record is too large');
  await files.write(path, text);
}

/** The vault's adapter as `OpenFiles`: `__buba-data` is Buba's folder, written past the vault's index as its logs. */
export function adapterOpenFiles(adapter: {
  exists(path: string): Promise<boolean>;
  list(path: string): Promise<{ files: string[] }>;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  mkdir(path: string): Promise<void>;
}): OpenFiles {
  return {
    async list() {
      if (!(await adapter.exists(OPEN_DIR))) return [];
      return (await adapter.list(OPEN_DIR)).files;
    },
    async read(path) {
      if (!(await adapter.exists(path))) return null;
      return adapter.read(path);
    },
    async write(path, text) {
      if (!(await adapter.exists(JOURNAL_DIR))) await adapter.mkdir(JOURNAL_DIR);
      if (!(await adapter.exists(OPEN_DIR))) await adapter.mkdir(OPEN_DIR);
      await adapter.write(path, text);
    },
  };
}
