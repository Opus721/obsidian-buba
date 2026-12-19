//                                                                                          
// `__buba-data/pages/`, read from Obsidian's metadata cache; bases come from the store; the order of each
// parent's children is a small JSON file `pages/order/<parent>.json`. Everything follows vault events, so a page
// or base made on another device appears when Sync brings it, without a reload. Writes: a new page or base, a
// rename, a move, a copy, a delete — where the vault sends deleted files — and the clean-up of a base's orphans.
import {
  normalizePath,
  Notice,
  parseYaml,
  stringifyYaml,
  TFile,
  TFolder,
  getLinkpath,
  type App,
  type DataAdapter,
  type EventRef,
  type TAbstractFile,
} from 'obsidian';
import {
  findOrphans,
  type BaseSize,
  type FilesDir,
  type Orphan,
  type SchemaFile,
} from '../../core/bases/cleanup.ts';
import { linkLabel, rewriteLinks, rewriteMdLinks } from '../../core/bases/links.ts';
import { baseEmbed, baseFileName, newBase } from '../../core/bases/new-base.ts';
import {
  newPageFrontmatter,
  orderParentOf,
  orderPath,
  ORDER_DIR,
  PAGES_DIR,
  parentOf,
  pageEntry,
  pageIdOf,
  pagePath,
  PARENT_KEY,
  type SectionEntry,
} from '../../core/bases/pages.ts';
import { BASES_DIR, basePaths, fieldPath, locate, rowPath } from '../../core/bases/paths.ts';
import { suggestPrefix, takenPrefixes } from '../../core/bases/base-role.ts';
import { withoutNumber } from '../../core/bases/log/numbers.ts';
import { appendBlocks, placements, sectionTarget } from '../../core/bases/child-blocks.ts';
import { compactBaseLink } from '../../core/bases/page-block.ts';
import { requireMove, savedBlock, transferBlock, type BlockMove } from './block-move.ts';
import { isHerePath } from '../../core/bases/embed-here.ts';
import { ICON_KEY, type Frontmatter } from '../../core/bases/row.ts';
import {
  buildSection,
  flatten,
  orderJson,
  parseOrder,
  planMove,
  subtree,
  type Drop,
  type SectionNode,
} from '../../core/bases/section.ts';
import { fieldJson, type FieldSchema } from '../../core/bases/fields.ts';
import { baseCopy, baseJson, type BaseInfo, type TemplateKind } from '../../core/bases/base.ts';
import { freshId } from '../../core/bases/page.ts';
import { trackerPlan, type TrackerInput } from '../../core/bases/templates.ts';
import { showInFirstView } from './yaml.ts';
import { tellPropertyTypes } from './property-types.ts';
import { isId, newId } from '../../core/bases/ids.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import { sha256Hex } from '../../core/link/sign.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import { coreSetting } from '../core-settings.ts';
import { NewerBase, type BasesStore } from './store.ts';
import { newerAt } from './read-only.ts';
import { newerTextAt } from './row-format.ts';
import { removeEmptyFolder } from './empty-folder.ts';
import { pageAttachmentCleanup, type PageFileReferences } from './page-files.ts';

/** Events of a burst (Sync bringing many files) are told once. */
const SETTLE_MS = 50;
/** One regex for every id in a text: base and row ids are 15 base36 characters. */
const ANY_ID = /\b[0-9a-z]{15}\b/g;
/** Files of a base copy written at once; a pause between batches keeps Obsidian answering. */
const COPY_BATCH = 64;
type Copies = Map<string, { file: TFile; text?: string; bytesHash?: string }>;

function propertiesIn(text: string): Frontmatter {
  const { front } = splitNote(text.replace(/^\uFEFF/, ''));
  const raw: unknown = front
    ? (parseYaml(front.replace(/^---[^\n]*\n|\r?\n---[ \t]*(?:\r?\n|$)/g, '')) ?? {})
    : {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Buba: unreadable copied properties');
  return raw as Frontmatter;
}

function sameProperties(a: Frontmatter, b: Frontmatter): boolean {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, value]) => JSON.stringify(b[key]) === JSON.stringify(value))
  );
}

const renamingBases = new WeakSet<TFile>();

/** Rename the title and its canonical file together, keeping wiki links and Markdown links to the base. */
export async function renameBase(store: BasesStore, id: string, title: string): Promise<void> {
  const next = title.replace(/[\r\n]+/g, ' ').trim();
  const info = store.base(id);
  if (!info || !next || next === info.name) return;
  store.refuse(id, 'structure-write');
  const app = store.app;
  const dir = basePaths(id, store.root).dir;
  const original = app.vault.getFileByPath(`${dir}/${baseFileName(info.name, id)}`);
  const file = original ?? store.baseFile(id);
  if (file && renamingBases.has(file)) throw new Error('Base rename in progress');
  if (
    !original &&
    file &&
    (file.parent?.children.filter((f) => f instanceof TFile && f.extension === 'base').length ?? 0) > 1
  )
    throw new Error('Ambiguous base file');
  const want = baseFileName(next, id);
  if (!file || file.name === want) {
    await store.saveBase({ ...info, name: next });
    return;
  }
  const old = file.path;
  const target = normalizePath(`${dir}/${want}`);
  // Obsidian can report a differently cased sibling as a different path on a case-insensitive disk.
  const checkTarget = () => {
    const taken = file.parent?.children.some(
      (f) => f !== file && f.name.toLowerCase() === want.toLowerCase(),
    );
    if (taken) throw new Error(`File already exists: ${want}`);
  };
  checkTarget();
  renamingBases.add(file);
  try {
    await store.saveBase({ ...info, name: next });
    store.refuse(id, 'structure-write');
    checkTarget();
    await renameWithLinks(app, file, target);
  } catch (error) {
    // The rename was refused before moving the file. Restore just its title if it still belongs to this edit.
    const current = store.base(id);
    if (current?.name === next && app.vault.getFileByPath(old) === file)
      await store.saveBase({ ...current, name: info.name });
    throw error;
  } finally {
    renamingBases.delete(file);
  }
}

/**
 * `vault.rename` and every link to the file rewritten to the new path, whatever Obsidian's link setting: wiki
 * links and embeds, and Markdown links `[text](…/Name.base)`, which keep their form and text (review 5, S3).
 */
async function renameWithLinks(app: App, file: TFile, target: string): Promise<void> {
  const old = file.path;
  const links = linksTo(app, file);
  const to = target.endsWith('.md') ? target.slice(0, -3) : target;
  const changed = new Map<TFile, { before: string; after: string }>();
  try {
    await app.vault.rename(file, target);
    for (const [source, paths] of links) {
      const f = app.vault.getFileByPath(source);
      if (!f || f.extension !== 'md' || newerAt(app, f.path) !== null) continue;
      await app.vault.process(f, (before) => {
        if (newerTextAt(app, f.path, before)) return before;
        const after = rewriteMdLinks(
          rewriteLinks(before, (path, label) => (paths.has(path) ? [to, label] : null)),
          (path) => (paths.has(path) ? target : null),
        );
        if (after !== before) changed.set(f, { before, after });
        return after;
      });
    }
  } catch (error) {
    if (file.path !== old) {
      try {
        const occupied = app.vault.getFileByPath(old);
        if (
          (occupied && occupied !== file) ||
          app.vault.getFileByPath(target) !== file ||
          newerAt(app, file.path) !== null
        )
          throw new Error('Base file changed during rename');
        await app.vault.rename(file, old);
      } catch {
        // Another note or a lock now owns this location. Leave all current files alone and name the affected links.
        new Notice(t('renameBaseCheckLinks', { paths: [old, target, ...links.keys()].join('\n') }), 0);
        throw error;
      }
    }
    const kept: string[] = [];
    for (const [f, edit] of changed) {
      try {
        if (app.vault.getFileByPath(f.path) !== f || newerAt(app, f.path) !== null) {
          kept.push(f.path);
          continue;
        }
        await app.vault.process(f, (actual) => {
          if (actual === edit.before) return actual;
          if (actual === edit.after && !newerTextAt(app, f.path, actual)) return edit.before;
          kept.push(f.path);
          return actual;
        });
      } catch {
        kept.push(f.path);
      }
    }
    if (kept.length) new Notice(t('renameBaseCheckLinks', { paths: kept.join('\n') }), 0);
    throw error;
  }
}

/** Notes linking to `file`, with each link path as written there. */
function linksTo(app: App, file: TFile): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const { metadataCache } = app;
  for (const [source, dests] of Object.entries(metadataCache.resolvedLinks)) {
    if (!dests[file.path]) continue;
    const from = app.vault.getFileByPath(source);
    if (!from) continue;
    const cache = metadataCache.getFileCache(from);
    const paths = new Set<string>();
    for (const ref of [...(cache?.links ?? []), ...(cache?.embeds ?? [])]) {
      const path = getLinkpath(ref.link).trim();
      if (metadataCache.getFirstLinkpathDest(path, source) === file) paths.add(path);
    }
    if (paths.size) out.set(source, paths);
  }
  return out;
}

export class SectionService {
  readonly app: App;
  readonly store: BasesStore;
  readonly #orders = new Map<string | null, string[]>();
  readonly #listeners = new Set<() => void>();
  #tree: SectionNode[] | null = null;
  #nodes: Map<string, SectionNode> | null = null;
  #timer = 0;
  #ready: Promise<void> | null = null;
  /** Frontmatter of pages just made here, until the metadata cache has read them: no flash at the top. */
  readonly #fresh = new Map<string, Frontmatter>();

  constructor(app: App, store: BasesStore) {
    this.app = app;
    this.store = store;
  }

  /** Reads the orders once; pages and bases are read on demand. */
  ready(): Promise<void> {
    this.#ready ??= (async () => {
      await this.store.ready();
      const dir = this.app.vault.getAbstractFileByPath(ORDER_DIR);
      if (dir instanceof TFolder)
        for (const f of dir.children) if (f instanceof TFile) await this.#readOrder(f.path);
      this.#changed();
    })();
    return this.#ready;
  }

  watch(register: (ref: EventRef) => void): () => void {
    const { vault, metadataCache } = this.app;
    const touched = (file: TAbstractFile, old?: string) => {
      for (const path of old ? [file.path, old] : [file.path]) {
        if (orderParentOf(path) !== undefined) void this.#readOrder(path).then(() => this.#changed());
        else if (path.startsWith(`${PAGES_DIR}/`) || path === PAGES_DIR) this.#changed();
      }
    };
    register(vault.on('create', (f) => touched(f)));
    register(vault.on('modify', (f) => touched(f)));
    register(vault.on('delete', (f) => touched(f)));
    register(vault.on('rename', (f, old) => touched(f, old)));
    register(
      metadataCache.on('changed', (f) => {
        if (!pageIdOf(f.path)) return;
        this.#fresh.delete(f.path);
        this.#changed();
      }),
    );
    return this.store.onChange(() => this.#changed());
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    this.#tree = null;
    this.#nodes = null;
    window.clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => {
      for (const listener of [...this.#listeners]) {
        try {
          listener();
        } catch (error) {
          console.error('Buba: section listener failed', error);
        }
      }
    }, SETTLE_MS);
  }

  async #readOrder(path: string): Promise<void> {
    const parent = orderParentOf(path);
    if (parent === undefined) return;
    const file = this.app.vault.getFileByPath(path);
    if (!file) {
      this.#orders.delete(parent);
      return;
    }
    try {
      this.#orders.set(parent, parseOrder(JSON.parse(await this.app.vault.cachedRead(file))));
    } catch {
      // Half-written by Sync, or edited by hand: no order, the items keep their creation order.
      this.#orders.delete(parent);
    }
  }

  // ---------- reading ----------

  pageFiles(): TFile[] {
    const dir = this.app.vault.getAbstractFileByPath(PAGES_DIR);
    if (!(dir instanceof TFolder)) return [];
    return dir.children.filter((f): f is TFile => f instanceof TFile && f.extension === 'md');
  }

  pageFile(pageId: string): TFile | null {
    return this.app.vault.getFileByPath(pagePath(pageId));
  }

  entries(): SectionEntry[] {
    const out: SectionEntry[] = [];
    for (const f of this.pageFiles()) {
      const cached = this.app.metadataCache.getFileCache(f)?.frontmatter;
      out.push(pageEntry(f.basename, cached ? this.store.frontmatter(f) : (this.#fresh.get(f.path) ?? null)));
    }
    for (const b of this.store.bases()) {
      if (b.migrating) continue;
      const created = b.created ? Date.parse(b.created) : Number.NaN;
      out.push({
        kind: 'base',
        id: b.id,
        title: b.name,
        icon: b.icon,
        parent: b.parent ?? null,
        created: Number.isFinite(created) ? created : null,
      });
    }
    return out;
  }

  tree(): SectionNode[] {
    this.#tree ??= buildSection(this.entries(), this.#orders);
    return this.#tree;
  }

  node(id: string): SectionNode | null {
    this.#nodes ??= new Map(flatten(this.tree()).map((n) => [n.entry.id, n]));
    return this.#nodes.get(id) ?? null;
  }

  /** The file an item opens: a page's note or a base's `.base` file. */
  fileOf(entry: SectionEntry): TFile | null {
    return entry.kind === 'page' ? this.pageFile(entry.id) : this.store.baseFile(entry.id);
  }

  /** Rows, files and bytes of a base folder. */
  size(baseId: string): BaseSize {
    const out: BaseSize = { rows: this.store.rows(baseId).length, files: 0, bytes: 0 };
    const walk = (f: TAbstractFile | null) => {
      if (f instanceof TFile) {
        out.files += 1;
        out.bytes += f.stat.size;
      } else if (f instanceof TFolder) for (const c of f.children) walk(c);
    };
    walk(this.app.vault.getAbstractFileByPath(basePaths(baseId).dir));
    return out;
  }

  /** Files of a base that belong to nothing (core/bases/cleanup.ts). */
  async orphans(baseId: string): Promise<Orphan[]> {
    const paths = basePaths(baseId);
    const rowIds = new Set(this.store.rows(baseId).map((f) => f.basename));
    const filesDirs: FilesDir[] = [];
    const filesRoot = this.app.vault.getAbstractFileByPath(paths.files);
    if (filesRoot instanceof TFolder)
      for (const dir of filesRoot.children) {
        if (!(dir instanceof TFolder)) continue;
        const d: FilesDir = { rowId: dir.name, files: 0, bytes: 0 };
        const walk = (f: TAbstractFile) => {
          if (f instanceof TFile) {
            d.files += 1;
            d.bytes += f.stat.size;
          } else if (f instanceof TFolder) f.children.forEach(walk);
        };
        walk(dir);
        filesDirs.push(d);
      }
    const schema: SchemaFile[] = [];
    const schemaTexts = new Map<string, string>();
    const schemaRoot = this.app.vault.getAbstractFileByPath(paths.schema);
    if (schemaRoot instanceof TFolder)
      for (const f of schemaRoot.children) {
        if (!(f instanceof TFile) || f.extension !== 'json') continue;
        const contents = await this.app.vault.read(f);
        let raw: unknown;
        try {
          raw = JSON.parse(contents);
        } catch {
          raw = undefined;
        }
        schemaTexts.set(f.basename, contents);
        schema.push({ fieldId: f.basename, raw, bytes: f.stat.size });
      }
    const orphans = findOrphans(rowIds, filesDirs, schema, (b, f) => this.store.fieldById(b, f), baseId);
    for (const o of orphans) if (o.kind === 'schema') o.schemaText = schemaTexts.get(o.id);
    return [...orphans, ...this.#strays(baseId)];
  }

  /**
   * What in the bases folder belongs to no base: a folder without `base.json` (an empty `.base` Obsidian made
   * from a link to a deleted base) and an empty second `.base` in this base's folder. Listed by every base's
   * «Clean up», as there is no other place to see them.
   */
  #strays(baseId: string): Orphan[] {
    const out: Orphan[] = [];
    const count = (f: TAbstractFile, acc = { files: 0, bytes: 0 }) => {
      if (f instanceof TFile) {
        acc.files += 1;
        acc.bytes += f.stat.size;
      } else if (f instanceof TFolder) for (const c of f.children) count(c, acc);
      return acc;
    };
    const root = this.app.vault.getAbstractFileByPath(BASES_DIR);
    if (root instanceof TFolder)
      for (const dir of root.children) {
        if (!(dir instanceof TFolder) || this.app.vault.getAbstractFileByPath(basePaths(dir.name).json))
          continue;
        // Only a folder of empty `.base` files and nothing else: anything more is a base on its way (Sync).
        const files: TFile[] = [];
        const walk = (f: TAbstractFile) => {
          if (f instanceof TFile) files.push(f);
          else if (f instanceof TFolder) f.children.forEach(walk);
        };
        walk(dir);
        if (!files.every((f) => f.extension === 'base' && f.stat.size === 0)) continue;
        out.push({ kind: 'stray', id: dir.name, reason: 'stray', path: dir.path, ...count(dir) });
      }
    const own = this.store.baseFile(baseId);
    const dir = this.app.vault.getAbstractFileByPath(basePaths(baseId).dir);
    if (dir instanceof TFolder)
      for (const f of dir.children)
        if (f instanceof TFile && f.extension === 'base' && f !== own && f.stat.size === 0)
          out.push({ kind: 'stray', id: f.name, reason: 'stray', path: f.path, files: 1, bytes: 0 });
    return out;
  }

  /* 
                                                                                                                   
                                                                                               
   */
  async cleanUp(
    baseId: string,
    shown: readonly Orphan[],
    lostFiles: () => readonly Orphan[] = () => [],
  ): Promise<Orphan[]> {
    this.store.refuse(baseId, 'structure-write');
    const removed: Orphan[] = [];
    for (const o of shown) {
      const current = o.kind === 'file' ? lostFiles() : await this.orphans(baseId);
      if (
        !current.some(
          (c) =>
            c.kind === o.kind &&
            c.id === o.id &&
            c.path === o.path &&
            c.reason === o.reason &&
            c.prop === o.prop &&
            c.files === o.files &&
            c.bytes === o.bytes,
        )
      )
        continue;
      const path =
        o.path ?? (o.kind === 'files' ? `${basePaths(baseId).files}/${o.id}` : fieldPath(baseId, o.id));
      const f = this.app.vault.getAbstractFileByPath(path);
      if (!f) continue;
      if (o.kind === 'schema' && (!(f instanceof TFile) || (await this.app.vault.read(f)) !== o.schemaText))
        continue;
      if (o.kind === 'files' && (await this.app.vault.adapter.exists(rowPath(baseId, o.id)))) continue;
      if (o.kind === 'stray' && !(await this.#emptyStray(f, o.files))) continue;
      if (this.app.vault.getAbstractFileByPath(path) !== f) continue;
      this.store.refuse(baseId, 'structure-write');
      await this.#trash(f);
      removed.push(o);
    }
    // A `files/` folder left with nothing in it goes too (review 5, S4); a row's next upload makes it again.
    const files = this.app.vault.getAbstractFileByPath(basePaths(baseId).files);
    if (files instanceof TFolder && !files.children.length)
      await removeEmptyFolder(this.app.vault.adapter, files.path);
    return removed;
  }

  /** Obsidian's index may still show an empty placeholder after Sync has populated it. */
  async #emptyStray(file: TAbstractFile, expectedFiles: number): Promise<boolean> {
    const { adapter } = this.app.vault;
    let count = 0;
    const empty = async (path: string): Promise<boolean> => {
      const stat = await adapter.stat(path);
      if (!stat) return false;
      if (stat.type === 'file') {
        count++;
        return path.endsWith('.base') && stat.size === 0;
      }
      const children = await adapter.list(path);
      for (const child of [...children.files, ...children.folders]) if (!(await empty(child))) return false;
      return true;
    };
    return (await empty(file.path)) && count === expectedFiles;
  }

  // ---------- writing ----------

  async #ensureFolder(path: string): Promise<void> {
    await this.store.ensureFolder(path);
  }

  async #writeText(path: string, text: string): Promise<TFile> {
    await this.#ensureFolder(path.split('/').slice(0, -1).join('/'));
    const file = this.app.vault.getFileByPath(path);
    if (file) {
      await this.app.vault.modify(file, text);
      return file;
    }
    return this.app.vault.create(path, text);
  }

  async #writeOrder(parent: string | null, ids: readonly string[]): Promise<void> {
    this.#orders.set(parent, [...ids]);
    this.#changed();
    const path = orderPath(parent);
    if (!ids.length) {
      const f = this.app.vault.getFileByPath(path);
      if (f) await this.app.fileManager.trashFile(f);
      return;
    }
    await this.#writeText(path, orderJson(ids));
  }

  /* 
                                                                                                                
                                                                                                               
                                                                   
   */
  async #trash(f: TAbstractFile): Promise<void> {
    if (trashOption(this.app) === 'local') await this.app.fileManager.trashFile(f);
    else await this.app.vault.trash(f, true);
  }

  /** Puts `id` right after `after` among the children of `parent` (at the end without `after`). */
  async #place(id: string, parent: string | null, after?: string): Promise<void> {
    const siblings = (parent === null ? this.tree() : (this.node(parent)?.children ?? []))
      .map((n) => n.entry.id)
      .filter((x) => x !== id);
    const at = after ? siblings.indexOf(after) + 1 : 0;
    siblings.splice(at > 0 ? at : siblings.length, 0, id);
    await this.#writeOrder(parent, siblings);
  }

  /** A new page in `parent` (the top when `null`), with the same parent as a sibling `after` when given. */
  async createPage(parent: string | null, title = '', after?: string, place = true): Promise<TFile> {
    const now = Date.now();
    let id = newId(now);
    while (this.app.vault.getAbstractFileByPath(pagePath(id))) id = newId(now);
    await this.#ensureFolder(PAGES_DIR);
    const fm = newPageFrontmatter(id, now, title, parent);
    this.#fresh.set(pagePath(id), fm);
    const file = await this.app.vault.create(pagePath(id), `---\n${stringifyYaml(fm)}---\n`);
    await this.#place(id, parent, after);
    if (parent && place) await this.#append(parent, id, pageLink(id, title));
    return file;
  }

  /**
   * A new base: `base.json`, no fields but the title, the `.base` file with one table view. Inside a page, the page
   * gets an embed of it at the end of its text, as Notion puts a database where it was made — unless `embed` is
   * `false`: the caller puts the embed where the cursor is (a page's «Insert», E6).
   */
  async createBase(
    parent: string | null,
    name = '',
    opts: { embed?: boolean } = {},
  ): Promise<{ info: BaseInfo; file: TFile }> {
    const now = Date.now();
    let id = newId(now);
    while (this.app.vault.getAbstractFileByPath(basePaths(id).dir)) id = newId(now);
    const plan = newBase({
      id,
      name,
      created: now,
      parent,
      viewName: t('defaultViewName'),
      untitled: t('untitled'),
    });
    await this.#ensureFolder(basePaths(id).rows);
    for (const f of plan.fields) await this.#writeText(fieldPath(id, f.id), fieldJson(f));
    const file = await this.#writeText(plan.file, stringifyYaml(plan.yaml));
    // base.json last: the store and the section see the base once it is whole.
    await this.store.saveBase(plan.info);
    await this.#place(id, parent);
    if (parent && opts.embed !== false) await this.#embedIn(parent, file.path);
    return { info: plan.info, file };
  }

  /** The tracker's bases already in the vault, by template: the oldest of each kind (stage 6). */
  trackerBases(): Partial<Record<TemplateKind, BaseInfo>> {
    const out: Partial<Record<TemplateKind, BaseInfo>> = {};
    const all = [...this.store.bases()].sort((a, b) => (a.created ?? '').localeCompare(b.created ?? ''));
    for (const info of all) if (info.template && !out[info.template]) out[info.template] = info;
    return out;
  }

  /**
   * Bases from a template of «New base» (stage 6): `make` are made, linked to each other and to `link` — the
   * tracker's bases already there, which get the other side of each link. Each base is written as a new base
   * is: fields, `.base`, tab files, `base.json` last. Inside a page, each gets its embed.
   */
  async createFromTemplate(
    parent: string | null,
    make: readonly TemplateKind[],
    link: Partial<Record<TemplateKind, BaseInfo>>,
  ): Promise<{ info: BaseInfo; file: TFile }[]> {
    const now = Date.now();
    const used = new Set<string>();
    const id = (): string => {
      let next = newId(now);
      while (used.has(next) || this.app.vault.getAbstractFileByPath(basePaths(next).dir)) next = newId(now);
      used.add(next);
      return next;
    };
    const tabs = new Set<string>();
    const existing: TrackerInput['existing'] = {};
    for (const [kind, info] of Object.entries(link) as [TemplateKind, BaseInfo][])
      if (info && !make.includes(kind)) existing[kind] = { id: info.id, fields: this.store.fields(info.id) };
    const plan = trackerPlan({
      taskTemplate: make.length === 1 && make[0] === 'tasks' ? 'standalone' : 'linked',
      id,
      tabId: () => {
        const next = freshId('t', (x) => tabs.has(x));
        tabs.add(next);
        return next;
      },
      now,
      parent,
      make,
      existing,
    });
    const out: { info: BaseInfo; file: TFile }[] = [];
    for (const b of plan.bases) {
      //                                                                                      
      tellPropertyTypes(this.app, b.fields);
      await this.#ensureFolder(basePaths(b.info.id).rows);
      for (const f of b.fields) await this.#writeText(fieldPath(b.info.id, f.id), fieldJson(f));
      for (const tab of b.tabs) await this.#writeText(tab.path, stringifyYaml(tab.yaml));
      const file = await this.#writeText(b.file, stringifyYaml(b.yaml));
      await this.store.saveBase(b.info);
      await this.#place(b.info.id, parent);
      if (parent) await this.#embedIn(parent, file.path);
      out.push({ info: b.info, file });
    }
    for (const a of plan.additions) {
      await this.store.saveField(a.baseId, a.field);
      const file = this.store.baseFile(a.baseId);
      if (a.show && file) await showInFirstView(this.app, file, a.field.prop);
    }
    return out;
  }

  async #embedIn(pageId: string, ...paths: string[]): Promise<void> {
    const page = this.pageFile(pageId);
    if (!page) return;
    await this.app.vault.process(page, (text) => {
      const missing = [...new Set(paths.map(baseEmbed))].filter((embed) => !text.includes(embed));
      if (!missing.length) return text;
      const embed = missing.join('\n');
      const sep = text.endsWith('\n') || !text ? '' : '\n';
      return `${text}${sep}${embed}\n`;
    });
  }

  /** A new title: a page's `title` and `aliases`; a base's name and its `.base` file, links to it following. */
  async rename(entry: SectionEntry, title: string): Promise<void> {
    const next = title.replace(/[\r\n]+/g, ' ').trim();
    if (entry.kind === 'page') {
      const file = this.pageFile(entry.id);
      if (file) await this.store.setTitle(file, next);
      return;
    }
    await renameBase(this.store, entry.id, next);
  }

  /** Sets an item's icon: a page's `icon`, a base's `icon` in base.json. */
  async setIcon(entry: SectionEntry, icon: string | null): Promise<void> {
    if (entry.kind === 'page') {
      const file = this.pageFile(entry.id);
      if (file) await this.store.write(file, ICON_KEY, icon);
      return;
    }
    const info = this.store.base(entry.id);
    if (!info) return;
    const next = { ...info };
    if (icon) next.icon = icon;
    else delete next.icon;
    await this.store.saveBase(next);
  }

  /** Moves an item by a drop in the tree: its parent written where it lives, the orders of both parents. */
  #pending = Promise.resolve();
  #serial<T>(run: () => Promise<T>): Promise<T> {
    const work = this.#pending.then(run);
    this.#pending = work.then(
      () => {},
      () => {},
    );
    return work;
  }

  move(id: string, drop: Drop): Promise<boolean> {
    return this.#serial(() => this.#move(id, drop));
  }

  async #move(id: string, drop: Drop): Promise<boolean> {
    this.store.refuse(id, 'structure-write');
    const plan = planMove(this.tree(), id, drop);
    if (!plan) return false;
    await this.#setParent(id, plan.parent);
    for (const [parent, ids] of plan.orders) await this.#writeOrder(parent, ids);
    return true;
  }

  /** "Move to…": last in `parent` (the top when `null`). */
  async moveTo(id: string, parent: string | null): Promise<boolean> {
    if (parent === null) {
      const top = this.tree();
      const last = top[top.length - 1];
      if (!last) return false;
      if (last.entry.id === id) return false;
      return this.move(id, { kind: 'after', target: last.entry.id });
    }
    return this.move(id, { kind: 'inside', target: parent });
  }

  childBlocks(file: TFile, text: string) {
    return placements(text, (path) => {
      const match = this.app.metadataCache.getFirstLinkpathDest?.(path, file.path);
      return sectionTarget(match?.path ?? path);
    });
  }

  #block(entry: SectionEntry) {
    if (entry.kind === 'page') return pageLink(entry.id, entry.title);
    const file = this.store.baseFile(entry.id);
    return file ? compactBaseLink(file.path, entry.title) : null;
  }

  #add(file: TFile, text: string, lines: Map<string, string>) {
    const placed = this.childBlocks(file, text);
    const missing = [...lines].filter(([id]) => !placed.has(id));
    if (!missing.length) return text;
    const add = missing.map(([, line]) => line);
    // A lazy continuation of a quote or list needs one blank line before the first new block.
    for (const lines of [add, ['', ...add]]) {
      const next = appendBlocks(text, lines);
      const result = this.childBlocks(file, next);
      if (missing.every(([id]) => result.get(id)?.nested === false)) return next;
    }
    throw new Error(t('insertPlaceChanged'));
  }

  async #append(parent: string, id: string, line: string) {
    const file = this.pageFile(parent);
    if (!file) throw new Error(t('insertPlaceChanged'));
    await this.app.vault.process(file, (text) => this.#add(file, text, new Map([[id, line]])));
  }

  /** Only repair missing direct children. Leave existing positions and aliases alone. */
  ensureChildren(file: TFile) {
    return this.#serial(async () => {
      const children = this.node(file.basename)?.children;
      const backups = this.store.backups;
      const kind = 'page-children';
      if (!children?.length || backups?.held(kind)) return;
      const lines = new Map<string, string>();
      for (const { entry } of children) {
        const line = this.#block(entry);
        if (line) lines.set(entry.id, line);
      }
      const text = await this.app.vault.read(file);
      const next = this.#add(file, text, lines);
      if (next === text) return;
      const write = async () => {
        await this.app.vault.process(file, (current) => {
          if (
            current !== text ||
            this.pageFile(file.basename) !== file ||
            this.node(file.basename)
              ?.children.map((c) => c.entry.id)
              .join() !== children.map((c) => c.entry.id).join()
          )
            throw new Error(t('insertPlaceChanged'));
          return next;
        });
      };
      if (backups)
        await backups.around(kind, t('pagesInside'), [], async (backup) => {
          await backup.keep([file.path]);
          await write();
        });
      else await write();
    });
  }

  async #setParent(id: string, parent: string | null): Promise<void> {
    const node = this.node(id);
    if (!node || node.entry.parent === parent) return;
    const { entry } = node;
    const old = entry.parent && this.pageFile(entry.parent);
    const next = parent && this.pageFile(parent);
    if (parent && !next) throw new Error(t('insertPlaceChanged'));
    const original = old ? await this.app.vault.read(old) : '';
    const found = old ? this.childBlocks(old, original).get(id) : null;
    const line = found?.line ?? this.#block(entry);
    const undo: (() => Promise<void>)[] = [];
    const change = async (page: TFile, edit: (text: string) => string) => {
      let before = '',
        after = '';
      await this.app.vault.process(page, (text) => {
        before = text;
        after = edit(text);
        return after;
      });
      if (before !== after)
        undo.push(async () => {
          await this.app.vault.process(page, (text) => (text === after ? before : text));
        });
    };
    try {
      if (next) {
        if (!line) throw new Error(t('insertPlaceChanged'));
        await change(next, (text) => this.#add(next, text, new Map([[id, line]])));
      }
      if (old && found)
        await change(old, (text) => {
          if (text !== original) throw new Error(t('insertPlaceChanged'));
          return text.slice(0, found.from) + text.slice(found.end);
        });
      await this.#writeParent(entry, parent);
    } catch (error) {
      for (const reverse of undo.reverse())
        await reverse().catch((e) => console.error('Buba: placement rollback', e));
      throw error;
    }
  }

  async #writeParent(entry: SectionEntry, parent: string | null) {
    const id = entry.id;
    if (entry.kind === 'page') {
      const file = this.pageFile(id);
      if (!file) throw new Error(t('insertPlaceChanged'));
      await this.store.write(file, PARENT_KEY, parent, {}, (actual) => {
        if (parentOf({ [PARENT_KEY]: actual }) !== entry.parent) throw new Error(t('insertPlaceChanged'));
        return parent;
      });
    } else {
      const info = this.store.base(id);
      if (!info || (info.parent ?? null) !== entry.parent) throw new Error(t('insertPlaceChanged'));
      const updated = { ...info };
      if (parent) updated.parent = parent;
      else delete updated.parent;
      await this.store.saveParent(updated, entry.parent);
    }
    this.#changed();
  }

  /** A menu move is bound to one occurrence. Only the actual child uses the tree plan. */
  moveBlock(request: BlockMove, destination: TFile): Promise<boolean> {
    return this.#serial(async () => {
      const file = request.file,
        parent = pageIdOf(destination.path),
        owner = pageIdOf(file.path);
      const current = () =>
        request.current() &&
        file !== destination &&
        !!parent &&
        this.pageFile(parent) === destination &&
        this.app.vault.getFileByPath(file.path) === file &&
        this.node(parent)?.entry.kind === 'page';
      requireMove(parent && current());
      await request.flush();
      const [source, target] = await Promise.all([
        this.app.vault.read(file),
        this.app.vault.read(destination),
      ]);
      requireMove(current());
      const block = savedBlock(request, source);
      const placements = this.childBlocks(file, source);
      const children = owner ? (this.node(owner)?.children ?? []) : [];
      const inside = children.filter((n) => {
        const place = placements.get(n.entry.id);
        return place && place.from >= block.from && place.from <= block.to;
      });
      const child = inside[0]?.entry;
      requireMove(inside.length <= 1 && child?.id === request.childId);
      if (!child) {
        await transferBlock(this.app, request, destination, source, target, block);
        return true;
      }
      const id = child.id;
      this.store.refuse(id, 'structure-write');
      requireMove(
        child.parent === owner &&
          placements.get(id)?.from === block.from &&
          !this.childBlocks(destination, target).has(id) &&
          this.fileOf(child),
      );
      const plan = planMove(this.tree(), id, { kind: 'inside', target: parent });
      requireMove(plan);
      const original = this.fileOf(child);
      await transferBlock(this.app, request, destination, source, target, block, async () => {
        this.store.refuse(id, 'structure-write');
        requireMove(
          original === this.fileOf(child) &&
            this.node(id)?.entry.parent === owner &&
            planMove(this.tree(), id, { kind: 'inside', target: parent }),
        );
        await this.#writeParent(child, parent);
      });
      // Both bodies and the parent are committed. A failure saving the advisory
      // tree order must not prompt the user to retry the entire move.
      try {
        for (const [key, ids] of plan.orders) await this.#writeOrder(key, ids);
        return true;
      } catch {
        for (const key of plan.orders.keys()) await this.#readOrder(orderPath(key));
        this.#changed();
        return false;
      }
    });
  }

  /** Use Obsidian's parsed embeds so code samples, prose links and unrelated inline content survive. */
  #childEmbeds(page: TFile, baseId: string) {
    const cache = this.app.metadataCache.getFileCache(page);
    if (!cache) throw new Error(t('insertPlaceChanged'));
    return (cache.embeds ?? []).flatMap((ref) => {
      const file = this.app.metadataCache.getFirstLinkpathDest(ref.link.split('#')[0]!, page.path);
      if (
        !file ||
        this.store.baseIdOf(file.path) !== baseId ||
        (file !== this.store.baseFile(baseId) && !isHerePath(file.path))
      )
        return [];
      return [{ from: ref.position.start.offset, to: ref.position.end.offset, original: ref.original, file }];
    });
  }

  async #removeEmbeds(page: TFile, embeds: { from: number; to: number; original: string }[]): Promise<void> {
    if (!embeds.length) return;
    await this.app.vault.process(page, (text) => {
      for (const { from, to, original } of embeds) {
        if (text.slice(from, to) !== original) throw new Error(t('insertPlaceChanged'));
      }
      for (const ref of [...embeds].sort((a, b) => b.from - a.from)) {
        let { from, to } = ref;
        const start = text.lastIndexOf('\n', from - 1) + 1;
        const next = text.indexOf('\n', to);
        const end = next < 0 ? text.length : next + 1;
        if (!text.slice(start, from).trim() && !text.slice(to, end).trim()) {
          from = start;
          to = end;
        }
        text = text.slice(0, from) + text.slice(to);
      }
      return text;
    });
  }

  /**
   * A base inside a page shown as a sub-page (E7): its embeds — of the base file and of its own embed files
   * (`tabs/here-…`, a view of it with settings of that place) — leave the page's text, and the base is listed
   * under «Inside the page». The embed files stay: «Show as an inline view» embeds the base file again.
   */
  async showAsSubpage(baseId: string): Promise<void> {
    this.store.refuse(baseId, 'structure-write');
    const parent = this.store.base(baseId)?.parent;
    const page = parent ? this.pageFile(parent) : null;
    if (!page) return;
    await this.#removeEmbeds(page, this.#childEmbeds(page, baseId));
  }

  /** A base inside a page shown inline (E7): its embed at the end of the page's text. */
  async showInline(baseId: string): Promise<void> {
    this.store.refuse(baseId, 'structure-write');
    const parent = this.store.base(baseId)?.parent;
    const file = this.store.baseFile(baseId);
    if (parent && file) await this.#embedIn(parent, file.path);
  }

  /**
   * A copy next to the item: a page with its text and icon — with `deep`, the pages and bases inside it too,
   * placed in the same order, links and embeds between them pointing to the copies; a base with its views,
   * fields, rows and files. Comments are not copied, as in Notion. `progress` hears the files written.
   */
  async duplicate(
    entry: SectionEntry,
    deep = false,
    progress?: (done: number, total: number) => void,
  ): Promise<TFile | null> {
    const node = this.node(entry.id);
    if (!node) return null;
    const parent = node.parent;
    const title = t('copyOf', { name: entry.title || t('untitled') });
    const nodes = deep ? subtree(node) : [node];
    // A base of a newer Buba is not copied by this one, before any file is written: its copy would share its numbers
    //                                                                            
    const newer = this.#newerIn(nodes);
    if (newer) throw new NewerBase(newer);
    // One map of old ids to new for everything copied: a relation between two copied bases, a link to a copied
    // page and the embed of a copied base point to the copies.
    const now = Date.now();
    const ids = new Map<string, string>();
    for (const n of nodes) {
      ids.set(n.entry.id, newId(now));
      if (n.entry.kind === 'base')
        for (const row of this.store.rows(n.entry.id))
          if (isId(row.basename)) ids.set(row.basename, newId(now));
    }
    const total = nodes.reduce(
      (sum, n) => sum + (n.entry.kind === 'base' ? this.#baseFiles(n.entry.id).length : 1),
      0,
    );
    const counter = { done: 0, total, progress };
    const copies: Copies = new Map();
    const finish: (() => Promise<void>)[] = [];
    let first: TFile | null = null;
    const pages: [TFile, string][] = [];
    try {
      for (const n of nodes) {
        const own = n === node;
        const to = ids.get(n.entry.id)!;
        const at = own ? parent : (n.parent && ids.get(n.parent)) || null;
        const name = own ? title : n.entry.title;
        let made: TFile | null;
        if (n.entry.kind === 'page') {
          made = await this.#duplicatePage(n.entry.id, to, name, at, copies);
          if (made) pages.push([made, n.entry.id]);
          counter.done += 1;
          progress?.(counter.done, total);
        } else made = await this.#duplicateBase(n.entry.id, to, name, at, ids, counter, copies, finish);
        if (own) {
          first = made;
        }
      }
      // The children of each copied page in the original's order.
      for (const n of nodes)
        if (deep && n.children.length) {
          const parentId = ids.get(n.entry.id)!;
          const children = n.children.map((c) => ids.get(c.entry.id)).filter((x): x is string => !!x);
          const path = orderPath(parentId);
          if (this.app.vault.getAbstractFileByPath(path))
            throw new Error(`Buba: copy destination exists: ${path}`);
          await this.#ensureFolder(ORDER_DIR);
          const text = orderJson(children);
          const file = await this.app.vault.create(path, text);
          copies.set(path, { file, text });
          this.#orders.set(parentId, children);
        }
      // Texts of the copied pages: ids of copied pages, bases and rows swapped, so a link or an embed inside the
      // copied tree points to the copy.
      if (deep)
        for (const [file] of pages)
          await this.app.vault.process(file, (text) => {
            const own = copies.get(file.path);
            if (!own || own.text !== text) throw new Error(`Buba: copied page changed: ${file.path}`);
            return (own.text = text.replace(ANY_ID, (x) => ids.get(x) ?? x));
          });
      for (const run of finish) await run();
      if (first) await this.#place(ids.get(entry.id)!, parent, entry.id);
      if (first && parent) {
        const id = ids.get(entry.id)!;
        const line =
          entry.kind === 'page'
            ? pageLink(id, this.store.title(first))
            : compactBaseLink(first.path, first.basename);
        if (line) await this.#append(parent, id, line);
      }
      return first;
    } catch (error) {
      await this.#rollbackCopies(copies);
      for (const n of nodes) {
        const id = ids.get(n.entry.id)!;
        this.#orders.delete(id);
        if (n.entry.kind === 'base') await this.store.reloadBase(id);
      }
      this.#changed();
      throw error;
    }
  }

  /* 
                                                                                                                      
                                                                    
   */
  newerInCopy(entry: SectionEntry, deep = false): string | null {
    const node = this.node(entry.id);
    return node ? this.#newerIn(deep ? subtree(node) : [node]) : null;
  }

  /*                                                                                                                */
  newerInDeletion(entry: SectionEntry): string | null {
    return this.#newerIn(this.deletion(entry));
  }

  #newerIn(nodes: readonly SectionNode[]): string | null {
    const found = nodes.find((n) => n.entry.kind === 'base' && this.store.newer(n.entry.id));
    return found ? this.store.baseName(found.entry.id) : null;
  }

  async #duplicatePage(
    from: string,
    id: string,
    title: string,
    parent: string | null,
    copies: Copies,
  ): Promise<TFile | null> {
    const src = this.pageFile(from);
    if (!src) return null;
    await this.#ensureFolder(PAGES_DIR);
    const fm = newPageFrontmatter(id, Date.now(), title, parent);
    const icon = this.store.frontmatter(src)[ICON_KEY];
    if (icon) fm[ICON_KEY] = icon;
    this.#fresh.set(pagePath(id), fm);
    const body = splitNote(await this.app.vault.read(src)).body;
    const text = `---\n${stringifyYaml(fm)}---\n${body}`;
    const file = await this.app.vault.create(pagePath(id), text);
    copies.set(pagePath(id), { file, text });
    if (this.app.vault.getFileByPath(pagePath(id)) !== file) throw new Error('Buba: copied page moved');
    return file;
  }

  #baseFiles(baseId: string): TFile[] {
    const files: TFile[] = [];
    const walk = (f: TAbstractFile | null) => {
      if (f instanceof TFile) files.push(f);
      else if (f instanceof TFolder) f.children.forEach(walk);
    };
    walk(this.app.vault.getAbstractFileByPath(basePaths(baseId).dir));
    return files;
  }

  /**
   * A copy of a base under the id `id`: every file of its folder with ids swapped, written `COPY_BATCH` at a
   * time with a pause between batches, so a base of thousands of rows copies without freezing Obsidian;
   * `base.json` last, so the store sees the copy once it is whole.
   */
  async #duplicateBase(
    baseId: string,
    id: string,
    name: string,
    parent: string | null,
    ids: Map<string, string>,
    counter: { done: number; total: number; progress?: (done: number, total: number) => void },
    made: Copies,
    finish: (() => Promise<void>)[],
  ): Promise<TFile | null> {
    const info = this.store.base(baseId);
    if (!info) return null;
    const swap = (text: string) => text.replace(ANY_ID, (x) => ids.get(x) ?? x);
    //                                                                                                             
    const files = this.#baseFiles(baseId).filter((f) => locate(f.path)?.kind !== 'log');
    const textExt = new Set(['md', 'json', 'base']);
    const ownBase = this.store.baseFile(baseId);
    const json = basePaths(baseId).json;
    // A renamed copy ("X (copy)") gets a `.base` file of its new name; a base copied inside a page keeps its own.
    const target = (f: TFile) =>
      ownBase && f.path === ownBase.path && name !== info.name
        ? `${basePaths(id).dir}/${baseFileName(name, id)}`
        : swap(f.path);
    const folders = new Set<string>();
    for (const f of files) if (f.path !== json) folders.add(target(f).split('/').slice(0, -1).join('/'));
    for (const dir of [...folders].sort()) await this.#ensureFolder(dir);
    let baseFile: TFile | null = null;
    //                                                                                                                    
    const uid = this.store.fields(baseId).find((f) => f.type === 'uid');
    const rowsDir = `${basePaths(baseId).rows}/`;
    const copyOne = async (f: TFile) => {
      if (f.path === json) return;
      this.store.refuse(baseId, 'structure-write');
      const to = target(f);
      if (textExt.has(f.extension)) {
        const source = await this.app.vault.read(f);
        // Check the original bytes before swapping ids or removing a number. Neither the metadata cache nor
        // a cached read proves that this note still uses a format this build understands.
        this.store.refuseRowFormat(f, source);
        this.store.refuse(baseId, 'structure-write');
        const text = swap(source);
        // This operation owns only paths it created; a collision is somebody else's data.
        if (this.app.vault.getAbstractFileByPath(to)) throw new Error(`Buba: copy destination exists: ${to}`);
        const written = await this.app.vault.create(to, text);
        const owned = { file: written, text };
        made.set(to, owned);
        if (ownBase && f.path === ownBase.path) baseFile = written;
        if (uid && f.extension === 'md' && f.path.startsWith(rowsDir)) {
          const before = propertiesIn(text);
          let expected: Frontmatter | undefined;
          await this.app.fileManager.processFrontMatter(written, (fm: Record<string, unknown>) => {
            this.store.refuse(baseId, 'structure-write');
            this.store.refuseRowProperties(written, fm);
            if (this.app.vault.getFileByPath(to) !== written || !sameProperties(fm, before))
              throw new Error(`Buba: copied properties changed: ${to}`);
            const out = withoutNumber(fm, uid);
            for (const key of Object.keys(fm)) if (!(key in out)) delete fm[key];
            if (out.aliases !== undefined) fm.aliases = out.aliases;
            expected = structuredClone(fm);
          });
          // Obsidian owns YAML serialization. Accept its resulting bytes for rollback only if they still
          // represent exactly our callback's values and body; a concurrent edit stays somebody else's.
          const after = await this.app.vault.read(written);
          this.store.refuseRowFormat(written, after);
          const note = splitNote(after.replace(/^\uFEFF/, ''));
          const fm = propertiesIn(after);
          if (
            expected &&
            sameProperties(fm, expected) &&
            note.body === splitNote(text.replace(/^\uFEFF/, '')).body
          )
            owned.text = after;
        }
      } else {
        if (this.app.vault.getAbstractFileByPath(to)) throw new Error(`Buba: copy destination exists: ${to}`);
        const bytesHash = await sha256Hex(new Uint8Array(await this.app.vault.readBinary(f)));
        this.store.refuse(baseId, 'structure-write');
        const written = await this.app.vault.copy(f, to);
        made.set(to, { file: written, bytesHash });
      }
    };
    for (let i = 0; i < files.length; i += COPY_BATCH) {
      const batch = files.slice(i, i + COPY_BATCH);
      // Wait for every in-flight copy even if one refuses: no late file may appear after the failure.
      const results = await Promise.allSettled(batch.map(copyOne));
      const failed = results.find((r) => r.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
      counter.done += batch.length;
      counter.progress?.(counter.done, counter.total);
      await new Promise((r) => window.setTimeout(r, 0));
    }
    // base.json is the publication point. A marker arriving while another file copied leaves only an
    // unpublished folder; it never becomes a usable partial base and the originals remain untouched.
    for (const f of files)
      if (locate(f.path)?.kind === 'row') {
        await this.store.refuseFreshRow(f);
        const copy = this.app.vault.getFileByPath(target(f));
        if (copy) await this.store.refuseFreshRow(copy);
      }
    this.store.refuse(baseId, 'structure-write');
    const copy: BaseInfo = baseCopy({ ...info, id, name, created: new Date().toISOString() });
    if (parent) copy.parent = parent;
    else delete copy.parent;
    this.store.refuse(id, 'structure-write');
    const descriptorText = baseJson(copy);
    const descriptorPath = basePaths(id).json;
    const descriptor = await this.app.vault.create(descriptorPath, descriptorText);
    made.set(descriptorPath, { file: descriptor, text: descriptorText });
    if (this.app.vault.getFileByPath(descriptorPath) !== descriptor)
      throw new Error('Buba: copied descriptor moved');
    await this.store.reloadBase(id);
    const copied = uid ? this.store.fieldById(id, uid.id) : undefined;
    if (copied) {
      const taken = takenPrefixes(
        this.store
          .bases()
          .filter((b) => b.id !== id)
          .map((b) => ({ fields: this.store.fields(b.id) })),
      );
      const fresh: FieldSchema = { ...copied, prefix: suggestPrefix(name, taken) };
      delete fresh.prefixPast;
      const schemaPath = fieldPath(id, fresh.id);
      const ownedField = made.get(schemaPath);
      if (!ownedField || ownedField.text === undefined)
        throw new Error('Buba: copied number field is not owned');
      const fieldText = fieldJson(fresh);
      await this.app.vault.process(ownedField.file, (current) => {
        this.store.refuse(baseId, 'structure-write');
        this.store.refuse(id, 'structure-write');
        if (this.app.vault.getFileByPath(schemaPath) !== ownedField.file || current !== ownedField.text)
          throw new Error(`Buba: copied number field changed: ${ownedField.file.path}`);
        return fieldText;
      });
      ownedField.text = fieldText;
      await this.store.reloadBase(id);
      // A copy no device numbers yet: this one, as when its role was turned on.
      if (this.store.numbers?.on(this.store, id)) {
        finish.push(async () => {
          await this.store.numbers?.hold(this.store, id, true);
          await this.store.numbers?.duties(this.store, id);
        });
      }
    }
    return baseFile;
  }

  async #rollbackCopies(made: Copies): Promise<void> {
    const kept: string[] = [];
    // All batch jobs settled before failure. Roll back only our unchanged files, through reversible trash.
    // Changed files and empty directories stay; no whole-folder delete can take a concurrent arrival.
    // Unpublish first: deletion of the copied rows must not start another history or numbering pass.
    const entries = [...made].sort(
      ([a], [b]) => Number(b.endsWith('/base.json')) - Number(a.endsWith('/base.json')),
    );
    for (const [path, own] of entries) {
      const current = this.app.vault.getFileByPath(path);
      if (!current) continue;
      try {
        if (current !== own.file) {
          kept.push(path);
          continue;
        }
        const stat = { ...current.stat };
        const same =
          own.text !== undefined
            ? (await this.app.vault.read(current)) === own.text
            : own.bytesHash !== undefined &&
              (await sha256Hex(new Uint8Array(await this.app.vault.readBinary(current)))) === own.bytesHash;
        if (
          same &&
          current.stat.mtime === stat.mtime &&
          current.stat.size === stat.size &&
          this.app.vault.getFileByPath(path) === current
        ) {
          await this.#trash(current);
          this.#fresh.delete(path);
        } else kept.push(path);
      } catch {
        kept.push(path);
      }
    }
    if (kept.length) console.warn('Buba: unfinished copy retains concurrently changed files', kept);
  }

  /** What deleting the item takes with it: the item and everything inside it, children first. */
  deletion(entry: SectionEntry): SectionNode[] {
    const node = this.node(entry.id);
    return node ? subtree(node).reverse() : [];
  }

  /**
   * Deletes the item and everything inside it — a page's note, a base's whole folder — to the trash the vault is
   * set to («Deleted files»).
   * Progress advances once a whole item has reached the trash.
   */
  remove(
    entry: SectionEntry,
    progress?: (done: number, total: number) => void,
    refs?: PageFileReferences,
    confirmed?: ReturnType<typeof trashOption>,
  ): Promise<string[]> {
    const expected = this.deletion(entry).map(({ entry }) => {
      const path = entry.kind === 'page' ? pagePath(entry.id) : basePaths(entry.id).dir;
      return {
        entry,
        path,
        file: this.app.vault.getAbstractFileByPath(path),
        source: this.fileOf(entry),
        order: this.app.vault.getFileByPath(orderPath(entry.id)),
      };
    });
    return this.#serial(() => this.#remove(entry, expected, progress, refs, confirmed));
  }

  async #remove(
    entry: SectionEntry,
    expected: {
      entry: SectionEntry;
      path: string;
      file: TAbstractFile | null;
      source: TFile | null;
      order: TFile | null;
    }[],
    progress?: (done: number, total: number) => void,
    refs?: PageFileReferences,
    confirmed?: ReturnType<typeof trashOption>,
  ): Promise<string[]> {
    const retained: string[] = [];
    const nodes = this.deletion(entry);
    for (const { entry } of nodes) if (entry.kind === 'base') this.store.refuse(entry.id, 'structure-write');
    //                                                                                                     
    const newer = this.#newerIn(nodes);
    if (newer) throw new NewerBase(newer);
    if (
      nodes.length !== expected.length ||
      nodes.some(
        (n, i) => n.entry.id !== expected[i]?.entry.id || n.entry.parent !== expected[i]?.entry.parent,
      ) ||
      this.node(entry.id)?.entry.parent !== entry.parent
    )
      throw new Error(t('insertPlaceChanged'));
    const trash = async (file: TAbstractFile) => {
      if (!confirmed) return this.#trash(file);
      if (
        confirmed !== trashOption(this.app, true) ||
        this.app.vault.getAbstractFileByPath(file.path) !== file
      )
        throw new Error(t('insertPlaceChanged'));
      if (confirmed === 'system') await this.app.vault.trash(file, true);
      else await this.app.fileManager.trashFile(file);
    };
    const targets = expected.map((target) => ({
      ...target,
      count: target.entry.kind === 'page' ? 1 : this.#baseFiles(target.entry.id).length,
    }));
    const check = (target: (typeof targets)[number]) => {
      const { entry, path, file, source } = target;
      if (
        this.app.vault.getAbstractFileByPath(path) !== file ||
        this.fileOf(entry) !== source ||
        this.node(entry.id)?.entry.parent !== entry.parent
      )
        throw new Error(t('insertPlaceChanged'));
    };
    for (const { entry, path } of targets) {
      if (entry.kind !== 'base') continue;
      const staging = `.buba-deleting/${entry.id}`;
      if (await this.app.vault.adapter.exists(staging)) throw new Error(t('deleteStaged', { staging, path }));
    }
    const total = targets.reduce((sum, target) => sum + target.count, 0);
    let done = 0;
    for (const target of targets) check(target);
    for (const target of targets) {
      check(target);
      const { entry, file: f, count } = target;
      if (entry.kind === 'base') this.store.refuse(entry.id, 'structure-write');
      if (f) {
        const clean =
          entry.kind === 'page' && f instanceof TFile ? pageAttachmentCleanup(this.app, f, refs) : null;
        await trash(f);
        const kept = await clean?.((file) => this.#trash(file));
        if (kept) retained.push(kept);
        done += count;
        progress?.(done, total);
      }
      const order = this.app.vault.getFileByPath(orderPath(entry.id));
      if (order && order === target.order) await trash(order);
    }
    const parent = entry.parent && this.pageFile(entry.parent);
    if (parent)
      await this.app.vault.process(parent, (text) => {
        const block = this.childBlocks(parent, text).get(entry.id);
        return block ? text.slice(0, block.from) + text.slice(block.end) : text;
      });
    this.#changed();
    return retained;
  }
}

/**
 * Cosmetic cleanup under `dir`, deepest first, using only the verified empty-only operation. Unsupported adapters
 * keep the directory; the explicit user deletion then sends its remainder to the trash. `true` — it is gone.
 */
export async function removeEmptyFolders(adapter: Pick<DataAdapter, 'list'>, dir: string): Promise<boolean> {
  const listed = await adapter.list(dir).catch(() => null);
  if (!listed) return true;
  let empty = listed.files.length === 0;
  for (const sub of listed.folders) if (!(await removeEmptyFolders(adapter, sub))) empty = false;
  if (!empty) return false;
  return removeEmptyFolder(adapter, dir);
}

/** Only a confirmed user action may opt in to permanent deletion. Internal cleanup stays reversible. */
export function trashOption(app: App, explicit = false): 'local' | 'system' | 'none' {
  const mode = coreSetting(app, 'trashOption');
  return explicit && mode === 'none' ? 'none' : mode === 'local' ? 'local' : 'system';
}

/** Whether a vault path is a page of the section. */
export const isPagePath = (path: string): boolean => pageIdOf(path) !== null;

/** Whether `path` is a `.base` file in the bases folder. */
export const isBaseFilePath = (path: string): boolean => locate(path)?.kind === 'base';

/** A page link as a row's: `[[<pageId>|Title]]`. */
export function pageLink(pageId: string, title: string): string {
  const label = linkLabel(title);
  return label ? `[[${pageId}|${label}]]` : `[[${pageId}]]`;
}
