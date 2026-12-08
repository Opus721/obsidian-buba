// The groups of a status field, as Notion has them: "Not started", "In progress", "Done". Kept apart from
// status.ts so the field schema (fields.ts) can name them without importing the status logic.

export const STATUS_GROUPS = ['todo', 'progress', 'done'] as const;
export type StatusGroup = (typeof STATUS_GROUPS)[number];

/* 
                                                                                                                 
                                                                                                                   
                                  
 */
export type StatusKind = 'backlog' | 'cancelled' | 'inbox';

export function isStatusGroup(value: unknown): value is StatusGroup {
  return (STATUS_GROUPS as readonly unknown[]).includes(value);
}
