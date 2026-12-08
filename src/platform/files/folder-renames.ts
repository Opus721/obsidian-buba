// Folder renames `[from, to]` in order, one list per plugin, tracked from module load: views built later than a
// rename (a deferred grid tab, the tree in a phone drawer opened for the first time, a background sidebar tab)
// carry their saved state across it. Obsidian builds such a view only when it is first shown (`leaf.isDeferred`),
// and its saved state still names the old paths.
import { TFolder, type Plugin } from 'obsidian';

export type Renames = readonly (readonly [string, string])[];

const folderRenames = new WeakMap<Plugin, Renames>();

/** The plugin's folder renames since the first call (at module load), in order. */
export function renamesOf(plugin: Plugin): Renames {
  const known = folderRenames.get(plugin);
  if (known) return known;
  const renames: [string, string][] = [];
  folderRenames.set(plugin, renames);
  plugin.registerEvent(
    plugin.app.vault.on('rename', (file, oldPath) => {
      if (file instanceof TFolder) renames.push([oldPath, file.path]);
    }),
  );
  return renames;
}
