//                                                                                                            
// Unknown keys of a newer build are kept.
import { readMilestoneCatalog, type MilestoneCatalog } from './milestone-schema.ts';
import { seedCreated } from './created.ts';
import { readGithubConfig, githubNeedsFormat3, type GithubConfig } from './github-config.ts';

/* 
                                                                                                                   
                                                                                                                    
                                                                                                                                       
                                                                                                                   
                                        
 */
export const BASES_FORMAT = 4;

/** Templates of «New base» that make a part of the tracker; an empty base has none. */
export const TRACKER_TEMPLATES = ['tasks', 'projects', 'areas'] as const;
export type TemplateKind = (typeof TRACKER_TEMPLATES)[number];

/* 
                                                                                                                   
                                                                                                                      
                                                                                               
 */
export interface BaseRole {
  fields: Record<string, string>;
  dev?: true;
  tasks?: string;
  extra?: Record<string, unknown>;
  /**
   * Values of known keys this build cannot read (a newer build's: `dev` a word, a part's field not an id), written
   * back as they came while this build sets no value of its own there.
   */
  unread?: { fields?: Record<string, unknown>; dev?: unknown; tasks?: unknown };
}

export interface BaseInfo {
  id: string;
  name: string;
  icon?: string;
  color?: string;
  /** ISO time the base was created. */
  created?: string;
  /** Prototype folder this base was migrated from (`__buba-bases/<name>`): the migration skips it next time. */
  migratedFrom?: string;
  /** The prototype migration started this base and has not finished it (written first, removed last). */
  migrating?: boolean;
  /* 
                                                                                                                    
                                                                                                                    
                                        
   */
  migrateAgain?: boolean;
  /*                                                                                                */
  rowIcons?: boolean;
  /** The row page layout as stored (core/bases/page.ts `parseLayout` reads it). */
  page?: Record<string, unknown>;
  /**
   * Sub-items, as in Notion (stage 4): the id of the self-relation field "Parent" (one link to a row of this
   * base); table and list nest rows under their parent. Absent — off.
   */
  subitems?: string;
  /** The former Parent field while sub-items are off. Keep raw values from newer builds. */
  subitemsParentHint?: unknown;
  /* 
                                                                                                                  
                                                                                                        
   */
  subitemsShow?: 'flat' | 'off';
  subitemsInclude?: 'parents' | 'subs';
  /**
   * The page of the section "Bases and pages" the base sits in (stage 5): a page id; absent — at the top of the
   * section. A page that is gone puts the base at the top (core/bases/section.ts).
   */
  parent?: string;
  /* 
                                                                                                           
                                                                                               
   */
  template?: TemplateKind;
  /* 
                                                                                                       
   */
  locked?: boolean;
  /** Only "structure" enables the new behavior. Preserve any value supplied by another build. */
  lockScope?: unknown;
  /* 
                                                                                                                     
                                                        
   */
  defaultTemplate?: string;
  templateOrder?: string[];
  /* 
                                                                                                               
                                                                
   */
  moved?: string[];
  /* 
                                                                                                                      
                                                                                                
   */
  history?: true;
  /* 
                                                                                                                    
                                                                                                                     
                                                                                                          
   */
  agents?: true;
  /** The role of the base (`BaseRole`); absent — an ordinary base. Makes the file version 2. */
  role?: BaseRole;
  /** Known GitHub settings only; untouched nested metadata is kept in unread.github. */
  github?: GithubConfig;
  /** One typed stage catalogue for this project-role base; unrelated documents remain ordinary rows. */
  milestoneCatalog?: MilestoneCatalog;
  /** The format version the file was written in (`BASES_FORMAT`); absent — 1. */
  version?: number;
  extra?: Record<string, unknown>;
  /* 
                                                                                                                     
                                                                                                                
   */
  unread?: Record<string, { raw: unknown; read: unknown }>;
}

/** Known keys that hold a word: a string a newer build may put there that this build does not know. */
const WORDS: Record<string, readonly unknown[]> = {
  template: TRACKER_TEMPLATES,
  subitemsShow: ['flat', 'off'],
  subitemsInclude: ['parents', 'subs'],
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const KNOWN = new Set([
  'id',
  'name',
  'icon',
  'color',
  'created',
  'migratedFrom',
  'migrating',
  'migrateAgain',
  'rowIcons',
  'page',
  'subitems',
  'subitemsParentHint',
  'subitemsShow',
  'subitemsInclude',
  'parent',
  'template',
  'locked',
  'lockScope',
  'defaultTemplate',
  'templateOrder',
  'moved',
  'history',
  'agents',
  'role',
  'github',
  'milestoneCatalog',
  'version',
]);

/* 
                                                                                                             
                                                                                                                 
                                                                                            
 */
export function withoutMoveMarks<T extends object>(info: T): T {
  const out = { ...info } as Record<string, unknown>;
  for (const key of ['migratedFrom', 'migrating', 'migrateAgain']) delete out[key];
  return out as T;
}

/* 
                                                                                                                    
                                                                                                                   
                                                                                                         
 */
export function baseCopy(info: BaseInfo): BaseInfo {
  const out = withoutMoveMarks(info);
  delete out.agents;
  if (out.unread && 'agents' in out.unread) {
    const { agents: _closed, ...rest } = out.unread;
    if (Object.keys(rest).length) out.unread = rest;
    else delete out.unread;
  }
  return out;
}

/** `baseCopy` of a `base.json` as it lies (the repair of a copied folder): whatever its `agents` holds goes. */
export function baseJsonCopy(raw: Record<string, unknown>): Record<string, unknown> {
  const out = withoutMoveMarks(raw);
  delete out.agents;
  return out;
}

export function parseBase(raw: unknown, fallbackId = ''): BaseInfo | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const id = typeof data.id === 'string' && data.id ? data.id : fallbackId;
  if (!id) return null;
  const info: BaseInfo = { id, name: typeof data.name === 'string' && data.name ? data.name : id };
  for (const key of [
    'icon',
    'color',
    'created',
    'migratedFrom',
    'subitems',
    'parent',
    'defaultTemplate',
  ] as const)
    if (typeof data[key] === 'string' && data[key]) info[key] = data[key];
  if (Array.isArray(data.templateOrder)) {
    const order = data.templateOrder.filter((x): x is string => typeof x === 'string' && !!x);
    if (order.length) info.templateOrder = [...new Set(order)];
  }
  if (Array.isArray(data.moved)) {
    const moved = data.moved.filter((x): x is string => typeof x === 'string' && !!x);
    if (moved.length) info.moved = [...new Set(moved)];
  }
  // 1970 is what an earlier migration wrote for "unknown" (review 3, D2): dropped on the next write.
  if (seedCreated(info.created)) delete info.created;
  if (data.rowIcons === false) info.rowIcons = false;
  if (data.migrating === true) info.migrating = true;
  if (data.migrateAgain === true) info.migrateAgain = true;
  if (data.locked === true) info.locked = true;
  if (Object.hasOwn(data, 'lockScope')) info.lockScope = data.lockScope;
  if (data.history === true) info.history = true;
  //                                                                                   
  if (data.agents === true) info.agents = info.history = true;
  const role = parseRole(data.role);
  if (role) info.role = role;
  if (Object.hasOwn(data, 'subitemsParentHint')) info.subitemsParentHint = data.subitemsParentHint;
  if (data.subitemsShow === 'flat' || data.subitemsShow === 'off') info.subitemsShow = data.subitemsShow;
  if (data.subitemsInclude === 'parents' || data.subitemsInclude === 'subs')
    info.subitemsInclude = data.subitemsInclude;
  if (data.page && typeof data.page === 'object' && !Array.isArray(data.page))
    info.page = data.page as Record<string, unknown>;
  if ((TRACKER_TEMPLATES as readonly unknown[]).includes(data.template))
    info.template = data.template as TemplateKind;
  if (typeof data.version === 'number' && Number.isSafeInteger(data.version) && data.version >= 1)
    info.version = data.version;
  const extra = Object.fromEntries(Object.entries(data).filter(([key]) => !KNOWN.has(key)));
  if (Object.keys(extra).length) info.extra = extra;
  // A word of a newer build is kept to be written back; damage (a number for a word) is cleaned as before.
  const unread: NonNullable<BaseInfo['unread']> = {};
  if (Object.hasOwn(data, 'version') && info.version === undefined)
    unread.version = { raw: structuredClone(data.version), read: undefined };
  if (Object.hasOwn(data, 'milestoneCatalog')) {
    const catalog = readMilestoneCatalog(data.milestoneCatalog);
    if (catalog) info.milestoneCatalog = catalog;
    unread.milestoneCatalog = {
      raw: structuredClone(data.milestoneCatalog),
      read: catalog ? structuredClone(catalog) : undefined,
    };
  }
  if (Object.hasOwn(data, 'github')) {
    const github = readGithubConfig(data.github);
    if (github) info.github = github;
    unread.github = { raw: structuredClone(data.github), read: github ? structuredClone(github) : undefined };
  }
  for (const [key, known] of Object.entries(WORDS)) {
    const value = data[key];
    if (typeof value === 'string' && value && !known.includes(value))
      unread[key] = { raw: value, read: undefined };
  }
  // A role this build cannot read at all (not an object): written back as it came; the base has no role here.
  if (data.role !== undefined && data.role !== null && !role)
    unread.role = { raw: data.role, read: undefined };
  // A value of «open to agents» this build does not know (a newer build's word): written back, the base stays closed.
  if (data.agents !== undefined && data.agents !== true)
    unread.agents = { raw: data.agents, read: undefined };
  if (Object.keys(unread).length) info.unread = unread;
  return info;
}

/** Only known v1 rule fields are edited; nested unknown metadata survives a real map edit too. */
function githubData(info: BaseInfo): Record<string, unknown> {
  const config = readGithubConfig(info.github);
  if (!config) throw new Error('Cannot write an unreadable GitHub configuration');
  const raw = info.unread?.github?.raw;
  if (raw === undefined) return config as unknown as Record<string, unknown>;
  if (!readGithubConfig(raw)) throw new Error('Cannot replace an unreadable GitHub configuration');
  const original = raw as Record<string, unknown>;
  const originalRules = original.rules as Record<string, unknown>;
  const rules = { ...originalRules };
  for (const signal of ['opened', 'approved', 'merged'] as const) {
    const before = originalRules[signal],
      next = config.rules[signal];
    rules[signal] =
      next === null
        ? null
        : {
            ...(before && typeof before === 'object' && !Array.isArray(before) ? before : {}),
            ...next,
          };
  }
  return { ...original, v: 1, rules };
}

export function baseData(info: BaseInfo): Record<string, unknown> {
  const out: Record<string, unknown> = { id: info.id, name: info.name };
  for (const key of [
    'icon',
    'color',
    'created',
    'migratedFrom',
    'subitems',
    'parent',
    'defaultTemplate',
  ] as const)
    if (info[key]) out[key] = info[key];
  if (info.templateOrder?.length) out.templateOrder = [...info.templateOrder];
  if (info.moved?.length) out.moved = [...info.moved];
  if (info.rowIcons === false) out.rowIcons = false;
  if (info.migrating) out.migrating = true;
  if (info.migrateAgain) out.migrateAgain = true;
  if (info.locked) out.locked = true;
  if (Object.hasOwn(info, 'lockScope')) out.lockScope = info.lockScope;
  if (info.history || info.agents) out.history = true;
  if (info.agents) out.agents = true;
  if (info.role) out.role = roleData(info.role);
  if (info.github) out.github = githubData(info);
  if (info.milestoneCatalog) {
    const catalog = readMilestoneCatalog(info.milestoneCatalog);
    if (!catalog) throw new Error('Cannot write an unreadable milestone catalogue');
    out.milestoneCatalog = catalog;
  }
  if (Object.hasOwn(info, 'subitemsParentHint')) out.subitemsParentHint = info.subitemsParentHint;
  if (info.subitemsShow) out.subitemsShow = info.subitemsShow;
  if (info.subitemsInclude) out.subitemsInclude = info.subitemsInclude;
  if (info.page && Object.keys(info.page).length) out.page = info.page;
  if (info.template) out.template = info.template;
  // A value of a newer build this one did not read goes back as it came while it stays as read.
  for (const [key, { raw, read }] of Object.entries(info.unread ?? {}))
    if (same(out[key], read)) out[key] = raw;
  //                                                                                                                  
  // one (`newerVersion`), and if it were, its number stays.
  const version = Math.max(info.version ?? 1, baseNeeds(info));
  if (version > 1) out.version = version;
  if (info.unread?.version && info.version === undefined) out.version = info.unread.version.raw;
  return { ...info.extra, ...out };
}

/* 
                                                                                                                      
                                                                                                                       
 */
const milestoneRole = (role: BaseRole | undefined): boolean =>
  !!role &&
  (Object.hasOwn(role.fields, 'milestone') || Object.hasOwn(role.unread?.fields ?? {}, 'milestone'));
export const baseNeeds = (info: BaseInfo): number =>
  info.milestoneCatalog || milestoneRole(info.role) || info.unread?.milestoneCatalog
    ? 4
    : githubNeedsFormat3(info.github ?? null)
      ? 3
      : info.history || info.agents || info.role
        ? 2
        : 1;

const ROLE_KNOWN = new Set(['fields', 'dev', 'tasks']);

function parseRole(raw: unknown): BaseRole | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const fields: Record<string, string> = {};
  const unread: NonNullable<BaseRole['unread']> = {};
  const unreadFields: Record<string, unknown> = {};
  if (data.fields && typeof data.fields === 'object' && !Array.isArray(data.fields))
    for (const [part, id] of Object.entries(data.fields as Record<string, unknown>))
      if (typeof id === 'string' && id) fields[part] = id;
      else if (id !== undefined) unreadFields[part] = id;
  if (Object.keys(unreadFields).length) unread.fields = unreadFields;
  const role: BaseRole = { fields };
  if (data.dev === true) role.dev = true;
  else if (data.dev !== undefined && data.dev !== false) unread.dev = data.dev;
  if (typeof data.tasks === 'string' && data.tasks) role.tasks = data.tasks;
  else if (data.tasks !== undefined && data.tasks !== '') unread.tasks = data.tasks;
  const extra = Object.fromEntries(Object.entries(data).filter(([key]) => !ROLE_KNOWN.has(key)));
  if (Object.keys(extra).length) role.extra = extra;
  if (Object.keys(unread).length) role.unread = unread;
  return role;
}

function roleData(role: BaseRole): Record<string, unknown> {
  const out: Record<string, unknown> = { fields: { ...role.unread?.fields, ...role.fields } };
  if (role.dev) out.dev = true;
  else if (role.unread && 'dev' in role.unread) out.dev = role.unread.dev;
  if (role.tasks) out.tasks = role.tasks;
  else if (role.unread && 'tasks' in role.unread) out.tasks = role.unread.tasks;
  return { ...role.extra, ...out };
}

/** A file written in a newer format than this build knows: the base is read-only (`BASES_FORMAT`). */
export const newerVersion = (version: unknown): boolean =>
  version !== undefined &&
  (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 || version > BASES_FORMAT);
/** A present unread version is never the absent legacy version. */
export const newerBaseVersion = (
  info: Pick<BaseInfo, 'version' | 'unread' | 'milestoneCatalog' | 'role'> | undefined,
): boolean =>
  !!info?.unread?.version ||
  ((!!info?.milestoneCatalog || milestoneRole(info?.role)) && BASES_FORMAT < 4) ||
  (!!info?.unread?.milestoneCatalog && !info.milestoneCatalog) ||
  Object.hasOwn(info?.role?.unread?.fields ?? {}, 'milestone') ||
  ((!!info?.milestoneCatalog || milestoneRole(info?.role)) && (info?.version ?? 1) < 4) ||
  newerVersion(info?.version);

export const baseJson = (info: BaseInfo): string => `${JSON.stringify(baseData(info), null, 2)}\n`;

/**
 * The base of a tracker template the tracker writes to by default: the oldest one made from it (quick add's
 * «Tasks», the agent's `base=tasks`); `null` when there is none.
 */
export function templateBase(bases: readonly BaseInfo[], kind: TemplateKind): BaseInfo | null {
  const made = bases
    .filter((b) => b.template === kind)
    .sort((a, b) => (a.created ?? '').localeCompare(b.created ?? ''));
  return made[0] ?? null;
}
