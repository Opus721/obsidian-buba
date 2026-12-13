//                                                                                                                    
// page»). The same way as a tab of a row page (core/bases/page.ts `tabFilters`): the embed gets its own `.base` file
// in the base's `tabs/` folder — the embedded view copied, with the base's filter plus «related to this page» — and
// the note's embed points at that file. Bases' `this` in an embed is the note it is drawn in, so every note that
// embeds the file shows its own rows; the base opened on its own keeps all its rows and views. A filter on the
// base's own view would not do: a base open in a tab takes the active note as `this` (Obsidian 1.14.4), so the base
// would show only the rows of whatever note was open beside it. No `obsidian` import.
import { relatedToThis } from './filters.ts';
import { basePaths, rowsFilter } from './paths.ts';

/*                                                                                                              */
export const LINKS_HERE = 'file.hasLink(this.file)';
/** Name start of an embed's own file in `tabs/` (a row page's tabs are `t…`). */
export const HERE_PREFIX = 'here-';

/** Path of an embed's own `.base` file. */
export const herePath = (baseId: string, id: string): string =>
  `${basePaths(baseId).dir}/tabs/${HERE_PREFIX}${id}.base`;

/** Whether a vault path is an embed's own `.base` file. */
export function isHerePath(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return /\/tabs\/[^/]+\.base$/.test(path) && name.startsWith(HERE_PREFIX);
}

const RELATED_HEAD = 'list(note[';
const RELATED_TAIL = ']).contains(this.file)';

/** The key of a `relatedToThis` condition; `null` — another condition. */
function relatedKey(cond: string): string | null {
  if (!cond.startsWith(RELATED_HEAD) || !cond.endsWith(RELATED_TAIL)) return null;
  try {
    const key: unknown = JSON.parse(cond.slice(RELATED_HEAD.length, -RELATED_TAIL.length));
    return typeof key === 'string' ? key : null;
  } catch {
    return null;
  }
}

/** The condition: rows whose relation `key` links to the page, or (`null`) rows with any link to it. */
export function hereCondition(key: string | null): string {
  return key === null ? LINKS_HERE : relatedToThis(key);
}

const isHere = (c: unknown): c is string =>
  typeof c === 'string' && (c === LINKS_HERE || relatedKey(c) !== null);

/** The top `and` conditions of a serialized filter (a lone condition is one). */
function topConditions(filter: unknown): unknown[] {
  if (filter === undefined || filter === null) return [];
  if (
    typeof filter === 'object' &&
    !Array.isArray(filter) &&
    Object.keys(filter).length === 1 &&
    Array.isArray((filter as { and?: unknown }).and)
  )
    return [...(filter as { and: unknown[] }).and];
  return [filter];
}

/** Keep the managed scope outside the editable conditions, even if those conditions become OR or NOT. */
export function scopedConditions(filter: unknown, folder: string) {
  const conditions = topConditions(filter);
  const fixed = conditions.filter((c): c is string => c === folder || isHere(c));
  const editable = conditions.filter((c) => !fixed.includes(c as string));
  // Buba writes an OR/NOT under the scope AND. Show that logical group as the editable root on reopening.
  const single = editable[0];
  const user =
    editable.length === 1 && single && typeof single === 'object' && ('or' in single || 'not' in single)
      ? single
      : { and: editable };
  return { fixed, user };
}

export function withScopedConditions(fixed: readonly string[], user: unknown): unknown {
  if (!fixed.length) return user;
  return { and: [...fixed, ...topConditions(user)] };
}

/** Which «related to this page» a filter has: the relation key, `null` for any link, `undefined` — none. */
export function relatedHereOf(filter: unknown): string | null | undefined {
  const found = topConditions(filter).find(isHere);
  if (found === undefined) return undefined;
  return found === LINKS_HERE ? null : relatedKey(found);
}

/** A filter with «related to this page» set to `key` or taken off (`undefined`); the rest stays as it is. */
export function withRelatedHere(filter: unknown, key: string | null | undefined): { and: unknown[] } {
  const rest = topConditions(filter).filter((c) => !isHere(c));
  if (key !== undefined) rest.push(hereCondition(key));
  return { and: rest };
}

/**
 * The embed's own `.base` file: the view at `viewIndex` of the base's file (the one the embed shows) with the base's
 * formulas, labels and summaries, filtered by the base's filter, its rows and «related to this page» (`undefined` —
 * without it: a view of an existing base put on a page, whose settings act only there, E6).
 */
export function hereYaml(
  base: Record<string, unknown>,
  viewIndex: number,
  baseId: string,
  key: string | null | undefined,
): Record<string, unknown> {
  const views = Array.isArray(base.views) ? (base.views as unknown[]) : [];
  const view = views[viewIndex] ?? views[0];
  const out: Record<string, unknown> = {};
  for (const k of ['formulas', 'properties', 'summaries'])
    if (base[k] !== undefined) out[k] = structuredClone(base[k]);
  // The file lives outside the rows: its filter names them, as a page tab's does.
  const own = rowsFilter(baseId);
  const filter = withRelatedHere(base.filters, key);
  if (!JSON.stringify(filter).includes(basePaths(baseId).rows)) filter.and.unshift(own);
  out.filters = filter;
  out.views = view && typeof view === 'object' ? [structuredClone(view)] : [];
  return out;
}

/**
 * The note's text with its embeds of a base retargeted to `to`: `![[link#sub|alias]]` where `matches(link, sub)`
 * (the link leads to the base file and shows the embedded view), the subpath dropped — the new file has one view.
 * `count` — how many were rewritten.
 */
export function retargetEmbeds(
  text: string,
  matches: (link: string, subpath: string) => boolean,
  to: string,
): { text: string; count: number } {
  let count = 0;
  const next = text.replace(
    /!\[\[([^\]|#\n]+)(#[^\]|\n]*)?(\|[^\]\n]*)?\]\]/g,
    (all, link: string, sub?: string, alias?: string) => {
      if (!matches(link.trim(), (sub ?? '').slice(1).trim())) return all;
      count++;
      return `![[${to}${alias?.startsWith('|↗ ') ? alias : ''}]]`;
    },
  );
  return { text: next, count };
}
