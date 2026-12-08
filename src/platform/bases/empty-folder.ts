import { Platform, type DataAdapter } from 'obsidian';

/** Desktop Obsidian internals verified in app.js 1.15.1; the public mobile rmdir ignores recursive=false. */
interface EmptyFolderAdapter {
  fsPromises?: { rmdir?: (full: string) => Promise<void> };
  getFullPath?: (path: string) => string;
  reconcileInternalFile?: (path: string) => Promise<void>;
}

/**
 * Cosmetic cleanup only: remove one physically empty directory, never its contents. Unknown/mobile adapters keep
 * it. Listing includes hidden files; the OS non-recursive rmdir also refuses a file arriving after that listing.
 * Callers retain their own path allowlist and decide separately whether an explicit user deletion needs a trash.
 */
export async function removeEmptyFolder(adapter: Pick<DataAdapter, 'list'>, path: string): Promise<boolean> {
  const desktop = adapter as EmptyFolderAdapter;
  if (
    !Platform.isDesktopApp ||
    !desktop.fsPromises?.rmdir ||
    !desktop.getFullPath ||
    !desktop.reconcileInternalFile
  )
    return false;
  try {
    const listed = await adapter.list(path);
    if (listed.files.length || listed.folders.length) return false;
    await desktop.fsPromises.rmdir(desktop.getFullPath(path));
    try {
      await desktop.reconcileInternalFile(path);
    } catch (error) {
      // The directory is already gone: do not send its stale indexed handle to the trash after a reconcile failure.
      console.warn('Buba: empty folder removed, index refresh failed', path, error);
    }
    return true;
  } catch {
    // Keep a nonempty, unavailable or concurrently changed directory. Cleanup must not undo a successful restore.
    return false;
  }
}
