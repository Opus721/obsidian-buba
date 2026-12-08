// Native milestone reads share the store's accessible root and its relation index. Viewing never materializes data.
import { TFile, type EventRef } from 'obsidian';
import type { BasesStore } from './store.ts';
import { noteKey } from '../../core/bases/fields.ts';
import { BASES_DIR, locateIn, rowPath } from '../../core/bases/paths.ts';
import { isId } from '../../core/bases/ids.ts';
import { titleOf } from '../../core/bases/row.ts';
import { rankOf, RANK_KEY } from '../../core/bases/rank.ts';
import { rowIsDone } from '../../core/bases/rollup.ts';
import { readDate } from '../../core/bases/date-value.ts';
import { ROWS_FORMAT, rowFormat } from '../../core/bases/row-format.ts';
import {
  MILESTONE_KEY,
  MILESTONE_ROW_FORMAT,
  readMilestoneMarker,
  sameMilestoneRef,
  type MilestoneRef,
} from '../../core/bases/milestone.ts';
import {
  resolveMilestoneBinding,
  resolveMilestoneCatalog,
  readMilestoneValue,
  type CoreMilestoneCatalog,
  type CoreMilestoneBinding,
  type MilestoneContext,
} from '../../core/bases/milestone-model.ts';
import type {
  MilestoneBinding,
  MilestoneEligibility,
  MilestoneItem,
  MilestoneListSnapshot,
  MilestoneTaskSnapshot,
  MilestoneTasksSnapshot,
  MilestoneStageSnapshot,
  MilestoneToken,
  MilestoneReason,
  MilestoneTaskItem,
} from './milestone-contract.ts';

export interface MilestoneReadRow {
  ref: MilestoneRef;
  file: TFile;
  fm: Record<string, unknown>;
  version: number;
}
export interface MilestoneReadProof {
  kind: 'binding' | 'project' | 'task' | 'stage' | 'tasks';
  baseId?: string;
  ref?: MilestoneRef;
  rows: readonly MilestoneReadRow[];
  current: () => boolean;
}
type Stage = {
  row: MilestoneReadRow;
  project: MilestoneReadRow;
  catalog: CoreMilestoneCatalog;
  archived: boolean;
};
type Members = {
  items: MilestoneTaskItem[];
  counts: { total: number; done: number };
  rows: MilestoneReadRow[];
};
type Held = { kind: 'held'; readonly: true; reason: MilestoneReason };
const held = (reason: MilestoneReason): Held => ({ kind: 'held', readonly: true, reason });
const keyOf = (ref: MilestoneRef) => JSON.stringify([ref.baseId, ref.rowId]);
const print = (value: unknown) => JSON.stringify(value);
const bindingOf = (value: CoreMilestoneBinding): MilestoneBinding => ({
  baseId: value.baseId,
  side: value.side,
  projectsBase: value.projectsBase,
  catalogBase: value.catalogBase,
  ownerField: value.ownerField.id,
  field: structuredClone(value.field),
});

/** One instance belongs to the owning Milestones service. Call dispose when that service is revoked. */
export class MilestoneRead {
  readonly #store: BasesStore;
  readonly #issueToken: (proof: MilestoneReadProof) => MilestoneToken;
  readonly #writesReady: () => boolean;
  readonly #off: (() => void)[] = [];
  readonly #events: EventRef[] = [];
  readonly #rows = new Map<string, { row: MilestoneReadRow; version: number; tick: number }>();
  readonly #ticks = new Map<string, number>();
  readonly #contexts = new Map<string, MilestoneContext>();
  readonly #futureRows = new Set<string>();
  readonly #members = new Map<string, { epoch: number; value: Members | Held }>();
  #epoch = 0;
  #schemaEpoch = 0;
  #shape = '';
  #gone = false;

  constructor(
    store: BasesStore,
    issueToken: (proof: MilestoneReadProof) => MilestoneToken,
    writesReady: () => boolean,
  ) {
    this.#store = store;
    this.#issueToken = issueToken;
    this.#writesReady = writesReady;
    const app = store.app;
    const touch = (file: { path: string }, old?: string) => {
      let relevant = false;
      for (const path of old ? [old, file.path] : [file.path]) {
        const at = locateIn(store.root ?? BASES_DIR, path);
        if (!at) continue;
        relevant = true;
        if (at.kind === 'row') {
          this.#ticks.set(path, (this.#ticks.get(path) ?? 0) + 1);
          this.#rows.delete(path);
        } else if (at.kind === 'json' || at.kind === 'schema' || at.kind === 'dir') {
          this.#contexts.clear();
          this.#schemaEpoch++;
          this.#shape = '';
        }
      }
      if (relevant) {
        this.#epoch++;
        this.#members.clear();
      }
    };
    this.#events.push(
      app.vault.on('create', touch),
      app.vault.on('modify', touch),
      app.vault.on('delete', touch),
      app.vault.on('rename', touch),
    );
    this.#off.push(
      store.onChange(() => {
        this.#contexts.clear();
        this.#schemaEpoch++;
        this.#shape = '';
        this.#epoch++;
        this.#members.clear();
      }),
      store.onRowWrite((file) => touch(file)),
      store.onGone((path) => touch({ path })),
    );
    const changed = app.metadataCache.on('changed', (file) => touch(file));
    this.#off.push(() => app.metadataCache.offref(changed));
  }

  dispose(): void {
    this.#gone = true;
    for (const off of this.#off.splice(0)) off();
    for (const event of this.#events.splice(0)) this.#store.app.vault.offref(event);
    this.#rows.clear();
    this.#members.clear();
    this.#contexts.clear();
  }

  #schemaPrint(): string {
    return print(this.#store.bases().map((base) => [base, this.#store.fields(base.id)]));
  }
  #schema(): string {
    return (this.#shape ||= this.#schemaPrint());
  }
  #baseReason(baseId: string): MilestoneReason | null {
    if (this.#gone || !this.#store.base(baseId)) return 'access';
    const base = this.#store.base(baseId)!;
    if (base.migrating) return 'changed';
    if (this.#futureRows.has(baseId) || this.#store.newer(baseId)) return 'newer';
    return null;
  }
  #context(baseId: string): MilestoneContext {
    const reason = this.#baseReason(baseId);
    if (reason)
      return {
        kind: 'held',
        reason: reason === 'changed' ? 'binding' : reason === 'access' ? 'access' : 'newer',
      };
    let context = this.#contexts.get(baseId);
    if (!context) {
      context = resolveMilestoneBinding(this.#store, baseId);
      this.#contexts.set(baseId, context);
    }
    if (context.kind === 'ready' || context.kind === 'eligible') {
      const catalog = context.kind === 'ready' ? context.binding : context.catalog;
      const reason =
        this.#baseReason(catalog.projectsBase) ??
        (!catalog.virtual ? this.#baseReason(catalog.catalogBase) : null);
      if (reason)
        return {
          kind: 'held',
          reason: reason === 'access' ? 'access' : reason === 'newer' ? 'newer' : 'binding',
        };
    }
    return context;
  }
  #readonly(baseId: string, structure = false): boolean {
    return (
      this.#gone ||
      !this.#writesReady() ||
      !!this.#store.refusal(baseId, structure ? 'structure-write' : 'row-write')
    );
  }
  #row(ref: MilestoneRef): MilestoneReadRow | null {
    if (this.#baseReason(ref.baseId)) return null;
    const file = this.#store.app.vault.getFileByPath(rowPath(ref.baseId, ref.rowId, this.#store.root));
    return file ? this.#file(file) : null;
  }
  #file(file: TFile): MilestoneReadRow | null {
    const at = locateIn(this.#store.root ?? BASES_DIR, file.path);
    if (
      at?.kind !== 'row' ||
      !at.rowId ||
      this.#baseReason(at.baseId) ||
      this.#store.app.vault.getFileByPath(file.path) !== file
    )
      return null;
    if (!this.#store.app.metadataCache.getFileCache(file) && !this.#store.overlaid(file.path)) return null;
    const version = this.#store.rowVersion(file.path),
      tick = this.#ticks.get(file.path) ?? 0;
    const hit = this.#rows.get(file.path);
    if (hit && hit.row.file === file && Object.is(hit.version, version) && hit.tick === tick) return hit.row;
    const fm = structuredClone(this.#store.frontmatter(file));
    const format = rowFormat(fm);
    if (format === 'unreadable' || (typeof format === 'number' && format > ROWS_FORMAT)) {
      if (!this.#futureRows.has(at.baseId)) {
        this.#futureRows.add(at.baseId);
        this.#epoch++;
        this.#members.clear();
      }
      return null;
    }
    const row = { ref: { baseId: at.baseId, rowId: at.rowId }, file, fm, version };
    this.#rows.set(file.path, { row, version, tick });
    return row;
  }
  #resolve(path: string, target: string, source: TFile): MilestoneRef | null {
    if (this.#baseReason(target)) return null;
    const file = isId(path)
      ? this.#store.app.vault.getFileByPath(rowPath(target, path, this.#store.root))
      : this.#store.app.metadataCache.getFirstLinkpathDest(path, source.path);
    if (!file) return null;
    const at = locateIn(this.#store.root ?? BASES_DIR, file.path);
    return at?.kind === 'row' && at.baseId === target && at.rowId && this.#file(file)
      ? { baseId: target, rowId: at.rowId }
      : null;
  }
  #value(raw: unknown, target: string, source: TFile) {
    return readMilestoneValue(raw, target, (path, base) => this.#resolve(path, base, source));
  }
  #token(
    kind: MilestoneReadProof['kind'],
    rows: readonly MilestoneReadRow[],
    ref?: MilestoneRef,
    baseId?: string,
  ): MilestoneToken {
    const schema = this.#schema(),
      schemaEpoch = this.#schemaEpoch,
      epoch = this.#epoch;
    const snapshots = rows.map((row) => ({ ...row, ref: { ...row.ref }, fm: structuredClone(row.fm) }));
    return this.#issueToken({
      kind,
      rows: snapshots,
      ...(ref ? { ref: { ...ref } } : {}),
      ...(baseId ? { baseId } : {}),
      current: () =>
        !this.#gone &&
        schemaEpoch === this.#schemaEpoch &&
        (!baseId || ['ready', 'eligible'].includes(this.#context(baseId).kind)) &&
        ((kind !== 'project' && kind !== 'tasks') || epoch === this.#epoch) &&
        schema === this.#schemaPrint() &&
        snapshots.every((row) => {
          const actual = this.#row(row.ref);
          return (
            actual?.file === row.file &&
            Object.is(actual.version, row.version) &&
            print(this.#store.frontmatter(row.file)) === print(row.fm)
          );
        }),
    });
  }
  #title(row: MilestoneReadRow): string {
    return titleOf(row.fm, isId(row.ref.rowId) ? '' : row.file.basename);
  }
  #sort(rows: MilestoneReadRow[]): MilestoneReadRow[] {
    return rows.sort((a, b) => {
      const left = rankOf(a.fm[RANK_KEY], a.ref.rowId),
        right = rankOf(b.fm[RANK_KEY], b.ref.rowId);
      return left < right ? -1 : left > right ? 1 : keyOf(a.ref).localeCompare(keyOf(b.ref));
    });
  }
  #stage(ref: MilestoneRef): Stage | Held | { kind: 'none' } {
    const base = this.#store.base(ref.baseId);
    // A similarly named legacy property on an ordinary project/task note is not a stage declaration.
    if (!this.#gone && base && !base.milestoneCatalog && !base.unread?.milestoneCatalog)
      return { kind: 'none' };
    const reason = this.#baseReason(ref.baseId);
    if (reason) return held(reason);
    const row = this.#row(ref);
    if (!row) return held(this.#baseReason(ref.baseId) ?? 'missing');
    if (!Object.hasOwn(row.fm, MILESTONE_KEY)) return { kind: 'none' };
    const marker = readMilestoneMarker(row.fm[MILESTONE_KEY]);
    const format = rowFormat(row.fm);
    const protectedRow = typeof format === 'number' && format >= MILESTONE_ROW_FORMAT;
    if (
      !marker &&
      !protectedRow &&
      (row.fm[MILESTONE_KEY] === null || typeof row.fm[MILESTONE_KEY] !== 'object')
    )
      return { kind: 'none' };
    if (!marker || !protectedRow) return held('binding');
    const declared = base!.milestoneCatalog;
    if (!declared) return held('binding');
    const catalog = resolveMilestoneCatalog(this.#store, declared.projectsBase, ref.baseId);
    if (!catalog || catalog.virtual || this.#baseReason(catalog.projectsBase)) return held('binding');
    const owner = this.#value(row.fm[noteKey(catalog.ownerField.prop)!], catalog.projectsBase, row.file);
    const project = owner.kind === 'value' ? this.#row(owner.ref) : null;
    if (!project) return held('project');
    return { row, project, catalog, archived: marker.archived === true };
  }
  #membership(stage: Stage): Members | Held {
    const key = keyOf(stage.row.ref);
    const hit = this.#members.get(key);
    if (hit?.epoch === this.#epoch) return hit.value;
    const relations = this.#store.relations;
    if (!relations?.built) return held('changed');
    const rows: MilestoneReadRow[] = [];
    const seen = new Set<string>();
    for (const base of this.#store.bases()) {
      const fields = this.#store.fields(base.id);
      const semantics = fields.filter(
        (field) =>
          field.milestone?.side === 'task' ||
          (base.template === 'tasks' &&
            (Object.hasOwn(field, 'unreadMilestone') || base.role?.fields.milestone === field.id)),
      );
      const taskEvidence =
        semantics.length > 0 ||
        (base.template === 'tasks' &&
          (Object.hasOwn(base.role?.fields ?? {}, 'milestone') ||
            Object.hasOwn(base.role?.unread?.fields ?? {}, 'milestone')));
      const projectField = fields.find((field) => field.id === base.role?.fields.project);
      const unknownProject =
        !projectField?.target || projectField.type !== 'relation' || !!projectField.reverseOf;
      // A lost/retargeted assignment schema cannot make an already related team silently disappear.
      const relevant =
        taskEvidence &&
        (semantics.some((field) => field.target === stage.catalog.catalogBase) ||
          unknownProject ||
          projectField.target === stage.catalog.projectsBase);
      if (!relevant) continue;
      const context = this.#context(base.id);
      if (context.kind !== 'ready' || context.binding.side !== 'task') return held('binding');
      const binding = context.binding;
      if (
        binding.catalogBase !== stage.catalog.catalogBase ||
        binding.projectsBase !== stage.catalog.projectsBase
      )
        continue;
      for (const path of relations.index.reverse(stage.row.file.path, base.id, binding.field.prop)) {
        const file = this.#store.app.vault.getFileByPath(path),
          row = file ? this.#file(file) : null;
        if (!row) return held('changed');
        if (rowFormat(row.fm) !== MILESTONE_ROW_FORMAT) return held('assignment');
        const assigned = this.#value(row.fm[noteKey(binding.field.prop)!], binding.catalogBase, row.file);
        const project = this.#value(
          row.fm[noteKey(binding.projectField!.prop)!],
          binding.projectsBase,
          row.file,
        );
        if (
          assigned.kind !== 'value' ||
          !sameMilestoneRef(assigned.ref, stage.row.ref) ||
          project.kind !== 'value' ||
          !sameMilestoneRef(project.ref, stage.project.ref)
        )
          return held('assignment');
        if (!seen.has(keyOf(row.ref))) {
          seen.add(keyOf(row.ref));
          rows.push(row);
        }
      }
    }
    const items = this.#sort(rows).map((row) => {
      const base = this.#store.base(row.ref.baseId)!;
      const status =
        this.#store
          .fields(base.id)
          .find(
            (field) => field.id === base.role?.fields.status && field.type === 'status' && !field.archived,
          ) ?? null;
      return {
        ref: { ...row.ref },
        file: row.file,
        title: this.#title(row),
        done: rowIsDone(status, row.fm),
      };
    });
    const value = {
      rows,
      items,
      counts: { total: items.length, done: items.filter((item) => item.done).length },
    };
    this.#members.set(key, { epoch: this.#epoch, value });
    return value;
  }
  #item(stage: Stage, members: Members): MilestoneItem {
    const dueField = stage.catalog.dueField;
    const due = dueField ? stage.row.fm[noteKey(dueField.prop)!] : undefined;
    return {
      ref: { ...stage.row.ref },
      project: { ...stage.project.ref },
      file: stage.row.file,
      title: this.#title(stage.row),
      archived: stage.archived,
      ...(dueField ? { dueField: structuredClone(dueField) } : {}),
      ...(typeof due === 'string' && readDate(due) ? { due } : {}),
      counts: { ...members.counts },
      expected: this.#token('stage', [stage.row, stage.project], stage.row.ref),
    };
  }

  describeBinding(baseId: string): MilestoneEligibility {
    const context = this.#context(baseId);
    if (context.kind !== 'ready' && context.kind !== 'eligible') return { ...context, readonly: true };
    const readonly = this.#readonly(baseId, true);
    const expected = this.#token('binding', [], undefined, baseId);
    return context.kind === 'eligible'
      ? { kind: 'eligible', readonly, expected, projectsBase: context.catalog.projectsBase }
      : { kind: 'ready', readonly, expected, binding: bindingOf(context.binding) };
  }
  describeMilestone(ref: MilestoneRef): MilestoneStageSnapshot {
    const stage = this.#stage(ref);
    if ('kind' in stage) return stage;
    const members = this.#membership(stage);
    if ('kind' in members) return members;
    const value = this.#item(stage, members);
    return {
      kind: 'ready',
      value,
      binding: {
        projectsBase: stage.catalog.projectsBase,
        catalogBase: stage.catalog.catalogBase,
        ownerField: stage.catalog.ownerField.id,
        ...(stage.catalog.dueField ? { dueField: stage.catalog.dueField.id } : {}),
      },
      readonly: this.#readonly(ref.baseId),
      expected: value.expected,
    };
  }
  listForProject(ref: MilestoneRef, options: { includeArchived?: boolean } = {}): MilestoneListSnapshot {
    const context = this.#context(ref.baseId);
    let binding: CoreMilestoneBinding | undefined;
    if (context.kind === 'ready' && context.binding.side === 'project') binding = context.binding;
    else if (context.kind === 'eligible' && context.side === 'project') {
      // A task team can connect the property without changing the project's local layout/schema.
      for (const base of this.#store.bases()) {
        const candidate = this.#context(base.id);
        if (
          candidate.kind === 'ready' &&
          candidate.binding.side === 'task' &&
          candidate.binding.projectsBase === ref.baseId
        ) {
          binding = candidate.binding;
          break;
        }
      }
    }
    if (!binding) return held('binding');
    const project = this.#row(ref);
    if (!project) return held('project');
    if (binding.virtual)
      return {
        kind: 'ready',
        project: { ...ref },
        binding: bindingOf(binding),
        items: [],
        readonly: this.#readonly(ref.baseId),
        expected: this.#token('project', [project], ref),
      };
    if (!this.#store.relations?.built) return held('changed');
    const stages: Stage[] = [];
    for (const path of this.#store.relations.index.reverse(
      project.file.path,
      binding.catalogBase,
      binding.ownerField.prop,
    )) {
      const file = this.#store.app.vault.getFileByPath(path),
        row = file ? this.#file(file) : null;
      if (!row) return held('changed');
      const stage = this.#stage(row.ref);
      if ('kind' in stage) {
        if (stage.kind === 'held') return stage;
        continue;
      }
      if (!sameMilestoneRef(stage.project.ref, ref)) return held('project');
      if (options.includeArchived || !stage.archived) stages.push(stage);
    }
    const items: MilestoneItem[] = [];
    const byPath = new Map(stages.map((stage) => [stage.row.file.path, stage]));
    for (const row of this.#sort(stages.map((stage) => stage.row))) {
      const stage = byPath.get(row.file.path)!,
        members = this.#membership(stage);
      if ('kind' in members) return members;
      items.push(this.#item(stage, members));
    }
    return {
      kind: 'ready',
      project: { ...ref },
      binding: bindingOf(binding),
      items,
      readonly: this.#readonly(ref.baseId) || this.#readonly(binding.catalogBase),
      expected: this.#token('project', [project, ...stages.map((stage) => stage.row)], ref),
    };
  }
  currentForTask(ref: MilestoneRef): MilestoneTaskSnapshot {
    const context = this.#context(ref.baseId);
    if (context.kind !== 'ready' || context.binding.side !== 'task')
      return {
        ...held(context.kind === 'held' || context.kind === 'unavailable' ? context.reason : 'binding'),
        project: null,
        binding: null,
      };
    const binding = context.binding,
      publicBinding = bindingOf(binding),
      row = this.#row(ref);
    if (!row) return { ...held('missing'), project: null, binding: publicBinding };
    const project = this.#value(row.fm[noteKey(binding.projectField!.prop)!], binding.projectsBase, row.file);
    const assignment = this.#value(row.fm[noteKey(binding.field.prop)!], binding.catalogBase, row.file);
    const actualProject = project.kind === 'value' ? project.ref : null;
    if (project.kind === 'invalid' || assignment.kind === 'invalid')
      return { ...held('assignment'), project: actualProject, binding: publicBinding };
    const readonly = this.#readonly(ref.baseId);
    const expected = this.#token('task', [row, ...(actualProject ? [this.#row(actualProject)!] : [])], ref);
    if (assignment.kind === 'empty')
      return { kind: 'empty', project: actualProject, binding: publicBinding, readonly, expected };
    if (rowFormat(row.fm) !== MILESTONE_ROW_FORMAT)
      return { ...held('assignment'), project: actualProject, binding: publicBinding };
    const stage = this.#stage(assignment.ref);
    if ('kind' in stage || !actualProject || !sameMilestoneRef(stage.project.ref, actualProject))
      return { ...held('assignment'), project: actualProject, binding: publicBinding };
    const members = this.#membership(stage);
    if ('kind' in members) return { ...members, project: actualProject, binding: publicBinding };
    return {
      kind: 'value',
      project: actualProject,
      binding: publicBinding,
      value: this.#item(stage, members),
      readonly,
      expected,
    };
  }
  tasksForMilestone(ref: MilestoneRef): MilestoneTasksSnapshot {
    const stage = this.#stage(ref);
    if ('kind' in stage) return stage.kind === 'none' ? held('binding') : stage;
    const members = this.#membership(stage);
    if ('kind' in members) return members;
    return {
      kind: 'ready',
      items: members.items.map((item) => ({ ...item, ref: { ...item.ref } })),
      counts: { ...members.counts },
      readonly: this.#readonly(ref.baseId),
      expected: this.#token('tasks', [stage.row, stage.project, ...members.rows], ref),
    };
  }
}
