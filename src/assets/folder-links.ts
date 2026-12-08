import { Notice, type App, type Menu, type Plugin, type TFolder } from 'obsidian';
import { t } from '../core/i18n/dict/tree.ts';
import { writeClipboardText } from '../platform/clipboard.ts';
import { ownTitle } from '../platform/menu-title.ts';

const FOLDER_LINK_ACTION = 'buba-folder';

export function addCopyFolderLink(menu: Menu, app: App, folder: TFolder): void {
  menu.addItem((item) =>
    item
      .setSection('action')
      .setTitle(ownTitle(t('copyFolderLink')))
      .setIcon('link')
      .onClick((event) => copyFolderLink(app, folder, event?.view ?? undefined)),
  );
}

async function copyFolderLink(app: App, folder: TFolder, targetWindow?: Window): Promise<void> {
  try {
    const vault = encodeURIComponent(app.vault.getName());
    const path = encodeURIComponent(folder.path);
    await writeClipboardText(`obsidian://${FOLDER_LINK_ACTION}?vault=${vault}&folder=${path}`, targetWindow);
    new Notice(t('folderLinkCopied'));
  } catch (error) {
    console.error('Buba: folder link not copied', error);
    new Notice(t('folderLinkCopyFailed'));
  }
}

export function registerFolderLinks(plugin: Plugin, openFolder: (path: string) => Promise<void>): void {
  const { vault, workspace } = plugin.app;
  plugin.registerObsidianProtocolHandler(FOLDER_LINK_ACTION, ({ folder: path }) => {
    if (!path) return;
    // Obsidian routes the URL to its vault. Wait for restored tabs when the URL launches the app.
    workspace.onLayoutReady(() => {
      const folder = vault.getFolderByPath(path);
      if (!folder) {
        new Notice(t('folderLinkMissing', { path }));
        return;
      }
      void openFolder(folder.path).catch((error: unknown) => {
        console.error('Buba: folder link not opened', error);
        new Notice(t('folderLinkOpenFailed', { path }));
      });
    });
  });
}
