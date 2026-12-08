import { newNonce, sha256Hex } from '../link/sign.ts';
import { isDeviceId, JOURNAL_DIR } from '../storage/types.ts';
import { locate } from './paths.ts';

export const AGENT_BACKUP_DIR = JOURNAL_DIR + '/agent-backup';
export const AGENT_TEXT_KIND = 'row-text';
export const MAX_TEXT_LINKS = 32;
const VERSION = 1;
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[a-f0-9]{32}$/;
const encoder = new TextEncoder();

export interface AgentTextBefore {
  path: string;
  oid: string;
  before: string;
  /** Intended final body for the preimage of a physical write, used to guard Restore. */
  targetBodyHash?: string;
}

export interface AgentTextRef {
  path: string;
  oid: string;
  blob: string;
  sha256: string;
  bytes: number;
  targetBodyHash?: string;
}

export interface AgentManifest {
  version: 1;
  kind: typeof AGENT_TEXT_KIND;
  build: string;
  label: string;
  made: string;
  kept: AgentTextRef[];
}

type TextSplice = { start: number; deleteCount: number; insert: string };
type TextDigest = { sha256: string; bytes: number };
export type TextBlob = { version: 1 } & TextDigest &
  ({ text: string } | { base: string; splice: TextSplice });

export const agentBackupId = newNonce;
export const agentDevice = isDeviceId;
export const agentId = (id: unknown): id is string => typeof id === 'string' && ID.test(id);
export const utf8Size = (text: string): number => encoder.encode(text).byteLength;
const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const object = (raw: unknown): raw is Record<string, unknown> =>
  !!raw && typeof raw === 'object' && !Array.isArray(raw);
// eslint-disable-next-line no-control-regex -- reject control characters in persisted vault paths
const unsafePathChars = /[\\:\x00-\x1f]/;

export function agentTextPath(path: string): boolean {
  const row = locate(path);
  return (
    row?.kind === 'row' &&
    !!row.rowId &&
    !unsafePathChars.test(path) &&
    path.split('/').every((part) => !part.startsWith('.'))
  );
}

export function agentManifest(
  meta: Pick<AgentManifest, 'build' | 'label' | 'made'>,
  kept: AgentTextRef[],
): AgentManifest {
  return {
    version: VERSION,
    kind: AGENT_TEXT_KIND,
    build: meta.build,
    label: meta.label,
    made: meta.made,
    kept,
  };
}

export function parseAgentManifest(raw: unknown): AgentManifest | null {
  if (
    !object(raw) ||
    raw.version !== VERSION ||
    raw.kind !== AGENT_TEXT_KIND ||
    typeof raw.build !== 'string' ||
    typeof raw.label !== 'string' ||
    typeof raw.made !== 'string' ||
    !Number.isFinite(Date.parse(raw.made)) ||
    !Array.isArray(raw.kept) ||
    !raw.kept.length
  )
    return null;
  const restore = new Set<string>();
  const pairs = new Map<string, Set<string>>();
  for (const entry of raw.kept) {
    if (
      !object(entry) ||
      typeof entry.path !== 'string' ||
      !agentTextPath(entry.path) ||
      typeof entry.oid !== 'string' ||
      !entry.oid ||
      !agentId(entry.blob) ||
      typeof entry.sha256 !== 'string' ||
      !HASH.test(entry.sha256) ||
      !count(entry.bytes)
    )
      return null;
    const known = pairs.get(entry.path) ?? new Set<string>();
    if (known.has(entry.oid)) return null;
    known.add(entry.oid);
    pairs.set(entry.path, known);
    if (entry.targetBodyHash === undefined) continue;
    if (
      typeof entry.targetBodyHash !== 'string' ||
      !HASH.test(entry.targetBodyHash) ||
      restore.has(entry.path)
    )
      return null;
    restore.add(entry.path);
  }
  return raw as unknown as AgentManifest;
}

export function parseTextBlob(raw: unknown): TextBlob | null {
  if (
    !object(raw) ||
    raw.version !== VERSION ||
    typeof raw.sha256 !== 'string' ||
    !HASH.test(raw.sha256) ||
    !count(raw.bytes)
  )
    return null;
  if (typeof raw.text === 'string' && !('base' in raw) && !('splice' in raw)) return raw as TextBlob;
  const s = raw.splice;
  if (
    'text' in raw ||
    !agentId(raw.base) ||
    !object(s) ||
    !count(s.start) ||
    !count(s.deleteCount) ||
    typeof s.insert !== 'string'
  )
    return null;
  return raw as TextBlob;
}

export async function textDigest(text: string): Promise<TextDigest> {
  // TextEncoder replaces isolated surrogate code units. A vault UTF-8 file cannot represent those units exactly.
  const bytes = encoder.encode(text);
  if (new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== text)
    throw new Error('Invalid UTF-8 preimage');
  return { sha256: await sha256Hex(bytes), bytes: bytes.byteLength };
}

export async function verifyText(text: string, digest: TextDigest): Promise<boolean> {
  const actual = await textDigest(text);
  return actual.bytes === digest.bytes && actual.sha256 === digest.sha256;
}

/** One exact splice of JavaScript string code units, allowing shared prefix and suffix. */
function splice(before: string, after: string): TextSplice {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start++;
  let end = 0;
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { start, deleteCount: before.length - start - end, insert: after.slice(start, after.length - end) };
}

export function encodeText(
  text: string,
  digest: TextDigest,
  previous?: { id: string; text: string; depth: number },
): string {
  const common = { version: VERSION, ...digest };
  const full = JSON.stringify({ ...common, text });
  if (!previous || previous.depth >= MAX_TEXT_LINKS) return full;
  const delta = JSON.stringify({ ...common, base: previous.id, splice: splice(previous.text, text) });
  return utf8Size(delta) * 2 < utf8Size(full) ? delta : full;
}

export function spliceText(text: string, { start, deleteCount, insert }: TextSplice): string | null {
  if (start > text.length || deleteCount > text.length - start) return null;
  return text.slice(0, start) + insert + text.slice(start + deleteCount);
}
