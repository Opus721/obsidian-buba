//                                                                                                                   
// the role needs are found among the base's fields by type and by the names the templates give them, the missing ones
// are added; the history is on; «For development» adds the statuses and fields of the owner's way of working. While
// the role is on, its fields are not deleted and keep their type. Turning it off takes only the key away: fields,
// numbers, history and log stay, the file's version is never lowered. No `obsidian` import.
import { t as tr } from '../i18n/dict/bases-roles.ts';
import { t } from '../i18n/dict/bases.ts';
import type { BaseInfo, BaseRole, TemplateKind } from './base.ts';
import { fieldLabel, noteKey, propName, type FieldSchema, type SelectOption } from './fields.ts';
import { isPrefix, NUMBER_KEY } from './log/numbers.ts';
import { safeName } from './paths.ts';
import { trackerRoles } from './roles.ts';
import { groupOf } from './status.ts';

/*                                                                                       */
export const ROLE_PARTS: Readonly<Record<TemplateKind, readonly string[]>> = {
  tasks: ['status', 'priority', 'assignee', 'due', 'number', 'parent', 'blocks', 'blockedBy', 'project'],
  projects: ['status', 'priority', 'lead', 'due', 'tasks', 'area'],
  areas: ['projects'],
};

/** Parts a role adds when they are missing; the others (links to other bases) are taken only when found. */
const ADDED: Readonly<Record<TemplateKind, readonly string[]>> = {
  tasks: ['status', 'priority', 'assignee', 'due', 'number', 'parent', 'blocks', 'blockedBy'],
  projects: ['status', 'priority', 'lead', 'due'],
  areas: [],
};

export const roleKind = (info: BaseInfo): TemplateKind | null => (info.role ? (info.template ?? null) : null);

export const roleName = (kind: TemplateKind): string =>
  tr(kind === 'tasks' ? 'roleTasks' : kind === 'projects' ? 'roleProjects' : 'roleAreas');

const note = (name: string) => `note.${safeName(name, 'field')}`;
const named = (f: FieldSchema, name: string) =>
  [f.label, propName(f.prop), noteKey(f.prop)].some((x) => !!x && x.toLowerCase() === name.toLowerCase());

const opt = (name: string, color: string, group: SelectOption['group'], kind?: SelectOption['kind']) => {
  const o: SelectOption = { name, color, group };
  if (kind) o.kind = kind;
  return o;
};

/** Other bases a role links with: the bases of the other roles, by their template. */
export interface RoleContext {
  bases: readonly { info: BaseInfo; fields: readonly FieldSchema[] }[];
}

const baseOf = (ctx: RoleContext, kind: TemplateKind) => ctx.bases.find((b) => b.info.template === kind);

/** The fields of a base that are parts of a role, found by type and name; a part not found is absent. */
export function findRoleFields(
  kind: TemplateKind,
  info: BaseInfo,
  fields: readonly FieldSchema[],
  ctx: RoleContext,
): Record<string, string> {
  const own = fields.filter((f) => !f.archived);
  const found: Record<string, string> = {};
  const roles = trackerRoles(own);
  const self = (f: FieldSchema) => f.type === 'relation' && f.target === info.id;
  const link = (kind: TemplateKind, reverse = false) => {
    for (const { info: target } of ctx.bases) {
      if (target.template !== kind) continue;
      const field = own.find(
        (f) => f.type === 'relation' && f.target === target.id && !!f.reverseOf === reverse,
      );
      if (field) return field;
    }
  };
  if (kind === 'tasks' || kind === 'projects') {
    if (roles.status) found.status = roles.status.id;
    if (roles.priority) found.priority = roles.priority.id;
    if (roles.due) found.due = roles.due.id;
    const people = roles.assignee ?? own.find((f) => f.type === 'select' && f.people);
    if (people) found[kind === 'tasks' ? 'assignee' : 'lead'] = people.id;
  }
  if (kind === 'tasks') {
    const uid = own.find((f) => f.type === 'uid');
    if (uid) found.number = uid.id;
    if (info.subitems && own.some((f) => f.id === info.subitems)) found.parent = info.subitems;
    const blocks = own.find((f) => self(f) && !f.reverseOf && named(f, tr('roleBlocks')));
    if (blocks) {
      found.blocks = blocks.id;
      const back = own.find((f) => self(f) && f.reverseOf === blocks.id);
      if (back) found.blockedBy = back.id;
    }
    const project = link('projects');
    if (project) found.project = project.id;
  }
  if (kind === 'projects') {
    const tasks = link('tasks', true);
    if (tasks) found.tasks = tasks.id;
    const area = link('areas');
    if (area) found.area = area.id;
  }
  if (kind === 'areas') {
    const projects = link('projects', true);
    if (projects) found.projects = projects.id;
  }
  return found;
}

/** What turning a role on does: the base as it will be, the fields to add, the parts found. */
export interface RolePlan {
  info: BaseInfo;
  add: FieldSchema[];
  found: Record<string, string>;
}

/* 
                                                                                                                       
                                                                                                     
 */
export function planRole(
  kind: TemplateKind,
  info: BaseInfo,
  fields: readonly FieldSchema[],
  ctx: RoleContext,
  input: { id: () => string; prefix?: string },
): RolePlan {
  const found = findRoleFields(kind, info, fields, ctx);
  // Turned on again («Restore field»): the parts the role holds and whose field is still there stay as they are.
  const alive = new Set(fields.filter((f) => !f.archived).map((f) => f.id));
  const held =
    info.template === kind && info.role
      ? Object.fromEntries(Object.entries(info.role.fields).filter(([, id]) => alive.has(id)))
      : {};
  const parts: Record<string, string> = { ...found, ...held };
  const add: FieldSchema[] = [];
  const taken = new Set(fields.map((f) => f.prop));
  const free = (name: string) => {
    let prop = note(name);
    for (let n = 2; taken.has(prop); n++) prop = `${note(name)} ${n}`;
    taken.add(prop);
    return prop;
  };
  const next: BaseInfo = { ...info };
  for (const part of ADDED[kind]) {
    if (parts[part]) continue;
    const id = input.id();
    switch (part) {
      case 'status':
        add.push({
          id,
          prop: free(t('typeStatus')),
          type: 'status',
          showLabel: true,
          options: [
            opt(t('tplBacklog'), 'gray', 'todo', 'backlog'),
            opt(t('tplToDo'), 'gray', 'todo'),
            opt(t('tplInProgress'), 'blue', 'progress'),
            opt(t('tplDone'), 'green', 'done'),
            opt(t('tplCanceled'), 'red', 'done', 'cancelled'),
          ],
          default: t('tplToDo'),
        });
        break;
      case 'priority':
        add.push({ id, prop: free(t('typePriority')), type: 'priority' });
        break;
      case 'due':
        add.push({ id, prop: free(t('tplDue')), type: 'date', dateFormat: 'relative' });
        break;
      case 'assignee':
      case 'lead':
        add.push({ id, prop: free(t('tplAssignee')), type: 'select', people: true, default: t('tplMe') });
        break;
      case 'number':
        add.push({
          id,
          prop: `note.${NUMBER_KEY}`,
          type: 'uid',
          label: tr('roleNumber'),
          ...(input.prefix ? { prefix: input.prefix } : {}),
        });
        break;
      case 'parent': {
        add.push(
          { id, prop: free(t('parentItem')), type: 'relation', target: info.id, limit: 'one' },
          { id: input.id(), prop: free(t('subItems')), type: 'relation', target: info.id, reverseOf: id },
        );
        next.subitems = id;
        break;
      }
      case 'blocks': {
        const back = input.id();
        add.push(
          { id, prop: free(tr('roleBlocks')), type: 'relation', target: info.id },
          { id: back, prop: free(tr('roleBlockedBy')), type: 'relation', target: info.id, reverseOf: id },
        );
        parts.blockedBy = back;
        break;
      }
      case 'blockedBy':
        // Made with «Blocks»; a «Blocks» found without its other side gets one.
        if (!parts.blocks) continue;
        add.push({
          id,
          prop: free(tr('roleBlockedBy')),
          type: 'relation',
          target: info.id,
          reverseOf: parts.blocks,
        });
        break;
    }
    parts[part] = id;
  }
  next.template = kind;
  next.history = true;
  const role: BaseRole = { ...(info.role ?? {}), fields: parts };
  if (kind === 'projects') {
    const tasks =
      fields.find((f) => f.id === parts.tasks && f.type === 'relation')?.target ??
      baseOf(ctx, 'tasks')?.info.id;
    if (tasks) role.tasks = tasks;
  }
  next.role = role;
  return { info: next, add, found };
}

/*                                                                                                         */
export function planDev(
  info: BaseInfo,
  fields: readonly FieldSchema[],
  input: { id: () => string },
): { info: BaseInfo; status: FieldSchema | null; add: FieldSchema[] } {
  const add: FieldSchema[] = [];
  const statusId = info.role?.fields.status;
  const current = fields.find((f) => f.id === statusId && f.type === 'status') ?? null;
  let status: FieldSchema | null = null;
  if (current) {
    const options = [...(current.options ?? [])];
    const want: SelectOption[] = [
      opt('Triage', 'orange', 'todo', 'inbox'),
      opt('Paused', 'orange', 'todo'),
      opt('In Review', 'yellow', 'progress'),
      opt('Merged', 'purple', 'progress'),
      opt('Duplicate', 'gray', 'done', 'cancelled'),
    ];
    for (const o of want)
      if (!options.some((x) => x.name.toLowerCase() === o.name.toLowerCase())) options.push(o);
    if (options.length !== (current.options ?? []).length) status = { ...current, options };
  }
  const taken = new Set(fields.map((f) => f.prop));
  const has = (name: string) => fields.some((f) => !f.archived && named(f, name));
  const free = (name: string) => {
    let prop = note(name);
    for (let n = 2; taken.has(prop); n++) prop = `${note(name)} ${n}`;
    taken.add(prop);
    return prop;
  };
  if (!has(tr('rolePr'))) add.push({ id: input.id(), prop: free(tr('rolePr')), type: 'url', many: true });
  if (!has(tr('roleBranch'))) add.push({ id: input.id(), prop: free(tr('roleBranch')), type: 'text' });
  if (!has(tr('roleProof')))
    add.push({
      id: input.id(),
      prop: free(tr('roleProof')),
      type: 'multi',
      options: ['UI', 'Performance', 'Data', 'Security', 'Integration'].map((name) => ({
        name,
        color: 'gray',
      })),
    });
  if (!has(tr('roleType')))
    add.push({
      id: input.id(),
      prop: free(tr('roleType')),
      type: 'select',
      options: [
        { name: 'Feature', color: 'blue' },
        { name: 'Bug', color: 'red' },
        { name: 'Improvement', color: 'green' },
      ],
    });
  if (!has(tr('roleDuplicateOf'))) {
    const id = input.id();
    add.push(
      { id, prop: free(tr('roleDuplicateOf')), type: 'relation', target: info.id, limit: 'one' },
      { id: input.id(), prop: free(tr('roleDuplicates')), type: 'relation', target: info.id, reverseOf: id },
    );
  }
  if (!has(tr('roleRelated'))) {
    const id = input.id();
    add.push(
      { id, prop: free(tr('roleRelated')), type: 'relation', target: info.id },
      { id: input.id(), prop: free(tr('roleRelatedFrom')), type: 'relation', target: info.id, reverseOf: id },
    );
  }
  const role: BaseRole = { ...(info.role ?? { fields: {} }), dev: true };
  return { info: { ...info, role }, status, add };
}

/*                                                                                                               */
export function withoutDev(info: BaseInfo): BaseInfo {
  if (!info.role?.dev) return info;
  const role: BaseRole = { ...info.role };
  delete role.dev;
  return { ...info, role };
}

/*                                                                           */
export function withoutRole(info: BaseInfo): BaseInfo {
  const next = { ...info };
  delete next.role;
  return next;
}

/** The part of the role a field is, while the role is on; `null` — none. */
export function rolePart(info: BaseInfo | undefined, fieldId: string): string | null {
  if (!info?.role) return null;
  for (const [part, id] of Object.entries(info.role.fields)) if (id === fieldId) return part;
  return null;
}

/* 
                                                                                                                   
                                                                                      
 */
export function roleRefusal(
  info: BaseInfo | undefined,
  field: FieldSchema,
  next: Pick<FieldSchema, 'type'> | null,
): string | null {
  const kind = info ? roleKind(info) : null;
  if (!kind || !rolePart(info, field.id)) return null;
  const name = fieldLabel(field);
  if (!next) return tr('roleFieldDelete', { name, role: roleName(kind) });
  if (next.type !== field.type) return tr('roleFieldType', { name, role: roleName(kind) });
  return null;
}

/** Why the type of a field is not offered for a change: it is a field of the role while the role is on. */
export function roleTypeRefusal(info: BaseInfo | undefined, field: FieldSchema): string | null {
  const kind = info ? roleKind(info) : null;
  if (!kind || !rolePart(info, field.id)) return null;
  return tr('roleFieldType', { name: fieldLabel(field), role: roleName(kind) });
}

/** Parts of the role whose field is gone (deleted outside Buba, an older device): «The role is incomplete». */
export function missingParts(info: BaseInfo, fields: readonly FieldSchema[]): string[] {
  if (!info.role) return [];
  const ids = new Set(fields.filter((f) => !f.archived).map((f) => f.id));
  return Object.entries(info.role.fields)
    .filter(([, id]) => !ids.has(id))
    .map(([part]) => part);
}

/*                                                                                */
export function isBlocked(status: FieldSchema | undefined, blockers: readonly unknown[]): boolean {
  if (!status) return blockers.length > 0;
  return blockers.some((value) => {
    const o = status.options?.find((x) => x.name === value);
    return !o || groupOf(o) !== 'done';
  });
}

/** Whether a status option is «incoming» (Triage). */
export const isInbox = (option: SelectOption | undefined): boolean => option?.kind === 'inbox';

/*                                                                                                            */
const CYRILLIC =
  '\u0430\u0431\u0432\u0433\u0434\u0435\u0451\u0436\u0437\u0438\u0439\u043a\u043b\u043c\u043d\u043e\u043f\u0440\u0441\u0442\u0443\u0444\u0445\u0446\u0447\u0448\u0449\u044a\u044b\u044c\u044d\u044e\u044f';
const LATIN_OF = [
  'A',
  'B',
  'V',
  'G',
  'D',
  'E',
  'E',
  'ZH',
  'Z',
  'I',
  'Y',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'R',
  'S',
  'T',
  'U',
  'F',
  'H',
  'C',
  'CH',
  'SH',
  'SH',
  '',
  'Y',
  '',
  'E',
  'YU',
  'YA',
];
const LATIN: Readonly<Record<string, string>> = Object.fromEntries(
  [...CYRILLIC].map((c, i) => [c, LATIN_OF[i]!]),
);

/* 
                                                                                                                       
                                                                                                  
 */
export function suggestPrefix(name: string, taken: Iterable<string>): string {
  const latin = [...name.toLowerCase()]
    .map((c) => LATIN[c] ?? (/[a-z0-9]/.test(c) ? c.toUpperCase() : ''))
    .join('');
  let base = latin.replace(/^[0-9]+/, '').slice(0, 3);
  if (!base) base = 'TSK';
  const busy = new Set(taken);
  if (!busy.has(base)) return base;
  for (let n = 2; n < 100; n++) if (!busy.has(`${base}${n}`)) return `${base}${n}`;
  return base;
}

/*                                                                                                   */
export function takenPrefixes(bases: readonly { fields: readonly FieldSchema[] }[]): Set<string> {
  const out = new Set<string>();
  for (const b of bases)
    for (const f of b.fields)
      if (f.type === 'uid') for (const p of [f.prefix, ...(f.prefixPast ?? [])]) if (p) out.add(p);
  return out;
}

/** Why letters typed in the role window or in the «ID» settings are not taken; `null` — they are. */
export function prefixProblem(
  letters: string,
  taken: ReadonlySet<string>,
  own?: Pick<FieldSchema, 'prefix' | 'prefixPast'>,
): string | null {
  if (!isPrefix(letters)) return tr('rolePrefixForm');
  const mine = new Set([own?.prefix, ...(own?.prefixPast ?? [])]);
  if (taken.has(letters) && !mine.has(letters)) return tr('rolePrefixTaken', { letters });
  return null;
}

/* 
                                                                                                                  
                                                                      
 */
export function withPrefix(field: FieldSchema, letters: string): FieldSchema {
  if (field.prefix === letters) return field;
  const past = [...(field.prefixPast ?? []), ...(field.prefix ? [field.prefix] : [])].filter(
    (p, i, all) => p !== letters && all.indexOf(p) === i,
  );
  const next: FieldSchema = { ...field, prefix: letters };
  if (past.length) next.prefixPast = past;
  else delete next.prefixPast;
  return next;
}

const PART_WORDS: Readonly<Record<string, () => string>> = {
  status: () => t('typeStatus'),
  priority: () => t('typePriority'),
  assignee: () => tr('partAssignee'),
  lead: () => tr('partLead'),
  due: () => t('tplDue'),
  number: () => tr('roleNumber'),
  parent: () => t('parentItem'),
  blocks: () => tr('roleBlocks'),
  blockedBy: () => tr('roleBlockedBy'),
  project: () => tr('roleProjects'),
  tasks: () => tr('roleTasks'),
  area: () => tr('roleAreas'),
  projects: () => tr('roleProjects'),
};

/** The name of a part of a role, as the role window says it («Role incomplete: no field «Status»»). */
export const partName = (part: string): string => PART_WORDS[part]?.() ?? part;
