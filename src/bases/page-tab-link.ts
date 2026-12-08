// The page tab has an add-existing command of its own. A normal relation property only edits links.
import { Notice, type TFile } from 'obsidian';
import { noteKey, READ_ONLY_TYPES } from '../core/bases/fields.ts';
import { filterDefaults } from '../core/bases/filters.ts';
import { parseLink } from '../core/bases/links.ts';
import {
  layoutData,
  retargetTabFilter,
  tabBinding,
  tabFilters,
  tabPath,
  type BaseTab,
} from '../core/bases/page.ts';
import { SERVICE_KEYS } from '../core/bases/row.ts';
import { asList } from '../core/bases/values.ts';
import { t } from '../core/i18n/dict/bases.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { menuRow, Popover } from '../platform/bases/ui/popover.ts';
import { openRelationPicker } from '../platform/bases/ui/relation-picker.ts';
import { editBaseFilter, firstViewFilters } from '../platform/bases/yaml.ts';

/** Relation visibility on the page is a presentation setting. Row-write permission is required on both bases. */
export function tabLinkField(db: Db, tab: BaseTab, file: TFile): string | null {
  if (db.baseLocked() || db.baseLocked(tab.base)) return null;
  for (const field of db.store.fields(db.baseId)) {
    if (field.type !== 'relation' || !field.reverseOf || field.target !== tab.base) continue;
    const forward = db.forwardOf(field);
    if (!forward || noteKey(forward.field.prop) !== tab.key || forward.field.target !== db.baseId) continue;
    // Adding must not remove another file's link behind the user's back.
    if (field.limit === 'one' && db.related(file, field.prop).length) continue;
    return field.prop;
  }
  return null;
}

export async function openTabLinkMenu(
  db: Db,
  file: TFile,
  tab: BaseTab,
  anchor: HTMLElement,
  isCurrent: () => boolean,
): Promise<void> {
  const back = tabLinkField(db, tab, file);
  if (!back) return;
  // An unvisited tab has no .base file yet. Its initial filter only links back to this page.
  const path = tabPath(db.baseId, tab.id);
  const viewFile = db.app.vault.getFileByPath(path);
  const menu = new Popover(db.app, anchor, 'buba-base-menu buba-page-tab-menu', 290);
  menu.backTo = anchor;
  const other = db.other(tab.base);
  const fieldState = (baseId: string, prop: string) => JSON.stringify(db.store.field(baseId, prop) ?? null);
  const reverseState = fieldState(db.baseId, back);
  const forwardState = fieldState(tab.base, `note.${tab.key}`);
  const mtime = viewFile?.stat.mtime;
  const tabCurrent = () =>
    anchor.isConnected &&
    isCurrent() &&
    tabLinkField(db, tab, file) === back &&
    db.app.vault.getFileByPath(path) === viewFile &&
    viewFile?.stat.mtime === mtime &&
    fieldState(db.baseId, back) === reverseState &&
    fieldState(tab.base, `note.${tab.key}`) === forwardState;
  let filters: unknown[];
  try {
    filters = await firstViewFilters(db.app, viewFile);
  } catch (error) {
    menu.close();
    throw error;
  }
  if (menu.isClosed || !tabCurrent()) return menu.close();
  const defaults = Object.assign({}, ...filters.map((filter) => filterDefaults(filter))) as Record<
    string,
    unknown
  >;
  const writable = (key: string) =>
    key !== tab.key &&
    !SERVICE_KEYS.has(key) &&
    !READ_ONLY_TYPES.includes(other.schema(`note.${key}`).type) &&
    !other.schema(`note.${key}`).reverseOf;
  const fields = Object.entries(defaults).filter(([key]) => writable(key));
  const schema = fields.map(([key]) => fieldState(tab.base, `note.${key}`));
  const valid = () =>
    tabCurrent() &&
    fields.every(([key], i) => fieldState(tab.base, `note.${key}`) === schema[i] && writable(key));
  const hint = fields.length ? t('pageTabLinkSets') : t('pageTabLinkOnly');
  const changes = fields.map(([key, value]) => {
    const values = (Array.isArray(value) ? value : [value]).map((v) =>
      typeof v === 'boolean' ? t(v ? 'checked' : 'unchecked') : (parseLink(v)?.label ?? String(v)),
    );
    return `${other.displayName(`note.${key}`)} — ${values.join(', ')}`;
  });
  const title = t(
    db.store.base(tab.base)?.template === 'tasks' ? 'pageTabAddExistingTask' : 'pageTabAddExisting',
  );
  const action = menuRow(menu.el, { icon: 'link', label: title }, () => {
    if (!valid()) return menu.close();
    menu.close(false);
    openRelationPicker(db, anchor, file, back, () => {}, {
      hint,
      changes,
      valid,
      add: async (rows) => {
        // Some adapters preserve mtimes on replacement. Check the disclosed conditions again before writing.
        if (!valid() || JSON.stringify(await firstViewFilters(db.app, viewFile)) !== JSON.stringify(filters))
          throw new Error(t('pageTabLinkChanged'));
        let linked = 0;
        let stopped = false;
        try {
          for (const row of rows) {
            const forward = db.forwardOf(db.schema(back))?.field;
            const allowed = () =>
              valid() &&
              db.store.baseIdOf(row.path) === tab.base &&
              db.forwardOf(db.schema(back))?.field.id === forward?.id;
            if (!forward || !allowed()) throw new Error(t('pageTabLinkChanged'));
            const fm = db.store.frontmatter(row);
            const previous = asList(fm[tab.key]);
            if (
              previous.some((v) => {
                const link = parseLink(v);
                return link && db.resolve(link.path, row.path)?.path === file.path;
              })
            )
              continue;
            const own = db.rowLink(file);
            const values = Object.fromEntries(fields);
            values[tab.key] = forward.limit === 'one' ? own : [...previous, own];
            const expected = Object.fromEntries(Object.keys(values).map((key) => [key, fm[key]]));
            await other.writePageTabLink(row, values, expected, allowed);
            linked++;
          }
        } catch (error) {
          if (!linked) throw error;
          stopped = true;
        }
        if (linked) {
          try {
            await db.store.stampEdited(file);
          } catch (error) {
            console.warn('Buba: linked records saved; source edit stamp failed', error);
            new Notice(t('pageTabStampFailed'));
          }
        }
        if (stopped) new Notice(t('pageTabLinkPartial', { count: linked, total: rows.length }));
        return !stopped;
      },
    });
  });
  action.addClass('buba-page-tab-link-action', 'buba-menu-option-lines');
  const details = menu.el.createDiv({ cls: 'buba-base-pop-hint', text: hint });
  for (const change of changes) details.createDiv({ text: change });
  menu.place(anchor);
  action.focus({ preventScroll: true });
}

/** Serialize repairs to one tab. Other tabs and independent edits use the vault's write transactions. */
const repairing = new WeakMap<Db['store'], Set<string>>();

export async function repairTabBinding(
  db: Db,
  tab: BaseTab,
  choice: Pick<BaseTab, 'base' | 'key'>,
): Promise<void> {
  const path = tabPath(db.baseId, tab.id);
  const busy = repairing.get(db.store) ?? new Set<string>();
  if (busy.has(path)) return;
  busy.add(path);
  repairing.set(db.store, busy);
  try {
    const after = { ...tab, base: choice.base, key: choice.key };
    const current = () => db.pageLayout().tabs.find((item) => item.id === tab.id);
    const assertAllowed = () => {
      const old = current();
      if (
        old?.kind !== 'base' ||
        old.base !== tab.base ||
        old.key !== tab.key ||
        db.structureLocked() ||
        db.store.refusal(tab.base, 'view-write') ||
        db.store.refusal(after.base, 'view-write') ||
        tabBinding(db.baseId, after, (id) => db.store.fields(id)) !== 'valid'
      )
        throw new Error(t('pageTabLinkChanged'));
    };
    assertAllowed();
    const file = db.app.vault.getFileByPath(path);
    let original: unknown, written: unknown;
    if (file)
      await editBaseFilter(db.app, file, (filter) => {
        assertAllowed();
        original = filter;
        written = retargetTabFilter(filter, tab, after);
        return written;
      });
    try {
      assertAllowed();
      const expected = { page: db.store.base(db.baseId)?.page };
      const layout = db.pageLayout();
      const next = {
        ...layout,
        tabs: layout.tabs.map((item) =>
          item.id === tab.id ? { ...item, base: after.base, key: after.key } : item,
        ),
      };
      await db.store.savePage(db.baseId, layoutData(next) ?? undefined, expected);
    } catch (error) {
      if (file && JSON.stringify(original) !== JSON.stringify(written)) {
        const now = current();
        if (now?.kind === 'base' && now.base === tab.base && now.key === tab.key)
          await editBaseFilter(db.app, file, (filter) =>
            rollbackTabFilter(filter, original, written, tab, after),
          );
      }
      throw error;
    }
  } finally {
    busy.delete(path);
  }
}

/** Restore only our positive scope terms if an independent filter edit landed before the refusal. */
function rollbackTabFilter(
  current: unknown,
  original: unknown,
  written: unknown,
  before: BaseTab,
  after: BaseTab,
): unknown {
  if (JSON.stringify(current) === JSON.stringify(written)) return original;
  const terms = (node: unknown): unknown[] =>
    node && typeof node === 'object' && 'and' in node && Array.isArray(node.and)
      ? node.and.flatMap(terms)
      : [node];
  const previous = terms(original);
  const changed = tabFilters(after).and;
  const was = tabFilters(before).and;
  const undo = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const i = changed.indexOf(node);
      if (i < 0 || previous.includes(node)) return node;
      return previous.includes(was[i]) ? was[i] : undefined;
    }
    if (node && typeof node === 'object' && 'and' in node && Array.isArray(node.and))
      return { ...node, and: node.and.map(undo).filter((term) => term !== undefined) };
    return node;
  };
  return undo(current);
}
