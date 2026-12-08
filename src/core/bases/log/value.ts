// Neutral log primitives shared by versioned history and proof verification. No log/proof runtime dependency.
import { isDeviceId } from '../../storage/types.ts';

/** The longest line written, bytes of its text: a longer value is written clipped (`clipValue`). */
export const LINE_MAX = 8 * 1024;
/** Longest id of a row, a field, a person, an operation: ids are short; this keeps garbage out of memory. */
const ID_MAX = 200;
/* 
                                                                                                                   
                                                                                                                   
                                                                                                                     
                                                                                                                   
                                                        
 */
export const VIAS = ['ui', 'cmd', 'svc', 'file', 'auto', 'revert', 'linear'] as const;
export type Via = (typeof VIAS)[number];

/** A value too long for a line: its start, its length and a hash of the whole (`clipValue`). */
export interface ClippedValue {
  cut: string;
  len: number;
  hash: string;
}

/** A value as the log keeps it: what a frontmatter key holds, `null` for empty, or its clipped form. */
export type LogValue = null | boolean | number | string | readonly LogValue[] | ClippedValue;

const isId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= ID_MAX;

/* 
                                                                                                                      
                                                                        
 */
export const isLineOid = isId;
export const isVia = (v: unknown): v is Via => (VIAS as readonly unknown[]).includes(v);

/** Time exactly in `toISOString()` form, a real date: such strings compare as text on any device. */
export function isLogTime(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const ms = Date.parse(value);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === value;
}

function isClipped(v: unknown): v is ClippedValue {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const c = v as Record<string, unknown>;
  return (
    Object.keys(c).length === 3 &&
    typeof c.cut === 'string' &&
    typeof c.hash === 'string' &&
    typeof c.len === 'number' &&
    Number.isSafeInteger(c.len)
  );
}

/** A value the log can hold: plain JSON a frontmatter key takes, or a clipped value. */
export function isLogValue(v: unknown, depth = 0): v is LogValue {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return depth < 2 && v.every((x) => isLogValue(x, depth + 1));
  return depth === 0 && isClipped(v);
}

/** The known lifecycle/status action and head shape, with no provenance or cryptographic claim. */
export function isStatusEventShape(raw: Readonly<Record<string, unknown>>): boolean {
  if ((raw.v !== 1 && raw.v !== 2) || !isLogTime(raw.at) || !isDeviceId(raw.dev) || !isId(raw.row))
    return false;
  if (raw.op === 'row.repair') return isId(raw.f) && isLogValue(raw.bad) && isLogValue(raw.now);
  if (!isVia(raw.via) || (raw.by !== undefined && !isId(raw.by)) || (raw.oid !== undefined && !isId(raw.oid)))
    return false;
  switch (raw.op) {
    case 'row.set':
      return isId(raw.f) && isLogValue(raw.was) && isLogValue(raw.now);
    case 'row.del':
      return raw.to === undefined || isId(raw.to);
    case 'row.new':
    case 'row.back':
      return true;
    default:
      return false;
  }
}
