// Notes that land in a base's `rows/` without a row id become rows (review 2A, N2): Obsidian's own "New" in a
// base view (it names the note "Untitled"), a note moved there in the explorer, an agent's file. The note gets
// `buba-id`, an id seeded by the base, the path and the note's text (the same note gives the same file on every
// device, review 3, P-8; two different notes of one path give two rows, review 4, NEW-1), a creation date only if
// the note has one, its file name as title and alias, and is renamed to its id, as rows are named. Links to it
// are rewritten by the module, as the migration does: wiki links to `[[id|old name]]`, Markdown links keep their
// form and text and point to `<id>.md` (review 4, NEW-2). The rename is the vault's own (`vault.rename`), so
// Obsidian never asks "Update links?" in the middle of the person's work (review 3, D3). Nothing else is
// touched: other notes, files and folders of the base stay as they are.
import { getLinkpath, parseYaml, TFile, TFolder, type App, type EventRef } from 'obsidian';
import { isId, newId } from '../../core/bases/ids.ts';
import { linkLabel, rewriteLinks, rewriteMdLinks } from '../../core/bases/links.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import { BASES_DIR, basePaths, locateAny, rowPath } from '../../core/bases/paths.ts';
import { NewerBase, newerAt } from './read-only.ts';
import { rowFormat } from '../../core/bases/row-format.ts';
import { newerTextAt, RowFormatLatches, rowFormatOfText } from './row-format.ts';
import type { Backups } from './backup.ts';
import {
  adoption,
  adoptionSeed,
  ID_KEY,
  SERVICE_KEYS,
  titleOf,
  type Frontmatter,
} from '../../core/bases/row.ts';

/** Candidate ids tried before a random one: more notes of one path in one base than this is not a real case. */
const CANDIDATES = 50;

/** Quiet time after the last change of a note before it is adopted: whoever made it finishes writing first. */
const SETTLE_MS = 800;

export class RowAdopter {
  readonly #app: App;
  readonly #backups: Backups | null;
  readonly #timers = new Map<string, number>();
  readonly #busy = new Set<string>();
  #unwatchFormats: (() => void) | null = null;

  readonly #newer: (baseId: string) => boolean;
  /** The collection root whose rows this adopter looks after (engine.md E6): each module adopts its own. */
  readonly #root: string;

  /**
   * `backups` — the notes whose links are rewritten are copied first (platform/bases/backup.ts); `newer` — a base of a
   * newer Buba, whose notes this build does not adopt (base.ts `BASES_FORMAT`).
   */
  constructor(
    app: App,
    backups: Backups | null = null,
    newer: (baseId: string) => boolean = () => false,
    root: string = BASES_DIR,
  ) {
    this.#app = app;
    this.#backups = backups;
    this.#newer = newer;
    this.#root = root;
  }

  /** Follows metadata changes of notes in `rows/` folders. */
  watch(register: (ref: EventRef) => void): void {
    this.#unwatchFormats?.();
    this.#unwatchFormats = RowFormatLatches.of(this.#app).onChange(() => this.scan());
    register(this.#app.metadataCache.on('changed', (file) => this.#later(file)));
    register(this.#app.vault.on('rename', (file) => file instanceof TFile && this.#later(file)));
  }

  /** Every note in every base's `rows/` (at start, once the metadata cache is ready). */
  scan(): void {
    const root = this.#app.vault.getAbstractFileByPath(this.#root);
    if (!(root instanceof TFolder)) return;
    for (const dir of root.children) {
      const rows = this.#app.vault.getAbstractFileByPath(basePaths(dir.name, this.#root).rows);
      if (rows instanceof TFolder) for (const f of rows.children) if (f instanceof TFile) this.#later(f);
    }
  }

  stop(): void {
    this.#unwatchFormats?.();
    this.#unwatchFormats = null;
    for (const t of this.#timers.values()) window.clearTimeout(t);
    this.#timers.clear();
  }

  #later(file: TFile): void {
    if (file.extension !== 'md' || this.#locate(file.path)?.kind !== 'row') return;
    window.clearTimeout(this.#timers.get(file.path));
    this.#timers.set(
      file.path,
      window.setTimeout(() => {
        this.#timers.delete(file.path);
        void this.#adopt(file).catch((e: unknown) =>
          console.error(`Buba: ${file.path} not adopted as a row`, e),
        );
      }, SETTLE_MS),
    );
  }

  async #adopt(file: TFile): Promise<void> {
    const formats = RowFormatLatches.of(this.#app);
    await formats.ready();
    const where = this.#locate(file.path);
    if (where?.kind !== 'row' || this.#busy.has(file.path) || this.#newer(where.baseId)) return;
    if (formats.held(this.#root, where.baseId)) return;
    if (this.#app.vault.getAbstractFileByPath(file.path) !== file) return;
    // Not read yet: the cache reports the note when it has.
    const cache = this.#app.metadataCache.getFileCache(file);
    if (!cache) return;
    if (isId(cache.frontmatter?.[ID_KEY])) return;
    // The note's text as found is part of the seed: two different "Untitled.md" of two devices, two rows.
    const text = await this.#app.vault.read(file);
    if (formats.see(this.#root, where.baseId, rowFormatOfText(text))) return;
    // The properties as the file holds them, not as the cache last read them: the id is seeded by what is written
    // (its creation date), the same on a device whose cache is fresh and on one whose cache is stale — two devices
    // adopting one note make one row (review r3 of b2-stamps). `null` — a block YAML cannot read: not a new note, a
    // row whose stamp line Sync kept twice, put right by the store in one write of its own (store.ts `#repairStamps`);
    // adopted now, its properties would be rewritten over it (quotes and line ends lost on a first indexing).
    const fm = propertiesOf(text);
    if (fm === null || isId(fm[ID_KEY])) return;
    const plan = adoption(fm, file.basename, adoptionSeed(where.baseId, file.path, text), isId);
    // A row as it is (a 1970 creation time in it is removed at start with a copy: repair.ts `repairCreated`).
    if (!plan) return;
    // The path as it is now: the rename changes `file.path`, and the next note of this name must be adopted too.
    const busy = file.path;
    this.#busy.add(busy);
    try {
      let id = plan.id;
      if (plan.rename)
        for (let n = 0; ; n++) {
          id = n < CANDIDATES ? plan.candidate(n) : newId();
          const there = this.#app.vault.getFileByPath(rowPath(where.baseId, id, this.#root));
          if (!there) break;
          // The same note adopted on another device, its file brought by Sync before the removal of this copy:
          // Sync finishes the job; adopting this copy again would make a second row.
          if (await this.#sameNote(there, file)) return;
        }
      const oldName = file.basename;
      const oldPath = file.path;
      const links = plan.rename ? this.#linksTo(file) : new Map<string, Set<string>>();
      const write = async () => {
        await this.#app.fileManager.processFrontMatter(file, (f: Frontmatter) => {
          if (formats.see(this.#root, where.baseId, rowFormat(f))) throw new NewerBase(where.baseId);
          plan.apply(f, id);
        });
        if (!plan.rename) return;
        if (formats.see(this.#root, where.baseId, rowFormatOfText(await this.#app.vault.read(file)))) return;
        await this.#app.vault.rename(file, rowPath(where.baseId, id, this.#root));
        await this.#relink(links, oldPath, file.path, id, oldName);
      };
      // Other notes' text is rewritten only after their copy is written; a new row of its own needs none.
      const others = [...links.keys()].filter((p) => p !== oldPath);
      if (!others.length || !this.#backups) return await write();
      await this.#backups.around(
        'adopt',
        oldName,
        [basePaths(where.baseId, this.#root).rows],
        async (backup) => {
          await backup.keep([oldPath, ...others]);
          await write();
        },
      );
    } finally {
      this.#busy.delete(busy);
    }
  }

  /** What a path is in this adopter's root; a registered root's collections only (`locateAny`). */
  #locate(path: string) {
    const at = locateAny(path);
    return at?.root === this.#root ? at : null;
  }

  /** `row` is `note` adopted elsewhere: the same text, values and title. */
  async #sameNote(row: TFile, note: TFile): Promise<boolean> {
    const values = (f: TFile) => {
      const fm = this.#app.metadataCache.getFileCache(f)?.frontmatter ?? {};
      return JSON.stringify(
        Object.entries(fm)
          .filter(([k]) => !SERVICE_KEYS.has(k))
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    };
    const noteFm = this.#app.metadataCache.getFileCache(note)?.frontmatter;
    const rowFm = this.#app.metadataCache.getFileCache(row)?.frontmatter;
    if (titleOf(rowFm) !== titleOf(noteFm, note.basename) || values(row) !== values(note)) return false;
    const [a, b] = await Promise.all([this.#app.vault.cachedRead(row), this.#app.vault.cachedRead(note)]);
    return splitNote(a).body === splitNote(b).body;
  }

  /** Notes linking to `file`, with each link path as written there that leads to it (before the rename). */
  #linksTo(file: TFile): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    const { metadataCache } = this.#app;
    for (const [source, dests] of Object.entries(metadataCache.resolvedLinks)) {
      const from = dests[file.path] ? this.#app.vault.getFileByPath(source) : null;
      if (!from) continue;
      const cache = metadataCache.getFileCache(from);
      const paths = new Set<string>();
      for (const ref of [
        ...(cache?.links ?? []),
        ...(cache?.embeds ?? []),
        ...(cache?.frontmatterLinks ?? []),
      ]) {
        const path = getLinkpath(ref.link).trim();
        if (metadataCache.getFirstLinkpathDest(path, source) === file) {
          paths.add(path);
          // A Markdown link is matched by its target as written too, `%20` and all.
          const raw = /\]\((<[^>\n]+>|[^)\s]+)/.exec(ref.original)?.[1];
          if (raw) paths.add(getLinkpath(raw.replace(/^<|>$/g, '')).trim());
        }
      }
      if (paths.size) out.set(source, paths);
    }
    return out;
  }

  /** Links found by `#linksTo` become `[[id|label]]`, the label as written or the old name, as the migration. */
  async #relink(
    links: Map<string, Set<string>>,
    oldPath: string,
    newPath: string,
    id: string,
    oldName: string,
  ): Promise<void> {
    for (const [source, paths] of links) {
      const file = this.#app.vault.getFileByPath(source === oldPath ? newPath : source);
      //                                                                                 
      if (!file || newerAt(this.#app, file.path) !== null) continue;
      try {
        // Wiki links become `[[id|label]]`; Markdown links keep their form and text, pointing to `<id>.md`.
        await this.#app.vault.process(file, (text) => {
          if (newerTextAt(this.#app, file.path, text)) return text;
          return rewriteMdLinks(
            rewriteLinks(text, (path, label) => (paths.has(path) ? [id, label ?? linkLabel(oldName)] : null)),
            (path) => (paths.has(path) ? `${id}.md` : null),
          );
        });
      } catch (error) {
        console.error(`Buba: links in ${file.path} not rewritten to the adopted row ${id}`, error);
      }
    }
  }
}

/**
 * The properties a note's text holds: its block read as YAML; `{}` without one (or an empty one); `null` when YAML
 * cannot read it.
 */
function propertiesOf(text: string): Frontmatter | null {
  const { front } = splitNote(text);
  if (!front) return {};
  try {
    const props: unknown = parseYaml(
      front.replace(/^---[ \t]*\r?\n/, '').replace(/---[ \t]*(?:\r?\n)?$/, ''),
    );
    if (props === null || props === undefined) return {};
    return typeof props === 'object' && !Array.isArray(props) ? (props as Frontmatter) : null;
  } catch {
    return null;
  }
}
