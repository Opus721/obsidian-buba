import type { App, TFile } from 'obsidian';
import {
  appendMarkdownBlock,
  markdownBlockAt,
  takeMarkdownBlock,
  type MarkdownBlock,
} from '../../core/bases/markdown-blocks.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import { blockLink } from '../../core/bases/page-block.ts';
import { referenceMark, sectionTarget } from '../../core/bases/child-blocks.ts';
import { linkLabel, rewriteLinks, rewriteMdLinks } from '../../core/bases/links.ts';
import { t } from '../../core/i18n/dict/bases.ts';

export interface BlockMove {
  file: TFile;
  text: string;
  block: MarkdownBlock;
  childId?: string;
  target?: TFile;
  label?: string;
  current: () => boolean;
  flush: () => Promise<void>;
  ready?: (destination: TFile) => boolean;
  checkSource?: (source: string) => void;
  viewLink?: () => Promise<string>;
}

export function requireMove(valid: unknown): asserts valid {
  if (!valid) throw new Error(t('insertPlaceChanged'));
}

const lf = (text: string) => text.replace(/\r\n/g, '\n');

/** Editor offsets count one character per line break. A row stamp can also change the hidden header. */
export function savedBlock(request: BlockMove, source: string) {
  const before = splitNote(request.text),
    saved = splitNote(source);
  requireMove(lf(saved.body) === before.body);
  const offset = request.block.from - before.front.length;
  requireMove(offset >= 0);
  let from = saved.front.length + offset;
  for (let i = saved.front.length; i < from; i++) if (source[i] === '\r' && source[i + 1] === '\n') from++;
  const block = markdownBlockAt(source, from);
  requireMove(
    block &&
      block.from === from &&
      block.kind === request.block.kind &&
      lf(source.slice(block.from, block.to)) === request.text.slice(request.block.from, request.block.to),
  );
  return block;
}

/** Preserve the same file when a short/relative link would resolve differently
 * from the destination. Never move a linked file or rewrite a code sample. */
function blockContent(app: App, request: BlockMove, destination: TFile, block: MarkdownBlock, raw: string) {
  const source = request.file;
  if (block.kind === 'code' || block.kind === 'math' || block.kind === 'comment') return raw;
  const resolve = (path: string, owner: TFile) =>
    app.metadataCache.getFirstLinkpathDest?.(path, owner.path) ?? app.vault.getFileByPath(path);
  const first = raw.split('\n')[0]!;
  const link = blockLink(first);
  const file = link && resolve(link.path, source);
  if (file === destination) throw new Error(t('insertPlaceChanged'));
  let content = raw;
  if (
    !request.childId &&
    file &&
    link &&
    sectionTarget(file.path) &&
    !link.alias?.startsWith(referenceMark)
  ) {
    const suffix = link.target.slice(link.path.length);
    content =
      (link.expanded ? '!' : '') +
      '[[' +
      link.path +
      suffix +
      '|' +
      referenceMark +
      linkLabel(link.alias || request.label || file.basename) +
      ']]' +
      raw.slice(first.length);
  }
  if (source.parent === destination.parent) return content;
  const safePath = (path: string) => {
    const original = resolve(path, source),
      next = resolve(path, destination);
    if (original === next && (original || !/^\.{1,2}\//.test(path))) return null;
    requireMove(original && resolve(original.path, destination) === original);
    return original.path;
  };
  // Only rewrite standalone embeds. A relative target in a composite block may
  // be literal Markdown; refuse ambiguous moves rather than changing those bytes.
  const standalone = block.kind === 'embed' || block.kind === 'image';
  const updated = rewriteMdLinks(
    rewriteLinks(content, (p, title) => {
      const full = safePath(p);
      return full ? [full, title] : null;
    }),
    safePath,
  );
  requireMove(standalone || updated === content);
  return updated;
}

/** Publish the destination before retiring the exact source occurrence. On
 * failure restore only our own unchanged writes, keeping concurrent edits. */
export async function transferBlock(
  app: App,
  request: BlockMove,
  dest: TFile,
  source: string,
  target: string,
  block: MarkdownBlock,
  finish?: () => Promise<void>,
) {
  const vault = app.vault,
    file = request.file;
  const srcPath = file.path,
    dstPath = dest.path;
  const valid = () => vault.getFileByPath(srcPath) === file && vault.getFileByPath(dstPath) === dest;
  const targetValid = () =>
    request.ready?.(dest) !== false &&
    (!request.target || vault.getFileByPath(request.target.path) === request.target);
  const cut = takeMarkdownBlock(source, block);
  requireMove(cut);
  const line = request.viewLink ? await request.viewLink() : null;
  const raw = line ? line + cut.content.slice(cut.content.split('\n')[0]!.length) : cut.content;
  const content = blockContent(app, request, dest, block, raw);
  if (block.kind === 'embed' && blockLink(content)) {
    for (const match of target.matchAll(/^.+$/gm)) {
      if (match[0].trim() === content.trim() && markdownBlockAt(target, match.index)?.kind === 'embed')
        throw new Error(t('blockAlreadyThere'));
    }
  }
  const added = appendMarkdownBlock(target, content, block.kind);
  requireMove(added !== null && added !== target && valid() && targetValid() && request.current());
  let inserted = false,
    removed = false;
  try {
    await vault.process(dest, (current) => {
      requireMove(valid() && targetValid() && request.current() && current === target);
      inserted = true;
      return added;
    });
    requireMove((await vault.read(dest)) === added);
    await vault.process(file, (current) => {
      requireMove(valid() && targetValid() && request.current() && current === source);
      request.checkSource?.(current);
      removed = true;
      return cut.remaining;
    });
    requireMove(valid() && targetValid() && (await vault.read(dest)) === added);
    await finish?.();
  } catch (error) {
    // A rejected I/O operation can already have reached disk. Never remove
    // the only surviving copy if restoring the source is uncertain.
    if (!valid()) throw new Error(t('blockMoveConflict'));
    if (removed) {
      await vault.process(file, (current) => {
        if (current === source) return current;
        if (current !== cut.remaining) throw new Error(t('blockMoveConflict'));
        return source;
      });
    }
    if (inserted)
      await vault.process(dest, (current) => {
        if (current === target) return current;
        if (current !== added) throw new Error(t('blockMoveConflict'));
        return target;
      });
    throw error;
  }
}
