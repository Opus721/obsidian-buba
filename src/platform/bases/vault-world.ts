//                                                                                                                     
// journal and the vault's people, as the agent's commands `buba:*` read them. Every base is here, open to agents or
//                                                                                                                
// (`seenBases`). A linked note keeps its path, as `buba:*` has always answered it. `changes` and `acceptances` read the
// vault's own logs here (`logFeed`) — no service needed — and answer in the service's shape (`src/core/link/feed.ts`),
// numbered by the order this device read things (`DeviceLedger`).
import { TFile, TFolder, type App } from 'obsidian';
import type { BaseInfo } from '../../core/bases/base.ts';
import type { FieldSchema } from '../../core/bases/fields.ts';
import type { OrderedLine } from '../../core/bases/log/fold.ts';
import { parseLink } from '../../core/bases/links.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import { locate, rowPath, basePaths } from '../../core/bases/paths.ts';
import type { Person } from '../../core/bases/people.ts';
import type { Frontmatter } from '../../core/bases/row.ts';
import {
  seenBases,
  worldText,
  type OpsWorld,
  type WorldRow,
  type WorldTarget,
  type WorldText,
} from '../../core/bases/ops/world.ts';
import type { Linked } from '../../core/cli/base-values.ts';
import { Feed, type FeedItem, type FeedSource } from '../../core/link/feed.ts';
import type { DeviceLedger, FeedState } from './device-ledger.ts';
import type { BubaStorage, FileComment } from '../../core/storage/types.ts';
import type { BasesStore } from './store.ts';
import { VaultRows, type RowRead } from './service/snapshot.ts';
import { stableJson } from '../../core/link/canonical.ts';
import { resolveMilestoneBinding } from '../../core/bases/milestone-model.ts';
import { noteKey } from '../../core/bases/fields.ts';
import { refuse } from '../../core/bases/ops/errors.ts';

export class VaultWorld implements OpsWorld {
  readonly kind = 'vault' as const;
  readonly build: string;
  readonly #app: App;
  readonly #store: BasesStore;
  readonly #comments: () => BubaStorage | undefined;
  readonly #milestones = new Map<string, { file: TFile; read: RowRead; current: () => boolean }>();

  /** `comments` — the plugin's comments journal at call time: it opens in `onload` and may fail to open. */
  constructor(app: App, store: BasesStore, comments: () => BubaStorage | undefined, build: string) {
    this.#app = app;
    this.#store = store;
    this.#comments = comments;
    this.build = build;
  }

  now(): number {
    return Date.now();
  }
  /** A command owns its bounded fresh reads; a later invocation never inherits a previous format grant. */
  request(): VaultWorld {
    return new VaultWorld(this.#app, this.#store, this.#comments, this.build);
  }
  #schemaShape(ids: readonly string[]): string {
    // The people's live option list is display data; joining the real command author is not a schema edit.
    return stableJson([
      ids.map((id) => this.#store.base(id)),
      this.#store.rawFields().filter((entry) => ids.includes(entry.baseId)),
    ]);
  }

  /** Local authorized reads use original JSON bytes; display fields or agent-sharing flags are not substitutes. */
  async milestoneSchema(
    baseId: string,
  ): Promise<{ base: Record<string, unknown>; fields: Record<string, unknown>[] } | null> {
    if (!this.#store.rowWritesActive || !this.#store.base(baseId)) return null;
    const paths = basePaths(baseId, this.#store.root);
    const baseFile = this.#app.vault.getFileByPath(paths.json);
    const folder = this.#app.vault.getAbstractFileByPath(paths.schema);
    if (!baseFile || !(folder instanceof TFolder)) return null;
    const files = folder.children
      .filter((file): file is TFile => file instanceof TFile && file.extension === 'json')
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const object = (text: string): Record<string, unknown> | null => {
      const value: unknown = JSON.parse(text);
      return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    };
    try {
      const baseText = await this.#app.vault.read(baseFile);
      const texts = await Promise.all(files.map((file) => this.#app.vault.read(file)));
      const base = object(baseText),
        fields = texts.map(object);
      if (
        !base ||
        base.id !== baseId ||
        fields.some((field) => !field) ||
        !this.#store.rowWritesActive ||
        this.#app.vault.getFileByPath(paths.json) !== baseFile ||
        this.#app.vault.getAbstractFileByPath(paths.schema) !== folder ||
        stableJson(files.map((file) => file.path)) !==
          stableJson(
            folder.children
              .filter((file) => file instanceof TFile && file.extension === 'json')
              .map((file) => file.path)
              .sort(),
          ) ||
        files.some((file) => this.#app.vault.getFileByPath(file.path) !== file)
      )
        return null;
      // Read-only commands never publish a mixed raw schema snapshot across their awaits.
      if ((await this.#app.vault.read(baseFile)) !== baseText) return null;
      const checked = await Promise.all(files.map((file) => this.#app.vault.read(file)));
      if (checked.some((text, index) => text !== texts[index]) || !this.#store.rowWritesActive) return null;
      return { base, fields: fields as Record<string, unknown>[] };
    } catch {
      return null;
    }
  }
  /** The task overlay changes at write start. Compare the real callback FM and unchanged dependencies. */
  milestoneWriteGuard(
    baseId: string,
    rowId: string,
    fieldIds: readonly string[],
  ): ((fm: Readonly<Frontmatter>) => boolean) | undefined {
    const binding = resolveMilestoneBinding(this.#store, baseId);
    if (binding.kind !== 'ready' || binding.binding.side !== 'task') return undefined;
    const context = binding.binding;
    if (!fieldIds.includes(context.field.id) && !fieldIds.includes(context.projectField!.id))
      return undefined;
    const task = this.#milestones.get(JSON.stringify([baseId, rowId]));
    if (!task?.current()) throw refuse('unavailable', 'The local milestone write snapshot is unavailable');
    const keys = [
      ...new Set([
        context.field.prop,
        context.projectField!.prop,
        ...this.#store
          .fields(baseId)
          .filter((f) => fieldIds.includes(f.id))
          .map((f) => f.prop),
      ]),
    ]
      .map(noteKey)
      .filter((key): key is string => !!key);
    if (fieldIds.includes('@title')) keys.push('title');
    if (fieldIds.includes(this.#store.base(baseId)?.role?.fields.status ?? ''))
      keys.push('buba-status-receipt');
    const expected = structuredClone(task.read.fm),
      file = task.file,
      base = this.#store.base(baseId),
      schema = this.#schemaShape([baseId]),
      dependencies = [...this.#milestones.values()].filter((proof) => proof !== task);
    return (fm) =>
      this.#store.rowWritesActive &&
      this.file(baseId, rowId) === file &&
      this.#store.base(baseId) === base &&
      this.#schemaShape([baseId]) === schema &&
      !this.#store.newer(baseId) &&
      keys.every((key) => stableJson(fm[key] ?? null) === stableJson(expected[key] ?? null)) &&
      dependencies.every((proof) => proof.current());
  }
  async prepareMilestoneRow(baseId: string, rowId: string): Promise<void> {
    const key = JSON.stringify([baseId, rowId]);
    this.#milestones.delete(key);
    const file = this.file(baseId, rowId),
      base = this.#store.base(baseId);
    if (!file || !base) return;
    try {
      const read = await new VaultRows(this.#app, this.#store, this.#comments).read(baseId, rowId);
      if (!read || read.formatHeld !== false) return;
      const version = this.#store.rowVersion(file.path),
        fm = stableJson(read.fm),
        cache = stableJson(this.#app.metadataCache.getFileCache(file)?.frontmatter ?? null),
        dependencies = [...new Set([baseId, ...(read.milestone ? [read.milestone.owner.baseId] : [])])],
        schema = () => this.#schemaShape(dependencies),
        shape = schema();
      const current = () =>
        this.#store.rowWritesActive &&
        this.file(baseId, rowId) === file &&
        this.#store.base(baseId) === base &&
        !this.#store.newer(baseId) &&
        schema() === shape &&
        stableJson(this.#app.metadataCache.getFileCache(file)?.frontmatter ?? null) === cache &&
        Object.is(this.#store.rowVersion(file.path), version) &&
        stableJson(this.#store.frontmatter(file)) === fm;
      if (current()) this.#milestones.set(key, { file, read: structuredClone(read), current });
    } catch {
      /* Unreadable, replaced or unsupported local data remains unknown, never an implicit false. */
    }
  }
  rowFormatHeld(baseId: string, rowId: string): boolean | null {
    if (this.#store.newer(baseId)) return true;
    const proof = this.#milestones.get(JSON.stringify([baseId, rowId]));
    return proof?.current() ? false : null;
  }
  milestoneEvidence(baseId: string, rowId: string) {
    const proof = this.#milestones.get(JSON.stringify([baseId, rowId]));
    return proof?.current() ? structuredClone(proof.read.milestone ?? null) : null;
  }

  bases(): readonly BaseInfo[] {
    return this.#store.bases();
  }

  fields(baseId: string): readonly FieldSchema[] {
    return this.#store.fields(baseId);
  }

  rows(baseId: string): readonly WorldRow[] {
    return this.#store.rows(baseId).map((file) => ({ id: file.basename, title: this.#store.title(file) }));
  }

  /** The note of a row; `null` — no such row. */
  file(baseId: string, rowId: string): TFile | null {
    return this.#app.vault.getFileByPath(rowPath(baseId, rowId, this.#store.root));
  }

  frontmatter(baseId: string, rowId: string): Frontmatter {
    const proof = this.#milestones.get(JSON.stringify([baseId, rowId]));
    if (proof?.current()) return structuredClone(proof.read.fm);
    if (proof) throw refuse('unavailable', 'The local milestone snapshot changed');
    const file = this.file(baseId, rowId);
    return file ? this.#store.frontmatter(file) : {};
  }

  /** The note a link leads to, as Obsidian resolves it from the note at `source`. */
  #dest(link: unknown, source: string): TFile | null {
    const path = parseLink(link)?.path ?? (typeof link === 'string' ? link.trim() : '');
    return path ? this.#app.metadataCache.getFirstLinkpathDest(path, source) : null;
  }

  resolve(link: string, from: { baseId: string; rowId: string }): WorldTarget | null {
    const dest = this.#dest(link, rowPath(from.baseId, from.rowId, this.#store.root));
    if (!dest) return null;
    const at = locate(dest.path);
    if (at?.kind === 'row' && at.baseId) return { baseId: at.baseId, rowId: dest.basename };
    return { note: dest.basename, path: dest.path };
  }

  /**
   * A link of a note that is no row (a row template): a row by id and title, another note by its name and path; `null`
   * — nowhere. What a template's values show, as a row's do.
   */
  linkedAt(link: string, source: string): Linked | null {
    const dest = this.#dest(link, source);
    if (!dest) return null;
    return locate(dest.path)?.kind === 'row'
      ? { id: dest.basename, title: this.#store.title(dest) }
      : { title: dest.basename, path: dest.path };
  }

  async text(baseId: string, rowId: string): Promise<WorldText> {
    const file = this.file(baseId, rowId);
    return worldText(file ? splitNote(await this.#app.vault.cachedRead(file)).body : '');
  }

  comments(baseId: string, rowId: string): readonly FileComment[] {
    const file = this.file(baseId, rowId);
    return (file && this.#comments()?.get(file.path).comments) || [];
  }

  /* 
                                                                                                                       
                                                                                                  
   */
  async lines(baseId: string): Promise<readonly OrderedLine[]> {
    const logged =
      this.#store.base(baseId)?.history === true || this.#store.fields(baseId).some((f) => f.type === 'uid');
    return (logged && (await this.#store.history?.logs.read(baseId))) || [];
  }

  people(): readonly Person[] {
    return this.#store.people?.list(true) ?? [];
  }
}

/** A moment of a line or a comment: its milliseconds; `null` — no time. */
const markOf = (at: string): number | null => {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : ms;
};

/**
 * A mark of `changes` and `acceptances` on the computer as the agent gives it: `<ledger>.<n>` of a `next` this device
 * gave; an older answer's number — a time in ms, as 1.6.0 builds before the review numbered the feed — is read once
 * as «after that time»; another ledger's mark, from the start. `null` — not a mark.
 */
export function readMark(after: unknown, ledger: FeedState): { seq: number } | { since: number } | null {
  if (after === undefined || after === null || after === '') return { seq: 0 };
  const text = typeof after === 'number' ? String(after) : after;
  if (typeof text !== 'string') return null;
  if (/^\d{1,15}$/.test(text.trim())) return { since: Number(text.trim()) };
  const m = /^([a-z0-9]{8})\.(\d{1,15})$/.exec(text.trim());
  if (!m) return null;
  const seq = Number(m[2]);
  return m[1] === ledger.id || (ledger.legacy && m[1] === ledger.legacy.id && seq <= ledger.legacy.last)
    ? { seq }
    : { seq: 0 };
}

/** A number of the feed as the agent gets it: the mark to give as `after=`. */
export const markText = (ledger: string, seq: number): string => `${ledger}.${seq}`;

/* 
                                                                                                                      
                                                                                                                     
                                                                                                                      
                                                   
 */
export async function logFeed(world: OpsWorld, ledger: DeviceLedger, since?: number): Promise<FeedSource> {
  const items: { time: number; key: string; item: FeedItem }[] = [];
  for (const base of seenBases(world)) {
    const lines = await world.lines(base.id);
    for (const { line, text } of lines) {
      if (!('row' in line) || typeof line.row !== 'string') continue;
      const time = markOf(line.at);
      if (time === null) continue;
      // A line's text is its identity: one device never writes the same text twice.
      const key = `line\n${base.id}\n${text}`;
      if (line.op === 'op.skip')
        items.push({
          time,
          key,
          item: {
            kind: 'skip',
            base: base.id,
            row: line.row,
            oid: line.oid,
            ...(line.f ? { f: line.f } : {}),
            why: line.why,
            at: line.at,
            dev: line.dev,
          },
        });
      else items.push({ time, key, item: { kind: 'line', base: base.id, row: line.row, line } });
    }
    for (const row of world.rows(base.id))
      for (const comment of world.comments(base.id, row.id)) {
        const time = markOf(comment.edited ?? comment.at);
        if (time !== null)
          items.push({
            time,
            key: `comment\n${comment.id}\n${comment.edited ?? comment.at}`,
            item: { kind: 'comment', base: base.id, row: row.id, comment },
          });
      }
  }
  // A first reading numbers what is there by time; later readings number what is new after it.
  items.sort((a, b) => a.time - b.time || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const numbers = await ledger.number(items.map((i) => i.key));
  const numbered = items
    .filter((i) => since === undefined || i.time > since)
    .map((i) => ({ ...i, seq: numbers.get(i.key)! }))
    .sort((a, b) => a.seq - b.seq);
  const feed = new Feed();
  for (const { seq, key, item } of numbered) feed.add(seq, key, item);
  return { feed, op: () => undefined };
}
