//                                                                                                                 
// line, in `__buba-data/bases/<baseId>/log/<device>-<YYYY-MM>-<NNN>.jsonl`; one device writes a file and only appends.
// The parser neither repairs nor drops a line it does not know: a newer schema or action is «unknown», kept on disk and
// skipped; a line of the wrong shape is «broken», skipped and counted. No `obsidian` import.
import { isDeviceId } from '../../storage/types.ts';
import { textHash } from '../ids.ts';
import { readGitHubStatusProof, type GitHubStatusLogLine } from '../../link/github-proof.ts';
import { stableJson } from '../../link/canonical.ts';
import { LINE_MAX, isLineOid, isVia, isLogTime, isLogValue, type Via, type LogValue } from './value.ts';
export {
  LINE_MAX,
  VIAS,
  isLineOid,
  isVia,
  isLogTime,
  isLogValue,
  isStatusEventShape,
  type Via,
  type LogValue,
  type ClippedValue,
} from './value.ts';

/** Schema of a log line (`v`); a line with a higher number is never deleted, only skipped. */
export const LOG_SCHEMA = 1;
/** The longest text of a value kept whole in a line; a longer one keeps its start, length and hash. */
export const VALUE_TEXT_MAX = 2000;
/** What a clipped value keeps of its text. */
export const CLIP_HEAD = 200;
/** The field a title change names: no field id is it (ids are letters and digits). */
export const TITLE_FIELD = '@title';

/* 
                                                                                                                    
                                                                                                                 
                                                                                                                 
                                                                                                                 
                                                                                                                      
                                                                                                                 
                                                                       
 */
export const SKIP_WHYS = [
  'changed',
  'text-changed',
  'text-anchor',
  'field',
  'value',
  'too-large',
  'invalid',
  'forbidden',
  'not-author',
  'gone',
  'closed',
  'locked',
] as const;
export type SkipWhy = (typeof SKIP_WHYS)[number];

/*                                                                                             */
export interface LinearHistorySource {
  kind: 'linear';
  id: string;
  workspace: string;
  originalAt: string;
  actorId?: string;
  sourceHash: string;
  [key: string]: unknown;
}

export type LogAction =
  | {
      op: 'row.new';
      row: string;
      by?: string;
      via: Via;
      /*                                                                                                    */
      oid?: string;
    }
  | {
      op: 'row.set';
      row: string;
      /** Field id; `TITLE_FIELD` for the title. */
      f: string;
      was: LogValue;
      now: LogValue;
      by?: string;
      via: Via;
      /** Historical Linear provenance; ordinary writes do not acquire this source. */
      source?: LinearHistorySource;
      /** The agent operation's own number, when it had one (a repeat of it changes nothing). */
      oid?: string;
    }
  | { op: 'row.text'; row: string; hash: string; by?: string; via: Via; oid?: string }
  | { op: 'row.del'; row: string; by?: string; via: Via; to?: string; oid?: string }
  | { op: 'row.back'; row: string; by?: string; via: Via; oid?: string }
  | { op: 'row.repair'; row: string; f: string; bad: LogValue; now: LogValue }
  | { op: 'num.hold'; from: number }
  | { op: 'num.want' }
  | { op: 'num.grant'; to: string; a: number; b: number }
  | { op: 'num.assign'; row: string; n: number }
  /* 
                                                                                                                  
                                                                                                                    
                                                                                                                    
   */
  | { op: 'num.moved'; row: string; was: number; now?: number }
  /*                                                                                                                 */
  | { op: 'svc.on'; svc: string }
  /** The base is closed to the service again. */
  | { op: 'svc.off' }
  /**
   * An agent's operation `oid` on row `row`, or its field `f` (`TITLE_FIELD` for the title), was not applied: `why` —
   * one of `SKIP_WHYS`, or a newer build's word. What the owner set stays; the agent sees the refusal.
   */
  | { op: 'op.skip'; oid: string; row: string; f?: string; why: string };

export type LogOp = LogAction['op'];

/** Line head: schema, time (hybrid clock, `toISOString`), device. */
export interface LogHead {
  v: number;
  at: string;
  dev: string;
}

export type LogLine = (LogAction & LogHead) | GitHubStatusLogLine;
export type { GitHubStatusLogLine } from '../../link/github-proof.ts';

export type ParsedLogLine = { kind: 'line'; line: LogLine } | { kind: 'unknown' } | { kind: 'broken' };

const isId = isLineOid;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/**
 * A frontmatter value as the log keeps it: `undefined` and empty become `null`; an object (not a frontmatter value
 * Bases writes) and a value whose JSON is longer than `VALUE_TEXT_MAX` become a clipped value with its JSON's start,
 * length and hash, so a line stays within `LINE_MAX` and a long text is not copied into every line about it.
 */
export function logValue(v: unknown): LogValue {
  if (v === undefined || v === null || v === '') return null;
  if (Array.isArray(v) && v.length === 0) return null;
  const plain = typeof v !== 'object' || (Array.isArray(v) && isLogValue(v));
  const text = typeof v === 'string' ? v : (JSON.stringify(v) ?? '');
  if (plain && text.length <= VALUE_TEXT_MAX) {
    if (typeof v === 'number' && !Number.isFinite(v)) return String(v);
    return v as LogValue;
  }
  return { cut: text.slice(0, CLIP_HEAD), len: text.length, hash: textHash(text) };
}

/** Whether two log values say the same (a clipped value equals the value it was clipped from). */
export function sameLogValue(a: LogValue, b: LogValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The action of a parsed object, `false` for a known action of the wrong shape, `null` for an unknown one. */
function action(raw: Record<string, unknown>): LogAction | false | null {
  const by = raw.by;
  const who = by === undefined ? {} : isId(by) ? { by } : null;
  // The agent operation's number, last of the keys of the line (`logLineText` keeps the order the parser gives).
  const op = raw.oid === undefined ? {} : isId(raw.oid) ? { oid: raw.oid } : null;
  switch (raw.op) {
    case 'row.new':
      if (!isId(raw.row) || !isVia(raw.via) || !who || !op) return false;
      return { op: 'row.new', row: raw.row, ...who, via: raw.via, ...op };
    case 'row.set': {
      if (!isId(raw.row) || !isId(raw.f) || !isVia(raw.via) || !who || !op) return false;
      if (!('was' in raw) || !('now' in raw) || !isLogValue(raw.was) || !isLogValue(raw.now)) return false;
      return {
        op: 'row.set',
        row: raw.row,
        f: raw.f,
        was: raw.was,
        now: raw.now,
        ...who,
        via: raw.via,
        ...op,
        ...(raw.source === undefined ? {} : { source: raw.source as LinearHistorySource }),
      };
    }
    case 'row.text':
      if (!isId(raw.row) || !isId(raw.hash) || !isVia(raw.via) || !who || !op) return false;
      return { op: 'row.text', row: raw.row, hash: raw.hash, ...who, via: raw.via, ...op };
    case 'row.del': {
      if (!isId(raw.row) || !isVia(raw.via) || !who || !op) return false;
      if (raw.to !== undefined && !isId(raw.to)) return false;
      const to = raw.to === undefined ? {} : { to: raw.to };
      return { op: 'row.del', row: raw.row, ...who, via: raw.via, ...to, ...op };
    }
    case 'row.back':
      if (!isId(raw.row) || !isVia(raw.via) || !who || !op) return false;
      return { op: 'row.back', row: raw.row, ...who, via: raw.via, ...op };
    case 'row.repair':
      if (!isId(raw.row) || !isId(raw.f) || !isLogValue(raw.bad) || !isLogValue(raw.now)) return false;
      return { op: 'row.repair', row: raw.row, f: raw.f, bad: raw.bad, now: raw.now };
    case 'num.hold':
      return isCount(raw.from) && { op: 'num.hold', from: raw.from };
    case 'num.want':
      return { op: 'num.want' };
    case 'num.grant':
      if (!isDeviceId(raw.to) || !isCount(raw.a) || !isCount(raw.b) || raw.b < raw.a) return false;
      return { op: 'num.grant', to: raw.to, a: raw.a, b: raw.b };
    case 'num.assign':
      return isId(raw.row) && isCount(raw.n) && { op: 'num.assign', row: raw.row, n: raw.n };
    case 'num.moved':
      if (!isId(raw.row) || !isCount(raw.was) || (raw.now !== undefined && !isCount(raw.now))) return false;
      return {
        op: 'num.moved',
        row: raw.row,
        was: raw.was,
        ...(raw.now === undefined ? {} : { now: raw.now }),
      };
    case 'svc.on':
      return isDeviceId(raw.svc) && { op: 'svc.on', svc: raw.svc };
    case 'svc.off':
      return { op: 'svc.off' };
    case 'op.skip': {
      if (!isId(raw.oid) || !isId(raw.row) || !isId(raw.why)) return false;
      if (raw.f !== undefined && !isId(raw.f)) return false;
      const f = raw.f === undefined ? {} : { f: raw.f };
      return { op: 'op.skip', oid: raw.oid, row: raw.row, ...f, why: raw.why };
    }
    default:
      return typeof raw.op === 'string' ? null : false;
  }
}

/**
 * One line of a log file. `unknown` — a newer schema or action, or a value a newer build may give a known key (a
 * `via` this build does not know): kept, skipped. `broken` — not JSON, a head missing, a known action of the wrong
 * shape, a cut-off last line.
 */
export function parseLogLine(text: string): ParsedLogLine {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'broken' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { kind: 'broken' };
  const r = raw as Record<string, unknown>;
  if (typeof r.v !== 'number' || !Number.isInteger(r.v) || r.v < 1) return { kind: 'broken' };
  if (r.v > 2) return { kind: 'unknown' };
  if (r.v === 2) return parseGitHubLogLine(r, text);
  // Never discard a proof or reinterpret a versioned extension as ordinary v1.
  if (Object.hasOwn(r, 'githubProof')) return { kind: 'unknown' };
  if (r.via === 'linear' && r.op !== 'row.set') return { kind: 'unknown' };
  if (r.via === 'linear' && !Object.hasOwn(r, 'source')) return { kind: 'broken' };
  if (r.source !== undefined) {
    if (r.op !== 'row.set' || r.via !== 'linear') return { kind: 'unknown' };
    if (r.source && typeof r.source === 'object' && 'kind' in r.source && r.source.kind !== 'linear')
      return { kind: 'unknown' };
    if (!isLinearSource(r.source)) return { kind: 'broken' };
  }
  if (!isLogTime(r.at) || !isDeviceId(r.dev)) return { kind: 'broken' };
  // A `via` of a newer build on a known action: its line is the newer build's, not damage.
  if (typeof r.via === 'string' && !isVia(r.via) && r.via !== '') return { kind: 'unknown' };
  const act = action(r);
  if (act === null) return { kind: 'unknown' };
  if (act === false) return { kind: 'broken' };
  return { kind: 'line', line: { v: r.v, at: r.at, dev: r.dev, ...act } };
}

function isLinearSource(value: unknown): value is LinearHistorySource {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const source = value as Record<string, unknown>;
  const sourceId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(id);
  return (
    source.kind === 'linear' &&
    sourceId(source.id) &&
    sourceId(source.workspace) &&
    isLogTime(source.originalAt) &&
    (source.actorId === undefined || sourceId(source.actorId)) &&
    typeof source.sourceHash === 'string' &&
    /^[0-9a-f]{64}$/.test(source.sourceHash)
  );
}

/** Shape and exact binding only. The historical verifier alone establishes trust in the embedded proof. */
function parseGitHubLogLine(raw: Record<string, unknown>, text: string): ParsedLogLine {
  if (raw.op !== 'row.set' || !Object.hasOwn(raw, 'githubProof')) return { kind: 'unknown' };
  const read = readGitHubStatusProof(raw.githubProof);
  if (read.kind !== 'proof') return { kind: read.kind };
  const proof = read.proof;
  if (
    !Object.hasOwn(raw, 'was') ||
    !Object.hasOwn(raw, 'now') ||
    !isLogValue(raw.was) ||
    !isLogValue(raw.now) ||
    new TextEncoder().encode(text).length > LINE_MAX ||
    !isLogTime(raw.at) ||
    !isDeviceId(raw.dev) ||
    raw.via !== 'svc' ||
    (raw.by !== undefined && !isId(raw.by)) ||
    raw.oid !== proof.payload.oid ||
    raw.row !== proof.payload.row ||
    raw.f !== proof.payload.field ||
    stableJson(raw.was) !== stableJson(proof.payload.was) ||
    stableJson(raw.now) !== stableJson(proof.payload.now)
  )
    return { kind: 'broken' };
  // Unknown row extensions cannot be silently removed from a signed/versioned history entry.
  const known = new Set([
    'v',
    'at',
    'dev',
    'op',
    'row',
    'f',
    'was',
    'now',
    'by',
    'via',
    'oid',
    'githubProof',
  ]);
  if (Object.keys(raw).some((key) => !known.has(key))) return { kind: 'unknown' };
  const line: GitHubStatusLogLine = {
    v: 2,
    at: raw.at,
    dev: raw.dev,
    op: 'row.set',
    row: proof.payload.row,
    f: proof.payload.field,
    was: proof.payload.was,
    now: proof.payload.now,
    ...(raw.by === undefined ? {} : { by: raw.by }),
    via: 'svc',
    oid: proof.payload.oid,
    githubProof: proof,
  };
  return { kind: 'line', line };
}

/** The text of a line, without the newline: head first, keys in a fixed order, so equal lines are equal texts. */
export function logLineText(line: LogLine): string {
  const { v, at, dev, ...rest } = line;
  const text = JSON.stringify({ v, at, dev, ...rest });
  if (
    (v !== 1 || 'githubProof' in line || ('via' in line && line.via === 'linear')) &&
    parseLogLine(text).kind !== 'line'
  )
    throw new TypeError('Unsupported or invalid versioned log line');
  return text;
}

/** What a log file holds, line by line: the lines it knows, and how many it skipped. */
export interface ParsedLog {
  lines: LogLine[];
  unknown: number;
  broken: number;
}

/** Every line of a log file's text. Empty lines are no lines; a last line without a newline may be cut off. */
export function parseLog(text: string): ParsedLog {
  const out: ParsedLog = { lines: [], unknown: 0, broken: 0 };
  for (const row of text.split('\n')) {
    if (!row.trim()) continue;
    const parsed = parseLogLine(row);
    if (parsed.kind === 'line') out.lines.push(parsed.line);
    else out[parsed.kind]++;
  }
  return out;
}
