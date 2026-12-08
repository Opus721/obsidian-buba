import { Menu, Notice, type TFile } from 'obsidian';
import { obsidianUrl } from '../../../core/bases/screens.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { showRowMenu, type RowMenuAt } from '../../row-menus.ts';
import { openThread, rowComments } from './comments.ts';
import { saveToRowFolder } from './files.ts';
import { deleteRows } from './row-delete.ts';
import { moveRowsTo } from './row-move.ts';
import type { Db } from './db.ts';
import type { RowsController } from './row-select.ts';

export function rowActionsMenu(
  at: RowMenuAt,
  file: TFile,
  db: Db,
  rows: RowsController,
  actions: {
    newTab(file: TFile): void;
    duplicate(files: readonly TFile[]): void;
    canSubitem(file: TFile): boolean;
    subitem(file: TFile): void;
  },
  extra?: (menu: Menu) => void,
): void {
  // A row among several chosen: the menu acts on all of them (A3).
  const chosen = rows.selection.has(file.path) ? rows.chosenFiles() : [];
  if (chosen.length > 1) {
    const many = new Menu();
    many.addItem((i) => i.setTitle(t('rowsChosen', { count: chosen.length })).setDisabled(true));
    if (rows.writable(chosen)) {
      many.addItem((i) =>
        i
          .setTitle(t('itemDuplicate'))
          .setIcon('copy')
          .onClick(() => void actions.duplicate(chosen)),
      );
      if (rows.commonDb(chosen))
        many.addItem((i) =>
          i
            .setTitle(t('moveTo'))
            .setIcon('folder-input')
            .onClick(() => rows.moveChosen(chosen)),
        );
      many.addSeparator();
      many.addItem((i) =>
        i
          .setTitle(t('deleteRow'))
          .setIcon('trash-2')
          .setWarning(true)
          .onClick(() => rows.deleteChosen(chosen)),
      );
    }
    showRowMenu(many, at);
    return;
  }
  const m = new Menu();
  m.addItem((i) =>
    i
      .setTitle(t('open'))
      .setIcon('panel-top-open')
      .onClick(() => db.openRow(file)),
  );
  m.addItem((i) =>
    i
      .setTitle(t('itemOpenNewTab'))
      .setIcon('file-plus-2')
      .onClick(() => void actions.newTab(file)),
  );
  extra?.(m);
  // «Edit property» and «Comment», as in Notion's row menu (audit 31.10).
  if (!db.baseLocked()) {
    const r = at.row.getBoundingClientRect();
    const point = 'evt' in at ? { x: at.evt.clientX, y: at.evt.clientY } : { x: r.left + 24, y: r.bottom };
    m.addItem((i) =>
      i
        .setTitle(t('editPropertyOfAll'))
        .setIcon('pencil')
        .onClick(() => rows.editProperty([file], point, at.row)),
    );
  }
  if (rowComments())
    m.addItem((i) =>
      i
        .setTitle(t('rowComment'))
        .setIcon('message-square')
        .onClick(() => {
          const anchor = at.row.querySelector<HTMLElement>('.buba-base-title') ?? at.row;
          openThread(db.app, anchor, file.path, async (files) =>
            (await saveToRowFolder(db, file, files)).map((f) => f.path),
          );
          // Typing at once, as Notion's «Comment» puts the caret in the new comment.
          window.setTimeout(
            () =>
              anchor.doc.querySelector<HTMLElement>('.buba-base-thread-pop .buba-composer-field')?.focus(),
            0,
          );
        }),
    );
  if (actions.canSubitem(file))
    m.addItem((i) =>
      i
        .setTitle(t('addSubitem'))
        .setIcon('list-tree')
        .onClick(() => void actions.subitem(file)),
    );
  m.addSeparator();
  m.addItem((i) =>
    i
      .setTitle(t('copyLink'))
      .setIcon('link')
      .onClick(() => void copy(db.rowLink(file))),
  );
  m.addItem((i) =>
    i
      .setTitle(t('copyUrl'))
      .setIcon('globe')
      .onClick(() => void copy(obsidianUrl(db.app.vault.getName(), file.path, db.rowNumber(file)))),
  );
  // At once, with «Undo» in the notice (row-delete.ts); a locked base does not offer it (RI-1).
  if (!db.baseLocked()) {
    m.addItem((i) =>
      i
        .setTitle(t('itemDuplicate'))
        .setIcon('copy')
        .onClick(() => void actions.duplicate([file])),
    );
    m.addItem((i) =>
      i
        .setTitle(t('moveTo'))
        .setIcon('folder-input')
        .onClick(() => moveRowsTo(db.app, db.store, [file], () => rows.refocus())),
    );
    m.addSeparator();
    m.addItem((i) =>
      i
        .setTitle(t('deleteRow'))
        .setIcon('trash-2')
        .setWarning(true)
        .onClick(() => {
          if (!db.rowRefused()) deleteRows(db.app, db.store, [file], () => rows.refocus());
        }),
    );
  }
  showRowMenu(m, at);
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    new Notice(t('linkCopied'));
  } catch (error) {
    new Notice(t('copyFailed', { error: String(error) }));
  }
}
