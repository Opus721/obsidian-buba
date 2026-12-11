import { importTranslator } from '../../i18n/dict/linear-import.ts';
import { currentLanguage } from '../../i18n/index.ts';
import type { BaseInfo } from '../../bases/base.ts';
import type { FieldSchema, FieldType, SelectOption } from '../../bases/fields.ts';
import { seededId } from '../../bases/ids.ts';
import { rowLink } from '../../bases/links.ts';
import {
  milestoneAssignmentData,
  milestoneFieldSchema,
  milestoneRowData,
  validateStageOwner,
  validateTaskMilestone,
} from '../../bases/milestone.ts';
import { keyAtEnd, RANK_KEY } from '../../bases/rank.ts';
import { isPrefix, parseNumberText, NUMBER_KEY } from '../../bases/log/numbers.ts';
import { basePaths, fieldPath, rowPath } from '../../bases/paths.ts';
import { personPath, type Person } from '../../bases/people.ts';
import { newRowFrontmatter, EDITED_KEY, CREATED_BY_KEY } from '../../bases/row.ts';
import type {
  LinearImportDiagnostic,
  LinearImportFacts,
  LinearImportInput,
  LinearImportMapping,
  PreparedLinearObject,
} from './types.ts';
import { linearSourceUsage } from './usage.ts';

export const IMPORT_DEVICE = 'linear00';
export const word = (value: unknown): string => (typeof value === 'string' ? value : '');
export const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
export const ref = (value: unknown): string => (typeof value === 'string' ? value : word(object(value)?.id));
export const archived = (node: Record<string, unknown>): boolean =>
  !!node.archivedAt || node.trashed === true;

export interface ImportBase {
  id: string;
  kind: 'tasks' | 'projects' | 'areas' | 'documents';
  info: BaseInfo;
  fields: FieldSchema[];
  slots: Record<string, FieldSchema>;
  source?: PreparedLinearObject;
  prefix?: string;
}
export interface ImportRow {
  source: PreparedLinearObject;
  base: ImportBase;
  id: string;
  path: string;
  fm: Record<string, unknown>;
  body: string;
  bodyParts: string[];
  records: Set<string>;
}
export interface ImportModel {
  bases: ImportBase[];
  rows: Map<string, ImportRow>;
  targetRows: Map<string, ImportRow>;
  people: Map<string, Person>;
  sources: Map<string, PreparedLinearObject>;
  cycles: Map<string, { base: ImportBase; metadata: Record<string, unknown> }>;
  mapping: LinearImportMapping;
  facts: LinearImportFacts;
  errors: LinearImportDiagnostic[];
  warnings: LinearImportDiagnostic[];
}

export function linearSource(source: PreparedLinearObject, workspace: string): Record<string, unknown> {
  return {
    v: 1,
    workspace,
    type: source.type,
    id: source.id,
    url: word(source.node.url),
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    ...(source.node.archivedAt ? { archivedAt: source.node.archivedAt } : {}),
    sourceHash: source.sourceHash,
    raw: source.node,
    memberships: source.memberships ?? [],
    connections: source.connections,
  };
}

/** Current team keys take precedence. An otherwise unknown former key must have a single
 * destination team before it can refer to local numbers across that team's whole base. */
export function importPrefixOwners(
  teamKeys: ReadonlyMap<string, string>,
  issues: Iterable<Record<string, unknown>>,
): ReadonlyMap<string, string> {
  const owners = new Map(teamKeys);
  const ambiguous = new Set<string>();
  for (const issue of issues) {
    if (!Array.isArray(issue.previousIdentifiers)) continue;
    const team = ref(issue.team);
    for (const address of issue.previousIdentifiers) {
      const parsed = parseNumberText(word(address));
      if (!parsed || teamKeys.has(parsed.prefix) || ambiguous.has(parsed.prefix)) continue;
      if (owners.has(parsed.prefix) && owners.get(parsed.prefix) !== team) {
        owners.delete(parsed.prefix);
        ambiguous.add(parsed.prefix);
      } else owners.set(parsed.prefix, team);
    }
  }
  return owners;
}

/** Real Bases entities and schemas. Source UUIDs, never names, own identity and relationships. */
export function buildLinearModel(
  input: LinearImportInput,
  sources: readonly PreparedLinearObject[],
): ImportModel {
  const t = importTranslator(input.language ?? currentLanguage());
  const usage = linearSourceUsage(sources);
  const model: ImportModel = {
    bases: [],
    rows: new Map(),
    targetRows: new Map(),
    cycles: new Map(),
    people: new Map(),
    sources: new Map(sources.map((source) => [source.key, source])),
    mapping: {
      v: 1,
      workspace: input.workspace,
      exportDigest: input.exportDigest,
      ids: {},
      identifiers: {},
      urls: {},
    },
    facts: { bases: [], rows: [], people: [], relations: [], comments: [], histories: [] },
    errors: [],
    warnings: [],
  };
  const fail = (code: string, source?: PreparedLinearObject) =>
    model.errors.push({ code, ...(source ? { type: source.type, id: source.id } : {}), retryable: false });
  const used = new Set([...sources.map((source) => source.targetId), ...(input.occupiedIds ?? [])]);
  const generated = new Map<string, string>();
  const id = (seed: string): string => {
    const had = generated.get(seed);
    if (had) return had;
    let suffix = 0;
    let result: string;
    do {
      result = seededId(0, `linear:${input.workspace}:${seed}${suffix ? `:${suffix}` : ''}`);
      suffix++;
    } while (used.has(result));
    used.add(result);
    generated.set(seed, result);
    return result;
  };
  const alias = (table: Record<string, string>, value: string, key: string, source: PreparedLinearObject) => {
    if (Object.hasOwn(table, value) && table[value] !== key) fail('source-address-collision', source);
    else
      Object.defineProperty(table, value, {
        value: key,
        writable: true,
        enumerable: true,
        configurable: true,
      });
  };
  model.facts.memberships = [];
  for (const source of sources) {
    model.mapping.ids[source.key] = { sourceHash: source.sourceHash };
    for (const member of source.memberships ?? [])
      model.facts.memberships.push({ key: source.key, ...member });
  }
  const field = (
    base: ImportBase,
    slot: string,
    type: FieldType,
    label: string,
    extra: Partial<FieldSchema> = {},
  ): FieldSchema => {
    if (base.slots[slot]) return base.slots[slot];
    const result: FieldSchema = {
      id: id(`Field:${base.id}:${slot}`),
      prop: `note.${slot}`,
      type,
      label,
      ...extra,
    };
    base.fields.push(result);
    base.slots[slot] = result;
    return result;
  };
  const base = (kind: ImportBase['kind'], source?: PreparedLinearObject): ImportBase => {
    const baseId = source?.targetId ?? id(`Base:${kind}`);
    const name = source ? word(source.node.name) || source.id : t(kind);
    const info: BaseInfo = {
      id: baseId,
      name,
      created: source?.createdAt ?? '1970-01-01T00:00:00.000Z',
      history: true,
      version: 2,
      ...(kind !== 'documents' ? { template: kind, role: { fields: {} } } : {}),
      ...(source ? { extra: { linearSource: linearSource(source, input.workspace) } } : {}),
    };
    const made: ImportBase = { id: baseId, kind, info, fields: [], slots: {}, ...(source ? { source } : {}) };
    field(made, 'Archived', 'checkbox', t('archived'));
    field(made, 'Files', 'files', t('files'));
    model.bases.push(made);
    if (source) Object.assign(model.mapping.ids[source.key]!, { base: baseId, path: basePaths(baseId).json });
    return made;
  };
  const teams = sources.filter((source) => source.type === 'Team');
  const tasks = new Map<string, ImportBase>();
  const prefixOwner = new Map<string, string>();
  for (const team of teams) {
    const prefix = word(team.node.key);
    if (!isPrefix(prefix) || prefixOwner.has(prefix)) fail('team-prefix-conflict', team);
    prefixOwner.set(prefix, team.id);
    const made = base('tasks', team);
    made.prefix = prefix;
    tasks.set(team.id, made);
  }
  const numberOwners = importPrefixOwners(
    prefixOwner,
    sources.filter((source) => source.type === 'Issue').map((source) => source.node),
  );
  if (!teams.length) fail('missing-teams');
  const projects = base('projects');
  const areas = base('areas');
  const docs = base('documents');
  for (const source of sources.filter((source) => source.type === 'User' || source.type === 'ExternalUser')) {
    const rawName = word(source.node.displayName) || word(source.node.name) || source.id;
    const person: Person = {
      id: source.targetId,
      name: `${rawName} · Linear ${source.id}`,
      color: 'gray',
      kind: 'person',
      ...(archived(source.node) ? { archived: true } : {}),
      extra: { linearSource: linearSource(source, input.workspace) },
    };
    model.people.set(source.key, person);
    Object.assign(model.mapping.ids[source.key]!, { person: person.id, path: personPath(person.id) });
    model.facts.people.push({ key: source.key, person: person.id, path: personPath(person.id) });
  }
  const peopleOptions = [...model.people.values()].map((person): SelectOption => ({
    name: person.name,
    color: person.color,
  }));
  const optionNames = new Map<string, string>();
  const options = (list: PreparedLinearObject[], status = false): SelectOption[] => {
    const counts = new Map<string, number>();
    for (const source of list) {
      const name = word(source.node.name) || source.id;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return list.map((source) => {
      const plain = word(source.node.name) || source.id;
      const name = counts.get(plain)! > 1 ? `${plain} · ${source.id}` : plain;
      optionNames.set(source.key, name);
      const type = word(source.node.type).toLowerCase();
      const group = ['completed', 'canceled', 'cancelled'].includes(type)
        ? 'done'
        : ['started', 'paused', 'active'].includes(type)
          ? 'progress'
          : 'todo';
      return {
        name,
        color: word(source.node.color) || 'gray',
        ...(status
          ? {
              group,
              ...(['canceled', 'cancelled'].includes(type)
                ? { kind: 'cancelled' as const }
                : type === 'backlog'
                  ? { kind: 'backlog' as const }
                  : type === 'triage'
                    ? { kind: 'inbox' as const }
                    : {}),
            }
          : {}),
        extra: { linearSource: linearSource(source, input.workspace) },
      };
    });
  };
  const schemaSources = new Set([
    'WorkflowState',
    'ProjectStatus',
    'IssueLabel',
    'ProjectLabel',
    'InitiativeLabel',
  ]);
  const applySourceOptions = (
    base: ImportBase,
    slot: string,
    list: PreparedLinearObject[],
    status = false,
  ) => {
    const configured = field(base, slot, status ? 'status' : 'multi', status ? t('status') : t('labels'), {
      options: options(list, status),
    });
    for (const source of list)
      Object.assign(model.mapping.ids[source.key]!, {
        base: base.id,
        path: fieldPath(base.id, configured.id),
      });
    return configured;
  };
  for (const made of [...tasks.values(), projects]) {
    const states = sources.filter(
      (source) =>
        source.type === (made.kind === 'tasks' ? 'WorkflowState' : 'ProjectStatus') &&
        (made.kind !== 'tasks' ||
          ref(source.node.team) === made.source!.id ||
          source.parents.some((parent) => parent.type === 'Team' && parent.id === made.source!.id) ||
          usage.states.get(made.source!.id)?.has(source.id)),
    );
    const status = applySourceOptions(made, 'Status', states, true);
    field(made, 'SourceStatusType', 'text', t('sourceStatusType'));
    field(made, 'SourceStatusGroup', 'text', t('sourceStatusGroup'));
    const priority = field(made, 'Priority', 'priority', t('priority'));
    const due = field(made, 'Due', 'date', t('due'));
    const person = field(made, 'Assignee', 'select', made.kind === 'tasks' ? t('assignee') : t('lead'), {
      people: true,
      options: peopleOptions,
    });
    Object.assign(made.info.role!.fields, {
      status: status.id,
      priority: priority.id,
      due: due.id,
      [made.kind === 'tasks' ? 'assignee' : 'lead']: person.id,
    });
    if (made.kind === 'tasks') {
      const number = field(made, NUMBER_KEY, 'uid', t('identifier'), { prefix: made.prefix });
      const parent = field(made, 'Parent', 'relation', t('parent'), { target: made.id, limit: 'one' });
      field(made, 'Children', 'relation', t('children'), { target: made.id, reverseOf: parent.id });
      const blocks = field(made, 'Blocks', 'relation', t('blocks'), { target: made.id });
      const blocked = field(made, 'BlockedBy', 'relation', t('blockedBy'), {
        target: made.id,
        reverseOf: blocks.id,
      });
      const project = field(made, 'Project', 'relation', t('project'), { target: projects.id, limit: 'one' });
      field(made, 'Branch', 'text', t('branch'));
      field(made, 'PR', 'url', t('pullRequest'), { many: true });
      Object.assign(made.info.role!.fields, {
        number: number.id,
        parent: parent.id,
        blocks: blocks.id,
        blockedBy: blocked.id,
        project: project.id,
      });
      made.info.subitems = parent.id;
      const reverse = field(
        projects,
        `Tasks_${made.prefix}`,
        'relation',
        t('tasksForTeam', { prefix: made.prefix! }),
        {
          target: made.id,
          reverseOf: project.id,
        },
      );
      if (!projects.info.role!.fields.tasks) {
        projects.info.role!.fields.tasks = reverse.id;
        projects.info.role!.tasks = made.id;
      }
    }
  }
  const area = field(projects, 'Area', 'relation', t('areas'), { target: areas.id });
  projects.info.role!.fields.area = area.id;
  const reverseProjects = field(areas, 'Projects', 'relation', t('projects'), {
    target: projects.id,
    reverseOf: area.id,
  });
  areas.info.role!.fields.projects = reverseProjects.id;
  field(areas, 'Status', 'text', t('sourceState'));
  field(docs, 'SourceState', 'text', t('sourceState'));
  field(docs, 'Due', 'date', t('due'));
  field(docs, 'Project', 'relation', t('project'), { target: projects.id });
  field(docs, 'Area', 'relation', t('area'), { target: areas.id });
  for (const made of tasks.values())
    field(docs, `Issue_${made.prefix}`, 'relation', t('taskForTeam', { prefix: made.prefix! }), {
      target: made.id,
    });
  const labelFields = new Map<string, { slot: string; options: Map<string, string>; one: boolean }[]>();
  for (const made of [...tasks.values(), projects, areas]) {
    const labelType =
      made.kind === 'tasks' ? 'IssueLabel' : made.kind === 'projects' ? 'ProjectLabel' : 'InitiativeLabel';
    const labels = sources.filter(
      (source) =>
        source.type === labelType &&
        (made.kind !== 'tasks' ||
          !ref(source.node.team) ||
          ref(source.node.team) === made.source!.id ||
          usage.labels.get(made.source!.id)?.has(source.id)),
    );
    const groups = labels.filter((source) => source.node.isGroup === true);
    const usedGroups = new Set(groups.map((source) => source.id));
    const parts = [
      ...groups.map((group) => ({
        group,
        slot: `Labels_${group.id}`,
        children: labels.filter(
          (source) => ref(source.node.parent) === group.id && source.node.isGroup !== true,
        ),
      })),
      {
        group: undefined,
        slot: 'Labels',
        children: labels.filter(
          (source) => source.node.isGroup !== true && !usedGroups.has(ref(source.node.parent)),
        ),
      },
    ];
    const configured: { slot: string; options: Map<string, string>; one: boolean }[] = [];
    for (const part of parts) {
      const groupType = part.group?.node.groupType;
      if (part.group && groupType !== 'singleSelect' && groupType !== 'multiSelect') {
        fail('unknown-label-exclusivity', part.group);
        continue;
      }
      const one = groupType === 'singleSelect';
      const schema = field(
        made,
        part.slot,
        one ? 'select' : 'multi',
        part.group ? word(part.group.node.name) : t('labels'),
        {
          options: options(part.children),
          ...(part.group ? { extra: { linearSource: linearSource(part.group, input.workspace) } } : {}),
        },
      );
      for (const source of [...(part.group ? [part.group] : []), ...part.children]) {
        const mapping = model.mapping.ids[source.key]!;
        if (!mapping.path) Object.assign(mapping, { base: made.id, path: fieldPath(made.id, schema.id) });
      }
      configured.push({
        slot: part.slot,
        one,
        options: new Map(part.children.map((source) => [source.id, optionNames.get(source.key)!])),
      });
    }
    labelFields.set(made.id, configured);
  }
  const milestones = sources.filter((source) => source.type === 'ProjectMilestone');
  const ownerField = docs.slots.Project!;
  docs.info.milestoneCatalog = {
    v: 1,
    projectsBase: projects.id,
    ownerField: ownerField.id,
    dueField: docs.slots.Due!.id,
  };
  const projectMilestones = field(projects, 'Milestones', 'relation', t('milestones'));
  Object.assign(
    projectMilestones,
    milestoneFieldSchema('project', {
      id: projectMilestones.id,
      prop: projectMilestones.prop,
      label: projectMilestones.label,
      catalogBase: docs.id,
      ownerField: ownerField.id,
    }),
  );
  projects.info.role!.fields.milestone = projectMilestones.id;
  const taskMilestones: NonNullable<LinearImportFacts['milestones']>['tasks'] = [];
  for (const made of tasks.values()) {
    const schema = field(made, 'Milestone', 'relation', t('milestone'));
    Object.assign(
      schema,
      milestoneFieldSchema('task', {
        id: schema.id,
        prop: schema.prop,
        label: schema.label,
        catalogBase: docs.id,
      }),
    );
    made.info.role!.fields.milestone = schema.id;
    taskMilestones.push({ base: made.id, field: schema.id, projectField: made.slots.Project!.id });
  }
  model.facts.milestones = {
    v: 1,
    catalogBase: docs.id,
    projectsBase: projects.id,
    ownerField: ownerField.id,
    dueField: docs.slots.Due!.id,
    projectField: projectMilestones.id,
    tasks: taskMilestones,
  };
  const orderedMilestones = new Map<string, PreparedLinearObject[]>();
  const milestoneOwners = new Map<string, string>();
  for (const source of milestones) {
    const owners = new Set(
      [
        ref(source.node.project),
        ...source.parents.filter((parent) => parent.type === 'Project').map((parent) => parent.id),
      ].filter(Boolean),
    );
    const project = owners.size === 1 ? [...owners][0]! : '';
    if (!project) fail('milestone-owner-missing', source);
    if (
      source.node.sortOrder !== undefined &&
      (typeof source.node.sortOrder !== 'number' || !Number.isFinite(source.node.sortOrder))
    )
      fail('milestone-order-invalid', source);
    milestoneOwners.set(source.key, project);
    const list = orderedMilestones.get(project) ?? [];
    list.push(source);
    orderedMilestones.set(project, list);
  }
  const milestoneRank = new Map<string, string>();
  for (const list of orderedMilestones.values()) {
    list.sort((a, b) => {
      const first = typeof a.node.sortOrder === 'number' ? a.node.sortOrder : 0;
      const second = typeof b.node.sortOrder === 'number' ? b.node.sortOrder : 0;
      return first - second || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
    });
    list.forEach((source, index) =>
      milestoneRank.set(source.key, keyAtEnd(index.toString(36).padStart(14, '0'))),
    );
  }

  const ownerRecords = new Set(['ProjectHistory', 'InitiativeHistory', 'ProjectUpdate', 'InitiativeUpdate']);
  const adjunct = new Set([
    ...ownerRecords,
    'Cycle',
    'Comment',
    'IssueHistory',
    'IssueStateSpan',
    'IssueRelation',
    'ProjectRelation',
    'InitiativeToProject',
    'Attachment',
    'ProjectAttachment',
    'EntityExternalLink',
  ]);
  for (const source of sources) {
    if (
      ['Team', 'User', 'ExternalUser'].includes(source.type) ||
      schemaSources.has(source.type) ||
      adjunct.has(source.type)
    )
      continue;
    let target = source.type === 'Project' ? projects : source.type === 'Initiative' ? areas : docs;
    if (source.type === 'Issue') {
      const team = ref(source.node.team);
      const own = tasks.get(team);
      if (!own) {
        fail('issue-team-missing', source);
        continue;
      }
      target = own;
    }
    const title = word(source.node.title) || word(source.node.name) || `${source.type} ${source.id}`;
    let fm = newRowFrontmatter(source.targetId, Date.parse(source.createdAt), title);
    fm[EDITED_KEY] = source.updatedAt;
    fm.linearSource = linearSource(source, input.workspace);
    if (archived(source.node)) fm.Archived = true;
    if (source.type === 'ProjectMilestone') {
      fm = milestoneRowData(fm, { v: 1, ...(archived(source.node) ? { archived: true } : {}) });
      fm[RANK_KEY] = milestoneRank.get(source.key);
    }
    const creator = model.people.get(`User:${ref(source.node.creator ?? source.node.user)}`);
    if (creator) fm[CREATED_BY_KEY] = creator.name;
    else if (ref(source.node.creator ?? source.node.user)) fail('creator-source-missing', source);
    const bodyParts =
      source.type === 'Project' || source.type === 'Initiative'
        ? [
            ...new Set(
              [
                word(source.node.description),
                word(source.node.content ?? object(source.node.documentContent)?.content),
              ].filter((text) => text.length),
            ),
          ]
        : [
            word(
              source.node.description ??
                source.node.content ??
                source.node.body ??
                object(source.node.documentContent)?.content,
            ),
          ];
    const row: ImportRow = {
      source,
      base: target,
      id: source.targetId,
      path: rowPath(target.id, source.targetId),
      fm,
      body: bodyParts.join('\n\n'),
      bodyParts,
      records: new Set(),
    };
    model.rows.set(source.key, row);
    model.targetRows.set(row.id, row);
    Object.assign(model.mapping.ids[source.key]!, { base: target.id, row: row.id, path: row.path });
    if (source.node.url) alias(model.mapping.urls, word(source.node.url), source.key, source);
    model.facts.rows.push({
      key: source.key,
      base: target.id,
      row: row.id,
      path: row.path,
      archived: archived(source.node),
    });
  }
  for (const source of sources) {
    if (ownerRecords.has(source.type)) {
      const owner = attachImportRecord(model, source, input.workspace);
      if (owner && source.node.url)
        alias(model.mapping.urls, word(source.node.url), owner.source.key, source);
    } else if (source.type === 'Cycle') {
      const team = tasks.get(ref(source.node.team));
      if (!team) {
        fail('cycle-team-missing', source);
        continue;
      }
      const metadata = team.info.extra!.linearSource as Record<string, unknown>;
      const records = (metadata.records ??= []) as unknown[];
      const cycle = linearSource(source, input.workspace);
      records.push(cycle);
      model.cycles.set(source.key, { base: team, metadata: cycle });
      Object.assign(model.mapping.ids[source.key]!, { base: team.id, path: basePaths(team.id).json });
    }
  }
  const rowFor = (type: string, value: unknown, source: PreparedLinearObject): ImportRow | undefined => {
    const identity = ref(value);
    if (!identity) return undefined;
    const row = model.rows.get(`${type}:${identity}`);
    if (!row) fail('source-reference-missing', source);
    return row;
  };
  const setRelation = (
    from: ImportRow,
    to: ImportRow,
    slot: string,
    source: PreparedLinearObject,
    kind = slot,
    currentWhileArchived = false,
  ) => {
    if (archived(source.node) && !currentWhileArchived) {
      model.facts.relations.push({ from: from.id, to: to.id, kind, source: source.key, archived: true });
      const relations = model.mapping.relations ?? {};
      const list = relations[source.key] ?? [];
      if (!list.some((entry) => entry.kind === kind && entry.from.row === from.id && entry.to.row === to.id))
        list.push({
          kind,
          from: { base: from.base.id, row: from.id },
          to: { base: to.base.id, row: to.id },
          archived: true,
        });
      relations[source.key] = list;
      model.mapping.relations = relations;
      return;
    }
    let selectedSlot = slot;
    let relation = from.base.slots[slot];
    if (!relation || relation.target !== to.base.id) {
      if (from.base.kind !== 'tasks' || to.base.kind !== 'tasks') {
        fail('relation-target-type-conflict', source);
        return;
      }
      selectedSlot = `${slot}_${to.base.id}`;
      const names: Record<string, string> = {
        Parent: t('parent'),
        Blocks: t('blocks'),
        Related: t('related'),
        Duplicate: t('duplicate'),
      };
      relation = field(from.base, selectedSlot, 'relation', `${names[slot] ?? slot} · ${to.base.prefix}`, {
        target: to.base.id,
        ...(slot === 'Parent' ? { limit: 'one' as const } : {}),
      });
    }
    const reverseNames: Record<string, { slot: string; label: string; kind: string }> = {
      Parent: { slot: 'Children', label: t('children'), kind: 'children' },
      Blocks: { slot: 'BlockedBy', label: t('waiting'), kind: 'blockedBy' },
      Related: { slot: 'RelatedFrom', label: t('related'), kind: 'related' },
      Duplicate: { slot: 'Duplicates', label: t('duplicates'), kind: 'duplicates' },
    };
    const reverseSpec = reverseNames[slot];
    let reverse = to.base.fields.find(
      (candidate) =>
        candidate.type === 'relation' &&
        candidate.target === from.base.id &&
        candidate.reverseOf === relation.id &&
        (candidate.milestone?.side !== 'project' || from.source.type === 'ProjectMilestone'),
    );
    if (!reverse && reverseSpec)
      reverse = field(
        to.base,
        `${reverseSpec.slot}_${from.base.id}`,
        'relation',
        `${reverseSpec.label}${from.base.id !== to.base.id ? ` · ${from.base.prefix ?? from.base.info.name}` : ''}`,
        { target: from.base.id, reverseOf: relation.id },
      );
    const edge = {
      from: from.id,
      to: to.id,
      kind,
      source: source.key,
      field: relation.id,
    };
    model.facts.relations.push(edge);
    if (reverse)
      model.facts.relations.push({
        from: to.id,
        to: from.id,
        kind: reverseSpec?.kind ?? `${kind}-reverse`,
        source: source.key,
        field: reverse.id,
      });
    const presentations = model.mapping.relations ?? {};
    const entries = presentations[source.key] ?? [];
    if (!entries.some((entry) => entry.kind === kind && entry.from.row === from.id && entry.to.row === to.id))
      entries.push({
        kind,
        from: { base: from.base.id, row: from.id },
        to: { base: to.base.id, row: to.id },
        field: relation.id,
        ...(reverse ? { reverseField: reverse.id } : {}),
      });
    presentations[source.key] = entries;
    model.mapping.relations = presentations;
    const current = Array.isArray(from.fm[selectedSlot])
      ? (from.fm[selectedSlot] as string[])
      : typeof from.fm[selectedSlot] === 'string'
        ? [from.fm[selectedSlot] as string]
        : [];
    const link = rowLink(to.id, word(to.fm.title));
    from.fm[selectedSlot] = relation.limit === 'one' ? link : [...new Set([...current, link])];
  };
  const identifiers = new Map<string, string>();
  const numbers = new Map<string, string>();
  const rowFacts = new Map(model.facts.rows.map((fact) => [fact.key, fact]));
  const memberLabels = new Map<string, string[]>();
  for (const label of sources.filter((source) =>
    ['IssueLabel', 'ProjectLabel', 'InitiativeLabel'].includes(source.type),
  ))
    for (const parent of label.parents) {
      const key = `${parent.type}:${parent.id}`;
      const labels = memberLabels.get(key) ?? [];
      labels.push(label.id);
      memberLabels.set(key, labels);
    }
  for (const row of model.rows.values()) {
    const source = row.source;
    const node = source.node;
    if (source.type === 'Issue' || source.type === 'Project') {
      const statusType = source.type === 'Issue' ? 'WorkflowState' : 'ProjectStatus';
      const statusId = ref(source.type === 'Issue' ? node.state : node.status);
      if (statusId) {
        const name = row.base.slots.Status!.options?.find(
          (choice) => (choice.extra?.linearSource as Record<string, unknown> | undefined)?.id === statusId,
        )?.name;
        if (!name) fail('status-source-missing', source);
        else {
          row.fm.Status = name;
          const statusSource = model.sources.get(`${statusType}:${statusId}`)!;
          row.fm.SourceStatusType = word(statusSource.node.type);
          row.fm.SourceStatusGroup =
            row.base.slots.Status!.options?.find((option) => option.name === name)?.group ?? 'todo';
        }
      }
      const priority = node.priority;
      if (priority !== undefined && priority !== null && priority !== 0) {
        if (!Number.isInteger(priority) || Number(priority) < 1 || Number(priority) > 4)
          fail('invalid-priority', source);
        else row.fm.Priority = ['urgent', 'high', 'medium', 'low'][Number(priority) - 1];
      }
      const due = source.type === 'Issue' ? node.dueDate : node.targetDate;
      if (due) row.fm.Due = due;
      const personId = ref(source.type === 'Issue' ? node.assignee : node.lead);
      if (personId) {
        const person = model.people.get(`User:${personId}`);
        if (!person) fail('assignee-source-missing', source);
        else row.fm.Assignee = person.name;
      }
    }
    if (
      node.labelIds != null &&
      (!Array.isArray(node.labelIds) || node.labelIds.some((value) => typeof value !== 'string'))
    )
      fail('invalid-label-reference', source);
    const assignedIds = Array.isArray(node.labelIds)
      ? node.labelIds.filter((value): value is string => typeof value === 'string')
      : [];
    for (const assigned of new Set(
      Array.isArray(node.labelIds) ? assignedIds : (memberLabels.get(source.key) ?? []),
    )) {
      const labelType =
        source.type === 'Issue'
          ? 'IssueLabel'
          : source.type === 'Project'
            ? 'ProjectLabel'
            : 'InitiativeLabel';
      const label = model.sources.get(`${labelType}:${assigned}`);
      if (
        !label ||
        label.node.isGroup === true ||
        !(labelFields.get(row.base.id) ?? []).some((field) => field.options.has(assigned))
      )
        fail('label-source-missing', source);
    }
    for (const labels of labelFields.get(row.base.id) ?? []) {
      const ids = Array.isArray(node.labelIds)
        ? node.labelIds.filter((value): value is string => typeof value === 'string')
        : [];
      if (!Array.isArray(node.labelIds))
        for (const id of memberLabels.get(source.key) ?? []) if (!ids.includes(id)) ids.push(id);
      const values = [
        ...new Set(ids.flatMap((id) => (labels.options.get(id) ? [labels.options.get(id)!] : []))),
      ];
      if (labels.one && values.length > 1) fail('exclusive-label-conflict', source);
      if (values.length) row.fm[labels.slot] = labels.one ? values[0] : values;
    }
    if (source.type === 'Issue') {
      const current = parseNumberText(word(node.identifier));
      if (!current || current.prefix !== row.base.prefix || current.n !== node.number) {
        fail('invalid-issue-number', source);
        continue;
      }
      const claimed = `${row.base.id}:${current.n}`;
      if (numbers.has(claimed) && numbers.get(claimed) !== row.id) fail('number-conflict', source);
      numbers.set(claimed, row.id);
      row.fm[NUMBER_KEY] = current.n;
      const aliases = [
        word(row.fm.title),
        word(node.identifier),
        ...(Array.isArray(node.previousIdentifiers)
          ? node.previousIdentifiers.filter((value): value is string => typeof value === 'string')
          : []),
      ];
      row.fm.aliases = [...new Set(aliases.filter(Boolean))];
      for (const address of aliases.slice(1)) {
        const parsed = parseNumberText(address);
        if (!parsed) {
          fail('invalid-previous-identifier', source);
          continue;
        }
        const owner = identifiers.get(address);
        if (owner && owner !== row.id) fail('identifier-conflict', source);
        identifiers.set(address, row.id);
        alias(model.mapping.identifiers, address, source.key, source);
        const uid = row.base.slots[NUMBER_KEY]!;
        if (parsed.prefix !== row.base.prefix && numberOwners.get(parsed.prefix) === row.base.source!.id)
          uid.prefixPast = [...new Set([...(uid.prefixPast ?? []), parsed.prefix])].sort();
      }
      Object.assign(model.mapping.ids[source.key]!, { number: current.n });
      rowFacts.get(source.key)!.number = current.n;
      if (node.branchName) row.fm.Branch = node.branchName;
      const parent = rowFor('Issue', node.parent, source);
      if (parent) setRelation(row, parent, 'Parent', source, 'parent');
      const project = rowFor('Project', node.project, source);
      if (project) setRelation(row, project, 'Project', source, 'project', true);
      const milestone = ref(node.projectMilestone);
      if (milestone) {
        const known = model.sources.get(`ProjectMilestone:${milestone}`);
        const stage = model.rows.get(`ProjectMilestone:${milestone}`);
        const owner = known && milestoneOwners.get(known.key);
        if (!known || !stage || !project || owner !== ref(node.project))
          fail('milestone-source-missing', source);
        else {
          setRelation(row, stage, 'Milestone', source, 'milestone', true);
          row.fm = milestoneAssignmentData(row.fm);
        }
      }
    }
    if (source.type === 'Initiative' && typeof node.status === 'string') row.fm.Status = node.status;
    if (row.base === docs) {
      if (typeof node.status === 'string') row.fm.SourceState = node.status;
      if (node.targetDate) row.fm.Due = node.targetDate;
      const project =
        rowFor('Project', node.project, source) ??
        rowFor(
          'Project',
          source.parents.find((parent) => parent.type === 'Project'),
          source,
        );
      if (project)
        setRelation(
          row,
          project,
          'Project',
          source,
          source.type === 'ProjectMilestone' ? 'milestone-project' : 'document-project',
          source.type === 'ProjectMilestone',
        );
      if (source.type === 'ProjectMilestone' && !validateStageOwner(row.fm, ownerField))
        fail('milestone-owner-missing', source);
      const areaRow = rowFor('Initiative', node.initiative, source);
      if (areaRow) setRelation(row, areaRow, 'Area', source, 'document-area');
      const issue = rowFor('Issue', node.issue, source);
      if (issue) setRelation(row, issue, `Issue_${issue.base.prefix}`, source, 'document-issue');
    }
  }
  for (const source of sources.filter((item) => item.type === 'Issue' && ref(item.node.projectMilestone))) {
    const row = model.rows.get(source.key),
      stage = model.rows.get(`ProjectMilestone:${ref(source.node.projectMilestone)}`),
      project = model.rows.get(`Project:${ref(source.node.project)}`);
    if (
      row &&
      stage &&
      !validateTaskMilestone(
        project ? { baseId: project.base.id, rowId: project.id } : null,
        validateStageOwner(stage.fm, ownerField),
      )
    )
      fail('milestone-project-mismatch', source);
  }
  for (const source of sources) {
    if (source.type === 'IssueRelation') {
      const from = rowFor('Issue', source.node.issue, source);
      const to = rowFor('Issue', source.node.relatedIssue, source);
      if (!from || !to) {
        fail('relation-target-missing', source);
        continue;
      }
      const relationType = word(source.node.type);
      const slot =
        relationType === 'blocks'
          ? 'Blocks'
          : relationType === 'duplicate'
            ? 'Duplicate'
            : relationType === 'related'
              ? 'Related'
              : '';
      if (!slot) {
        fail('unknown-issue-relation', source);
        continue;
      }
      setRelation(from, to, slot, source, relationType);
      Object.assign(model.mapping.ids[source.key]!, { base: from.base.id, row: from.id, path: from.path });
      const metadata = from.fm.linearSource as Record<string, unknown>;
      const records: unknown[] = Array.isArray(metadata.records) ? metadata.records : [];
      metadata.records = [...records, linearSource(source, input.workspace)];
      from.records.add(source.key);
    } else if (source.type === 'InitiativeToProject') {
      const project = rowFor('Project', source.node.project, source);
      const initiative = rowFor('Initiative', source.node.initiative, source);
      if (project && initiative) {
        setRelation(project, initiative, 'Area', source, 'initiative-project');
        Object.assign(model.mapping.ids[source.key]!, {
          base: project.base.id,
          row: project.id,
          path: project.path,
        });
      }
    } else if (source.type === 'ProjectRelation') {
      const from = rowFor(
        ref(source.node.projectMilestone) ? 'ProjectMilestone' : 'Project',
        source.node.projectMilestone ?? source.node.project,
        source,
      );
      const to = rowFor(
        ref(source.node.relatedProjectMilestone) ? 'ProjectMilestone' : 'Project',
        source.node.relatedProjectMilestone ?? source.node.relatedProject,
        source,
      );
      if (!from || !to) {
        fail('relation-target-missing', source);
        continue;
      }
      const relationType = word(source.node.type);
      if (!relationType) {
        fail('unknown-project-relation', source);
        continue;
      }
      const slot = `ProjectRelation_${id(`Relation:${relationType}:${to.base.id}`)}`;
      if (!archived(source.node)) field(from.base, slot, 'relation', relationType, { target: to.base.id });
      setRelation(from, to, slot, source, relationType);
      Object.assign(model.mapping.ids[source.key]!, { base: from.base.id, row: from.id, path: from.path });
    }
  }
  // A project may belong to several initiatives. Nested connections and explicit edge nodes agree on IDs.
  const associations = new Map<string, boolean>();
  for (const source of sources.filter((source) => source.type === 'InitiativeToProject')) {
    const key = `${ref(source.node.project)}:${ref(source.node.initiative)}`;
    associations.set(key, (associations.get(key) ?? false) || !archived(source.node));
  }
  for (const source of sources.filter((candidate) => candidate.type === 'Initiative')) {
    const initiative = model.rows.get(source.key)!;
    for (const parent of source.parents.filter((parent) => parent.type === 'Project')) {
      const project = rowFor('Project', parent, source);
      if (project && associations.get(`${project.source.id}:${initiative.source.id}`) !== false)
        setRelation(project, initiative, 'Area', source, 'initiative-project');
    }
  }
  for (const source of sources.filter((candidate) => candidate.type === 'Project'))
    for (const parent of source.parents.filter((parent) => parent.type === 'Initiative')) {
      const project = model.rows.get(source.key)!;
      const initiative = rowFor('Initiative', parent, source);
      if (initiative && associations.get(`${project.source.id}:${initiative.source.id}`) !== false)
        setRelation(project, initiative, 'Area', source, 'initiative-project');
    }
  return model;
}

/** Unambiguous row ownership from API foreign keys plus the export's separate connection memberships. */
export function importOwner(
  model: ImportModel,
  source: PreparedLinearObject,
  visited = new Set<string>(),
): ImportRow | undefined {
  const own = model.rows.get(source.key);
  if (own) return own;
  if (visited.has(source.key)) return undefined;
  visited.add(source.key);
  const owners = new Map<string, ImportRow>();
  if (source.type === 'Comment') {
    const parent = ref(source.node.parent ?? source.node.parentId);
    const target = parent ? model.sources.get(`Comment:${parent}`) : undefined;
    if (target) {
      const row = importOwner(model, target, new Set(visited));
      if (row) owners.set(row.id, row);
    }
  }
  for (const type of [
    'Issue',
    'Project',
    'Initiative',
    'Document',
    'ProjectUpdate',
    'InitiativeUpdate',
    'Comment',
  ]) {
    const name = type[0]!.toLowerCase() + type.slice(1);
    const identity = ref(source.node[name] ?? source.node[`${name}Id`]);
    const target = identity ? model.sources.get(`${type}:${identity}`) : undefined;
    if (target) {
      const row = importOwner(model, target, new Set(visited));
      if (row) owners.set(row.id, row);
    }
  }
  // API foreign keys describe current ownership. Memberships may include historical/back-link
  // contexts (Attachment.originalIssue / issue.formerAttachments), never a second current owner.
  const memberships = source.memberships?.length
    ? source.memberships
    : source.parents.map((parent) => ({ parent, connection: undefined }));
  if (!owners.size)
    for (const membership of memberships) {
      if (!membership.parent || membership.connection?.endsWith('.formerAttachments')) continue;
      const parent = membership.parent;
      const target = model.sources.get(`${parent.type}:${parent.id}`);
      if (target) {
        const row = importOwner(model, target, new Set(visited));
        if (row) owners.set(row.id, row);
      }
    }
  if (owners.size > 1) {
    model.errors.push({ code: 'ambiguous-source-owner', type: source.type, id: source.id, retryable: false });
    return undefined;
  }
  return owners.values().next().value;
}

/** Auxiliary API records remain as exact provenance on their actual owner, not a second imitation task. */
export function attachImportRecord(
  model: ImportModel,
  source: PreparedLinearObject,
  workspace: string,
): ImportRow | undefined {
  const owner = model.targetRows.get(model.mapping.ids[source.key]?.row ?? '') ?? importOwner(model, source);
  if (!owner) {
    model.errors.push({ code: 'source-owner-missing', type: source.type, id: source.id, retryable: false });
    return undefined;
  }
  const metadata = owner.fm.linearSource as Record<string, unknown>;
  const records = Array.isArray(metadata.records) ? (metadata.records as Record<string, unknown>[]) : [];
  if (!owner.records.has(source.key)) {
    records.push(linearSource(source, workspace));
    owner.records.add(source.key);
  }
  metadata.records = records;
  Object.assign(model.mapping.ids[source.key]!, { base: owner.base.id, row: owner.id, path: owner.path });
  return owner;
}
