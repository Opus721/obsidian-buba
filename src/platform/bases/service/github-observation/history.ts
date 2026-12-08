import { LINE_MAX, parseLogLine } from '../../../../core/bases/log/line.ts';
import { parsePartName } from '../../../../core/bases/log/parts.ts';
import { compareLines } from '../../../../core/bases/log/fold.ts';
import { exactCanonicalJson, stableJson } from '../../../../core/link/canonical.ts';
import { sha256Hex } from '../../../../core/link/sign.ts';
import type { HistoricalGitHubClass } from '../../../../core/link/github-proof.ts';
import type { LogLine } from '../../../../core/bases/log/line.ts';
import type { ObservationScope, PartFrontier, RawHistoryPart } from './types.ts';

export interface HistoryEntry {
  part: string;
  from: number;
  to: number;
  line: LogLine;
  text: string;
}
export interface ObservationHistory {
  parts: ReadonlyMap<string, Uint8Array>;
  entries: HistoryEntry[];
  sorted: HistoryEntry[];
}
export function readObservationHistory(
  parts: readonly RawHistoryPart[],
  scope: ObservationScope,
): ObservationHistory {
  const bytes = new Map<string, Uint8Array>(),
    entries: HistoryEntry[] = [];
  for (const part of parts) {
    if (!parsePartName(part.part) || bytes.has(part.part) || typeof part.text !== 'string')
      throw new Error('github-history-part');
    const encoded = new TextEncoder().encode(part.text);
    if (part.bytes !== encoded.byteLength || (part.text.length > 0 && !part.text.endsWith('\n')))
      throw new Error('github-history-incomplete');
    bytes.set(part.part, encoded);
    let at = 0,
      byte = 0;
    while (at < part.text.length) {
      const end = part.text.indexOf('\n', at),
        text = part.text.slice(at, end);
      const to = byte + new TextEncoder().encode(text).byteLength + 1;
      if (text.trim()) {
        const parsed = parseLogLine(text);
        if (parsed.kind !== 'line') throw new Error('github-history-parse-gap');
        // Use the owning parser to admit the record, and retain its exact unknown JSON extensions for hashing.
        const raw = JSON.parse(text) as LogLine;
        if (exactCanonicalJson(raw, LINE_MAX) === null) throw new Error('github-history-line');
        const entry = { part: part.part, from: byte, to, line: raw, text: '' };
        if (relevant(entry, scope)) entries.push({ ...entry, text: stableJson(raw) });
      }
      at = end + 1;
      byte = to;
    }
  }
  const unique = new Map<string, HistoryEntry>();
  for (const entry of entries) if (!unique.has(entry.text)) unique.set(entry.text, entry);
  return { parts: bytes, entries, sorted: [...unique.values()].sort((a, b) => compareLines(a, b)) };
}
export function relevant(entry: HistoryEntry, scope: ObservationScope): boolean {
  const line = entry.line;
  return (
    'row' in line &&
    line.row === scope.row &&
    (['row.new', 'row.del', 'row.back'].includes(line.op) ||
      (['row.set', 'row.repair'].includes(line.op) && 'f' in line && line.f === scope.field))
  );
}
export function after(entry: HistoryEntry, frontier: readonly PartFrontier[]): boolean {
  return entry.from >= (frontier.find((part) => part.part === entry.part)?.bytes ?? 0);
}
export async function verifyFrontier(
  history: ObservationHistory,
  frontier: readonly PartFrontier[],
): Promise<boolean> {
  const names = new Set<string>();
  for (const part of frontier) {
    if (
      !parsePartName(part.part) ||
      names.has(part.part) ||
      !Number.isSafeInteger(part.bytes) ||
      part.bytes < 0 ||
      !/^[0-9a-f]{64}$/.test(part.sha256)
    )
      return false;
    names.add(part.part);
    const value = history.parts.get(part.part);
    if (
      !value ||
      part.bytes > value.byteLength ||
      (part.bytes > 0 && value[part.bytes - 1] !== 10) ||
      (await sha256Hex(value.slice(0, part.bytes))) !== part.sha256
    )
      return false;
  }
  return true;
}
export const frontierId = (frontier: readonly PartFrontier[]) => sha256Hex(stableJson(frontier));

/** Never advance a part past an own transition not yet attributed to the frozen FIFO head. */
export async function advanceFrontier(
  history: ObservationHistory,
  scope: ObservationScope,
  previous: readonly PartFrontier[],
  classified: ReadonlyMap<string, HistoricalGitHubClass>,
  consumed: ReadonlySet<string>,
  external: ReadonlySet<string> | null = null,
): Promise<PartFrontier[]> {
  const result: PartFrontier[] = [];
  const entries = new Map<string, HistoryEntry[]>();
  for (const entry of history.entries) {
    let list = entries.get(entry.part);
    if (!list) entries.set(entry.part, (list = []));
    list.push(entry);
  }
  for (const [part, bytes] of [...history.parts].sort(([a], [b]) => a.localeCompare(b))) {
    const start = previous.find((value) => value.part === part)?.bytes ?? 0;
    // A row needs witnesses only for parts that actually contained its relevant events. Never duplicate the whole
    // base frontier for each untouched row; new unrelated parts/bytes are still fully admitted on every raw read.
    let end = start;
    for (const entry of entries.get(part) ?? []) {
      if (entry.from < start) continue;
      if (relevant(entry, scope)) {
        const own = classified.get(entry.text);
        if (own?.kind === 'unknown') throw new Error(own.why);
        if (own?.kind === 'external' && external && !external.has(entry.text)) {
          end = entry.from;
          break;
        }
        if (own?.kind === 'own' && !consumed.has(own.hash)) {
          end = entry.from;
          break;
        }
      }
      end = entry.to;
    }
    if (end) result.push({ part, bytes: end, sha256: await sha256Hex(bytes.slice(0, end)) });
  }
  return result;
}
