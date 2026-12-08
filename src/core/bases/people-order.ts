import { JOURNAL_DIR } from '../storage/types.ts';
import type { Person } from './people.ts';

/** The vault's list order is independent of a base's columns and rows. */
export const PEOPLE_ORDER_PATH = `${JOURNAL_DIR}/people-order.json`;
export type PeopleOrderMode = 'manual' | 'asc' | 'desc';
export interface PeopleOrder {
  mode: PeopleOrderMode;
  ids: string[];
}

export function readPeopleOrder(raw: unknown): PeopleOrder | null {
  if (!raw || typeof raw !== 'object' || !('mode' in raw)) return null;
  const { mode } = raw;
  if (mode !== 'manual' && mode !== 'asc' && mode !== 'desc') return null;
  const ids = 'ids' in raw && Array.isArray(raw.ids) ? raw.ids : [];
  return { mode, ids: [...new Set(ids.filter((v): v is string => typeof v === 'string' && !!v))] };
}

/** Unpositioned people retain the old directory order (owner, people, agents) at the end. */
export function orderPeople(people: Person[], order: PeopleOrder): Person[] {
  if (order.mode !== 'manual') {
    const direction = order.mode === 'asc' ? 1 : -1;
    return people.sort((a, b) => direction * a.name.localeCompare(b.name));
  }
  if (!order.ids.length) return people;
  const positions = new Map(order.ids.map((id, index) => [id, index]));
  return people.sort(
    (a, b) => (positions.get(a.id) ?? positions.size) - (positions.get(b.id) ?? positions.size),
  );
}
