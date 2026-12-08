// «Restore bases data from a copy» (data safety before the move from Notion): a command with Obsidian's own suggest
// list of the copies (platform/bases/backup.ts), newest first, then a confirmation that names how many files are
// written back and how many go to the trash, and the files changed since the change, which are left as they are (a row
// note among them gets back the properties the change touched that still hold what it left), and the files a person
// or Sync added while the change ran, left too. The files as they are now are copied before, so a restore can be
// restored in its turn. While the list or the window is open no old copy goes to the trash (`Backups.use`).
import { Notice, SuggestModal, TFile, type App, type Plugin } from 'obsidian';
import { t } from '../core/i18n/dict/bases.ts';
import { restoreOrder, type RestorePlan } from '../core/bases/backup.ts';
import { confirmLines, restoredNotice } from '../core/bases/restore-text.ts';
import { BackupRefused, START_KINDS, type BackupEntry, type Backups } from '../platform/bases/backup.ts';
import { confirm } from './section-actions.ts';

const when = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

class BackupPick extends SuggestModal<BackupEntry> {
  readonly #entries: readonly BackupEntry[];
  readonly #chosen: (entry: BackupEntry) => void;
  readonly #closed: () => void;

  constructor(
    app: App,
    entries: readonly BackupEntry[],
    chosen: (entry: BackupEntry) => void,
    closed: () => void,
  ) {
    super(app);
    this.#entries = entries;
    this.#chosen = chosen;
    this.#closed = closed;
    this.setPlaceholder(t('restorePick'));
  }

  override onClose(): void {
    super.onClose();
    this.#closed();
  }

  getSuggestions(query: string): BackupEntry[] {
    const q = query.trim().toLowerCase();
    return this.#entries.filter(
      (e) => !q || `${when(e.backup.made)} ${e.backup.label}`.toLowerCase().includes(q),
    );
  }

  renderSuggestion(entry: BackupEntry, el: HTMLElement): void {
    const b = entry.backup;
    el.addClass('buba-menu-option-lines');
    el.createDiv({ cls: 'buba-menu-option-title', text: `${when(b.made)} — ${b.label || b.kind}` });
    el.createEl('small', {
      cls: 'buba-menu-option-detail',
      text: entry.refused.length
        ? t('restoreRefusedNote')
        : b.done
          ? t('restoreItemNote', {
              changed: b.changed.length,
              created: b.created.length,
              removed: b.removed.length,
            })
          : t('restoreUnfinished', { kept: Object.keys(b.kept).length }),
    });
  }

  onChooseSuggestion(entry: BackupEntry): void {
    this.#chosen(entry);
  }
}

/** How many file names a window or a notice spells out. */
const NAMES_SHOWN = 8;

/** A file as the person knows it: a row or page by its title, another file by its name. */
function nameOf(app: App, path: string): string {
  const file = app.vault.getAbstractFileByPath(path);
  const title: unknown =
    file instanceof TFile ? app.metadataCache.getFileCache(file)?.frontmatter?.title : null;
  if (typeof title === 'string' && title.trim()) return title.trim();
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.endsWith('.md') ? name.slice(0, -3) : name;
}

function folderList(dirs: readonly string[]): string {
  const shown = dirs.slice(0, NAMES_SHOWN).map((d) => `«${d}»`);
  if (dirs.length > NAMES_SHOWN) shown.push(t('restoreMore', { count: dirs.length - NAMES_SHOWN }));
  return shown.join(', ');
}

function names(app: App, paths: readonly string[]): string[] {
  const out = paths.slice(0, NAMES_SHOWN).map((p) => `«${nameOf(app, p)}»`);
  if (paths.length > NAMES_SHOWN) out.push(t('restoreMore', { count: paths.length - NAMES_SHOWN }));
  return out;
}

/** The window for a copy that names a path it may not touch: what and why, nothing restored. */
function refused(paths: readonly string[]): void {
  const shown =
    paths.slice(0, 3).join(', ') +
    (paths.length > 3 ? ` ${t('restoreMore', { count: paths.length - 3 })}` : '');
  new Notice(t('restoreRefused', { paths: shown }), 0);
}

/** The window for a chosen copy; `release` — called once the window is closed or the restore ended. */
async function ask(app: App, backups: Backups, entry: BackupEntry, release: () => void): Promise<void> {
  let open = false;
  try {
    if (entry.refused.length) return refused(entry.refused);
    let plan: RestorePlan;
    try {
      plan = await backups.plan(entry);
    } catch (error) {
      if (error instanceof BackupRefused) return refused(error.paths);
      throw error;
    }
    const later = names(app, plan.later);
    const partial = plan.partial ?? [];
    const arrived = plan.arrived ?? [];
    if (!plan.write.length && !plan.trash.length && !plan.move.length && !partial.length)
      return void new Notice(
        [
          plan.later.length
            ? t('restoreNothingLater', { count: plan.later.length, names: later.join(', ') })
            : t('restoreNothing'),
          ...(arrived.length
            ? [t('restoreArrivedLeft', { count: arrived.length, names: names(app, arrived).join(', ') })]
            : []),
        ].join(' '),
        plan.later.length || arrived.length ? 15_000 : undefined,
      );
    confirm(
      app,
      t('restoreTitle', { time: when(entry.backup.made) }),
      confirmLines(
        plan,
        START_KINDS.has(entry.backup.kind) ? (backups.holdNote(entry, plan) ?? t('restoreHoldNote')) : null,
        folderList,
      ),
      t('restoreButton'),
      () =>
        void backups
          .restore(entry)
          .then((r) => {
            const notice = restoredNotice(r, (paths) => names(app, paths).join(', '));
            new Notice(notice.text, notice.sticky ? 0 : 10_000);
          })
          .catch((error: unknown) => {
            console.error('Buba: restore from a copy failed', error);
            new Notice(t('restoreFailed', { error: String(error) }), 0);
          })
          .finally(release),
      [
        ...names(
          app,
          partial.map((p) => p.path),
        ).map((n) => t('restorePartialItem', { name: n })),
        ...later,
        ...names(app, arrived).map((n) => t('restoreArrivedItem', { name: n })),
      ],
      release,
    );
    open = true;
  } catch (error) {
    console.error('Buba: restore plan unavailable', error);
    new Notice(t('restoreFailed', { error: String(error) }), 0);
  } finally {
    if (!open) release();
  }
}

export function registerRestore(plugin: Plugin, backups: Backups): void {
  plugin.addCommand({
    id: 'bases-restore-backup',
    name: t('restoreCommand'),
    callback: () =>
      void backups.list().then((entries) => {
        if (!entries.length) return void new Notice(t('restoreNone'));
        //                                                                                                      
        const picking = backups.use();
        // The owner's copies first; the agents' text copies, as many as their calls, after them.
        new BackupPick(
          plugin.app,
          restoreOrder(entries),
          (entry) => void ask(plugin.app, backups, entry, backups.use()),
          picking,
        ).open();
      }),
  });
}
