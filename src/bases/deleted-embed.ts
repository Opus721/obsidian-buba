// An embed of a base that was deleted (stage 5): a page holds `![[__buba-data/bases/<id>/<Name>.base]]`; once the
// base folder is in the trash — here, or on another device and brought by Sync — the embed says "Base «Name»
// deleted" instead of Obsidian's offer to create the file. The note is never rewritten: a base brought back from
// the trash shows again. Watched on the page: embeds come and go with every redraw of Obsidian's editor and
// reading view, in any window.
import {
  Notice,
  parseLinktext,
  setIcon,
  TFile,
  TFolder,
  type App,
  type Plugin,
  type Workspace,
  type WorkspaceLeaf,
} from 'obsidian';
import { BASES_DIR, basePaths, locate } from '../core/bases/paths.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { removeIfEmpty } from '../platform/bases/ui/row-delete.ts';

const SELECTOR = `.internal-embed[src*="${BASES_DIR}/"]`;
const MARK = 'buba-base-deleted-embed';

/** The base's name from an embed's path: the `.base` file name without its extension. */
function nameOf(src: string): string {
  const path = src.split('#')[0]!;
  const file = path.slice(path.lastIndexOf('/') + 1);
  return file.endsWith('.base') ? file.slice(0, -'.base'.length) : file;
}

export function watchDeletedEmbeds(plugin: Plugin, signal: AbortSignal): void {
  const { app } = plugin;
  let frame = 0;
  const timers = new Set<number>();
  //                                                                                                         
  //                        
  const docs = new Set<Document>([document]);
  const scan = (): void => {
    frame = 0;
    if (signal.aborted) return;
    for (const doc of docs) if (!doc.defaultView || doc.defaultView.closed) docs.delete(doc);
    for (const el of [...docs].flatMap((d) => [...d.querySelectorAll<HTMLElement>(SELECTOR)])) {
      const src = el.getAttribute('src') ?? '';
      const path = src.split('#')[0]!;
      if (!path.endsWith('.base')) continue;
      const gone = !app.vault.getAbstractFileByPath(path);
      const marked = el.querySelector(`:scope > .${MARK}`);
      if (gone && !marked) {
        el.empty();
        const box = el.createDiv({ cls: MARK });
        // A press on Obsidian's embed of a missing file creates that file: an empty `.base` without a filter
        // in the deleted base's folder, showing every note. The box keeps presses to itself.
        for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick'] as const)
          box.addEventListener(type, (evt) => {
            evt.preventDefault();
            evt.stopPropagation();
          });
        setIcon(box.createSpan(), 'database');
        box.createSpan({ text: t('baseDeletedNamed', { name: nameOf(src) }) });
      } else if (!gone && marked) {
        // Back from the trash: Obsidian draws the embed again on its next render of the note.
        marked.remove();
      }
    }
  };
  const later = (): void => {
    if (!signal.aborted && !frame) frame = window.requestAnimationFrame(scan);
  };
  const watch = new MutationObserver((records) => {
    for (const r of records)
      for (const node of r.addedNodes)
        if (
          node.instanceOf(HTMLElement) &&
          (node.classList.contains('internal-embed') ||
            node.getElementsByClassName('internal-embed').length > 0 ||
            node.closest('.internal-embed'))
        )
          return later();
  });
  const observe = (doc: Document) => {
    docs.add(doc);
    watch.observe(doc.body, { childList: true, subtree: true });
  };
  observe(document);
  plugin.registerEvent(app.workspace.on('window-open', (win) => observe(win.doc)));
  plugin.registerEvent(
    app.vault.on('delete', (f) => {
      if (f.path.startsWith(`${BASES_DIR}/`)) later();
    }),
  );
  app.workspace.onLayoutReady(() => {
    if (signal.aborted) return;
    later();
    // A link to a deleted base followed some other way (a note's own links are stopped: `registerBaseLinks`):
    // Obsidian creates the missing `.base` — empty, in a folder of its own, a core view listing every note (review
    // 5, N4). The file is removed again and the tab says the base is gone.
    plugin.registerEvent(
      app.vault.on('create', (f) => {
        if (signal.aborted || !(f instanceof TFile) || f.extension !== 'base') return;
        const where = locate(f.path);
        if (!where || app.vault.getAbstractFileByPath(basePaths(where.baseId).json)) return;
        const timer = window.setTimeout(() => {
          timers.delete(timer);
          void removeStray(app, f, where.baseId, signal).catch((error: unknown) =>
            console.error('Buba: stray base not removed', error),
          );
        }, STRAY_CHECK_MS);
        timers.add(timer);
      }),
    );
  });
  plugin.register(() => {
    watch.disconnect();
    if (frame) window.cancelAnimationFrame(frame);
    for (const timer of timers) window.clearTimeout(timer);
    timers.clear();
  });
}

/** The `.base` of a deleted base a link names, or `null`: the link leads somewhere that is, or is not a base. */
function deletedBaseOf(app: App, path: string, sourcePath: string): string | null {
  if (!path.endsWith('.base') || !path.startsWith(`${BASES_DIR}/`) || locate(path)?.kind !== 'base')
    return null;
  return app.metadataCache.getFirstLinkpathDest(path, sourcePath) ? null : path;
}

/**
 * A link to a deleted base — left, middle button, Ctrl — says the base is gone at once, in place (review 5B,
 * R5B-7): Obsidian would create the missing `.base` and show it, a core table of every note, until
 * `removeStray` took it away 1–3 s later. Every link a note follows goes through `openLinkText`.
 */
export function registerBaseLinks(
  plugin: Plugin,
  openRowLink: (path: string, sourcePath: string, subpath: string, newTab: boolean) => Promise<void> | null,
): void {
  const ws = plugin.app.workspace as unknown as {
    openLinkText: (this: Workspace, ...args: unknown[]) => Promise<void>;
  };
  const open = ws.openLinkText;
  if (typeof open !== 'function') return;
  const guarded = function (this: Workspace, ...args: unknown[]): Promise<void> {
    const [linktext, sourcePath, newLeaf, viewState] = args;
    if (typeof linktext !== 'string') return open.apply(this, args);
    const { path, subpath } = parseLinktext(linktext);
    const gone = deletedBaseOf(plugin.app, path, typeof sourcePath === 'string' ? sourcePath : '');
    if (gone) {
      new Notice(t('baseDeletedNamed', { name: nameOf(gone) }));
      return Promise.resolve();
    }
    const newTab = newLeaf === true || newLeaf === 'tab';
    if ((!newLeaf || (subpath && newTab)) && !viewState && typeof sourcePath === 'string') {
      const opened = openRowLink(path, sourcePath, subpath, newTab);
      if (opened) return opened;
    }
    return open.apply(this, args);
  };
  ws.openLinkText = guarded;
  plugin.register(() => {
    if (ws.openLinkText === guarded) ws.openLinkText = open;
  });
}

/** How long after its creation a `.base` of no base is looked at again: our own new bases write `base.json` last. */
const STRAY_CHECK_MS = 1_500;

/**
 * Takes away the empty `.base` Obsidian made for a link to a deleted base. The file goes where the vault's «Deleted
 * files» sends files (`fileManager.trashFile`): it is empty, yet it is a file in the vault, and a write that came in
 * after the check above is kept there, not lost. The folder Obsidian made for it is removed only while empty, on disk
 * too (`removeIfEmpty`).
 */
export async function removeStray(
  app: App,
  file: TFile,
  baseId: string,
  signal?: AbortSignal,
): Promise<void> {
  // Still empty and still of no base: not a base being made (ours write `base.json` last) or brought by Sync.
  if (signal?.aborted || file.parent === null || app.vault.getAbstractFileByPath(basePaths(baseId).json))
    return;
  if (file.stat.size > 0 || (await app.vault.read(file)).trim()) return;
  if (signal?.aborted) return;
  const name = nameOf(file.path);
  const leaves: WorkspaceLeaf[] = [];
  app.workspace.iterateAllLeaves((leaf) => {
    if ((leaf.view as { file?: TFile | null }).file === file) leaves.push(leaf);
  });
  const dir = file.parent;
  await app.fileManager.trashFile(file);
  // The folder Obsidian made for it, when nothing else is in it.
  if (dir instanceof TFolder && dir.path !== BASES_DIR) await removeIfEmpty(app, dir.path);
  for (const leaf of leaves) {
    if (signal?.aborted) return;
    await leaf.setViewState({ type: 'empty' });
    if (signal?.aborted) return;
    const box = leaf.view.containerEl.querySelector('.view-content') ?? leaf.view.containerEl;
    const note = (box as HTMLElement).createDiv({ cls: MARK });
    setIcon(note.createSpan(), 'database');
    note.createSpan({ text: t('baseDeletedNamed', { name }) });
  }
  if (!signal?.aborted) new Notice(t('strayBaseRemoved', { name }));
}
