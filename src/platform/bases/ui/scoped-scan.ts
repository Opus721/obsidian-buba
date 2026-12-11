import { TFile, TFolder, type App, type QueryController } from 'obsidian';

interface ScanQueue {
  app: App;
  start: (this: ScanQueue, ...args: unknown[]) => unknown;
}

interface NativeScan {
  queue?: ScanQueue;
  query?: { file?: TFile; filters?: { serialize?(): unknown } };
  results?: Map<TFile, unknown>;
}

/** Only a mandatory, literal folder predicate is safe to use as a source for a Bases scan. */
function rowsFolder(filter: unknown, root: string): string | undefined {
  const rules: unknown[] =
    filter && typeof filter === 'object' && 'and' in filter && Array.isArray(filter.and)
      ? filter.and
      : [filter];
  for (const rule of rules) {
    if (typeof rule !== 'string') continue;
    const path = /^file\.inFolder\("([^"\\]+)"\)$/.exec(rule)?.[1];
    if (path?.startsWith(root + '/') && /^[^/]+\/rows$/.test(path.slice(root.length + 1))) return path;
  }
  return undefined;
}

/** Narrow the initial batch on this controller only. Native evaluation, cancellation and file events stay in charge. */
export function scopeRowsScan(controller: QueryController, app: App, root: string): () => void {
  const scan = controller as unknown as NativeScan;
  const queue = scan.queue;
  if (!queue || queue.app !== app || typeof queue.start !== 'function') return () => {};
  const original = queue.start;
  function start(this: ScanQueue, ...args: unknown[]): unknown {
    const folderPath = rowsFolder(scan.query?.filters?.serialize?.(), root);
    const folder = folderPath && app.vault.getFolderByPath(folderPath);
    if (!folder || !(scan.results instanceof Map)) return original.apply(this, args);
    // Previous results must be visited too when a user changes the mandatory folder.
    const files = new Set(scan.results.keys());
    const folders = [folder];
    while (folders.length) {
      for (const child of folders.pop()!.children) {
        if (child instanceof TFolder) folders.push(child);
        else if (child instanceof TFile) files.add(child);
      }
    }
    // Obsidian 1.15 does not issue its first onDataUpdated for a zero-file batch. The query's own
    // .base is a real candidate outside the required rows folder: Bases rejects it and publishes zero rows.
    if (!files.size) {
      const source = scan.query?.file;
      if (!(source instanceof TFile) || source.path.startsWith(folderPath + '/'))
        return original.apply(this, args);
      files.add(source);
    }
    const vault = Object.create(app.vault, { getFiles: { value: () => Array.from(files) } }) as App['vault'];
    const scopedApp = Object.create(app, { vault: { value: vault } }) as App;
    const receiver = new Proxy(this, {
      get(target, key): unknown {
        return key === 'app' ? scopedApp : Reflect.get(target, key);
      },
    });
    return original.apply(receiver, args);
  }
  queue.start = start;
  return () => {
    if (queue.start === start) queue.start = original;
  };
}
