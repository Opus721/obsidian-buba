import type { App, TAbstractFile, TFile, TFolder } from 'obsidian';
import { sha256Hex } from '../../core/link/sign.ts';

// Only selected sources and candidates for Undo are read. Keep native copies and bound the memory
// used for large media. Fixed block boundaries give identical stamps for different stream chunk sizes.
const BLOCK = 4 * 1024 * 1024;

async function readStamp(app: App, file: TFile | string, size: number): Promise<string | null> {
  if (size <= BLOCK) {
    const bytes =
      typeof file === 'string' ? await app.vault.adapter.readBinary(file) : await app.vault.readBinary(file);
    return bytes.byteLength === size ? sha256Hex(new Uint8Array(bytes)) : null;
  }
  const url =
    typeof file === 'string' ? app.vault.adapter.getResourcePath(file) : app.vault.getResourcePath(file);
  const response = await window.fetch(url, { cache: 'no-store' });
  if (!response.ok || !response.body) return null;
  const reader = response.body.getReader();
  const block = new Uint8Array(BLOCK);
  const hashes: string[] = [];
  let used = 0;
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > size) return null;
      for (let offset = 0; offset < value.length;) {
        const count = Math.min(BLOCK - used, value.length - offset);
        block.set(value.subarray(offset, offset + count), used);
        offset += count;
        used += count;
        if (used === BLOCK) {
          hashes.push(await sha256Hex(block));
          used = 0;
        }
      }
    }
    if (total !== size) return null;
    if (used) hashes.push(await sha256Hex(block.subarray(0, used)));
    return hashes.join('');
  } finally {
    await reader.cancel();
  }
}

/** Null means verification failed. A missing stamp never authorizes trashing the copy. */
async function fileContent(app: App, file: TFile | string): Promise<string | null> {
  try {
    const path = typeof file === 'string' ? file : file.path;
    const indexed = typeof file === 'string' ? null : file;
    const before = await app.vault.adapter.stat(path);
    if (before?.type !== 'file' || app.vault.getAbstractFileByPath(path) !== indexed) return null;
    const stamp = await readStamp(app, file, before.size);
    const after = await app.vault.adapter.stat(path);
    return after?.type === 'file' &&
      after.size === before.size &&
      after.mtime === before.mtime &&
      app.vault.getAbstractFileByPath(path) === indexed
      ? stamp
      : null;
  } catch {
    return null;
  }
}

/** Include unindexed dotfiles by their bytes. Unknown directories or unreadable content cannot authorize Undo. */
export async function copyContent(app: App, item: TAbstractFile): Promise<string | null> {
  if ('stat' in item) return fileContent(app, item as TFile);
  try {
    const { path } = item;
    const { files, folders } = await app.vault.adapter.list(path);
    const children = new Map((item as TFolder).children.map((child) => [child.path, child]));
    const entries: [string, string][] = [];
    const diskFiles = new Set(files);
    for (const childPath of [...files, ...folders].sort()) {
      const child = children.get(childPath);
      if (child) {
        if (child.parent !== item || app.vault.getAbstractFileByPath(childPath) !== child) return null;
        const content = await copyContent(app, child);
        if (content === null) return null;
        entries.push([child.name, content]);
        children.delete(childPath);
      } else {
        const name = childPath.slice(path.length + 1);
        if (!diskFiles.has(childPath) || childPath !== path + '/' + name || !/^\.(?!\.?$)[^/\\]+$/.test(name))
          return null;
        const content = await fileContent(app, childPath);
        if (content === null) return null;
        entries.push([name, content]);
      }
    }
    if (children.size) return null;
    return 'folder:' + (await sha256Hex(JSON.stringify(entries)));
  } catch {
    return null;
  }
}
