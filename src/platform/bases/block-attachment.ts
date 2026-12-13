import { getFrontMatterInfo, parseYaml, type App, type TFile } from 'obsidian';
import { blockLink } from '../../core/bases/page-block.ts';
import { FILE_SIZE_LIMIT } from '../../core/bases/limits.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import { pageFilesPath, pageIdOf } from '../../core/bases/pages.ts';
import { locate, rowFilesDir, safeName } from '../../core/bases/paths.ts';
import { rowFormat, unsupportedRowFormat } from '../../core/bases/row-format.ts';
import { sha256Hex } from '../../core/link/sign.ts';
import { coreSetting } from '../core-settings.ts';
import { copyContent } from '../files/copy-content.ts';
import { cleanCache, obsidianIndexing } from './environment.ts';
import type { PageFileReferences } from './page-files.ts';
import { refuseBaseAt } from './read-only.ts';
import { syncBusy } from './start-wait.ts';

/** Only the exact layouts written by savePageFiles and saveToRowFolder. No disk I/O on menu open. */
export function isOwnedAttachment(owner: TFile, file: TFile): boolean {
  if (['md', 'canvas', 'base'].includes(file.extension.toLowerCase())) return false;
  const page = pageIdOf(owner.path);
  if (page && safeName(page, '') === page) {
    const hash = file.path.split('/').at(-2);
    return (
      !!hash &&
      /^[a-f0-9]{24}$/.test(hash) &&
      file.path === pageFilesPath(page) + '/' + hash + '/' + file.name
    );
  }
  const row = locate(owner.path);
  return (
    row?.kind === 'row' && !!row.rowId && file.path === rowFilesDir(row.baseId, row.rowId) + '/' + file.name
  );
}

/** Obsidian can insert either wiki or Markdown embeds, depending on the vault's link preferences. */
export function attachmentEmbed(app: App, owner: TFile, line: string): TFile | null {
  const wiki = blockLink(line);
  let path = wiki?.expanded ? wiki.path : '';
  if (!path) {
    const raw = /^!\[[^\]\n]*\]\((<[^>\n]+>|[^()\s]+)(?:\s+"[^"\n]*")?\)$/.exec(line.trim())?.[1];
    if (!raw) return null;
    try {
      path = decodeURIComponent(raw.replace(/^<|>$/g, '').split('#')[0]!);
    } catch {
      return null;
    }
  }
  if (!path || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) return null;
  return app.metadataCache.getFirstLinkpathDest(path, owner.path);
}

function normalized(value: string): string {
  return value.normalize().toLowerCase();
}

function decoded(value: string): string {
  return value.replace(/(?:%[a-f0-9]{2})+/gi, (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
}

/** Keep ambiguous short links, including unresolved ones and links with fragments or a partial path. */
function possibleTarget(file: TFile, link: string): boolean {
  const path = decoded(link.split(/[|#]/)[0]!).trim().replace(/\\/g, '/');
  const name = normalized(path.split('/').at(-1)!);
  return name === normalized(file.name) || name === normalized(file.basename);
}

export function mentions(file: TFile, text: string): boolean {
  const name = normalized(file.name);
  if (normalized(text).includes(name) || normalized(decoded(text)).includes(name)) return true;
  for (const match of text.matchAll(/\[\[([^|\]#\n]+)/g)) if (possibleTarget(file, match[1]!)) return true;
  return false;
}

function referenced(app: App, owner: TFile, file: TFile, saved: boolean): boolean {
  const cache = app.metadataCache;
  if (!cache?.resolvedLinks || !cache.unresolvedLinks) return true;
  const path = normalized(file.path);
  for (const [source, targets] of Object.entries(cache.resolvedLinks)) {
    // The owner's one stale edge can survive its own save. Its complete current text is checked separately.
    for (const [target, count] of Object.entries(targets))
      if (normalized(target) === path && (source !== owner.path || count !== 1)) return true;
  }
  for (const targets of Object.values(cache.unresolvedLinks))
    if (Object.keys(targets).some((link) => possibleTarget(file, link))) return true;
  let unsaved = false;
  app.workspace.iterateAllLeaves((leaf) => {
    if (leaf.isDeferred) return;
    const view = leaf.view as { file?: TFile; getViewData?: () => string };
    if (!saved && view.file === owner) return;
    if (
      view.file &&
      ['md', 'canvas', 'base'].includes(view.file.extension.toLowerCase()) &&
      view.getViewData &&
      mentions(file, view.getViewData())
    )
      unsaved = true;
  });
  return unsaved;
}

// The cache can lag a new note or a save made while the confirmation was open.
// Check the Markdown itself for those notes, including empty cache placeholders.
export async function recentMarkdown(app: App, source: TFile, since: number) {
  const meta = app.metadataCache.getFileCache(source);
  if (!meta || !Object.keys(meta).length || Math.max(source.stat.mtime, source.stat.ctime) >= since)
    return app.vault.read(source);
  return null;
}

async function otherUses(
  app: App,
  owner: TFile,
  file: TFile,
  refs: PageFileReferences,
  since: number,
): Promise<boolean> {
  for (const source of app.vault.getFiles()) {
    for (const comment of refs.get(source.path).comments)
      if (comment.files?.some((path) => possibleTarget(file, path))) return true;
    const ext = source.extension.toLowerCase();
    // Canvas cards may not appear in resolvedLinks even after the Canvas plugin has been enabled again.
    if (ext === 'canvas' || ext === 'base') {
      let text = await app.vault.read(source);
      if (ext === 'canvas' && text.trim()) {
        const board: unknown = JSON.parse(text);
        if (
          !board ||
          typeof board !== 'object' ||
          Array.isArray(board) ||
          ('nodes' in board && !Array.isArray(board.nodes))
        )
          return true;
        text = JSON.stringify(board);
      }
      if (mentions(file, text)) return true;
    } else if (ext === 'md' && source !== owner) {
      // The per-note cache may already contain a newly added link before resolvedLinks catches up.
      const meta = app.metadataCache.getFileCache(source);
      const recent = await recentMarkdown(app, source, since);
      if (recent !== null && mentions(file, recent)) return true;
      if (!meta) continue;
      for (const links of [meta.embeds, meta.links, meta.frontmatterLinks]) {
        for (const { link } of links ?? []) {
          if (!possibleTarget(file, link)) continue;
          const target = app.metadataCache.getFirstLinkpathDest(link.split('#')[0]!, source.path);
          if (!target || target === file) return true;
        }
      }
    }
  }
  return false;
}

type Commit = { since: number; savedText: string; current: () => boolean; before: string | null };

function trashOption(app: App) {
  try {
    const mode = coreSetting(app, 'trashOption');
    return mode === 'local' || mode === 'system' || mode === 'none' ? mode : null;
  } catch {
    return null;
  }
}

/** Run only at the Remove action and again after a confirmed, flushed edit. Any doubt preserves the bytes. */
async function exclusive(
  app: App,
  owner: TFile,
  file: TFile,
  refs: PageFileReferences | undefined,
  commit?: Commit,
): Promise<boolean> {
  const { vault } = app;
  const {
    path,
    stat: { size, mtime, ctime },
  } = file;
  const source = owner.path;
  let changed = false;
  const stop = () => {
    changed = true;
  };
  const stable = () =>
    !changed &&
    !syncBusy(app) &&
    !obsidianIndexing(app) &&
    owner.path === source &&
    vault.getFileByPath(source) === owner &&
    file.path === path &&
    vault.getFileByPath(path) === file &&
    file.stat.size === size &&
    file.stat.mtime === mtime &&
    file.stat.ctime === ctime &&
    (!commit || commit.current());
  if (
    !refs?.referenced ||
    !isOwnedAttachment(owner, file) ||
    syncBusy(app) ||
    !trashOption(app) ||
    size > FILE_SIZE_LIMIT
  )
    return false;
  if (obsidianIndexing(app) && (!commit || !(await cleanCache(app, 1000)))) return false;
  if (!stable() || refs.referenced(path)) return false;
  if (!commit && app.metadataCache.resolvedLinks?.[source]?.[path] !== 1) return false;
  const off = refs.onChange(stop);
  const events = [
    vault.on('create', stop),
    vault.on('modify', stop),
    vault.on('delete', stop),
    vault.on('rename', stop),
  ];
  try {
    const disk = (await vault.read(owner)).replace(/\r\n/g, '\n');
    const head = getFrontMatterInfo(disk);
    const fm: unknown = head.exists && parseYaml(head.frontmatter);
    if (
      !fm ||
      typeof fm !== 'object' ||
      !('buba-id' in fm) ||
      fm['buba-id'] !== owner.basename ||
      unsupportedRowFormat(rowFormat(fm)) ||
      mentions(file, head.frontmatter)
    )
      return false;
    if (
      commit &&
      (splitNote(disk).body !== splitNote(commit.savedText).body ||
        mentions(file, disk) ||
        mentions(file, commit.savedText))
    )
      return false;
    if (await otherUses(app, owner, file, refs, commit?.since ?? Date.now() - 5000)) return false;
    if (pageIdOf(source)) {
      // The page directory stores a prefix of the whole-file digest, not the chunked stamp for rows.
      const bytes = await vault.readBinary(file);
      if (bytes.byteLength !== size) return false;
      const hash = await sha256Hex(new Uint8Array(bytes));
      if (!hash.startsWith(path.split('/').at(-2)!)) return false;
    } else if (commit && (!commit.before || (await copyContent(app, file)) !== commit.before)) return false;
    refuseBaseAt(app, source, 'row-write');
    if (referenced(app, owner, file, !!commit) || refs.referenced(path) || !stable()) return false;
    if (!commit) return true;
    // No await between the final checks and Obsidian's own deletion according to its confirmed setting.
    await app.fileManager.trashFile(file);
    return !vault.getAbstractFileByPath(path);
  } finally {
    for (const ref of events) vault.offref(ref);
    off();
  }
}

export async function attachmentAction(
  app: App,
  owner: TFile,
  file: TFile,
  text: string,
  from: number,
  to: number,
  refs: PageFileReferences | undefined,
): Promise<'link' | 'shared' | 'trash'> {
  if (!isOwnedAttachment(owner, file)) return 'link';
  try {
    const line = text.slice(from, to);
    if (!line.trimStart().startsWith('!')) return 'link';
    if (attachmentEmbed(app, owner, line) !== file || mentions(file, text.slice(0, from) + text.slice(to)))
      return 'shared';
    return (await exclusive(app, owner, file, refs)) ? 'trash' : 'shared';
  } catch {
    return 'shared';
  }
}

/** Await ready before preflight so even a large row's copy is identified before confirmation. Call once after save. */
export function prepareAttachmentTrash(
  app: App,
  owner: TFile,
  file: TFile,
  refs: PageFileReferences | undefined,
) {
  const {
    path,
    stat: { size, mtime, ctime },
  } = file;
  const source = owner.path;
  const since = Date.now() - 5000;
  const option = trashOption(app);
  const eligible =
    !!refs?.referenced &&
    !!option &&
    size <= FILE_SIZE_LIMIT &&
    isOwnedAttachment(owner, file) &&
    app.metadataCache?.resolvedLinks?.[source]?.[path] === 1 &&
    app.vault.getFileByPath(source) === owner &&
    app.vault.getFileByPath(path) === file;
  const before = eligible && !pageIdOf(source) ? copyContent(app, file) : null;
  const ready = before ? before.then((hash) => !!hash) : Promise.resolve(eligible);
  let used = false;
  const trash = async (savedText: string, stillCurrent: () => boolean): Promise<boolean> => {
    if (used || !eligible) return false;
    used = true;
    const current = () =>
      file.path === path &&
      owner.path === source &&
      file.stat.size === size &&
      file.stat.mtime === mtime &&
      file.stat.ctime === ctime &&
      trashOption(app) === option &&
      stillCurrent();
    try {
      if (!(await ready) || !current()) return false;
      return await exclusive(app, owner, file, refs, { since, savedText, current, before: await before });
    } catch {
      return false;
    }
  };
  return Object.assign(trash, { ready, option });
}
