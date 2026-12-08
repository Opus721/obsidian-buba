//                                                                                                                         
// A part holds at most `PART_MAX` bytes: Sync keeps a version of a file per change and counts the versions towards the
// vault's space, so a log is many small files that each stop growing, not one file that grows for a month. Which part
// the next lines go to is decided here; the platform only appends. No `obsidian` import.
import { isDeviceId } from '../../storage/types.ts';
import { basePaths, BASES_DIR } from '../paths.ts';

/** Folder of a base's log, inside the base's folder: deleting the base takes its log too. */
export const LOG_DIR = 'log';
/** Largest part, bytes of text. A part is never written past it, unless one line alone is longer (never: `LINE_MAX`). */
export const PART_MAX = 64 * 1024;
/** Largest part number: three digits. A device that wrote 999 parts in a month goes on in part 999. */
export const PART_LAST = 999;

export const logDir = (baseId: string, root: string = BASES_DIR): string =>
  `${basePaths(baseId, root).dir}/${LOG_DIR}`;

export interface PartName {
  device: string;
  /** `YYYY-MM`, UTC. */
  month: string;
  /** 1…`PART_LAST`. */
  n: number;
}

/** The month of a time, UTC: `YYYY-MM`. */
export const logMonth = (time: number | Date): string => new Date(time).toISOString().slice(0, 7);

/** File name of a part. A malformed device id throws: it goes into a path. */
export function partName(part: PartName): string {
  if (!isDeviceId(part.device))
    throw new RangeError(`Device id must be 8 characters [a-z0-9], not ${String(part.device)}`);
  if (!/^\d{4}-\d{2}$/.test(part.month)) throw new RangeError(`Month must be YYYY-MM, not ${part.month}`);
  if (!Number.isInteger(part.n) || part.n < 1 || part.n > PART_LAST) throw new RangeError(`Part ${part.n}`);
  return `${part.device}-${part.month}-${String(part.n).padStart(3, '0')}.jsonl`;
}

/** The part a file name is, or `null` for any other file in the log folder (left alone, never read). */
export function parsePartName(name: string): PartName | null {
  const m = /^([a-z0-9]{8})-(\d{4}-(?:0[1-9]|1[0-2]))-(\d{3})\.jsonl$/.exec(name);
  if (!m) return null;
  const n = Number(m[3]);
  if (n < 1) return null;
  return { device: m[1]!, month: m[2]!, n };
}

/** Parts in the order they were written: by month, then number; devices by id. */
export function comparePartNames(a: PartName, b: PartName): number {
  return a.month.localeCompare(b.month) || a.n - b.n || a.device.localeCompare(b.device);
}

/** One of this device's parts with its size now. */
export interface OwnPart {
  name: PartName;
  size: number;
}

/**
 * Where `bytes` more bytes of lines go: the device's last part of the month while they fit in it, else the next
 * number. `parts` — this device's parts of any months (others are ignored). An empty last part always takes them.
 */
export function partFor(parts: readonly OwnPart[], device: string, month: string, bytes: number): PartName {
  const mine = parts
    .filter((p) => p.name.device === device && p.name.month === month)
    .sort((a, b) => a.name.n - b.name.n);
  const last = mine.at(-1);
  if (!last) return { device, month, n: 1 };
  if (last.size === 0 || last.size + bytes <= PART_MAX || last.name.n >= PART_LAST) return last.name;
  return { device, month, n: last.name.n + 1 };
}

/**
 * Lines (each with its newline) cut into runs that each fit one part: `room` — what the current part still takes.
 * The first run goes to the current part (it is empty when the part has no room), each next one to a new part. A
 * line is never cut.
 */
export function splitForParts(lines: readonly string[], room: number): string[][] {
  const runs: string[][] = [[]];
  let left = room;
  for (const line of lines) {
    const size = utf8Length(line);
    // A full run, or a current part with no room for even the first line: the line starts a new part.
    if (size > left && (runs.at(-1)!.length > 0 || left < PART_MAX)) {
      runs.push([line]);
      left = PART_MAX - size;
    } else {
      runs.at(-1)!.push(line);
      left -= size;
    }
  }
  return runs;
}

/** Bytes of a text in UTF-8, as the file on disk counts them. */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}
