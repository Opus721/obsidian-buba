import { logLineText, parseLog, type LogLine } from '../../bases/log/line.ts';
import {
  logDir,
  parsePartName,
  partName,
  PART_LAST,
  PART_MAX,
  splitForParts,
} from '../../bases/log/parts.ts';
import { encodeMilestoneState } from '../../bases/milestone-state.ts';
import { importedFrontmatter } from './row-text.ts';
import { IMPORT_DEVICE } from './model.ts';
import type { PureLinearImportPlan } from './types.ts';

/** A new adoption snapshot uses the sealed bootstrap provenance, never an adoption wall clock. */
export function legacyMilestoneInitialHistory(input: {
  prior: PureLinearImportPlan;
  current: Readonly<Record<string, string>>;
  catalog: string;
  stages: readonly { row: string; archived: boolean; revision: string }[];
}): { ok: true; files: Map<string, string> } | { ok: false; path?: string } {
  const files = new Map<string, string>();
  if (!input.stages.length) return { ok: true, files };
  const directory = `${logDir(input.catalog)}/`,
    originals = input.prior.writes.filter((write) => write.path.startsWith(directory)),
    lines: LogLine[] = [],
    last = new Map<string, number>();
  // The original normal history is immutable evidence. Appended native history remains permitted.
  for (const write of originals)
    if (!input.current[write.path]?.startsWith(write.desired)) return { ok: false, path: write.path };
  for (const [path, source] of Object.entries(input.current)) {
    if (!path.startsWith(directory)) continue;
    const part = parsePartName(path.slice(directory.length));
    if (!part) continue; // Native readers also leave unrelated files alone.
    const parsed = parseLog(source);
    if (
      (source.length > 0 && !source.endsWith('\n')) ||
      parsed.broken ||
      parsed.unknown ||
      parsed.lines.some((line) => line.dev !== part.device || line.at.slice(0, 7) !== part.month)
    )
      return { ok: false, path };
    lines.push(...parsed.lines);
    if (part.device === IMPORT_DEVICE) last.set(part.month, Math.max(last.get(part.month) ?? 0, part.n));
  }
  const months = new Map<string, string[]>();
  for (const stage of input.stages) {
    const fact = input.prior.facts.rows.find((row) => row.base === input.catalog && row.row === stage.row),
      write = fact && input.prior.writes.find((entry) => entry.path === fact.path),
      fm = write && importedFrontmatter(write.desired),
      raw: unknown = fm?.linearSource,
      source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    if (!fact?.key.startsWith('ProjectMilestone:') || !source) return { ok: false, path: fact?.path };
    const metadata = source as Record<string, unknown>,
      at = metadata.createdAt,
      mapped = input.prior.mapping.ids[fact.key];
    if (
      mapped?.base !== input.catalog ||
      mapped.row !== stage.row ||
      mapped.path !== fact.path ||
      mapped.sourceHash !== metadata.sourceHash ||
      typeof at !== 'string' ||
      metadata.id !== fact.key.slice('ProjectMilestone:'.length) ||
      metadata.type !== 'ProjectMilestone' ||
      metadata.workspace !== input.prior.workspace ||
      typeof metadata.sourceHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(metadata.sourceHash)
    )
      return { ok: false, path: fact.path };
    const bootstrap = lines.filter((line) => line.op === 'row.new' && line.row === stage.row);
    // A protected row whose marker disappeared must be held, rather than resurrected from an old import.
    if (
      bootstrap.length !== 1 ||
      bootstrap[0]?.at !== at ||
      bootstrap[0]?.dev !== IMPORT_DEVICE ||
      !('via' in bootstrap[0]) ||
      bootstrap[0].via !== 'auto' ||
      ('by' in bootstrap[0] && bootstrap[0].by !== undefined) ||
      lines.some(
        (line) =>
          (line.op === 'row.set' || line.op === 'row.repair') &&
          line.row === stage.row &&
          line.f === '@milestone',
      )
    )
      return { ok: false, path: fact.path };
    const value = encodeMilestoneState({ archived: stage.archived, revision: stage.revision, parents: [] }),
      line: LogLine = {
        v: 1,
        at,
        dev: IMPORT_DEVICE,
        op: 'row.set',
        row: stage.row,
        f: '@milestone',
        was: value,
        now: value,
        via: 'linear',
        source: {
          kind: 'linear',
          id: metadata.id,
          type: 'ProjectMilestone',
          workspace: input.prior.workspace,
          originalAt: at,
          sourceHash: metadata.sourceHash,
        },
      },
      month = at.slice(0, 7),
      list = months.get(month) ?? [];
    list.push(`${logLineText(line)}\n`);
    months.set(month, list);
  }
  for (const [month, entries] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    let n = last.get(month) ?? 0;
    for (const run of splitForParts(entries, PART_MAX)) {
      if (!run.length) continue;
      if (++n > PART_LAST) return { ok: false, path: directory };
      const path = `${directory}${partName({ device: IMPORT_DEVICE, month, n })}`;
      if (Object.hasOwn(input.current, path)) return { ok: false, path };
      files.set(path, run.join(''));
    }
  }
  return { ok: true, files };
}
