// A repeating task marked done (stage 6, core/bases/repeat.ts), one write for every place that marks it: a view's
// checkbox, the row page, the agent's `buba:task-done`. The status goes back to its default and the due date to
// the next time, in one write; a Buba comment on the row keeps the history ("Repeated: done on…").
import type { TFile } from 'obsidian';
import { civilToday, type CivilDate } from '../../core/bases/dates.ts';
import type { FieldSchema } from '../../core/bases/fields.ts';
import { repeatOnDone } from '../../core/bases/repeat.ts';
import { intlLanguage } from '../../core/bases/values.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import type { BubaStorage, FileComment, JournalGuard } from '../../core/storage/types.ts';
import type { Author } from './row-history.ts';
import type { BasesStore } from './store.ts';

/**
 * What was written instead of "done": the status back, the next due date, the note left as a comment; `before` —
 * the two values as they were and `comment` — the note once written (`null` if it failed), for an undo.
 */
export interface RepeatDoneWrite {
  status: string | null;
  due: string;
  note: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  range: boolean;
  bindingCurrent: () => boolean;
  comment: Promise<FileComment | null>;
}

/**
 * Writes the status `value` of `field` (note key `key`) as a repeating task done, when it is one; `null` — an
 * ordinary status write, nothing written. The note goes to the row's comments without waiting for the journal.
 */
export async function writeRepeatDone(
  store: BasesStore,
  comments: Pick<BubaStorage, 'addComment'> | undefined,
  file: TFile,
  baseId: string,
  field: FieldSchema,
  key: string,
  value: unknown,
  author?: Author,
  guard?: (props: readonly string[], actual: Readonly<Record<string, unknown>>) => boolean,
): Promise<RepeatDoneWrite | null> {
  const fm = store.frontmatter(file);
  const today = civilToday();
  const fields = store.fields(baseId);
  const done = repeatOnDone(fields, field, fm[key], value, fm, today, store.base(baseId)?.role?.fields.due);
  if (!done) return null;
  const after: Record<string, unknown> = { [key]: done.status, [done.dueKey]: done.due };
  if (done.end) {
    if (done.end.value === undefined) throw new Error(t('dateRangeChanged'));
    after[done.end.key] = done.end.value;
  }
  const before = Object.fromEntries(Object.keys(after).map((k) => [k, fm[k]]));
  const bindingCurrent = () =>
    store
      .fields(baseId)
      .some(
        (f) =>
          f.id === done.dueId &&
          f.type === 'date' &&
          f.prop === `note.${done.dueKey}` &&
          f.end === done.end?.key,
      );
  const dependencies = [
    field.prop,
    `note.${done.dueKey}`,
    ...(done.end ? [`note.${done.end.key}`] : []),
    ...fields.filter((f) => f.type === 'repeat').map((f) => f.prop),
  ];
  await store.writeMany(file, after, {
    ...(author ? { author } : {}),
    guard: (actual) =>
      dependencies.every(
        (p) => JSON.stringify(actual[p.slice(5)] ?? null) === JSON.stringify(fm[p.slice(5)] ?? null),
      ) &&
      bindingCurrent() &&
      (!guard || guard(dependencies, actual)),
  });
  const note = repeatDoneNote(today, done.next);
  return {
    status: done.status,
    due: done.due,
    note,
    before,
    after,
    range: !!done.end,
    bindingCurrent,
    comment: writeRepeatNote(comments, file, note, () => store.refuseFreshRow(file)),
  };
}

/** The note a repeating task done leaves in its comments: the day it was done and the next due date. */
export function repeatDoneNote(done: CivilDate, next: CivilDate): string {
  const day = (d: CivilDate) =>
    new Date(d.year, d.month - 1, d.day).toLocaleDateString(intlLanguage(), {
      day: 'numeric',
      month: 'long',
    });
  return t('repeatDoneNote', { done: day(done), next: day(next) });
}

/** The note goes to the row's comments without waiting for the journal; `null` — it was not written. */
export function writeRepeatNote(
  comments: Pick<BubaStorage, 'addComment'> | undefined,
  file: TFile,
  note: string,
  guard?: JournalGuard,
): Promise<FileComment | null> {
  return (comments?.addComment(file.path, note, undefined, undefined, guard) ?? Promise.resolve(null)).catch(
    (error: unknown) => {
      console.error('Buba: repeat note not written', error);
      return null;
    },
  );
}
