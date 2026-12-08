// The plugin's one ribbon icon (G32). On a phone Obsidian puts the ribbon in the bottom bar's ≡ menu, where it can be
// made the quick action: there it opens the left panel with the tree on the modules' first tab («Bases»,
//                                                                                                          
import type { BubaAssets } from './api.ts';

export interface RibbonDeps {
  /** A phone: the tree in the left panel is the way in, the grid takes the whole screen. */
  phone: boolean;
  assets: Pick<BubaAssets, 'treeTabs' | 'showTreeTab'>;
  /** The tree in the left panel, shown. */
  openTree(): Promise<unknown>;
  /** «Open Buba»: the tree and the grid. */
  openBuba(): Promise<void>;
}

export async function ribbonOpen(deps: RibbonDeps): Promise<void> {
  if (!deps.phone) return deps.openBuba();
  // The registry holds the modules' tabs only: the tree's own («All», «Folders», «Tags») are the tree's.
  const first = deps.assets.treeTabs()[0];
  if (first) deps.assets.showTreeTab(first.id);
  else await deps.openTree();
}
