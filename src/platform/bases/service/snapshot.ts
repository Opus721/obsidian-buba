//                                                                                                                     
// title, the stamps under `@title`, `@created`, `@edited`), for each part the time of the last line about it this
// device knows, the page's fingerprint and length, the discussion by ids and fingerprints, «deleted». The page text and
// the comments go apart, by fingerprint (`wireText`, `wireComments`). Links go as they may (`LinkSight`): a link to a
//                                                                                                         
//
// The pure part (`snapshotOf`, `rowTimes`, `valueKeys`, `linkSight`) takes what was read; `VaultRows` reads a row of
//                                                                                                                    
// with each confirmation (`VaultRows.snapshot`).
import { parseYaml, type App, type TFile } from 'obsidian';
import { noteKey, type FieldSchema } from '../../../core/bases/fields.ts';
import type { OrderedLine } from '../../../core/bases/log/fold.ts';
import { splitNote } from '../../../core/bases/page-text.ts';
import { locate, rowPath } from '../../../core/bases/paths.ts';
import {
  CREATED_KEY,
  EDITED_KEY,
  ID_KEY,
  TITLE_KEY,
  titleOf,
  type Frontmatter,
} from '../../../core/bases/row.ts';
import { ROW_FORMAT_KEY, STATUS_RECEIPT_KEY } from '../../../core/bases/row-format.ts';
import type { BubaStorage, FileComment } from '../../../core/storage/types.ts';
import {
  wireComments,
  wireRow,
  wireText,
  type LinkSight,
  type WireRow,
  type WireRowComment,
  type WireText,
} from '../../../core/link/wire.ts';
import { isId, textHash } from '../../../core/bases/ids.ts';
import { NewerBase, type BasesStore } from '../store.ts';
import type { StatusAnchor } from '../../../core/link/status-anchor.ts';
import { RowFormatLatches } from '../row-format.ts';
import {
  MILESTONE_KEY,
  initialMilestoneRevision,
  readMilestoneMarker,
} from '../../../core/bases/milestone.ts';
import { resolveMilestoneCatalog, resolveMilestoneBinding } from '../../../core/bases/milestone-model.ts';
import { rowFormat } from '../../../core/bases/row-format.ts';
import { milestoneNativeWorld, readNativeMilestoneValue } from '../milestone-native.ts';
import type { MilestoneRowEvidence } from '../../../core/link/milestone-wire.ts';

/** Parts of a snapshot besides the fields, as the service's state names them (`replica.ts`). */
export const PART_CREATED = '@created';
export const PART_TEXT = '@text';
export const PART_TALK = '@comments';
export const PART_GONE = '@deleted';

/** A row as this device has it: what its snapshot is made of. */
export interface RowRead {
  row: string;
  title: string;
  fm: Frontmatter;
  /** The page text in the file, without the properties. */
  body: string;
  comments: readonly FileComment[];
  /** Only a fresh owning base/row latch check can establish false. Absence remains unknown. */
  formatHeld?: boolean | null;
  /** Literal, freshly checked stage state. Unknown stage evidence is explicit null. */
  milestone?: MilestoneRowEvidence | null;
  /** Literal row4 from this same native read, only for a validated milestone context. */
  rowFormat?: 4;
}

/** What goes of one row: the snapshot, its page text (`null` — longer than the exchange takes), its comments. */
export interface RowSnapshot {
  row: WireRow;
  text: WireText | null;
  comments: WireRowComment[];
}

/**
 * Note key → field id for the values a snapshot carries: every field of the base kept in the note, a number and a
 * reverse side of a relation included (an agent reads them); not the title (it goes as `@title`), the row's id and its
 * stamps (`@created`, `@edited`), nor an archived field.
 */
export function valueKeys(fields: readonly FieldSchema[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of fields) {
    const key = noteKey(f.prop);
    if (!key || f.archived) continue;
    if (
      key === TITLE_KEY ||
      key === ID_KEY ||
      key === CREATED_KEY ||
      key === EDITED_KEY ||
      key === ROW_FORMAT_KEY ||
      key === STATUS_RECEIPT_KEY
    )
      continue;
    if (!out.has(key)) out.set(key, f.id);
  }
  return out;
}

/**
 * For each row of a base's log, the time of the last line about each part of it: a field (`row.set`, `row.repair`;
 * the title under `@title`), the number (`num.assign`, under the number field `numberField`), the creation
 * (`@created`), the page (`@text`), «deleted» (`@deleted`). The log's times are its hybrid clock: they compare as text.
 */
export function rowTimes(
  lines: readonly OrderedLine[],
  numberField?: string,
): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  const put = (row: string, part: string, at: string) => {
    let times = out.get(row);
    if (!times) out.set(row, (times = {}));
    const had = times[part];
    if (had === undefined || at > had) times[part] = at;
  };
  for (const { line } of lines)
    switch (line.op) {
      case 'row.new':
        put(line.row, PART_CREATED, line.at);
        break;
      case 'row.set':
      case 'row.repair':
        put(line.row, line.f, line.at);
        break;
      case 'row.text':
        put(line.row, PART_TEXT, line.at);
        break;
      case 'row.del':
      case 'row.back':
        put(line.row, PART_GONE, line.at);
        break;
      case 'num.assign':
        if (numberField) put(line.row, numberField, line.at);
        break;
      default:
        break;
    }
  return out;
}

/** A time a comment's journal holds, as the log writes times; `null` — none that reads. */
function logTime(at: string | undefined): string | null {
  if (!at) return null;
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** The time of the discussion: its latest comment or edit. */
export function talkTime(comments: readonly FileComment[]): string | null {
  let best: string | null = null;
  for (const c of comments)
    for (const at of [logTime(c.at), logTime(c.edited)]) if (at && (best === null || at > best)) best = at;
  return best;
}

/** The snapshot of a row as it goes, with its page text and comments apart. */
export function snapshotOf(
  read: RowRead,
  keys: ReadonlyMap<string, string>,
  times: Readonly<Record<string, string>>,
  at: string,
  sight: LinkSight,
  statusAnchor?: StatusAnchor,
): RowSnapshot {
  const values: Record<string, unknown> = {};
  for (const [key, field] of keys) if (read.fm[key] !== undefined) values[field] = read.fm[key];
  const all: Record<string, string> = { ...times };
  const talk = talkTime(read.comments);
  if (talk) all[PART_TALK] = talk;
  const created = read.fm[CREATED_KEY];
  const edited = read.fm[EDITED_KEY];
  const row = wireRow(
    {
      row: read.row,
      at,
      title: read.title,
      values,
      times: all,
      body: read.body,
      comments: read.comments,
      ...(typeof created === 'string' && created ? { created } : {}),
      ...(typeof edited === 'string' && edited ? { edited } : {}),
    },
    sight,
  );
  if (statusAnchor !== undefined) row.statusAnchor = statusAnchor;
  if (read.formatHeld !== undefined) row.formatHeld = read.formatHeld;
  if (read.rowFormat === 4 && read.formatHeld === false && rowFormat(read.fm) === 4)
    Object.assign(row, { rowFormat: 4 as const });
  if (Object.hasOwn(read, 'milestone')) {
    const evidence = read.milestone;
    row.milestone =
      evidence && sight(rowPath(evidence.owner.baseId, evidence.owner.rowId)) === 'open' ? evidence : null;
  }
  return { row, text: wireText(read.body, sight), comments: wireComments(read.row, read.comments, sight) };
}

/** The snapshot of a row this device sent before and has no more: «deleted», nothing else of it. */
export function goneRow(rowId: string, at: string, times: Readonly<Record<string, string>> = {}): WireRow {
  return {
    row: rowId,
    at,
    values: {},
    times: { [PART_GONE]: times[PART_GONE] ?? at },
    text: { hash: textHash(''), length: 0 },
    talk: [],
    deleted: true,
  };
}

/**
 * Where a link leads, from the base of the row it resolves to (`rowBase`: `null` — no row): a row of a base open to
 * agents — as written; a row of another base — bare; anything else — by the file's name.
 */
export function linkSight(rowBase: (path: string) => string | null, open: ReadonlySet<string>): LinkSight {
  const seen = new Map<string, 'open' | 'closed' | 'other'>();
  return (path) => {
    let out = seen.get(path);
    if (out === undefined) {
      const base = rowBase(path);
      out = base === null ? 'other' : open.has(base) ? 'open' : 'closed';
      seen.set(path, out);
    }
    return out;
  };
}

/** The rows of the vault as a snapshot reads them: the store's notes, the comments' journal, Obsidian's links. */
export class VaultRows {
  readonly #app: App;
  readonly #store: BasesStore;
  readonly #comments: () => BubaStorage | undefined;

  /** `comments` — the plugin's comments journal at call time: it opens in `onload` and may fail to open. */
  constructor(app: App, store: BasesStore, comments: () => BubaStorage | undefined) {
    this.#app = app;
    this.#store = store;
    this.#comments = comments;
  }

  file(baseId: string, rowId: string): TFile | null {
    return this.#app.vault.getFileByPath(rowPath(baseId, rowId, this.#store.root));
  }

  /** The comments of a row's note. */
  comments(file: TFile): readonly FileComment[] {
    return this.#comments()?.get(file.path).comments ?? [];
  }

  /** A row as its note is now; `null` — no such row. */
  async read(baseId: string, rowId: string): Promise<RowRead | null> {
    await this.#store.formatReady();
    if (this.#store.newer(baseId)) throw new NewerBase(this.#store.baseName(baseId));
    for (let attempt = 0; attempt < 2; attempt++) {
      const file = this.file(baseId, rowId);
      if (!file) return null;
      let text: string;
      try {
        text = await this.#app.vault.read(file);
      } catch (error) {
        if (this.file(baseId, rowId) !== file) continue;
        throw error;
      }
      if (this.#store.rowFormatHeldIn(file, text)) {
        await this.#store.formatReady();
        if (this.#store.newer(baseId)) throw new NewerBase(this.#store.baseName(baseId));
        // A transient durability hold may clear, but it was never evidence that the row was deleted.
        continue;
      }
      if (!RowFormatLatches.of(this.#app).beforeCommit()) throw new NewerBase(this.#store.baseName(baseId));
      if (this.file(baseId, rowId) !== file) continue;
      const note = splitNote(text.replace(/^\uFEFF/, ''));
      const raw: unknown = note.front
        ? (parseYaml(note.front.replace(/^---[^\n]*\n|\r?\n---[ \t]*(?:\r?\n|$)/g, '')) ?? {})
        : {};
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw new Error('Buba: unreadable row snapshot');
      const fm = raw as Frontmatter;
      const base = this.#store.base(baseId);
      let milestone: MilestoneRowEvidence | null | undefined;
      if (base?.milestoneCatalog) {
        milestone = null;
        const catalog = resolveMilestoneCatalog(
          milestoneNativeWorld(this.#store),
          base.milestoneCatalog.projectsBase,
          baseId,
        );
        const marker = readMilestoneMarker(fm[MILESTONE_KEY]);
        const owner =
          catalog &&
          readNativeMilestoneValue(
            this.#store,
            fm[noteKey(catalog.ownerField.prop)!],
            catalog.projectsBase,
            file,
          );
        if (catalog && marker?.revision && owner?.kind === 'value') {
          const ownerFile = this.file(owner.ref.baseId, owner.ref.rowId);
          if (ownerFile && !(await this.#store.rowFormatHeld(ownerFile))) {
            const initial = await initialMilestoneRevision({
              catalogBase: baseId,
              rowId,
              owner: owner.ref,
              archived: marker.archived === true,
            });
            if (
              this.file(baseId, rowId) !== file ||
              this.#store.base(baseId) !== base ||
              this.#store.fieldById(baseId, catalog.ownerField.id) !== catalog.ownerField ||
              this.file(owner.ref.baseId, owner.ref.rowId) !== ownerFile ||
              (await this.#app.vault.read(file)) !== text
            )
              continue;
            const ownerNow = readNativeMilestoneValue(
              this.#store,
              fm[noteKey(catalog.ownerField.prop)!],
              catalog.projectsBase,
              file,
            );
            if (
              ownerNow.kind !== 'value' ||
              ownerNow.ref.baseId !== owner.ref.baseId ||
              ownerNow.ref.rowId !== owner.ref.rowId
            )
              continue;
            milestone = {
              v: 1,
              row: rowId,
              owner: owner.ref,
              archived: marker.archived === true,
              rowFormat: 4,
              revision: marker.revision,
              ...(initial === marker.revision ? { initial: true as const } : {}),
            };
          }
        }
      }
      if (!RowFormatLatches.of(this.#app).beforeCommit() || this.#store.newer(baseId))
        throw new NewerBase(this.#store.baseName(baseId));
      const binding = resolveMilestoneBinding(milestoneNativeWorld(this.#store), baseId);
      const literal4 = rowFormat(fm) === 4 && (binding.kind === 'ready' || !!milestone);
      return {
        row: rowId,
        title: titleOf(fm, isId(file.basename) ? '' : file.basename),
        fm,
        body: note.body,
        comments: this.comments(file),
        formatHeld: false,
        ...(milestone !== undefined ? { milestone } : {}),
        ...(literal4 ? { rowFormat: 4 as const } : {}),
      };
    }
    throw new Error('Buba: row replaced while reading its snapshot');
  }

  /** The base of the row a link's path leads to, as Obsidian resolves it; `null` — no row of a base. */
  rowBase(path: string): string | null {
    const dest = this.#app.metadataCache.getFirstLinkpathDest(path, '');
    const at = dest ? locate(dest.path) : null;
    return at?.kind === 'row' && at.baseId ? at.baseId : null;
  }

  /** Where links lead when `open` are the bases open to agents. */
  sight(open: ReadonlySet<string>): LinkSight {
    return linkSight((path) => this.rowBase(path), open);
  }

  /* 
                                                                                                                    
                                                                                              
   */
  async snapshot(
    baseId: string,
    rowId: string,
    open: ReadonlySet<string>,
    at: string = new Date().toISOString(),
  ): Promise<RowSnapshot | null> {
    await this.#store.formatReady();
    const refuseHeld = () => {
      if (this.#store.newer(baseId)) throw new NewerBase(this.#store.baseName(baseId));
    };
    refuseHeld();
    const read = await this.read(baseId, rowId);
    refuseHeld();
    if (!read) return null;
    const lines = (await this.#store.history?.logs.rowLines(baseId, rowId)) ?? [];
    const fresh = await this.read(baseId, rowId);
    refuseHeld();
    if (!fresh) return null;
    const fields = this.#store.fields(baseId);
    const times = rowTimes(lines, numberField(fields)).get(rowId) ?? {};
    return snapshotOf(fresh, valueKeys(fields), times, at, this.sight(open));
  }
}

/** The field of a base's numbers (`num.assign` names it): its «ID» field. */
export function numberField(fields: readonly FieldSchema[]): string | undefined {
  return fields.find((f) => f.type === 'uid')?.id;
}
