// What the section "Bases and pages" does with its items (stage 5), shared by the tree (section.ts) and the page
// (doc-page.ts): open, make a page or a base, copy a link, move, delete with a confirmation that names what goes,
// a base's size and "Clean up". Deletes go where the vault sends deleted files, never past a confirmation.
import {
  FuzzySuggestModal,
  Notice,
  SuggestModal,
  setIcon,
  TFile,
  TFolder,
  type App,
  type FuzzyMatch,
  type TAbstractFile,
} from 'obsidian';
import type { TemplateKind } from '../core/bases/base.ts';
import { findLostFiles, orphansSize, type Orphan, type RowFile } from '../core/bases/cleanup.ts';
import { basePaths } from '../core/bases/paths.ts';
import { asList } from '../core/bases/values.ts';
import { t as tc } from '../core/i18n/dict/bases-cleanup.ts';
import { commentsPlugin, rowComments } from '../platform/bases/ui/comments.ts';
import { basesCoreOn, obsidianIndexing } from '../platform/bases/environment.ts';
import { syncBusy } from '../platform/bases/start-wait.ts';
import { settingsOf } from '../platform/settings.ts';
import { TEMPLATE_ICON, templateChoices, trackerSet, type TemplateChoice } from '../core/bases/templates.ts';
import { linkLabel, parseLink } from '../core/bases/links.ts';
import type { SectionEntry } from '../core/bases/pages.ts';
import { flatten, subtree } from '../core/bases/section.ts';
import { trashLine } from '../core/actions/trash-text.ts';
import { formatSize } from '../core/inspector/size.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { pageLink, trashOption, type SectionService } from '../platform/bases/section.ts';
import { obsidianLanguage } from '../platform/locale.ts';
import { BASE_ICON, setBaseSection } from '../platform/bases/ui/base-picker.ts';
import { ChoiceModal, confirm } from '../platform/bases/ui/confirm.ts';
import { progressNotice } from '../platform/bases/ui/progress.ts';
import { lockNotice } from '../platform/bases/ui/refused.ts';
import { isNewerBase } from '../platform/bases/read-only.ts';
import type { SectionHost } from '../platform/sections.ts';

/** Id of the section in the Buba tree. */
export const SECTION_ID = 'bases';
/** Icons of a page and a base without their own. */
export const PAGE_ICON = 'file-text';
export { BASE_ICON, confirm };

export interface SectionCtx {
  app: App;
  service: SectionService;
  host: SectionHost | null;
  /** Opens a page in a tab (row-open.ts). */
  openPage(file: TFile, opts: { newTab?: boolean; focusTitle?: boolean }): Promise<void>;
  /** Opens a new row of a base with the cursor in its title. */
  openNewRow(baseId: string): Promise<void>;
  /** Pages expanded in the tree, kept per device. */
  expand(id: string): void;
}

let ctx: SectionCtx | null = null;

export function setSection(next: SectionCtx | null): void {
  ctx = next;
  setBaseSection(next?.service ?? null);
}

export const section = (): SectionCtx | null => ctx;

const size = (bytes: number): string => formatSize(bytes, obsidianLanguage());

/** "12 rows · 30 files · 4.5 MB" of a base. */
export function sizeText(service: SectionService, baseId: string): string {
  const s = service.size(baseId);
  return t('baseSizeLine', {
    count: s.rows,
    files: t('filesCount', { count: s.files }),
    size: size(s.bytes),
  });
}

/** Opens a page in a tab, a base's `.base` file in its view. */
export async function openEntry(entry: SectionEntry, newTab = false, focusTitle = false): Promise<void> {
  const section = ctx;
  if (!section) return;
  const file = section.service.fileOf(entry);
  if (!file) return;
  if (entry.kind === 'page') {
    await section.openPage(file, { newTab, focusTitle });
    return;
  }
  const coreOn = await basesCoreOn(section.app);
  if (ctx !== section) return;
  if (!coreOn) {
    new Notice(t('basesOff'));
    return;
  }
  await section.app.workspace.getLeaf(newTab ? 'tab' : false).openFile(file);
}

/** The page shown in the active tab, if it is a section page: where a new item goes from the header buttons. */
export function activePageId(): string | null {
  const file = ctx?.app.workspace.getActiveFile();
  if (!ctx || !file) return null;
  const node = ctx.service.node(file.basename);
  return node?.entry.kind === 'page' && ctx.service.pageFile(file.basename)?.path === file.path
    ? file.basename
    : null;
}

function reveal(parent: string | null): void {
  ctx?.host?.expandTreeItem(SECTION_ID);
  if (parent) ctx?.expand(parent);
}

export async function newPage(parent: string | null, insert?: (file: TFile) => boolean): Promise<void> {
  if (!ctx) return;
  try {
    const file = await ctx.service.createPage(parent, t('newPage'), undefined, !insert);
    reveal(parent);
    if (insert && !insert(file)) return;
    await ctx.openPage(file, { focusTitle: true });
  } catch (error) {
    console.error('Buba: page not created', error);
    new Notice(t('createFailed', { error: String(error) }));
  }
}

/* 
                                                                                                               
                                                                                                                    
                                                                                                         
 */
export function newBase(parent: string | null): void {
  if (!ctx) return;
  const plugin = commentsPlugin();
  const choices = templateChoices(plugin ? settingsOf(plugin) : {});
  const pick = (choice: TemplateChoice) => void makeBase(parent, choice);
  if (choices.length === 1) return pick(choices[0]!);
  new TemplateModal(ctx.app, choices, pick).open();
}

async function makeBase(parent: string | null, choice: TemplateChoice): Promise<void> {
  if (!ctx) return;
  const { service, app } = ctx;
  if (choice === 'empty') {
    try {
      const { file } = await service.createBase(parent, t('newBase'));
      reveal(parent);
      await app.workspace.getLeaf(false).openFile(file);
    } catch (error) {
      console.error('Buba: base not created', error);
      new Notice(t('createFailed', { error: String(error) }));
    }
    return;
  }
  const there = service.trackerBases();
  const others = (['tasks', 'projects', 'areas'] as const).filter((k) => k !== choice && there[k]);
  const make = async (kinds: TemplateKind[], link: typeof there) => {
    try {
      const made = await service.createFromTemplate(parent, kinds, link);
      reveal(parent);
      const open = made.find((m) => m.info.template === choice) ?? made[0];
      if (open) await app.workspace.getLeaf(false).openFile(open.file);
      if (made.length > 1) new Notice(t('templateMade', { names: made.map((m) => m.info.name).join(', ') }));
    } catch (error) {
      console.error('Buba: bases not created from the template', error);
      new Notice(t('createFailed', { error: String(error) }));
    }
  };
  // Only the project template needs companion bases.
  if (!others.length) return make(trackerSet(choice), {});
  // Some are there: link to them (making only what is missing), or make this base alone.
  const names = others.map((k) => there[k]!.name).join(', ');
  new ChoiceModal<'link' | 'alone'>(
    app,
    t('templateLinkTitle', { name: templateName(choice) }),
    [t('templateLinkText', { names })],
    [
      { text: t('templateAlone'), value: 'alone' },
      { text: t('templateLink'), value: 'link', main: 'cta' },
    ],
    (answer) => {
      if (answer === 'alone') void make([choice], {});
      if (answer === 'link') {
        const missing = choice === 'areas' ? [] : trackerSet(choice).filter((k) => k !== choice && !there[k]);
        void make([choice, ...missing], there);
      }
    },
  ).open();
}

const templateName = (choice: TemplateChoice): string =>
  choice === 'tasks'
    ? t('tplTasks')
    : choice === 'projects'
      ? t('tplProjects')
      : choice === 'areas'
        ? t('tplAreas')
        : t('templateEmpty');

const TEMPLATE_ICONS: Record<TemplateChoice, string> = { empty: BASE_ICON, ...TEMPLATE_ICON };

/** The template picker of «New base»: Obsidian's suggestion list with an icon and a line on each template. */
class TemplateModal extends SuggestModal<TemplateChoice> {
  readonly #choices: readonly TemplateChoice[];
  readonly #pick: (choice: TemplateChoice) => void;

  constructor(app: App, choices: readonly TemplateChoice[], pick: (choice: TemplateChoice) => void) {
    super(app);
    this.#choices = choices;
    this.#pick = pick;
    this.setPlaceholder(t('templatePlaceholder'));
    this.modalEl.addClass('buba-template-picker');
  }

  getSuggestions(query: string): TemplateChoice[] {
    const q = query.trim().toLocaleLowerCase();
    return this.#choices.filter((c) => !q || templateName(c).toLocaleLowerCase().includes(q));
  }

  renderSuggestion(choice: TemplateChoice, el: HTMLElement): void {
    el.addClass('mod-complex', 'buba-template-item', 'buba-menu-option-lines');
    setIcon(
      el.createDiv({ cls: 'suggestion-icon buba-template-icon buba-menu-option-icon' }),
      TEMPLATE_ICONS[choice],
    );
    const body = el.createDiv({ cls: 'suggestion-content' });
    body.createDiv({ cls: 'suggestion-title buba-menu-option-title', text: templateName(choice) });
    body.createDiv({
      cls: 'suggestion-note buba-menu-option-detail',
      text:
        choice === 'tasks'
          ? t('templateTasksNote')
          : choice === 'projects'
            ? t('templateProjectsNote')
            : choice === 'areas'
              ? t('templateAreasNote')
              : t('templateEmptyNote'),
    });
  }

  onChooseSuggestion(choice: TemplateChoice): void {
    this.#pick(choice);
  }
}

export function sectionLink(entry: SectionEntry, file: TFile): string {
  return entry.kind === 'page'
    ? pageLink(entry.id, entry.title)
    : `[[${file.path}|${linkLabel(entry.title)}]]`;
}

/** Delete with a confirmation: what goes with the item, a base's size, where it goes; then the trash. */
export function askDelete(entry: SectionEntry, after?: () => void, valid?: () => boolean): void {
  if (!ctx) return;
  const { app, service } = ctx;
  const name = entry.title || t('untitled');
  //                                                                                             
  const newer = service.newerInDeletion(entry);
  if (newer !== null) return void new Notice(t('newerBaseNoDelete', { name: newer }));
  for (const { entry: child } of service.deletion(entry)) {
    if (child.kind !== 'base') continue;
    const refusal = service.store.refusal(child.id, 'structure-write');
    if (refusal) return void new Notice(lockNotice(refusal));
  }
  const inside = service.deletion(entry).filter((n) => n.entry.id !== entry.id);
  const lines: string[] = [];
  if (entry.kind === 'base') lines.push(t('deleteBaseText', { size: sizeText(service, entry.id) }));
  // Bind the confirmation to the exact subtree, its sources and Obsidian's deletion setting.
  const mode = trashOption(app, true);
  const snapshot = () =>
    JSON.stringify(service.deletion(entry).map((n) => [n.entry.id, n.entry.parent, n.entry.title]));
  const before = snapshot();
  const sources = service.deletion(entry).map((n) => ({ entry: n.entry, file: service.fileOf(n.entry) }));
  lines.push(trashLine(mode, entry.kind === 'page' && !inside.length).text, t('noFileUndo'));
  if (inside.length) {
    const names = inside
      .reverse()
      .slice(0, 5)
      .map((n) => n.entry.title || t('untitled'))
      .join(', ');
    lines.push(t('deleteInsideText', { count: inside.length, names }));
    const bases = inside.filter((n) => n.entry.kind === 'base');
    if (bases.length) {
      const bytes = bases.reduce((sum, n) => sum + service.size(n.entry.id).bytes, 0);
      lines.push(t('deleteInsideBases', { count: bases.length, size: size(bytes) }));
    }
  }
  const heading = entry.kind === 'base' ? t('deleteBaseTitle', { name }) : t('deletePageTitle', { name });
  confirm(app, heading, lines, t('deleteConfirm'), () => {
    if (
      (valid && !valid()) ||
      trashOption(app, true) !== mode ||
      before !== snapshot() ||
      sources.some((s) => service.fileOf(s.entry) !== s.file) ||
      service.node(entry.id)?.entry.parent !== entry.parent
    ) {
      new Notice(t('insertPlaceChanged'));
      return;
    }
    const progress = progressNotice((done, total) => t('deleteProgress', { name, done, total }));
    service
      .remove(entry, (done, total) => progress.step(done, total), rowComments(), mode)
      .then(
        (retained) => {
          progress.close();
          new Notice(t('itemDeleted', { name }));
          if (retained.length) new Notice(t('pageFilesKept', { paths: retained.join(', ') }), 0);
          after?.();
        },
        (error: unknown) => {
          progress.close();
          console.error('Buba: section item not deleted', error);
          new Notice(t('deleteFailed', { error: String(error) }));
        },
      );
  });
}

function orphanLabel(o: Orphan): string {
  const prop = (o.prop ?? '').replace(/^note\./, '');
  switch (o.reason) {
    case 'noRow':
      return t('cleanFilesRow');
    case 'noLink':
      return tc('cleanLostFile', { name: (o.path ?? o.id).split('/').pop() ?? o.id });
    case 'unreadable':
      return t('cleanUnreadable');
    case 'duplicate':
      return t('cleanDuplicate', { prop });
    case 'noForward':
      return t('cleanNoForward', { prop });
    case 'noRelation':
      return t('cleanNoRelation', { prop });
    case 'stray':
      return t('cleanStray', { path: o.path ?? o.id });
  }
}

/**
 * Whether lost files cannot be told now: Obsidian is still indexing the vault (a row's «Files» value and a note's embed
 * are not in its cache yet) or Sync is still bringing other devices' notes and comments.
 */
export const lostFilesWait = (app: App): boolean => obsidianIndexing(app) || syncBusy(app);

/**
 * Files in the folders of the base's rows that nothing leads to (core/bases/cleanup.ts `findLostFiles`): no value of a
 * row, no link or embed of a note (Obsidian's resolved links, and unresolved ones by the path a moved row's file had),
 * no comment of the row, no change in the last ten minutes. Nothing is listed without the comments' journals, while
 * `lostFilesWait`, and for a row whose note Obsidian has not parsed (not indexed yet, broken YAML).
 */
export function lostFiles(app: App, service: SectionService, baseId: string): Orphan[] {
  const comments = rowComments();
  if (!comments || lostFilesWait(app)) return [];
  // Every row note has its id in its properties: none read means the cache has not parsed the note.
  const rows = service.store
    .rows(baseId)
    .filter((row) => Object.keys(service.store.frontmatter(row)).length > 0);
  const files: RowFile[] = [];
  const root = app.vault.getAbstractFileByPath(basePaths(baseId).files);
  if (root instanceof TFolder)
    for (const dir of root.children) {
      if (!(dir instanceof TFolder)) continue;
      const walk = (f: TAbstractFile) => {
        if (f instanceof TFile)
          files.push({ rowId: dir.name, path: f.path, bytes: f.stat.size, mtime: f.stat.mtime });
        else if (f instanceof TFolder) f.children.forEach(walk);
      };
      walk(dir);
    }
  if (!files.length || !rows.length) return [];
  const linked = new Set<string>();
  const cache = app.metadataCache;
  for (const links of [cache.resolvedLinks, cache.unresolvedLinks])
    for (const targets of Object.values(links ?? {}))
      for (const path of Object.keys(targets)) linked.add(path);
  for (const row of rows) {
    // A «Files» value is `[[<path>|<name>]]`, kept here even where the metadata cache does not count property links.
    for (const value of Object.values(service.store.frontmatter(row)))
      for (const v of asList(value)) {
        const link = parseLink(v);
        if (link) linked.add(cache.getFirstLinkpathDest(link.path, row.path)?.path ?? link.path);
      }
    for (const c of comments.get(row.path).comments) for (const path of c.files ?? []) linked.add(path);
  }
  return findLostFiles(new Set(rows.map((f) => f.basename)), files, linked);
}

/** "Clean up": the base's orphans with their sizes; to the trash only after the person confirms. */
export async function openCleanup(baseId: string): Promise<void> {
  if (!ctx) return;
  const { app, service } = ctx;
  const name = service.store.baseName(baseId);
  //                                                                                                   
  const refusal = service.store.refusal(baseId, 'structure-write');
  if (refusal) return void new Notice(lockNotice(refusal));
  const waiting = lostFilesWait(app);
  let orphans: Orphan[];
  try {
    orphans = [...(await service.orphans(baseId)), ...lostFiles(app, service, baseId)];
  } catch (error) {
    new Notice(t('deleteFailed', { error: String(error) }));
    return;
  }
  if (!orphans.length) {
    new Notice(waiting ? tc('cleanLostWaitNothing', { name }) : t('cleanNothing', { name }));
    return;
  }
  const total = orphansSize(orphans);
  const totalText = { files: t('filesCount', { count: total.files }), size: size(total.bytes) };
  const list = orphans.map(
    (o) => `${orphanLabel(o)} — ${t('filesCount', { count: o.files })}, ${size(o.bytes)}`,
  );
  const lines = [t('cleanText'), trashLine(trashOption(app)).text, t('cleanTotal', totalText)];
  if (waiting) lines.push(tc('cleanLostWait'));
  confirm(
    app,
    t('cleanTitle', { name }),
    lines,
    t('cleanConfirm'),
    () => {
      service
        .cleanUp(baseId, orphans, () => lostFiles(app, service, baseId))
        .then(
          (removed) => {
            const gone = orphansSize(removed);
            new Notice(
              t('cleanDone', { files: t('filesCount', { count: gone.files }), size: size(gone.bytes) }),
            );
          },
          (error: unknown) => new Notice(t('deleteFailed', { error: String(error) })),
        );
    },
    list,
  );
}

/* 
                                                                                                            
                                                                 
 */
export function askDuplicate(entry: SectionEntry): void {
  if (!ctx) return;
  const { app, service } = ctx;
  const inside = service.deletion(entry).filter((n) => n.entry.id !== entry.id);
  const name = entry.title || t('untitled');
  const run = (deep: boolean) => {
    //                                                                                          
    const newer = service.newerInCopy(entry, deep);
    if (newer !== null) return void new Notice(t('newerBaseNoCopy', { name: newer }));
    const progress = progressNotice((done, total) => t('copyProgress', { name, done, total }));
    return service
      .duplicate(entry, deep, (done, total) => progress.step(done, total))
      .then(
        (file) => {
          progress.close();
          if (file) reveal(service.node(entry.id)?.parent ?? null);
        },
        (error: unknown) => {
          progress.close();
          console.error('Buba: section item not copied', error);
          new Notice(t('copyFailed', { error: String(error) }));
        },
      );
  };
  if (entry.kind !== 'page' || !inside.length) {
    void run(false);
    return;
  }
  const names = inside
    .reverse()
    .slice(0, 5)
    .map((n) => n.entry.title || t('untitled'))
    .join(', ');
  new ChoiceModal<boolean>(
    app,
    t('duplicateTitle', { name }),
    [t('duplicateInsideText', { count: inside.length, names })],
    [
      { text: t('duplicateOnlyPage'), value: false },
      { text: t('duplicateWithInside'), value: true, main: 'cta' },
    ],
    (deep) => {
      if (deep !== null) void run(deep);
    },
  ).open();
}

import type { BlockMove } from '../platform/bases/block-move.ts';

interface Place {
  id: string | null;
  title: string;
  path: string;
}

/** "Move to…": the pages it can go into and the top of the section — the phone's way to drag. */
class MoveModal extends FuzzySuggestModal<Place> {
  readonly places: Place[];
  readonly pick: (place: Place) => void;

  constructor(app: App, places: Place[], pick: (place: Place) => void, title: string) {
    super(app);
    this.places = places;
    this.pick = pick;
    this.setPlaceholder(title);
  }
  getItems(): Place[] {
    return this.places;
  }
  getItemText(p: Place): string {
    return p.path;
  }
  override renderSuggestion(m: FuzzyMatch<Place>, el: HTMLElement): void {
    el.addClass('buba-menu-option-lines');
    el.createDiv({ cls: 'buba-menu-option-title', text: m.item.title });
    if (m.item.path !== m.item.title)
      el.createDiv({ cls: 'suggestion-note buba-menu-option-detail', text: m.item.path });
  }
  onChooseItem(p: Place): void {
    this.pick(p);
  }
}

export function pickLinkedPage(
  app: App,
  service: SectionService,
  source: TFile,
  pick: (id: string, title: string) => void,
  options?: { banned: ReadonlySet<string>; placeholder: string },
) {
  const paths = new Map<string, string>();
  const places: Place[] = [];
  for (const n of flatten(service.tree())) {
    if (n.entry.kind !== 'page') continue;
    const title = n.entry.title || t('untitled');
    const path = (n.parent ? (paths.get(n.parent) ?? '') + ' / ' : '') + title;
    paths.set(n.entry.id, path);
    if (!options?.banned.has(n.entry.id) && service.pageFile(n.entry.id) !== source)
      places.push({ id: n.entry.id, title, path });
  }
  new MoveModal(
    app,
    places,
    (p) => {
      if (p.id && service.pageFile(p.id)) pick(p.id, p.title);
    },
    options?.placeholder ?? t('insPageLink'),
  ).open();
}

export function askBlockMove(request: BlockMove): void {
  const origin = ctx;
  if (!origin || !request.current()) return;
  const { app, service } = origin;
  const node = request.childId ? service.node(request.childId) : null;
  const banned = new Set(node ? subtree(node).map((n) => n.entry.id) : []);
  if (request.target && service.pageFile(request.target.basename) === request.target)
    banned.add(request.target.basename);
  pickLinkedPage(
    app,
    service,
    request.file,
    (id, title) => {
      const target = service.pageFile(id);
      if (!target || ctx !== origin || !request.current()) {
        new Notice(t('insertPlaceChanged'));
        return;
      }
      void service.moveBlock(request, target).then(
        (ordered) => {
          if (ctx === origin && node) origin.expand(id);
          new Notice(t(ordered ? 'blockMoved' : 'blockMovedOrder', { name: title }));
        },
        (error: unknown) =>
          new Notice(isNewerBase(error) ? t('newerBaseNotice') : t('moveFailed', { error: String(error) })),
      );
    },
    {
      banned,
      placeholder: node ? t('moveTitle', { name: node.entry.title || t('untitled') }) : t('moveBlockTo'),
    },
  );
}

export function askMove(entry: SectionEntry): void {
  if (!ctx) return;
  const { app, service } = ctx;
  const tree = service.tree();
  const self = service.node(entry.id);
  const banned = new Set(self ? subtree(self).map((n) => n.entry.id) : [entry.id]);
  const titleOf = (id: string | null): string => (id && service.node(id)?.entry.title) || t('untitled');
  const pathOf = (id: string): string => {
    const parts: string[] = [];
    for (let at: string | null = id; at; at = service.node(at)?.parent ?? null) parts.unshift(titleOf(at));
    return parts.join(' / ');
  };
  const places: Place[] = [];
  if (self?.parent !== null) places.push({ id: null, title: t('moveToTop'), path: t('moveToTop') });
  for (const n of flatten(tree))
    if (n.entry.kind === 'page' && !banned.has(n.entry.id) && self?.parent !== n.entry.id)
      places.push({ id: n.entry.id, title: titleOf(n.entry.id), path: pathOf(n.entry.id) });
  new MoveModal(
    app,
    places,
    (p) => {
      service.moveTo(entry.id, p.id).then(
        (moved) => {
          if (moved && p.id) ctx?.expand(p.id);
        },
        (error: unknown) =>
          new Notice(isNewerBase(error) ? t('newerBaseNotice') : t('moveFailed', { error: String(error) })),
      );
    },
    t('moveTitle', { name: entry.title || t('untitled') }),
  ).open();
}
