//                                                                                                                 
// in Buba's data folder, above all files, so the vault is not cluttered and nothing is deleted by accident in
// the file explorer. A page is a row without a base: `buba-id`, `buba-created`, `title`, `aliases` (search and
// Ctrl+O find it by title), an optional `icon`, and `buba-parent` — the page it sits in; absent, at the top of
// the section. A link to a page is `[[<pageId>|Title]]`, as to a row: renaming never touches the file.
import { JOURNAL_DIR } from '../storage/types.ts';
import { isId } from './ids.ts';
import { EDITED_KEY, ICON_KEY, newRowFrontmatter, titleOf, type Frontmatter } from './row.ts';
import { knownTime } from './created.ts';

export const PAGES_DIR = `${JOURNAL_DIR}/pages`;
/** Per-parent order of the section's items: `order/<parentId>.json`, `order/root.json` for the top. */
export const ORDER_DIR = `${PAGES_DIR}/order`;
export const ROOT_KEY = 'root';
/** The page a page sits in. A base keeps its parent in `base.json` (`parent`). */
export const PARENT_KEY = 'buba-parent';
/** A page shown the whole width of its tab (E7); absent — the reading width, as Notion's default. */
export const FULL_WIDTH_KEY = 'buba-full-width';

export const pagePath = (pageId: string): string => `${PAGES_DIR}/${pageId}.md`;
export const pageFilesPath = (pageId: string): string => `${PAGES_DIR}/attachments/p_${pageId}`;
export const orderPath = (parent: string | null): string => `${ORDER_DIR}/${parent ?? ROOT_KEY}.json`;

/** The page id of a vault path `__buba-data/pages/<id>.md`, else `null`. */
export function pageIdOf(path: string): string | null {
  if (!path.startsWith(`${PAGES_DIR}/`)) return null;
  const rest = path.slice(PAGES_DIR.length + 1);
  if (rest.includes('/') || !rest.endsWith('.md')) return null;
  const id = rest.slice(0, -3);
  return id || null;
}

/** The parent key of an order file `order/<key>.json`: `null` for the top, `undefined` for any other path. */
export function orderParentOf(path: string): string | null | undefined {
  if (!path.startsWith(`${ORDER_DIR}/`) || !path.endsWith('.json')) return undefined;
  const key = path.slice(ORDER_DIR.length + 1, -'.json'.length);
  if (!key || key.includes('/')) return undefined;
  return key === ROOT_KEY ? null : key;
}

/** Frontmatter of a new page: as a new row, plus its parent. */
export function newPageFrontmatter(
  pageId: string,
  created: number,
  title: string,
  parent: string | null,
): Frontmatter {
  const fm = newRowFrontmatter(pageId, created, title);
  // A page is no row: nothing stamps its «Last edited» (G22).
  delete fm[EDITED_KEY];
  if (parent) fm[PARENT_KEY] = parent;
  return fm;
}

/** The parent written in a page: an id, else `null` (a link `[[id|…]]` written by hand counts too). */
export function parentOf(fm: Frontmatter | null | undefined): string | null {
  const raw = fm?.[PARENT_KEY];
  if (typeof raw !== 'string') return null;
  const m = /^\[\[([^\]|#]+)/.exec(raw.trim());
  const id = (m ? m[1]! : raw).trim();
  return isId(id) ? id : null;
}

/** What the section shows of a page or a base. */
export interface SectionEntry {
  kind: 'page' | 'base';
  id: string;
  title: string;
  icon?: unknown;
  /** The page it sits in, as written; the tree model checks it exists. */
  parent: string | null;
  /** Creation time, ms; items without an order are put after the ordered ones by it. */
  created: number | null;
}

/** A page's entry from its file name (the page id, as a row's) and frontmatter. */
export function pageEntry(pageId: string, fm: Frontmatter | null | undefined): SectionEntry {
  return {
    kind: 'page',
    id: pageId,
    title: titleOf(fm, ''),
    icon: fm?.[ICON_KEY],
    parent: parentOf(fm),
    created: knownTime(fm?.['buba-created']),
  };
}
