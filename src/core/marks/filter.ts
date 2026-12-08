//                                                                                                                   
// «Tags». Each says which values the files of a place have, with their counts, and whether a file fits a choice; the
// grid adds the sections up by «and», a section's values by «or» (core/filter/grid-filter.ts). No `obsidian` import.
import type { FilterOption, GridFilterSection } from '../filter/grid-filter.ts';
import { openMessages } from '../comments/comments.ts';
import { t } from '../i18n/dict/marks.ts';
import { MARKS, tagKey, type FileComment, type Mark, type Rating } from '../storage/types.ts';
import { markCss, markName } from './mark.ts';

/** What the sections read of a file. */
export interface MarkRecords {
  mark(path: string): Mark | null;
  get(path: string): { tags: readonly string[]; rating: Rating; comments: readonly FileComment[] };
  /** A tag's colour, for its chip in the filter; absent leaves a neutral chip. */
  tagColor?(tag: string): unknown;
  onChange?(listener: (paths: string[]) => void): () => void;
}

/** The value of «No mark», «No rating», «No tags» — no colour, rating or tag is called so. */
export const NONE = 'none';
/** The one value of «Comments»: open discussions. */
export const OPEN = 'open';

const counted = <T>(paths: readonly string[], valuesOf: (path: string) => readonly T[]): Map<T, number> => {
  const counts = new Map<T, number>();
  for (const path of paths)
    for (const value of valuesOf(path)) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
};

const stars = (rating: number): string => '★'.repeat(rating);

/** A tag's key as tags compare (`tagKey`); a tag that has none is its own text. */
const keyOf = (tag: string): string => tagKey(tag) ?? tag;

/**
 * The four sections over `records` (read at each call: storage opens after load). Their order: «Mark», «Comments»,
 * «Rating», «Tags»; a section shows only values some file of the place has.
 */
export function markSections(records: () => MarkRecords | undefined): GridFilterSection[] {
  const follow = (listener: () => void): (() => void) =>
    records()?.onChange?.(() => listener()) ?? (() => {});
  const markOf = (path: string): string => records()?.mark(path) ?? NONE;
  const ratingOf = (path: string): string => String(records()?.get(path).rating ?? 0);
  const tagsOf = (path: string): string[] => {
    const tags = records()?.get(path).tags ?? [];
    return tags.length ? [...new Set(tags.map(keyOf))] : [NONE];
  };
  const tagNames = new Map<string, string>();
  const tagOption = (value: string, count: number): FilterOption => {
    if (value === NONE) return { value, label: t('tagsNone'), count };
    const label = tagNames.get(value) ?? value;
    const color = records()?.tagColor?.(label);
    return { value, label, count, dot: typeof color === 'string' ? color : null };
  };
  return [
    {
      id: 'mark',
      title: t('mark'),
      order: 10,
      options(paths) {
        const counts = counted(paths, (path) => [markOf(path)]);
        const out: FilterOption[] = [];
        for (const mark of MARKS) {
          const count = counts.get(mark);
          if (count) out.push({ value: mark, label: markName(mark), count, color: markCss(mark) });
        }
        const none = counts.get(NONE);
        if (none) out.push({ value: NONE, label: t('markNone'), count: none });
        return out;
      },
      matches: (path, values) => values.has(markOf(path)),
      caption: (value) => (value === NONE ? t('markNone') : markName(value as Mark)),
      onChange: follow,
    },
    {
      id: 'comments',
      title: t('filterComments'),
      order: 20,
      options(paths) {
        const count = paths.filter((path) => openMessages(records()?.get(path).comments ?? []) > 0).length;
        return count ? [{ value: OPEN, label: t('filterOpenThreads'), count }] : [];
      },
      matches: (path, values) => values.has(OPEN) && openMessages(records()?.get(path).comments ?? []) > 0,
      caption: () => t('filterOpenThreads'),
      onChange: follow,
    },
    {
      id: 'rating',
      title: t('filterRating'),
      order: 30,
      options(paths) {
        const counts = counted(paths, (path) => [ratingOf(path)]);
        const out: FilterOption[] = [];
        for (let r = 5; r >= 1; r--) {
          const count = counts.get(String(r));
          if (count) out.push({ value: String(r), label: stars(r), count, stars: r });
        }
        const none = counts.get('0');
        if (none) out.push({ value: '0', label: t('ratingNone'), count: none });
        return out;
      },
      matches: (path, values) => values.has(ratingOf(path)),
      caption: (value) => (value === '0' ? t('ratingNone') : stars(Number(value))),
      onChange: follow,
    },
    {
      id: 'tags',
      title: t('filterTags'),
      order: 40,
      options(paths) {
        // A tag by its first spelling, as the tag list shows it; the most used first, then by name.
        for (const path of paths)
          for (const tag of records()?.get(path).tags ?? [])
            if (!tagNames.has(keyOf(tag))) tagNames.set(keyOf(tag), tag);
        const counts = counted(paths, tagsOf);
        const none = counts.get(NONE);
        counts.delete(NONE);
        const out: FilterOption[] = [...counts]
          .map(([value, count]) => tagOption(value, count))
          .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
        if (none) out.push(tagOption(NONE, none));
        return out;
      },
      missingOption: (value) => tagOption(value, 0),
      matches: (path, values) => tagsOf(path).some((tag) => values.has(tag)),
      caption: (value) => (value === NONE ? t('tagsNone') : (tagNames.get(value) ?? value)),
      onChange: follow,
    },
  ];
}
