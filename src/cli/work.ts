// `buba:work`: the agent work log of a file. An agent adds a free-text note on what it did to the file
// besides generating it (fitting, a retouch with a local tool, a crop), or deletes one of its notes by id;
// `buba:info` lists them. Storage writes the journal line.
import type { Plugin } from 'obsidian';
import { CliError } from '../core/cli/answer.ts';
import { parseWork } from '../core/cli/work.ts';
import { WORK_BY_MAX, WORK_TEXT_MAX } from '../core/storage/work.ts';
import { registerBubaCli } from '../platform/cli.ts';
import { workStorage } from '../platform/work.ts';

export function registerWork(plugin: Plugin): void {
  registerBubaCli(
    plugin,
    'work',
    'add a note to the work log of a file: what you did to it besides generating it (fitting, a retouch, a local tool); or delete one by id',
    {
      path: { value: '<file>', description: 'file path from the vault root' },
      text: {
        value: '<text>',
        description: `what you did and with what, up to ${WORK_TEXT_MAX} characters; never secrets. On Windows a value over 4 KB crashes Obsidian: a long note goes by an inbox request, see buba:passport-help`,
      },
      by: {
        value: '<name>',
        description: `who did it: your agent name, one line, up to ${WORK_BY_MAX} characters`,
      },
      delete: { value: '<id>', description: 'id of the note to delete (buba:info)' },
    },
    async (params) => {
      const query = parseWork(params);
      const { path } = query;
      const { vault } = plugin.app;
      if (!vault.getFileByPath(path))
        throw new CliError(vault.getFolderByPath(path) ? 'not-a-file' : 'not-found', path);
      const storage = workStorage(plugin);
      if (!storage) throw new CliError('no-storage');
      if ('note' in query) return { path, work: await storage.addWork(path, query.note) };
      const id = query.delete;
      if (!storage.work(path).some((note) => note.id === id)) throw new CliError('no-work', id);
      await storage.removeWork(path, id);
      return { path, deleted: id };
    },
  );
}
