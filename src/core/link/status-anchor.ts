//                                                                                   
import { isStatusEventShape, LINE_MAX } from '../bases/log/value.ts';
import { exactCanonicalJson } from './canonical.ts';
import { sha256Hex } from './sign.ts';

export interface KnownStatusAnchor {
  v: 1;
  field: string;
  count: number;
  sha256: string;
}
export type StatusAnchor = KnownStatusAnchor | null;
export interface StatusScope {
  base: string;
  row: string;
  field: string;
}
export type StatusEventClass = { kind: 'own' | 'external' } | { kind: 'unknown'; why: string };
export type StatusEventClassifier = (
  line: Readonly<Record<string, unknown>>,
) => StatusEventClass | Promise<StatusEventClass>;
export const STATUS_ANCHOR_DOMAIN = 'buba-status-anchor-v1';
export const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Wire id's one-line, bounded shape, independent of wire.ts to avoid a wire→proof→wire cycle. */
export function statusId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 200 &&
    !/[/\\]/.test(value) &&
    ![...value].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)
  );
}
export const statusObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Null/absent/other-field/newer/invalid is unknown, never the digest of an empty set. */
export function parseStatusAnchor(value: unknown, field?: string): StatusAnchor {
  if (
    !statusObject(value) ||
    value.v !== 1 ||
    !statusId(value.field) ||
    (field !== undefined && value.field !== field) ||
    typeof value.count !== 'number' ||
    !Number.isSafeInteger(value.count) ||
    value.count < 0 ||
    typeof value.sha256 !== 'string' ||
    !SHA256_HEX.test(value.sha256) ||
    Object.keys(value).some((key) => !['v', 'field', 'count', 'sha256'].includes(key))
  )
    return null;
  return { v: 1, field: value.field, count: value.count, sha256: value.sha256 };
}

const EVENT_KEYS = ['v', 'at', 'dev', 'op', 'row', 'f', 'was', 'now', 'bad', 'by', 'via', 'oid'] as const;
const ROW_EVENTS = ['row.new', 'row.del', 'row.back'];
const FIELD_EVENTS = ['row.set', 'row.repair'];
const OTHER_EVENTS = [
  'row.text',
  'num.hold',
  'num.want',
  'num.grant',
  'num.assign',
  'num.moved',
  'svc.on',
  'svc.off',
  'op.skip',
];

/** Known-key projection only. Unknown event keys never affect the contract's event identity. */
export function statusEventProjection(line: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const projection: Record<string, unknown> = {};
  for (const key of EVENT_KEYS) if (Object.hasOwn(line, key)) projection[key] = line[key];
  return projection;
}

export async function statusEventHash(line: Readonly<Record<string, unknown>>): Promise<string | null> {
  const text = exactCanonicalJson(statusEventProjection(line), LINE_MAX);
  return text === null ? null : sha256Hex(text);
}

export type StatusAnchorResult = { anchor: KnownStatusAnchor; why?: never } | { anchor: null; why: string };
/**
 * Caller supplies the complete history of this base and a settled observation/history generation. A future
 * parser must preserve v2 proof-bearing rows; passing the old parser's silently reduced array is not complete.
 * Classification is an explicit crypto port: a proof label alone can never remove an event. No cache is global.
 */
export async function computeStatusAnchor(
  input: StatusScope & {
    lines: readonly unknown[];
    complete: boolean;
    settled: boolean;
    classify: StatusEventClassifier;
  },
): Promise<StatusAnchorResult> {
  const { base, row, field, classify, complete, settled } = input;
  if (!statusId(base) || !statusId(row) || !statusId(field)) return { anchor: null, why: 'status-scope' };
  if (!complete) return { anchor: null, why: 'status-history-incomplete' };
  if (!settled) return { anchor: null, why: 'status-history-pending' };
  // Capture all relevant records before the first async boundary, including records not yet classified.
  const captured: { line: Record<string, unknown>; canonical: string; ownCandidate: boolean }[] = [];
  const hashes = new Set<string>();
  for (const raw of input.lines) {
    if (!statusObject(raw) || typeof raw.op !== 'string')
      return { anchor: null, why: 'status-history-invalid' };
    // Known unrelated events and a clearly scoped other row cannot hide a change to this row.
    if (typeof raw.row === 'string' && raw.row !== row) continue;
    if (raw.v !== 1 && !(raw.v === 2 && raw.op === 'row.set'))
      return { anchor: null, why: 'status-event-version' };
    if (OTHER_EVENTS.includes(raw.op)) continue;
    if (!ROW_EVENTS.includes(raw.op) && !FIELD_EVENTS.includes(raw.op))
      return { anchor: null, why: 'status-event-unknown' };
    if (raw.row !== row) return { anchor: null, why: 'status-event-scope' };
    if (FIELD_EVENTS.includes(raw.op) && raw.f !== field) {
      if (typeof raw.f !== 'string') return { anchor: null, why: 'status-event-field' };
      continue;
    }
    const whole = exactCanonicalJson(raw, LINE_MAX);
    if (whole === null) return { anchor: null, why: 'status-event-size-or-value' };
    const line = JSON.parse(whole) as Record<string, unknown>;
    const projection = statusEventProjection(line);
    const canonical = exactCanonicalJson(projection, LINE_MAX);
    if (canonical === null) return { anchor: null, why: 'status-event-size-or-value' };
    // Neutral owning-schema predicates: no dependency on the higher-level versioned/proof parser.
    if (!isStatusEventShape(line)) return { anchor: null, why: 'status-event-shape' };
    captured.push({
      line,
      canonical,
      ownCandidate:
        line.v === 2 && line.op === 'row.set' && line.via === 'svc' && Object.hasOwn(line, 'githubProof'),
    });
  }
  for (const { line, canonical, ownCandidate } of captured) {
    const classification = await classify(line);
    if (classification.kind === 'unknown') return { anchor: null, why: classification.why };
    if (classification.kind === 'own') {
      // Even an erroneous classifier may not remove manual/repair/lifecycle events from the anchor.
      if (ownCandidate) continue;
    }
    hashes.add(await sha256Hex(canonical));
  }
  const sha256 = await sha256Hex(
    [STATUS_ANCHOR_DOMAIN, base, row, field, [...hashes].sort().join('\n')].join('\n'),
  );
  return { anchor: { v: 1, field, count: hashes.size, sha256 } };
}

/** Exact known equality only; two unknown anchors do not establish a safe comparison. */
export function sameStatusAnchor(a: unknown, b: unknown, field?: string): boolean {
  const left = parseStatusAnchor(a, field);
  const right = parseStatusAnchor(b, field);
  return (
    !!left &&
    !!right &&
    left.field === right.field &&
    left.count === right.count &&
    left.sha256 === right.sha256
  );
}
