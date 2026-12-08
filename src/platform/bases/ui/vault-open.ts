// Opening a vault file that is not a row or a page: in a tab, as Obsidian does — except a program, a script or a
// shortcut. A file without a view of Obsidian's goes to the system's default app, and Windows runs `.hta`, `.url`,
// `.lnk`, `.reg` and the like without Obsidian's «Run executable file?» (src/core/viewer/executable.ts). A row's
// link, a comment link from a web page (`obsidian://buba-comment`), a «Files» value or a comment's attachment may
// name such a file, so the module never hands one out: a notice names it, and the file stays as it is
//                                           
import { Notice, type App, type PaneType, type TFile } from 'obsidian';
import { t } from '../../../core/i18n/dict/bases.ts';
import { mayRunAsProgram } from '../../../core/viewer/executable.ts';

/** Opens `file` in the leaf `pane` gives; a program is refused with a notice. */
export async function openVaultFile(app: App, file: TFile, pane: PaneType | boolean): Promise<void> {
  if (mayRunAsProgram(file.name)) {
    new Notice(t('programNotOpened', { name: file.name }));
    return;
  }
  await app.workspace.getLeaf(pane).openFile(file);
}
