import type { App } from 'obsidian';
import { t } from '../../core/i18n/dict/bases.ts';
import { obsidianIndexing } from './environment.ts';
import { canvasCardPaths, canvasFiles } from './yaml.ts';

export class RowMoveBlocked extends Error {}

function belongsToRow(path: string, folder: string, originalFolder?: string): boolean {
  return path.startsWith(folder + '/') || (!!originalFolder && path.startsWith(originalFolder + '/'));
}

/** A board trashed with its own files cannot become an orphan. Moving it still breaks absolute paths. */
function trashedBoard(path: string, folder: string, operation: 'move' | 'delete'): boolean {
  return operation === 'delete' && path.startsWith(folder + '/') && path.toLowerCase().endsWith('.canvas');
}

export async function checkCanvasFileCards(
  app: App,
  folder: string,
  operation: 'move' | 'delete',
  originalFolder?: string,
): Promise<void> {
  const belongs = (path: string) => belongsToRow(path, folder, originalFolder);
  // Canvas file cards can be absent from resolvedLinks even after core Canvas is re-enabled.
  for (let attempt = 0; attempt < 2; attempt++) {
    const boards = canvasFiles(app);
    for (const file of boards.files) {
      if (trashedBoard(file.path, folder, operation)) continue;
      try {
        if (!(await canvasCardPaths(app, file)).some(belongs)) continue;
      } catch (cause) {
        const message = t('rowCanvasUnreadable', { source: file.path });
        if (operation === 'move') throw new RowMoveBlocked(message, { cause });
        throw new Error(message, { cause });
      }
      if (operation === 'move') throw new RowMoveBlocked(t('rowMoveExternalLink', { source: file.path }));
      throw new Error(t('rowDeleteExternalLink', { source: file.path }));
    }
    // Sync may have changed a board already checked while we awaited another one.
    if (boards.current()) return;
  }
  if (operation === 'move') throw new RowMoveBlocked(t('rowFileLinksIndexing'));
  throw new Error(t('rowFileLinksIndexing'));
}

/** vault.rename does not rewrite other notes. Only a unique, basename-only wiki link survives independent of location. */
export function externalFileLink(
  app: App,
  rowPath: string,
  folder: string,
  operation: 'move' | 'delete',
  originalFolder?: string,
): string | null {
  const cache = app.metadataCache;
  let names: Map<string, number> | undefined;
  const belongs = (path: string) => belongsToRow(path, folder, originalFolder);
  // Older staged rows may already have broken absolute links to the former location. Keep the file recoverable.
  if (originalFolder)
    for (const [source, targets] of Object.entries(cache?.unresolvedLinks ?? {})) {
      if (
        source !== rowPath &&
        !trashedBoard(source, folder, operation) &&
        app.vault.getFileByPath(source) &&
        Object.keys(targets).some((path) => belongs(path.split('#')[0]!.replace(/^\//, '')))
      )
        return source;
    }
  for (const [source, targets] of Object.entries(cache?.resolvedLinks ?? {})) {
    if (source === rowPath || trashedBoard(source, folder, operation)) continue;
    const affected = new Map(Object.entries(targets).filter(([path]) => belongs(path)));
    if (!affected.size) continue;
    const file = app.vault.getFileByPath(source);
    if (!file) continue;
    if (operation === 'delete') return source;
    const refs = cache.getFileCache(file);
    for (const ref of [...(refs?.links ?? []), ...(refs?.embeds ?? []), ...(refs?.frontmatterLinks ?? [])]) {
      const path = ref.link.split('#')[0]!.trim();
      const target = cache.getFirstLinkpathDest(path, source);
      if (!target || !affected.has(target.path)) continue;
      if (
        !/^!?\[\[/.test(ref.original) ||
        (path !== target.name && !(target.extension === 'md' && path === target.basename))
      )
        return source;
      if (!names) {
        names = new Map();
        for (const f of app.vault.getFiles()) {
          const name = f.name.toLowerCase();
          names.set(name, (names.get(name) ?? 0) + 1);
        }
      }
      if (names.get(target.name.toLowerCase()) !== 1) return source;
      affected.set(target.path, affected.get(target.path)! - 1);
    }
    // If the two views of Obsidian's cache disagree, the missing link's spelling is unknown.
    if ([...affected.values()].some((count) => count !== 0)) return source;
  }
  return null;
}

/** Check before the first rename or trash. That operation can itself enqueue Obsidian metadata work. */
export function requireRowFileIndex(app: App): void {
  if (app.metadataCache && obsidianIndexing(app)) throw new Error(t('rowFileLinksIndexing'));
}

/** A row may own a folder still used in another note. Keep the row and its files together when deletion is unsafe. */
export function requireUnusedRowFiles(
  app: App,
  rowPath: string,
  folder: string,
  originalFolder?: string,
): void {
  const source = externalFileLink(app, rowPath, folder, 'delete', originalFolder);
  if (source) throw new Error(t('rowDeleteExternalLink', { source }));
}
