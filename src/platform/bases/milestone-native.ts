// Unconditional native admission. UI services/tokens never replace this actual frontmatter boundary.
import type { TFile } from 'obsidian';
import type { BasesStore } from './store.ts';
import { locateIn, rowPath } from '../../core/bases/paths.ts';
import { isId } from '../../core/bases/ids.ts';
import { noteKey, type FieldSchema } from '../../core/bases/fields.ts';
import { ROW_FORMAT_KEY, rowFormat } from '../../core/bases/row-format.ts';
import {
  MILESTONE_KEY,
  readMilestoneMarker,
  sameMilestoneRef,
  type MilestoneRef,
} from '../../core/bases/milestone.ts';
import {
  resolveMilestoneBinding,
  readMilestoneValue,
  resolveMilestoneCatalog,
} from '../../core/bases/milestone-model.ts';
import type { MilestoneReason } from './milestone-contract.ts';
export class MilestoneRefused extends Error {
  readonly reason: MilestoneReason;
  constructor(reason: MilestoneReason) {
    super(`Milestone ${reason}`);
    this.name = 'MilestoneRefused';
    this.reason = reason;
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export function milestoneFileRef(store: BasesStore, file: TFile): MilestoneRef | null {
  const where = locateIn(store.root, file.path);
  return where?.kind === 'row' && where.rowId ? { baseId: where.baseId, rowId: where.rowId } : null;
}
export function milestoneNativeWorld(store: BasesStore) {
  return {
    bases: () => store.bases(),
    fields: (base: string) =>
      [...store.fields(base), ...store.archivedFields(base)].filter(
        (field, index, all) => all.findIndex((other) => other.id === field.id) === index,
      ),
  };
}
export function resolveNativeMilestone(
  store: BasesStore,
  path: string,
  target: string,
  from: TFile,
): MilestoneRef | null {
  const file = isId(path)
    ? store.app.vault.getFileByPath(rowPath(target, path, store.root))
    : store.app.metadataCache.getFirstLinkpathDest(path, from.path);
  if (!file) return null;
  const ref = milestoneFileRef(store, file);
  return ref?.baseId === target ? ref : null;
}
export function readNativeMilestoneValue(store: BasesStore, raw: unknown, target: string, from: TFile) {
  return readMilestoneValue(raw, target, (path, base) => resolveNativeMilestone(store, path, base, from));
}
export type MilestoneNativeMode = 'ordinary' | 'assignment' | 'stage-create' | 'stage-state';
/** Return a complete candidate; no file, overlay or log is changed until every invariant passes. */
export function admitMilestoneEdit(
  store: BasesStore,
  file: TFile,
  before: Record<string, unknown>,
  candidate: Record<string, unknown>,
  touched: ReadonlySet<string>,
  mode: MilestoneNativeMode,
  via: string,
): Record<string, unknown> {
  const ref = milestoneFileRef(store, file);
  if (!ref) return candidate;
  const base = store.base(ref.baseId),
    world = milestoneNativeWorld(store),
    fields = world.fields(ref.baseId);
  const format = rowFormat(before);
  if (format === 'unreadable' || (typeof format === 'number' && format > 4))
    throw new MilestoneRefused('newer');
  const catalog = base?.milestoneCatalog;
  const anyTyped =
    fields.some((field) => !!field.milestone || Object.hasOwn(field, 'unreadMilestone')) ||
    Object.hasOwn(base?.role?.fields ?? {}, 'milestone');
  if (typeof format === 'number' && format >= 4 && !catalog && !anyTyped)
    throw new MilestoneRefused('binding');
  const next = { ...candidate };
  if (typeof format === 'number')
    next[ROW_FORMAT_KEY] = Math.max(
      format,
      typeof rowFormat(next) === 'number' ? (rowFormat(next) as number) : format,
    );
  if (catalog) {
    const previous = readMilestoneMarker(before[MILESTONE_KEY]),
      marker = readMilestoneMarker(next[MILESTONE_KEY]);
    const wasStage = !!previous && typeof format === 'number' && format >= 4;
    if (
      mode !== 'stage-create' &&
      ((typeof format === 'number' &&
        format >= 4 &&
        !previous &&
        !store.milestoneOrdinaryKnown(ref.baseId, ref.rowId, before)) ||
        (previous && !(typeof format === 'number' && format >= 4)))
    )
      throw new MilestoneRefused('binding');
    if (!wasStage && mode !== 'stage-create') {
      if (Object.hasOwn(next, MILESTONE_KEY) && !same(before[MILESTONE_KEY], next[MILESTONE_KEY]))
        throw new MilestoneRefused('binding');
      return next; // Ordinary documents in a mixed catalogue keep ordinary native behavior.
    }
    const binding = resolveMilestoneCatalog(world, catalog.projectsBase, ref.baseId);
    if (!binding || binding.virtual || !marker) throw new MilestoneRefused('binding');
    const key = noteKey(binding.ownerField.prop)!;
    const oldOwner = readNativeMilestoneValue(store, before[key], catalog.projectsBase, file),
      owner = readNativeMilestoneValue(store, next[key], catalog.projectsBase, file);
    if (
      owner.kind !== 'value' ||
      (wasStage && (oldOwner.kind !== 'value' || !sameMilestoneRef(oldOwner.ref, owner.ref)))
    )
      throw new MilestoneRefused('project');
    if (wasStage && !same(before[MILESTONE_KEY], next[MILESTONE_KEY]) && mode !== 'stage-state')
      throw new MilestoneRefused('binding');
    if (!wasStage && mode !== 'stage-create') throw new MilestoneRefused('binding');
    if ((mode === 'stage-state' || mode === 'stage-create') && !marker.revision)
      throw new MilestoneRefused('binding');
    next[ROW_FORMAT_KEY] = Math.max(typeof format === 'number' ? format : 1, 4);
    return next;
  }
  if (!anyTyped) return next;
  const context = resolveMilestoneBinding(world, ref.baseId);
  const changed = (key: string) => !same(before[key], next[key]);
  if (context.kind === 'ready' && context.binding.side === 'project') {
    // Its milestone list belongs to the catalogue's owner field. Other project relations are ordinary.
    if (changed(noteKey(context.binding.field.prop)!)) throw new MilestoneRefused('binding');
    return next;
  }
  const relatedKeys = new Set(
    fields
      .filter(
        (field) => field.milestone || field.id === base?.role?.fields.milestone || field.type === 'relation',
      )
      .map((field) => noteKey(field.prop))
      .filter((key): key is string => !!key),
  );
  if (context.kind !== 'ready') {
    if ([...relatedKeys].some((key) => changed(key))) throw new MilestoneRefused('binding');
    return next;
  }
  const binding = context.binding,
    projectKey = noteKey(binding.projectField!.prop)!,
    stageKey = noteKey(binding.field.prop)!;
  const conditional = changed(projectKey) || changed(stageKey) || mode === 'assignment';
  if (!conditional) return next;
  if (via === 'svc' && mode !== 'assignment') throw new MilestoneRefused('binding'); // No legacy v1 semantic application.
  const beforeProject = readNativeMilestoneValue(store, before[projectKey], binding.projectsBase, file);
  const project = readNativeMilestoneValue(store, next[projectKey], binding.projectsBase, file);
  const projectChanged =
    beforeProject.kind !== project.kind ||
    (beforeProject.kind === 'value' &&
      project.kind === 'value' &&
      !sameMilestoneRef(beforeProject.ref, project.ref));
  if (projectChanged && !touched.has(stageKey)) delete next[stageKey];
  const chosen = readNativeMilestoneValue(store, next[stageKey], binding.catalogBase, file);
  if (chosen.kind === 'invalid') throw new MilestoneRefused('assignment');
  if (chosen.kind === 'value') {
    if (project.kind !== 'value') throw new MilestoneRefused('project');
    const stage = store.app.vault.getFileByPath(rowPath(chosen.ref.baseId, chosen.ref.rowId, store.root));
    if (!stage || store.milestoneDeletionPending(stage.path) || store.newer(chosen.ref.baseId))
      throw new MilestoneRefused('binding');
    const fm = store.frontmatter(stage),
      marker = readMilestoneMarker(fm[MILESTONE_KEY]),
      stageFormat = rowFormat(fm);
    if (!marker || stageFormat !== 4) throw new MilestoneRefused('binding');
    const owner = readNativeMilestoneValue(
      store,
      fm[noteKey(binding.ownerField.prop)!],
      binding.projectsBase,
      stage,
    );
    if (owner.kind !== 'value' || !sameMilestoneRef(owner.ref, project.ref))
      throw new MilestoneRefused('project');
    const old = readNativeMilestoneValue(store, before[stageKey], binding.catalogBase, file);
    if (
      marker.archived &&
      !(old.kind === 'value' && sameMilestoneRef(old.ref, chosen.ref) && !projectChanged)
    )
      throw new MilestoneRefused('changed');
  }
  if (changed(stageKey) || mode === 'assignment')
    next[ROW_FORMAT_KEY] = Math.max(typeof format === 'number' ? format : 1, 4);
  return next;
}
/** Exact semantic field identities cannot be repurposed behind a generic relation editor. */
export function admitMilestoneField(
  store: BasesStore,
  baseId: string,
  was: FieldSchema | undefined,
  next: Partial<FieldSchema> | null,
): void {
  const catalog = store.base(baseId)?.milestoneCatalog;
  const owner = !!was && catalog?.ownerField === was.id;
  if (was?.milestone || Object.hasOwn(was ?? {}, 'unreadMilestone') || owner) {
    if (!next) throw new MilestoneRefused('binding');
    for (const key of ['type', 'prop', 'target', 'limit', 'reverseOf', 'milestone'] as const)
      if (!same(was?.[key], next[key])) throw new MilestoneRefused('binding');
  }
  if (next?.prop === `note.${MILESTONE_KEY}` && catalog) throw new MilestoneRefused('binding');
}

export function milestoneRowScopeKnown(store: BasesStore, baseId: string): boolean {
  const base = store.base(baseId),
    fields = milestoneNativeWorld(store).fields(baseId);
  return (
    !!base?.milestoneCatalog ||
    !!base?.unread?.milestoneCatalog ||
    Object.hasOwn(base?.role?.fields ?? {}, 'milestone') ||
    Object.hasOwn(base?.role?.unread?.fields ?? {}, 'milestone') ||
    fields.some((field) => !!field.milestone || Object.hasOwn(field, 'unreadMilestone')) ||
    store.bases().some((catalog) => catalog.milestoneCatalog?.projectsBase === baseId)
  );
}

export function milestoneRowSemanticsHeld(
  store: BasesStore,
  baseId: string,
  fm: Record<string, unknown>,
  rowId?: string,
): boolean {
  const format = rowFormat(fm);
  if (
    rowId &&
    store.milestoneRowWasProtected(baseId, rowId) &&
    (format !== 4 || !readMilestoneMarker(fm[MILESTONE_KEY]))
  )
    return true;
  if (format !== 4) return false;
  if (!milestoneRowScopeKnown(store, baseId)) return true;
  return (
    !!store.base(baseId)?.milestoneCatalog &&
    !readMilestoneMarker(fm[MILESTONE_KEY]) &&
    !(rowId && store.milestoneOrdinaryKnown(baseId, rowId, fm))
  );
}
