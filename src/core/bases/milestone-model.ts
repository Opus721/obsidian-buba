// Typed catalogue/binding lookup shared by native UI and scoped agent planning. No discovery by label/backlinks.
import type { BaseInfo } from './base.ts';
import type { FieldSchema } from './fields.ts';
import { noteKey } from './fields.ts';
import { SERVICE_KEYS } from './row.ts';
import { parseLink } from './links.ts';
import { isWireId } from '../link/wire-id.ts';
import { isId } from './ids.ts';
import {
  MILESTONE_KEY,
  readMilestoneCatalog,
  readMilestoneField,
  milestoneCatalogIds,
  type MilestoneRef,
} from './milestone.ts';
export interface MilestoneSchemaWorld {
  bases(): readonly BaseInfo[];
  fields(baseId: string): readonly FieldSchema[];
}
export interface CoreMilestoneCatalog {
  projectsBase: string;
  catalogBase: string;
  ownerField: FieldSchema;
  dueField: FieldSchema | null;
  virtual: boolean;
}
export interface CoreMilestoneBinding extends CoreMilestoneCatalog {
  baseId: string;
  side: 'task' | 'project';
  field: FieldSchema;
  projectField: FieldSchema | null;
}
export type MilestoneContext =
  | { kind: 'ready'; binding: CoreMilestoneBinding }
  | {
      kind: 'eligible';
      side: 'task' | 'project';
      catalog: CoreMilestoneCatalog;
      projectField: FieldSchema | null;
      existingField?: FieldSchema;
    }
  | { kind: 'held' | 'unavailable'; reason: 'binding' | 'project' | 'access' | 'newer' };
const version = (value: unknown, ceiling: number) =>
  value === undefined ||
  (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= ceiling);
const knownField = (field: FieldSchema) =>
  version(field.version, 3) &&
  !Object.hasOwn(field, 'unreadVersion') &&
  !field.rawType &&
  !Object.hasOwn(field, 'unreadMilestone');
const knownBase = (base: BaseInfo) =>
  version(base.version, 4) &&
  !base.unread?.version &&
  !(base.unread?.milestoneCatalog && !base.milestoneCatalog);
const safe = (field: FieldSchema | null | undefined) =>
  !!field &&
  knownField(field) &&
  field.type === 'relation' &&
  !field.rawType &&
  !Object.hasOwn(field, 'unreadMilestone') &&
  !!noteKey(field.prop) &&
  !SERVICE_KEYS.has(noteKey(field.prop)!) &&
  noteKey(field.prop) !== MILESTONE_KEY;
export function milestoneFieldValid(
  field: FieldSchema,
  side: 'task' | 'project',
  catalogBase: string,
  ownerField: string,
): boolean {
  const marker = readMilestoneField(field.milestone);
  return (
    safe(field) &&
    marker?.side === side &&
    field.target === catalogBase &&
    (side === 'task'
      ? field.limit === 'one' && !field.reverseOf
      : field.reverseOf === ownerField && !field.limit)
  );
}
/** One canonical owner schema rule for native/import/service evidence. An archived or future owner is unknown. */
export function milestoneOwnerFieldValid(
  field: FieldSchema | null | undefined,
  projectsBase: string,
): field is FieldSchema {
  return !!field && safe(field) && !field.archived && field.target === projectsBase && !field.reverseOf;
}
export function resolveMilestoneCatalog(
  world: MilestoneSchemaWorld,
  projectsBase: string,
  expected?: string,
): CoreMilestoneCatalog | null {
  const projects = world.bases().find((base) => base.id === projectsBase);
  if (
    !projects?.role ||
    projects.template !== 'projects' ||
    projects.unread?.role ||
    !knownBase(projects) ||
    world.fields(projectsBase).some((field) => !knownField(field))
  )
    return null;
  const candidates = world.bases().filter((base) => base.milestoneCatalog?.projectsBase === projectsBase);
  if (candidates.length > 1) return null;
  if (
    world
      .bases()
      .some(
        (base) =>
          base.unread?.milestoneCatalog &&
          !base.milestoneCatalog &&
          (base.unread.milestoneCatalog.raw as { projectsBase?: unknown } | null)?.projectsBase ===
            projectsBase,
      )
  )
    return null;
  const base = candidates[0];
  if (base) {
    const catalog = readMilestoneCatalog(base.milestoneCatalog);
    if (
      !knownBase(base) ||
      world.fields(base.id).some((field) => !knownField(field)) ||
      !catalog ||
      (expected && base.id !== expected) ||
      world.fields(base.id).some((field) => field.prop === `note.${MILESTONE_KEY}`)
    )
      return null;
    const owner = world.fields(base.id).find((field) => field.id === catalog.ownerField);
    if (!milestoneOwnerFieldValid(owner, projectsBase)) return null;
    const due = catalog.dueField
      ? world.fields(base.id).find((field) => field.id === catalog.dueField)
      : undefined;
    return {
      projectsBase,
      catalogBase: base.id,
      ownerField: owner,
      dueField: due?.type === 'date' && !due.rawType ? due : null,
      virtual: false,
    };
  }
  const ids = milestoneCatalogIds(projectsBase);
  if ((expected && expected !== ids.catalogBase) || world.bases().some((base) => base.id === ids.catalogBase))
    return null;
  return {
    projectsBase,
    catalogBase: ids.catalogBase,
    ownerField: {
      id: ids.ownerField,
      prop: 'note.Project',
      type: 'relation',
      target: projectsBase,
      limit: 'one',
    },
    dueField: { id: ids.dueField, prop: 'note.Due', type: 'date' },
    virtual: true,
  };
}
export function resolveMilestoneBinding(world: MilestoneSchemaWorld, baseId: string): MilestoneContext {
  const base = world.bases().find((item) => item.id === baseId);
  if (!base) return { kind: 'unavailable', reason: 'access' };
  const fields = world.fields(baseId);
  if (!knownBase(base) || fields.some((field) => !knownField(field)))
    return { kind: 'held', reason: 'newer' };
  const tagged = fields.filter((field) => !!field.milestone || Object.hasOwn(field, 'unreadMilestone'));
  if (tagged.length > 1 || Object.hasOwn(base.role?.unread?.fields ?? {}, 'milestone'))
    return { kind: 'held', reason: 'binding' };
  const any =
    fields.some((field) => !!field.milestone || Object.hasOwn(field, 'unreadMilestone')) ||
    Object.hasOwn(base.role?.fields ?? {}, 'milestone');
  if (!base.role || (base.template !== 'tasks' && base.template !== 'projects'))
    return any ? { kind: 'held', reason: 'binding' } : { kind: 'unavailable', reason: 'binding' };
  const side = base.template === 'tasks' ? 'task' : 'project';
  const projectField =
    side === 'task' ? fields.find((field) => field.id === base.role?.fields.project) : null;
  if (side === 'task' && (!safe(projectField) || projectField!.reverseOf || !projectField!.target))
    return { kind: 'unavailable', reason: 'project' };
  const projectBase = side === 'task' ? projectField!.target! : base.id;
  const part = base.role.fields.milestone;
  const field = part ? fields.find((value) => value.id === part) : tagged[0];
  if (part && !field) return { kind: 'held', reason: 'binding' };
  const catalog = resolveMilestoneCatalog(world, projectBase, field?.target);
  if (!catalog) return { kind: 'held', reason: 'binding' };
  if (!field) return { kind: 'eligible', side, catalog, projectField: projectField ?? null };
  if (!milestoneFieldValid(field, side, catalog.catalogBase, catalog.ownerField.id))
    return { kind: 'held', reason: 'binding' };
  if (!part)
    return { kind: 'eligible', side, catalog, projectField: projectField ?? null, existingField: field };
  return { kind: 'ready', binding: { ...catalog, baseId, side, field, projectField: projectField ?? null } };
}
export type MilestoneValue = { kind: 'empty' } | { kind: 'value'; ref: MilestoneRef } | { kind: 'invalid' };
/** Every named/legacy path needs the caller's actual scoped resolver. Labels are never row identities. */
export function readMilestoneValue(
  raw: unknown,
  targetBase: string,
  resolve?: (path: string, target: string) => MilestoneRef | null,
): MilestoneValue {
  if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0))
    return { kind: 'empty' };
  const values = Array.isArray(raw) ? raw : [raw];
  if (values.length !== 1 || typeof values[0] !== 'string' || !/^\[\[[^\]\r\n]+\]\]$/.test(values[0]))
    return { kind: 'invalid' };
  const parsed = parseLink(values[0]);
  if (!parsed) return { kind: 'invalid' };
  const found = resolve
    ? resolve(parsed.path, targetBase)
    : isId(parsed.path)
      ? { baseId: targetBase, rowId: parsed.path }
      : null;
  return found?.baseId === targetBase && isWireId(found.rowId)
    ? { kind: 'value', ref: found }
    : { kind: 'invalid' };
}

/** Presence of protected semantics, independent of a receiver's ability to interpret or publish them. */
export function hasMilestoneData(base: BaseInfo | undefined, fields: readonly FieldSchema[]): boolean {
  return (
    !!base &&
    (!!base.milestoneCatalog ||
      !!base.unread?.milestoneCatalog ||
      Object.hasOwn(base.role?.fields ?? {}, 'milestone') ||
      Object.hasOwn(base.role?.unread?.fields ?? {}, 'milestone') ||
      (typeof base.version === 'number' && base.version >= 4) ||
      fields.some((field) => !!field.milestone || Object.hasOwn(field, 'unreadMilestone')))
  );
}
