const DESKTOP = ['status', 'priority', 'number', 'title', 'base', 'project', 'due', 'assignee'] as const;
const PHONE = ['status', 'priority', 'title', 'base', 'number', 'assignee'] as const;

export function taskRowDefaults(phone: boolean): readonly string[] {
  return phone ? PHONE : DESKTOP;
}
