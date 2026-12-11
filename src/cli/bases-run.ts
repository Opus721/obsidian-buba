// The agent's bases commands at work (stage 9): rows read from and written to the bases' own files through the
// store (src/platform/bases/store.ts) — the same writes a cell, the row page and the comments panel make, so a
// view open next to the agent shows the change at once. Loaded with the first bases command (src/cli/bases.ts);
// its store then follows vault events for the rest of the session.
//
//                                                                                                                
// `rows`, `row`, `changes`, `acceptances`, `row-new`, `row-set`, `task-take`, `row-link`, `row-pr`, `row-duplicate`,
// `row-text`, `row-comment`, `comment-edit` read, refuse and plan in the operations layer (src/core/bases/ops/) — one
// code with the service — on the vault's world (src/platform/bases/vault-world.ts); a plan is written at once by the
// executor (src/platform/bases/ops-run.ts) with the role, `via: cmd` and the operation's number. The answers of the
// commands that were there before keep their shape. What is the computer's alone — the structure of bases, pages,
// row templates, a row deleted or moved, a task closed — stays here, on the same finding and checks.
import { applyLegacyLockMove, moveLegacyLocks } from '../platform/bases/structure-lock-move.ts';
import type { BaseAction } from '../core/bases/access.ts';
import { getFrontMatterInfo, parseYaml, type App, type Plugin, type TFile } from 'obsidian';
import { civilToday, type CivilDate } from '../core/bases/dates.ts';
import {
  DEFAULT_TYPES,
  isStampType,
  menuType,
  noteKey,
  TITLE_PROP,
  type FieldSchema,
  type FieldType,
} from '../core/bases/fields.ts';
import { textHash } from '../core/bases/ids.ts';
import { toStatusOptions } from '../core/bases/status.ts';
import { canAddField, FIELDS_LIMIT } from '../core/bases/limits.ts';
import type { SectionEntry } from '../core/bases/pages.ts';
import type { SectionNode } from '../core/bases/section.ts';
import { rowPath } from '../core/bases/paths.ts';
import { roleOptions, trackerRoles } from '../core/bases/roles.ts';
import { roleRefusal, roleTypeRefusal } from '../core/bases/base-role.ts';
import { titleOf } from '../core/bases/row.ts';
import { readSchedule, templateBody } from '../core/bases/row-templates.ts';
import { mayWrite, writableBase } from '../core/bases/ops/access.ts';
import { OpsError, toCli } from '../core/bases/ops/errors.ts';
import { parseRowInput, parseRowsInput, Seen, seenRow, type RowAt } from '../core/bases/ops/find.ts';
import { bases as basesOp, Reading, rowOut, rowsAnswer, whoami } from '../core/bases/ops/read.ts';
import type { OpName, OpsAnswer, OpsCaller, OpsInput, RowsInput } from '../core/bases/ops/types.ts';
import { callWrite, type WriteOp } from '../core/bases/ops/write.ts';
import { acceptances, changes } from '../core/link/feed.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { PeopleStore } from '../platform/bases/people.ts';
import { splitNote } from '../core/bases/page-text.ts';
import { isEmpty } from '../core/bases/values.ts';
import { CliError, type Fields } from '../core/cli/answer.ts';
import {
  fieldInfo,
  fieldName,
  findBase,
  findField,
  findPage,
  findTemplate,
  freeKey,
  optionDefault,
  optionList,
  readOnly,
  scheduleInfo,
  shownValue,
  specField,
  storedValue,
  taskState,
  TITLE_FIELD,
  trackerField,
  type SpecLinks,
} from '../core/cli/base-values.ts';
import {
  defaultFor,
  defaultSpec,
  opsInput,
  scheduleOf,
  type BaseNewCall,
  type FieldCall,
  type FieldSetCall,
  type FieldSpec,
  type PageNewCall,
  type PageSetCall,
  type RollupSpec,
  type RowCall,
  type RowFlag,
  type RowMoveCall,
  type RowsQuery,
  type ScheduleFlags,
  type TemplateCall,
  type TemplateNewCall,
  type TemplateSetCall,
} from '../core/cli/bases.ts';
import type { Params } from '../core/cli/input.ts';
import type { BubaStorage, CommentEdit, FileComment } from '../core/storage/types.ts';
import { Backups } from '../platform/bases/backup.ts';
import { cleanCache, obsidianIndexing } from '../platform/bases/environment.ts';
import { lostEmbeds, readNew, runPlan, type OpsTarget, type PlanRun } from '../platform/bases/ops-run.ts';
import {
  createTemplate,
  deleteTemplate,
  rowTemplates,
  setDefaultTemplate,
  setSchedule,
  type RowTemplate,
} from '../platform/bases/row-templates.ts';
import { SectionService } from '../platform/bases/section.ts';
import { BasesStore } from '../platform/bases/store.ts';
import { attachHistory, type Author } from '../platform/bases/row-history.ts';
import { logFeed, markText, readMark, VaultWorld } from '../platform/bases/vault-world.ts';
import { DeviceLedger } from '../platform/bases/device-ledger.ts';
import { deviceId } from '../platform/device.ts';
import { personId } from '../core/bases/people.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { canDeleteProperty } from '../platform/bases/ui/field-delete.ts';
import { baseDb } from '../platform/bases/ui/foreign.ts';
import {
  deleteOption,
  deleteProperty,
  massBusy,
  renameOption,
  retype,
} from '../platform/bases/ui/mass-edit.ts';
import { setAside, toTrash } from '../platform/bases/ui/row-delete.ts';
import { relocate, RowMoveBlocked } from '../platform/bases/ui/row-move.ts';
import { showInFirstView } from '../platform/bases/yaml.ts';
import { coreSetting } from '../platform/core-settings.ts';

/** The build number esbuild bakes in (src/main.ts): the copies of risky changes name the build that made them. */
declare const __BUBA_COMMIT__: string;

/**
 * How long a command waits for Obsidian to index the vault (review 9, R9-3): seconds after start, longer after a
 * large Sync; rows not read yet have no values and no title.
 */
const INDEX_WAIT_MS = 20_000;

/** The row an operation's answer names: its id, base and title. */
function answerRow(answer: OpsAnswer): { id: string; baseId: string; title: string } | null {
  const row = answer.row as { id?: unknown; title?: unknown; base?: { id?: unknown } } | undefined;
  return typeof row?.id === 'string' && typeof row.base?.id === 'string'
    ? { id: row.id, baseId: row.base.id, title: typeof row.title === 'string' ? row.title : '' }
    : null;
}

/** What a writing command did: the operation's answer, what the executor wrote, whether it was a repeat. */
interface Written {
  answer: OpsAnswer;
  run: PlanRun | null;
  repeat: boolean;
}

export class BasesCommands {
  readonly #app: App;
  readonly #store: BasesStore;
  readonly #plugin: Plugin;
  /** The section «Bases and pages»: its pages, where bases sit, new bases (G25). */
  readonly #section: SectionService;
  /** The world the operations read: every base of the vault, as the commands see them. */
  readonly #world: VaultWorld;
  /** Where a plan is written. */
  readonly #target: OpsTarget;
  /** Call receipts and the numbers of "changes" and "acceptances" are kept on this device. */
  readonly #ledger: DeviceLedger;

  private constructor(plugin: Plugin, store: BasesStore, section: SectionService) {
    this.#plugin = plugin;
    this.#app = plugin.app;
    this.#store = store;
    this.#section = section;
    this.#world = new VaultWorld(plugin.app, store, () => this.#comments(), __BUBA_COMMIT__);
    this.#target = { app: plugin.app, store, comments: () => this.#comments() };
    const device = deviceId(plugin.app);
    this.#ledger = new DeviceLedger(plugin.app, device);
    plugin.register(() => this.#ledger.close());
  }

  /**
   * `changes` and `acceptances` on the computer: the mark as the agent gives it (`readMark`), the feed numbered by this
   * device's ledger, the answer's marks as the agent gives them back (`<ledger>.<n>`).
   */
  async #feedCall(name: 'changes' | 'acceptances', input: OpsInput, as: string | null): Promise<Fields> {
    const source = await this.#ledgerFeed(input.after);
    const call = { ...input, after: source.after };
    const answer =
      name === 'changes'
        ? changes(this.#world, source.feed, this.#caller(as), call)
        : await acceptances(this.#world, source.feed, this.#caller(as), call);
    const id = source.id;
    const list = (answer[name] as Record<string, unknown>[]).map((item) =>
      typeof item.seq === 'number' ? { ...item, seq: markText(id, item.seq) } : item,
    );
    return { ...answer, [name]: list, next: markText(id, answer.next as number) };
  }

  async #ledgerFeed(after: unknown) {
    const ledger = await this.#ledger.ready();
    const mark = readMark(after, ledger);
    if (!mark) throw new CliError('bad-query', 'after is the next of the previous answer, as it was given');
    // An old mark, a time: what happened after it, once; the answer's `next` is of the new form.
    const since = 'since' in mark ? mark.since : undefined;
    return {
      id: ledger.id,
      feed: await logFeed(this.#world, this.#ledger, since),
      after: 'seq' in mark ? mark.seq : 0,
    };
  }

  /** The store of the commands: bases and fields read once, then followed through vault events. */
  static async start(plugin: Plugin): Promise<BasesCommands> {
    const store = new BasesStore(plugin.app);
    store.watch((ref) => plugin.registerEvent(ref));
    plugin.register(() => store.dispose());
    // The vault's people (D-4): an agent writes under its role, which joins the list as an agent.
    const people = new PeopleStore(plugin.app);
    people.watch((ref) => plugin.registerEvent(ref));
    plugin.register(store.setPeople(people));
    //                                                                                               
    attachHistory(plugin, store);
    store.author = () => {
      const name = t('tplAgent');
      return { by: people.find(name)?.id ?? personId(name), via: 'cmd' };
    };
    // A copy before a risky change, as the module makes one (data safety): «Delete property» does not write without
    // it; the pauses a restore left in the vault are read too.
    const backups = new Backups(plugin.app, __BUBA_COMMIT__);
    store.backups = backups;
    backups.watch((ref) => plugin.registerEvent(ref));
    const section = new SectionService(plugin.app, store);
    plugin.register(section.watch((ref) => plugin.registerEvent(ref)));
    await Promise.all([store.ready(), people.ready(), backups.ready()]);
    await section.ready();
    return new BasesCommands(plugin, store, section);
  }

  /**
   * Waits while Obsidian indexes the vault, at most `INDEX_WAIT_MS` (review 9, R9-3); `true` — it still does,
   * and the answer says its rows may be missing.
   */
  async lockMove(vaultPath: string, allow: string, apply: boolean): Promise<Fields> {
    const ids = allow.split(',');
    const results = apply
      ? await applyLegacyLockMove(this.#store, vaultPath, ids, (stop) => this.#plugin.register(stop))
      : await moveLegacyLocks(this.#store, vaultPath, ids);
    return { applied: apply, results };
  }

  async indexing(): Promise<boolean> {
    if (!obsidianIndexing(this.#app)) return false;
    await cleanCache(this.#app, INDEX_WAIT_MS);
    return obsidianIndexing(this.#app);
  }

  /** Comments journal of the plugin at call time: it opens in `onload` and may fail to open. */
  #comments(): (BubaStorage & Partial<CommentEdit>) | undefined {
    return (this.#plugin as Plugin & { storage?: BubaStorage & Partial<CommentEdit> }).storage;
  }

  #fields(baseId: string): FieldSchema[] {
    return this.#store.fields(baseId);
  }

  /** A refusal of the operations as the command's (`toCli`): the codes `buba:*` answered stay. */
  async #ops<T>(run: () => T | Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw error instanceof OpsError ? toCli(error) : error;
    }
  }

  #opsNow<T>(run: () => T): T {
    try {
      return run();
    } catch (error) {
      throw error instanceof OpsError ? toCli(error) : error;
    }
  }

  /** The name an agent writes under: its role (`as=`, D-4) as the vault's people spell it, else «Agent». */
  #roleName(as: string | null | undefined): string {
    const name = as?.trim() || t('tplAgent');
    return this.#store.people?.find(name)?.name ?? name;
  }

  /** Who calls a command: its role, through the command. */
  #caller(as: string | null | undefined): OpsCaller {
    return { role: this.#roleName(as), via: 'cmd' };
  }

  /** The role joins the vault's people as an agent the first time it changes something; the author of its lines. */
  async #join(role: string): Promise<Author> {
    const people = this.#store.people;
    if (people) await people.ensure([{ name: role, kind: 'agent' }]);
    return { by: people?.find(role)?.id ?? personId(role), via: 'cmd' };
  }

  /**
   * The author of a change only the computer makes (a row deleted or moved): a role that may write (`mayWrite` — not
   * `reader`, not the owner's name), in the people list.
   */
  async #writer(as: string | null | undefined): Promise<Author> {
    const caller = this.#caller(as);
    this.#opsNow(() => mayWrite(this.#world, caller));
    return this.#join(caller.role!);
  }

  /**
   * A base whose structure or rows a command changes as the person's menus would (`writableBase`): not one being
   * moved, not one the owner locked, not one written by a newer Buba.
   */
  #editable(baseId: string, action: BaseAction = 'row-write'): void {
    const info = this.#store.base(baseId);
    if (info) this.#opsNow(() => writableBase(info, this.#fields(baseId), action));
  }

  /** The row a command names: by id in any base (or `base`), by its number (`DEV-12`), by title (`seenRow`). */
  #rowAt(call: { row: RowFlag; base: string | null }): Promise<RowAt> {
    return this.#ops(() => seenRow(new Seen(this.#world), { row: call.row, base: call.base }));
  }

  /** The note of a row the command found. */
  #file(row: RowAt): TFile {
    const file = this.#world.file(row.baseId, row.id);
    if (!file) throw new CliError('no-row', row.id);
    return file;
  }

  /**
   * A row as the answer gives it (`rowOut`): the short one, or the full one with every value, its history, text and
   * comments — and its note's path, which `buba:row` has always given.
   */
  async #rowOut(row: RowAt, full: boolean): Promise<Fields> {
    const out = await rowOut(new Reading(new Seen(this.#world.request())), row, full);
    if (!full) return out;
    const path = rowPath(row.baseId, row.id, this.#store.root);
    const withPath: Fields = {};
    for (const [key, value] of Object.entries(out)) {
      withPath[key] = value;
      if (key === 'title') withPath.path = path;
    }
    return withPath;
  }

  /** The row an answer names, as it is now; `null` — gone since. */
  #rowNow(answer: OpsAnswer): RowAt | null {
    const named = answerRow(answer);
    return named ? new Seen(this.#world).row(named.baseId, named.id) : null;
  }

  /**
   * A writing operation (`callWrite`): its plan written at once with the role, `via: cmd` and its number (`oid`); the
   * call remembered by its key, so a repeat answers as before and writes nothing.
   */
  async #write(
    name: WriteOp | 'task-done',
    input: OpsInput,
    as: string | null | undefined,
  ): Promise<Written> {
    const caller = this.#caller(as);
    return this.#ops(async () => {
      const world = this.#world.request();
      const result = await callWrite(name, world, caller, input, this.#ledger);
      if (result.repeat) return { answer: result.answer, run: null, repeat: true };
      const oid = result.answer.oid;
      if (typeof oid !== 'string') throw new CliError('internal', 'The operation has no key.');
      const nativeGuard = result.plan
        ? world.milestoneWriteGuard(
            result.plan.base,
            result.plan.row,
            result.plan.do.flatMap((step) => (step.k === 'set' ? [step.f] : [])),
          )
        : undefined;
      const pending = await this.#ledger.reserve(oid, result.print);
      if (typeof pending !== 'string') return { answer: pending.answer, run: null, repeat: true };
      let run: PlanRun | null = null;
      try {
        if (result.plan) {
          const author = await this.#join(caller.role!);
          run = await runPlan(this.#target, result.plan, { author, role: caller.role!, nativeGuard });
        }
      } catch (error) {
        // The text compare/anchor checks reject before the operation edits the note. A partial write of any other
        // operation keeps its reservation until it expires, so a retry cannot change the vault twice.
        if (
          name === 'row-text' &&
          error instanceof OpsError &&
          (error.code === 'stale' || error.code === 'text-anchor')
        )
          await this.#ledger.release(oid, pending);
        throw error;
      }
      if (name === 'task-done' && result.answer.repeated && run?.repeatNote)
        result.answer.repeated = { ...result.answer.repeated, comment: run.repeatNote };
      await this.#ledger.complete(oid, pending, result.answer);
      return { answer: result.answer, run, repeat: false };
    });
  }

  /** The head of a writing command's answer: the operation's number, and that it was a repeat. */
  #head(w: Written): Fields {
    return { oid: w.answer.oid, ...(w.repeat ? { again: true } : {}) };
  }

  /** The answer of a row changed, as `buba:row-set` has given it: the row now, what a repeating task did instead. */
  async #written(w: Written, extra: Fields = {}): Promise<Fields> {
    const row = this.#rowNow(w.answer);
    const repeated = w.answer.repeated as
      { status: string | null; due: string; comment?: string } | undefined;
    const repeatNote = w.run?.repeatNote ?? repeated?.comment;
    return {
      ...this.#head(w),
      ...extra,
      row: row ? await this.#rowOut(row, false) : (w.answer.row ?? null),
      ...(repeated && repeatNote
        ? { repeated: { status: repeated.status, due: repeated.due, comment: repeatNote } }
        : {}),
    };
  }

  // ---------- the operations' commands by their flags (src/cli/bases.ts) ----------

  /**
   * A command of the operations layer by its flags: the layer reads them and refuses what does not fit — one code
   * with the service; `as=` names the caller.
   */
  async op(name: OpName, params: Params): Promise<Fields> {
    const { input, as } = opsInput(params);
    switch (name) {
      case 'whoami':
        return this.#opsNow(() => whoami(this.#world, this.#caller(as), input));
      case 'bases':
        return this.#opsNow(() => basesOp(this.#world, this.#caller(as), input));
      case 'rows':
        return this.rows(this.#opsNow(() => parseRowsInput(input)));
      case 'row':
        return this.row(this.#opsNow(() => parseRowInput(input)));
      case 'changes':
      case 'acceptances':
        return this.#ops(() => this.#feedCall(name, input, as ?? null));
      case 'row-new':
        return this.#rowNew(input, as);
      case 'row-set':
        return this.#rowSet(input, as);
      case 'task-take':
        return this.#taskTake(input, as);
      case 'row-comment':
        return this.#rowComment(input, as);
      default:
        return this.#plain(name, input, as);
    }
  }

  // ---------- reading ----------

  /** Bases with their fields and options, whether each is open to agents, its role and the letters of its numbers. */
  bases(base: string | null): Fields {
    return this.#opsNow(() => basesOp(this.#world, this.#caller(null), base === null ? {} : { base }));
  }

  /**
   * Rows of the query in the tracker's order (due date, priority, title), a page of them; `text=` also looks in the
   * page text. The flags of `buba:rows` keep their meaning (`parseRows`); the new ones narrow further.
   */
  async rows(query: RowsQuery | RowsInput): Promise<Fields> {
    const full: RowsInput = {
      parent: undefined,
      project: undefined,
      label: null,
      title: null,
      changedAfter: null,
      statusSince: null,
      cursor: null,
      ...query,
    };
    return this.#ops(() => rowsAnswer(this.#world.request(), full));
  }

  async row(call: { row: RowFlag; base: string | null }): Promise<Fields> {
    return { row: await this.#rowOut(await this.#rowAt(call), true) };
  }

  // ---------- writing ----------

  /**
   * A new row as "New" makes it: from the base's default row template (D5) or the one named — its values and text —
   * else with the base's defaults for every field not given; then the given values; `text` below the properties.
   */
  async #rowNew(input: OpsInput, as: string | null | undefined): Promise<Fields> {
    const w = await this.#write('row-new', input, as);
    const row = this.#rowNow(w.answer);
    const template = w.run?.template;
    return {
      ...this.#head(w),
      created: !w.repeat,
      ...(template ? { template: { id: template.id, name: template.name } } : {}),
      row: row ? await this.#rowOut(row, true) : (w.answer.row ?? null),
    };
  }

  async #rowSet(input: OpsInput, as: string | null | undefined): Promise<Fields> {
    const w = await this.#write('row-set', input, as);
    return this.#written(w, { changed: w.answer.changed === true });
  }

  /** The comment is marked as the agent's: the list signs it with its role, else «Agent» (review 9, R9-12; D-4). */
  async #rowComment(input: OpsInput, as: string | null | undefined): Promise<Fields> {
    if (!this.#comments()) throw new CliError('no-storage');
    const w = await this.#write('row-comment', input, as);
    const named = answerRow(w.answer);
    const comment: FileComment | undefined =
      w.run?.comment ??
      (named ? this.#world.comments(named.baseId, named.id).find((c) => c.idem === w.answer.oid) : undefined);
    return {
      ...this.#head(w),
      row: named ? { id: named.id, title: named.title } : null,
      comment: comment
        ? {
            id: comment.id,
            text: comment.text,
            at: comment.at,
            device: comment.device,
            by: comment.by,
            role: comment.role,
            ...(comment.kind ? { kind: comment.kind } : {}),
            ...(comment.thread ? { thread: comment.thread } : {}),
          }
        : (w.answer.comment ?? null),
    };
  }

  /** «Take the task»: the assignee becomes the agent and the status the first "In progress" option. */
  async #taskTake(input: OpsInput, as: string | null | undefined): Promise<Fields> {
    const w = await this.#write('task-take', input, as);
    return this.#written(w, { changed: w.answer.changed === true });
  }

  /**
   * The new operations (`row-text`, `row-link`, `row-pr`, `row-duplicate`, `comment-edit`): the operation's own
   * answer, as the service gives it; the text as written — an embedded base the new text left out is put back.
   */
  async #plain(name: WriteOp, input: OpsInput, as: string | null | undefined): Promise<Fields> {
    const w = await this.#write(name, input, as);
    const text = w.run?.text;
    return {
      ...w.answer,
      ...(w.repeat ? { again: true } : {}),
      ...(text
        ? {
            textHash: textHash(text.body),
            textLength: text.body.length,
            ...(text.embedsKept.length ? { embedsKept: text.embedsKept } : {}),
          }
        : {}),
    };
  }

  /**
   * «Close the task»: the status becomes the first "Done" option that is not a cancellation, written as `row-set`
   * writes it — a repeating task does what its checkbox does: back to its default with the next due date and a note.
   */
  async taskDone(call: RowCall, idem?: string): Promise<Fields> {
    if (idem !== undefined) {
      const w = await this.#write(
        'task-done',
        {
          row: 'id' in call.row ? call.row.id : call.row.title,
          ...(call.base ? { base: call.base } : {}),
          idem,
        },
        call.as,
      );
      return this.#written(w, {
        changed: w.answer.changed === true,
        ...(w.answer.cancelled ? { cancelled: true, note: w.answer.note } : {}),
      });
    }
    const row = await this.#rowAt(call);
    this.#editable(row.baseId);
    const status = trackerRoles(this.#fields(row.baseId), this.#store.base(row.baseId)?.role?.fields).status;
    const done = status && roleOptions.done(status);
    if (!status || !done) throw new CliError('not-tracker', 'the base has no status with a "Done" option');
    const now = this.#world.frontmatter(row.baseId, row.id)[noteKey(status.prop)!];
    const state = taskState(status, now);
    // Already closed: nothing written; a cancelled task says so (review 9, R9-11).
    if (state === 'cancelled')
      return {
        changed: false,
        cancelled: true,
        note: `The task is cancelled (${String(now)}), not done; to close it as done, set the status with buba:row-set`,
        row: await this.#rowOut(row, false),
      };
    if (state === 'done') return { changed: false, row: await this.#rowOut(row, false) };
    const w = await this.#write(
      'row-set',
      { row: row.id, base: row.baseId, values: { [fieldName(status)]: done.name } },
      call.as,
    );
    return this.#written(w, { changed: true });
  }

  // ---------- structure: bases and their fields (G25, as the Notion connector makes databases) ----------

  /**
   * The base's `Db` as a view without an open window sees it (src/platform/bases/ui/foreign.ts): the field menus'
   * own functions run on it. `settle` waits for the rewrites of `.base` files they start without waiting.
   */
  async #db(baseId: string): Promise<{ db: Db; settle: () => Promise<void> }> {
    const { db } = await baseDb(this.#app, this.#store, baseId, () => {});
    const pending: Promise<unknown>[] = [];
    const view = db.view;
    const renameProp = view.renamePropInFile.bind(view);
    const renameRules = view.renameInRules.bind(view);
    view.renamePropInFile = (from, to) => {
      const run = Promise.resolve(renameProp(from, to));
      pending.push(run);
      return run;
    };
    view.renameInRules = (edit) => {
      pending.push(Promise.resolve(renameRules(edit) as unknown));
    };
    return { db, settle: async () => void (await Promise.all(pending)) };
  }

  /** A field as `buba:bases` describes it, by its name now. */
  #fieldOut(baseId: string, prop: string): Record<string, unknown> {
    const field = this.#store.field(baseId, prop) ?? (prop === TITLE_PROP ? TITLE_FIELD : undefined);
    return field ? fieldInfo(field, (id) => this.#store.baseName(id)) : { prop };
  }

  /** A mass edit of the field menus runs one at a time; the agent hears «busy» instead of a notice. */
  #notBusy(): void {
    if (massBusy())
      throw new CliError(
        'internal',
        'another change of many rows is running in Obsidian; repeat the call in a minute',
      );
  }

  /**
   * What the specs need found before anything is written: each related base, each rollup's relation (a field of
   * the base, or one made earlier in the same list) and the field of the related base it sums up.
   */
  #plan(baseId: string | null, specs: readonly FieldSpec[]): SpecLinks[] {
    const bases = this.#store.bases();
    const made = new Map<string, string>();
    return specs.map((spec) => {
      const links: SpecLinks = {};
      if (spec.type === 'relation') {
        const target = findBase(bases, spec.base!);
        if (spec.twoWay && target.id !== baseId) this.#editable(target.id, 'structure-write');
        links.target = target.id;
        made.set(spec.name.toLocaleLowerCase(), target.id);
      }
      if (spec.type === 'rollup') links.rollup = this.#rollupLinks(baseId, spec.rollup!, made);
      return links;
    });
  }

  /**
   * A rollup's relation and summed field as properties. A relation made in the same call has no property yet: its
   * name stands for it until it is made (`#makeFields`).
   */
  #rollupLinks(
    baseId: string | null,
    spec: RollupSpec,
    made: ReadonlyMap<string, string> = new Map(),
  ): { relation: string; prop: string } {
    let relation: string;
    let target: string | undefined;
    const pending = made.get(spec.relation.toLocaleLowerCase());
    if (pending) {
      relation = spec.relation;
      target = pending;
    } else {
      const field = findField(baseId ? this.#fields(baseId) : [], spec.relation);
      if (field.type !== 'relation' || !field.target)
        throw new CliError('bad-value', `rollup: "${spec.relation}" is not a relation of the base`);
      relation = field.prop;
      target = field.target;
    }
    const prop = findField(this.#fields(target), spec.field).prop;
    return { relation, prop };
  }

  /**
   * Makes the fields of `specs` in `baseId`, in order, as the field menu makes one: a property named as the field
   * (`freeKey`), its type and settings, shown in the base's first view; a two-way relation gets its other side.
   */
  async #makeFields(
    baseId: string,
    specs: readonly FieldSpec[],
    links: readonly SpecLinks[],
  ): Promise<string[]> {
    if (!canAddField(this.#fields(baseId).length + specs.length - 1))
      throw new CliError('too-many', `a base holds at most ${FIELDS_LIMIT} fields`);
    const { db, settle } = await this.#db(baseId);
    const props = new Map<string, string>();
    const out: string[] = [];
    for (const [i, spec] of specs.entries()) {
      const key = freeKey(spec.name, new Set(db.knownProps()));
      const prop = `note.${key}`;
      const link = { ...links[i] };
      if (link.rollup)
        link.rollup = {
          ...link.rollup,
          relation: props.get(link.rollup.relation.toLocaleLowerCase()) ?? link.rollup.relation,
        };
      await this.#store.saveField(baseId, specField(spec, prop, link));
      const file = this.#store.baseFile(baseId);
      if (file) await showInFirstView(this.#app, file, prop);
      if (spec.twoWay) await db.setTwoWay(prop, true);
      props.set(spec.name.toLocaleLowerCase(), prop);
      out.push(prop);
    }
    await settle();
    return out;
  }

  /** The page the agent names in `parent=`: a page of the section by id or title; `null` — the top. */
  #parent(ref: string | null): string | null {
    if (ref === null || ref === 'top') return null;
    return findPage(this.#pages(), ref).id;
  }

  /**
   * «New base» (an empty one): `base.json`, the title, the `.base` file with one table view; inside a page, its embed
   * at the end of the page's text, as Notion puts a database where it is made. Then the fields, each checked before
   * the base is made.
   */
  async baseNew(call: BaseNewCall): Promise<Fields> {
    const parent = this.#parent(call.parent);
    const links = this.#plan(null, call.fields);
    const { info, file } = await this.#section.createBase(parent, call.name);
    await this.#makeFields(info.id, call.fields, links);
    return { created: true, path: file.path, ...this.bases(info.id) };
  }

  /** «+» of a view: a new field of the type and settings given, shown in the base's first view. */
  async fieldNew(call: { base: string; spec: FieldSpec }): Promise<Fields> {
    const base = findBase(this.#store.bases(), call.base);
    this.#editable(base.id, 'structure-write');
    const links = this.#plan(base.id, [call.spec]);
    const [prop] = await this.#makeFields(base.id, [call.spec], links);
    return { created: true, base: { id: base.id, name: base.name }, field: this.#fieldOut(base.id, prop!) };
  }

  /** A field the tracker's commands work by, in a base made from a tracker template (`trackerField`). */
  #tracker(baseId: string, field: FieldSchema): boolean {
    return !!this.#store.base(baseId)?.template && trackerField(this.#fields(baseId), field);
  }

  /**
   * The field menu's changes, in its order: the type (values converted as Notion converts them, a mass edit with
   * «Undo» in Obsidian), the related base, one link, the rollup, options added or recolored, the number format, the
   * default, two-way, options renamed or deleted (mass edits), the name last. Every flag is checked against the field as
   * the call leaves it before the first write: a refusal writes nothing (review of G25).
   */
  async fieldSet(call: FieldSetCall): Promise<Fields> {
    const base = findBase(this.#store.bases(), call.base);
    this.#editable(base.id, 'structure-write');
    const found = findField(this.#fields(base.id), call.field);
    const isTitle = found === TITLE_FIELD;
    const renames = Object.entries(call.renameOptions);
    const onlyName =
      call.type === null &&
      call.related === null &&
      call.one === null &&
      call.twoWay === null &&
      call.rollup === null &&
      call.options === null &&
      !renames.length &&
      !call.deleteOptions.length &&
      call.format === null &&
      call.default === undefined;
    const stamp = !isTitle && isStampType(found.type);
    if ((isTitle || found.reverseOf || found.fixed || stamp) && !onlyName)
      throw new CliError(
        'read-only',
        `${fieldName(found)}: ${isTitle ? 'the title' : found.reverseOf ? 'the other side of a relation' : stamp ? 'a time Buba sets itself' : 'a field of the tracker'} only takes a new name`,
      );
    if (!isTitle && this.#tracker(base.id, found) && (call.type !== null || call.name !== null))
      throw new CliError(
        'read-only',
        `${fieldName(found)}: the tracker's commands work by it; it keeps its type and name`,
      );
    //                                                                              
    if (!isTitle && call.type !== null && call.type !== menuType(found) && roleTypeRefusal(base, found))
      throw new CliError(
        'read-only',
        `${fieldName(found)} is a field of the base's role «${base.template ?? ''}»: it keeps its type while the role is on`,
      );
    const { db, settle } = await this.#db(base.id);
    let prop = found.prop;
    // ---- the field as the call leaves it: every flag checked against it, nothing written yet ----
    const cur = isTitle ? TITLE_FIELD : structuredClone(db.schema(prop));
    const curType = menuType(cur);
    const type = call.type ?? curType;
    const retyping = !isTitle && call.type !== null && call.type !== curType;
    const people = type === 'people';
    const ftype: FieldType = people
      ? cur.type === 'select' || cur.type === 'multi'
        ? cur.type
        : 'multi'
      : type === 'mark'
        ? 'select'
        : type;
    const need = (ok: boolean, what: string) => {
      if (!ok) throw new CliError('bad-query', `${fieldName(cur)} is a ${type} field: ${what}`);
    };
    let target = cur.target;
    if (call.related !== null) {
      need(ftype === 'relation', "related= is a relation's");
      target = findBase(this.#store.bases(), call.related).id;
    }
    if (retyping && ftype === 'relation' && !target)
      throw new CliError('bad-query', 'related=<base> is needed for a relation');
    if (call.one !== null) need(ftype === 'relation', "one= is a relation's");
    if (call.twoWay !== null) {
      need(ftype === 'relation' && !!target, "twoway= is a relation's");
      if (call.twoWay && target !== base.id) this.#editable(target!, 'structure-write');
    }
    const reverse = db.reverseOf(cur);
    if (reverse && (retyping || cur.target !== target || call.twoWay === false))
      this.#editable(reverse.baseId, 'structure-write');
    if (retyping && ftype === 'rollup' && !call.rollup)
      throw new CliError('bad-query', 'rollup=<JSON> is needed for a rollup');
    let rollup: { relation: string; prop: string } | null = null;
    if (call.rollup !== null) {
      need(ftype === 'rollup', "rollup= is a rollup's");
      rollup = this.#rollupLinks(base.id, call.rollup);
    }
    const touchesOptions = call.options !== null || renames.length > 0 || call.deleteOptions.length > 0;
    if (touchesOptions && people)
      throw new CliError(
        'bad-query',
        `${fieldName(cur)} is a people field: its options are the vault's people, renamed and removed in Settings › Buba › People`,
      );
    const withOptions = ftype === 'select' || ftype === 'multi' || ftype === 'status';
    if (touchesOptions) need(withOptions, "options are a select's, a multi-select's or a status's");
    if (call.options?.some((o) => o.group) && ftype !== 'status')
      throw new CliError('bad-query', '"group" is a status option\'s');
    const kept = withOptions
      ? ftype === 'status'
        ? toStatusOptions(cur.options)
        : (cur.options ?? []).map((o) => ({ name: o.name, color: o.color }))
      : undefined;
    const options = call.options ? optionList(call.options, kept, ftype === 'status') : kept;
    const option = (name: string) => {
      const found = (options ?? []).find((o) => o.name.toLocaleLowerCase() === name.toLocaleLowerCase());
      if (!found) throw new CliError('bad-value', `${fieldName(cur)}: "${name}" is not an option`);
      return found.name;
    };
    const deleted = new Set(call.deleteOptions.map(option));
    const deletedKeys = new Set([...deleted].map((name) => name.toLocaleLowerCase()));
    const renameKeys = new Set(renames.map(([name]) => option(name).toLocaleLowerCase()));
    if (renameKeys.size !== renames.length)
      throw new CliError('bad-query', 'the same option is renamed twice');
    for (const [from, to] of renames) {
      const original = from.toLocaleLowerCase(),
        target = to.toLocaleLowerCase();
      if (deletedKeys.has(original) || deletedKeys.has(target))
        throw new CliError('bad-query', `renameoptions and deleteoptions overlap at "${from}" or "${to}"`);
      if (original !== target && renameKeys.has(target))
        throw new CliError('bad-query', `"${to}" is also being renamed; use separate calls`);
    }
    if (call.format !== null) need(ftype === 'number', "format= is a number's");
    let def: string | string[] | null | undefined;
    if (call.default !== undefined) {
      need(DEFAULT_TYPES.includes(ftype) && !people, 'it takes no default');
      def =
        call.default === null
          ? null
          : optionDefault(
              { ...cur, type: ftype, options },
              defaultSpec(defaultFor(call.default, type), {
                type: ftype,
                options: options?.map((o) => ({ name: o.name })),
              }),
            );
    }
    if (retyping || renames.length || call.deleteOptions.length) this.#notBusy();
    // ---- the writes, in the menu's order ----
    if (retyping && !(await retype(db, prop, call.type!)))
      throw new CliError('internal', 'the type was not changed');
    let next = structuredClone(db.schema(prop));
    let changed = false;
    if (call.related !== null && target !== next.target) {
      // The other side lived in the old base: it goes with the old target, as the menu's «Related to» does it.
      await db.setTwoWay(prop, false);
      next = { ...structuredClone(db.schema(prop)), target };
      delete next.pickerProps;
      delete next.pickerFilter;
      delete next.pickerGroup;
      delete next.pickerSort;
      delete next.pickerDescending;
      changed = true;
    }
    if (call.one !== null) {
      if (call.one) next.limit = 'one';
      else delete next.limit;
      changed = true;
    }
    if (rollup && call.rollup) {
      next.rollup = { relation: rollup.relation, prop: rollup.prop, fn: call.rollup.fn };
      if (call.rollup.fn === 'percentGroup') next.rollup.group = 'done';
      changed = true;
    }
    if (call.options !== null) {
      next.options = optionList(call.options, next.options, next.type === 'status');
      changed = true;
    }
    if (call.format !== null) {
      next.format = call.format;
      changed = true;
    }
    if (def !== undefined) {
      if (def === null) delete next.default;
      else next.default = def;
      changed = true;
    }
    if (changed) await this.#store.saveField(base.id, next);
    if (call.twoWay !== null) await db.setTwoWay(prop, call.twoWay);
    for (const [from, to] of renames) {
      const original = option(from);
      if (original !== to && !(await renameOption(db, prop, original, to, true)))
        throw new CliError('internal', `the option "${original}" was not renamed to "${to}"`);
    }
    for (const name of deleted)
      if (!(await deleteOption(db, prop, name, true)))
        throw new CliError('internal', `the option "${name}" was not deleted`);
    // A field no row has a value in yet takes the new name as its property; a filled one keeps its property and
    // changes its label (Db.renameProp): the views follow.
    if (call.name !== null) prop = db.renameProp(prop, call.name);
    await settle();
    return { base: { id: base.id, name: base.name }, field: this.#fieldOut(base.id, prop) };
  }

  /**
   * «Delete property»: a copy of the base's rows that hold it, its views and its row templates first (data safety:
   * without a copy nothing is deleted), then the values of every row, the views, the templates and the field. It
   * cannot be undone, as the owner's confirmation says; the copy is restored with «Restore a copy».
   */
  async fieldDelete(call: FieldCall): Promise<Fields> {
    const base = findBase(this.#store.bases(), call.base);
    this.#editable(base.id, 'structure-write');
    const field = findField(this.#fields(base.id), call.field);
    if (field === TITLE_FIELD || field.fixed || this.#tracker(base.id, field))
      throw new CliError(
        'read-only',
        `${fieldName(field)} is not deleted: ${field === TITLE_FIELD ? 'the title' : "the tracker's commands work by it"}`,
      );
    if (field.reverseOf)
      throw new CliError(
        'read-only',
        `${fieldName(field)} is the other side of a relation of «${this.#store.baseName(field.target ?? '')}»: turn twoway off there`,
      );
    //                                                                              
    if (roleRefusal(base, field, null))
      throw new CliError(
        'read-only',
        `${fieldName(field)} is a field of the base's role «${base.template ?? ''}»: it is not deleted while the role is on`,
      );
    const { db, settle } = await this.#db(base.id);
    if (!canDeleteProperty(db, field.prop))
      throw new CliError('read-only', `${fieldName(field)} is not deleted here`);
    this.#notBusy();
    const key = noteKey(field.prop)!;
    // A stamp's field goes alone (G22): the rows keep their times.
    const rows = isStampType(field.type)
      ? 0
      : this.#store.rows(base.id).filter((r) => Object.hasOwn(this.#store.frontmatter(r), key)).length;
    if (!(await deleteProperty(db, field.prop)))
      throw new CliError(
        'internal',
        `${fieldName(field)} was not deleted: no copy of its values could be made`,
      );
    await settle();
    return {
      deleted: { name: fieldName(field), type: field.type, rows },
      base: { id: base.id, name: base.name },
    };
  }

  // ---------- pages of the section «Bases and pages» ----------

  #pages(): SectionEntry[] {
    return this.#section.entries().filter((e) => e.kind === 'page');
  }

  #nodeOut(node: SectionNode, deep: boolean): Fields {
    const { entry } = node;
    return {
      kind: entry.kind,
      id: entry.id,
      title: entry.title,
      ...(typeof entry.icon === 'string' && entry.icon ? { icon: entry.icon } : {}),
      ...(node.children.length
        ? deep
          ? { children: node.children.map((c) => this.#nodeOut(c, true)) }
          : { children: node.children.length }
        : {}),
    };
  }

  /** The section as its tree shows it: pages and bases in their order, each with what is inside it. */
  pages(call: { parent: string | null }): Fields {
    const parent = this.#parent(call.parent);
    const nodes = parent ? (this.#section.node(parent)?.children ?? []) : this.#section.tree();
    return { items: nodes.map((n) => this.#nodeOut(n, true)) };
  }

  /** A page: its title, icon, where it sits, its text and what is inside it. */
  async page(call: { page: string }): Promise<Fields> {
    const entry = findPage(this.#pages(), call.page);
    return { page: await this.#pageOut(entry.id) };
  }

  async #pageOut(id: string): Promise<Fields> {
    const node = this.#section.node(id);
    const file = this.#section.pageFile(id);
    if (!node || !file) throw new CliError('not-found', `page ${id}`);
    const parent = node.parent ? this.#section.node(node.parent)?.entry : null;
    const icon = node.entry.icon;
    return {
      id,
      title: node.entry.title,
      ...(typeof icon === 'string' && icon ? { icon } : {}),
      parent: parent ? { id: parent.id, title: parent.title } : null,
      path: file.path,
      text: splitNote(await this.#app.vault.cachedRead(file)).body.trim(),
      inside: node.children.map((c) => this.#nodeOut(c, false)),
    };
  }

  /** «New page» in a page or at the top of the section; its text below its properties. */
  async pageNew(call: PageNewCall): Promise<Fields> {
    const parent = this.#parent(call.parent);
    const file = await this.#section.createPage(parent, call.title);
    const id = file.basename;
    if (call.icon) await this.#section.setIcon(this.#entry(id), call.icon);
    if (call.text?.trim()) await this.#setText(file, call.text, false);
    await readNew(this.#app, file);
    return { created: true, page: await this.#pageOut(id) };
  }

  #entry(id: string): SectionEntry {
    const node = this.#section.node(id);
    if (!node) throw new CliError('not-found', `page ${id}`);
    return node.entry;
  }

  /** The text of a note below its properties: replaced, or `append` — added at its end. */
  async #setText(file: TFile, text: string, append: boolean): Promise<void> {
    const add = text.replace(/\s+$/, '');
    await this.#app.vault.process(file, (data) => {
      const { front, body } = splitNote(data);
      if (!append) return `${front}${add}${add ? '\n' : ''}`;
      const sep = !body || body.endsWith('\n') ? '' : '\n';
      return `${front}${body}${sep}${add}\n`;
    });
  }

  /** A page's title, icon, text, or the page it sits in (moved last in it, as «Move to…»). */
  async pageSet(call: PageSetCall): Promise<Fields> {
    const page = findPage(this.#pages(), call.page);
    const file = this.#section.pageFile(page.id);
    if (!file) throw new CliError('not-found', `page ${call.page}`);
    if (call.parent !== undefined) {
      const parent = this.#parent(call.parent);
      const node = this.#section.node(page.id);
      if ((node?.parent ?? null) !== parent && !(await this.#section.moveTo(page.id, parent)))
        throw new CliError('bad-query', 'a page does not go into itself or a page inside it');
    }
    if (call.title !== null) await this.#section.rename(this.#entry(page.id), call.title);
    if (call.icon !== undefined) await this.#section.setIcon(this.#entry(page.id), call.icon);
    let kept: string[] = [];
    if (call.text !== null) {
      // The page's bases stay where they are embedded (`lostEmbeds`, shared with `buba:row-text`).
      kept = lostEmbeds(this.#app, file, splitNote(await this.#app.vault.read(file)).body, call.text);
      await this.#setText(
        file,
        kept.length ? `${call.text.replace(/\s+$/, '')}\n${kept.join('\n')}` : call.text,
        false,
      );
    }
    if (call.append !== null) await this.#setText(file, call.append, true);
    return { page: await this.#pageOut(page.id), ...(kept.length ? { embedsKept: kept } : {}) };
  }

  // ---------- row templates and their schedule (D5: the repeat lives on the template) ----------

  /** A template's text and properties as its file holds them now. */
  async #templateFile(tpl: RowTemplate): Promise<{ text: string; fm: Record<string, unknown> }> {
    const text = await this.#app.vault.read(tpl.file);
    let fm: Record<string, unknown> = {};
    try {
      const parsed: unknown = parseYaml(getFrontMatterInfo(text).frontmatter);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        fm = parsed as Record<string, unknown>;
    } catch {
      // Properties that do not parse: the template shows none, as Obsidian shows it.
    }
    return { text, fm };
  }

  /**
   * A template as the agent reads it: its name, values, text and schedule — from its file as written, not the
   * metadata cache, which reads a template's schedule a moment after `setSchedule` writes it.
   */
  async #templateOut(tpl: RowTemplate, today: CivilDate): Promise<Fields> {
    const text = await this.#app.vault.read(tpl.file);
    let fm: Record<string, unknown> = {};
    try {
      const parsed: unknown = parseYaml(getFrontMatterInfo(text).frontmatter);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        fm = parsed as Record<string, unknown>;
    } catch {
      // Properties that do not parse: the template shows none, as Obsidian shows it.
    }
    const values: Record<string, unknown> = {};
    for (const field of this.#fields(tpl.baseId)) {
      const key = noteKey(field.prop);
      if (readOnly(field) || !key) continue;
      const value = shownValue(field, fm[key], (link) => this.#world.linkedAt(link, tpl.file.path));
      if (!isEmpty(value) && value !== false) values[fieldName(field)] = value;
    }
    const schedule = readSchedule(fm);
    const now = new Date();
    return {
      id: tpl.id,
      name: titleOf(fm),
      default: this.#store.base(tpl.baseId)?.defaultTemplate === tpl.id,
      values,
      text: templateBody(text).trim(),
      schedule: schedule
        ? scheduleInfo(schedule, { ...today, hour: now.getHours(), minute: now.getMinutes() })
        : null,
    };
  }

  /** A word in the answer when the schedules are paused on this device: a restored copy holds their rows back. */
  #held(): Fields {
    return this.#store.backups?.held('schedule')
      ? {
          paused:
            'Repeating templates make no rows on this device: a copy of their rows was restored; a new build of Buba starts them again',
        }
      : {};
  }

  /** The row templates of a base in their menu order (the «New ▾» menu), the default one marked. */
  async templates(call: { base: string }): Promise<Fields> {
    const base = findBase(this.#store.bases(), call.base);
    const today = civilToday();
    const list = rowTemplates(this.#app, this.#store, base.id);
    return {
      base: { id: base.id, name: base.name },
      count: list.length,
      templates: await Promise.all(list.map((x) => this.#templateOut(x, today))),
      ...this.#held(),
    };
  }

  /**
   * The values of a template by field name, each checked as a row's is (`storedValue`, the check of the operations)
   * before anything is written; the title apart, written with its aliases.
   */
  #templateValues(
    baseId: string,
    values: Record<string, unknown>,
  ): { title: string | null; changes: Record<string, unknown> } {
    const fields = this.#fields(baseId);
    const rowsOf = new Seen(this.#world).rowsOf;
    let title: string | null = null;
    const changes: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(values)) {
      const field = findField(fields, name);
      const stored = storedValue(field, value, rowsOf);
      if (field === TITLE_FIELD) title = typeof stored === 'string' ? stored : '';
      else changes[noteKey(field.prop)!] = stored;
    }
    return { title, changes };
  }

  /**
   * Values, name and text of a template, as its note is edited: values by field name checked as a row's are; its
   * schedule; whether «New» uses it.
   */
  async #templateWrite(
    tpl: RowTemplate,
    call: {
      name: string | null;
      values: Record<string, unknown>;
      text: string | null;
      schedule: ScheduleFlags;
      isDefault: boolean | null;
    },
  ): Promise<void> {
    const { title, changes } = this.#templateValues(tpl.baseId, call.values);
    const schedule = scheduleOf(
      call.schedule,
      readSchedule((await this.#templateFile(tpl)).fm),
      civilToday(),
    );
    if (Object.keys(changes).length) await this.#store.writeMany(tpl.file, changes);
    const name = call.name ?? title;
    if (name !== null && name !== titleOf((await this.#templateFile(tpl)).fm))
      await this.#store.setTitle(tpl.file, name);
    if (call.text !== null) await this.#setText(tpl.file, call.text, false);
    if (schedule !== undefined) await setSchedule(this.#app, tpl, schedule);
    const isDefault = this.#store.base(tpl.baseId)?.defaultTemplate === tpl.id;
    if (call.isDefault === true && !isDefault) await setDefaultTemplate(this.#store, tpl.baseId, tpl.id);
    if (call.isDefault === false && isDefault) await setDefaultTemplate(this.#store, tpl.baseId, null);
  }

  async #templateAgain(baseId: string, id: string): Promise<Fields> {
    const tpl = rowTemplates(this.#app, this.#store, baseId).find((x) => x.id === id);
    if (!tpl) throw new CliError('not-found', `template ${id}`);
    return { template: await this.#templateOut(tpl, civilToday()), ...this.#held() };
  }

  /** «New template»: the base's defaults as its values, as the menu makes one; then what is given. */
  async templateNew(call: TemplateNewCall): Promise<Fields> {
    const base = findBase(this.#store.bases(), call.base);
    this.#editable(base.id, 'structure-write');
    // Checked before the template is made: nothing is written on a refusal.
    this.#templateValues(base.id, call.values);
    scheduleOf(call.schedule, null, civilToday());
    const file = await createTemplate(this.#app, this.#store, base.id, call.name || t('newTemplate'));
    await readNew(this.#app, file);
    const tpl: RowTemplate = {
      id: file.basename,
      baseId: base.id,
      name: this.#store.title(file),
      file,
      schedule: null,
    };
    await this.#templateWrite(tpl, { ...call, name: null });
    await readNew(this.#app, file);
    return { created: true, ...(await this.#templateAgain(base.id, tpl.id)) };
  }

  async templateSet(call: TemplateSetCall): Promise<Fields> {
    const base = findBase(this.#store.bases(), call.base);
    this.#editable(base.id, 'structure-write');
    const tpl = findTemplate(rowTemplates(this.#app, this.#store, base.id), call.template);
    await this.#templateWrite(tpl, call);
    return this.#templateAgain(base.id, tpl.id);
  }

  /**
   * «Delete» of a template's menu (`deleteTemplate`): its note to the trash the vault is set to, the base forgets it
   * as its default. Its schedule goes with its note: the schedules read the templates on disk, so no more rows are
   * made from it.
   */
  async templateDelete(call: TemplateCall): Promise<Fields> {
    const base = findBase(this.#store.bases(), call.base);
    this.#editable(base.id, 'structure-write');
    const tpl = findTemplate(rowTemplates(this.#app, this.#store, base.id), call.template);
    const wasDefault = this.#store.base(base.id)?.defaultTemplate === tpl.id;
    const repeated = !!readSchedule((await this.#templateFile(tpl)).fm);
    await deleteTemplate(this.#app, this.#store, tpl);
    const option = coreSetting(this.#app, 'trashOption');
    return {
      deleted: { id: tpl.id, name: tpl.name, default: wasDefault, repeated },
      base: { id: base.id, name: base.name },
      trash: option === 'local' || option === 'none' ? option : 'system',
    };
  }

  // ---------- a row deleted, moved to another base ----------

  /**
   * A row and its files to the trash the vault is set to («Deleted files»), as the row menu's «Delete» leaves them
   * when its «Undo» is over: set aside in the base's `deleted/<rowId>/` and from there to the trash in one piece.
   */
  async rowDelete(call: RowCall): Promise<Fields> {
    const row = await this.#rowAt(call);
    const file = this.#file(row);
    this.#editable(row.baseId);
    // The vault deletes files for good: a command does not, there would be nothing to bring back (review of G25).
    if (coreSetting(this.#app, 'trashOption') === 'none')
      throw new CliError(
        'no-trash',
        'Settings › Files and links › Deleted files is «Permanently delete»; ask the owner to delete the row, or to set the system or Obsidian trash',
      );
    const aside = await setAside(this.#app, this.#store, file, await this.#writer(call.as));
    await toTrash(this.#app, [aside]);
    const option = coreSetting(this.#app, 'trashOption');
    return {
      deleted: {
        id: row.id,
        title: row.title,
        base: { id: row.baseId, name: this.#store.baseName(row.baseId) },
      },
      trash: option === 'local' ? option : 'system',
    };
  }

  /**
   * «Move to…»: the row's note and files go to the other base (src/platform/bases/ui/row-move.ts); its values keep
   * their keys — the other base shows those of its fields with the same name, the rest stay in the note, unseen,
   * and come back if the row is moved back.
   */
  async rowMove(call: RowMoveCall): Promise<Fields> {
    const row = await this.#rowAt(call);
    const file = this.#file(row);
    this.#editable(row.baseId);
    const to = findBase(this.#store.bases(), call.to);
    if (to.id === row.baseId) throw new CliError('bad-query', `the row is in «${to.name}» already`);
    this.#editable(to.id);
    if (this.#app.vault.getAbstractFileByPath(rowPath(to.id, row.id)))
      throw new CliError('bad-query', `«${to.name}» has a row with the id ${row.id} already`);
    const from = { id: row.baseId, name: this.#store.baseName(row.baseId) };
    const fm = this.#store.frontmatter(file);
    const kept = new Set(this.#fields(to.id).map((f) => noteKey(f.prop)));
    const unseen = this.#fields(row.baseId)
      .filter((f) => {
        const key = noteKey(f.prop);
        return !!key && !kept.has(key) && !readOnly(f) && !isEmpty(fm[key]);
      })
      .map(fieldName);
    const filesFrom = this.#store.filesDir(row.baseId, file);
    const author = await this.#writer(call.as);
    try {
      if (!(await relocate(this.#app, this.#store, file, to.id, author)))
        throw new CliError('internal', 'the row was not moved');
    } catch (error) {
      if (error instanceof RowMoveBlocked) throw new CliError('bad-query', error.message);
      throw error;
    }
    const moved: RowAt = { ...row, baseId: to.id };
    // What stayed behind (`relocate` tells the person in a notice): the files folder, or the links to it in the note.
    const left: Fields = {};
    if (this.#app.vault.getAbstractFileByPath(filesFrom)) left.files = filesFrom;
    else if ((await this.#app.vault.read(file)).includes(`${filesFrom}/`)) left.links = filesFrom;
    return {
      moved: true,
      from,
      ...(unseen.length ? { notShown: unseen } : {}),
      ...(Object.keys(left).length
        ? {
            left: {
              ...left,
              note: left.files
                ? "the row's files did not move: they stay in the old base's folder, and the links to them still work"
                : 'the links to the moved files were not rewritten: they still name the old folder',
            },
          }
        : {}),
      row: await this.#rowOut(moved, false),
    };
  }
}
