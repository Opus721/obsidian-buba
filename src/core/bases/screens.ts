//                                                                                                                  
// the role «Tasks», read by the fields of the role. «My tasks» — the assignee is me, not done; grouped «in progress»,
// «to do», «backlog», by priority, then by the due date. «Inbox» — the status of the kind «incoming», newest first.
// «Waiting for me» — the owner's attention is «Needed», not done. A row here is its facts, read once from its note;
// the filters, the search and the order work on them, so a filter changed over ten thousand rows costs little.
// No `obsidian` import.
import { t as tr } from '../i18n/dict/bases-roles.ts';
import type { BaseInfo } from './base.ts';
import { parseCivil, dayNumber } from './dates.ts';
import { noteKey, type FieldSchema } from './fields.ts';
import { isId } from './ids.ts';
import { sameName } from './people.ts';
import { roleOptions, trackerRoles } from './roles.ts';
import { groupOf, parsePriority, priorityRank, statusOption, type StatusLook, statusLook } from './status.ts';
import { asList } from './values.ts';

export type ScreenId = 'mine' | 'inbox' | 'waiting';
export const SCREENS: readonly ScreenId[] = ['mine', 'inbox', 'waiting'];
export const isScreen = (v: unknown): v is ScreenId => (SCREENS as readonly unknown[]).includes(v);
export const TASKS_VIEW_TYPE = 'buba-tasks';
export const TASKS_ICON = 'list-checks';
export const taskSectionName = (): string => tr('screenMine');

/** The fields a screen reads in one base: those of the role, and the owner's attention (no part of the role). */
export interface ScreenFields {
  status: FieldSchema | null;
  priority: FieldSchema | null;
  assignee: FieldSchema | null;
  due: FieldSchema | null;
  attention: FieldSchema | null;
  number: FieldSchema | null;
  project: FieldSchema | null;
  blockedBy: FieldSchema | null;
}

/** Whether a base is one the screens read: the role «Tasks» is on. */
export const isTaskBase = (info: BaseInfo | undefined): boolean => !!info?.role && info.template === 'tasks';

/** The fields of the screens in a base with the role «Tasks»; `null` — the base has no such role. */
export function screenFields(
  info: BaseInfo | undefined,
  fields: readonly FieldSchema[],
): ScreenFields | null {
  if (!info || !isTaskBase(info)) return null;
  const parts = info.role!.fields;
  const live = fields.filter((f) => !f.archived);
  const part = (name: string) => {
    const id = parts[name];
    return (id && live.find((f) => f.id === id)) || null;
  };
  const roles = trackerRoles(live);
  return {
    status: part('status') ?? roles.status,
    priority: part('priority') ?? roles.priority,
    assignee: part('assignee') ?? roles.assignee,
    due: part('due') ?? roles.due,
    attention: roles.attention,
    number: part('number') ?? live.find((f) => f.type === 'uid') ?? null,
    project: part('project'),
    blockedBy: part('blockedBy'),
  };
}

/** What a screen knows of one row. */
export interface TaskFact {
  path: string;
  baseId: string;
  title: string;
  /** `DEV-12`; empty — no number yet. */
  number: string;
  look: StatusLook;
  done: boolean;
  /** Rank of the priority: urgent 0 … none 4. */
  priority: number;
  /** The day of the due date (`dayNumber`); none — `Infinity`. */
  due: number;
  /** When the row was made, ms; unknown — 0. */
  created: number;
  mine: boolean;
  needed: boolean;
}

/** Who «me» is in a base: the vault owner's name, and the option «Me» of the assignee field. */
export function meNames(fields: ScreenFields, owner: string | null): string[] {
  const names: string[] = [];
  if (owner?.trim()) names.push(owner);
  const option = fields.assignee ? roleOptions.me(fields.assignee)?.name : undefined;
  if (option) names.push(option);
  return names;
}

const valueOf = (fm: Readonly<Record<string, unknown>>, field: FieldSchema | null): unknown => {
  const key = field ? noteKey(field.prop) : null;
  return key ? fm[key] : undefined;
};

/** The facts of one row from its note's properties. */
export function taskFact(
  row: { path: string; baseId: string; title: string; created: number },
  fm: Readonly<Record<string, unknown>>,
  fields: ScreenFields,
  me: readonly string[],
): TaskFact {
  const option = fields.status ? statusOption(fields.status.options, valueOf(fm, fields.status)) : undefined;
  const look = statusLook(option);
  const done = !!option && groupOf(option) === 'done';
  const n = valueOf(fm, fields.number);
  const prefix = fields.number?.prefix;
  const number =
    typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? (prefix ? `${prefix}-${n}` : String(n)) : '';
  const day = parseCivil(valueOf(fm, fields.due));
  const assigned = asList(valueOf(fm, fields.assignee)).filter((v): v is string => typeof v === 'string');
  const needed = fields.attention ? roleOptions.needed(fields.attention)?.name : undefined;
  const attention = asList(valueOf(fm, fields.attention)).filter((v): v is string => typeof v === 'string');
  return {
    path: row.path,
    baseId: row.baseId,
    title: row.title,
    number,
    look,
    done,
    priority: priorityRank(parsePriority(valueOf(fm, fields.priority))),
    due: day ? dayNumber(day) : Infinity,
    created: row.created,
    mine: assigned.some((a) => me.some((m) => sameName(a, m))),
    needed: !!needed && attention.some((a) => sameName(a, needed)),
  };
}

/** Whether a row is on a screen. */
export function onScreen(screen: ScreenId, fact: TaskFact): boolean {
  if (screen === 'inbox') return fact.look === 'inbox';
  if (screen === 'waiting') return fact.needed && !fact.done;
  return fact.mine && !fact.done;
}

/** The groups of «My tasks» in their order; the other screens are one list. */
export type ScreenGroup = 'progress' | 'todo' | 'backlog' | 'all';
const MINE_GROUPS: readonly ScreenGroup[] = ['progress', 'todo', 'backlog'];

const groupOfFact = (fact: TaskFact): ScreenGroup =>
  fact.look === 'progress' ? 'progress' : fact.look === 'backlog' ? 'backlog' : 'todo';

const byWords = (a: TaskFact, b: TaskFact): number =>
  a.title.localeCompare(b.title) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** By priority, then by the due date (none last), then by the title. */
const byWork = (a: TaskFact, b: TaskFact): number =>
  a.priority - b.priority || (a.due === b.due ? 0 : a.due < b.due ? -1 : 1) || byWords(a, b);

/** Newest first. */
const byNew = (a: TaskFact, b: TaskFact): number => b.created - a.created || byWords(a, b);

/** What the person narrows a screen to: the bases chosen (`null` — all), and words of the search. */
export interface ScreenQuery {
  bases: ReadonlySet<string> | null;
  search: string;
}

const fold = (s: string) => s.trim().toLocaleLowerCase();

/** The search: every word in the title or the number, any case. */
export function matchesSearch(fact: TaskFact, search: string): boolean {
  const words = fold(search).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = `${fact.number} ${fact.title}`.toLocaleLowerCase();
  return words.every((w) => text.includes(w));
}

export interface ScreenSection {
  group: ScreenGroup;
  items: TaskFact[];
}

/*                                                                                                    */
export function screenItemHeight(kind: 'head' | 'row', index: number, phone: boolean): number {
  if (kind === 'head') return !phone && index === 0 ? 32 : 40;
  return phone ? 44 : 32;
}

/** A phone has no number column. Keep real task numbers and distinguish namesakes only by
 * information that actually differs, without inventing a number for an unnumbered note. */
export function phoneTaskLabels(
  sections: readonly ScreenSection[],
  origin: (fact: TaskFact, part: 'base' | 'project' | 'parent') => string,
): Map<string, string> {
  const labels = new Map<string, string>();
  const byTitle = new Map<string, TaskFact[]>();
  for (const section of sections) {
    for (const fact of section.items) {
      if (fact.number) {
        labels.set(fact.path, fact.number);
        continue;
      }
      const key = fold(fact.title);
      const group = byTitle.get(key);
      if (group) group.push(fact);
      else byTitle.set(key, [fact]);
    }
  }
  for (const group of byTitle.values()) {
    if (group.length < 2) continue;
    for (const part of ['base', 'project', 'parent'] as const) {
      const values = group.map((fact) => origin(fact, part));
      if (new Set(values.filter(Boolean)).size < 2) continue;
      group.forEach((fact, i) => {
        if (values[i]) labels.set(fact.path, values[i]);
      });
      break;
    }
  }
  return labels;
}

/** A screen's rows in their groups and order; an empty group is left out. */
export function screenList(
  screen: ScreenId | 'all',
  facts: readonly TaskFact[],
  query: ScreenQuery,
  grouped = true,
): ScreenSection[] {
  const shown = facts.filter(
    (f) =>
      (screen === 'all' || onScreen(screen, f)) &&
      (!query.bases || query.bases.has(f.baseId)) &&
      matchesSearch(f, query.search),
  );
  if (screen === 'inbox') return shown.length ? [{ group: 'all', items: shown.sort(byNew) }] : [];
  if (screen !== 'mine' || !grouped) return shown.length ? [{ group: 'all', items: shown.sort(byWork) }] : [];
  const out: ScreenSection[] = [];
  for (const group of MINE_GROUPS) {
    const items = shown.filter((f) => groupOfFact(f) === group).sort(byWork);
    if (items.length) out.push({ group, items });
  }
  return out;
}

/** How many rows each built-in view shows over all the bases. */
export function screenCounts(facts: readonly TaskFact[]): Record<ScreenId, number> {
  const counts: Record<ScreenId, number> = { mine: 0, inbox: 0, waiting: 0 };
  for (const f of facts) for (const s of SCREENS) if (onScreen(s, f)) counts[s]++;
  return counts;
}

/** The action of the screens' and the tasks' links: `obsidian://buba-tasks?…`. */
export const TASKS_LINK_ACTION = 'buba-tasks';

type TasksLink = { screen: ScreenId } | { view: string } | { task: string };

/** A link to Tasks, to a specific view by its stable id, or to a task by its current or former number. */
export function tasksLink(vault: string, to?: TasksLink): string {
  const q = encodeURIComponent;
  const root = `obsidian://${TASKS_LINK_ACTION}?vault=${q(vault)}`;
  if (!to) return root;
  if ('task' in to) return `${root}&task=${q(to.task)}`;
  if ('screen' in to) return `${root}&screen=${q(to.screen)}`;
  return `${root}&view=${q(to.view)}`;
}

/* 
                                                                                                              
                                                       
 */
export function obsidianUrl(vault: string, path: string, number: string | null): string {
  if (number) return tasksLink(vault, { task: number });
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(path)}`;
}

/** What a link of the screens asks for; `null` — nothing Buba knows. */
export function readTasksLink(
  params: Readonly<Record<string, string | undefined>>,
): TasksLink | { section: true } | null {
  const task = typeof params.task === 'string' ? params.task.trim() : '';
  if (task) return { task };
  if (isScreen(params.screen)) return { screen: params.screen };
  if (isId(params.view)) return { view: params.view };
  if (params.task === undefined && params.screen === undefined && params.view === undefined)
    return { section: true };
  return null;
}
