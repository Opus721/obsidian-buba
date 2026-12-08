// Actual publication capability, derived from the running Obsidian adapter. A binary reader is not a writer.
import { FileSystemAdapter, Platform, type App } from 'obsidian';
import { NativeMediaFiles, relativeMediaPath, type MediaBinaryReader } from './filesystem.ts';

export interface NativeDeviceMediaFiles {
  files: NativeMediaFiles;
  verificationReader: MediaBinaryReader;
}
type NativeFs = ConstructorParameters<typeof NativeMediaFiles>[1];
type NativePath = ConstructorParameters<typeof NativeMediaFiles>[2];
type DesktopAdapter = FileSystemAdapter & { fsPromises?: NativeFs };
const slash = (value: string) => value.replaceAll('\\', '/').replace(/\/+$/, '');
/** Narrow rooted path port, not a general filesystem resolver. Obsidian resolves every validated relative path;
 * canonical realpath/lstat checks remain inside NativeMediaFiles. Any changed adapter root fails closed. */
function adapterPaths(adapter: FileSystemAdapter, root: string): NativePath {
  const prefix = slash(root);
  const absolute = (value: string) =>
    value.startsWith('/') || /^[a-z]:[\\/]/i.test(value) || /^\\\\[^\\]+\\[^\\]+/.test(value);
  const full = (relative: string) => {
    relativeMediaPath(relative);
    const resolved = adapter.getFullPath(relative);
    if (!absolute(resolved) || slash(resolved) !== `${prefix}/${relative}`)
      throw new Error('media-adapter-root-changed');
    return resolved;
  };
  return {
    sep: '/',
    isAbsolute: absolute,
    resolve: (...parts) => {
      if (slash(parts[0] ?? '') !== prefix) throw new Error('media-adapter-root');
      return parts.length === 1 ? root : full(parts.slice(1).join('/'));
    },
    join: (...parts) => {
      const parent = slash(parts[0] ?? '');
      const relative =
        parent === prefix ? '' : parent.startsWith(prefix + '/') ? parent.slice(prefix.length + 1) : null;
      if (relative === null) throw new Error('media-adapter-root');
      return full([relative, ...parts.slice(1)].filter(Boolean).join('/'));
    },
    relative: (from, to) => {
      const parent = slash(from),
        child = slash(to);
      return child === parent ? '' : child.startsWith(parent + '/') ? child.slice(parent.length + 1) : '..';
    },
  };
}
/** Desktop's real vault root + Electron's Node primitives provide exclusive no-replace publication.
 * Like row-delete.ts, the desktop host supplies fsPromises/getFullPath; no Node module is imported or required.
 * The public mobile DataAdapter has readBinary/stat, but no equivalent checked exclusive publication port. */
export function nativeDeviceMediaFiles(app: App): NativeDeviceMediaFiles | null {
  if (!Platform.isDesktopApp || !(app.vault.adapter instanceof FileSystemAdapter)) return null;
  try {
    const adapter = app.vault.adapter as DesktopAdapter;
    const fs = adapter.fsPromises;
    if (
      !fs ||
      !['realpath', 'lstat', 'mkdir', 'open', 'link', 'unlink'].every(
        (key) => typeof fs[key as keyof typeof fs] === 'function',
      )
    )
      return null;
    const root = adapter.getBasePath(),
      path = adapterPaths(adapter, root);
    if (
      typeof root !== 'string' ||
      !path.isAbsolute(root) ||
      typeof adapter.getFullPath !== 'function' ||
      typeof app.vault.adapter.readBinary !== 'function' ||
      typeof app.vault.adapter.stat !== 'function'
    )
      return null;
    const files = new NativeMediaFiles(root, fs, path);
    // Post-write and restart verification retain the same canonical ancestor/symlink checks as publication.
    return { files, verificationReader: files };
  } catch {
    return null;
  }
}
