// The inline toolbar addresses only its own occurrence in the surrounding editor.
import type { App } from 'obsidian';
import { t } from '../core/i18n/dict/bases.ts';
import { menuRow, Popover } from '../platform/bases/ui/popover.ts';
import { BASE_ICON, openEntry, section } from './section-actions.ts';
import { inlineBaseActions } from './markdown-block-menu.ts';

export function openEmbedMenu(
  app: App,
  anchor: HTMLElement,
  baseId: string,
  more?: (pop: Popover) => void,
): void {
  const entry = section()?.service.node(baseId)?.entry;
  const occurrence = inlineBaseActions(anchor);
  const pop = new Popover(app, anchor, 'buba-base-menu', 240);
  menuRow(pop.el, { icon: BASE_ICON, label: t('openBase') }, () => {
    pop.close();
    if (occurrence) occurrence.open();
    else if (entry) void openEntry(entry);
  });
  if (occurrence)
    menuRow(pop.el, { icon: 'file-text', label: t('blockCompact') }, () => {
      pop.close();
      occurrence.collapse();
    });
  if (occurrence?.move)
    menuRow(pop.el, { icon: 'folder-input', label: t('itemMoveTo') }, () => {
      pop.close();
      occurrence.move?.();
    });
  more?.(pop);
}
