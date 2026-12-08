// Labels of the bases module added after its main dictionary (bases.ts) was frozen for other work: a lost file in
// «Clean up…» (G60) and the rollup line about cancelled rows (G23). Shared by the core and the interface.
import { translator, type Dictionary } from '../index.ts';

const en = {
  cleanLostFile: 'File nothing links to: {name}',
  cleanLostWait:
    'Files nothing links to are not looked for now: Obsidian is still indexing the vault or Sync is bringing changes. Try again later.',
  cleanLostWaitNothing:
    'Nothing to clean up in «{name}» for now. Files nothing links to are looked for once Obsidian has indexed the vault and Sync is done.',
  rollupCancelledHint: 'Cancelled rows are not counted: the percent is of the other rows.',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    cleanLostFile: 'Файл, на который ничто не ссылается: {name}',
    cleanLostWait:
      'Файлы, на которые ничто не ссылается, сейчас не ищутся: Obsidian ещё индексирует хранилище или Sync приносит изменения. Попробуйте позже.',
    cleanLostWaitNothing:
      'В «{name}» пока нечего очищать. Файлы, на которые ничто не ссылается, ищутся, когда Obsidian проиндексирует хранилище и Sync закончит.',
    rollupCancelledHint: 'Отменённые строки не считаются: процент — от остальных строк.',
  },
};

export const t = translator(strings);
