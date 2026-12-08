// What the vault around the module looks like: whether the core plugin "Bases" is on and whether the
// "Buba Bases" prototype plugin is still on. Read from Obsidian's own config files in the config folder
// (public `vault.configDir` and `adapter.read`), never changed: the module only tells the person.
import type { App } from 'obsidian';
import { PAGES_DIR } from '../../core/bases/pages.ts';
import { BASES_DIR, PROTOTYPE_DIR } from '../../core/bases/paths.ts';
import { resolverStalled, type ResolverWatch } from '../../core/bases/resolver-watch.ts';

/** Id of the prototype plugin the module replaces. */
export const PROTOTYPE_PLUGIN_ID = 'buba-bases';

async function readConfig(app: App, name: string): Promise<unknown> {
  try {
    return JSON.parse(await app.vault.adapter.read(`${app.vault.configDir}/${name}`)) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Whether the vault already holds the module's data: the bases folder, the pages folder or the prototype's
 * folder. Asked through the adapter, before Obsidian's file index is read.
 */
export async function hasBasesData(app: App): Promise<boolean> {
  for (const path of [BASES_DIR, PAGES_DIR, PROTOTYPE_DIR])
    try {
      if (await app.vault.adapter.exists(path)) return true;
    } catch {
      // An unreadable folder counts as none.
    }
  return false;
}

/** Whether the community plugin `id` is on in this vault. */
export async function communityPluginOn(app: App, id: string): Promise<boolean> {
  const list = await readConfig(app, 'community-plugins.json');
  return Array.isArray(list) && list.includes(id);
}

/** Whether the core plugin "Bases" is on: `false` only when the config says so explicitly. */
export async function basesCoreOn(app: App): Promise<boolean> {
  const config = await readConfig(app, 'core-plugins.json');
  if (Array.isArray(config)) return config.includes('bases');
  if (config && typeof config === 'object') return (config as Record<string, unknown>).bases !== false;
  return true;
}

/** Obsidian's metadata cache while it indexes the vault (internal fields, guarded: absent reads as "done"). */
interface IndexingCache {
  initialized?: unknown;
  inProgressTaskCount?: unknown;
  /** Calls back once every queued file is parsed and every link resolved (internal; absent in old versions). */
  onCleanCache?: (callback: () => void) => void;
}

/**
 * Whether Obsidian is still indexing the vault: its first pass after start (`initialized` false) or files still
 * queued for parsing. Rows not indexed yet are missing from Bases' data, so a big base fills in as it goes.
 */
export function obsidianIndexing(app: App): boolean {
  const cache = app.metadataCache as unknown as IndexingCache;
  if (cache.initialized === false) return true;
  return typeof cache.inProgressTaskCount === 'number' && cache.inProgressTaskCount > 0;
}

/**
 * Waits until Obsidian's metadata cache is clean — every file parsed and every link resolved — for at most `ms`.
 * `false` on the time limit: Obsidian's link resolver can stop for good when a queued file is gone (review 5,
 * N1), and then `fileManager.renameFile`, which waits for a clean cache, never returns. A caller that would rename
 * gives up instead of hanging. Without the internal hook, the cache's `resolved` event or an idle cache counts.
 */
export function cleanCache(app: App, ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  const cache = app.metadataCache as unknown as IndexingCache;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      app.metadataCache.offref(ref);
      signal?.removeEventListener('abort', abort);
      resolve(ok);
    };
    const abort = () => finish(false);
    const timer = window.setTimeout(() => finish(false), ms);
    const ref = app.metadataCache.on('resolved', () => {
      if (!obsidianIndexing(app)) finish(true);
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (typeof cache.onCleanCache === 'function') cache.onCleanCache(() => finish(true));
    else if (!obsidianIndexing(app)) finish(true);
  });
}

/** `promise`, or `null` once `ms` have passed: a step that hangs is left behind, not waited for. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** Obsidian's link resolver (internal): the files whose links wait to be resolved, and whether its loop runs. */
interface ResolverQueue {
  items?: { queue?: unknown[]; offset?: number };
  runnable?: { running?: boolean };
  add?(item: unknown): void;
}

/** The parts of Obsidian's metadata cache the resolver watch reads and calls (internal, all guarded). */
interface ResolverCache {
  linkResolverQueue?: ResolverQueue | null;
  /** Starts a new resolver loop with a new queue — what Obsidian itself calls once at start. */
  linkResolver?: () => void;
  fileCache?: Record<string, unknown>;
  /** Drops what the cache holds for a path — what Obsidian does at start for a file that is gone. */
  deletePath?: (path: string) => void;
}

/** Files waiting in the resolver's queue. */
function waitingIn(queue: ResolverQueue | null | undefined): unknown[] {
  const list = queue?.items?.queue;
  return Array.isArray(list) ? list.slice(queue?.items?.offset ?? 0).filter(Boolean) : [];
}

/**
 * Starts Obsidian's link resolver again after its loop died (review 5, N1; review 6, M1). Obsidian resolves the
 * links of one queued file at a time in one loop; when resolving a file throws — its metadata cached under a path
 * no file has any more, `iterateRefsForFile(null)` — the loop ends for good with `running` still true. Files then
 * pile up in the queue, the cache is never clean, `fileManager.renameFile` waits for ever, and links stop
 * following renames until Obsidian restarts. Here the cache entries of files that are gone are dropped (Obsidian's
 * own `deletePath`, as at its start), a new loop is started with Obsidian's own `linkResolver`, and the files
 * that were waiting go to its queue. `false` when this Obsidian has none of it, or the session has used up its
 * restarts and drops (each `deletePath` walks every cached file — on 60 000 notes a long freeze if there were
 * many; review 5B): then only a restart of Obsidian helps.
 */
export function restartLinkResolver(app: App): boolean {
  const cache = app.metadataCache as unknown as ResolverCache;
  const old = cache.linkResolverQueue;
  if (!old || typeof cache.linkResolver !== 'function' || typeof cache.deletePath !== 'function')
    return false;
  if (budget.restarts <= 0) return false;
  budget.restarts--;
  for (const path of Object.keys(cache.fileCache ?? {})) {
    if (app.vault.getAbstractFileByPath(path)) continue;
    if (budget.drops <= 0) break;
    budget.drops--;
    cache.deletePath(path);
  }
  const waiting = waitingIn(old);
  cache.linkResolver();
  const fresh = cache.linkResolverQueue;
  if (!fresh || fresh === old || typeof fresh.add !== 'function') return false;
  for (const file of waiting) fresh.add(file);
  return true;
}

/** What one session may spend on starting the resolver again: a dead loop is rare, a loop of restarts is a bug. */
const budget = { restarts: 3, drops: 500 };

/**
 * Watches Obsidian's link resolver: files wait in its queue, its loop says it runs, and not one file has been
 * resolved for `stallMs` — the loop is dead (see `restartLinkResolver`). Then it is started again and `onStall`
 * is told whether that worked and how many files were waiting. Checked every few seconds; reads two numbers.
 * Time the timers were paused — sleep, the app in the background — does not count (core `resolverStalled`).
 */
export function watchLinkResolver(
  app: App,
  stallMs: number,
  onStall: (restarted: boolean, waiting: number) => void,
): () => void {
  const watch: ResolverWatch = { moved: Date.now(), tick: Date.now() };
  const ref = app.metadataCache.on('resolve', () => (watch.moved = Date.now()));
  const timer = window.setInterval(() => {
    const queue = (app.metadataCache as unknown as ResolverCache).linkResolverQueue;
    const waiting = waitingIn(queue).length;
    const busy = { running: !!queue?.runnable?.running, waiting };
    if (resolverStalled(watch, Date.now(), busy, stallMs, RESOLVER_CHECK_MS))
      onStall(restartLinkResolver(app), waiting);
  }, RESOLVER_CHECK_MS);
  return () => {
    window.clearInterval(timer);
    app.metadataCache.offref(ref);
  };
}

/** How often the resolver watch looks at the queue. */
const RESOLVER_CHECK_MS = 3_000;
