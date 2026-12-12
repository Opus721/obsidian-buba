// Templates of «New base» (stage 6): «Empty», «Tasks», «Projects», «Areas». The tracker is no program of its own
// but three ordinary bases made at once and linked — Tasks ↔ Projects ↔ Areas — with their fields, views, color
// rules and the project page with task tabs. Nothing is wired in code: every piece is the same configuration a
// person can change in the field menu, the view settings and «Customize page». What the rows hold is plain
//                                                                                                   
//                                                   
import type { BaseInfo, TemplateKind } from './base.ts';
import { TITLE_PROP, type FieldSchema, type SelectOption } from './fields.ts';
import { DEFAULT_LAYOUT, layoutData, tabFilters, tabPath, type BaseTab, type PageLayout } from './page.ts';
import { basePaths, rowsFilter, safeName, VIEW_TYPE } from './paths.ts';
import { t } from '../i18n/dict/bases.ts';

/** A base the template makes: its files as data; the platform writes them (`.base` and tabs as YAML). */
export interface TemplateBase {
  kind: TemplateKind;
  info: BaseInfo;
  fields: FieldSchema[];
  /** Vault path of the `.base` file. */
  file: string;
  yaml: Record<string, unknown>;
  /** Tab files of the row page: path and YAML. */
  tabs: { path: string; yaml: Record<string, unknown> }[];
}

/** A base of the tracker already in the vault, for linking a new one to it. */
export interface ExistingBase {
  id: string;
  fields: readonly FieldSchema[];
}

export interface TrackerInput {
  /** Fresh ids (bases and fields), from the caller's clock. */
  id: () => string;
  /** Short ids of tabs (`t…`). */
  tabId: () => string;
  now: number;
  parent: string | null;
  /** Which bases to make. */
  make: readonly TemplateKind[];
  /** The UI creates flat tasks. Import callers keep the tracker's existing hierarchy and assignee defaults. */
  taskTemplate?: 'standalone' | 'linked';
  /** Bases of the tracker already there, linked to instead of made again. */
  existing: Partial<Record<TemplateKind, ExistingBase>>;
}

/** Fields added to a base already there: the other side of a relation to a new base, a rollup over it. */
export interface FieldAddition {
  baseId: string;
  field: FieldSchema;
  /** Shown in the first view of that base. */
  show: boolean;
}

export interface TrackerPlan {
  bases: TemplateBase[];
  additions: FieldAddition[];
}

const opt = (name: string, color: string, group?: SelectOption['group'], kind?: SelectOption['kind']) => {
  const o: SelectOption = { name, color };
  if (group) o.group = group;
  if (kind) o.kind = kind;
  return o;
};

/** Frontmatter key of a field name in the current language, safe for every system. */
const key = (name: string) => safeName(name, 'field');
const note = (name: string) => `note.${key(name)}`;

/** Names of the tracker in the current language (keys of the rows' frontmatter follow them). */
function names() {
  return {
    tasks: t('tplTasks'),
    projects: t('tplProjects'),
    areas: t('tplAreas'),
    status: t('typeStatus'),
    priority: t('typePriority'),
    due: t('tplDue'),
    project: t('tplProject'),
    assignee: t('tplAssignee'),
    attention: t('tplAttention'),
    repeat: t('typeRepeat'),
    parent: t('parentItem'),
    sub: t('subItems'),
    area: t('tplArea'),
    progress: t('tplProgress'),
    taskCount: t('tplTaskCount'),
    tags: t('tplLabels'),
    me: t('tplMe'),
    agent: t('tplAgent'),
    needed: t('tplNeeded'),
    answered: t('tplAnswered'),
    files: t('tplFiles'),
  };
}

/*                                                                              */
function freeProp(fields: readonly FieldSchema[], name: string): string {
  const taken = new Set(fields.map((f) => f.prop));
  let prop = note(name);
  for (let n = 2; taken.has(prop); n++) prop = `${note(name)} ${n}`;
  return prop;
}

/** The icon each base of the tracker gets, as in the «New base» picker (a lucide id). */
export const TEMPLATE_ICON: Record<TemplateKind, string> = {
  tasks: 'list-checks',
  projects: 'box',
  areas: 'layers',
};

/* 
                                                                                                             
                                                                                                           
                                                                                                                   
                                                                                                                  
                                                                                                 
 */
export function trackerPlan(input: TrackerInput): TrackerPlan {
  const n = names();
  const ids: Partial<Record<TemplateKind, string>> = {};
  for (const kind of ['tasks', 'projects', 'areas'] as const)
    ids[kind] = input.make.includes(kind) ? input.id() : input.existing[kind]?.id;
  const made = new Map<TemplateKind, TemplateBase>();
  const additions: FieldAddition[] = [];
  const created = new Date(input.now).toISOString();
  const status = { tasks: input.id(), projects: input.id(), areas: input.id() };

  const fieldsOf = (kind: TemplateKind): FieldSchema[] =>
    made.get(kind)?.fields ?? (input.existing[kind]?.fields as FieldSchema[] | undefined) ?? [];
  /** Adds a field to a base being made, or to one already there (then shown in its first view). */
  const add = (kind: TemplateKind, field: FieldSchema) => {
    const m = made.get(kind);
    if (m) m.fields.push(field);
    else if (ids[kind]) additions.push({ baseId: ids[kind], field, show: true });
  };
  const statusOf = (kind: TemplateKind): FieldSchema | undefined =>
    fieldsOf(kind).find((f) => f.type === 'status');

  // ---------- the bases themselves ----------
  for (const kind of input.make) {
    const id = ids[kind]!;
    const name = kind === 'tasks' ? n.tasks : kind === 'projects' ? n.projects : n.areas;
    const info: BaseInfo = { id, name, created, template: kind, icon: TEMPLATE_ICON[kind] };
    if (input.parent) info.parent = input.parent;
    const fields: FieldSchema[] = [];
    if (kind === 'tasks') {
      fields.push(
        {
          id: status.tasks,
          prop: note(n.status),
          type: 'status',
          display: 'checkbox',
          showLabel: true,
          options: [
            opt(t('tplBacklog'), 'gray', 'todo', 'backlog'),
            opt(t('tplToDo'), 'gray', 'todo'),
            opt(t('tplInProgress'), 'blue', 'progress'),
            opt(t('tplDone'), 'green', 'done'),
            opt(t('tplCanceled'), 'red', 'done', 'cancelled'),
          ],
          default: t('tplToDo'),
        },
        //                                                                                                    
        //                                         
        { id: input.id(), prop: note(n.priority), type: 'priority', default: 'medium' },
        { id: input.id(), prop: note(n.due), type: 'date', dateFormat: 'relative' },
        {
          id: input.id(),
          prop: note(n.assignee),
          type: 'select',
          options:
            input.taskTemplate === 'standalone'
              ? [opt(n.me, 'blue')]
              : [opt(n.me, 'blue'), opt(n.agent, 'purple')],
          default: n.me,
          //                                                             
          people: true,
        },
        //                                                                                               
        { id: input.id(), prop: note(n.tags), type: 'multi' },
        {
          id: input.id(),
          prop: note(n.attention),
          type: 'select',
          options: [opt(n.needed, 'orange'), opt(n.answered, 'green')],
        },
        //                                                                                             
        //                                                                                                 
        { id: input.id(), prop: note(n.files), type: 'files' },
      );
      //                                                                                
      if (!input.taskTemplate) {
        const parent = input.id();
        fields.push(
          { id: parent, prop: note(n.parent), type: 'relation', target: id, limit: 'one' },
          { id: input.id(), prop: note(n.sub), type: 'relation', target: id, reverseOf: parent },
        );
        info.subitems = parent;
      }
      info.rowIcons = false;
    } else if (kind === 'projects') {
      fields.push(
        {
          id: status.projects,
          prop: note(n.status),
          type: 'status',
          options: [
            opt(t('tplBacklog'), 'gray', 'todo', 'backlog'),
            opt(t('tplToDo'), 'gray', 'todo'),
            opt(t('tplPaused'), 'orange', 'progress'),
            opt(t('tplInProgress'), 'blue', 'progress'),
            opt(t('tplDone'), 'green', 'done'),
            opt(t('tplCanceled'), 'red', 'done', 'cancelled'),
          ],
          default: t('tplBacklog'),
          showLabel: true,
        },
        { id: input.id(), prop: note(n.priority), type: 'priority' },
        { id: input.id(), prop: note(n.due), type: 'date', dateFormat: 'relative' },
        {
          id: input.id(),
          prop: note(n.assignee),
          type: 'select',
          options: [opt(n.me, 'blue'), opt(n.agent, 'purple')],
          default: n.me,
          //                                                             
          people: true,
        },
      );
    } else {
      fields.push({
        id: status.areas,
        prop: note(n.status),
        type: 'status',
        options: [opt(t('tplActive'), 'green', 'progress'), opt(t('tplArchived'), 'gray', 'done')],
        default: t('tplActive'),
        showLabel: true,
      });
    }
    made.set(kind, {
      kind,
      info,
      fields,
      file: `${basePaths(id).dir}/${safeName(name, id)}.base`,
      yaml: {},
      tabs: [],
    });
  }

  // ---------- links ----------
  const projectProp = note(n.project);
  const areaProp = note(n.area);
  let tasksInProject: FieldSchema | null = null;
  // Task → project, when the tasks or the projects are new (two old bases are already linked or not, as they were).
  if (ids.tasks && ids.projects && (made.has('tasks') || made.has('projects'))) {
    const fwdProp = made.has('tasks') ? projectProp : freeProp(fieldsOf('tasks'), n.project);
    const fwd: FieldSchema = {
      id: input.id(),
      prop: fwdProp,
      type: 'relation',
      target: ids.projects,
      limit: 'one',
    };
    const projStatus = statusOf('projects');
    if (projStatus) {
      fwd.pickerProps = [projStatus.prop];
      // Offered: projects not done or canceled.
      fwd.pickerFilter = [{ prop: projStatus.prop, op: 'notInGroup', value: 'done' }];
    }
    add('tasks', fwd);
    const backProp = made.has('projects') ? note(n.tasks) : freeProp(fieldsOf('projects'), n.tasks);
    tasksInProject = {
      id: input.id(),
      prop: backProp,
      type: 'relation',
      target: ids.tasks,
      reverseOf: fwd.id,
    };
    add('projects', tasksInProject);
    //                                                                                            
    const taskStatus = statusOf('tasks');
    if (taskStatus)
      add('projects', {
        id: input.id(),
        prop: made.has('projects') ? note(n.progress) : freeProp(fieldsOf('projects'), n.progress),
        type: 'rollup',
        rollup: { relation: backProp, prop: taskStatus.prop, fn: 'percentGroup', group: 'done' },
        percentStyle: 'ring',
      });
    // How many tasks a project has: on its card, as the spec draws it.
    add('projects', {
      id: input.id(),
      prop: made.has('projects') ? note(n.taskCount) : freeProp(fieldsOf('projects'), n.taskCount),
      type: 'rollup',
      rollup: { relation: backProp, prop: TITLE_PROP, fn: 'count' },
    });
    //                                                                                                             
    //                                                                                                            
    //                                                                                                            
    const taskAttention = fieldsOf('tasks').find((f) => f.prop === note(n.attention) && f.type === 'select');
    if (taskAttention)
      add('projects', {
        id: input.id(),
        prop: made.has('projects') ? note(n.attention) : freeProp(fieldsOf('projects'), n.attention),
        type: 'rollup',
        rollup: { relation: backProp, prop: taskAttention.prop, fn: 'unique', only: [n.needed] },
        openOnly: true,
      });
  }
  // Project → area.
  let areaOfProject: FieldSchema | null = null;
  if (ids.projects && ids.areas && (made.has('projects') || made.has('areas'))) {
    const fwd: FieldSchema = {
      id: input.id(),
      prop: made.has('projects') ? areaProp : freeProp(fieldsOf('projects'), n.area),
      type: 'relation',
      target: ids.areas,
      limit: 'one',
    };
    const areaStatus = statusOf('areas');
    //                                                                                                         
    // stands — so an areas base made in another language, or renamed, is filtered as well.
    if (areaStatus) fwd.pickerFilter = [{ prop: areaStatus.prop, op: 'notInGroup', value: 'done' }];
    add('projects', fwd);
    areaOfProject = fwd;
    add('areas', {
      id: input.id(),
      prop: made.has('areas') ? note(n.projects) : freeProp(fieldsOf('areas'), n.projects),
      type: 'relation',
      target: ids.projects,
      reverseOf: fwd.id,
    });
  }
  // A task's area: the area of its project, to group the task list by area.
  const taskProject = fieldsOf('tasks').find(
    (f) => f.type === 'relation' && f.target === ids.projects && !f.reverseOf,
  );
  const projectArea =
    areaOfProject ??
    fieldsOf('projects').find((f) => f.type === 'relation' && f.target === ids.areas && !f.reverseOf);
  if (made.has('tasks') && taskProject && projectArea)
    add('tasks', {
      id: input.id(),
      prop: note(n.area),
      type: 'rollup',
      rollup: { relation: taskProject.prop, prop: projectArea.prop, fn: 'original' },
    });

  // ---------- views, page layouts, tabs ----------
  const tasks = made.get('tasks');
  if (tasks) {
    const p = propsOf(tasks.fields);
    // As Linear's row: priority, status, title (the paperclip after it), the tags, then project, due date, and
    // the assignee's avatar at the right edge.
    const order = ['status', 'priority', 'title', 'files', 'tags', 'project', 'due', 'repeat', 'assignee']
      .map((r) => (r === 'title' ? 'title' : p[r]))
      .filter((x): x is string => !!x)
      .map(short);
    const sort = [p.due, p.priority, p.project]
      .filter((x): x is string => !!x)
      .map((property) => ({ property: short(property), direction: 'ASC' }));
    const statusProp = p.status!;
    tasks.yaml = {
      filters: { and: [rowsFilter(tasks.info.id)] },
      views: [
        {
          type: VIEW_TYPE,
          name: t('tplViewActive'),
          layout: 'list',
          alignColumns: true,
          order,
          sort,
          ...(p.due ? { groupBy: { property: p.due, direction: 'ASC' } } : {}),
          ...(p.due ? { groupPrefs: { [p.due]: { dates: 'relative' } } } : {}),
          //                                                                                                             
          ...(p.assignee ? { filters: { and: [noteIs(p.assignee, n.me)] } } : {}),
          bubaFilter: [{ prop: statusProp, op: 'notInGroup', value: 'done' }],
        },
        {
          type: VIEW_TYPE,
          name: t('tplViewDone'),
          bubaCreateStatus: { prop: statusProp, value: t('tplDone') },
          layout: 'list',
          alignColumns: true,
          order,
          sort: p.due ? [{ property: short(p.due), direction: 'DESC' }] : [],
          bubaFilter: [{ prop: statusProp, op: 'inGroup', value: 'done' }],
        },
      ],
    };
    const layout: PageLayout = {
      ...DEFAULT_LAYOUT,
      heading: [p.status, p.priority, p.due, p.attention, p.assignee, p.project, p.repeat, p.tags].filter(
        (x): x is string => !!x,
      ),
      labels: true,
    };
    tasks.info.page = layoutData(layout) ?? undefined;
  }

  const projects = made.get('projects');
  if (projects) {
    const p = propsOf(projects.fields);
    const statusProp = p.status!;
    const statusField = projects.fields.find((f) => f.prop === statusProp);
    // As Linear's card: status, priority and the assignee's avatar right of the title; progress, dates and the
    // number of tasks under it.
    const cardIcons = [p.status, p.priority, p.assignee].filter((x): x is string => !!x).map(short);
    const cardLine = [p.progress, p.due, p.taskCount].filter((x): x is string => !!x).map(short);
    const card = [...cardIcons, ...cardLine];
    //                                                                                                    
    //                                                
    const doneColumns = (statusField?.options ?? []).filter((o) => o.group === 'done').map((o) => o.name);
    const board = {
      type: VIEW_TYPE,
      layout: 'board',
      // The columns are the view's grouping, the swimlanes its sub-grouping (B8).
      groupBy: { property: statusProp, direction: 'ASC' },
      ...(p.area ? { subGroupBy: p.area } : {}),
      order: [...cardIcons, 'title', ...cardLine],
      cardLayout: 'linear',
      colorRules: [
        { id: 'rstatus', prop: statusProp, op: 'isNotEmpty', color: 'option', target: 'background' },
      ],
      sort: [p.priority, p.due]
        .filter((x): x is string => !!x)
        .map((property) => ({ property: short(property), direction: 'ASC' })),
      groupPrefs: { [statusProp]: { hidden: doneColumns } },
    };
    const views: Record<string, unknown>[] = [
      { ...board, name: t('tplViewProjects') },
      {
        type: VIEW_TYPE,
        name: t('tplViewFinished'),
        layout: 'table',
        order: ['title', ...card],
        bubaFilter: [{ prop: statusProp, op: 'inGroup', value: 'done' }],
      },
    ];
    //                                                                                                          
    //                                                                                          
    const attention = [
      ...(p.attention ? [{ prop: p.attention, op: 'is', value: n.needed }] : []),
      ...(p.due ? [{ prop: p.due, op: 'overdue' }] : []),
    ];
    if (attention.length)
      views.push({
        ...board,
        name: t('tplViewAttention'),
        order: [...cardIcons, 'title', ...cardLine, ...(p.attention ? [short(p.attention)] : [])],
        bubaFilter: attention,
        ...(attention.length > 1 ? { bubaFilterAny: true } : {}),
      });
    projects.yaml = { filters: { and: [rowsFilter(projects.info.id)] }, views };
    // The project page: the text, then its tasks in tabs — mine, the agent's, those that need the owner.
    const layout: PageLayout = {
      ...DEFAULT_LAYOUT,
      heading: [p.status, p.priority, p.due, p.progress, p.assignee, p.area].filter((x): x is string => !!x),
    };
    if (ids.tasks && tasksInProject) {
      const taskFields = fieldsOf('tasks');
      const tp = propsOf(taskFields);
      const fwd = taskFields.find((f) => f.id === tasksInProject.reverseOf);
      const fwdKey = fwd ? fwd.prop.slice('note.'.length) : key(n.project);
      const tabOrder = ['status', 'priority', 'title', 'files', 'due', 'assignee']
        .map((r) => (r === 'title' ? 'title' : tp[r]))
        .filter((x): x is string => !!x)
        .map(short);
      const tabs: BaseTab[] = [];
      const tab = (name: string, extra: Record<string, unknown>) => {
        const b: BaseTab = { id: input.tabId(), kind: 'base', base: ids.tasks!, key: fwdKey, name };
        tabs.push(b);
        projects.tabs.push({
          path: tabPath(projects.info.id, b.id),
          yaml: {
            filters: tabFilters(b),
            views: [
              {
                type: VIEW_TYPE,
                name,
                layout: 'list',
                alignColumns: true,
                order: tabOrder,
                ...(tp.due ? { sort: [{ property: short(tp.due), direction: 'ASC' }] } : {}),
                ...(tp.status ? { bubaFilter: [{ prop: tp.status, op: 'notInGroup', value: 'done' }] } : {}),
                ...extra,
              },
            ],
          },
        });
      };
      const eq = (prop: string | undefined, value: string) =>
        prop ? { filters: { and: [noteIs(prop, value)] } } : {};
      tab(t('tplTabMine'), eq(tp.assignee, n.me));
      tab(t('tplTabAgents'), eq(tp.assignee, n.agent));
      tab(t('tplTabAttention'), eq(tp.attention, n.needed));
      layout.structure = 'tabbed';
      layout.tabs = [{ id: 'content', kind: 'content' }, ...tabs];
      //                                                                                                      
      layout.hidden = [tasksInProject.prop];
    }
    projects.info.page = layoutData(layout) ?? undefined;
  }

  const areas = made.get('areas');
  if (areas) {
    const p = propsOf(areas.fields);
    const statusProp = p.status!;
    const order = ['title', short(statusProp), ...(p.projects ? [short(p.projects)] : [])];
    //                                                                                                          
    //                                                                                         
    areas.yaml = {
      filters: { and: [rowsFilter(areas.info.id)] },
      views: [
        {
          type: VIEW_TYPE,
          name: t('tplViewAreasActive'),
          order,
          bubaFilter: [{ prop: statusProp, op: 'notInGroup', value: 'done' }],
        },
        {
          type: VIEW_TYPE,
          name: t('tplViewArchive'),
          order,
          bubaFilter: [{ prop: statusProp, op: 'inGroup', value: 'done' }],
        },
      ],
    };
  }

  return { bases: [...made.values()], additions };
}

/*                                                                                */
const noteIs = (prop: string, value: string) =>
  `note[${JSON.stringify(prop.slice('note.'.length))}] == ${JSON.stringify(value)}`;

/*                                                                     */
const short = (prop: string) => (prop.startsWith('note.') ? prop.slice('note.'.length) : prop);

/** The template's properties of a base by their role. */
function propsOf(fields: readonly FieldSchema[]): Record<string, string | undefined> {
  const n = names();
  const has = (name: string) => fields.find((f) => f.prop === note(name))?.prop;
  return {
    status: fields.find((f) => f.type === 'status')?.prop,
    priority: fields.find((f) => f.type === 'priority')?.prop,
    due: has(n.due),
    project: has(n.project),
    assignee: has(n.assignee),
    attention: has(n.attention),
    repeat: fields.find((f) => f.type === 'repeat')?.prop,
    area: has(n.area),
    progress: has(n.progress),
    taskCount: has(n.taskCount),
    tags: has(n.tags),
    projects: has(n.projects),
    files: has(n.files),
  };
}

/** Templates offered in «New base», in order. */
export const TEMPLATES = ['empty', 'tasks', 'projects', 'areas'] as const;
export type TemplateChoice = (typeof TEMPLATES)[number];

/**
 * The switch of the tracker module in Buba's settings (`data.json`, the key its settings page writes). Read here from
 * the settings themselves, so Bases need not import the tracker (E12).
 */
export const TRACKER_ENABLED_KEY = 'trackerEnabled';

/**
 * Templates «New base» offers with these settings: with the tracker module on, tasks, projects and areas are the
 * tracker's, and Bases offers only the empty base (E12); with it off, all of them. Read at the moment of the menu: the
 * tracker's switch acts at once.
 */
export function templateChoices(settings: Readonly<Record<string, unknown>>): TemplateChoice[] {
  return settings[TRACKER_ENABLED_KEY] === true ? ['empty'] : [...TEMPLATES];
}

/** A project template includes its supporting bases. Tasks and areas can each stand alone. */
export function trackerSet(choice: TemplateKind): TemplateKind[] {
  return choice === 'projects' ? ['tasks', 'projects', 'areas'] : [choice];
}
