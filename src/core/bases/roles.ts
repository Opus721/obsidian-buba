// The tracker's fields by their role (stage 9, the agent's task commands): which field of a base is the status,
// the due date, the assignee, the owner's attention. Found by type, and by the names and options the «Tasks»
//                                                                                                              
// when Buba speaks English. A base made by hand with the same names gets the same roles. No `obsidian` import.
import { noteKey, propName, type FieldSchema, type SelectOption } from './fields.ts';
import { SERVICE_KEYS } from './row.ts';
import { groupOf } from './status.ts';
import { isWord } from './words.ts';

export interface TrackerRoles {
  /** The first status field (by id, as "overdue" picks it: `Db.rowDone`). */
  status: FieldSchema | null;
  /*                                                                                                    */
  due: FieldSchema | null;
  repeat: FieldSchema | null;
  priority: FieldSchema | null;
  /*                                                                                             */
  assignee: FieldSchema | null;
  /*                                                                                                            */
  attention: FieldSchema | null;
}

const named = (f: FieldSchema, key: string) =>
  isWord(key, f.label ?? '') || isWord(key, propName(f.prop)) || isWord(key, noteKey(f.prop) ?? '');
const hasOption = (f: FieldSchema, key: string) => !!f.options?.some((o) => isWord(key, o.name));

/** Resolve an editable due date. An explicitly configured repeat precedes the tracker's binding. */
export function dueDateField(
  fields: readonly FieldSchema[],
  options: { roleId?: string; dateProp?: string; fallback?: boolean } = {},
): FieldSchema | null {
  const ends = new Set(fields.filter((f) => f.type === 'date' && f.end).map((f) => f.end));
  const dates = fields.filter((f) => {
    const key = noteKey(f.prop);
    return (
      f.type === 'date' && !!key && !SERVICE_KEYS.has(key) && !f.archived && !f.reverseOf && !ends.has(key)
    );
  });
  const configured = fields.find((f) => f.type === 'repeat' && !f.archived)?.dateField;
  return (
    dates.find((f) => f.prop === options.dateProp) ??
    dates.find((f) => f.id === options.roleId) ??
    dates.find((f) => f.prop === configured) ??
    dates.find((f) => named(f, 'tplDue')) ??
    (options.fallback === false ? null : (dates[0] ?? null))
  );
}

export function trackerRoles(
  fields: readonly FieldSchema[],
  bindings?: Readonly<Record<string, string>>,
): TrackerRoles {
  const statuses = fields.filter(
    (f) => f.type === 'status' && noteKey(f.prop) && !f.archived && !f.reverseOf,
  );
  const status =
    statuses.find((f) => f.id === bindings?.status) ??
    statuses.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ??
    null;
  const repeat = fields.find((f) => f.type === 'repeat') ?? null;
  const due = dueDateField(fields, { roleId: bindings?.due });
  const selects = fields.filter((f) => f.type === 'select');
  return {
    status,
    due,
    repeat,
    priority: fields.find((f) => f.type === 'priority') ?? null,
    assignee:
      selects.find((f) => named(f, 'tplAssignee')) ?? selects.find((f) => hasOption(f, 'tplAgent')) ?? null,
    attention:
      selects.find((f) => named(f, 'tplAttention')) ?? selects.find((f) => hasOption(f, 'tplNeeded')) ?? null,
  };
}

/** Options of the roles, by meaning; `undefined` when the field has none. */
export const roleOptions = {
  /* 
                                                                                                               
                                                                                      
   */
  progress: (status: FieldSchema): SelectOption | undefined => {
    const group = status.options?.filter((o) => groupOf(o) === 'progress') ?? [];
    return (
      group.find((o) => isWord('tplInProgress', o.name) || isWord('statusInProgress', o.name)) ?? group[0]
    );
  },
  /** The first "Done" option that is not a cancellation, as a status checkbox marks it (`toggledStatus`). */
  done: (status: FieldSchema): SelectOption | undefined =>
    status.options?.find((o) => groupOf(o) === 'done' && o.kind !== 'cancelled') ??
    status.options?.find((o) => groupOf(o) === 'done'),
  agent: (assignee: FieldSchema): SelectOption | undefined =>
    assignee.options?.find((o) => isWord('tplAgent', o.name)),
  /*                                                                             */
  me: (assignee: FieldSchema): SelectOption | undefined =>
    assignee.options?.find((o) => isWord('tplMe', o.name)) ??
    assignee.options?.find((o) => o.name === assignee.default),
  needed: (attention: FieldSchema): SelectOption | undefined =>
    attention.options?.find((o) => isWord('tplNeeded', o.name)) ?? attention.options?.[0],
  answered: (attention: FieldSchema): SelectOption | undefined =>
    attention.options?.find((o) => isWord('tplAnswered', o.name)) ?? attention.options?.[1],
};
