import { Menu, Notice, Platform, type App, type MenuItem, type TFile } from 'obsidian';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as inspector } from '../../../core/i18n/dict/inspector.ts';
import { writeClipboardText } from '../../clipboard.ts';
import { desktopDiskPath } from '../../disk-path.ts';
import { menuRow, popHeader, Popover } from './popover.ts';

export function copyChoices(app: App, file: TFile, link: () => string) {
  const path = file.path;
  const full = desktopDiskPath(app, path);
  const choice = (label: string, icon: string, value: () => string, isLink = false) => ({
    label,
    icon,
    async copy(win?: Window) {
      if (file.path !== path || app.vault.getFileByPath(path) !== file) {
        new Notice(t('blockUnavailable'));
        return;
      }
      try {
        await writeClipboardText(value(), win);
        new Notice(isLink ? t('linkCopied') : inspector('pathCopied'));
      } catch (error) {
        new Notice(t('copyFailed', { error: String(error) }));
      }
    },
  });
  return [
    choice(t('pathFromVault'), 'vault', () => path),
    ...(full ? [choice(t('pathFromSystem'), 'hard-drive', () => full)] : []),
    choice(t('internalLink'), 'link', link, true),
  ];
}

/** Obsidian desktop supplies a native submenu on supported builds. Older hosts
 * and mobile can open the same choices as a separate menu on activation. */
export function copyPathMenu(menu: Menu, app: App, anchor: HTMLElement, file: TFile, link: () => string) {
  const choices = copyChoices(app, file, link);
  const fill = (items: Menu) => {
    for (const item of choices)
      items.addItem((i) =>
        i
          .setTitle(item.label)
          .setIcon(item.icon)
          .onClick(() => void item.copy(anchor.win)),
      );
  };
  menu.addItem((item) => {
    item.setTitle(inspector('copyPath')).setIcon('copy');
    const nested = item as MenuItem & { setSubmenu?: () => Menu };
    if (Platform.isDesktopApp && typeof nested.setSubmenu === 'function') {
      fill(nested.setSubmenu());
      return;
    }
    item.onClick((event) => {
      const next = new Menu();
      fill(next);
      const rect = anchor.getBoundingClientRect();
      next.showAtPosition(
        event && 'clientX' in event
          ? { x: event.clientX, y: event.clientY }
          : { x: rect.left, y: rect.bottom },
        anchor.ownerDocument,
      );
    });
  });
}

/** The page and row ellipsis menus are Buba popovers, including inside a row modal. */
export function copyPathRow(parent: Popover, app: App, file: TFile, link: () => string) {
  const label = inspector('copyPath');
  menuRow(parent.el, { icon: 'copy', label, arrow: true }, (anchor) => {
    const child = new Popover(app, anchor, 'buba-base-menu', 272);
    popHeader(child.el, label, () => child.close());
    for (const item of copyChoices(app, file, link)) {
      menuRow(child.el, item, () => {
        const win = anchor.win;
        child.close();
        parent.close();
        void item.copy(win);
      });
    }
    child.place(anchor);
  });
}
