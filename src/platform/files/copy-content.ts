import type { App, TAbstractFile, TFile, TFolder } from 'obsidian';
import { sha256Hex } from '../../core/link/sign.ts';

// Only selected sources and candidates for Undo are read. Keep native copies and bound the memory
// used for large media. Fixed block boundaries give identical stamps for different stream chunk sizes.
const BLOCK = 4 * 1024 * 1024;

async function readStamp(app: App, file: TFile, size: number): Promise<string | null> {
  if (size <= BLOCK) {
    const bytes = await app.vault.readBinary(file);
    return bytes.byteLength === size ? sha256Hex(new Uint8Array(bytes)) : null;
  }
  const response = await window.fetch(app.vault.getResourcePath(file), { cache: 'no-store' });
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
async function fileContent(app: App, file: TFile): Promise<string | null> {
  try {
    const { path } = file;
    const before = await app.vault.adapter.stat(path);
    if (before?.type !== 'file' || app.vault.getAbstractFileByPath(path) !== file) return null;
    const stamp = await readStamp(app, file, before.size);
    const after = await app.vault.adapter.stat(path);
    return after?.type === 'file' &&
      after.size === before.size &&
      after.mtime === before.mtime &&
      app.vault.getAbstractFileByPath(path) === file
      ? stamp
      : null;
  } catch {
    return null;
  }
}

/** A folder includes names, empty folders and each file's bytes. If Obsidian cannot see all of
 * its disk children, the folder still copies normally but cannot be proven safe to trash. */
export async function copyContent(app: App, item: TAbstractFile): Promise<string | null> {
  if ('stat' in item) return fileContent(app, item as TFile);
  try {
    const { path } = item;
    const { files, folders } = await app.vault.adapter.list(path);
    const children = new Map((item as TFolder).children.map((child) => [child.path, child]));
    const entries: [string, string][] = [];
    if (files.length + folders.length !== children.size) return null;
    for (const childPath of [...files, ...folders].sort()) {
      const child = children.get(childPath);
      if (!child || child.parent !== item || app.vault.getAbstractFileByPath(childPath) !== child)
        return null;
      const content = await copyContent(app, child);
      if (content === null) return null;
      entries.push([child.name, content]);
    }
    return 'folder:' + (await sha256Hex(JSON.stringify(entries)));
  } catch {
    return null;
  }
}
