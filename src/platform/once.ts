// What Buba does once per device, as Obsidian's own «said once» flags: a flag in the vault's local storage of this
// device (`App.loadLocalStorage`), never in the vault, so another device that syncs the vault does it on its own.
import type { App, WorkspaceLeaf } from 'obsidian';

/** True the first time it is asked for `key` on this device, false ever after. */
export function firstTimeOnDevice(
  app: Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>,
  key: string,
): boolean {
  if (app.loadLocalStorage(key) === true) return false;
  app.saveLocalStorage(key, true);
  return true;
}

/** What `sideLeafOnce` needs of the workspace. */
export interface SideLeaves {
  getLeavesOfType(type: string): unknown[];
  ensureSideLeaf(
    type: string,
    side: 'left' | 'right',
    options?: { active?: boolean; reveal?: boolean },
  ): Promise<WorkspaceLeaf>;
}

/**
 * Puts a view of `type` in the left sidebar once per device (`key`), without showing it: a sidebar without it gets
 * it, one that has it is left as it is. Closed by the person later, it is not put back. True when it was put. The
 * device is marked once the view is there: a start whose sidebar refused it tries again on the next one.
 */
export async function sideLeafOnce(
  app: Pick<App, 'loadLocalStorage' | 'saveLocalStorage'> & { workspace: SideLeaves },
  key: string,
  type: string,
): Promise<boolean> {
  if (app.loadLocalStorage(key) === true) return false;
  const put = !app.workspace.getLeavesOfType(type).length;
  if (put) await app.workspace.ensureSideLeaf(type, 'left', { active: false, reveal: false });
  app.saveLocalStorage(key, true);
  return put;
}
