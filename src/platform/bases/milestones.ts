// Native milestone orchestration. Every value still crosses BasesStore's unconditional native admission.
import { getFrontMatterInfo, parseYaml, stringifyYaml, TFile } from 'obsidian';
import { BASES_FORMAT } from '../../core/bases/base.ts';
import { FIELDS_FORMAT, noteKey, type FieldSchema } from '../../core/bases/fields.ts';
import { ROWS_FORMAT, ROW_FORMAT_KEY, rowFormat } from '../../core/bases/row-format.ts';
import { newId, seededId } from '../../core/bases/ids.ts';
import { basePaths, deletedDir, fieldPath, rowPath, safeName } from '../../core/bases/paths.ts';
import { newBase } from '../../core/bases/new-base.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import { t as tm } from '../../core/i18n/dict/bases-milestones.ts';
import { madeByBuba } from './made.ts';
import { moveMilestoneAside } from './milestone-files.ts';
import { historyOf, takeBack, undoNotice, type Change } from './ui/history.ts';
import { rowLink } from '../../core/bases/links.ts';
import { stableJson } from '../../core/link/canonical.ts';
import { EDITED_KEY } from '../../core/bases/row.ts';
import { rankOf, keyAtEnd, RANK_KEY } from '../../core/bases/rank.ts';
import {
  MILESTONE_KEY,
  MILESTONE_STATE_PART,
  readMilestoneMarker,
  milestoneFieldSchema,
  milestoneCatalogIds,
  initialMilestoneRevision,
  milestoneEventRevision,
  type MilestoneRef,
  type MilestoneMarker,
} from '../../core/bases/milestone.ts';
import { resolveMilestoneBinding, resolveMilestoneCatalog } from '../../core/bases/milestone-model.ts';
import {
  encodeMilestoneState,
  readMilestoneState,
  nextMilestoneState,
  type MilestoneState,
} from '../../core/bases/milestone-state.ts';
import { MilestoneRead, type MilestoneReadProof } from './milestone-read.ts';
import {
  MilestoneRefused,
  milestoneNativeWorld,
  milestoneFileRef,
  readNativeMilestoneValue,
} from './milestone-native.ts';
import type { BasesStore } from './store.ts';
import type { Backup } from './backup.ts';
import type { MilestoneService, MilestoneToken, MilestoneWriteReceipt } from './milestone-contract.ts';
import type {
  MilestoneRestoreControl,
  MilestoneRestoreResult,
  MilestoneRestoreWriter,
} from './milestone-restore-writer.ts';
import { MilestoneRestoreAppliedError } from './milestone-restore-writer.ts';
export type * from './milestone-contract.ts';
export { MilestoneRefused } from './milestone-native.ts';
const same = (a: unknown, b: unknown) => stableJson(a ?? null) === stableJson(b ?? null);
const restoreWriters = new WeakMap<Milestones, MilestoneRestoreWriter>();
/** Internal native backup composition only. A look-alike service or JSON value never becomes a writer. */
export function milestoneRestoreWriter(source: Milestones): MilestoneRestoreWriter {
  const writer = restoreWriters.get(source);
  if (!writer) throw new MilestoneRefused('access');
  return writer;
}
export class Milestones implements MilestoneService {
  readonly #store: BasesStore;
  readonly #read: MilestoneRead;
  readonly #proofs = new WeakMap<MilestoneToken, MilestoneReadProof>();
  readonly #undo = new WeakMap<MilestoneWriteReceipt, Change>();
  readonly #stateUndoAliases = new Map<string, string>();
  readonly #editUndoAliases = new Map<string, unknown>();
  readonly #ready: Promise<void>;
  #queue: Promise<unknown> = Promise.resolve();
  #gone = false;
  #started = false;
  constructor(store: BasesStore) {
    this.#store = store;
    restoreWriters.set(
      this,
      Object.freeze<MilestoneRestoreWriter>({
        restorePair: (ref, input) =>
          this.#restorePair(structuredClone(ref), {
            ...input,
            expected: structuredClone(input.expected),
            target: structuredClone(input.target),
          }),
        restoreArchive: (ref, input) =>
          this.#restoreArchive(structuredClone(ref), { ...input, expected: structuredClone(input.expected) }),
      }),
    );
    this.#read = new MilestoneRead(
      store,
      (proof) => {
        const token = Object.freeze({}) as MilestoneToken;
        this.#proofs.set(token, proof);
        return token;
      },
      () => this.#writable(),
    );
    this.#ready = (async () => {
      await store.ready();
      await store.formatReady();
      if (store.relations) {
        await store.relations.ready();
        if (this.#gone) return;
        this.#started = true;
        for (const base of store.bases())
          if (base.milestoneCatalog || base.role?.fields.milestone) await store.reloadBase(base.id);
      }
    })();
  }
  ready(): Promise<void> {
    return this.#ready;
  }
  dispose(): void {
    this.#gone = true;
    restoreWriters.delete(this);
    this.#read.dispose();
  }
  #writable(): boolean {
    return (
      !this.#gone &&
      this.#store.rowWritesActive &&
      this.#started &&
      BASES_FORMAT >= 4 &&
      FIELDS_FORMAT >= 3 &&
      ROWS_FORMAT >= 4 &&
      !!this.#store.history &&
      !!this.#store.backups
    );
  }
  #live(): void {
    if (!this.#writable()) throw new MilestoneRefused('changed');
  }
  #restoreLive(input: MilestoneRestoreControl): void {
    this.#live();
    if (typeof input.current !== 'function' || input.current() !== true)
      throw new MilestoneRefused('changed');
  }
  #restorePair(
    ref: MilestoneRef,
    input: Parameters<MilestoneRestoreWriter['restorePair']>[1],
  ): Promise<MilestoneRestoreResult> {
    let committed: MilestoneRestoreResult | undefined, observationError: unknown;
    return this.#run(async () => {
      this.#restoreLive(input);
      const snapshot = this.#read.currentForTask(ref);
      if ((snapshot.kind !== 'empty' && snapshot.kind !== 'value') || snapshot.readonly)
        throw new MilestoneRefused('binding');
      const proof = this.#take(snapshot.expected, 'task', ref);
      await this.#exact(proof);
      const file = this.#file(ref),
        before = await this.#fm(file);
      if (!same(before, input.expected)) throw new MilestoneRefused('changed');
      const context = resolveMilestoneBinding(milestoneNativeWorld(this.#store), ref.baseId);
      if (context.kind !== 'ready' || context.binding.side !== 'task') throw new MilestoneRefused('binding');
      const binding = context.binding,
        projectKey = noteKey(binding.projectField!.prop)!,
        stageKey = noteKey(binding.field.prop)!;
      const targets: MilestoneReadProof[] = [];
      const project = input.target.project,
        stage = input.target.stage;
      if (stage && !project) throw new MilestoneRefused('project');
      if (project) {
        if (project.baseId !== binding.projectsBase) throw new MilestoneRefused('project');
        const list = this.#read.listForProject(project, { includeArchived: true });
        if (list.kind !== 'ready') throw new MilestoneRefused('project');
        const target = this.#take(list.expected, 'project', project);
        await this.#exact(target);
        targets.push(target);
      }
      if (stage) {
        if (stage.baseId !== binding.catalogBase) throw new MilestoneRefused('project');
        const selected = this.#read.describeMilestone(stage);
        if (selected.kind !== 'ready' || !same(selected.value.project, project))
          throw new MilestoneRefused('project');
        const target = this.#take(selected.expected, 'stage', stage);
        await this.#exact(target);
        targets.push(target);
      }
      this.#restoreLive(input);
      await this.#exact(proof);
      for (const target of targets) await this.#exact(target);
      this.#restoreLive(input);
      const values = {
        project: project ? rowLink(project.rowId, this.#store.title(this.#file(project))) : null,
        milestone: stage ? rowLink(stage.rowId, this.#store.title(this.#file(stage))) : null,
      };
      const actualProject = readNativeMilestoneValue(
        this.#store,
        before[projectKey],
        binding.projectsBase,
        file,
      );
      const actualStage = readNativeMilestoneValue(this.#store, before[stageKey], binding.catalogBase, file);
      const matches = (value: ReturnType<typeof readNativeMilestoneValue>, target: MilestoneRef | null) =>
        target ? value.kind === 'value' && same(value.ref, target) : value.kind === 'empty';
      if (matches(actualProject, project) && matches(actualStage, stage))
        return { changed: false, before: structuredClone(before), after: structuredClone(before) };
      let after: Record<string, unknown> | undefined;
      await this.#store.restoreMilestonePair(
        file,
        values,
        before,
        () => {
          this.#restoreLive(input);
          return proof.current() && targets.every((target) => target.current());
        },
        (_, written) => {
          after = structuredClone(written);
          committed = { changed: true, before: structuredClone(before), after: structuredClone(after) };
          try {
            input.observed?.(structuredClone(committed));
          } catch (error) {
            observationError = error;
          }
        },
      );
      if (!after) throw new MilestoneRefused('changed');
      await this.#flushRestore(ref.baseId, file);
      return { changed: true, before: structuredClone(before), after };
    }).then(
      (result) => {
        if (observationError && committed)
          throw new MilestoneRestoreAppliedError(committed, observationError);
        return result;
      },
      (error) => {
        if (committed) throw new MilestoneRestoreAppliedError(committed, error);
        throw error;
      },
    );
  }
  async #restoreArchive(
    ref: MilestoneRef,
    input: Parameters<MilestoneRestoreWriter['restoreArchive']>[1],
  ): Promise<MilestoneRestoreResult> {
    this.#restoreLive(input);
    if (typeof input.archived !== 'boolean') throw new MilestoneRefused('binding');
    const snapshot = this.#read.describeMilestone(ref);
    if (snapshot.kind !== 'ready' || snapshot.readonly) throw new MilestoneRefused('binding');
    let result: MilestoneRestoreResult | undefined, observationError: unknown;
    try {
      await this.#state(ref, input.archived, snapshot.expected, false, undefined, undefined, undefined, {
        ...input,
        capture: (before, after) => {
          result = {
            changed: !same(before, after),
            before: structuredClone(before),
            after: structuredClone(after),
          };
          if (result.changed)
            try {
              input.observed?.(structuredClone(result));
            } catch (error) {
              observationError = error;
            }
        },
      });
    } catch (error) {
      if (result?.changed) throw new MilestoneRestoreAppliedError(result, error);
      throw error;
    }
    if (!result) throw new MilestoneRefused('changed');
    if (observationError) throw new MilestoneRestoreAppliedError(result, observationError);
    return result;
  }
  async #flushRestore(baseId: string, file: TFile): Promise<void> {
    await this.#store.history!.flush();
    await this.#store.history!.logs.flush(baseId);
    this.#store.relations?.fieldsChanged();
    this.#store.relations?.rowWritten(file);
  }
  async #run<T>(action: () => Promise<T>): Promise<T> {
    const job = this.#queue.then(async () => {
      await this.ready();
      this.#live();
      try {
        return await action();
      } catch (error) {
        if (error instanceof Error && error.name === 'BaseLocked') throw new MilestoneRefused('locked');
        if (error instanceof Error && error.name === 'NewerBase') throw new MilestoneRefused('newer');
        if (error instanceof Error && error.name === 'WriteRefused') throw new MilestoneRefused('changed');
        throw error;
      }
    });
    this.#queue = job.catch(() => {});
    return job;
  }
  #take(
    token: MilestoneToken,
    kind: MilestoneReadProof['kind'],
    ref?: MilestoneRef,
    base?: string,
  ): MilestoneReadProof {
    this.#live();
    const proof = this.#proofs.get(token);
    if (
      !proof ||
      proof.kind !== kind ||
      (ref && !same(proof.ref, ref)) ||
      (base && proof.baseId !== base) ||
      !proof.current()
    )
      throw new MilestoneRefused('changed');
    this.#proofs.delete(token);
    return proof;
  }
  async #fm(file: TFile): Promise<Record<string, unknown>> {
    await this.#store.refuseFreshRow(file);
    const text = await this.#store.app.vault.read(file),
      head = getFrontMatterInfo(text);
    const value: unknown = head.exists ? parseYaml(head.frontmatter) : {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new MilestoneRefused('changed');
    return value as Record<string, unknown>;
  }
  #file(ref: MilestoneRef): TFile {
    const file = this.#store.app.vault.getFileByPath(rowPath(ref.baseId, ref.rowId, this.#store.root));
    if (!file || !same(milestoneFileRef(this.#store, file), ref)) throw new MilestoneRefused('missing');
    return file;
  }
  #row(proof: MilestoneReadProof, ref: MilestoneRef) {
    const row = proof.rows.find((row) => same(row.ref, ref));
    if (!row) throw new MilestoneRefused('changed');
    return row;
  }
  async #exact(proof: MilestoneReadProof): Promise<void> {
    if (!proof.current()) throw new MilestoneRefused('changed');
    for (const row of proof.rows)
      if (this.#file(row.ref) !== row.file || !same(await this.#fm(row.file), row.fm))
        throw new MilestoneRefused('changed');
    if (!proof.current()) throw new MilestoneRefused('changed');
  }
  async #copy<T>(
    kind: string,
    label: string,
    paths: readonly string[],
    run: (backup: Backup) => Promise<T>,
  ): Promise<{ value: T; path: string }> {
    const backup = this.#store.backups!.start(kind, label);
    await backup.keep(paths);
    try {
      return { value: await run(backup), path: backup.path! };
    } finally {
      await backup.finish();
    }
  }
  #receipt(
    kind: string,
    path: string,
    ref?: MilestoneRef,
    before?: Record<string, unknown>,
  ): MilestoneWriteReceipt {
    const receipt: MilestoneWriteReceipt = { changed: true, undo: path, ...(ref ? { ref } : {}) };
    return receipt;
  }
  #remember(receipt: MilestoneWriteReceipt, action: Extract<Change, { kind: 'run' }>): MilestoneWriteReceipt {
    this.#undo.set(receipt, action);
    historyOf(this.#store).record(action);
    undoNotice(tm('milestone'), () => this.undo(receipt));
    return receipt;
  }
  async undo(receipt: MilestoneWriteReceipt): Promise<void> {
    this.#live();
    const action = this.#undo.get(receipt);
    if (!action) throw new MilestoneRefused('changed');
    await takeBack([action]);
  }
  #sameOwner(
    stage: MilestoneRef,
    actual: Record<string, unknown>,
    expected: Record<string, unknown>,
  ): boolean {
    const base = this.#store.base(stage.baseId),
      catalog =
        base?.milestoneCatalog &&
        resolveMilestoneCatalog(
          milestoneNativeWorld(this.#store),
          base.milestoneCatalog.projectsBase,
          stage.baseId,
        );
    if (!catalog) return false;
    const file = this.#file(stage),
      key = noteKey(catalog.ownerField.prop)!;
    const a = readNativeMilestoneValue(this.#store, actual[key], catalog.projectsBase, file),
      b = readNativeMilestoneValue(this.#store, expected[key], catalog.projectsBase, file);
    return a.kind === 'value' && b.kind === 'value' && same(a.ref, b.ref);
  }
  #stateEquivalent(stage: MilestoneRef, actual: string | undefined, expected: string | undefined): boolean {
    if (actual === expected) return true;
    if (!actual || !expected) return false;
    const seen = new Set<string>();
    while (!seen.has(actual)) {
      seen.add(actual);
      const previous = this.#stateUndoAliases.get(stableJson([stage, actual]));
      if (!previous) return false;
      if (previous === expected) return true;
      actual = previous;
    }
    return false;
  }
  #rememberUndoFm(ref: MilestoneRef, actual: Record<string, unknown>, target: Record<string, unknown>): void {
    if (!same(actual[EDITED_KEY], target[EDITED_KEY]))
      this.#editUndoAliases.set(stableJson([ref, actual[EDITED_KEY] ?? null]), target[EDITED_KEY] ?? null);
  }
  #undoFm(ref: MilestoneRef, actual: Record<string, unknown>): Record<string, unknown> {
    const out = structuredClone(actual),
      seen = new Set<string>();
    for (;;) {
      const key = stableJson([ref, out[EDITED_KEY] ?? null]);
      if (seen.has(key) || !this.#editUndoAliases.has(key)) break;
      seen.add(key);
      const target = this.#editUndoAliases.get(key);
      if (target === null || target === undefined) delete out[EDITED_KEY];
      else out[EDITED_KEY] = target;
    }
    const marker = readMilestoneMarker(out[MILESTONE_KEY]);
    if (marker?.revision) {
      let revision = marker.revision;
      const seen = new Set<string>();
      while (!seen.has(revision)) {
        seen.add(revision);
        const previous = this.#stateUndoAliases.get(stableJson([ref, revision]));
        if (!previous) break;
        revision = previous;
      }
      out[MILESTONE_KEY] = { ...marker, revision };
    }
    return out;
  }
  #sameCreatedText(ref: MilestoneRef, actual: string, expected: string): boolean {
    const a = getFrontMatterInfo(actual),
      b = getFrontMatterInfo(expected);
    if (actual.slice(a.contentStart) !== expected.slice(b.contentStart)) return false;
    const af: unknown = a.exists ? parseYaml(a.frontmatter) : {},
      bf: unknown = b.exists ? parseYaml(b.frontmatter) : {};
    return (
      !!af &&
      !!bf &&
      typeof af === 'object' &&
      typeof bf === 'object' &&
      !Array.isArray(af) &&
      !Array.isArray(bf) &&
      same(this.#undoFm(ref, af as Record<string, unknown>), this.#undoFm(ref, bf as Record<string, unknown>))
    );
  }
  async #existenceChange(
    ref: MilestoneRef,
    file: TFile,
    startsPresent: boolean,
  ): Promise<Extract<Change, { kind: 'run' }>> {
    const path = rowPath(ref.baseId, ref.rowId, this.#store.root);
    let text = await this.#store.app.vault.read(file);
    let present = startsPresent;
    const put = (wanted: boolean) =>
      this.#run(async () => {
        if (present === wanted) return;
        const vault = this.#store.app.vault;
        this.#store.refuse(ref.baseId, 'row-write');
        if (wanted) {
          const dir = deletedDir(ref.baseId, ref.rowId, this.#store.root);
          const aside = `${dir}/${ref.rowId}.md`;
          if (
            vault.getFileByPath(aside) !== file ||
            vault.getAbstractFileByPath(path) ||
            (await vault.read(file)) !== text
          )
            throw new MilestoneRefused('changed');
          const head = getFrontMatterInfo(text),
            fm: unknown = head.exists ? parseYaml(head.frontmatter) : {};
          if (!fm || typeof fm !== 'object' || Array.isArray(fm)) throw new MilestoneRefused('changed');
          const catalogBase = this.#store.base(ref.baseId);
          const catalog =
            catalogBase?.milestoneCatalog &&
            resolveMilestoneCatalog(
              milestoneNativeWorld(this.#store),
              catalogBase.milestoneCatalog.projectsBase,
              ref.baseId,
            );
          const marker = readMilestoneMarker((fm as Record<string, unknown>)[MILESTONE_KEY]);
          const owner =
            catalog &&
            readNativeMilestoneValue(
              this.#store,
              (fm as Record<string, unknown>)[noteKey(catalog.ownerField.prop)!],
              catalog.projectsBase,
              file,
            );
          if (!catalog || !marker || owner?.kind !== 'value') throw new MilestoneRefused('binding');
          const ownerFile = this.#file(owner.ref),
            ownerBase = this.#store.base(owner.ref.baseId);
          await this.#fm(ownerFile);
          const current = () =>
            !this.#gone &&
            this.#store.base(ref.baseId) === catalogBase &&
            this.#store.base(owner.ref.baseId) === ownerBase &&
            this.#store.fieldById(ref.baseId, catalog.ownerField.id) === catalog.ownerField &&
            vault.getFileByPath(rowPath(owner.ref.baseId, owner.ref.rowId, this.#store.root)) === ownerFile &&
            !this.#store.newer(owner.ref.baseId) &&
            !this.#store.newer(ref.baseId) &&
            !this.#store.refusal(ref.baseId, 'row-write') &&
            vault.getFileByPath(aside) === file &&
            !vault.getAbstractFileByPath(path);
          if ((await vault.read(file)) !== text || !current()) throw new MilestoneRefused('changed');
          await moveMilestoneAside(this.#store, ref.baseId, ref.rowId, file, false, current);
          this.#store.history!.logs.add(ref.baseId, {
            op: 'row.back',
            row: ref.rowId,
            via: 'revert',
            ...(this.#store.author().by ? { by: this.#store.author().by } : {}),
          });
        } else {
          const actual = await vault.read(file);
          if (this.#file(ref) !== file || !this.#sameCreatedText(ref, actual, text))
            throw new MilestoneRefused('changed');
          text = actual;
          const snapshot = this.#read.describeMilestone(ref);
          if (snapshot.kind !== 'ready') throw new MilestoneRefused('changed');
          const proof = this.#take(snapshot.expected, 'stage', ref);
          await this.#exact(proof);
          await this.#store.deleteMilestoneRow(ref.baseId, file, () => !this.#gone && proof.current(), true);
        }
        present = wanted;
        text = await vault.read(file);
        await this.#flush(ref.baseId, wanted ? [file] : []);
      });
    return { kind: 'run', undo: () => put(!startsPresent), redo: () => put(startsPresent) };
  }
  async #flush(baseId: string, files: readonly TFile[] = []): Promise<void> {
    await this.#store.history!.flush();
    await this.#store.history!.logs.flush(baseId);
    this.#store.relations?.fieldsChanged();
    for (const file of files) this.#store.relations?.rowWritten(file);
    // Let the store's own metadata/index notifications settle through the same native read boundary before a
    // caller captures its next UI token. Undo attribution still uses the atomic onWritten postimage above.
    for (const file of files) await this.#fm(file);
  }
  describeBinding(baseId: string) {
    return this.#read.describeBinding(baseId);
  }
  describeMilestone(ref: MilestoneRef) {
    return this.#read.describeMilestone(ref);
  }
  listForProject(ref: MilestoneRef, options?: { includeArchived?: boolean }) {
    return this.#read.listForProject(ref, options);
  }
  currentForTask(ref: MilestoneRef) {
    return this.#read.currentForTask(ref);
  }
  tasksForMilestone(ref: MilestoneRef) {
    return this.#read.tasksForMilestone(ref);
  }
  ensureProperty(baseId: string, options: { label?: string; expected: MilestoneToken }) {
    return this.#run(async () => {
      const proof = this.#take(options.expected, 'binding', undefined, baseId);
      await this.#exact(proof);
      this.#store.refuse(baseId, 'structure-write');
      const context = resolveMilestoneBinding(milestoneNativeWorld(this.#store), baseId);
      if (context.kind === 'held' || context.kind === 'unavailable')
        throw new MilestoneRefused(context.reason);
      if (context.kind === 'ready') return this.#binding(context.binding);
      if (context.kind !== 'eligible') throw new MilestoneRefused('binding');
      const base = this.#store.base(baseId)!;
      const part = context.existingField;
      const fields = milestoneNativeWorld(this.#store).fields(baseId);
      const label = options.label || tm('milestone');
      let prop = part?.prop ?? `note.${safeName(label, 'Milestone')}`;
      if (!part) {
        for (let n = 2; fields.some((field) => field.prop === prop); n++)
          prop = `note.${safeName(label, 'Milestone')} ${n}`;
      }
      const field = part ?? {
        ...milestoneFieldSchema(context.side, {
          id: seededId(0, `MilestoneProperty:${baseId}`),
          prop,
          label,
          catalogBase: context.catalog.catalogBase,
          ownerField: context.catalog.ownerField.id,
        }),
        version: 3,
      };
      if (!part && fields.some((other) => other.id === field.id)) throw new MilestoneRefused('binding');
      await this.#copy(
        'milestone-property',
        tm('milestone'),
        [basePaths(baseId, this.#store.root).json, fieldPath(baseId, field.id, this.#store.root)],
        async (backup) => {
          this.#store.refuse(baseId, 'structure-write');
          if (!part) await this.#store.saveField(baseId, field, backup);
          this.#store.refuse(baseId, 'structure-write');
          await this.#store.saveBase(
            {
              ...base,
              version: 4,
              history: true,
              role: { ...base.role!, fields: { ...base.role!.fields, milestone: field.id } },
            },
            backup,
          );
        },
      );
      const next = resolveMilestoneBinding(milestoneNativeWorld(this.#store), baseId);
      if (next.kind !== 'ready') throw new MilestoneRefused('binding');
      this.#store.relations?.fieldsChanged();
      return this.#binding(next.binding);
    });
  }
  #binding(binding: import('../../core/bases/milestone-model.ts').CoreMilestoneBinding) {
    return {
      baseId: binding.baseId,
      side: binding.side,
      projectsBase: binding.projectsBase,
      catalogBase: binding.catalogBase,
      ownerField: binding.ownerField.id,
      field: structuredClone(binding.field),
    };
  }
  createForProject(
    project: MilestoneRef,
    options: { title: string; due?: string; expected: MilestoneToken },
  ) {
    return this.#run(async () => {
      const proof = this.#take(options.expected, 'project', project);
      await this.#exact(proof);
      this.#store.refuse(project.baseId, 'row-write');
      const projectFile = this.#file(project),
        projectBefore = await this.#fm(projectFile);
      const catalog = resolveMilestoneCatalog(milestoneNativeWorld(this.#store), project.baseId);
      if (!catalog) throw new MilestoneRefused('binding');
      this.#store.refuse(catalog.catalogBase, 'row-write');
      if (catalog.virtual) {
        if (this.#store.app.vault.getAbstractFileByPath(basePaths(catalog.catalogBase, this.#store.root).dir))
          throw new MilestoneRefused('binding');
        if ((this.#store.base(project.baseId)?.version ?? 1) < 4)
          this.#store.refuse(project.baseId, 'structure-write');
        this.#store.refuse(catalog.catalogBase, 'structure-write');
      }
      const id = newId(),
        ref = { baseId: catalog.catalogBase, rowId: id };
      const view = newBase({
        id: catalog.catalogBase,
        name: tm('milestones'),
        created: Date.now(),
        parent: null,
        viewName: t('defaultViewName'),
        untitled: t('untitled'),
      });
      const viewPath = `${basePaths(catalog.catalogBase, this.#store.root).dir}/${view.file.split('/').at(-1)!}`;
      const order = [catalog.ownerField.prop, catalog.dueField?.prop].filter(
        (prop): prop is string => !!prop,
      );
      view.yaml.views = [
        {
          type: 'buba-base',
          name: t('defaultViewName'),
          order: ['title', ...order.map((prop) => noteKey(prop)!)],
        },
      ];
      const revision = await initialMilestoneRevision({
        catalogBase: catalog.catalogBase,
        rowId: id,
        owner: project,
        archived: false,
      });
      const paths = [
        rowPath(ref.baseId, id, this.#store.root),
        ...(catalog.virtual
          ? [
              basePaths(project.baseId, this.#store.root).json,
              basePaths(catalog.catalogBase, this.#store.root).json,
              fieldPath(catalog.catalogBase, catalog.ownerField.id, this.#store.root),
              fieldPath(catalog.catalogBase, catalog.dueField!.id, this.#store.root),
              viewPath,
            ]
          : []),
      ];
      const result = await this.#copy('milestone-create', options.title, paths, async (backup) => {
        if (!same(await this.#fm(projectFile), projectBefore)) throw new MilestoneRefused('changed');
        if (catalog.virtual) {
          this.#store.refuse(project.baseId, 'structure-write');
          this.#store.refuse(catalog.catalogBase, 'structure-write');
          const declared = this.#store.base(catalog.catalogBase);
          if (declared) throw new MilestoneRefused('binding');
          const p = this.#store.base(project.baseId)!;
          await this.#store.saveBase({ ...p, version: 4 }, backup);
          await this.#store.saveBase(
            {
              id: catalog.catalogBase,
              name: view.info.name,
              created: view.info.created,
              page: { order },
              version: 4,
              history: true,
              milestoneCatalog: {
                v: 1,
                projectsBase: project.baseId,
                ownerField: catalog.ownerField.id,
                dueField: catalog.dueField!.id,
              },
            },
            backup,
          );
          await this.#store.saveField(
            catalog.catalogBase,
            { ...catalog.ownerField, label: t('tplProject') },
            backup,
          );
          await this.#store.saveField(
            catalog.catalogBase,
            { ...catalog.dueField!, label: t('tplDue') },
            backup,
          );
          this.#store.refuse(catalog.catalogBase, 'structure-write');
          if (this.#store.app.vault.getAbstractFileByPath(viewPath)) throw new MilestoneRefused('changed');
          madeByBuba(
            this.#store.app,
            await this.#store.app.vault.create(viewPath, stringifyYaml(view.yaml)),
            backup,
          );
        }
        const existing = this.#store
          .rows(catalog.catalogBase)
          .map((file) => rankOf(this.#store.frontmatter(file)[RANK_KEY], file.basename))
          .sort();
        const values: Record<string, unknown> = {
          [MILESTONE_KEY]: { v: 1, revision },
          [noteKey(catalog.ownerField.prop)!]: rowLink(project.rowId, this.#store.title(projectFile)),
          [RANK_KEY]: keyAtEnd(existing.at(-1) ?? null),
        };
        if (options.due) {
          if (!catalog.dueField) throw new MilestoneRefused('binding');
          values[noteKey(catalog.dueField.prop)!] = options.due;
        }
        const file = await this.#store.createMilestoneRow(
          catalog.catalogBase,
          options.title,
          values,
          { id, backup },
          () =>
            !this.#gone &&
            this.#store.app.vault.getFileByPath(projectFile.path) === projectFile &&
            same(this.#store.frontmatter(projectFile), projectBefore),
        );
        const initial: MilestoneState = { archived: false, revision, parents: [] };
        const token = encodeMilestoneState(initial);
        this.#store.history!.logs.add(catalog.catalogBase, {
          op: 'row.set',
          row: id,
          f: MILESTONE_STATE_PART,
          was: token,
          now: token,
          via: this.#store.author().via,
          ...(this.#store.author().by ? { by: this.#store.author().by } : {}),
        });
        await this.#flush(catalog.catalogBase, [file]);
        return file;
      });
      return this.#remember(
        this.#receipt('create', result.path, ref),
        await this.#existenceChange(ref, result.value, true),
      );
    });
  }
  assign(
    task: MilestoneRef,
    stage: MilestoneRef | null,
    options: { expected: MilestoneToken; stageExpected?: MilestoneToken },
  ) {
    return this.#run(async () => {
      const proof = this.#take(options.expected, 'task', task);
      await this.#exact(proof);
      const stageProof = stage ? this.#take(options.stageExpected!, 'stage', stage) : null;
      if (stageProof) await this.#exact(stageProof);
      const context = resolveMilestoneBinding(milestoneNativeWorld(this.#store), task.baseId);
      if (context.kind !== 'ready' || context.binding.side !== 'task') throw new MilestoneRefused('binding');
      const file = this.#file(task),
        before = await this.#fm(file),
        expected = this.#row(proof, task).fm;
      if (!same(before, expected)) throw new MilestoneRefused('changed');
      const value = stage ? rowLink(stage.rowId, this.#store.title(this.#file(stage))) : null,
        key = noteKey(context.binding.field.prop)!;
      if (stage && stage.baseId !== context.binding.catalogBase) throw new MilestoneRefused('project');
      let applied: Record<string, unknown> | undefined;
      const result = await this.#copy('milestone-assignment', 'Milestone', [file.path], async () => {
        await this.#store.writeMilestoneAssignment(
          file,
          key,
          value,
          before,
          () => !this.#gone && proof.current() && (!stageProof || stageProof.current()),
          (_, after) => {
            applied = structuredClone(after);
          },
        );
        await this.#flush(task.baseId, [file]);
      });
      if (!applied) throw new MilestoneRefused('changed');
      let owned = applied;
      const forward = structuredClone(owned);
      const projectKey = noteKey(context.binding.projectField!.prop)!;
      const write = (value: unknown, target: Record<string, unknown>) =>
        this.#run(async () => {
          const current = this.#file(task);
          const actual = await this.#fm(current);
          if (
            current !== file ||
            !same(actual[key], owned[key]) ||
            !same(actual[projectKey], owned[projectKey])
          )
            throw new MilestoneRefused('changed');
          await this.#store.writeMilestoneAssignment(
            current,
            key,
            value,
            actual,
            () => !this.#gone,
            (_, after) => {
              owned = structuredClone(after);
            },
          );
          await this.#flush(task.baseId, [current]);
          this.#rememberUndoFm(task, owned, target);
        });
      return this.#remember(this.#receipt('assignment', result.path, task, before), {
        kind: 'run',
        undo: () => write(before[key], before),
        redo: () => write(value, forward),
      });
    });
  }
  rename(stage: MilestoneRef, title: string, options: { expected: MilestoneToken }) {
    return this.#run(async () => {
      const proof = this.#take(options.expected, 'stage', stage);
      await this.#exact(proof);
      const file = this.#file(stage);
      const before = await this.#fm(file);
      let applied: Record<string, unknown> | undefined;
      const result = await this.#copy('milestone-rename', title, [file.path], async () => {
        await this.#store.setTitle(file, title, {
          guard: (fm) => same(fm, this.#row(proof, stage).fm),
          onWritten: (_, after) => {
            applied = structuredClone(after);
          },
        });
        await this.#flush(stage.baseId, [file]);
      });
      if (!applied) throw new MilestoneRefused('changed');
      let owned = applied;
      const forward = structuredClone(owned);
      const write = (title: string, target: Record<string, unknown>) =>
        this.#run(async () => {
          const actual = await this.#fm(file);
          if (
            this.#file(stage) !== file ||
            !same(actual.title, owned.title) ||
            !this.#sameOwner(stage, actual, owned)
          )
            throw new MilestoneRefused('changed');
          await this.#store.setTitle(file, title, {
            guard: (fm) => same(fm, actual),
            onWritten: (_, after) => {
              owned = structuredClone(after);
            },
          });
          await this.#flush(stage.baseId, [file]);
          this.#rememberUndoFm(stage, owned, target);
        });
      return this.#remember(this.#receipt('rename', result.path, stage), {
        kind: 'run',
        undo: () => write(typeof before.title === 'string' ? before.title : '', before),
        redo: () => write(title, forward),
      });
    });
  }
  archive(stage: MilestoneRef, options: { expected: MilestoneToken }) {
    return this.#state(stage, true, options.expected);
  }
  restore(stage: MilestoneRef, options: { expected: MilestoneToken }) {
    return this.#state(stage, false, options.expected);
  }
  #state(
    stage: MilestoneRef,
    archived: boolean,
    token: MilestoneToken,
    remember = true,
    expected?: Record<string, unknown>,
    equivalentTo?: string,
    capture?: (after: Record<string, unknown>) => void,
    restore?: MilestoneRestoreControl & {
      capture: (before: Record<string, unknown>, after: Record<string, unknown>) => void;
    },
  ): Promise<MilestoneWriteReceipt> {
    return this.#run(async () => {
      if (restore) this.#restoreLive(restore);
      const proof = this.#take(token, 'stage', stage);
      await this.#exact(proof);
      const file = this.#file(stage),
        before = await this.#fm(file),
        marker = readMilestoneMarker(before[MILESTONE_KEY]);
      if (restore && !same(before, restore.expected)) throw new MilestoneRefused('changed');
      const expectedMarker = expected && readMilestoneMarker(expected[MILESTONE_KEY]);
      if (
        expected &&
        (!marker ||
          !expectedMarker ||
          marker.archived !== expectedMarker.archived ||
          !this.#sameOwner(stage, before, expected) ||
          !this.#stateEquivalent(stage, marker.revision, expectedMarker.revision))
      )
        throw new MilestoneRefused('changed');
      const snapshot = this.#read.describeMilestone(stage);
      if (snapshot.kind !== 'ready' || !marker) throw new MilestoneRefused('binding');
      if ((marker.archived === true) === archived) {
        if (restore) {
          this.#restoreLive(restore);
          restore.capture(before, before);
        }
        return { changed: false, ref: stage };
      }
      const previous =
        marker.revision ??
        (await initialMilestoneRevision({
          catalogBase: stage.baseId,
          rowId: stage.rowId,
          owner: snapshot.value.project,
          archived: marker.archived === true,
        }));
      const history = await this.#store.history!.logs.rowLines(stage.baseId, stage.rowId);
      const states = history.flatMap(({ line }) =>
        (line.op === 'row.set' || line.op === 'row.repair') && line.f === MILESTONE_STATE_PART
          ? [
              readMilestoneState(line.op === 'row.set' ? line.was : line.bad),
              readMilestoneState(line.now),
            ].filter((state): state is MilestoneState => state?.revision === previous)
          : [],
      );
      if (states.some((state) => !same(state, states[0]))) throw new MilestoneRefused('changed');
      let old = states[0];
      if (!old) {
        const initial = await initialMilestoneRevision({
          catalogBase: stage.baseId,
          rowId: stage.rowId,
          owner: snapshot.value.project,
          archived: marker.archived === true,
        });
        if (initial !== previous) throw new MilestoneRefused('changed');
        old = { archived: marker.archived === true, revision: previous, parents: [] };
      }
      if (old.archived !== (marker.archived === true)) throw new MilestoneRefused('changed');
      const revision = await milestoneEventRevision({
        catalogBase: stage.baseId,
        rowId: stage.rowId,
        owner: snapshot.value.project,
        archived,
        parents: [previous],
        intent: newId(),
      });
      const next: MilestoneMarker = { v: 1, ...(archived ? { archived: true } : {}), revision };
      let applied: Record<string, unknown> | undefined;
      const author = restore ? { ...this.#store.author(), via: 'revert' as const } : this.#store.author();
      const mutate = async () => {
        await this.#store.writeMilestoneState(
          file,
          next,
          before,
          () => {
            if (restore) this.#restoreLive(restore);
            return !this.#gone && this.#store.rowWritesActive && proof.current();
          },
          (_, after) => {
            applied = structuredClone(after);
            capture?.(applied);
            restore?.capture(before, applied);
          },
          restore ? author : undefined,
        );
        this.#store.history!.logs.add(stage.baseId, {
          op: 'row.set',
          row: stage.rowId,
          f: MILESTONE_STATE_PART,
          was: encodeMilestoneState(old),
          now: encodeMilestoneState(nextMilestoneState(archived, revision, previous)),
          via: restore ? 'revert' : 'ui',
          ...(author.by ? { by: author.by } : {}),
        });
        if (restore) await this.#flushRestore(stage.baseId, file);
        else await this.#flush(stage.baseId, [file]);
      };
      const result = restore
        ? { value: await mutate(), path: '' }
        : await this.#copy('milestone-state', snapshot.value.title, [file.path], mutate);
      if (!remember) {
        if (equivalentTo) this.#stateUndoAliases.set(stableJson([stage, revision]), equivalentTo);
        return { changed: true, ref: stage };
      }
      if (!applied) throw new MilestoneRefused('changed');
      let owned = applied;
      const forward = structuredClone(owned);
      const write = async (value: boolean, equivalent: string, target: Record<string, unknown>) => {
        const snapshot = this.#read.describeMilestone(stage);
        if (snapshot.kind !== 'ready') throw new MilestoneRefused('changed');
        await this.#state(stage, value, snapshot.expected, false, owned, equivalent, (after) => {
          owned = after;
        });
        this.#rememberUndoFm(stage, owned, target);
      };
      return this.#remember(this.#receipt('state', result.path, stage, before), {
        kind: 'run',
        undo: () => write(marker.archived === true, previous, before),
        redo: () => write(archived, revision, forward),
      });
    });
  }
  removeEmpty(stage: MilestoneRef, options: { expected: MilestoneToken }) {
    return this.#run(async () => {
      const proof = this.#take(options.expected, 'stage', stage);
      await this.#exact(proof);
      const members = this.#read.tasksForMilestone(stage);
      if (members.kind !== 'ready') throw new MilestoneRefused('changed');
      if (members.items.length) throw new MilestoneRefused('referenced');
      const file = this.#file(stage);
      const result = await this.#copy('milestone-delete', this.#store.title(file), [file.path], async () => {
        if (!proof.current()) throw new MilestoneRefused('changed');
        await this.#store.deleteMilestoneRow(stage.baseId, file, () => !this.#gone && proof.current(), true);
        await this.#flush(stage.baseId);
      });
      return this.#remember(
        this.#receipt('delete', result.path, stage),
        await this.#existenceChange(stage, file, false),
      );
    });
  }
}
