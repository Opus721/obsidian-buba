// Filesystem capability port: injected native primitives on desktop/Node. No runtime Node import in the plugin.
// A host without realpath/lstat/exclusive publication supplies no adapter and transfers stay unavailable.
import type { DataAdapter } from 'obsidian';
import { sha256Hex, toHex } from '../../../../core/link/sign.ts';
import { IMAGE_HEADER_LIMITS } from '../../../../core/media/image-headers.ts';
import { extensionOf, MediaError, requireMedia, type MediaRef } from './protocol.ts';

type NativeFs = Pick<
  typeof import('node:fs/promises'),
  'realpath' | 'lstat' | 'mkdir' | 'open' | 'link' | 'unlink'
>;
type NativePath = Pick<typeof import('node:path'), 'resolve' | 'relative' | 'join' | 'isAbsolute' | 'sep'>;
type Stat = Awaited<ReturnType<NativeFs['lstat']>>;
export interface MediaBinaryReader {
  read(path: string, maxBytes: number): Promise<Uint8Array>;
}
export interface MediaBinaryFiles extends MediaBinaryReader {
  revision(path: string): Promise<string>;
  materialize(
    directory: string,
    ref: MediaRef,
    bytes: Uint8Array,
    check: () => void,
  ): Promise<{ path: string; created: boolean }>;
}
export function relativeMediaPath(value: string): string {
  requireMedia(
    typeof value === 'string' &&
      value.length > 0 &&
      value.length <= 2048 &&
      !value.startsWith('/') &&
      !value.includes(String.fromCharCode(92)),
    'path',
    'A relative normalized media path is required',
  );
  for (const part of value.split('/')) {
    requireMedia(
      part.length > 0 &&
        part.length <= 255 &&
        part !== '.' &&
        part !== '..' &&
        !/[ .]$/.test(part) &&
        !/[<>:"|?*]/.test(part) &&
        ![...part].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) &&
        !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      'path',
      'Unsafe media path component',
    );
  }
  return value;
}
/** Public desktop/mobile DataAdapter read surface only. It grants no publication or native writer capability.
 * stat/readBinary cannot lock a path or stream-limit allocation; callers supply the known manifest size,
 * recheck returned length/metadata, hash the actual returned bytes, and reread after a visible mutation.
 */
export class DataAdapterMediaReader implements MediaBinaryReader {
  readonly #adapter: Pick<DataAdapter, 'stat' | 'readBinary'>;
  constructor(adapter: Pick<DataAdapter, 'stat' | 'readBinary'>) {
    this.#adapter = adapter;
  }
  async read(relative: string, maxBytes: number): Promise<Uint8Array> {
    relativeMediaPath(relative);
    requireMedia(
      Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= IMAGE_HEADER_LIMITS.bytes,
      'bytes',
      'Invalid bounded media read',
    );
    const first = await this.#adapter.stat(relative);
    requireMedia(
      first?.type === 'file' && Number.isSafeInteger(first.size) && first.size >= 0 && first.size <= maxBytes,
      'bytes',
      'Missing or oversized media file',
    );
    // Copy metadata: a platform adapter may reuse its own mutable Stat object.
    const initial = { ...first };
    const data = await this.#adapter.readBinary(relative);
    const last = await this.#adapter.stat(relative);
    requireMedia(
      last?.type === 'file' &&
        last.size === initial.size &&
        last.mtime === initial.mtime &&
        last.ctime === initial.ctime &&
        data.byteLength === initial.size &&
        data.byteLength <= maxBytes,
      'changed',
      'Media file changed while reading',
    );
    return new Uint8Array(data).slice();
  }
}
const sameFile = (a: Stat, b: Stat): boolean =>
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.size === b.size &&
  a.mtimeMs === b.mtimeMs &&
  a.ctimeMs === b.ctimeMs;
const sameInode = (a: Stat, b: Stat): boolean => a.dev === b.dev && a.ino === b.ino;
const codeOf = (error: unknown): string => (error as { code?: string } | null)?.code ?? '';

export class NativeMediaFiles implements MediaBinaryFiles {
  readonly #fs: NativeFs;
  readonly #path: NativePath;
  readonly #root: string;
  #canonical: string | undefined;
  constructor(root: string, fs: NativeFs, path: NativePath) {
    requireMedia(path.isAbsolute(root), 'path', 'The media filesystem root must be absolute');
    this.#root = path.resolve(root);
    this.#fs = fs;
    this.#path = path;
  }
  async #checked(
    relative: string,
    kind: 'file' | 'directory',
    missing = false,
  ): Promise<{ path: string; stat: Stat | null }> {
    relativeMediaPath(relative);
    const rootStat = await this.#fs.lstat(this.#root);
    requireMedia(
      rootStat.isDirectory() && !rootStat.isSymbolicLink(),
      'path',
      'Media root is not a real directory',
    );
    const root = await this.#fs.realpath(this.#root);
    if (this.#canonical === undefined) this.#canonical = root;
    requireMedia(root === this.#canonical, 'path', 'Media root changed while transferring');
    const parts = relative.split('/');
    let current = this.#root;
    for (let index = 0; index < parts.length; index++) {
      current = this.#path.join(current, parts[index]!);
      let stat: Stat;
      try {
        stat = await this.#fs.lstat(current);
      } catch (error) {
        if (missing && codeOf(error) === 'ENOENT')
          return { path: this.#path.resolve(this.#root, ...parts), stat: null };
        throw error;
      }
      requireMedia(!stat.isSymbolicLink(), 'path', 'Symlink or junction in a media path');
      const real = await this.#fs.realpath(current);
      const inside = this.#path.relative(root, real);
      requireMedia(
        !this.#path.isAbsolute(inside) && inside !== '..' && !inside.startsWith(`..${this.#path.sep}`),
        'path',
        'Media path leaves its filesystem root',
      );
      requireMedia(
        index < parts.length - 1 || kind === 'directory' ? stat.isDirectory() : stat.isFile(),
        'path',
        'Unexpected media path type',
      );
      if (index === parts.length - 1) return { path: current, stat };
    }
    throw new MediaError('path', 'Empty media path');
  }
  async read(relative: string, maxBytes: number): Promise<Uint8Array> {
    requireMedia(
      Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= IMAGE_HEADER_LIMITS.bytes,
      'bytes',
      'Invalid bounded media read',
    );
    const checked = await this.#checked(relative, 'file');
    requireMedia(
      checked.stat && checked.stat.size <= maxBytes,
      'bytes',
      'Media file exceeds the permitted size',
    );
    const handle = await this.#fs.open(checked.path, 'r');
    try {
      const first = await handle.stat();
      const opened = await this.#checked(relative, 'file');
      requireMedia(
        opened.stat && sameFile(checked.stat, first) && sameFile(opened.stat, first),
        'changed',
        'Media file changed before reading',
      );
      const bytes = new Uint8Array(Number(first.size));
      let offset = 0;
      while (offset < bytes.length) {
        const part = await handle.read(bytes, offset, bytes.length - offset, offset);
        requireMedia(part.bytesRead > 0, 'changed', 'Media file shrank while reading');
        offset += part.bytesRead;
      }
      const extra = await handle.read(new Uint8Array(1), 0, 1, offset);
      const last = await handle.stat(),
        current = await this.#checked(relative, 'file');
      requireMedia(
        extra.bytesRead === 0 && current.stat && sameFile(first, last) && sameFile(last, current.stat),
        'changed',
        'Media file changed while reading',
      );
      return bytes;
    } finally {
      await handle.close();
    }
  }
  async revision(relative: string): Promise<string> {
    const { stat } = await this.#checked(relative, 'file');
    requireMedia(stat, 'source', 'Missing media file');
    return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].map(String).join(':');
  }
  async #directory(relative: string, check: () => void): Promise<void> {
    const parts = relativeMediaPath(relative).split('/');
    for (let n = 1; n <= parts.length; n++) {
      const part = parts.slice(0, n).join('/');
      const checked = await this.#checked(part, 'directory', true);
      if (!checked.stat) {
        check();
        try {
          await this.#fs.mkdir(checked.path);
        } catch (error) {
          if (codeOf(error) !== 'EEXIST') throw error;
        }
      }
      await this.#checked(part, 'directory');
    }
  }
  async materialize(
    directory: string,
    ref: MediaRef,
    bytes: Uint8Array,
    check: () => void,
  ): Promise<{ path: string; created: boolean }> {
    requireMedia(
      bytes.byteLength === ref.bytes && (await sha256Hex(bytes)) === ref.sha256,
      'hash',
      'Materialization requires the verified original bytes',
    );
    check();
    await this.#directory(directory, check);
    const final = relativeMediaPath(`${directory}/${ref.sha256}.${extensionOf(ref.mime)}`);
    const current = await this.#checked(final, 'file', true);
    if (current.stat) {
      const existing = await this.read(final, IMAGE_HEADER_LIMITS.bytes);
      requireMedia(
        (await sha256Hex(existing)) === ref.sha256,
        'conflict',
        'The destination contains different bytes; it was left unchanged',
      );
      check();
      return { path: final, created: false };
    }
    const temporary = relativeMediaPath(
      `${directory}/.buba-media-${ref.sha256}-${toHex(crypto.getRandomValues(new Uint8Array(16)))}.part`,
    );
    const target = await this.#checked(temporary, 'file', true);
    check();
    const handle = await this.#fs.open(target.path, 'wx', 0o600);
    let made: Stat | null = null;
    try {
      made = await handle.stat();
      check();
      await handle.writeFile(bytes);
      await handle.sync();
      made = await handle.stat();
      await handle.close();
      const from = await this.#checked(temporary, 'file');
      requireMedia(from.stat && sameFile(from.stat, made), 'changed', 'Temporary media file was replaced');
      requireMedia(
        (await sha256Hex(await this.read(temporary, IMAGE_HEADER_LIMITS.bytes))) === ref.sha256,
        'hash',
        'Temporary media bytes changed',
      );
      const to = await this.#checked(final, 'file', true);
      check();
      let created = false;
      try {
        // Atomic no-replace publication: unlike rename(), link() never overwrites an existing changed/user file.
        await this.#fs.link(from.path, to.path);
        created = true;
      } catch (error) {
        if (codeOf(error) !== 'EEXIST') throw error;
      }
      requireMedia(
        (await sha256Hex(await this.read(final, IMAGE_HEADER_LIMITS.bytes))) === ref.sha256,
        'conflict',
        'The destination contains different bytes; it was left unchanged',
      );
      check();
      return { path: final, created };
    } finally {
      await handle.close().catch(() => {});
      // Only our created inode containing the verified original (or its partial-write prefix) is eligible for
      // cleanup. An edited/replaced staging file and every published binary remain untouched.
      try {
        const now = await this.#checked(temporary, 'file');
        if (made && now.stat && sameInode(made, now.stat)) {
          const partial = await this.read(temporary, bytes.byteLength);
          if (partial.every((value, index) => value === bytes[index])) {
            const fresh = await this.#checked(temporary, 'file');
            if (fresh.stat && sameFile(now.stat, fresh.stat)) await this.#fs.unlink(fresh.path);
          }
        }
      } catch {
        /* A swapped/edited staging file is preserved rather than deleting someone else's bytes. */
      }
    }
  }
}
