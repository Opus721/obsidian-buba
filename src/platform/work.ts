// Plugin storage with the agent work log, for the "Agent work" panel section, `buba:work`, `buba:info` and
// the `work` inbox kind.
import type { Plugin } from 'obsidian';
import type { BubaStorage, FileWork } from '../core/storage/types.ts';

export type WorkStorage = BubaStorage & FileWork;

/** Plugin storage with the work log, read at call time: it opens in `onload` and may fail to open. */
export function workStorage(plugin: Plugin): WorkStorage | undefined {
  const storage = (plugin as Plugin & { storage?: BubaStorage & Partial<FileWork> }).storage;
  return storage?.addWork ? (storage as WorkStorage) : undefined;
}
