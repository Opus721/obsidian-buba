import type { BaseInfo } from '../../bases/base.ts';
import { noteKey, type FieldSchema } from '../../bases/fields.ts';
import { isId } from '../../bases/ids.ts';
import { parseLink } from '../../bases/links.ts';
import {
  MILESTONE_KEY,
  readMilestoneMarker,
  validateStageOwner,
  validateTaskMilestone,
  initialMilestoneRevision,
  type MilestoneRef,
} from '../../bases/milestone.ts';
import { rankOf, RANK_KEY } from '../../bases/rank.ts';
import { rowFormat } from '../../bases/row-format.ts';
import { basePaths } from '../../bases/paths.ts';
import { importedFrontmatter } from './row-text.ts';
import type { LinearImportDiagnostic, PureLinearImportPlan } from './types.ts';

export interface VerifiedImportSource {
  metadata: Record<string, unknown>;
  raw: Record<string, unknown>;
  path: string;
}
const idOf = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : value && typeof value === 'object' && 'id' in value && typeof value.id === 'string'
      ? value.id
      : '';
/** Native data readers and verified source preimages, not presentation labels, establish milestone semantics. */
export async function verifyImportedMilestones(input: {
  plan: PureLinearImportPlan;
  bases: ReadonlyMap<string, BaseInfo>;
  fields: ReadonlyMap<string, FieldSchema>;
  rows: ReadonlyMap<string, Record<string, unknown>>;
  sources: ReadonlyMap<string, VerifiedImportSource>;
  actualFiles: Readonly<Record<string, unknown>>;
  forward(path: string, prop: string): string[];
}): Promise<LinearImportDiagnostic[]> {
  const { plan, bases, fields, rows, sources } = input;
  const errors: LinearImportDiagnostic[] = [];
  const fail = (code: string, path?: string) =>
    errors.push({ code, ...(path ? { path } : {}), retryable: false });
  const expected = plan.facts.milestones;
  if (!expected) {
    if (
      [...bases.values()].some((base) => base.milestoneCatalog) ||
      [...fields.values()].some((field) => field.milestone)
    )
      fail('milestone-proof-missing');
    return errors;
  }
  if (expected.v !== 1 && expected.v !== 2) {
    fail('milestone-proof-version');
    return errors;
  }
  const revisionEvidence = expected.initialRevisions;
  if (
    (expected.v === 2 || Object.hasOwn(expected, 'initialRevisions')) &&
    (!revisionEvidence || typeof revisionEvidence !== 'object' || Array.isArray(revisionEvidence))
  )
    fail('milestone-initial-revision-proof');
  const catalog = bases.get(expected.catalogBase),
    projectBase = bases.get(expected.projectsBase),
    ownerField = fields.get(expected.ownerField),
    projectField = fields.get(expected.projectField);
  const owns = (base: string, field: string) =>
    plan.facts.bases.find((item) => item.id === base)?.fields.includes(field) === true;
  if (
    !catalog?.milestoneCatalog ||
    catalog.milestoneCatalog.projectsBase !== expected.projectsBase ||
    catalog.milestoneCatalog.ownerField !== expected.ownerField ||
    catalog.milestoneCatalog.dueField !== expected.dueField ||
    fields.get(expected.dueField)?.type !== 'date' ||
    !owns(expected.catalogBase, expected.dueField) ||
    !owns(expected.catalogBase, expected.ownerField) ||
    !ownerField ||
    ownerField.type !== 'relation' ||
    ownerField.reverseOf ||
    ownerField.target !== expected.projectsBase
  )
    fail('milestone-catalog-difference');
  if (
    !projectBase ||
    projectBase.role?.fields.milestone !== expected.projectField ||
    projectField?.type !== 'relation' ||
    !owns(expected.projectsBase, expected.projectField) ||
    projectField.target !== expected.catalogBase ||
    projectField.reverseOf !== expected.ownerField ||
    projectField.milestone?.side !== 'project'
  )
    fail('milestone-project-property-difference');
  const teams = new Map(expected.tasks.map((task) => [task.base, task]));
  const expectedTaskBases = plan.facts.bases.filter((base) => base.kind === 'tasks');
  if (
    teams.size !== expected.tasks.length ||
    teams.size !== expectedTaskBases.length ||
    expectedTaskBases.some((base) => !teams.has(base.id))
  )
    fail('milestone-team-coverage-difference');
  for (const task of expected.tasks) {
    const base = bases.get(task.base),
      assignment = fields.get(task.field),
      project = fields.get(task.projectField);
    if (
      !base ||
      base.role?.fields.milestone !== task.field ||
      base.role.fields.project !== task.projectField ||
      assignment?.type !== 'relation' ||
      !owns(task.base, task.field) ||
      !owns(task.base, task.projectField) ||
      assignment.target !== expected.catalogBase ||
      assignment.limit !== 'one' ||
      assignment.reverseOf ||
      assignment.milestone?.side !== 'task' ||
      project?.type !== 'relation' ||
      project.target !== expected.projectsBase
    )
      fail('milestone-task-property-difference');
  }
  const stages = new Map<string, { owner: MilestoneRef; source: VerifiedImportSource; rank: string }>();
  const projectStages = new Map<string, { key: string; order: number; created: string; rank: string }[]>();
  const expectedStagePaths = new Map(
    [...sources]
      .filter(([, source]) => source.metadata.type === 'ProjectMilestone')
      .map(([key]) => [plan.mapping.ids[key]?.path, plan.mapping.ids[key]?.row]),
  );
  for (const [path, text] of Object.entries(input.actualFiles)) {
    if (
      !path.startsWith(`${basePaths(expected.catalogBase).rows}/`) ||
      !path.endsWith('.md') ||
      typeof text !== 'string'
    )
      continue;
    const fm = importedFrontmatter(text);
    if (!fm) {
      fail('milestone-census-unreadable', path);
      continue;
    }
    // An ordinary legacy user key alone is not a marked format-4 stage.
    if (rowFormat(fm) === 4 && Object.hasOwn(fm, MILESTONE_KEY)) {
      if (!readMilestoneMarker(fm[MILESTONE_KEY])) fail('milestone-unknown-stage-marker', path);
      else if (!expectedStagePaths.has(path) || expectedStagePaths.get(path) !== fm['buba-id'])
        fail('milestone-unexpected-stage', path);
    }
  }
  for (const [key, source] of sources) {
    if (source.metadata.type !== 'ProjectMilestone') continue;
    const target = plan.mapping.ids[key],
      fm = target?.row ? rows.get(target.row) : undefined;
    const marker = fm && readMilestoneMarker(fm[MILESTONE_KEY]);
    const owner = fm && ownerField ? validateStageOwner(fm, ownerField) : null;
    const members: unknown[] = Array.isArray(source.metadata.memberships) ? source.metadata.memberships : [];
    const projectIds = new Set(
      [
        idOf(source.raw.project),
        ...members.flatMap((member) => {
          if (!member || typeof member !== 'object' || !('parent' in member)) return [];
          const parent = member.parent;
          return parent && typeof parent === 'object' && 'type' in parent && parent.type === 'Project'
            ? [idOf(parent)]
            : [];
        }),
      ].filter(Boolean),
    );
    const sourceProject =
      projectIds.size === 1 ? plan.mapping.ids[`Project:${[...projectIds][0]}`] : undefined;
    const archived = !!source.raw.archivedAt || source.raw.trashed === true;
    if (expected.v === 1 && !revisionEvidence && marker?.revision !== undefined)
      fail('milestone-revision-proof-version', target?.path);
    if ((expected.v === 2 || revisionEvidence) && target?.row && owner) {
      try {
        const revision = await initialMilestoneRevision({
          catalogBase: expected.catalogBase,
          rowId: target.row,
          owner,
          archived,
        });
        if (revisionEvidence?.[target.row] !== revision || marker?.revision !== revision)
          fail('milestone-initial-revision-difference', target.path);
      } catch {
        fail('milestone-initial-revision-difference', target.path);
      }
    }
    const title =
      typeof source.raw.title === 'string' && source.raw.title
        ? source.raw.title
        : typeof source.raw.name === 'string' && source.raw.name
          ? source.raw.name
          : `ProjectMilestone ${typeof source.metadata.id === 'string' ? source.metadata.id : ''}`;
    const dueKey = noteKey(fields.get(expected.dueField)?.prop ?? '');
    if (fm && (fm.title !== title || !dueKey || fm[dueKey] !== (source.raw.targetDate || undefined)))
      fail('milestone-stage-value-difference', target?.path);
    if (
      !target?.row ||
      target.base !== expected.catalogBase ||
      !fm ||
      rowFormat(fm) !== 4 ||
      !marker ||
      (marker.archived === true) !== archived ||
      !owner ||
      sourceProject?.base !== expected.projectsBase ||
      owner.rowId !== sourceProject.row
    )
      fail('milestone-stage-owner-difference', target?.path);
    else {
      const rank = rankOf(fm[RANK_KEY], target.row);
      stages.set(key, { owner, source, rank });
      const list = projectStages.get(owner.rowId) ?? [];
      list.push({
        key,
        order:
          typeof source.raw.sortOrder === 'number' && Number.isFinite(source.raw.sortOrder)
            ? source.raw.sortOrder
            : 0,
        created: String(source.metadata.createdAt),
        rank,
      });
      projectStages.set(owner.rowId, list);
    }
  }
  for (const list of projectStages.values()) {
    list.sort(
      (a, b) => a.order - b.order || a.created.localeCompare(b.created) || a.key.localeCompare(b.key),
    );
    if (list.some((entry, index) => index > 0 && list[index - 1]!.rank >= entry.rank))
      fail('milestone-order-difference');
  }
  if (
    revisionEvidence &&
    Object.keys(revisionEvidence).some(
      (row) => ![...stages.keys()].some((key) => plan.mapping.ids[key]?.row === row),
    )
  )
    fail('milestone-initial-revision-coverage');
  const byPath = new Map(plan.facts.rows.map((row) => [row.path, row]));
  for (const [key, source] of sources) {
    if (source.metadata.type !== 'Issue') continue;
    const target = plan.mapping.ids[key],
      task = target?.base ? teams.get(target.base) : undefined;
    const assignment = task && fields.get(task.field),
      projectField = task && fields.get(task.projectField);
    const fm = target?.row ? rows.get(target.row) : undefined,
      prop = assignment && noteKey(assignment.prop);
    if (!task || !assignment || !projectField || !fm || !prop || !target?.path) {
      fail('milestone-task-context-difference', target?.path);
      continue;
    }
    const selected = idOf(source.raw.projectMilestone);
    if (!selected) {
      if (Object.hasOwn(fm, prop)) fail('milestone-unassigned-difference', target.path);
      continue;
    }
    const stage = stages.get(`ProjectMilestone:${selected}`),
      mapped = plan.mapping.ids[`ProjectMilestone:${selected}`];
    const link =
      typeof fm[prop] === 'string' && /^\[\[[^\]\r\n]+\]\]$/.test(fm[prop]) ? parseLink(fm[prop]) : null;
    const actualProjects = input.forward(target.path, projectField.prop),
      project = actualProjects.length === 1 ? byPath.get(actualProjects[0]!) : undefined;
    const actualProject = project ? { baseId: project.base, rowId: project.row } : null;
    const sourceProject = plan.mapping.ids[`Project:${idOf(source.raw.project)}`];
    if (
      !stage ||
      !link ||
      !isId(link.path) ||
      link.path !== mapped?.row ||
      rowFormat(fm) !== 4 ||
      !validateTaskMilestone(actualProject, stage.owner) ||
      sourceProject?.row !== actualProject?.rowId ||
      sourceProject?.base !== actualProject?.baseId
    )
      fail('milestone-assignment-difference', target.path);
  }
  return errors;
}
