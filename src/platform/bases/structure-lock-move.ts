import { Platform, type App, type TFile } from 'obsidian';
import { BASES_FORMAT } from '../../core/bases/base.ts';
import { BASES_DIR, basePaths } from '../../core/bases/paths.ts';
import { afterOtherDevices, syncBusy } from './start-wait.ts';
import type { BasesStore } from './store.ts';
import { RowFormatLatches } from './row-format.ts';
import { NewerBase } from './read-only.ts';

const MOVE = 'structure-lock';

type Candidate = { id: string; file: TFile; before: string; after: string };
type Result = { id: string; status: 'eligible' | 'converted' | 'missing' | 'unchanged' | 'unsupported' };

function moveMarks(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((mark: unknown) => typeof mark === 'string');
}

function checkVault(app: App, store: BasesStore, vaultPath: string): void {
  const adapter = app.vault.adapter as { getBasePath?: () => string };
  const actual = adapter.getBasePath?.().replaceAll('\\', '/');
  if (
    !Platform.isDesktopApp ||
    store.root !== BASES_DIR ||
    !actual ||
    actual !== vaultPath.replaceAll('\\', '/')
  )
    throw new Error('The active desktop vault does not match the supplied absolute vault path');
}

/** An explicit move for selected base ids in one vault. Never called at startup. */
export async function moveLegacyLocks(
  store: BasesStore,
  vaultPath: string,
  baseIds: readonly string[],
  apply = false,
): Promise<Result[]> {
  const { app } = store;
  checkVault(app, store, vaultPath);
  if (!baseIds.length || baseIds.some((id) => !/^[0-9a-z]+$/.test(id)))
    throw new Error('Supply a non-empty allowlist of base ids');

  const candidates: Candidate[] = [];
  const results: Result[] = [];
  for (const id of new Set(baseIds)) {
    await store.reloadBase(id);
    const file = app.vault.getFileByPath(basePaths(id).json);
    const result: Result = { id, status: 'missing' };
    results.push(result);
    if (!file) continue;
    const before = await app.vault.read(file);
    let raw: unknown;
    try {
      raw = JSON.parse(before);
    } catch {
      result.status = 'unsupported';
      continue;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      result.status = 'unsupported';
      continue;
    }
    const data = raw as Record<string, unknown>;
    const moved = Object.hasOwn(data, 'moved') ? data.moved : [];
    if (
      data.id !== id ||
      data.migrating === true ||
      store.newer(id) ||
      (Object.hasOwn(data, 'version') &&
        (typeof data.version !== 'number' ||
          !Number.isSafeInteger(data.version) ||
          data.version < 1 ||
          data.version > BASES_FORMAT)) ||
      !moveMarks(moved) ||
      (Object.hasOwn(data, 'lockScope') && data.lockScope !== 'structure')
    ) {
      result.status = 'unsupported';
      continue;
    }
    result.status = 'unchanged';
    if (data.locked !== true || Object.hasOwn(data, 'lockScope') || moved.includes(MOVE)) continue;
    result.status = 'eligible';
    const after = { ...data, lockScope: 'structure', moved: [...moved, MOVE] };
    candidates.push({ id, file, before, after: `${JSON.stringify(after, null, 2)}\n` });
  }
  if (!apply || !candidates.length) return results;

  const backups = store.backups;
  if (!backups) throw new Error('The vault backup service is unavailable');
  await backups.around(MOVE, 'Convert legacy base locks', [], async (backup) => {
    // All originals must be backed up before any base is changed.
    await backup.keep(candidates.map(({ file }) => file.path));
    for (const { file, before } of candidates)
      if ((await app.vault.read(file)) !== before)
        throw new Error(`Base changed during backup: ${file.path}`);
    for (const { id, file, before, after } of candidates) {
      if (syncBusy(app)) throw new Error('Sync resumed during the lock conversion');
      await app.vault.process(file, (text) => {
        store.refuse(id, 'lock-change');
        if (!RowFormatLatches.of(app).beforeCommit()) throw new NewerBase(store.baseName(id));
        if (text !== before) throw new Error(`Base changed during lock conversion: ${file.path}`);
        return after;
      });
    }
  });
  for (const result of results)
    if (result.status === 'eligible') {
      result.status = 'converted';
      await store.reloadBase(result.id);
    }
  return results;
}

/** Applies only after the same Sync and vault-quiet check as other backed-up moves. */
export async function applyLegacyLockMove(
  store: BasesStore,
  vaultPath: string,
  baseIds: readonly string[],
  onStop: (stop: () => void) => void,
): Promise<Result[]> {
  const preview = await moveLegacyLocks(store, vaultPath, baseIds);
  if (!preview.some(({ status }) => status === 'eligible')) return preview;
  const { app } = store;
  const refs: ReturnType<typeof app.vault.on>[] = [];
  try {
    await afterOtherDevices(app, (ref) => refs.push(ref), onStop);
    return await moveLegacyLocks(store, vaultPath, baseIds, true);
  } finally {
    for (const ref of refs) app.vault.offref(ref);
  }
}
