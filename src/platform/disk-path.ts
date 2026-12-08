// The full path of a vault file on disk, as the system file manager shows it (`D:\Projects\a\b.psd`): on a
// computer from `FileSystemAdapter.getFullPath`; on a phone, where no other app opens it by path, the vault
// path. The adapter is told by its method, not by `instanceof`, so fakes need no class.
import { Platform, type App } from 'obsidian';

function adapterDiskPath(app: App, path: string): string | null {
  const adapter = app.vault.adapter as { getFullPath?: (normalizedPath: string) => string };
  try {
    if (typeof adapter.getFullPath !== 'function') return null;
    return adapter.getFullPath(path);
  } catch {
    return null;
  }
}

export function diskPath(app: App, path: string): string {
  if (!Platform.isDesktopApp) return path;
  return adapterDiskPath(app, path) ?? path;
}

/** Desktop commands requiring a full OS path must distinguish native resolution from the vault-path fallback. */
export function desktopDiskPath(app: App, path: string): string | null {
  if (!Platform.isDesktopApp) return null;
  const full = adapterDiskPath(app, path);
  if (full === null) return null;
  const absolute = Platform.isWin ? /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(full) : full.startsWith('/');
  return absolute ? full : null;
}
