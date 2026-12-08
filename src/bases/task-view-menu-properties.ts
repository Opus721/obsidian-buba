import { TITLE_PROP } from '../core/bases/fields.ts';
import { listPropertyOrder } from '../core/bases/order.ts';
import { taskRowDefaults } from '../core/bases/task-row-columns.ts';
import type { TaskView, TaskViewField } from '../core/bases/task-views.ts';

export const taskPropertyKey = (prop: string): string => (prop === TITLE_PROP ? 'title' : prop);
export const taskPropertyProp = (key: string): string => (key === 'title' ? TITLE_PROP : key);

export function taskPropertyOrder(
  view: TaskView,
  fields: readonly TaskViewField[],
  phone: boolean,
): string[] {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const stored =
    (phone ? view.phone : view.desktop) ?? taskRowDefaults(phone).filter((key) => byKey.has(key));
  const props = [...new Set(stored.map(taskPropertyProp))];
  return listPropertyOrder(props, (prop) => byKey.get(taskPropertyKey(prop))?.type ?? 'text', phone);
}
