//                                                                                          
// `__buba-data/pages/`, read from Obsidian's metadata cache; bases come from the store; the order of each
// parent's children is a small JSON file `pages/order/<parent>.json`. Everything follows vault events, so a page
// or base made on another device appears when Sync brings it, without a reload. Writes: a new page or base, a
// rename, a move, a copy, a delete — where the vault sends deleted files — and the clean-up of a base's orphans.
import {
  normalizePath,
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
  pageEntry,
  pageIdOf,
  pagePath,
  PARENT_KEY,
  type SectionEntry,
} from '../../core/bases/pages.ts';
import { BASES_DIR, basePaths, fieldPath, locate } from '../../core/bases/paths.ts';
import { suggestPrefix, takenPrefixes } from '../../core/bases/base-role.ts';
import { withoutNumber } from '../../core/bases/log/numbers.ts';
import { isHerePath } from '../../core/bases/embed-here.ts';
import { ICON_KEY, type Frontmatter } from '../../core/bases/row.ts';
import {
  buildSection,
  findNode,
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

export class SectionService {
  readonly app: App;
  readonly store: BasesStore;
  readonly #orders = new Map<string | null, string[]>();
  readonly #listeners = new Set<() => void>();
  #tree: SectionNode[] | null = null;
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
    return findNode(this.tree(), id);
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
    const schemaRoot = this.app.vault.getAbstractFileByPath(paths.schema);
    if (schemaRoot instanceof TFolder)
      for (const f of schemaRoot.children) {
        if (!(f instanceof TFile) || f.extension !== 'json') continue;
        let raw: unknown;
        try {
          raw = JSON.parse(await this.app.vault.cachedRead(f));
        } catch {
          raw = undefined;
        }
        schema.push({ fieldId: f.basename, raw, bytes: f.stat.size });
      }
    return [
      ...findOrphans(rowIds, filesDirs, schema, (b, f) => this.store.fieldById(b, f), baseId),
      ...this.#strays(baseId),
    ];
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
  async cleanUp(baseId: string, orphans: readonly Orphan[]): Promise<void> {
    this.store.refuse(baseId, 'structure-write');
    for (const o of orphans) {
      const path =
        o.kind === 'stray'
          ? (o.path ?? '')
          : o.kind === 'files'
            ? `${basePaths(baseId).files}/${o.id}`
            : fieldPath(baseId, o.id);
      const f = path ? this.app.vault.getAbstractFileByPath(path) : null;
      // Where the vault's «Deleted files» setting sends files, as the confirmation said (review 5B, R5B-8).
      if (f) await this.#trash(f);
    }
    // A `files/` folder left with nothing in it goes too (review 5, S4); a row's next upload makes it again.
    const files = this.app.vault.getAbstractFileByPath(basePaths(baseId).files);
    if (files instanceof TFolder && !files.children.length)
      await removeEmptyFolder(this.app.vault.adapter, files.path);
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
  async createPage(parent: string | null, title = '', after?: string): Promise<TFile> {
    const now = Date.now();
    let id = newId(now);
    while (this.app.vault.getAbstractFileByPath(pagePath(id))) id = newId(now);
    await this.#ensureFolder(PAGES_DIR);
    const fm = newPageFrontmatter(id, now, title, parent);
    this.#fresh.set(pagePath(id), fm);
    const file = await this.app.vault.create(pagePath(id), `---\n${stringifyYaml(fm)}---\n`);
    await this.#place(id, parent, after);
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

  async #embedIn(pageId: string, path: string): Promise<void> {
    const page = this.pageFile(pageId);
    if (!page) return;
    await this.app.vault.process(page, (text) => {
      const embed = baseEmbed(path);
      if (text.includes(embed)) return text;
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
    const info = this.store.base(entry.id);
    if (!info || !next || next === info.name) return;
    await this.store.saveBase({ ...info, name: next });
    const file = this.store.baseFile(entry.id);
    if (!file) return;
    const want = baseFileName(next, entry.id);
    if (want === file.name) return;
    const target = normalizePath(`${file.parent?.path ?? basePaths(entry.id).dir}/${want}`);
    if (this.app.vault.getAbstractFileByPath(target)) return;
    await this.#renameWithLinks(file, target);
  }

  /**
   * `vault.rename` and every link to the file rewritten to the new path, whatever Obsidian's link setting: wiki
   * links and embeds, and Markdown links `[text](…/Name.base)`, which keep their form and text (review 5, S3).
   */
  async #renameWithLinks(file: TFile, target: string): Promise<void> {
    const links = this.#linksTo(file);
    const old = file.path;
    await this.app.vault.rename(file, target);
    const to = target.endsWith('.md') ? target.slice(0, -3) : target;
    for (const [source, paths] of links) {
      const f = this.app.vault.getFileByPath(source === old ? target : source);
      //                                                                                 
      if (!f || f.extension !== 'md' || newerAt(this.app, f.path) !== null) continue;
      try {
        await this.app.vault.process(f, (text) => {
          if (newerTextAt(this.app, f.path, text)) return text;
          return rewriteMdLinks(
            rewriteLinks(text, (path, label) => (paths.has(path) ? [to, label] : null)),
            (path) => (paths.has(path) ? target : null),
          );
        });
      } catch (error) {
        console.error(`Buba: links in ${f.path} not rewritten to ${target}`, error);
      }
    }
  }

  /** Notes linking to `file`, with each link path as written there. */
  #linksTo(file: TFile): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    const { metadataCache } = this.app;
    for (const [source, dests] of Object.entries(metadataCache.resolvedLinks)) {
      if (!dests[file.path]) continue;
      const from = this.app.vault.getFileByPath(source);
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
  async move(id: string, drop: Drop): Promise<boolean> {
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

  async #setParent(id: string, parent: string | null): Promise<void> {
    const node = this.node(id);
    if (!node || node.entry.parent === parent) return;
    if (node.entry.kind === 'page') {
      const file = this.pageFile(id);
      if (file) await this.store.write(file, PARENT_KEY, parent);
      return;
    }
    const info = this.store.base(id);
    if (!info) return;
    const next = { ...info };
    if (parent) next.parent = parent;
    else delete next.parent;
    await this.store.saveBase(next);
    // The base's embed follows it: out of the old page's text, at the end of the new one's.
    const file = this.store.baseFile(id);
    if (!file) return;
    if (node.entry.parent) await this.#unembed(node.entry.parent, file);
    if (parent) await this.#embedIn(parent, file.path);
  }

  /** Takes the embeds of `file` out of a page's text; a line left empty by it goes too. */
  async #unembed(pageId: string, file: TFile): Promise<void> {
    const page = this.pageFile(pageId);
    if (page) await this.#unembedWhere(page, (dest) => dest === file);
  }

  async #unembedWhere(page: TFile, drop: (dest: TFile) => boolean): Promise<void> {
    const { metadataCache } = this.app;
    await this.app.vault.process(page, (text) =>
      text.replace(
        /^([^\n]*?)!\[\[([^\]|#\n]+)(?:[#|][^\]\n]*)?\]\]([^\n]*)(\n|$)/gm,
        (all, before: string, link: string, after: string, end: string) => {
          const dest = metadataCache.getFirstLinkpathDest(link.trim(), page.path);
          if (!dest || !drop(dest)) return all;
          const rest = `${before}${after}`;
          return rest.trim() ? `${rest}${end}` : '';
        },
      ),
    );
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
    await this.#unembedWhere(page, (dest) => {
      const at = locate(dest.path);
      return at?.baseId === baseId && (at.kind === 'base' || isHerePath(dest.path));
    });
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
   * `progress` hears of a big base's files as they go.
   */
  async remove(entry: SectionEntry, progress?: (done: number, total: number) => void): Promise<void> {
    const nodes = this.deletion(entry);
    for (const { entry } of nodes) if (entry.kind === 'base') this.store.refuse(entry.id, 'structure-write');
    //                                                                                                     
    const newer = this.#newerIn(nodes);
    if (newer) throw new NewerBase(newer);
    const total = nodes.reduce(
      (sum, n) => sum + (n.entry.kind === 'base' ? this.#baseFiles(n.entry.id).length : 1),
      0,
    );
    const counter = { done: 0, total, progress };
    for (const n of nodes) {
      const path = n.entry.kind === 'page' ? pagePath(n.entry.id) : basePaths(n.entry.id).dir;
      if (n.entry.kind === 'base' && (await this.#trashBig(n.entry.id, counter))) continue;
      const f = this.app.vault.getAbstractFileByPath(path);
      // A whole base folder in one piece, to a trash (`#trash`): the base is restored from there whole.
      if (f) await this.#trash(f);
      counter.done += n.entry.kind === 'base' ? 0 : 1;
      const order = this.app.vault.getFileByPath(orderPath(n.entry.id));
      if (order) await this.app.fileManager.trashFile(order);
    }
  }

  /**
   * A big base to the trash without freezing Obsidian (review 5, N3): moved into a hidden folder
   * `DELETING_DIR/<id>` `DELETE_BATCH` files at a time with a pause between batches — Obsidian reads each move
   * as a delete, as many at a time as it can bear — then that folder goes to the trash whole, so the base is
   * restored from there in one piece. `false` for a small base, deleted as one folder.
   */
  async #trashBig(
    baseId: string,
    counter: { done: number; total: number; progress?: (d: number, t: number) => void },
  ): Promise<boolean> {
    const files = this.#baseFiles(baseId);
    if (files.length < DELETE_BATCH_FROM) return false;
    const { adapter } = this.app.vault;
    const dir = basePaths(baseId).dir;
    const staging = `${DELETING_DIR}/${baseId}`;
    const made = new Set<string>();
    const ensure = async (folder: string) => {
      if (made.has(folder)) return;
      const parts = folder.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const at = parts.slice(0, i).join('/');
        if (made.has(at)) continue;
        if (!(await adapter.exists(at))) await adapter.mkdir(at);
        made.add(at);
      }
    };
    const move = async (all: readonly TFile[]) => {
      for (let i = 0; i < all.length; i += DELETE_BATCH) {
        const batch = all.slice(i, i + DELETE_BATCH);
        const moves = batch.map((f) => ({ from: f.path, to: `${staging}${f.path.slice(dir.length)}` }));
        for (const m of moves) await ensure(m.to.split('/').slice(0, -1).join('/'));
        //                                                                                                       
        //                                                                                                
        await Promise.all(
          moves.map((m) =>
            adapter.rename(m.from, m.to).catch(async (error: unknown) => {
              if (await adapter.exists(m.from)) throw error;
            }),
          ),
        );
        counter.done += batch.length;
        counter.progress?.(counter.done, counter.total);
        await new Promise((r) => window.setTimeout(r, DELETE_PAUSE_MS));
      }
    };
    await move(files);
    // Files that arrived while it ran (a row brought by Sync from the phone) follow, a few rounds at most.
    for (let round = 0; round < LATE_ROUNDS; round++) {
      // Obsidian's index may still list files moved by the last portion (the move goes around it): only files
      // still on disk follow.
      const listed = this.#baseFiles(baseId);
      const there = await Promise.all(listed.map((f) => adapter.exists(f.path)));
      const late = listed.filter((_, i) => there[i]);
      if (!late.length) break;
      await move(late);
    }
    // The folders left are removed one by one, only while empty (data safety); a folder something still came into
    // goes to the trash whole instead of being removed for good.
    if (!(await removeEmptyFolders(adapter, dir))) {
      const left = this.app.vault.getAbstractFileByPath(dir);
      if (left) await this.#trash(left);
    }
    // The hidden folder is not a vault file, so `trashFile` cannot take it: the vault's setting is followed here.
    if (trashOption(this.app) === 'local' || !(await adapter.trashSystem(staging)))
      await adapter.trashLocal(staging);
    const rest = await adapter.list(DELETING_DIR).catch(() => null);
    if (rest && !rest.folders.length && !rest.files.length) await removeEmptyFolder(adapter, DELETING_DIR);
    return true;
  }
}

/** A base of this many files or more is deleted in batches (a small one goes to the trash as one folder). */
const DELETE_BATCH_FROM = 500;
const DELETE_BATCH = 100;
const DELETE_PAUSE_MS = 120;
/** The hidden folder a big base is gathered in on its way to the trash: Obsidian does not index it. */
const DELETING_DIR = '.buba-deleting';
/** Rounds of files that arrived in a big base while it was being moved to the trash. */
const LATE_ROUNDS = 3;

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

/** Where the section's deletes go: the vault's .trash folder, or the system trash (any other setting). */
export function trashOption(app: App): 'local' | 'system' {
  return coreSetting(app, 'trashOption') === 'local' ? 'local' : 'system';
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
