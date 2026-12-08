// Tag commands: "Create tag…" opens the same dialog as the "+" of the «Tags» section header, the "All tags" menu
// item (tag-menu.ts) and the "+" of «All tags»; "Open untagged files" opens the "Untagged" source in the grid, like clicking its tree row.
// Without storage (journals failed to load) or without the "Untagged" source the commands are unavailable.
// They are registered by the src/assets/commands.ts hub, not by the tags entry point (tags/index.ts).
import type { Plugin } from 'obsidian';
import { t } from '../../core/i18n/dict/tags.ts';
import type { TagStorage } from '../../core/storage/types.ts';
import { TAGS_SECTION, type BubaAssets } from '../api.ts';
import { openNewTag } from './tag-menu.ts';
import { tagSearchText } from './search-text.ts';

const UNTAGGED = { kind: 'untagged' } as const;

export function registerTagCommands(
  plugin: Plugin,
  assets: BubaAssets,
  storage: () => TagStorage | undefined,
): void {
  //                                                                                                              
  // tags» search text, as the "+" of its row.
  assets.registerTreeButton({
    id: 'new-tag',
    icon: 'plus',
    title: t('newTag'),
    order: 10,
    section: TAGS_SECTION,
    run: () => {
      const current = storage();
      if (current) openNewTag(plugin.app, current, null, tagSearchText(assets));
    },
  });
  plugin.addCommand({
    id: 'new-tag',
    name: t('commandNewTag'),
    icon: 'plus',
    checkCallback: (checking) => {
      const current = storage();
      if (!current) return false;
      if (!checking) openNewTag(plugin.app, current, null);
      return true;
    },
  });
  plugin.addCommand({
    id: 'open-untagged',
    name: t('commandOpenUntagged'),
    icon: 'tag',
    checkCallback: (checking) => {
      if (!assets.gridSource(UNTAGGED.kind)) return false;
      if (!checking) void assets.openGrid(UNTAGGED);
      return true;
    },
  });
}
