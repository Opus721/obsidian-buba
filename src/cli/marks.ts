// `buba:tag`, `buba:rate`, `buba:comment`, `buba:mark`: tag, rating, comment and colour mark of files from an agent
// command. A thin wrapper over storage writes: only storage writes journal lines in the data folder `__buba-data/` (and the
// legacy `Buba/`). A call with any invalid path fails as a whole before writing.
import type { Plugin } from 'obsidian';
import { CliError } from '../core/cli/answer.ts';
import { MARK_VALUES, parseComment, parseMark, parseRate, parseTag } from '../core/cli/marks.ts';
import { openThreadOf } from '../core/cli/threads.ts';
import type { BubaStorage, FileMarks } from '../core/storage/types.ts';
import { historicalComment } from '../core/storage/comment-source.ts';
import { registerBubaCli } from '../platform/cli.ts';

const PATH_FLAG = { value: '<file>', description: 'file path from the vault root' };
const PATHS_FLAG = {
  value: '<JSON array>',
  description: 'several files: a JSON array of paths from the vault root, instead of path',
};

export function registerMarks(plugin: Plugin): void {
  registerBubaCli(
    plugin,
    'tag',
    'add or remove a tag on files',
    {
      path: PATH_FLAG,
      paths: PATHS_FLAG,
      tag: { value: '<tag>', description: 'tag; case-insensitive' },
      remove: { description: 'remove the tag instead of adding it' },
    },
    async (params) => {
      const { paths, tag, remove } = parseTag(params);
      const storage = writable(plugin, paths);
      if (remove) await storage.removeTags(paths, [tag]);
      else await storage.addTags(paths, [tag]);
      return { action: remove ? 'remove' : 'add', tag, paths };
    },
  );

  registerBubaCli(
    plugin,
    'rate',
    'set the rating of files',
    {
      path: PATH_FLAG,
      paths: PATHS_FLAG,
      rating: { value: '<0-5>', description: 'rating from 0 to 5; 0 is no rating' },
    },
    async (params) => {
      const { paths, rating } = parseRate(params);
      await writable(plugin, paths).setRating(paths, rating);
      return { rating, paths };
    },
  );

  registerBubaCli(
    plugin,
    'comment',
    'add a comment to a file — a new thread or an answer in an open one — or delete one by id',
    {
      path: PATH_FLAG,
      text: { value: '<text>', description: 'text of the new comment' },
      thread: {
        value: '<id>',
        description:
          'answer in this open thread: its id or the id of any of its messages (buba:info threads)',
      },
      delete: { value: '<id>', description: 'id of the comment to delete (buba:info)' },
    },
    async (params) => {
      const query = parseComment(params);
      const { path } = query;
      const storage = writable(plugin, [path]);
      if ('text' in query) {
        let thread: string | null = null;
        if (query.thread !== undefined) {
          thread = openThreadOf(storage.get(path).comments, query.thread);
          if (thread === null) throw new CliError('no-thread', query.thread);
        }
        const { id, text, at, device } = await storage.addComment(
          path,
          query.text,
          undefined,
          ...(thread === null ? [] : [{ thread }]),
        );
        return { path, comment: { id, text, at, device, ...(thread === null ? {} : { thread }) } };
      }
      const id = query.delete;
      const comment = storage.get(path).comments.find((c) => c.id === id);
      if (!comment) throw new CliError('no-comment', id);
      if (historicalComment(comment)) throw new CliError('not-author', 'historical comment is read-only');
      await storage.removeComment(path, id);
      return { path, deleted: id };
    },
  );

  registerBubaCli(
    plugin,
    'mark',
    'set or take off the colour mark of files',
    {
      path: PATH_FLAG,
      paths: PATHS_FLAG,
      mark: { value: `<${MARK_VALUES}>`, description: 'colour of the mark; none takes it off' },
    },
    async (params) => {
      const { paths, mark } = parseMark(params);
      const storage = writable(plugin, paths) as BubaStorage & Partial<FileMarks>;
      if (!storage.setMark) throw new CliError('no-storage');
      await storage.setMark(paths, mark);
      return { mark, paths };
    },
  );
}

/**
 * Storage for writing, if every path is an existing file: a folder gives
 * `not-a-file`, nothing gives `not-found`, missing storage gives `no-storage`.
 * Storage is read from the plugin at call time, as in `buba:info`.
 */
function writable(plugin: Plugin, paths: readonly string[]): BubaStorage {
  const { vault } = plugin.app;
  for (const path of paths)
    if (!vault.getFileByPath(path))
      throw new CliError(vault.getFolderByPath(path) ? 'not-a-file' : 'not-found', path);
  const storage = (plugin as Plugin & { storage?: BubaStorage }).storage;
  if (!storage) throw new CliError('no-storage');
  return storage;
}
