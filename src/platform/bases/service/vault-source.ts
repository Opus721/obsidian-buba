//                                                                                                                       
// comments' journal, the vault's people, the records of the switch. Only reads, but the two lines of the service
// (`svc.on`, `svc.off`), which go to the base's log as every line does.
import type { App } from 'obsidian';
import type { LogAction } from '../../../core/bases/log/line.ts';
import { logDir, parsePartName, partName } from '../../../core/bases/log/parts.ts';
import { basePaths } from '../../../core/bases/paths.ts';
import { textHash } from '../../../core/bases/ids.ts';
import type { WirePartRef, WirePerson } from '../../../core/link/wire.ts';
import type { BubaStorage } from '../../../core/storage/types.ts';
import type { BasesStore } from '../store.ts';
import { readOpenPolicyRecord, readOpenWords, type OpenFiles } from './opened.ts';
import { RowFormatLatches } from '../row-format.ts';
import { VaultRows } from './snapshot.ts';
import type { PartOnDisk, UploadSource } from './uploader.ts';

type Json = Record<string, unknown>;

const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export function vaultUploadSource(
  app: App,
  store: BasesStore,
  comments: () => BubaStorage | undefined,
  files: OpenFiles,
  device: string,
): UploadSource & { vaultRows: VaultRows; invalidateSight(): void; invalidateHistory(): void } {
  const adapter = app.vault.adapter;
  const rows = new VaultRows(app, store, comments);
  let sightGeneration = 0;
  let historyGeneration = 0;
  const readJson = async (path: string): Promise<Json | null> => {
    try {
      if (!(await adapter.exists(path))) return null;
      const json: unknown = JSON.parse(await adapter.read(path));
      return isJson(json) ? json : null;
    } catch {
      return null;
    }
  };
  const partPath = (baseId: string, ref: WirePartRef) =>
    `${logDir(baseId, store.root)}/${partName({ device: ref.dev, month: ref.month, n: ref.n })}`;
  return {
    device,
    ready: () => RowFormatLatches.of(app).commitReady(),
    canCommit: () => RowFormatLatches.of(app).beforeCommit(),
    vaultRows: rows,
    invalidateSight: () => {
      sightGeneration++;
    },
    sightGeneration: () => sightGeneration,
    invalidateHistory: () => {
      historyGeneration++;
    },
    historyGeneration: () => historyGeneration,
    bases: () => store.bases(),
    newer: (baseId) => store.newer(baseId),
    opened: () => readOpenWords(files),
    policy: (baseId) => readOpenPolicyRecord(files, baseId),
    async schema(baseId) {
      const paths = basePaths(baseId, store.root);
      const base = await readJson(paths.json);
      if (!base) return null;
      const fields: Json[] = [];
      if (await adapter.exists(paths.schema))
        for (const path of (await adapter.list(paths.schema)).files.sort())
          if (path.endsWith('.json')) {
            const field = await readJson(path);
            if (!field) return null;
            fields.push(field);
          }
      return { base, fields };
    },
    async parts(baseId) {
      const dir = logDir(baseId, store.root);
      if (!(await adapter.exists(dir))) return [];
      const out: PartOnDisk[] = [];
      for (const path of (await adapter.list(dir)).files) {
        const name = parsePartName(path.slice(path.lastIndexOf('/') + 1));
        if (!name) continue;
        const stat = await adapter.stat(path);
        if (!stat) continue;
        out.push({ ref: { dev: name.device, month: name.month, n: name.n }, size: stat.size });
      }
      return out;
    },
    partText: (baseId, ref) => adapter.read(partPath(baseId, ref)),
    lines: async (baseId) => (await store.history?.logs.read(baseId)) ?? [],
    fields: (baseId) => store.fields(baseId),
    rows: (baseId) => store.rows(baseId).map((file) => file.basename),
    rowStamp(baseId, rowId) {
      const file = rows.file(baseId, rowId);
      if (!file) return '';
      const talk = rows.comments(file).map((c) => `${c.id}:${c.edited ?? ''}:${c.done ? 1 : 0}`);
      return `${file.stat.mtime}:${file.stat.size}:${talk.length}:${textHash(talk.join(','))}`;
    },
    readRow: (baseId, rowId) => rows.read(baseId, rowId),
    async checkRowFormat(baseId, rowId) {
      await store.formatReady();
      const file = rows.file(baseId, rowId);
      if (file) await store.rowFormatHeld(file);
    },
    people(): WirePerson[] {
      return (store.people?.list(true) ?? []).map((p) => ({
        id: p.id,
        name: p.name.replace(/[\r\n]+/g, ' ') || p.id,
        kind: p.kind,
        ...(p.me ? { me: true as const } : {}),
      }));
    },
    sight: (open) => rows.sight(open),
    addLine(baseId: string, action: LogAction) {
      store.history?.logs.add(baseId, action);
    },
  };
}
