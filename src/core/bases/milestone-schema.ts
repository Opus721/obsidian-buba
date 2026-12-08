// Wire-free milestone persistence leaf. Older admission ceilings remain closed until native writers are assembled.
import { isWireId } from '../link/wire-id.ts';
export const MILESTONE_KEY = 'buba-milestone';
/** Private existing-history part, not a YAML property or a public field. */
export const MILESTONE_STATE_PART = '@milestone';
export const MILESTONE_BASE_FORMAT = 4;
export const MILESTONE_FIELD_FORMAT = 3;
export const MILESTONE_ROW_FORMAT = 4;
export interface MilestoneRef {
  baseId: string;
  rowId: string;
}
export interface MilestoneCatalog {
  v: 1;
  projectsBase: string;
  ownerField: string;
  dueField?: string;
}
export interface MilestoneField {
  v: 1;
  side: 'task' | 'project';
}
export interface MilestoneMarker {
  v: 1;
  archived?: true;
  /** Actual on-disk state identity. Mandatory on newly owned stage mutations, absent only on legacy reads. */
  revision?: string;
}
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));
export function readMilestoneCatalog(raw: unknown): MilestoneCatalog | null {
  return object(raw) &&
    raw.v === 1 &&
    isWireId(raw.projectsBase) &&
    isWireId(raw.ownerField) &&
    (raw.dueField === undefined || isWireId(raw.dueField)) &&
    keys(raw, ['v', 'projectsBase', 'ownerField', 'dueField'])
    ? {
        v: 1,
        projectsBase: raw.projectsBase,
        ownerField: raw.ownerField,
        ...(raw.dueField === undefined ? {} : { dueField: raw.dueField }),
      }
    : null;
}
export function readMilestoneField(raw: unknown): MilestoneField | null {
  return object(raw) &&
    raw.v === 1 &&
    (raw.side === 'task' || raw.side === 'project') &&
    keys(raw, ['v', 'side'])
    ? { v: 1, side: raw.side }
    : null;
}
export function readMilestoneMarker(raw: unknown): MilestoneMarker | null {
  return object(raw) &&
    raw.v === 1 &&
    (!Object.hasOwn(raw, 'archived') || raw.archived === true) &&
    (raw.revision === undefined ||
      (typeof raw.revision === 'string' && /^[a-f0-9]{64}$/.test(raw.revision))) &&
    keys(raw, ['v', 'archived', 'revision'])
    ? {
        v: 1,
        ...(raw.archived === true ? { archived: true } : {}),
        ...(raw.revision === undefined ? {} : { revision: raw.revision }),
      }
    : null;
}
