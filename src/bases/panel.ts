//                                                                                                                 
//                                                                                                         
//                                                                                                         
//                                                                                         
import { ItemView, type Plugin, type WorkspaceLeaf } from 'obsidian';
import { t } from '../core/i18n/dict/bases.ts';

export const PANEL_VIEW = 'buba-bases-panel';

class OldBasesPanel extends ItemView {
  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
  }

  override getViewType(): string {
    return PANEL_VIEW;
  }

  override getDisplayText(): string {
    return t('sectionTitle');
  }

  override getIcon(): string {
    return 'library';
  }
}

/** Registers the old panel's view only to close every panel the layout still holds. */
export function retireBasesPanel(plugin: Plugin, signal: AbortSignal): void {
  plugin.registerView(PANEL_VIEW, (leaf) => new OldBasesPanel(leaf));
  plugin.app.workspace.onLayoutReady(() => {
    if (!signal.aborted) plugin.app.workspace.detachLeavesOfType(PANEL_VIEW);
  });
}
