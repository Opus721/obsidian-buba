//                                                                                             
//                                                                                                                  
// that keeps a history from its log as this device has it; this writes it as the owner's own new writes:
//
//                                                                                                                  
//   that is not written stops the revert before its first write (`RevertNoCopy`), and nothing changes;
//                                                                                                                  
//                                                                                                                
//   gives, for the plan and again for the write, and the write checks inside `processFrontMatter` that they are still
//   the ones judged (`WriteOptions.guard`); changed meanwhile — nothing of the row's fields is written, they stay;
// - fields back by the rule a device applies an operation with (`apply.ts`): a field is written only while the note
//                                                                                                  
// - a page text only from the copy the device made before that very change of the service (the copy names its
//                                                                                                                    
//   page stays and is named («the copy has not come yet»), never an older copy;
// - a row the service made to the trash only while nothing after the service touched it — no comment of a person, its
//                                                                                                        
//
//                                                                                                                    
// back to «Done» is never read as the owner accepting the task (`acceptance` passes over such a line). The agents'
// comments stay: comments only accumulate. Nothing of a base that keeps no history is read or written.
import type { App, TFile } from 'obsidian';
import { textHash } from '../../../core/bases/ids.ts';
import type { OrderedLine } from '../../../core/bases/log/fold.ts';
import { keyFields, rowValues, sameLinks } from '../../../core/bases/log/history.ts';
import { sameLogValue, TITLE_FIELD } from '../../../core/bases/log/line.ts';
import { splitNote } from '../../../core/bases/page-text.ts';
import { propName } from '../../../core/bases/fields.ts';
import { rowPath } from '../../../core/bases/paths.ts';
import { applyTitle, TITLE_KEY, titleOf, type Frontmatter } from '../../../core/bases/row.ts';
import { t } from '../../../core/i18n/dict/bases-revert.ts';
import { PART_TEXT } from '../../../core/link/replica.ts';
import { revertPlan, type RevertKept, type RevertPlan, type RevertRow } from '../../../core/link/revert.ts';
import type { FileComment } from '../../../core/storage/types.ts';
import type { Author } from '../row-history.ts';
import { NewerBase, WriteRefused, type BasesStore } from '../store.ts';
import { noteProperties, sameProperties } from './applier.ts';

/** The kind of the copy made before a revert: «Restore» takes the revert back like any change. */
export const REVERT_KIND = 'revert';

/** Why a part stays as it is: the plan's reasons, and `copy` — the copy of that change is not on this device. */
export type RevertStay = RevertKept['why'] | 'copy';

export interface RevertStayed extends Omit<RevertKept, 'why'> {
  why: RevertStay;
}

/** The comments of a row note, as the shared journal holds them; `undefined` — the journal is not open. */
export type RevertComments = () => { get(path: string): { comments: readonly FileComment[] } } | undefined;

/** The plan of every base, with the lines it was made from, and the names of the rows it is about. */
export interface RevertAll {
  after: string;
  bases: { id: string; plan: RevertPlan; lines: readonly OrderedLine[] }[];
  /** `<base>\n<row>` → the row's title as it is now (or as the log last named it, for a row gone). */
  names: ReadonlyMap<string, string>;
  /** `<base>\n<row>` → the properties a row the plan sends to the trash was judged with. */
  judged: ReadonlyMap<string, Frontmatter>;
  /** `<base>\n<field>` → the field's name, for the parts that stay. */
  fieldNames: ReadonlyMap<string, string>;
}

/** What a plan would do, counted for the window: fields, page texts, rows to the trash, parts that stay. */
export interface RevertCount {
  fields: number;
  pages: number;
  trash: number;
  kept: number;
}

/** What the revert did. */
export interface RevertOutcome {
  fields: number;
  pages: number;
  trashed: number;
  stayed: RevertStayed[];
}

/** The copy before the revert was not written: nothing was. */
export class RevertNoCopy extends Error {
  constructor(cause?: unknown) {
    const why = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
    super(`Buba: the copy before the revert was not written${why ? `: ${why}` : ''}`);
    this.name = 'RevertNoCopy';
  }
}

const fileOf = (app: App, store: BasesStore, baseId: string, rowId: string): TFile | null =>
  app.vault.getFileByPath(rowPath(baseId, rowId, store.root));

const rowKey = (baseId: string, rowId: string): string => `${baseId}\n${rowId}`;

/** A person's comment: an agent's carries `by` (a person's has none). */
const personComments = (comments: readonly FileComment[]): number => comments.filter((c) => !c.by).length;

/*                                                                                                       */
const revertAuthor = (store: BasesStore): Author => {
  const { by } = store.author();
  return { ...(by ? { by } : {}), via: 'revert' };
};

/** A note as the file holds it now: its properties (`null` — they do not read now) and its page's fingerprint. */
async function readNote(app: App, file: TFile): Promise<{ fm: Frontmatter | null; hash: string }> {
  const text = await app.vault.read(file);
  return { fm: noteProperties(text)?.fm ?? null, hash: textHash(splitNote(text).body) };
}

/**
 * The plans of «Revert everything that came from the service after `after`» (`toISOString`) for every base that keeps
 * a history here, read now. A base whose plan is empty is left out. `comments` — the shared journal: a row the service
 * made with a person's comment stays; without it, such a row stays too.
 */
export interface RevertPreview {
  lines(baseId: string): Promise<readonly OrderedLine[]>;
  note(file: TFile): ReturnType<typeof readNote>;
  current(): boolean;
}

/** One set of reads for the preview, whose time can change several times. Execution uses fresh reads. */
export function revertPreview(app: App, store: BasesStore, current: () => boolean): RevertPreview {
  const logs = store.history?.logs;
  const lines = new Map<string, Promise<readonly OrderedLine[]>>();
  const notes = new Map<string, ReturnType<typeof readNote>>();
  const once = <T>(cache: Map<string, Promise<T>>, key: string, read: () => Promise<T>): Promise<T> => {
    const cached = cache.get(key);
    if (cached) return cached;
    const pending = read().catch((error: unknown) => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
    return pending;
  };
  return {
    current,
    lines: (baseId) => once(lines, baseId, () => logs?.read(baseId) ?? Promise.resolve([])),
    note: (file) => once(notes, file.path, () => readNote(app, file)),
  };
}

export async function planRevert(
  app: App,
  store: BasesStore,
  after: string,
  comments?: RevertComments,
  preview?: RevertPreview,
): Promise<RevertAll> {
  const names = new Map<string, string>();
  const judged = new Map<string, Frontmatter>();
  const fieldNames = new Map<string, string>();
  const out: RevertAll = { after, bases: [], names, judged, fieldNames };
  const history = store.history;
  if (!history) return out;
  const journal = comments?.();
  const rowsOf = (id: string) => store.rows(id).map((f) => ({ id: f.basename, title: store.title(f) }));
  for (const base of store.bases()) {
    if (!history.on(store, base.id)) continue;
    if (preview && !preview.current()) return out;
    const lines = await (preview ? preview.lines(base.id) : history.logs.read(base.id));
    if (preview && !preview.current()) return out;
    // Every row the service changed after the time, read once from the file before the plan (it is pure): the
    //                                                                          
    const notes = new Map<string, { fm: Frontmatter | null; hash: string } | null>();
    const titles = new Map<string, string>();
    for (const { line } of lines) {
      if (!('row' in line) || typeof line.row !== 'string') continue;
      if (line.op === 'row.set' && line.f === TITLE_FIELD && typeof line.now === 'string')
        titles.set(line.row, line.now);
      if (notes.has(line.row) || !('via' in line) || line.via !== 'svc' || line.at <= after) continue;
      const file = fileOf(app, store, base.id, line.row);
      notes.set(line.row, file ? await (preview ? preview.note(file) : readNote(app, file)) : null);
      if (preview && !preview.current()) return out;
    }
    const plan = revertPlan(
      {
        id: base.id,
        fields: store.fields(base.id),
        lines,
        row: (rowId) => {
          const note = notes.get(rowId);
          return note ? (note.fm ?? 'unread') : null;
        },
        textHash: (rowId) => notes.get(rowId)?.hash ?? null,
        personComments: (rowId) => {
          const file = fileOf(app, store, base.id, rowId);
          if (!file) return 0;
          return journal ? personComments(journal.get(file.path).comments) : null;
        },
        rowsOf,
      },
      after,
    );
    if (!plan.rows.length && !plan.kept.length) continue;
    out.bases.push({ id: base.id, plan, lines });
    for (const r of [...plan.rows, ...plan.kept]) {
      const key = rowKey(base.id, r.row);
      if (names.has(key)) continue;
      const file = fileOf(app, store, base.id, r.row);
      const fm = notes.get(r.row)?.fm;
      names.set(
        key,
        (fm ? titleOf(fm) : '') || (file ? store.title(file) : '') || titles.get(r.row) || r.row,
      );
    }
    for (const r of plan.rows) {
      const fm = notes.get(r.row)?.fm;
      if (r.trash && fm) judged.set(rowKey(base.id, r.row), fm);
    }
    for (const f of store.fields(base.id)) fieldNames.set(rowKey(base.id, f.id), f.label || propName(f.prop));
  }
  return out;
}

/** The numbers of the window. */
export function countRevert(all: RevertAll): RevertCount {
  const count: RevertCount = { fields: 0, pages: 0, trash: 0, kept: 0 };
  for (const { plan } of all.bases) {
    for (const r of plan.rows) {
      if (r.trash) count.trash++;
      else {
        count.fields += r.do.length;
        if (r.text) count.pages++;
      }
    }
    count.kept += plan.kept.length;
  }
  return count;
}

/** The titles of the rows a plan writes or trashes (each once, in the plan's order). */
export function revertRowNames(all: RevertAll): string[] {
  const out: string[] = [];
  for (const b of all.bases)
    for (const r of b.plan.rows) out.push(all.names.get(rowKey(b.id, r.row)) ?? r.row);
  return out;
}

/** A part that stays, with the title of its row and the name of its field (none for the row, the page, the title). */
export interface NamedStay extends RevertStayed {
  name: string;
  field?: string;
}

/** What stays as it is, each with its row's title and its field's name. */
export function revertStays(all: RevertAll, stayed: readonly RevertStayed[]): NamedStay[] {
  return stayed.map((s) => {
    const field = s.f ? all.fieldNames.get(rowKey(s.base, s.f)) : undefined;
    return { ...s, name: all.names.get(rowKey(s.base, s.row)) ?? s.row, ...(field ? { field } : {}) };
  });
}

/**
 * Writes the plans with a copy first. Throws `RevertNoCopy` when the copy cannot be made (no copies on this device, or
 * the copy is not written): then nothing is written. `comments` — as for the plan: a row to the trash is checked again
 * for a person's comment just before.
 */
export async function runRevert(
  app: App,
  store: BasesStore,
  all: RevertAll,
  comments?: RevertComments,
): Promise<RevertOutcome> {
  const out: RevertOutcome = { fields: 0, pages: 0, trashed: 0, stayed: [] };
  for (const { plan } of all.bases) out.stayed.push(...plan.kept);
  const rows: { base: string; row: RevertRow }[] = [];
  for (const b of all.bases) for (const r of b.plan.rows) rows.push({ base: b.id, row: r });
  if (!rows.length) return out;
  const backups = store.backups;
  if (!backups) throw new RevertNoCopy();
  const paths = rows.flatMap(({ base, row }) => {
    const file = fileOf(app, store, base, row.row);
    return file ? [file.path] : [];
  });
  const backup = backups.start(REVERT_KIND, t('revertBackupLabel'));
  try {
    try {
      await backup.keep(paths);
    } catch (error) {
      throw new RevertNoCopy(error);
    }
    const preimage = rows.some(({ row }) => row.text) ? await backups.preimages() : async () => null;
    const ctx: RowContext = { app, store, all, preimage, author: revertAuthor(store), comments, out };
    for (const { base, row } of rows) await revertRow(ctx, base, row);
  } finally {
    await backup.finish();
  }
  return out;
}

interface RowContext {
  app: App;
  store: BasesStore;
  all: RevertAll;
  preimage: (path: string, oid: string) => Promise<string | null>;
  author: Author;
  comments: RevertComments | undefined;
  out: RevertOutcome;
}

async function revertRow(ctx: RowContext, baseId: string, r: RevertRow): Promise<void> {
  const { app, store, out, author } = ctx;
  const stay = (why: RevertStay, f?: string): void => {
    out.stayed.push({ base: baseId, row: r.row, ...(f ? { f } : {}), why });
  };
  if (store.refusal(baseId, 'row-write')) return stay('changed');
  const file = fileOf(app, store, baseId, r.row);
  if (!file) return stay('gone');
  if (await store.rowFormatHeld(file)) return stay('changed');
  if (r.trash) {
    //                                                                                                           
    const note = await readNote(app, file);
    const seen = ctx.all.judged.get(rowKey(baseId, r.row));
    const journal = ctx.comments?.();
    const asked = !!ctx.comments;
    const touched =
      !note.fm ||
      !seen ||
      !sameProperties(seen, note.fm) ||
      (r.trash.hash !== undefined && note.hash !== r.trash.hash) ||
      (asked && (!journal || personComments(journal.get(file.path).comments) > 0));
    if (touched) return stay('changed');
    try {
      if (!(await store.deleteRow(baseId, file, { author }))) return stay('changed');
      out.trashed++;
    } catch (error) {
      if (!(error instanceof NewerBase)) throw error;
      stay('changed');
    }
    return;
  }

  if (r.text) {
    const before = await ctx.preimage(file.path, r.text.oid);
    if (before === null) stay('copy', PART_TEXT);
    else {
      const hash = r.text.hash;
      const body = splitNote(before).body;
      let written = false;
      await app.vault.process(file, (data) => {
        if (store.rowFormatHeldIn(file, data)) return data;
        const note = splitNote(data);
        // Typed into since the plan: the person's text stays.
        if (textHash(note.body) !== hash) return data;
        written = true;
        return note.front + body;
      });
      if (written) {
        out.pages++;
        // The page's line in the history, and «Last edited», as the person's revert of the text.
        await store.stampEdited(file, undefined, { author });
      } else stay('changed', PART_TEXT);
    }
  }

  if (!r.do.length) return;
  //                                                                                             
  const note = await readNote(app, file);
  if (!note.fm) {
    for (const step of r.do) if (step.k === 'set') stay('changed', step.f);
    return;
  }
  const judged = note.fm;
  const fields = store.fields(baseId);
  const keys = keyFields(fields);
  const keyOf = new Map([...keys].map(([key, f]) => [f, key]));
  const values: Record<string, unknown> = {};
  let title: string | null = null;
  const written: string[] = [];
  for (const step of r.do) {
    if (step.k !== 'set') continue;
    const key = keyOf.get(step.f);
    if (!key) {
      stay('changed', step.f);
      continue;
    }
    const field = step.f === TITLE_FIELD ? undefined : fields.find((f) => f.id === step.f);
    const now = rowValues(judged, new Map([[key, step.f]]))[step.f] ?? null;
    const same = sameLogValue(now, step.was) || (field?.type === 'relation' && sameLinks(now, step.was));
    // Changed between the plan and the write: the value there stays.
    if (!same) {
      stay('changed', step.f);
      continue;
    }
    if (step.f === TITLE_FIELD) title = typeof step.now === 'string' ? step.now : '';
    else values[key] = step.now;
    written.push(step.f);
  }
  if (title !== null) {
    const next: Frontmatter = { ...judged };
    applyTitle(next, title);
    values[TITLE_KEY] = next[TITLE_KEY] ?? null;
    values.aliases = next.aliases ?? null;
  }
  if (!Object.keys(values).length) return;
  try {
    //                                                                                                      
    await store.writeMany(file, values, { author, guard: (fm) => sameProperties(judged, fm) });
  } catch (error) {
    if (!(error instanceof WriteRefused) && !(error instanceof NewerBase)) throw error;
    for (const f of written) stay('changed', f);
    return;
  }
  out.fields += written.length;
  if (title !== null) await store.relabelLinks(file, title);
}
