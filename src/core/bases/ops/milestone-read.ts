// Scoped semantic reads only: original schemas and current protected facts, never labels or a caller's plan.
import { parseBase, type BaseInfo } from '../base.ts';
import { noteKey, parseField, type FieldSchema } from '../fields.ts';
import { MILESTONE_KEY, readMilestoneMarker, sameMilestoneRef, type MilestoneRef } from '../milestone.ts';
import {
  resolveMilestoneBinding,
  resolveMilestoneCatalog,
  readMilestoneValue,
  type CoreMilestoneBinding,
  type CoreMilestoneCatalog,
} from '../milestone-model.ts';
import { rowFormat } from '../row-format.ts';
import { asList } from '../values.ts';
import { exactCanonicalJson } from '../../link/canonical.ts';
import { readMilestoneEvidence } from '../../link/milestone-wire.ts';
import { isWireId } from '../../link/wire-id.ts';
import { findField } from '../../cli/base-values.ts';
import { Seen, seenBase, type RowAt } from './find.ts';
import { refuse } from './errors.ts';
import type { RowsInput } from './types.ts';

export interface MilestoneReadRef extends MilestoneRef {
  title: string;
}
type Collection = { items: MilestoneReadRef[]; total: null };
export type MilestoneReadOut =
  | { v: 1; kind: 'task'; state: 'known'; project: MilestoneReadRef | null; stage: MilestoneReadRef | null }
  | { v: 1; kind: 'task'; state: 'unknown' }
  | { v: 1; kind: 'project'; state: 'partial' | 'unknown'; stages: Collection }
  | {
      v: 1;
      kind: 'stage';
      state: 'partial' | 'unknown';
      tasks: Collection;
      project?: MilestoneReadRef;
      archived?: boolean;
    };
type Kind = MilestoneReadOut['kind'];
type Schema = { base: BaseInfo; fields: FieldSchema[] };
type Value = { known: boolean; value: unknown };
type Result = { out?: MilestoneReadOut; values: Map<string, Value> };
type Stage = { ref: MilestoneReadRef; project: MilestoneReadRef; archived: boolean };
const keyOf = (row: RowAt | MilestoneRef) => JSON.stringify([row.baseId, 'id' in row ? row.id : row.rowId]);
const tagged = (field: FieldSchema) =>
  field.milestone !== undefined ||
  Object.hasOwn(field, 'unreadMilestone') ||
  Object.hasOwn(field.extra ?? {}, 'milestone');
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const opaqueParts = (base: BaseInfo): Record<string, unknown> => {
  const raw = base.unread?.role?.raw;
  return record(raw) && record(raw.fields) ? raw.fields : (base.role?.unread?.fields ?? {});
};
const references = (items: readonly MilestoneReadRef[]): unknown =>
  items.length ? items.map((ref) => ({ id: ref.rowId, title: ref.title })) : null;
const snapshot = <T>(value: T): T | null => {
  const text = exactCanonicalJson(value, 1024 * 1024);
  return text === null ? null : (JSON.parse(text) as T);
};
const supported = (value: unknown, ceiling: number) =>
  value === undefined ||
  (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= ceiling);
const catalogKey = (value: CoreMilestoneCatalog) =>
  JSON.stringify([value.projectsBase, value.catalogBase, value.ownerField.id, value.ownerField.prop]);
const bindingKey = (value: CoreMilestoneBinding) =>
  JSON.stringify([
    catalogKey(value),
    value.baseId,
    value.side,
    value.field.id,
    value.field.prop,
    value.projectField?.id,
    value.projectField?.prop,
  ]);

/** Schema metadata is already scoped by Seen; semantic dependencies get no legacy hidden-id fallback. */
export class MilestoneReading {
  readonly #seen: Seen;
  readonly #schemas = new Map<string, Promise<Schema | null>>();
  readonly #bindings = new Map<string, Promise<CoreMilestoneBinding | null>>();
  readonly #catalogs = new Map<string, Promise<CoreMilestoneCatalog | null>>();
  readonly #stages = new Map<string, Promise<Stage | null>>();
  readonly #reads = new Map<string, Promise<Result | undefined>>();
  readonly #results = new Map<string, Result | undefined>();
  readonly #predicates = new Set<string>();
  readonly #preparedRows = new Map<string, Promise<void>>();

  constructor(seen: Seen) {
    this.#seen = seen;
  }
  get #world() {
    return this.#seen.world;
  }
  get #model() {
    return { bases: () => this.#seen.bases, fields: (id: string) => this.#seen.fields(id) };
  }

  kind(baseId: string): Kind | null {
    const base = this.#seen.base(baseId);
    if (!base) return null;
    if (base.milestoneCatalog || base.unread?.milestoneCatalog) return 'stage';
    const intent =
      this.#seen.fields(baseId).some(tagged) ||
      Object.hasOwn(base.role?.fields ?? {}, 'milestone') ||
      Object.hasOwn(opaqueParts(base), 'milestone');
    if (base.template === 'tasks' && intent) return 'task';
    if (
      base.template === 'projects' &&
      (intent ||
        this.#seen.bases.some(
          (candidate) =>
            candidate.milestoneCatalog?.projectsBase === baseId ||
            (candidate.unread?.milestoneCatalog?.raw as { projectsBase?: unknown } | undefined)
              ?.projectsBase === baseId,
        ))
    )
      return 'project';
    return null;
  }

  semantic(baseId: string, field: FieldSchema | string): boolean {
    const id = typeof field === 'string' ? field : field.id;
    const descriptor =
      typeof field === 'string' ? this.#seen.fields(baseId).find((value) => value.id === field) : field;
    if (descriptor && tagged(descriptor)) return true;
    const kind = this.kind(baseId);
    const base = this.#seen.base(baseId);
    const opaque = base ? opaqueParts(base) : {};
    if (
      kind &&
      Object.hasOwn(opaque, 'milestone') &&
      (opaque.milestone === id ||
        opaque.project === id ||
        descriptor?.type === 'relation' ||
        descriptor?.rawType)
    )
      return true;
    if (kind && base?.role?.fields.milestone === id) return true;
    if (
      kind === 'task' &&
      (base?.role?.fields.project ? base.role.fields.project === id : descriptor?.type === 'relation')
    )
      return true;
    if (
      kind === 'stage' &&
      (base?.milestoneCatalog?.ownerField
        ? base.milestoneCatalog.ownerField === id
        : descriptor?.type === 'relation')
    )
      return true;
    if (descriptor?.type === 'rollup') {
      const relation = this.#seen.fields(baseId).find((value) => value.prop === descriptor.rollup?.relation);
      return relation?.type === 'relation' ? this.semantic(baseId, relation) : false;
    }
    return false;
  }

  fieldScope(baseId: string, field: FieldSchema): { semantic: true; targetVisible: boolean } | undefined {
    return this.semantic(baseId, field)
      ? { semantic: true, targetVisible: !!field.target && this.#seen.sees(field.target) }
      : undefined;
  }

  async #schema(id: string): Promise<Schema | null> {
    if (!this.#seen.sees(id) || !this.#world.milestoneSchema) return null;
    let found = this.#schemas.get(id);
    if (!found) {
      found = (async () => {
        try {
          const original = await this.#world.milestoneSchema!(id);
          const raw = original && snapshot(original);
          if (
            !raw ||
            raw.base.id !== id ||
            !supported(raw.base.version, 4) ||
            (this.#world.kind === 'service' && raw.base.agents !== true)
          )
            return null;
          const base = parseBase(raw.base);
          const fields = raw.fields.map(parseField);
          if (
            !base ||
            base.unread?.version ||
            base.unread?.role ||
            base.role?.unread ||
            fields.some(
              (field) =>
                !field ||
                !isWireId(field.id) ||
                field.rawType ||
                Object.hasOwn(field, 'unreadVersion') ||
                Object.hasOwn(field, 'unreadMilestone') ||
                !supported(field.version, 3),
            )
          )
            return null;
          const valid = fields as FieldSchema[];
          if (new Set(valid.map((field) => field.id)).size !== valid.length) return null;
          // Legacy bases can contain ordinary fields sharing a property. Only an ambiguous semantic
          // dependency makes this milestone snapshot unknown; unrelated fields keep their usual reader.
          const semanticIds = new Set([
            base.role?.fields.milestone,
            ...(base.template === 'tasks' && base.role?.fields.milestone ? [base.role.fields.project] : []),
            base.milestoneCatalog?.ownerField,
          ]);
          const semanticProps = new Set(
            valid.filter((field) => semanticIds.has(field.id) || tagged(field)).map((field) => field.prop),
          );
          const seenProps = new Set<string>();
          for (const field of valid) {
            if (semanticProps.has(field.prop) && seenProps.has(field.prop)) return null;
            seenProps.add(field.prop);
          }
          return { base, fields: valid };
        } catch {
          return null;
        }
      })();
      this.#schemas.set(id, found);
    }
    return found;
  }

  async #overlay(ids: readonly string[]) {
    const parsed = await Promise.all([...new Set(ids)].map((id) => this.#schema(id)));
    if (parsed.some((value) => value === null)) return null;
    const schemas = new Map(parsed.map((value) => [value!.base.id, value!]));
    return {
      bases: () => this.#seen.bases.map((base) => schemas.get(base.id)?.base ?? base),
      fields: (id: string) => schemas.get(id)?.fields ?? this.#seen.fields(id),
    };
  }

  async #binding(base: string): Promise<CoreMilestoneBinding | null> {
    let found = this.#bindings.get(base);
    if (!found) {
      found = (async () => {
        const current = resolveMilestoneBinding(this.#model, base);
        if (current.kind !== 'ready' || current.binding.virtual) return null;
        const before = current.binding;
        const model = await this.#overlay([base, before.projectsBase, before.catalogBase]);
        if (!model) return null;
        const actual = resolveMilestoneBinding(model, base);
        return actual.kind === 'ready' && bindingKey(actual.binding) === bindingKey(before)
          ? actual.binding
          : null;
      })().catch(() => null);
      this.#bindings.set(base, found);
    }
    return found;
  }

  async #catalog(projects: string): Promise<CoreMilestoneCatalog | null> {
    let found = this.#catalogs.get(projects);
    if (!found) {
      found = (async () => {
        const current = resolveMilestoneCatalog(this.#model, projects);
        if (!current || current.virtual) return null;
        const model = await this.#overlay([projects, current.catalogBase]);
        if (!model) return null;
        const actual = resolveMilestoneCatalog(model, projects, current.catalogBase);
        return actual && catalogKey(actual) === catalogKey(current) ? actual : null;
      })().catch(() => null);
      this.#catalogs.set(projects, found);
    }
    return found;
  }

  #row(ref: MilestoneRef): { ref: MilestoneReadRef; fm: Record<string, unknown> } | null {
    const row = this.#seen.row(ref.baseId, ref.rowId);
    if (!row || this.#world.rowFormatHeld?.(ref.baseId, ref.rowId) !== false) return null;
    const fm = snapshot(this.#world.frontmatter(ref.baseId, ref.rowId));
    if (!fm || typeof fm !== 'object' || Array.isArray(fm)) return null;
    const format = rowFormat(fm);
    if (
      format === 'unreadable' ||
      (typeof format === 'number' && format > 4) ||
      (Object.hasOwn(fm, 'buba-id') && fm['buba-id'] !== ref.rowId)
    )
      return null;
    return { ref: { ...ref, title: row.title }, fm };
  }

  async #prepared(ref: MilestoneRef) {
    if (!this.#seen.row(ref.baseId, ref.rowId)) return null;
    const key = keyOf(ref);
    let ready = this.#preparedRows.get(key);
    if (!ready) {
      ready = Promise.resolve(this.#world.prepareMilestoneRow?.(ref.baseId, ref.rowId));
      this.#preparedRows.set(key, ready);
    }
    await ready;
    return this.#row(ref);
  }

  #ref(raw: unknown, target: string, from: RowAt) {
    return readMilestoneValue(raw, target, (path, expected) => {
      const found = this.#world.resolve(path, { baseId: from.baseId, rowId: from.id });
      return found &&
        'rowId' in found &&
        found.baseId === expected &&
        this.#seen.row(found.baseId, found.rowId)
        ? found
        : null;
    });
  }

  async #stage(ref: MilestoneRef): Promise<Stage | null> {
    let found = this.#stages.get(keyOf(ref));
    if (!found) {
      found = (async () => {
        const declared = this.#seen.base(ref.baseId)?.milestoneCatalog;
        const catalog = declared && (await this.#catalog(declared.projectsBase));
        if (!catalog || catalog.catalogBase !== ref.baseId) return null;
        const row = await this.#prepared(ref);
        if (!row) return null;
        const evidence = readMilestoneEvidence(
          this.#world.milestoneEvidence?.(ref.baseId, ref.rowId),
          ref.rowId,
        );
        if (!evidence || evidence.owner.baseId !== catalog.projectsBase) return null;
        const marker = readMilestoneMarker(row.fm[MILESTONE_KEY]);
        if (
          this.#world.kind === 'vault' &&
          (rowFormat(row.fm) !== 4 || !marker || marker.revision !== evidence.revision)
        )
          return null;
        if (
          Object.hasOwn(row.fm, MILESTONE_KEY) &&
          (!marker ||
            marker.revision !== evidence.revision ||
            (marker.archived === true) !== evidence.archived)
        )
          return null;
        const ownerKey = noteKey(catalog.ownerField.prop);
        const owner = ownerKey
          ? this.#ref(row.fm[ownerKey], catalog.projectsBase, {
              baseId: ref.baseId,
              id: ref.rowId,
              title: row.ref.title,
            })
          : { kind: 'invalid' as const };
        if (owner.kind !== 'value' || !sameMilestoneRef(owner.ref, evidence.owner)) return null;
        const project = await this.#prepared(owner.ref);
        if (!project) return null;
        return { ref: row.ref, project: project.ref, archived: evidence.archived };
      })().catch(() => null);
      this.#stages.set(keyOf(ref), found);
    }
    return found;
  }

  #unknown(kind: Kind): MilestoneReadOut {
    return kind === 'task'
      ? { v: 1, kind, state: 'unknown' }
      : kind === 'project'
        ? { v: 1, kind, state: 'unknown', stages: { items: [], total: null } }
        : { v: 1, kind, state: 'unknown', tasks: { items: [], total: null } };
  }

  async #read(row: RowAt, kind: Kind): Promise<Result> {
    const values = new Map<string, Value>();
    for (const field of this.#seen.fields(row.baseId))
      if (this.semantic(row.baseId, field)) values.set(field.id, { known: false, value: null });
    const unknown: Result = { out: this.#unknown(kind), values };
    if (kind === 'task') {
      const binding = await this.#binding(row.baseId);
      const current = await this.#prepared({ baseId: row.baseId, rowId: row.id });
      if (!binding?.projectField || !current) return unknown;
      const projectKey = noteKey(binding.projectField.prop),
        stageKey = noteKey(binding.field.prop);
      if (!projectKey || !stageKey) return unknown;
      const project = this.#ref(current.fm[projectKey], binding.projectsBase, row),
        stage = this.#ref(current.fm[stageKey], binding.catalogBase, row);
      if (
        project.kind === 'invalid' ||
        stage.kind === 'invalid' ||
        (project.kind === 'empty' && stage.kind !== 'empty')
      )
        return unknown;
      const projectRow = project.kind === 'value' ? await this.#prepared(project.ref) : null;
      if (project.kind === 'value' && !projectRow) return unknown;
      const selected = stage.kind === 'value' ? await this.#stage(stage.ref) : null;
      if (
        stage.kind === 'value' &&
        (!selected || !projectRow || !sameMilestoneRef(selected.project, projectRow.ref))
      )
        return unknown;
      const out: MilestoneReadOut = {
        v: 1,
        kind,
        state: 'known',
        project: projectRow?.ref ?? null,
        stage: selected?.ref ?? null,
      };
      values.set(binding.projectField.id, {
        known: true,
        value: references(projectRow ? [projectRow.ref] : []),
      });
      values.set(binding.field.id, { known: true, value: references(selected ? [selected.ref] : []) });
      return { out, values };
    }
    if (kind === 'project') {
      const catalog = await this.#catalog(row.baseId);
      const current = await this.#prepared({ baseId: row.baseId, rowId: row.id });
      if (!catalog || !current) return unknown;
      const items: MilestoneReadRef[] = [];
      for (const candidate of this.#seen.rows(catalog.catalogBase)) {
        const stage = await this.#stage({ baseId: catalog.catalogBase, rowId: candidate.id });
        if (stage && sameMilestoneRef(stage.project, current.ref)) items.push(stage.ref);
      }
      const binding = await this.#binding(row.baseId);
      const unique = [...new Map(items.map((ref) => [keyOf(ref), ref])).values()];
      if (binding?.side === 'project')
        values.set(binding.field.id, { known: false, value: references(unique) });
      return { out: { v: 1, kind, state: 'partial', stages: { items: unique, total: null } }, values };
    }
    const stage = await this.#stage({ baseId: row.baseId, rowId: row.id });
    if (!stage) {
      const declared = this.#seen.base(row.baseId)?.milestoneCatalog;
      const catalog = declared && (await this.#catalog(declared.projectsBase));
      const current = await this.#prepared({ baseId: row.baseId, rowId: row.id });
      if (
        !catalog ||
        !current ||
        Object.hasOwn(current.fm, MILESTONE_KEY) ||
        this.#world.milestoneEvidence?.(row.baseId, row.id) != null
      )
        return unknown;
      // An unmarked mixed document gains no stage assertion. Its ordinary owner is still resolved
      // through the original catalogue and an independently accessible current project row.
      const key = noteKey(catalog.ownerField.prop);
      if (!key) return { values };
      const projects: MilestoneReadRef[] = [];
      for (const link of asList(current.fm[key])) {
        if (typeof link !== 'string') return { values };
        const target = this.#world.resolve(link, { baseId: row.baseId, rowId: row.id });
        if (!target || !('rowId' in target) || target.baseId !== catalog.projectsBase) return { values };
        const project = await this.#prepared(target);
        if (!project) return { values };
        if (!projects.some((value) => sameMilestoneRef(value, project.ref))) projects.push(project.ref);
      }
      values.set(catalog.ownerField.id, { known: true, value: references(projects) });
      return { values };
    }
    const owner = this.#seen.base(row.baseId)?.milestoneCatalog?.ownerField;
    if (owner) values.set(owner, { known: true, value: references([stage.project]) });
    const items: MilestoneReadRef[] = [];
    for (const base of this.#seen.bases)
      if (this.kind(base.id) === 'task') {
        for (const candidate of this.#seen.rows(base.id)) {
          const result = await this.prepareRow({ baseId: base.id, id: candidate.id, title: candidate.title });
          const visible = this.#seen.row(base.id, candidate.id);
          if (
            visible &&
            result?.kind === 'task' &&
            result.state === 'known' &&
            sameMilestoneRef(result.stage, stage.ref)
          )
            items.push({ baseId: base.id, rowId: visible.id, title: visible.title });
        }
      }
    return {
      out: {
        v: 1,
        kind,
        state: 'partial',
        project: stage.project,
        archived: stage.archived,
        tasks: { items: [...new Map(items.map((ref) => [keyOf(ref), ref])).values()], total: null },
      },
      values,
    };
  }

  async prepareRow(row: RowAt): Promise<MilestoneReadOut | undefined> {
    const key = keyOf(row);
    let pending = this.#reads.get(key);
    if (!pending) {
      const kind = this.kind(row.baseId);
      pending = kind
        ? this.#read(row, kind).catch(() => ({
            out: this.#unknown(kind),
            values: new Map(
              this.#seen
                .fields(row.baseId)
                .filter((field) => this.semantic(row.baseId, field))
                .map((field) => [field.id, { known: false, value: null }]),
            ),
          }))
        : Promise.resolve(undefined);
      this.#reads.set(key, pending);
    }
    const result = await pending;
    this.#results.set(key, result);
    return result?.out;
  }

  value(row: RowAt, field: FieldSchema): unknown {
    if (!this.semantic(row.baseId, field)) return undefined;
    const value = this.#results.get(keyOf(row))?.values.get(field.id);
    this.usable(row, field);
    return value?.value ?? null;
  }

  usable(row: RowAt, field: FieldSchema): boolean {
    let source = field;
    if (field.type === 'rollup' && !tagged(field)) {
      const relation = this.#seen.fields(row.baseId).find((value) => value.prop === field.rollup?.relation);
      if (relation?.type === 'relation') source = relation;
    }
    const known = this.#results.get(keyOf(row))?.values.get(source.id)?.known === true;
    if (!known && this.#predicates.has(JSON.stringify([row.baseId, field.id]))) throw refuse('unavailable');
    return known;
  }

  async prepareQuery(query: RowsInput): Promise<void> {
    const bases = query.base ? [seenBase(this.#seen, query.base)] : this.#seen.bases;
    for (const base of bases) {
      const fields = this.#seen.fields(base.id);
      const kind = this.kind(base.id);
      if (!kind && !fields.some(tagged)) continue;
      const predicates = Object.keys(query.where)
        .map((key) => findField(fields, key))
        .filter((field) => this.semantic(base.id, field));
      if (query.project !== undefined && kind === 'task' && !base.role?.fields.project)
        throw refuse('unavailable');
      if (query.project !== undefined && base.role?.fields.project) {
        const field = fields.find((candidate) => candidate.id === base.role!.fields.project);
        if (field && this.semantic(base.id, field)) predicates.push(field);
      }
      if (!predicates.length && !query.text) continue;
      if (predicates.length && kind === 'project') throw refuse('unavailable');
      for (const field of predicates) this.#predicates.add(JSON.stringify([base.id, field.id]));
      // A closed semantic dependency is unavailable even when there are no visible rows to test.
      if (predicates.length) {
        const context =
          this.kind(base.id) === 'stage'
            ? base.milestoneCatalog && (await this.#catalog(base.milestoneCatalog.projectsBase))
            : await this.#binding(base.id);
        if (!context) throw refuse('unavailable');
      }
      for (const row of this.#seen.rows(base.id)) {
        const at = { baseId: base.id, id: row.id, title: row.title };
        await this.prepareRow(at);
        for (const field of predicates) this.value(at, field);
      }
    }
  }
}
