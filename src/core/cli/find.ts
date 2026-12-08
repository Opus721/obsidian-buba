//                                                                                                                    
// vault or in a folder with subfolders, with the tags, rating and mark of each. Selection matches the grid's "Tag" and "Untagged" sources
// (`src/core/tags/sources.ts`); Eagle returns items with tags and rating the same way
// (https://api.eagle.cool/item/list). No `obsidian` import.
import type { BubaStorage, FileMarks, Mark, Rating } from '../storage/types.ts';
import { tagSourcePaths, untaggedSourcePaths } from '../tags/sources.ts';
import { CliError } from './answer.ts';
import { checkPath, checkTag, type Params } from './input.ts';
import { checkMark } from './marks.ts';

/**
 * Query: a tag (`null` for untagged files, unless `mark` is given), a colour mark (`undefined` — not asked) and a
 * folder (`null` for the whole vault).
 */
export interface FindQuery {
  readonly tag: string | null;
  readonly mark?: Mark;
  readonly folder: string | null;
}

/** A file in the answer. */
export interface FoundFile {
  path: string;
  tags: string[];
  rating: Rating;
  mark: Mark | null;
}

/** Vault files visible to the grid: all paths and an existence check. */
export interface VaultFiles {
  all: () => string[];
  exists: (path: string) => boolean;
}

/**
 * Exactly one of `tag=<tag>`, bare `untagged` (Obsidian passes it as the string `"true"`) and `mark=<colour>`, else
 * `bad-query`; the tag goes through `checkTag`, the mark through `checkMark` (`none` is not a mark to find), the
 * optional `folder=<folder>` through `checkPath`.
 */
export function parseFind(params: Params): FindQuery {
  const { tag, untagged, mark, folder } = params;
  const asked = [tag, untagged, mark].filter((flag) => flag !== undefined).length;
  if (asked !== 1 || (untagged !== undefined && untagged !== 'true'))
    throw new CliError('bad-query', 'exactly one is needed: tag=<tag>, untagged or mark=<colour>');
  const where = folder === undefined ? null : checkPath(folder);
  if (mark !== undefined) {
    const colour = checkMark(mark);
    if (colour === null) throw new CliError('bad-mark', mark);
    return { tag: null, mark: colour, folder: where };
  }
  return { tag: tag === undefined ? null : checkTag(tag), folder: where };
}

/**
 * Files of the query with tags and rating. With a folder, only paths inside it and its subfolders (`refs2/`
 * is not inside `refs`); sorted by path as strings, so the order is stable between calls.
 */
export function findFiles(
  query: FindQuery,
  storage: Pick<BubaStorage, 'get' | 'filesWithTag' | 'untagged'> & Partial<Pick<FileMarks, 'mark'>>,
  files: VaultFiles,
): FoundFile[] {
  const inFolder = (path: string) => query.folder === null || path.startsWith(`${query.folder}/`);
  const markOf = (path: string): Mark | null => storage.mark?.(path) ?? null;
  const paths =
    query.mark !== undefined
      ? files
          .all()
          .filter(inFolder)
          .filter((path) => markOf(path) === query.mark)
      : query.tag === null
        ? untaggedSourcePaths(files.all().filter(inFolder), storage)
        : tagSourcePaths(query.tag, storage, files.exists).filter(inFolder);
  return [...new Set(paths)].sort().map((path) => {
    const { tags, rating } = storage.get(path);
    return { path, tags, rating, mark: markOf(path) };
  });
}
