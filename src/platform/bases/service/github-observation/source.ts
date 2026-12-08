import type { TFile } from 'obsidian';
import { noteKey, type FieldSchema } from '../../../../core/bases/fields.ts';
import { rowPath } from '../../../../core/bases/paths.ts';
import { STATUS_RECEIPT_KEY, rowFormat } from '../../../../core/bases/row-format.ts';
import { logValue } from '../../../../core/bases/log/line.ts';
import { stableJson } from '../../../../core/link/canonical.ts';
import type { BasesStore } from '../../store.ts';
import type { RowHistory } from '../../row-history.ts';
import { VaultRows } from '../snapshot.ts';
import { readObservationHistory } from './history.ts';
import type {
  ObservationContext,
  ObservationRow,
  ObservationScope,
  ObservationSource,
  RawHistoryPart,
} from './types.ts';

interface RowToken {
  store: BasesStore;
  file: TFile;
  path: string;
  version: number;
  field: FieldSchema;
}
export interface VaultObservationOptions {
  store(scope: ObservationScope): BasesStore | null;
  history: RowHistory;
  /** Owning BaseLogs.rawHistory: flush + no pending/flying, exact raw part bytes, no parse/fold fallback. */
  rawHistory(base: string): Promise<readonly RawHistoryPart[]>;
  /** Includes every device's log create/modify/delete/rename and local append, not just this device's held lines. */
  historyGeneration(base: string): number;
  context(scope: ObservationScope): Promise<ObservationContext | null>;
  contextCurrent(scope: ObservationScope, context: ObservationContext): boolean;
  /** Actual RowFormatLatches.beforeCommit(), not a cached base/schema version comparison. */
  formatCurrent(scope: ObservationScope): boolean;
}
/** Actual fresh vault reader and idempotent normal history writer. Service context remains the paired client's port. */
export function vaultObservationSource(options: VaultObservationOptions): ObservationSource {
  const locate = (scope: ObservationScope) => {
    const store = options.store(scope);
    if (
      !store ||
      store.newer(scope.base) ||
      store.base(scope.base)?.history !== true ||
      store.base(scope.base)?.role?.fields.status !== scope.field
    )
      return null;
    const field = store.fields(scope.base).find((value) => value.id === scope.field),
      key = field ? noteKey(field.prop) : null;
    const file = store.app.vault.getFileByPath(rowPath(scope.base, scope.row, store.root));
    return field && key && file ? { store, field, key, file } : null;
  };
  const current = (scope: ObservationScope, row: ObservationRow) => {
    const token = row.token as RowToken,
      found = locate(scope);
    return (
      options.formatCurrent(scope) &&
      !!found &&
      token.store === found.store &&
      token.file === found.file &&
      token.field === found.field &&
      token.path === found.file.path &&
      Number.isSafeInteger(token.version) &&
      token.version === found.store.rowVersion(found.file.path)
    );
  };
  return {
    async readRow(scope) {
      const owner: (BasesStore & { formatReady?: () => Promise<void> }) | null = options.store(scope);
      if (!owner) return null;
      if (owner.formatReady) await owner.formatReady();
      const found = locate(scope);
      if (!found || (await found.store.rowFormatHeld(found.file))) return null;
      const version = found.store.rowVersion(found.file.path);
      if (!Number.isSafeInteger(version)) return null; // Unwatched CLI caches cannot attest a source generation.
      const read = await new VaultRows(found.store.app, found.store, () => undefined).read(
        scope.base,
        scope.row,
      );
      if (!read) return null;
      const result: ObservationRow = {
        value: structuredClone(read.fm[found.key] ?? null),
        receipt: structuredClone(read.fm[STATUS_RECEIPT_KEY] ?? null),
        format: rowFormat(read.fm),
        token: {
          store: found.store,
          file: found.file,
          path: found.file.path,
          version,
          field: found.field,
        } satisfies RowToken,
      };
      return current(scope, result) ? result : null;
    },
    rowCurrent: current,
    readHistory: (scope) => options.rawHistory(scope.base),
    historyGeneration: (scope) => options.historyGeneration(scope.base),
    context: (scope) => options.context(scope),
    contextCurrent: (scope, context) => options.contextCurrent(scope, context),
    async external(scope, observation, current) {
      const found = locate(scope);
      if (!found || (await found.store.rowFormatHeld(found.file)))
        throw new Error('github-observation-row-held');
      const match = (raw: unknown) => {
        const line = raw as Record<string, unknown>;
        return (
          line.v === 1 &&
          line.op === 'row.set' &&
          line.row === scope.row &&
          line.f === scope.field &&
          line.via === 'file' &&
          stableJson(line.was) === stableJson(logValue(observation.was)) &&
          stableJson(line.now) === stableJson(logValue(observation.now))
        );
      };
      const before = readObservationHistory(await options.rawHistory(scope.base), scope);
      if (!current()) throw new Error('github-observation-changed');
      const existing = before.sorted.find(
        (entry) => 'oid' in entry.line && entry.line.oid === observation.id,
      );
      if (existing) {
        if (!match(existing.line)) throw new Error('github-observation-oid-conflict');
        return;
      }
      if (await found.store.rowFormatHeld(found.file)) throw new Error('github-observation-row-held');
      if (!options.formatCurrent(scope)) throw new Error('github-observation-row-held');
      if (!current()) throw new Error('github-observation-changed');
      options.history.logs.add(scope.base, {
        op: 'row.set',
        row: scope.row,
        f: scope.field,
        was: logValue(observation.was),
        now: logValue(observation.now),
        via: 'file',
        oid: observation.id,
      });
      await options.history.logs.flush(scope.base);
      if (await found.store.rowFormatHeld(found.file)) throw new Error('github-observation-row-held');
      const after = readObservationHistory(await options.rawHistory(scope.base), scope);
      if (!options.formatCurrent(scope)) throw new Error('github-observation-row-held');
      if (
        !after.sorted.some(
          (entry) => 'oid' in entry.line && entry.line.oid === observation.id && match(entry.line),
        )
      )
        throw new Error('github-observation-history-not-durable');
    },
  };
}
