// Agent work log of a file: free-text notes on what an agent did to it besides generating it (fitting,
// retouching with a local tool, a crop, an upscale run by hand), so that the next agent sees the file's
// history. A note is a `work.add` journal line in the file's path record, like a comment: notes pile up in
// time order, travel with the file on a move and merge as a union; `work.remove` is a tombstone by id. A note
// is external input (an agent writes it, sync brings it), so it is checked like the passport's text fields:
// trimmed text within a limit, no control or direction characters. No `obsidian` import.
import { hasControl } from './passport.ts';

/** Note text: a few paragraphs, the way an agent reports a step. */
export const WORK_TEXT_MAX = 4000;
/** Who did it: an agent's or a person's name. */
export const WORK_BY_MAX = 100;
/** Note id: Buba's own ids are short; an inbox id is a hash. */
export const WORK_ID_MAX = 100;

/** A note as written by an agent: what was done, and optionally by whom. */
export interface WorkInput {
  text: string;
  by?: string;
}

/** A note in the index: the line's time and device come with it. */
export interface WorkNote extends WorkInput {
  id: string;
  /** ISO 8601 UTC, the line's time. */
  at: string;
  /** Id of the device where the note was added. */
  device: string;
}

export type WorkReading = { ok: true; note: WorkInput } | { ok: false; field: string; reason: string };

/**
 * An agent's note, forgiving about form (trims both fields, empty `by` means none) and never about content.
 * The same rules read a journal line, so a line Buba wrote always reads back.
 */
export function readWorkInput(raw: unknown): WorkReading {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return { ok: false, field: 'work', reason: 'must be an object' };
  const { text, by } = raw as Record<string, unknown>;
  if (typeof text !== 'string') return { ok: false, field: 'text', reason: 'must be text' };
  const body = text.trim();
  const fault = check(body, WORK_TEXT_MAX);
  if (fault) return { ok: false, field: 'text', reason: fault };
  if (by === undefined || by === null || (typeof by === 'string' && BLANK.test(by)))
    return { ok: true, note: { text: body } };
  if (typeof by !== 'string') return { ok: false, field: 'by', reason: 'must be text' };
  const who = by.trim();
  const byFault = /[\t\n\r\u2028\u2029]/.test(who) ? 'must be one line' : check(who, WORK_BY_MAX);
  if (byFault) return { ok: false, field: 'by', reason: byFault };
  return { ok: true, note: { text: body, by: who } };
}

/**
 * Only spaces and invisible characters: soft hyphen, combining grapheme joiner, Hangul fillers, zero-width
 * spaces and joiners, word joiner and invisible operators, BOM. Nothing to read.
 */
const BLANK = /^(?:[\s\u00ad\u115f\u1160\u200b-\u200d\u2060-\u2064\u3164\ufeff\uffa0]|\u034f)*$/;

function check(value: string, max: number): string | null {
  if (BLANK.test(value)) return 'is empty';
  if (value.length > max) return `is longer than ${max} characters`;
  if (hasControl(value)) return 'has control or direction characters';
  return null;
}

/** Strict reading of a `work.add` line's note fields: exactly what `readWorkInput` would write. */
export function readWorkLine(text: unknown, by: unknown): WorkInput | null {
  if (typeof text !== 'string' || (by !== undefined && typeof by !== 'string')) return null;
  const reading = readWorkInput(by === undefined ? { text } : { text, by });
  if (!reading.ok || reading.note.text !== text || reading.note.by !== by) return null;
  return reading.note;
}

/** A note id in a line: text without control characters within `WORK_ID_MAX`. */
export function isWorkId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value !== '' &&
    value.length <= WORK_ID_MAX &&
    !hasControl(value) &&
    !/[\s]/.test(value)
  );
}

/** A `work.add` line into a record's notes: the first line with an id wins, as for comments. */
export function foldWork(
  notes: Map<string, WorkNote>,
  line: { id: string; text: string; by?: string; at: string; dev: string },
): void {
  if (notes.has(line.id)) return;
  const { id, text, by, at, dev } = line;
  notes.set(id, by === undefined ? { id, text, at, device: dev } : { id, text, by, at, device: dev });
}

/** Notes oldest first: by time, then id, by character codes, the same on any device. */
export function workOrder(a: WorkNote, b: WorkNote): number {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Id of a note from an inbox request: every synced device takes the same request, so the id comes from the
 * request itself and the copies fold into one note. A second request with the same file name, file and text is
 * the same note, so the guide asks for a new file name per request. FNV-1a from two seeds (2 × 32 bits) over the request name, file and note.
 */
export function inboxWorkId(request: string, path: string, note: WorkInput): string {
  const source = JSON.stringify([request, path, note.text, note.by ?? null]);
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x01000193) >>> 0;
  }
  return `in-${a.toString(36)}${b.toString(36)}`;
}
