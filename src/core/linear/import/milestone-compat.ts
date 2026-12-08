import { basePaths, fieldPath, rowPath } from '../../bases/paths.ts';
import { parseBase } from '../../bases/base.ts';
import { baseRefusal } from '../../bases/access.ts';
import { noteKey, parseField, newerField, type FieldSchema } from '../../bases/fields.ts';
import { isId, seededId } from '../../bases/ids.ts';
import { rowLink, parseLink } from '../../bases/links.ts';
import { titleOf, SERVICE_KEYS } from '../../bases/row.ts';
import { rowFormat } from '../../bases/row-format.ts';
import { isEmpty } from '../../bases/values.ts';
import { RANK_KEY, isRank, keyAtEnd } from '../../bases/rank.ts';
import {
  MILESTONE_KEY,
  milestoneAssignmentData,
  milestoneRowData,
  readMilestoneMarker,
  initialMilestoneRevision,
  milestoneFieldSchema,
  validateStageOwner,
  validateTaskMilestone,
  type MilestoneRef,
} from '../../bases/milestone.ts';
import { importTranslator } from '../../i18n/dict/linear-import.ts';
import { sha256Hex } from '../../link/sign.ts';
import { stableJson } from '../../link/canonical.ts';
import { importedFrontmatter } from './row-text.ts';
import type { LinearImportWrite, PureLinearImportPlan } from './types.ts';
import { legacyMilestoneInitialHistory } from './milestone-initial-history.ts';

export interface MilestoneCompatibilityTextPort {
  read(source: string): { ok: true; frontmatter: Record<string, unknown> } | { ok: false; code: string };
  patch(
    source: string,
    changes: readonly { key: string; value: unknown }[],
  ): { ok: true; before: string; after: string } | { ok: false; code: string };
}
export interface MilestoneCorrespondence {
  /** The exact current inventory for which the operator chose these IDs. */
  currentDigest: string;
  choices: Readonly<Record<string, { stage: string | null; project?: string | null }>>;
}
export interface MilestoneCompatibilityIssue {
  code: string;
  base?: string;
  row?: string;
  path?: string;
  field?: string;
  value?: string;
  candidates?: { row: string; title: string; project: string }[];
  baseName?: string;
  fieldName?: string;
}
export interface MilestoneCompatibilityPlan {
  v: 1;
  kind: 'linear-milestone-adoption';
  workspace: string;
  sourceRun: string;
  exportDigest: string;
  priorPlanDigest: string;
  currentDigest: string;
  afterDigest: string;
  status: 'complete' | 'partial';
  writes: LinearImportWrite[];
  /** The consumer must durably copy these exact texts, including held data, before changing any target. */
  preserve: { path: string; before: string; sha256: string }[];
  issues: MilestoneCompatibilityIssue[];
  bases: { base: string; status: 'ready' | 'held' | 'already-typed'; rows: number }[];
  stages: { row: string; path: string; project: string; archived: boolean; revision?: string }[];
}
interface CurrentRow {
  base: string;
  row: string;
  path: string;
  text: string;
  fm: Record<string, unknown>;
}
interface CurrentField {
  path: string;
  raw: Record<string, unknown>;
  field: FieldSchema;
}
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const safeNoteField = (field: FieldSchema) => {
  const prop = noteKey(field.prop);
  return !!prop && !SERVICE_KEYS.has(prop) && prop !== MILESTONE_KEY;
};
/** Refuse JSON tokens that a whole-object JSON writer could silently round, normalize or deduplicate. */
function exactJson(source: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(source);
    if (!object(parsed)) return null;
    let compact = '',
      quoted = false,
      escaped = false;
    for (const char of source) {
      if (quoted) {
        compact += char;
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') {
        quoted = true;
        compact += char;
      } else if (!/\s/.test(char)) compact += char;
    }
    return compact === JSON.stringify(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const originalFiles = (plan: PureLinearImportPlan) =>
  new Map(plan.writes.map((write) => [write.path, write.desired]));
export async function milestoneInventoryDigest(files: Readonly<Record<string, string>>): Promise<string> {
  const entries = await Promise.all(
    Object.entries(files)
      .sort(([a], [b]) => compare(a, b))
      .map(async ([path, text]) => [path, await sha256Hex(text)]),
  );
  return sha256Hex(stableJson(entries));
}
/** Current state owns assignments. This function never writes a file, changes a map or consults labels for identity. */
export async function planLegacyMilestones(input: {
  prior: PureLinearImportPlan;
  currentFiles: Readonly<Record<string, string>>;
  /** The filesystem reader must account for every current participant, extra base and unreadable entry. */
  currentComplete: boolean;
  text: MilestoneCompatibilityTextPort;
  correspondence?: MilestoneCorrespondence;
}): Promise<MilestoneCompatibilityPlan> {
  const { prior, currentFiles, text } = input;
  const currentDigest = await milestoneInventoryDigest(currentFiles),
    priorPlanDigest = await sha256Hex(stableJson(prior)),
    plan: MilestoneCompatibilityPlan = {
      v: 1,
      kind: 'linear-milestone-adoption',
      workspace: prior.workspace,
      sourceRun: prior.run,
      exportDigest: prior.exportDigest,
      priorPlanDigest,
      currentDigest,
      afterDigest: currentDigest,
      status: 'partial',
      writes: [],
      preserve: await Promise.all(
        Object.entries(currentFiles).map(async ([path, before]) => ({
          path,
          before,
          sha256: await sha256Hex(before),
        })),
      ),
      issues: [],
      bases: [],
      stages: [],
    },
    original = originalFiles(prior),
    t = importTranslator(prior.language ?? 'ru'),
    issues = plan.issues,
    proposed = new Map<string, string>();
  const fail = (code: string, detail: Omit<MilestoneCompatibilityIssue, 'code'> = {}) =>
    issues.push({ code, ...detail });
  if (!input.currentComplete) {
    fail('legacy-current-inventory-incomplete');
    return plan;
  }
  if (prior.facts.milestones) {
    fail('already-native-import');
    return plan;
  }
  if (input.correspondence && input.correspondence.currentDigest !== currentDigest) {
    fail('correspondence-before-conflict');
    return plan;
  }
  const docs = prior.facts.bases.find((base) => base.kind === 'documents'),
    projects = prior.facts.bases.find((base) => base.kind === 'projects');
  if (!docs || !projects) {
    fail('legacy-catalog-missing');
    return plan;
  }
  for (const [path, source] of Object.entries(currentFiles)) {
    if (!/^__buba-data\/bases\/[^/]+\/base\.json$/.test(path) || path === docs.path) continue;
    try {
      const raw: unknown = JSON.parse(source),
        catalog = object(object(raw)?.milestoneCatalog);
      if (catalog?.projectsBase === projects.id) {
        fail('legacy-other-catalog-conflict', { path });
        return plan;
      }
    } catch {
      fail('legacy-base-inventory-unreadable', { path });
      return plan;
    }
  }
  const participants = prior.facts.bases.filter((base) =>
      ['tasks', 'projects', 'documents'].includes(base.kind),
    ),
    bases = new Map<
      string,
      { path: string; raw: Record<string, unknown>; info: NonNullable<ReturnType<typeof parseBase>> }
    >(),
    fields = new Map<string, Map<string, CurrentField>>(),
    rows = new Map<string, Map<string, CurrentRow>>(),
    held = new Set<string>(),
    usedIds = new Set<string>(),
    allRows = new Map<string, CurrentRow>();
  for (const base of participants) {
    usedIds.add(base.id);
    const raw = exactJson(currentFiles[base.path] ?? ''),
      info = raw && parseBase(raw, base.id);
    if (!raw || !info) {
      fail('legacy-base-unreadable', { base: base.id, path: base.path });
      held.add(base.id);
      continue;
    }
    const baseVersion = raw.version ?? 1;
    if (
      typeof baseVersion !== 'number' ||
      !Number.isSafeInteger(baseVersion) ||
      baseVersion < 1 ||
      baseVersion > 4
    ) {
      fail('legacy-base-format', { base: base.id, path: base.path });
      held.add(base.id);
      continue;
    }
    bases.set(base.id, { path: base.path, raw, info });
    const ownFields = new Map<string, CurrentField>(),
      ownRows = new Map<string, CurrentRow>();
    fields.set(base.id, ownFields);
    rows.set(base.id, ownRows);
    for (const [path, source] of Object.entries(currentFiles)) {
      if (path.startsWith(`${basePaths(base.id).schema}/`) && path.endsWith('.json')) {
        const data = exactJson(source),
          field = data && parseField(data);
        if (!data || !field || path !== fieldPath(base.id, field.id) || ownFields.has(field.id)) {
          fail('legacy-schema-unreadable', { base: base.id, path });
          held.add(base.id);
          continue;
        }
        const version = data.version ?? 1;
        if (
          typeof version !== 'number' ||
          !Number.isSafeInteger(version) ||
          version < 1 ||
          version > 3 ||
          (version === 3 && !field.milestone)
        ) {
          fail('legacy-schema-format', { base: base.id, path });
          held.add(base.id);
          continue;
        }
        ownFields.set(field.id, { path, raw: data, field });
        usedIds.add(field.id);
      }
      if (!path.startsWith(`${basePaths(base.id).rows}/`) || !path.endsWith('.md')) continue;
      const parsed = text.read(source),
        id = parsed.ok ? parsed.frontmatter['buba-id'] : undefined;
      if (!parsed.ok || !isId(id)) {
        fail(parsed.ok ? 'legacy-row-identity' : parsed.code, { base: base.id, path });
        held.add(base.id);
        continue;
      }
      const row = { base: base.id, row: id, path, text: source, fm: parsed.frontmatter },
        duplicate = allRows.get(id);
      if (path !== rowPath(base.id, id)) {
        fail('legacy-noncanonical-row-path', { base: base.id, row: id, path });
        held.add(base.id);
        continue;
      }
      const format = rowFormat(parsed.frontmatter);
      if (format === 'unreadable' || (typeof format === 'number' && format > 4)) {
        fail('legacy-row-format', { base: base.id, row: id, path });
        held.add(base.id);
        continue;
      }
      if (duplicate) {
        fail('legacy-duplicate-row', { base: base.id, row: id, path });
        held.add(base.id);
        held.add(duplicate.base);
        continue;
      }
      ownRows.set(id, row);
      allRows.set(id, row);
      usedIds.add(id);
    }
  }
  const originalField = (base: string, prop: string, type: string): CurrentField | undefined => {
    const fact = prior.facts.bases.find((item) => item.id === base);
    const found = (fact?.fields ?? []).flatMap((id) => {
      const path = fieldPath(base, id),
        source = original.get(path),
        raw = source && exactJson(source),
        field = raw && parseField(raw);
      return raw && field && field.prop === prop && field.type === type ? [{ path, raw, field }] : [];
    });
    return found.length === 1 ? found[0] : undefined;
  };
  const ownerOriginal = originalField(docs.id, 'note.Project', 'relation'),
    owner = ownerOriginal && fields.get(docs.id)?.get(ownerOriginal.field.id),
    dueOriginal = originalField(docs.id, 'note.Due', 'date'),
    due = dueOriginal && fields.get(docs.id)?.get(dueOriginal.field.id),
    archiveOriginal = originalField(docs.id, 'note.Archived', 'checkbox'),
    archive = archiveOriginal && fields.get(docs.id)?.get(archiveOriginal.field.id),
    docsBase = bases.get(docs.id),
    projectsBase = bases.get(projects.id);
  if (
    held.has(docs.id) ||
    held.has(projects.id) ||
    !docsBase ||
    !projectsBase ||
    projectsBase.info.template !== 'projects' ||
    !projectsBase.info.role ||
    docsBase.info.role ||
    !owner ||
    owner.field.type !== 'relation' ||
    owner.field.reverseOf ||
    owner.field.target !== projects.id ||
    !safeNoteField(owner.field) ||
    !archive ||
    !safeNoteField(archive.field) ||
    newerField(owner.field) ||
    archive.field.type !== 'checkbox' ||
    newerField(archive.field)
  ) {
    fail('legacy-catalog-binding');
    return plan;
  }
  const ownerKey = noteKey(owner.field.prop)!,
    archiveKey = noteKey(archive.field.prop)!;
  const patch = (
    row: CurrentRow,
    changes: { key: string; value: unknown }[],
    target: Map<string, string>,
  ): boolean => {
    if (!changes.length) return true;
    const result = text.patch(row.text, changes);
    if (!result.ok || result.before !== row.text) {
      fail(result.ok ? 'legacy-patch-before-conflict' : result.code, {
        base: row.base,
        row: row.row,
        path: row.path,
      });
      return false;
    }
    if (result.after !== row.text) target.set(row.path, result.after);
    return true;
  };
  const writeJson = (path: string, raw: Record<string, unknown>, target: Map<string, string>) => {
    const source = currentFiles[path],
      eol = source?.includes('\r\n') ? '\r\n' : '\n',
      desired = JSON.stringify(raw, null, 2).replace(/\n/g, eol) + eol;
    if (source === undefined || JSON.stringify(exactJson(source)) !== JSON.stringify(raw))
      target.set(path, desired);
  };
  const resolve = (link: string, targetBase: string): MilestoneRef | null => {
    const target =
      allRows.get(link) ??
      [...allRows.values()].find((row) => row.path === link || row.path.slice(0, -3) === link);
    return target?.base === targetBase ? { baseId: target.base, rowId: target.row } : null;
  };
  const refOf = (row: CurrentRow, field: FieldSchema): MilestoneRef | null => {
    const key = noteKey(field.prop),
      value = key ? row.fm[key] : undefined,
      values = Array.isArray(value) ? value : [value];
    if (values.length !== 1 || typeof values[0] !== 'string' || !/^\[\[[^\]\r\n]+\]\]$/.test(values[0]))
      return null;
    const link = parseLink(values[0]);
    return link && field.target ? resolve(link.path, field.target) : null;
  };
  const untouchedOmission = (
    row: CurrentRow,
    originalKey: string,
    originalField: FieldSchema,
  ): MilestoneRef | null => {
    const entry = prior.mapping.ids[originalKey],
      source = entry?.path ? original.get(entry.path) : undefined,
      fm = source && importedFrontmatter(source),
      metadata = fm && object(fm.linearSource),
      raw = metadata && object(metadata.raw),
      originalKeyName = noteKey(originalField.prop);
    if (
      !entry ||
      entry.row !== row.row ||
      row.text !== source ||
      !fm ||
      !raw ||
      !originalKeyName ||
      Object.hasOwn(fm, originalKeyName) ||
      (!raw.archivedAt && raw.trashed !== true)
    )
      return null;
    const projectId = typeof raw.project === 'string' ? raw.project : object(raw.project)?.id,
      project = typeof projectId === 'string' ? prior.mapping.ids[`Project:${projectId}`] : undefined,
      current = project?.row ? allRows.get(project.row) : undefined;
    return current?.base === projects.id ? { baseId: current.base, rowId: current.row } : null;
  };
  const stages = new Map<
      string,
      {
        row: CurrentRow;
        owner: MilestoneRef;
        archived: boolean;
        marker: boolean;
        revision?: string;
        order: number;
        created: string;
      }
    >(),
    stageKeys = new Map<string, string>();
  for (const fact of prior.facts.rows.filter((row) => row.key.startsWith('ProjectMilestone:'))) {
    const current = rows.get(docs.id)?.get(fact.row),
      metadata = current && object(current.fm.linearSource),
      originalText = original.get(fact.path),
      originalFm = originalText === undefined ? null : importedFrontmatter(originalText),
      originalMetadata = originalFm && object(originalFm.linearSource);
    if (
      !current ||
      !metadata ||
      metadata.id !== fact.key.slice('ProjectMilestone:'.length) ||
      metadata.workspace !== prior.workspace ||
      metadata.type !== 'ProjectMilestone' ||
      metadata.sourceHash !== originalMetadata?.sourceHash
    ) {
      fail('legacy-stage-identity', { row: fact.row, path: current?.path ?? fact.path });
      held.add(docs.id);
      continue;
    }
    const changes: { key: string; value: unknown }[] = [],
      candidate = { ...current.fm };
    let project = refOf(current, owner.field);
    if (!project) {
      project = untouchedOmission(current, fact.key, ownerOriginal.field);
      if (project) {
        candidate[ownerKey] = rowLink(project.rowId, titleOf(allRows.get(project.rowId)!.fm, project.rowId));
        changes.push({ key: ownerKey, value: candidate[ownerKey] });
      }
    }
    const existing = readMilestoneMarker(current.fm[MILESTONE_KEY]),
      marked = rowFormat(current.fm) === 4 && existing !== null;
    if (!project || (Object.hasOwn(current.fm, MILESTONE_KEY) && !marked)) {
      fail('legacy-stage-owner-or-marker', { row: fact.row, path: current.path });
      held.add(docs.id);
      continue;
    }
    const archivedValue = current.fm[archiveKey];
    if (
      !marked &&
      archivedValue !== undefined &&
      archivedValue !== null &&
      typeof archivedValue !== 'boolean'
    ) {
      fail('legacy-stage-archive-value', { row: fact.row, path: current.path });
      held.add(docs.id);
      continue;
    }
    const isArchived = marked ? existing?.archived === true : archivedValue === true;
    const revision = marked
      ? existing?.revision
      : await initialMilestoneRevision({
          catalogBase: docs.id,
          rowId: current.row,
          owner: project,
          archived: isArchived,
        });
    try {
      const next = milestoneRowData(candidate, {
        v: 1,
        ...(isArchived ? { archived: true } : {}),
        ...(revision ? { revision } : {}),
      });
      if (!validateStageOwner(next, owner.field, resolve)) throw new Error('owner');
      if (!marked)
        changes.push(
          { key: MILESTONE_KEY, value: next[MILESTONE_KEY] },
          { key: 'buba-row-format', value: 4 },
        );
    } catch {
      fail('legacy-stage-protection', { row: fact.row, path: current.path });
      held.add(docs.id);
      continue;
    }
    const raw = originalMetadata && object(originalMetadata.raw);
    stages.set(current.row, {
      row: current,
      owner: project,
      archived: isArchived,
      marker: marked,
      ...(revision ? { revision } : {}),
      order: typeof raw?.sortOrder === 'number' ? raw.sortOrder : 0,
      created: typeof originalMetadata?.createdAt === 'string' ? originalMetadata.createdAt : '',
    });
    stageKeys.set(fact.key, current.row);
    if (!patch(current, changes, proposed)) held.add(docs.id);
  }
  if (held.has(docs.id)) return plan;
  for (const current of rows.get(docs.id)?.values() ?? []) {
    if (stages.has(current.row) || rowFormat(current.fm) !== 4 || !Object.hasOwn(current.fm, MILESTONE_KEY))
      continue;
    const marker = readMilestoneMarker(current.fm[MILESTONE_KEY]),
      project = validateStageOwner(current.fm, owner.field, resolve);
    if (!docsBase.info.milestoneCatalog || !marker || !project || !allRows.has(project.rowId)) {
      fail('legacy-unproven-marked-stage', { row: current.row, path: current.path });
      return plan;
    }
    stages.set(current.row, {
      row: current,
      owner: project,
      archived: marker.archived === true,
      marker: true,
      ...(marker.revision ? { revision: marker.revision } : {}),
      order: 0,
      created: typeof current.fm['buba-created'] === 'string' ? current.fm['buba-created'] : '',
    });
  }
  const initialHistory = legacyMilestoneInitialHistory({
    prior,
    current: currentFiles,
    catalog: docs.id,
    stages: [...stages.values()].flatMap((stage) =>
      !stage.marker && stage.revision
        ? [{ row: stage.row.row, archived: stage.archived, revision: stage.revision }]
        : [],
    ),
  });
  if (!initialHistory.ok) {
    fail('legacy-stage-initial-history', { base: docs.id, path: initialHistory.path });
    return plan;
  }
  for (const [path, source] of initialHistory.files) proposed.set(path, source);
  const byProject = new Map<string, typeof stages extends Map<string, infer T> ? T[] : never>();
  for (const stage of stages.values()) {
    const list = byProject.get(stage.owner.rowId) ?? [];
    list.push(stage);
    byProject.set(stage.owner.rowId, list);
  }
  for (const list of byProject.values()) {
    if (list.some((stage) => Object.hasOwn(stage.row.fm, RANK_KEY))) {
      if (list.some((stage) => Object.hasOwn(stage.row.fm, RANK_KEY) && !isRank(stage.row.fm[RANK_KEY]))) {
        fail('legacy-stage-order');
        return plan;
      }
      continue;
    }
    list.sort(
      (a, b) => a.order - b.order || a.created.localeCompare(b.created) || a.row.row.localeCompare(b.row.row),
    );
    for (const [index, stage] of list.entries()) {
      const originalRow = stage.row,
        previous = proposed.get(originalRow.path),
        parsed = previous ? text.read(previous) : null;
      if (stage.marker) continue;
      const source = previous ?? originalRow.text,
        updated = { ...originalRow, text: source, fm: parsed?.ok ? parsed.frontmatter : originalRow.fm };
      if (
        !patch(updated, [{ key: RANK_KEY, value: keyAtEnd(index.toString(36).padStart(14, '0')) }], proposed)
      )
        return plan;
    }
  }
  const initialCatalog = {
    v: 1,
    projectsBase: projects.id,
    ownerField: owner.field.id,
    ...(due?.field.type === 'date' && !newerField(due.field) ? { dueField: due.field.id } : {}),
  };
  const priorCatalog = docsBase.info.milestoneCatalog;
  if (
    Object.hasOwn(docsBase.raw, 'milestoneCatalog') &&
    (!priorCatalog || priorCatalog.projectsBase !== projects.id || priorCatalog.ownerField !== owner.field.id)
  ) {
    fail('legacy-existing-catalog-conflict');
    return plan;
  }
  const catalog = priorCatalog ? structuredClone(docsBase.raw.milestoneCatalog) : initialCatalog;
  const boundDue = priorCatalog?.dueField
    ? fields.get(docs.id)?.get(priorCatalog.dueField)
    : priorCatalog
      ? undefined
      : due;
  if (
    !boundDue ||
    boundDue.field.type !== 'date' ||
    newerField(boundDue.field) ||
    !safeNoteField(boundDue.field)
  )
    fail('legacy-date-unbound', { base: docs.id, field: priorCatalog?.dueField ?? dueOriginal?.field.id });
  const projectFields = fields.get(projects.id)!;
  const taggedProjectFields = [...projectFields.values()].filter(
    (item) => item.field.milestone || Object.hasOwn(item.field, 'unreadMilestone'),
  );
  if (taggedProjectFields.length > 1) {
    fail('legacy-project-property-conflict');
    return plan;
  }
  let projectField = projectsBase.info.role?.fields.milestone
    ? projectFields.get(projectsBase.info.role.fields.milestone)
    : taggedProjectFields[0];
  if (projectsBase.info.role?.fields.milestone && !projectField) {
    fail('legacy-project-property-conflict');
    return plan;
  }
  if (
    projectField &&
    (projectField.field.milestone?.side !== 'project' ||
      projectField.field.target !== docs.id ||
      projectField.field.reverseOf !== owner.field.id ||
      projectField.field.limit ||
      !safeNoteField(projectField.field))
  ) {
    fail('legacy-project-property-conflict');
    return plan;
  }
  if (!projectField) {
    let suffix = 0,
      id: string;
    do {
      id = seededId(
        0,
        `linear:${prior.workspace}:Field:${projects.id}:Milestones${suffix ? `:${suffix}` : ''}`,
      );
      suffix++;
    } while (usedIds.has(id));
    const props = new Set([...projectFields.values()].map((item) => item.field.prop));
    let prop = 'note.Milestones',
      count = 1;
    while (props.has(prop)) prop = `note.LinearMilestones${count++ === 1 ? '' : count - 1}`;
    const label = [...projectFields.values()].some((item) => item.field.label === t('milestones'))
      ? `${t('milestones')} · Linear`
      : t('milestones');
    const raw = {
      id,
      prop,
      type: 'relation',
      label,
      target: docs.id,
      reverseOf: owner.field.id,
      milestone: { v: 1, side: 'project' },
      version: 3,
    };
    projectField = { path: fieldPath(projects.id, id), raw, field: parseField(raw)! };
    writeJson(projectField.path, raw, proposed);
  }
  const nextDocs = structuredClone(docsBase.raw),
    nextProjects = structuredClone(projectsBase.raw);
  nextDocs.milestoneCatalog = catalog;
  nextDocs.version = 4;
  if (!object(nextProjects.role) || !object(object(nextProjects.role)!.fields)) {
    fail('legacy-project-role');
    return plan;
  }
  object(object(nextProjects.role)!.fields)!.milestone = projectField.field.id;
  nextProjects.version = 4;
  writeJson(docsBase.path, nextDocs, proposed);
  writeJson(projectsBase.path, nextProjects, proposed);
  if (
    (proposed.has(docsBase.path) && baseRefusal(docsBase.info, 'structure-write')) ||
    (proposed.has(projectsBase.path) && baseRefusal(projectsBase.info, 'structure-write'))
  ) {
    fail('legacy-catalog-structure-held');
    return plan;
  }
  const observedChoices = new Set<string>();
  for (const fact of prior.facts.bases.filter((base) => base.kind === 'tasks')) {
    const start = issues.length,
      base = bases.get(fact.id),
      originals = originalField(fact.id, 'note.Milestone', 'select'),
      field = originals && fields.get(fact.id)?.get(originals.field.id),
      ownRows = rows.get(fact.id),
      roleProject = base?.info.role?.fields.project,
      project = roleProject && fields.get(fact.id)?.get(roleProject),
      changes = new Map<string, string>();
    const nativeField =
      field?.field.type === 'relation' &&
      field.field.milestone?.side === 'task' &&
      field.field.target === docs.id &&
      field.field.limit === 'one' &&
      !field.field.reverseOf;
    const already = nativeField && base?.info.role?.fields.milestone === field.field.id;
    const taggedTaskFields = [...(fields.get(fact.id)?.values() ?? [])].filter(
      (item) => item.field.milestone || Object.hasOwn(item.field, 'unreadMilestone'),
    );
    if (
      taggedTaskFields.length > 1 ||
      (taggedTaskFields.length === 1 && taggedTaskFields[0]!.field.id !== field?.field.id)
    )
      fail('legacy-task-property-conflict', { base: fact.id });
    if (
      held.has(fact.id) ||
      !base ||
      base.info.template !== 'tasks' ||
      !field ||
      !ownRows ||
      !project ||
      project.field.type !== 'relation' ||
      project.field.reverseOf ||
      !safeNoteField(project.field) ||
      !safeNoteField(field.field) ||
      project.field.target !== projects.id ||
      (!nativeField && field.field.type !== 'select') ||
      (!nativeField && newerField(field.field)) ||
      (!already && baseRefusal(base.info, 'structure-write'))
    )
      fail('legacy-task-binding', { base: fact.id, field: originals?.field.id });
    if (field) {
      try {
        milestoneFieldSchema('task', { id: field.field.id, prop: field.field.prop, catalogBase: docs.id });
      } catch {
        fail('legacy-task-property-protected', { base: fact.id, field: field.field.id });
      }
    }
    const prop = field && noteKey(field.field.prop),
      projectProp = project && noteKey(project.field.prop);
    if (
      prop &&
      field &&
      fields.get(fact.id) &&
      [...fields.get(fact.id)!.values()].some(
        (candidate) => candidate.field.id !== field.field.id && candidate.field.prop === field.field.prop,
      )
    )
      fail('legacy-task-property-shared', { base: fact.id, field: field.field.id });
    const bindingReady = issues.length === start;
    if (!nativeField && field && base && ownRows && prop) {
      for (const option of Array.isArray(field.raw.options) ? field.raw.options : []) {
        const data = object(option),
          metadata = object(data?.linearSource),
          name = typeof data?.name === 'string' ? data.name : JSON.stringify(option);
        const known =
          metadata?.type === 'ProjectMilestone' &&
          metadata.workspace === prior.workspace &&
          typeof metadata.id === 'string' &&
          stageKeys.has(`ProjectMilestone:${metadata.id}`);
        const users = [...ownRows.values()].filter((row) => row.fm[prop] === name);
        const resolved =
          users.length > 0 &&
          users.every((row) => Object.hasOwn(input.correspondence?.choices ?? {}, row.row));
        if (!known && !resolved)
          fail('legacy-manual-option-unresolved', {
            base: fact.id,
            baseName: base.info.name,
            field: field.field.id,
            fieldName: field.field.label ?? prop,
            path: field.path,
            value: name,
          });
      }
      if (!isEmpty(field.raw.default))
        fail('legacy-default-unresolved', {
          base: fact.id,
          baseName: base.info.name,
          field: field.field.id,
          fieldName: field.field.label ?? prop,
          path: field.path,
          value:
            typeof field.raw.default === 'string' ? field.raw.default : JSON.stringify(field.raw.default),
        });
    }
    if (bindingReady && prop && projectProp && field && project && base && ownRows) {
      const existingSelection = (value: unknown): string | null | undefined => {
        if (isEmpty(value)) return null;
        if (nativeField && typeof value === 'string' && /^\[\[[^\]\r\n]+\]\]$/.test(value)) {
          const link = parseLink(value);
          return link ? resolve(link.path, docs.id)?.rowId : undefined;
        }
        if (typeof value !== 'string') return undefined;
        const options = Array.isArray(field.raw.options)
          ? field.raw.options.filter((item) => object(item)?.name === value)
          : [];
        const identities = options.map((option) => {
          const metadata = object(object(option)?.linearSource);
          return metadata?.type === 'ProjectMilestone' &&
            metadata.workspace === prior.workspace &&
            typeof metadata.id === 'string'
            ? stageKeys.get(`ProjectMilestone:${metadata.id}`)
            : undefined;
        });
        return identities.length && identities.every((id) => id !== undefined && id === identities[0])
          ? identities[0]
          : undefined;
      };
      for (const current of ownRows.values()) {
        const value = current.fm[prop],
          choice = input.correspondence?.choices[current.row],
          delta: { key: string; value: unknown }[] = [];
        if (choice) observedChoices.add(current.row);
        let taskProject = refOf(current, project.field);
        if (choice && Object.hasOwn(choice, 'project')) {
          const target = typeof choice.project === 'string' ? allRows.get(choice.project) : undefined;
          taskProject = target?.base === projects.id ? { baseId: target.base, rowId: target.row } : null;
          if (choice.project !== null && !taskProject) {
            fail('legacy-correspondence-project', { base: fact.id, row: current.row, path: current.path });
            continue;
          }
          delta.push({
            key: projectProp,
            value: taskProject
              ? rowLink(taskProject.rowId, titleOf(allRows.get(taskProject.rowId)!.fm, taskProject.rowId))
              : undefined,
          });
        }
        const previous = existingSelection(value),
          selected = choice ? choice.stage : previous;
        const stage = typeof selected === 'string' ? stages.get(selected) : undefined;
        if (
          selected &&
          !taskProject &&
          !choice &&
          originals &&
          project.field.id === originalField(fact.id, 'note.Project', 'relation')?.field.id
        ) {
          const oldKey = prior.facts.rows.find((row) => row.row === current.row)?.key;
          if (oldKey)
            taskProject = untouchedOmission(
              current,
              oldKey,
              originalField(fact.id, 'note.Project', 'relation')!.field,
            );
          if (taskProject)
            delta.push({
              key: projectProp,
              value: rowLink(
                taskProject.rowId,
                titleOf(allRows.get(taskProject.rowId)!.fm, taskProject.rowId),
              ),
            });
        }
        if (
          selected === undefined ||
          (selected !== null && (!stage || !validateTaskMilestone(taskProject, stage.owner))) ||
          (choice && stage?.archived && previous !== stage.row.row) ||
          (!taskProject && !isEmpty(current.fm[projectProp]) && !(choice && Object.hasOwn(choice, 'project')))
        ) {
          fail('legacy-assignment-unresolved', {
            base: fact.id,
            row: current.row,
            path: current.path,
            field: field.field.id,
            ...(typeof value === 'string' ? { value } : {}),
            candidates: [...stages.values()]
              .filter((stage) => !stage.archived && taskProject?.rowId === stage.owner.rowId)
              .map((stage) => ({
                row: stage.row.row,
                title: titleOf(stage.row.fm, stage.row.row),
                project: stage.owner.rowId,
              })),
          });
          continue;
        }
        const currentNativeLink =
          nativeField && typeof value === 'string' && /^\[\[[^\]\r\n]+\]\]$/.test(value) && selected !== null;
        if (currentNativeLink && !choice && rowFormat(current.fm) === 4 && !delta.length) continue;
        if (selected !== null || Object.hasOwn(current.fm, prop) || delta.length) {
          if (baseRefusal(base.info, 'row-write')) {
            fail('legacy-task-row-held', { base: fact.id, row: current.row, path: current.path });
            continue;
          }
          try {
            milestoneAssignmentData(current.fm);
          } catch {
            fail('legacy-task-protection', { base: fact.id, row: current.row, path: current.path });
            continue;
          }
          if (!currentNativeLink || choice)
            delta.push({
              key: prop,
              value: stage ? rowLink(stage.row.row, titleOf(stage.row.fm, stage.row.row)) : undefined,
            });
          delta.push({ key: 'buba-row-format', value: 4 });
        }
        patch(current, delta, changes);
      }
      if (!nativeField) {
        const nextField = structuredClone(field.raw);
        Object.assign(nextField, {
          type: 'relation',
          target: docs.id,
          limit: 'one',
          milestone: { v: 1, side: 'task' },
          version: 3,
        });
        delete nextField.options;
        delete nextField.default;
        delete nextField.reverseOf;
        writeJson(field.path, nextField, changes);
      }
      if (!already) {
        const nextBase = structuredClone(base.raw),
          role = object(nextBase.role),
          roleFields = object(role?.fields);
        if (
          !roleFields ||
          (Object.hasOwn(roleFields, 'milestone') && roleFields.milestone !== field.field.id)
        )
          fail('legacy-task-role-conflict', { base: fact.id });
        else {
          roleFields.milestone = field.field.id;
          nextBase.version = 4;
          writeJson(base.path, nextBase, changes);
        }
      }
    }
    const blocked = issues.length > start;
    plan.bases.push({
      base: fact.id,
      status: blocked ? 'held' : already ? 'already-typed' : 'ready',
      rows: ownRows?.size ?? 0,
    });
    if (!blocked) for (const [path, desired] of changes) proposed.set(path, desired);
  }
  for (const row of Object.keys(input.correspondence?.choices ?? {}))
    if (!observedChoices.has(row)) {
      fail('legacy-correspondence-row', { row });
      return plan;
    }
  for (const [path, desired] of [...proposed].sort(([a], [b]) => a.localeCompare(b))) {
    const before = currentFiles[path] ?? null;
    plan.writes.push({
      path,
      before,
      beforeSha256: before === null ? null : await sha256Hex(before),
      desired,
      sha256: await sha256Hex(desired),
    });
  }
  plan.stages = [...stages.values()]
    .map((stage) => ({
      row: stage.row.row,
      path: stage.row.path,
      project: stage.owner.rowId,
      archived: stage.archived,
      ...(stage.revision ? { revision: stage.revision } : {}),
    }))
    .sort((a, b) => a.row.localeCompare(b.row));
  plan.afterDigest = await milestoneInventoryDigest({
    ...currentFiles,
    ...Object.fromEntries(plan.writes.map((write) => [write.path, write.desired])),
  });
  plan.status = issues.length ? 'partial' : 'complete';
  return plan;
}
