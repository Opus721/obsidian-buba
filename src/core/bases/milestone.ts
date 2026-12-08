// Shared pure milestone semantics. No platform, label matching or relation-index/backlink inference.
import type { FieldSchema } from './fields.ts';
import { noteKey } from './fields.ts';
import { parseLink } from './links.ts';
import { seededId, isId } from './ids.ts';
import { isWireId } from '../link/wire-id.ts';
import { SERVICE_KEYS } from './row.ts';
import { ROW_FORMAT_KEY, rowFormat } from './row-format.ts';
import {
  MILESTONE_KEY,
  MILESTONE_ROW_FORMAT,
  readMilestoneMarker,
  type MilestoneMarker,
  type MilestoneRef,
} from './milestone-schema.ts';
export * from './milestone-schema.ts';
export {
  initialMilestoneRevision,
  milestoneEventRevision,
  type MilestoneRevisionInput,
} from './milestone-revision.ts';
export class MilestoneDataRefused extends Error {
  constructor() {
    super('Milestone data is unknown or inconsistent');
    this.name = 'MilestoneDataRefused';
  }
}
export const sameMilestoneRef = (a: MilestoneRef | null, b: MilestoneRef | null): boolean =>
  !!a && !!b && a.baseId === b.baseId && a.rowId === b.rowId;
/** A task's own project and its selected stage owner must be the exact same visible row. */
export function validateTaskMilestone(
  taskProject: MilestoneRef | null,
  stageOwner: MilestoneRef | null,
): boolean {
  return sameMilestoneRef(taskProject, stageOwner);
}
/** Stable virtual catalogue identity before any first stage exists. A collision is checked by the writer. */
export function milestoneCatalogIds(projectsBase: string): {
  catalogBase: string;
  ownerField: string;
  dueField: string;
} {
  if (!isWireId(projectsBase)) throw new MilestoneDataRefused();
  return {
    catalogBase: seededId(0, `MilestoneCatalog:${projectsBase}`),
    ownerField: seededId(0, `MilestoneOwner:${projectsBase}`),
    dueField: seededId(0, `MilestoneDue:${projectsBase}`),
  };
}
export function milestoneFieldSchema(
  side: 'task' | 'project',
  input: { id: string; prop: string; label?: string; catalogBase: string; ownerField?: string },
): FieldSchema {
  if (
    !isWireId(input.id) ||
    !isWireId(input.catalogBase) ||
    !noteKey(input.prop) ||
    SERVICE_KEYS.has(noteKey(input.prop)!) ||
    noteKey(input.prop) === MILESTONE_KEY ||
    (side === 'project' && !isWireId(input.ownerField))
  )
    throw new MilestoneDataRefused();
  return {
    id: input.id,
    prop: input.prop,
    type: 'relation',
    ...(input.label ? { label: input.label } : {}),
    target: input.catalogBase,
    milestone: { v: 1, side },
    version: 3,
    ...(side === 'task' ? { limit: 'one' } : { reverseOf: input.ownerField }),
  };
}
/** Return one real owner only on a valid marked stage. Legacy one-element arrays remain accepted. */
export function validateStageOwner(
  fm: Record<string, unknown>,
  ownerField: FieldSchema,
  resolve?: (link: string, targetBase: string) => MilestoneRef | null,
): MilestoneRef | null {
  if (
    !readMilestoneMarker(fm[MILESTONE_KEY]) ||
    ownerField.type !== 'relation' ||
    ownerField.reverseOf ||
    !ownerField.target
  )
    return null;
  const key = noteKey(ownerField.prop);
  if (!key || SERVICE_KEYS.has(key) || key === MILESTONE_KEY) return null;
  const raw = fm[key];
  const values = Array.isArray(raw) ? raw : [raw];
  if (values.length !== 1 || typeof values[0] !== 'string' || !/^\[\[[^\]\r\n]+\]\]$/.test(values[0]))
    return null;
  const link = parseLink(values[0]);
  if (!link) return null;
  const ref = resolve
    ? resolve(link.path, ownerField.target)
    : isId(link.path)
      ? { baseId: ownerField.target, rowId: link.path }
      : null;
  return ref && ref.baseId === ownerField.target && isWireId(ref.rowId) ? ref : null;
}
/** A touched assignment upgrades only that row; it does not turn a task or a receipt into a stage. */
export function milestoneAssignmentData(fm: Record<string, unknown>): Record<string, unknown> {
  const format = rowFormat(fm);
  if (
    format === 'unreadable' ||
    (typeof format === 'number' && format > MILESTONE_ROW_FORMAT) ||
    (Object.hasOwn(fm, MILESTONE_KEY) && !readMilestoneMarker(fm[MILESTONE_KEY]))
  )
    throw new MilestoneDataRefused();
  return { ...fm, [ROW_FORMAT_KEY]: Math.max(typeof format === 'number' ? format : 1, MILESTONE_ROW_FORMAT) };
}
export function milestoneRowData(
  fm: Record<string, unknown>,
  marker: MilestoneMarker,
): Record<string, unknown> {
  const next = readMilestoneMarker(marker);
  if (!next || (Object.hasOwn(fm, MILESTONE_KEY) && !readMilestoneMarker(fm[MILESTONE_KEY])))
    throw new MilestoneDataRefused();
  const previous = readMilestoneMarker(fm[MILESTONE_KEY]);
  if (previous?.revision && !next.revision) {
    if ((previous.archived === true) !== (next.archived === true)) throw new MilestoneDataRefused();
    next.revision = previous.revision;
  }
  return { ...milestoneAssignmentData(fm), [MILESTONE_KEY]: next };
}
