//                                                                                                                  
//                                                                                                             
//                                                                                                                  
//                                                                                                                
//                                                                                                               
//                                                                                                               
//                                      

/** What Obsidian Sync says: off or not set up (`unknown` — nothing tells when other devices' changes are in). */
export type SyncState =
  | { kind: 'unknown' }
  /** Set up: `settled` — connected to its server and nothing left to pull or push. */
  | { kind: 'sync'; settled: boolean };

/** Quiet in the vault after Sync settled: the last files it wrote are reported by then. */
export const SYNC_QUIET_MS = 10_000;
/** Quiet in the vault when Sync cannot say, and the least time after start. */
export const UNKNOWN_QUIET_MS = 60_000;

/**
 * Whether the device may write by itself now: `startedAt` — when the module started, `lastEventAt` — the last
 * create, change, delete or rename in the vault (or the start), times in ms.
 */
export function othersArrived(
  state: SyncState,
  startedAt: number,
  lastEventAt: number,
  now: number,
): boolean {
  if (state.kind === 'sync') return state.settled && now - lastEventAt >= SYNC_QUIET_MS;
  return now - startedAt >= UNKNOWN_QUIET_MS && now - lastEventAt >= UNKNOWN_QUIET_MS;
}

/** The parts of Obsidian Sync's engine read here (its internal plugin `sync`, measured in 1.14.4). */
export interface SyncEngine {
  initialized?: boolean;
  vaultId?: string | null;
  ready?: boolean;
  syncing?: boolean;
  pause?: boolean;
  error?: boolean;
  newServerFiles?: unknown[];
  fileRetry?: Record<string, unknown>;
}

/* 
                                                                                                               
                                                                                                                
                                                                                             
 */
export function syncStateOf(enabled: boolean, engine: SyncEngine | null | undefined): SyncState {
  if (!enabled || !engine || !engine.initialized || !engine.vaultId) return { kind: 'unknown' };
  const settled =
    engine.ready === true &&
    !engine.syncing &&
    !engine.pause &&
    !engine.error &&
    !(engine.newServerFiles?.length ?? 0) &&
    !Object.keys(engine.fileRetry ?? {}).length;
  return { kind: 'sync', settled };
}
