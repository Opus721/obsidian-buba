//                                                                                                             
//                                                                                          
import type { App, EventRef } from 'obsidian';
import { othersArrived, syncStateOf, type SyncEngine, type SyncState } from '../../core/bases/sync-wait.ts';

const CHECK_MS = 1000;

interface InternalPlugins {
  plugins?: Record<string, { enabled?: boolean; instance?: SyncEngine } | undefined>;
}

/** Obsidian Sync as it stands now; an Obsidian without the internal plugin (or changed inside) is `unknown`. */
export function syncState(app: App): SyncState {
  try {
    const sync = (app as unknown as { internalPlugins?: InternalPlugins }).internalPlugins?.plugins?.sync;
    return syncStateOf(!!sync?.enabled, sync?.instance);
  } catch {
    return { kind: 'unknown' };
  }
}

/** Sync is set up and busy right now: a write by the schedule waits for the next minute. */
export const syncBusy = (app: App): boolean => {
  const s = syncState(app);
  return s.kind === 'sync' && !s.settled;
};

/**
 * Resolves once the device has the other devices' changes, as far as it can tell: Sync's first pass after start is
 * over and the vault quiet, or — Sync off or not set up — the vault quiet a minute, a minute after start.
 * A signal stops polling, removes the vault listeners and settles the wait. Check the signal before continuing.
 * With the original registration callbacks, the caller still owns the vault listeners and stop leaves the wait
 * unresolved.
 */
export function afterOtherDevices(app: App, signal: AbortSignal): Promise<void>;
export function afterOtherDevices(
  app: App,
  register: (ref: EventRef) => void,
  onStop: (stop: () => void) => void,
): Promise<void>;
export function afterOtherDevices(
  app: App,
  lifetime: AbortSignal | ((ref: EventRef) => void),
  onStop?: (stop: () => void) => void,
): Promise<void> {
  const signal = typeof lifetime === 'function' ? undefined : lifetime;
  if (signal?.aborted) return Promise.resolve();
  const startedAt = Date.now();
  let lastEventAt = startedAt;
  const seen = () => (lastEventAt = Date.now());
  const refs = [
    app.vault.on('create', seen),
    app.vault.on('modify', seen),
    app.vault.on('delete', seen),
    app.vault.on('rename', seen),
  ];
  if (typeof lifetime === 'function') refs.forEach(lifetime);
  return new Promise((resolve) => {
    const finish = () => {
      window.clearInterval(timer);
      if (signal) {
        signal.removeEventListener('abort', finish);
        for (const ref of refs) app.vault.offref(ref);
      }
      resolve();
    };
    const timer = window.setInterval(() => {
      if (!othersArrived(syncState(app), startedAt, lastEventAt, Date.now())) return;
      finish();
    }, CHECK_MS);
    signal?.addEventListener('abort', finish, { once: true });
    onStop?.(() => window.clearInterval(timer));
  });
}
