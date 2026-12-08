// Closed milestone evidence/operation codec. Recognition never grants mutation or fabricates missing row facts.
import { isWireId as id } from './wire-id.ts';
import { exactCanonicalJson } from './canonical.ts';
import { isLogTime } from '../bases/log/value.ts';
import { OP_BYTES_MAX, type SetStep } from '../bases/ops/plan.ts';
import type { MilestoneRef } from '../bases/milestone-schema.ts';
import type { OpV2Head, LegacyStepReader } from './op-v2.ts';
export const MILESTONE_CAPABILITY = 'milestones-v1';
export const MILESTONE_STEPS_MAX = 32;
export interface MilestoneRowEvidence {
  v: 1;
  row: string;
  owner: MilestoneRef;
  archived: boolean;
  rowFormat: 4;
  revision: string;
  /** Paired producer checked the literal marker against the deterministic scoped initial revision. */
  initial?: true;
}
export interface MilestonePair {
  project: MilestoneRef | null;
  stage: MilestoneRef | null;
}
export interface MilestoneSource {
  kind: 'milestone';
  v: 1;
  projectsBase: string;
  catalogBase: string;
  ownerField: string;
  projectField: string;
  milestoneField: string;
  before: MilestonePair;
  after: MilestonePair;
  stage: MilestoneRowEvidence | null;
}
export interface MilestoneOpV2 extends OpV2Head {
  source: MilestoneSource;
  do: SetStep[];
}
const object = (raw: unknown): raw is Record<string, unknown> =>
  !!raw && typeof raw === 'object' && !Array.isArray(raw);
const exact = (raw: Record<string, unknown>, required: readonly string[]) =>
  required.every((key) => Object.hasOwn(raw, key)) && Object.keys(raw).every((key) => required.includes(key));
const hash = (raw: unknown): raw is string => typeof raw === 'string' && /^[a-f0-9]{64}$/.test(raw);
function ref(raw: unknown): MilestoneRef | null {
  return object(raw) && exact(raw, ['baseId', 'rowId']) && id(raw.baseId) && id(raw.rowId)
    ? { baseId: raw.baseId, rowId: raw.rowId }
    : null;
}
function pair(raw: unknown): MilestonePair | null {
  if (!object(raw) || !exact(raw, ['project', 'stage'])) return null;
  const project = ref(raw.project),
    stage = ref(raw.stage);
  return (raw.project === null || project) && (raw.stage === null || stage) ? { project, stage } : null;
}
export function readMilestoneEvidence(raw: unknown, expectedRow?: string): MilestoneRowEvidence | null {
  if (
    !object(raw) ||
    !['v', 'row', 'owner', 'archived', 'rowFormat', 'revision'].every((key) => Object.hasOwn(raw, key)) ||
    !Object.keys(raw).every((key) =>
      ['v', 'row', 'owner', 'archived', 'rowFormat', 'revision', 'initial'].includes(key),
    ) ||
    (Object.hasOwn(raw, 'initial') && raw.initial !== true) ||
    raw.v !== 1 ||
    !id(raw.row) ||
    typeof raw.archived !== 'boolean' ||
    raw.rowFormat !== 4 ||
    (expectedRow !== undefined && raw.row !== expectedRow) ||
    !hash(raw.revision)
  )
    return null;
  const owner = ref(raw.owner);
  return owner
    ? {
        v: 1,
        row: raw.row,
        owner,
        archived: raw.archived,
        rowFormat: 4,
        revision: raw.revision,
        ...(raw.initial === true ? { initial: true } : {}),
      }
    : null;
}
export function readMilestoneSource(raw: unknown): MilestoneSource | null {
  if (
    !object(raw) ||
    !exact(raw, [
      'kind',
      'v',
      'projectsBase',
      'catalogBase',
      'ownerField',
      'projectField',
      'milestoneField',
      'before',
      'after',
      'stage',
    ]) ||
    raw.kind !== 'milestone' ||
    raw.v !== 1 ||
    !id(raw.projectsBase) ||
    !id(raw.catalogBase) ||
    !id(raw.ownerField) ||
    !id(raw.projectField) ||
    !id(raw.milestoneField) ||
    raw.projectField === raw.milestoneField
  )
    return null;
  const before = pair(raw.before),
    after = pair(raw.after),
    stage = readMilestoneEvidence(raw.stage);
  if (!before || !after || (raw.stage !== null && !stage)) return null;
  for (const current of [before, after])
    if (
      (current.project && current.project.baseId !== raw.projectsBase) ||
      (current.stage && current.stage.baseId !== raw.catalogBase)
    )
      return null;
  if (
    after.stage &&
    (!after.project ||
      !stage ||
      after.stage.rowId !== stage.row ||
      stage.owner.baseId !== after.project.baseId ||
      stage.owner.rowId !== after.project.rowId)
  )
    return null;
  if (!after.stage && stage) return null;
  return {
    kind: 'milestone',
    v: 1,
    projectsBase: raw.projectsBase,
    catalogBase: raw.catalogBase,
    ownerField: raw.ownerField,
    projectField: raw.projectField,
    milestoneField: raw.milestoneField,
    before,
    after,
    stage,
  };
}
/** Strict whole-envelope reader. Unknown step extensions remain held; there is no legacy fallback. */
export function readMilestoneOpV2(
  raw: unknown,
  readStep: LegacyStepReader,
): MilestoneOpV2 | 'unknown' | null {
  if (
    !object(raw) ||
    raw.v !== 2 ||
    !id(raw.oid) ||
    !isLogTime(raw.at) ||
    !id(raw.base) ||
    !id(raw.row) ||
    typeof raw.role !== 'string' ||
    !raw.role.trim() ||
    raw.role.length > 64 ||
    [...raw.role].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    raw.role.trim().toLowerCase() === 'github' ||
    (raw.by !== undefined && !id(raw.by)) ||
    !Array.isArray(raw.do) ||
    !raw.do.length ||
    raw.do.length > MILESTONE_STEPS_MAX ||
    exactCanonicalJson(raw, OP_BYTES_MAX) === null
  )
    return null;
  if (
    !Object.keys(raw).every((key) =>
      ['v', 'oid', 'at', 'role', 'by', 'base', 'row', 'source', 'do'].includes(key),
    )
  )
    return 'unknown';
  const source = readMilestoneSource(raw.source);
  if (!source) return 'unknown';
  const steps: SetStep[] = [];
  for (const value of raw.do) {
    if (!object(value) || value.k !== 'set') return 'unknown';
    if (!exact(value, ['k', 'f', 'was', 'now'])) return 'unknown';
    const step = readStep(value);
    if (step === 'unknown') return 'unknown';
    if (!step || step.k !== 'set') return null;
    if (steps.some((prior) => prior.f === step.f)) return null;
    steps.push(step);
  }
  if (!steps.some((step) => step.f === source.projectField || step.f === source.milestoneField)) return null;
  return {
    v: 2,
    oid: raw.oid,
    at: raw.at,
    role: raw.role,
    ...(raw.by === undefined ? {} : { by: raw.by }),
    base: raw.base,
    row: raw.row,
    source,
    do: steps,
  };
}
