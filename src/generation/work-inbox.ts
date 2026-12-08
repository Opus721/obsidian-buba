// The `work` kind of the inbox: an agent without the Obsidian command line drops
// `{kind: "work", path, text, by?}` into the inbox and the note goes into the file's work log as by
// `buba:work`. Every synced device takes the same request, so the note id comes from the request
// (`inboxWorkId`) and the copies fold into one note. A file that sync has not brought yet makes it wait.
import type { Plugin } from 'obsidian';
import { CliError } from '../core/cli/answer.ts';
import { workRequest } from '../core/cli/work.ts';
import { requestName } from '../core/inbox/request.ts';
import { inboxWorkId } from '../core/storage/work.ts';
import { registerInboxKind } from '../platform/inbox.ts';
import { workStorage } from '../platform/work.ts';

export const WORK_KIND = 'work';

export function registerWorkInbox(plugin: Plugin): void {
  const { vault } = plugin.app;
  registerInboxKind(plugin, WORK_KIND, async (request, file) => {
    try {
      const { path, note } = workRequest(request);
      if (!vault.getFileByPath(path)) {
        if (vault.getFolderByPath(path)) return { refused: new CliError('not-a-file', path).message };
        return { wait: new CliError('not-found', path).message };
      }
      const storage = workStorage(plugin);
      if (!storage) return { wait: new CliError('no-storage').message };
      await storage.addInboxWork(path, note, inboxWorkId(requestName(file), path, note));
      return { done: true };
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      return { refused: error.message };
    }
  });
}
