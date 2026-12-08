// `buba:info path=<file>`: tags, rating, colour mark, comments and open threads of a file as one JSON, plus what
// generated it, how many generations use it as a reference and the agent work log. Reads storage only.
import type { Plugin } from 'obsidian';
import { CliError } from '../core/cli/answer.ts';
import { checkPath } from '../core/cli/input.ts';
import { openThreads } from '../core/cli/threads.ts';
import type { BubaStorage, FileMarks } from '../core/storage/types.ts';
import { registerBubaCli } from '../platform/cli.ts';
import { passportStorage } from '../platform/passports.ts';
import { workStorage } from '../platform/work.ts';

export function registerInfo(plugin: Plugin): void {
  registerBubaCli(
    plugin,
    'info',
    'tags, rating, colour mark, comments, open threads, generation and agent work log of a file',
    { path: { value: '<file>', description: 'file path from the vault root' } },
    (params) => {
      const path = checkPath(params.path);
      const { vault } = plugin.app;
      if (!vault.getFileByPath(path))
        throw new CliError(vault.getFolderByPath(path) ? 'not-a-file' : 'not-found', path);
      const storage = storageOf(plugin);
      if (!storage) throw new CliError('no-storage');
      const { tags, rating, comments } = storage.get(path);
      const passports = passportStorage(plugin);
      const passport = passports?.passport(path) ?? null;
      return {
        path,
        tags,
        rating,
        mark: storage.mark?.(path) ?? null,
        // By date, as the panel shows them: an edited comment keeps its first date and its place.
        comments: [...comments]
          .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map(({ id, text, at, device }) => ({ id, text, at, device })),
        threads: openThreads(comments),
        generation: passport && { kind: passport.kind, model: passport.model, provider: passport.provider },
        usedIn: passports?.usedIn(path).length ?? 0,
        work: workStorage(plugin)?.work(path) ?? [],
      };
    },
  );
}

/** Plugin storage at call time, read like the tags module does: it opens in `onload` and may fail to open. */
function storageOf(plugin: Plugin): (BubaStorage & Partial<FileMarks>) | undefined {
  return (plugin as Plugin & { storage?: BubaStorage & Partial<FileMarks> }).storage;
}
