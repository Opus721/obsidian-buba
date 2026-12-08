// Semantic enrichment of an already validated generic plan. No discovery by labels, hidden scans or writes.
import { parseBase, type BaseInfo } from '../base.ts';
import { noteKey, parseField, type FieldSchema } from '../fields.ts';
import { baseRefusal } from '../access.ts';
import {
  MILESTONE_KEY,
  readMilestoneMarker,
  readMilestoneCatalog,
  readMilestoneField,
  sameMilestoneRef,
  type MilestoneRef,
} from '../milestone.ts';
import {
  resolveMilestoneBinding,
  readMilestoneValue,
  type CoreMilestoneBinding,
} from '../milestone-model.ts';
import { exactCanonicalJson, stableJson } from '../../link/canonical.ts';
import {
  readMilestoneEvidence,
  readMilestoneSource,
  MILESTONE_STEPS_MAX,
  type MilestoneSource,
  type MilestoneOpV2,
  type MilestoneRowEvidence,
  type MilestonePair,
} from '../../link/milestone-wire.ts';
import { isWireId } from '../../link/wire-id.ts';
import { Seen } from './find.ts';
import { mayWrite } from './access.ts';
import { OP_BYTES_MAX, planValue, type OpsPlan, type SetStep } from './plan.ts';
import { isLogValue } from '../log/value.ts';
import { rowFormat } from '../row-format.ts';
import type { OpsWorld } from './world.ts';

type RawSchema = { base: Record<string, unknown>; fields: Record<string, unknown>[] };
export interface MilestoneCurrentFacts {
  projects: RawSchema & { rows: { id: string; fm: Record<string, unknown>; formatHeld: boolean | null }[] };
  catalog: RawSchema;
  stages: {
    id: string;
    fm: Record<string, unknown>;
    evidence: MilestoneRowEvidence;
    formatHeld: boolean | null;
  }[];
}
export type MilestonePlanResult =
  | { kind: 'ordinary' }
  | { kind: 'milestone'; source: MilestoneSource; steps: SetStep[] }
  | { kind: 'held'; reason: string };
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const held = (): MilestonePlanResult => ({ kind: 'held', reason: 'milestone-unavailable' });
const same = (left: MilestoneRef | null, right: MilestoneRef | null) =>
  (left === null && right === null) || sameMilestoneRef(left, right);
const clone = <T>(value: T): T => structuredClone(value);
const fail = (): never => {
  throw new Error('milestone-unavailable');
};
const supportedRow = (fm: Record<string, unknown>, id?: string) => {
  const format = rowFormat(fm);
  return (
    format !== 'unreadable' &&
    (format === null || format <= 4) &&
    (id === undefined || !Object.hasOwn(fm, 'buba-id') || fm['buba-id'] === id)
  );
};

function snapshot<T>(value: T): T {
  const text = exactCanonicalJson(value, 1024 * 1024);
  if (text === null) return fail();
  return JSON.parse(text) as T;
}
function bindingOf(seen: Seen, base: string): CoreMilestoneBinding {
  const context = resolveMilestoneBinding({ bases: () => seen.bases, fields: (id) => seen.fields(id) }, base);
  if (
    context.kind !== 'ready' ||
    context.binding.side !== 'task' ||
    context.binding.virtual ||
    !context.binding.projectField
  )
    return fail();
  return clone(context.binding);
}
function refOf(
  world: OpsWorld,
  seen: Seen,
  raw: unknown,
  target: string,
  from: { baseId: string; rowId: string },
): MilestoneRef | null {
  const value = readMilestoneValue(raw, target, (path, expected) => {
    const found = world.resolve(path, from);
    return found && 'rowId' in found && found.baseId === expected && seen.row(found.baseId, found.rowId)
      ? { baseId: found.baseId, rowId: found.rowId }
      : null;
  });
  if (value.kind === 'invalid') return fail();
  return value.kind === 'value' ? value.ref : null;
}
function rawKnown(raw: RawSchema, id: string): { base: BaseInfo; fields: FieldSchema[] } {
  if (!object(raw.base) || raw.base.id !== id || !Array.isArray(raw.fields) || !raw.fields.every(object))
    return fail();
  const base = parseBase(raw.base),
    fields = raw.fields.map(parseField);
  if (
    !base ||
    base.unread?.version ||
    (base.version !== undefined && base.version > 4) ||
    base.role?.unread ||
    base.unread?.role ||
    fields.some(
      (field) =>
        !field ||
        field.rawType ||
        Object.hasOwn(field, 'unreadVersion') ||
        Object.hasOwn(field, 'unreadMilestone') ||
        (field.version !== undefined && field.version > 3),
    )
  )
    return fail();
  const known = fields.filter((field): field is FieldSchema => !!field);
  if (new Set(known.map((field) => field.id)).size !== known.length) return fail();
  if (
    Object.hasOwn(raw.base, 'milestoneCatalog') &&
    (!readMilestoneCatalog(raw.base.milestoneCatalog) || (base.version ?? 1) < 4)
  )
    return fail();
  if (Object.hasOwn(base.role?.fields ?? {}, 'milestone') && (base.version ?? 1) < 4) return fail();
  for (const field of known)
    if (field.milestone && ((field.version ?? 1) < 3 || !readMilestoneField(field.milestone))) return fail();
  return { base, fields: known };
}
function sameBinding(a: CoreMilestoneBinding, b: CoreMilestoneBinding): boolean {
  return (
    a.baseId === b.baseId &&
    a.projectsBase === b.projectsBase &&
    a.catalogBase === b.catalogBase &&
    a.ownerField.id === b.ownerField.id &&
    a.field.id === b.field.id &&
    a.projectField?.id === b.projectField?.id &&
    a.field.prop === b.field.prop &&
    a.projectField?.prop === b.projectField?.prop &&
    a.ownerField.prop === b.ownerField.prop
  );
}

async function schemasOf(world: OpsWorld, seen: Seen, binding: CoreMilestoneBinding): Promise<RawSchema[]> {
  const ids = [binding.baseId, binding.projectsBase, binding.catalogBase];
  if (ids.some((id) => !seen.sees(id)) || !world.milestoneSchema) return fail();
  const reads = new Map(
    [...new Set(ids)].map((id) => [
      id,
      Promise.resolve(world.milestoneSchema!(id)).then((raw) => {
        if (!raw) return fail();
        return snapshot(raw);
      }),
    ]),
  );
  const schemas = await Promise.all(ids.map((id) => reads.get(id)!));
  if (world.kind === 'service' && schemas.some((schema) => schema.base.agents !== true)) return fail();
  const parsed = schemas.map((raw, index) => rawKnown(raw, ids[index]!));
  const byId = new Map(parsed.map((schema) => [schema.base.id, schema]));
  const rawWorld = {
    bases: () => seen.bases.map((base) => byId.get(base.id)?.base ?? base),
    fields: (id: string) => byId.get(id)?.fields ?? seen.fields(id),
  };
  const context = resolveMilestoneBinding(rawWorld, binding.baseId);
  if (
    context.kind !== 'ready' ||
    !sameBinding(binding, context.binding) ||
    // Recognition of the explicitly versioned v4 contract is not writer admission. The actual row guard
    // above remains authoritative; apply the existing lock policy without this branch's frozen v3 ceiling.
    baseRefusal({ locked: parsed[0]!.base.locked, lockScope: parsed[0]!.base.lockScope }, 'row-write')
  )
    return fail();
  return schemas;
}

/** Read original control/schema first, then synchronously capture only the referenced authenticated rows.
 * Owning native/server producers additionally retain their generation/permission CAS through mutation. */
async function factsOf(
  world: OpsWorld,
  seen: Seen,
  binding: CoreMilestoneBinding,
  source: MilestoneSource,
  taskRow: string,
  knownSchemas?: RawSchema[],
  taskFM?: Record<string, unknown>,
): Promise<MilestoneCurrentFacts> {
  const schemas = knownSchemas ?? (await schemasOf(world, seen, binding));
  const projectRefs = [source.before.project, source.after.project].filter(
    (ref): ref is MilestoneRef => !!ref,
  );
  const stageRefs = [source.before.stage, source.after.stage].filter((ref): ref is MilestoneRef => !!ref);
  const projects = [...new Map(projectRefs.map((ref) => [ref.rowId, ref])).values()],
    stages = [...new Map(stageRefs.map((ref) => [ref.rowId, ref])).values()];
  if (projects.length > 2 || stages.length > 2) return fail();
  const row = (base: string, id: string) => {
    if (!seen.row(base, id) || world.rowFormatHeld?.(base, id) !== false) return fail();
    const fm = world.frontmatter(base, id);
    if (!object(fm) || !supportedRow(fm, id)) return fail();
    return { id, fm: snapshot(fm), formatHeld: false as const };
  };
  if (taskFM ? !supportedRow(taskFM, taskRow) : !supportedRow(row(binding.baseId, taskRow).fm, taskRow))
    return fail();
  const projectRows = projects.map((ref) => row(ref.baseId, ref.rowId));
  const stageRows = stages.map((ref) => {
    const current = row(ref.baseId, ref.rowId),
      evidence = readMilestoneEvidence(world.milestoneEvidence?.(ref.baseId, ref.rowId), ref.rowId);
    if (!evidence || evidence.owner.baseId !== source.projectsBase) return fail();
    const marker = readMilestoneMarker(current.fm[MILESTONE_KEY]);
    if (
      world.kind === 'vault' &&
      (rowFormat(current.fm) !== 4 ||
        !marker ||
        marker.revision !== evidence.revision ||
        (marker.archived === true) !== evidence.archived)
    )
      return fail();
    if (
      Object.hasOwn(current.fm, MILESTONE_KEY) &&
      (!marker || marker.revision !== evidence.revision || (marker.archived === true) !== evidence.archived)
    )
      return fail();
    const key = noteKey(binding.ownerField.prop);
    if (!key) return fail();
    const owner = refOf(world, seen, current.fm[key], source.projectsBase, {
      baseId: ref.baseId,
      rowId: ref.rowId,
    });
    if (!owner || !same(owner, evidence.owner)) return fail();
    return { ...current, evidence };
  });
  return snapshot({
    projects: { ...schemas[1]!, rows: projectRows },
    catalog: schemas[2]!,
    stages: stageRows,
  });
}

/** Actual authenticated current dependency facts, not source payload evidence or reconstructed UI JSON. */
export async function milestoneState(
  world: OpsWorld,
  op: MilestoneOpV2,
): Promise<MilestoneCurrentFacts | null> {
  try {
    const captured = snapshot(op),
      source = readMilestoneSource(captured.source),
      seen = new Seen(world);
    if (
      !source ||
      !seen.row(captured.base, captured.row) ||
      world.rowFormatHeld?.(captured.base, captured.row) !== false
    )
      return null;
    const binding = bindingOf(seen, captured.base);
    if (
      binding.projectsBase !== source.projectsBase ||
      binding.catalogBase !== source.catalogBase ||
      binding.ownerField.id !== source.ownerField ||
      binding.projectField?.id !== source.projectField ||
      binding.field.id !== source.milestoneField
    )
      return null;
    return await factsOf(world, seen, binding, source, captured.row);
  } catch {
    return null;
  }
}

/** Keep unrelated ordinary operations ordinary; never downgrade a touched unknown semantic context to v1. */
export async function prepareMilestonePlan(world: OpsWorld, plan: OpsPlan): Promise<MilestonePlanResult> {
  try {
    const captured = snapshot(plan),
      seen = new Seen(world),
      base = seen.base(captured.base);
    if (!base || !isWireId(captured.base) || !isWireId(captured.row)) return held();
    const fields = seen.fields(base.id),
      touched = new Set(
        captured.do.flatMap((step) =>
          'f' in step
            ? [step.f]
            : step.k === 'new'
              ? Object.entries({ ...step.defaults, ...step.values })
                  .filter(
                    ([, value]) =>
                      value !== undefined &&
                      value !== null &&
                      value !== '' &&
                      (!Array.isArray(value) || value.length > 0),
                  )
                  .map(([field]) => field)
              : [],
        ),
      );
    const semantic = fields.filter((field) => field.milestone || Object.hasOwn(field, 'unreadMilestone'));
    const stageField = base.role?.fields.milestone,
      projectField = base.role?.fields.project;
    const catalog = base.milestoneCatalog;
    if (base.unread?.milestoneCatalog && !catalog && touched.size) return held();
    if (fields.some((field) => touched.has(field.id) && field.rawType)) return held();
    if (
      semantic.length &&
      (!base.role || base.role.unread || !projectField) &&
      fields.some((field) => touched.has(field.id) && field.type === 'relation')
    )
      return held();
    if (catalog && touched.has(catalog.ownerField)) {
      // A service's absent protected marker is unknown. A native, freshly read unmarked document is ordinary.
      const fm =
        world.kind === 'vault' && seen.row(base.id, captured.row)
          ? world.frontmatter(base.id, captured.row)
          : null;
      if (
        world.kind === 'vault' &&
        seen.row(base.id, captured.row) &&
        world.rowFormatHeld?.(base.id, captured.row) === false &&
        !world.milestoneEvidence?.(base.id, captured.row) &&
        fm &&
        supportedRow(fm, captured.row) &&
        !Object.hasOwn(fm, MILESTONE_KEY)
      )
        return { kind: 'ordinary' };
      return held();
    }
    const involved =
      (stageField && touched.has(stageField)) ||
      semantic.some((field) => touched.has(field.id)) ||
      ((stageField || semantic.length) && projectField && touched.has(projectField));
    if (!involved) return { kind: 'ordinary' };
    mayWrite(world, { role: captured.role, via: captured.via });
    if (
      captured.repeat ||
      !captured.do.length ||
      !captured.do.every((step): step is SetStep => step.k === 'set') ||
      captured.do.length > MILESTONE_STEPS_MAX ||
      captured.do.some(
        (step) =>
          Object.keys(step).some((key) => !['k', 'f', 'was', 'now'].includes(key)) ||
          !['k', 'f', 'was', 'now'].every((key) => Object.hasOwn(step, key)) ||
          !isWireId(step.f) ||
          !isLogValue(step.was) ||
          (step.f !== '@title' && !fields.some((field) => field.id === step.f && !field.archived)),
      ) ||
      new Set(captured.do.map((step) => step.f)).size !== captured.do.length ||
      !seen.row(base.id, captured.row) ||
      world.rowFormatHeld?.(base.id, captured.row) !== false
    )
      return held();
    const binding = bindingOf(seen, base.id),
      projectKey = noteKey(binding.projectField!.prop),
      stageKey = noteKey(binding.field.prop);
    if (!projectKey || !stageKey) return held();
    const schemas = await schemasOf(world, seen, binding);
    const fm = snapshot(world.frontmatter(base.id, captured.row)),
      steps = clone(captured.do);
    if (!supportedRow(fm, captured.row)) return held();
    const projectStep = steps.find((step) => step.f === binding.projectField!.id),
      stageStep = steps.find((step) => step.f === binding.field.id);
    for (const [step, key] of [
      [projectStep, projectKey],
      [stageStep, stageKey],
    ] as const)
      if (step && stableJson(step.was) !== stableJson(planValue(fm[key]))) return held();
    const from = { baseId: base.id, rowId: captured.row };
    const before: MilestonePair = {
      project: refOf(world, seen, fm[projectKey], binding.projectsBase, from),
      stage: refOf(world, seen, fm[stageKey], binding.catalogBase, from),
    };
    let after: MilestonePair = {
      project: refOf(world, seen, projectStep ? projectStep.now : fm[projectKey], binding.projectsBase, from),
      stage: refOf(world, seen, stageStep ? stageStep.now : fm[stageKey], binding.catalogBase, from),
    };
    if (projectStep && !same(before.project, after.project) && !stageStep && before.stage) {
      steps.push({ k: 'set', f: binding.field.id, was: planValue(fm[stageKey]), now: null });
      after = { ...after, stage: null };
    }
    if (
      steps.length > MILESTONE_STEPS_MAX ||
      (before.stage && !before.project) ||
      (after.stage && !after.project)
    )
      return held();
    const source: MilestoneSource = {
      kind: 'milestone',
      v: 1,
      projectsBase: binding.projectsBase,
      catalogBase: binding.catalogBase,
      ownerField: binding.ownerField.id,
      projectField: binding.projectField!.id,
      milestoneField: binding.field.id,
      before,
      after,
      stage: null,
    };
    const facts = await factsOf(world, seen, binding, source, captured.row, schemas, fm);
    for (const pair of [before, after])
      if (pair.stage) {
        const stage = facts.stages.find((stage) => stage.id === pair.stage!.rowId);
        if (!stage || !same(stage.evidence.owner, pair.project)) return held();
        if (
          pair === after &&
          stage.evidence.archived &&
          !(same(before.project, after.project) && same(before.stage, after.stage))
        )
          return held();
        if (pair === after) source.stage = stage.evidence;
      }
    if (!readMilestoneSource(source) || exactCanonicalJson({ source, steps }, OP_BYTES_MAX) === null)
      return held();
    return { kind: 'milestone', source, steps };
  } catch {
    return held();
  }
}
