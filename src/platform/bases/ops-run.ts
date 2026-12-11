//                                                                                                              
// (`src/core/bases/ops/plan.ts`) written the way a cell, the row page and the comments panel write it — through the
// bases' store, so a view open next to the agent shows it at once and every line of the history carries the author,
// the way in and the operation's number (`oid`). Fields and the title in one write of the note (a repeating task put
// into «Done» leaves its note in the comments, as everywhere); a list field gets its items added or taken on the list
// as it is then; the page text is changed with a copy first (the owner restores it from «Restore Bases data from a
// copy»), and an embedded base the new text leaves out is put back at its end; a comment carries the operation's
// number as its repeat key; a new row gets the id the plan gave it. Nothing here deletes: a plan has no such step.
//
// The commands (`src/cli/bases-run.ts`) run their plans here at once; the device that applies the service's
//                                                                                                            
import type { App, TFile } from 'obsidian';
import { parseCivil } from '../../core/bases/dates.ts';
import { noteKey } from '../../core/bases/fields.ts';
import { TITLE_FIELD } from '../../core/bases/log/line.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import { locate, rowPath } from '../../core/bases/paths.ts';
import { CREATED_BY_KEY, ID_KEY, type Frontmatter } from '../../core/bases/row.ts';
import { asList } from '../../core/bases/values.ts';
import { refuse } from '../../core/bases/ops/errors.ts';
import type { OpsPlan, PlanStep, TextStep } from '../../core/bases/ops/plan.ts';
import { editText } from '../../core/bases/ops/text.ts';
import { sha256Hex } from '../../core/link/sign.ts';
import { CliError } from '../../core/cli/answer.ts';
import { findTemplate } from '../../core/cli/base-values.ts';
import { itemKey } from '../../core/link/replica.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import type { BubaStorage, CommentEdit, FileComment } from '../../core/storage/types.ts';
import { repeatDoneNote, writeRepeatNote } from './repeat-done.ts';
import type { Author } from './row-history.ts';
import { defaultTemplate, rowFromTemplate, rowTemplates, type RowTemplate } from './row-templates.ts';
import type { BasesStore } from './store.ts';

/** How long a new row waits for the metadata cache to read it, so the answer shows its values. */
const NEW_ROW_WAIT_MS = 2_000;

/** Where a plan is written: the vault, its bases' store, the comments' journal at call time. */
export interface OpsTarget {
  app: App;
  store: BasesStore;
  comments(): (BubaStorage & Partial<CommentEdit>) | undefined;
}

/**
 * Who writes: the author of the history (`by`, `via`, and the plan's `oid` is added) and the role's name, which signs
 * a comment and «Created by» of a new row.
 */
export interface RunAs {
  author: Author;
  role: string;
  /** Exact semantic request preimage, rechecked after ledger awaits inside the native mutation. */
  nativeGuard?: (fm: Readonly<Frontmatter>) => boolean;
}

/** What a plan wrote: the row's note, and what the answer tells of besides. */
export interface PlanRun {
  file: TFile;
  /** A new row: the row template it was made from; `null` — none. */
  template?: RowTemplate | null;
  /** A repeating task put into «Done»: the note left in its comments. */
  repeatNote?: string;
  /** The comment written. */
  comment?: FileComment;
  /** The page text as written, and the embeds of bases put back at its end. */
  text?: { body: string; embedsKept: string[] };
}

/** Waits until the metadata cache has read a new note (its id is in the frontmatter), at most a moment. */
export async function readNew(app: App, file: TFile): Promise<void> {
  const { metadataCache } = app;
  const done = () => !!metadataCache.getFileCache(file)?.frontmatter?.[ID_KEY];
  if (done()) return;
  await new Promise<void>((resolve) => {
    const ref = metadataCache.on('changed', (changed) => {
      if (changed === file && done()) finish();
    });
    const timer = window.setTimeout(() => finish(), NEW_ROW_WAIT_MS);
    const finish = () => {
      metadataCache.offref(ref);
      window.clearTimeout(timer);
      resolve();
    };
  });
}

/**
 * The embeds of bases (a base file, or a view of it placed here) in a note's text that a new text leaves out: a base
 * inside a page shows where it is embedded, and without it the base is only listed under the page (E7). They are put
 * back at the end of the new text, as written (review of G25).
 */
export function lostEmbeds(app: App, note: TFile, before: string, after: string): string[] {
  const out: string[] = [];
  for (const m of before.matchAll(/!\[\[([^\]|#\n]+)(?:[#|][^\]\n]*)?\]\]/g)) {
    const embed = m[0];
    if (after.includes(embed) || out.includes(embed)) continue;
    const dest = app.metadataCache.getFirstLinkpathDest(m[1]!.trim(), note.path);
    if (dest?.extension === 'base' && locate(dest.path)) out.push(embed);
  }
  return out;
}

/** A text with the embeds left out put back at its end. */
export const withEmbeds = (text: string, kept: readonly string[]): string =>
  kept.length ? `${text.replace(/\s+$/, '')}\n${kept.join('\n')}\n` : text;

/** The author of a plan's writes: the role's, with the plan's number. */
const authorOf = (plan: OpsPlan, as: RunAs): Author => ({ ...as.author, oid: plan.oid });

/** The comments' journal, or the refusal the commands have given without it. */
function journal(target: OpsTarget): BubaStorage & Partial<CommentEdit> {
  const storage = target.comments();
  if (!storage) throw new CliError('no-storage');
  return storage;
}

/** The note key of a field of the base by id. */
function keyOf(store: BasesStore, baseId: string, fieldId: string): string {
  const field = store.fieldById(baseId, fieldId);
  const key = field ? noteKey(field.prop) : null;
  if (!key) throw new CliError('no-field', fieldId);
  return key;
}

/**
 * A new row (`new`): from a row template as «New» makes it (the one named, the base's default, or `none`), else with
 * the plan's values and the base's defaults; «Created by» is the role; then its page text, the role's change too.
 */
async function newRow(target: OpsTarget, plan: OpsPlan, step: Extract<PlanStep, { k: 'new' }>, as: RunAs) {
  const { app, store } = target;
  const author = authorOf(plan, as);
  const byKey = (values: Record<string, unknown>): Frontmatter => {
    const out: Frontmatter = {};
    for (const [f, value] of Object.entries(values))
      if (value !== null && value !== undefined) out[keyOf(store, plan.base, f)] = value;
    return out;
  };
  const given = byKey(step.values);
  const name = step.template ?? null;
  const template =
    name === 'none'
      ? null
      : name
        ? findTemplate(rowTemplates(app, store, plan.base), name)
        : defaultTemplate(app, store, plan.base);
  const created = { [CREATED_BY_KEY]: as.role };
  const file = template
    ? await rowFromTemplate(
        app,
        store,
        template,
        step.title,
        { ...given, ...created },
        undefined,
        undefined,
        author,
        plan.row,
      )
    : await store.createRow(
        plan.base,
        step.title,
        { ...byKey(step.defaults), ...given, ...created },
        { id: plan.row, author },
      );
  if (step.text) {
    const text = step.text;
    await app.vault.process(file, (data) => {
      store.refuseRowFormat(file, data);
      return `${data}${data.endsWith('\n') ? '' : '\n'}${text}\n`;
    });
    //                                                                            
    await store.history?.textEdited(store, file, author);
  }
  await readNew(app, file);
  return { file, template };
}

/** The list of a field with `add` or `drop` done on it as it is now: other items stay as they are. */
function listAfter(had: readonly unknown[], step: Extract<PlanStep, { k: 'add' | 'drop' }>): unknown[] {
  if (step.k === 'drop') {
    const gone = new Set(step.items.map(itemKey));
    return had.filter((x) => !gone.has(itemKey(x)));
  }
  const out = [...had];
  const there = new Set(had.map(itemKey));
  for (const item of step.items)
    if (!there.has(itemKey(item))) {
      there.add(itemKey(item));
      out.push(item);
    }
  return out;
}

/**
 * The page text changed (`text`), with a copy of the note first: the edit is made on the text as it is in the write
 * itself, so a text changed since it was planned is refused (`stale`, `text-anchor`) and nothing is written. An
 * embedded base the new text leaves out goes back at its end.
 */
async function writeText(
  target: OpsTarget,
  file: TFile,
  step: TextStep,
  plan: OpsPlan,
  as: RunAs,
): Promise<{ body: string; embedsKept: string[] }> {
  const { app, store } = target;
  const before = await app.vault.read(file);
  store.refuseRowFormat(file, before);
  const { front, body } = splitNote(before);
  const edited = editText(body, step);
  if ('miss' in edited) {
    if (edited.miss === 'text-changed')
      throw refuse('stale', 'the text changed since it was read', { field: 'text' });
    throw refuse('text-anchor', 'the piece is not in the page exactly once');
  }
  const embedsKept = lostEmbeds(app, file, body, edited.body);
  const after = withEmbeds(edited.body, embedsKept);
  if (body === after) return { body: after, embedsKept };

  const write = async () => {
    let stale = false;
    await app.vault.process(file, (data) => {
      store.refuseRowFormat(file, data);
      stale = data !== before;
      return stale ? data : front + after;
    });
    if (stale) throw refuse('stale', 'the text changed since it was read', { field: 'text' });
  };
  if (!store.backups) throw new CliError('internal', 'The page cannot be changed without a copy.');
  const label = t('backupRowText', { row: store.title(file) || file.basename, role: as.role });
  const targetBodyHash = await sha256Hex(after);
  await store.backups.around('row-text', label, [], async (backup) => {
    await backup.keepText([{ path: file.path, oid: plan.oid, before, targetBodyHash }]);
    await write();
  });
  // «Last edited» and the line «text changed» with the operation's number (a repeat finds it).
  await store.stampEdited(file, undefined, { author: authorOf(plan, as) });
  return { body: after, embedsKept };
}

/**
 * Writes a plan on the vault: one row of one base. Every line of history it makes has the role, the way in and the
 * plan's number. A refusal before the first write (a row gone, no comments' journal, a template not found) writes
 * nothing.
 */
export async function runPlan(target: OpsTarget, plan: OpsPlan, as: RunAs): Promise<PlanRun> {
  const { app, store } = target;
  const author = authorOf(plan, as);
  const first = plan.do[0];
  let run: PlanRun;
  if (first?.k === 'new') {
    const made = await newRow(target, plan, first, as);
    run = { file: made.file, template: made.template };
  } else {
    const file = app.vault.getFileByPath(rowPath(plan.base, plan.row, store.root));
    if (!file) throw new CliError('no-row', plan.row);
    run = { file };
  }
  const file = run.file;
  if (await store.rowFormatHeld(file)) store.refuse(plan.base, 'row-write');
  const check = () => store.refuseFreshRow(file);
  const steps = first?.k === 'new' ? plan.do.slice(1) : plan.do;
  if (steps.some((s) => s.k === 'comment' || s.k === 'comment-edit')) journal(target);

  // Fields and the title: one write of the note, the lists as they are now.
  const changes: Record<string, unknown> = {};
  let title: string | null = null;
  const now = () => ({ ...store.frontmatter(file), ...changes });
  for (const step of steps)
    if (step.k === 'set') {
      if (step.f === TITLE_FIELD) title = typeof step.now === 'string' ? step.now : '';
      else changes[keyOf(store, plan.base, step.f)] = step.now ?? null;
    } else if (step.k === 'add' || step.k === 'drop') {
      const key = keyOf(store, plan.base, step.f);
      const list = listAfter(asList(now()[key]), step);
      changes[key] = list.length ? list : null;
    }
  let guard = as.nativeGuard;
  const range = plan.repeat?.range;
  if (range) {
    const date = store.fields(plan.base).find((f) => f.id === range.field && f.type === 'date');
    const key = date && noteKey(date.prop);
    if (!key || date.end !== range.endKey) throw refuse('stale', 'the date range binding changed');
    changes[range.endKey] = range.nextEnd;
    guard = (actual) =>
      store
        .fields(plan.base)
        .some((f) => f.id === range.field && f.prop === date.prop && f.end === range.endKey) &&
      JSON.stringify(actual[key] ?? null) === JSON.stringify(range.wasStart) &&
      JSON.stringify(actual[range.endKey] ?? null) === JSON.stringify(range.wasEnd) &&
      (!as.nativeGuard || as.nativeGuard(actual));
  }
  if (Object.keys(changes).length) await store.writeMany(file, changes, { author, guard });
  if (title !== null && title !== store.title(file)) await store.setTitle(file, title, { author });
  if (plan.repeat) {
    const done = parseCivil(plan.repeat.done);
    const next = parseCivil(plan.repeat.next);
    if (done && next) {
      run.repeatNote = repeatDoneNote(done, next);
      void writeRepeatNote(target.comments(), file, run.repeatNote, check);
    }
  }

  for (const step of steps)
    switch (step.k) {
      case 'text':
        run.text = await writeText(target, file, step, plan, as);
        break;
      case 'comment':
        await check();
        run.comment = await journal(target).addComment(
          file.path,
          step.text,
          'agent',
          {
            role: as.role,
            ...(step.kind ? { kind: step.kind } : {}),
            ...(step.thread ? { thread: step.thread } : {}),
            idem: plan.oid,
          },
          check,
        );
        break;
      case 'comment-edit': {
        await check();
        const storage = journal(target);
        if (!storage.editComment) throw new CliError('no-storage');
        run.comment = await storage.editComment(file.path, step.id, step.text, undefined, check);
        break;
      }
      default:
        break;
    }
  return run;
}
