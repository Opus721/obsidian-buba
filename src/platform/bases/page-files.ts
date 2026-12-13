import { TFile, TFolder, type App } from 'obsidian';
import { pageFilesPath } from '../../core/bases/pages.ts';
import { sha256Hex } from '../../core/link/sign.ts';
import type { BubaStorage, FilePassports } from '../../core/storage/types.ts';
import { cleanCache, obsidianIndexing } from './environment.ts';
import { syncBusy } from './start-wait.ts';
import { mentions, recentMarkdown } from './block-attachment.ts';
import { FILE_SIZE_LIMIT } from '../../core/bases/limits.ts';
import { removeEmptyFolder } from './empty-folder.ts';

export type PageFileReferences = Pick<BubaStorage, 'get' | 'onChange'> &
  Partial<Pick<FilePassports, 'referenced'>>;

const buffers = new WeakMap<App, Set<() => string | null>>();
export function trackPageText(app: App, read: () => string | null) {
  const active = buffers.get(app) ?? new Set();
  buffers.set(app, active);
  active.add(read);
  return () => {
    active.delete(read);
  };
}
function liveReference(app: App, page: TFile, file: TFile) {
  for (const read of buffers.get(app) ?? []) if (mentions(file, read() ?? '')) return true;
  let found = false;
  app.workspace.iterateAllLeaves?.((leaf) => {
    const view = leaf.view as { file?: TFile; getViewData?: () => string };
    if (
      !leaf.isDeferred &&
      view.file &&
      view.file !== page &&
      view.getViewData &&
      mentions(file, view.getViewData())
    )
      found = true;
  });
  return found;
}

/** Capture only links of the existing page. After the note reaches trash its reference index can disappear. */
export function pageAttachmentCleanup(
  app: App,
  page: TFile,
  refs: PageFileReferences | undefined,
): ((trash: (file: TFile) => Promise<void>) => Promise<string | null>) | null {
  const since = Date.now() - 5000;
  const root = pageFilesPath(page.basename);
  const folder = app.vault.getAbstractFileByPath(root);
  if (!(folder instanceof TFolder)) return null;
  const cache = app.metadataCache;
  const links = new Set(Object.keys(cache?.resolvedLinks?.[page.path] ?? {}));
  const candidates = folder.children.flatMap((dir) =>
    dir instanceof TFolder && /^[a-f0-9]{24}$/.test(dir.name)
      ? dir.children
          .filter((f): f is TFile => f instanceof TFile && links.has(f.path))
          .map((file) => ({
            file,
            path: file.path,
            fingerprint: dir.name,
            size: file.stat.size,
            mtime: file.stat.mtime,
          }))
      : [],
  );
  const buried = () => !app.vault.getAbstractFileByPath(page.path);
  return async (trash) => {
    if (!refs?.referenced || !cache?.resolvedLinks || !candidates.length || syncBusy(app) || !buried())
      return root;
    if (obsidianIndexing(app) && !(await cleanCache(app, 1000))) return root;
    let changed = false;
    const stop = () => {
      changed = true;
    };
    const events = [app.vault.on('create', stop), app.vault.on('modify', stop), app.vault.on('rename', stop)];
    const off = refs.onChange(stop);
    const kept = new Set<string>();
    const protect = (path: string) => kept.add(path.split('#')[0]!.toLowerCase());
    try {
      for (const source of app.vault.getFiles()) {
        if (source.path === page.path) continue;
        for (const comment of refs.get(source.path).comments)
          for (const target of comment.files ?? []) protect(target);
        const ext = source.extension.toLowerCase();
        if (ext === 'md') {
          const meta = cache.getFileCache(source);
          const recent = await recentMarkdown(app, source, since);
          const text = meta
            ? [...(meta.links ?? []), ...(meta.embeds ?? []), ...(meta.frontmatterLinks ?? [])]
                .map((l) => l.link)
                .join('\n')
            : '';
          for (const { file } of candidates)
            if (mentions(file, text) || (recent !== null && mentions(file, recent))) protect(file.path);
        }
        if (ext === 'canvas' || ext === 'base') {
          let text = await app.vault.read(source);
          if (ext === 'canvas') text = JSON.stringify(JSON.parse(text));
          text = text.toLowerCase();
          for (const { file } of candidates)
            if (text.includes(file.name.toLowerCase()) || text.includes(encodeURI(file.name).toLowerCase()))
              protect(file.path);
        }
      }
      for (const index of [cache.resolvedLinks, cache.unresolvedLinks])
        for (const [source, targets] of Object.entries(index ?? {}))
          if (source !== page.path) for (const path of Object.keys(targets)) protect(path);
      for (const { file, path, fingerprint, size, mtime } of candidates) {
        // Short unresolved links are ambiguous. Keep their possible targets too.
        const parts = path.toLowerCase().split('/');
        if (
          parts.some((_, i) => kept.has(parts.slice(i).join('/'))) ||
          kept.has(file.basename.toLowerCase()) ||
          size > FILE_SIZE_LIMIT ||
          refs.referenced?.(path)
        )
          continue;
        if (changed || !buried() || syncBusy(app) || obsidianIndexing(app)) return root;
        if (app.vault.getFileByPath(path) !== file || file.stat.size !== size || file.stat.mtime !== mtime)
          continue;
        const digest = await sha256Hex(new Uint8Array(await app.vault.readBinary(file)));
        if (
          !changed &&
          buried() &&
          !syncBusy(app) &&
          !obsidianIndexing(app) &&
          digest.startsWith(fingerprint) &&
          app.vault.getFileByPath(path) === file &&
          file.stat.size === size &&
          file.stat.mtime === mtime &&
          !liveReference(app, page, file)
        )
          await trash(file);
      }
      let retained = false;
      for (const dir of folder.children.slice()) {
        if (dir instanceof TFolder && /^[a-f0-9]{24}$/.test(dir.name) && !dir.children.length)
          await removeEmptyFolder(app.vault.adapter, dir.path);
        else retained = true;
      }
      if (!retained) await removeEmptyFolder(app.vault.adapter, root);
      return retained ? root : null;
    } catch (error) {
      console.warn('Buba: page attachment cleanup could not be verified', root, error);
      return root;
    } finally {
      for (const ref of events) app.vault.offref(ref);
      off();
    }
  };
}
