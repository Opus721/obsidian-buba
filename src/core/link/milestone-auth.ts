// Pure current-data checks. The parent op-v2 module alone issues its opaque preimage permit.
import type { V2Current } from './op-v2.ts';
import type { MilestoneOpV2, MilestoneSource, MilestonePair } from './milestone-wire.ts';
import { MILESTONE_CAPABILITY } from './milestone-wire.ts';
import {
  milestoneState,
  prepareMilestonePlan,
  type MilestoneCurrentFacts,
} from '../bases/ops/milestone-plan.ts';
import { PLAN_VERSION, type SetStep, type OpsPlan } from '../bases/ops/plan.ts';
import type { OpsWorld } from '../bases/ops/world.ts';
import { parseBase } from '../bases/base.ts';
import { parseField, noteKey, type FieldSchema } from '../bases/fields.ts';
import { SERVICE_KEYS, TITLE_KEY } from '../bases/row.ts';
import { rowFormat, ROW_FORMAT_KEY, STATUS_RECEIPT_KEY } from '../bases/row-format.ts';
import { MILESTONE_KEY, sameMilestoneRef, type MilestoneRef } from '../bases/milestone.ts';
import { readMilestoneValue } from '../bases/milestone-model.ts';
import { nonGithubStatusEdit } from '../bases/status-receipt-write.ts';
import { readOnly, storedValue, TITLE_FIELD } from '../cli/base-values.ts';
import { secretPlace } from '../bases/ops/secrets.ts';
import { parseLink, rowLink } from '../bases/links.ts';
import { stableJson } from './canonical.ts';

export interface MilestoneEffect {
  kind: 'milestone';
  source: MilestoneSource;
  steps: SetStep[];
}
export type MilestoneCheck =
  | { kind: 'effect'; effect: MilestoneEffect }
  | { kind: 'verified-after' }
  | { kind: 'hold'; why: string }
  | { kind: 'skip'; why: string };
const hold = (why: string): MilestoneCheck => ({ kind: 'hold', why });
const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);
const sameRef = (a: MilestoneRef | null, b: MilestoneRef | null) =>
  (a === null && b === null) || sameMilestoneRef(a, b);
const pairSame = (a: MilestonePair, b: MilestonePair) =>
  sameRef(a.project, b.project) && sameRef(a.stage, b.stage);
const empty = (raw: unknown) =>
  raw === null || raw === undefined || raw === '' || (Array.isArray(raw) && raw.length === 0);
/** Match the planner's empty relation preimage without trimming text, clipping or normalizing nonempty data.
 * The parent permit still binds the entire actual raw current object for its final atomic CAS. */
const comparable = (field: FieldSchema, value: unknown): unknown =>
  field.type === 'relation' && empty(value) ? null : (value ?? null);
const fail = (): never => {
  throw new Error('milestone-current');
};

function worldOf(current: V2Current, override?: Record<string, unknown>): OpsWorld {
  const facts = current.milestone;
  if (!facts) return fail();
  const raw = [{ base: current.base, fields: current.fields }, facts.projects, facts.catalog];
  const schemas = new Map(raw.map((schema) => [schema.base.id, schema]));
  if (schemas.size !== 3) return fail();
  const rows = new Map<
    string,
    {
      base: string;
      id: string;
      fm: Record<string, unknown>;
      held: boolean | null;
      stage?: MilestoneCurrentFacts['stages'][number];
    }
  >();
  const add = (
    base: string,
    id: string,
    fm: Record<string, unknown>,
    held: boolean | null,
    stage?: MilestoneCurrentFacts['stages'][number],
  ) => {
    const key = JSON.stringify([base, id]);
    if (rows.has(key)) return fail();
    rows.set(key, { base, id, fm, held, stage });
  };
  add(current.row.base, current.row.id, override ?? current.row.fm, current.row.formatHeld ?? null);
  if (facts.projects.rows.length > 2 || facts.stages.length > 2) return fail();
  for (const row of facts.projects.rows) add(String(facts.projects.base.id), row.id, row.fm, row.formatHeld);
  for (const row of facts.stages) add(String(facts.catalog.base.id), row.id, row.fm, row.formatHeld, row);
  const bases = raw.map((schema) => parseBase(schema.base));
  if (bases.some((base) => !base)) return fail();
  return {
    kind: 'service',
    build: 'milestone-current',
    now: () => 0,
    bases: () => bases.filter((base) => !!base),
    fields: (base) => {
      const fields = schemas.get(base)?.fields.map(parseField) ?? [];
      if (fields.some((field) => !field)) return fail();
      return fields.filter((field) => !!field);
    },
    rows: (base) =>
      [...rows.values()]
        .filter((row) => row.base === base)
        .map((row) => ({ id: row.id, title: typeof row.fm.title === 'string' ? row.fm.title : row.id })),
    frontmatter: (base, id) => structuredClone(rows.get(JSON.stringify([base, id]))?.fm ?? {}),
    milestoneSchema: (base) => {
      const schema = schemas.get(base);
      return schema ? structuredClone({ base: schema.base, fields: schema.fields }) : null;
    },
    milestoneEvidence: (base, id) =>
      structuredClone(rows.get(JSON.stringify([base, id]))?.stage?.evidence ?? null),
    rowFormatHeld: (base, id) => rows.get(JSON.stringify([base, id]))?.held ?? null,
    resolve: (link) => {
      const path = parseLink(link)?.path ?? link;
      const found = [...rows.values()].filter((row) => row.id === path);
      return found.length === 1 ? { baseId: found[0]!.base, rowId: found[0]!.id } : null;
    },
    text: async () => ({ body: null, hash: '', length: 0 }),
    comments: () => [],
    lines: async () => [],
    people: () =>
      current.row.owner
        ? [
            {
              id: current.row.owner.id,
              name: current.row.owner.name,
              me: true,
              color: 'gray',
              kind: 'person',
            },
          ]
        : [],
  };
}
function refOf(raw: unknown, base: string, world: OpsWorld): MilestoneRef | null {
  const result = readMilestoneValue(raw, base, (path, target) =>
    world.rows(target).some((row) => row.id === path) ? { baseId: target, rowId: path } : null,
  );
  if (result.kind === 'invalid') return fail();
  return result.kind === 'value' ? result.ref : null;
}
function fieldKey(field: FieldSchema): string | null {
  const key = noteKey(field.prop);
  return key && !SERVICE_KEYS.has(key) && key !== MILESTONE_KEY ? key : null;
}
function validNow(field: FieldSchema, value: unknown, world: OpsWorld): boolean {
  if (readOnly(field)) return false;
  if (field.type === 'relation') {
    if (!field.target) return false;
    if (!empty(value)) {
      const values = Array.isArray(value) ? value : [value];
      const refs = values.map((value) => refOf(value, field.target!, world));
      if (
        refs.some((ref) => !ref) ||
        new Set(refs.map((ref) => ref!.rowId)).size !== values.length ||
        (field.limit === 'one' && refs.length !== 1)
      )
        return false;
    }
    storedValue(field, value, (base) => world.rows(base));
    return true;
  }
  return same(
    storedValue(field, value, (base) => world.rows(base)),
    value,
  );
}

/** Both modes validate the immutable operation meaning and independent current scope. Expected preimage values
 * are used only for that consistency check; AFTER mode never returns an effect or a parent write permit. */
export async function checkMilestoneOperation(
  op: MilestoneOpV2,
  current: V2Current,
  after = false,
): Promise<MilestoneCheck> {
  try {
    if (!current.capabilities.includes(MILESTONE_CAPABILITY) || !current.capabilities.includes('op-v2'))
      return hold('milestone-capability');
    if (
      current.delivery.principal.kind !== 'agent' ||
      ['github', 'reader'].includes(op.role.trim().toLowerCase())
    )
      return { kind: 'skip', why: 'forbidden' };
    const world = worldOf(current),
      facts = await milestoneState(world, op);
    if (!facts || !same(facts, current.milestone)) return hold('milestone-facts');
    const fields = world.fields(op.base),
      project = fields.find((field) => field.id === op.source.projectField),
      stage = fields.find((field) => field.id === op.source.milestoneField);
    const projectKey = project && fieldKey(project),
      stageKey = stage && fieldKey(stage);
    if (!projectKey || !stageKey) return hold('milestone-fields');
    const actual: MilestonePair = {
      project: refOf(current.row.fm[projectKey], op.source.projectsBase, world),
      stage: refOf(current.row.fm[stageKey], op.source.catalogBase, world),
    };
    const preimage = structuredClone(current.row.fm),
      keys = new Set<string>();
    // This is a validation view of the frozen operation, never a replacement for actual current row authority.
    const put = (key: string, value: unknown) => {
      if (empty(value)) delete preimage[key];
      else preimage[key] = structuredClone(value);
    };
    put(projectKey, op.source.before.project ? rowLink(op.source.before.project.rowId, '') : null);
    put(stageKey, op.source.before.stage ? rowLink(op.source.before.stage.rowId, '') : null);
    let changed = false;
    if (secretPlace(op.do.map((step) => step.now))) return hold('milestone-value');
    for (const step of op.do) {
      const field =
        step.f === '@title'
          ? TITLE_FIELD
          : fields.find((field) => field.id === step.f && !field.archived && !field.rawType);
      const key = step.f === '@title' ? TITLE_KEY : field && fieldKey(field);
      if (
        !field ||
        !key ||
        keys.has(key) ||
        (step.f !== '@title' && fields.filter((field) => noteKey(field.prop) === key).length !== 1)
      )
        return hold('milestone-field');
      keys.add(key);
      if (step.was !== null && typeof step.was === 'object' && !Array.isArray(step.was))
        return hold('milestone-preimage');
      const value = current.row.fm[key] ?? null;
      if (value !== null && typeof value === 'object' && !Array.isArray(value))
        return hold('milestone-preimage');
      if (!validNow(field, step.now, world)) return hold('milestone-value');
      if (
        field.type === 'relation' &&
        field.target === op.base &&
        field.id !== op.source.milestoneField &&
        !empty(step.now)
      )
        return hold('milestone-relation-scope');
      if (!same(comparable(field, value), comparable(field, step.was))) changed = true;
      put(key, step.was);
    }
    const expectedWorld = worldOf(current, preimage);
    const plan: OpsPlan = {
      v: PLAN_VERSION,
      oid: op.oid,
      op: 'row-set',
      role: op.role,
      via: 'svc',
      base: op.base,
      row: op.row,
      do: structuredClone(op.do),
    };
    const expected = await prepareMilestonePlan(expectedWorld, plan);
    if (expected.kind !== 'milestone' || !same(expected.source, op.source) || !same(expected.steps, op.do))
      return hold('milestone-operation');
    if (after) {
      if (rowFormat(current.row.fm) !== 4 || !pairSame(actual, op.source.after))
        return hold('milestone-postimage');
      for (const step of op.do) {
        const field = step.f === '@title' ? TITLE_FIELD : fields.find((field) => field.id === step.f)!;
        const key = step.f === '@title' ? TITLE_KEY : fieldKey(field)!;
        if (!same(comparable(field, current.row.fm[key]), comparable(field, step.now)))
          return hold('milestone-postimage');
      }
      const status = fields.find((field) => field.id === parseBase(current.base)?.role?.fields.status),
        statusKey = status && noteKey(status.prop);
      const statusStep = status && op.do.find((step) => step.f === status.id);
      if (
        statusKey &&
        statusStep &&
        !same(statusStep.was, statusStep.now) &&
        Object.hasOwn(current.row.fm, STATUS_RECEIPT_KEY)
      )
        return hold('milestone-postimage');
      return { kind: 'verified-after' };
    }
    if (changed || !pairSame(actual, op.source.before)) return { kind: 'skip', why: 'changed' };
    const effect: MilestoneEffect = {
      kind: 'milestone',
      source: structuredClone(op.source),
      steps: structuredClone(op.do),
    };
    if (!projectMilestoneEffect(effect, current)) return hold('milestone-projection');
    return { kind: 'effect', effect };
  } catch {
    return hold('milestone-current');
  }
}

/** Called only after the parent opaque permit/current canonical CAS has succeeded. */
export function projectMilestoneEffect(
  effect: MilestoneEffect,
  current: V2Current,
): Record<string, unknown> | null {
  try {
    const fm = structuredClone(current.row.fm),
      fields = current.fields.map(parseField).filter((field): field is FieldSchema => !!field),
      info = parseBase(current.base);
    nonGithubStatusEdit(fm, fields, info?.role?.fields.status, (data) => {
      for (const step of effect.steps) {
        const field = step.f === '@title' ? TITLE_FIELD : fields.find((field) => field.id === step.f);
        const key = step.f === '@title' ? TITLE_KEY : field && fieldKey(field);
        if (!field || !key || !same(comparable(field, data[key]), comparable(field, step.was))) return fail();
        if (empty(step.now)) delete data[key];
        else data[key] = structuredClone(step.now);
      }
      data[ROW_FORMAT_KEY] = 4;
    });
    return fm;
  } catch {
    return null;
  }
}
