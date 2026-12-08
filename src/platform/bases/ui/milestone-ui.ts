// Thin native UI adapter. The service and the store own admission, identity, scopes and persistence.
import { Notice, type TFile } from 'obsidian';
import { type FieldSchema } from '../../../core/bases/fields.ts';
import { locateIn } from '../../../core/bases/paths.ts';
import { readMilestoneField, type MilestoneRef } from '../../../core/bases/milestone.ts';
import { t } from '../../../core/i18n/dict/bases-milestones.ts';
import type { MilestoneItem, MilestoneService, MilestoneTaskItem } from '../milestone-contract.ts';
import type { BasesStore } from '../store.ts';
import type { Db } from './db.ts';
import { showDate } from './cells.ts';
import { renderLinkedRow } from './linked-rows.ts';
import { openRelationPicker } from './relation-picker.ts';
import { openMilestonePicker } from './milestone-picker.ts';
import { openMilestoneCreate, openProjectMilestones } from './milestone-project.ts';
import { renderProjectMilestones, renderTaskMilestone } from './milestone-value.ts';

interface MilestoneRegistration {
  source: MilestoneService;
  port: MilestoneService;
  retire(): void;
}
const services = new WeakMap<BasesStore, MilestoneRegistration>();
const retired = new WeakSet<MilestoneService>();

/** The normal Bases lifetime owns one real service. Viewing a row never creates a catalogue or a service. */
export function registerMilestoneService(store: BasesStore, service: MilestoneService): () => void {
  const previous = services.get(store);
  if (retired.has(service) || previous?.source === service)
    throw new Error('Milestone service lifetime is already owned or retired');
  previous?.retire();
  let live = true;
  const held = { kind: 'held', readonly: true, reason: 'access' } as const;
  const write = async <T>(operation: () => Promise<T>): Promise<T> => {
    if (!live) throw new Error('Milestone service is unavailable');
    return operation();
  };
  // Open pickers may retain this facade after unload. They never call the retired source instance.
  const port: MilestoneService = {
    undo: (...args) => write(() => service.undo(...args)),
    describeBinding: (base) =>
      live ? service.describeBinding(base) : { kind: 'unavailable', readonly: true, reason: 'access' },
    describeMilestone: (ref) => (live ? service.describeMilestone(ref) : held),
    currentForTask: (ref) => (live ? service.currentForTask(ref) : { ...held, project: null, binding: null }),
    listForProject: (ref, options) => (live ? service.listForProject(ref, options) : held),
    tasksForMilestone: (ref) => (live ? service.tasksForMilestone(ref) : held),
    ensureProperty: (...args) => write(() => service.ensureProperty(...args)),
    createForProject: (...args) => write(() => service.createForProject(...args)),
    assign: (...args) => write(() => service.assign(...args)),
    rename: (...args) => write(() => service.rename(...args)),
    archive: (...args) => write(() => service.archive(...args)),
    restore: (...args) => write(() => service.restore(...args)),
    removeEmpty: (...args) => write(() => service.removeEmpty(...args)),
  };
  const registration: MilestoneRegistration = {
    source: service,
    port,
    retire: () => {
      live = false;
      retired.add(service);
    },
  };
  services.set(store, registration);
  return () => {
    registration.retire();
    if (services.get(store) === registration) services.delete(store);
  };
}

export function milestonesFor(db: Pick<Db, 'store'>): MilestoneService | null {
  return services.get(db.store)?.port ?? null;
}

export function milestoneField(field: FieldSchema): 'task' | 'project' | null {
  return field.type === 'relation' ? (readMilestoneField(field.milestone)?.side ?? null) : null;
}

export function milestoneRowRef(db: Db, file: TFile): MilestoneRef | null {
  const at = locateIn(db.store.root, file.path);
  return at?.kind === 'row' && at.rowId ? { baseId: at.baseId, rowId: at.rowId } : null;
}

export function milestoneOwnerField(db: Db, file: TFile, field: FieldSchema): boolean {
  if (field.type !== 'relation') return false;
  const ref = milestoneRowRef(db, file);
  const service = milestonesFor(db);
  if (!ref || !service) return false;
  const stage = service.describeMilestone(ref);
  return (
    stage.kind === 'ready' &&
    stage.binding.catalogBase === ref.baseId &&
    stage.binding.ownerField === field.id
  );
}

function date(item: MilestoneItem): string {
  return item.due && item.dueField ? showDate(item.dueField, item.due) : '';
}

/** null means an ordinary property; a held milestone remains visibly held rather than falling through. */
export function renderMilestoneValue(
  db: Db,
  el: HTMLElement,
  file: TFile,
  prop: string,
  field: FieldSchema = db.schema(prop),
): boolean | null {
  const side = milestoneField(field);
  if (!side) return null;
  const ref = milestoneRowRef(db, file);
  const service = milestonesFor(db);
  if (!ref || !service) {
    el.empty();
    el.createSpan({ cls: 'buba-base-empty', text: t('unavailable') });
    return true;
  }
  if (side === 'task') {
    const snapshot = service.currentForTask(ref);
    renderTaskMilestone(
      el,
      snapshot.kind !== 'held' && snapshot.binding.field.id !== field.id
        ? { kind: 'held', binding: null, project: null, readonly: true, reason: 'binding' }
        : snapshot,
      (target) => db.openRow(target),
    );
  } else {
    const options = (anchor: HTMLElement) => ({
      app: db.app,
      anchor,
      project: ref,
      service,
      date,
      open: (target: TFile) => db.openRow(target),
      done: () => renderMilestoneValue(db, el, file, prop),
    });
    const snapshot = service.listForProject(ref);
    renderProjectMilestones(
      el,
      snapshot.kind === 'ready' && snapshot.binding.field.id !== field.id
        ? { kind: 'held', readonly: true, reason: 'binding' }
        : snapshot,
      {
        open: (target) => db.openRow(target),
        create: (anchor) => {
          openMilestoneCreate(options(anchor));
        },
        more: (anchor) => {
          openProjectMilestones(options(anchor));
        },
      },
    );
  }
  return true;
}

export function editMilestoneValue(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
): boolean {
  const side = milestoneField(db.schema(prop));
  if (!side) return false;
  const ref = milestoneRowRef(db, file);
  if (!ref) {
    new Notice(t('unavailable'));
    done();
    return true;
  }
  const service = milestonesFor(db);
  if (!service) {
    new Notice(t('unavailable'));
    done();
    return true;
  }
  const binding = service.describeBinding(ref.baseId);
  if (binding.kind !== 'ready' || binding.binding.field.id !== db.schema(prop).id) {
    new Notice(t('unavailable'));
    done();
    return true;
  }
  if (side === 'project') {
    openProjectMilestones({
      app: db.app,
      anchor,
      project: ref,
      service,
      date,
      open: (target) => db.openRow(target),
      done,
    });
    return true;
  }
  openMilestonePicker({
    app: db.app,
    anchor,
    task: ref,
    service,
    date,
    open: (target) => db.openRow(target),
    openProject: (project) => {
      const target = db.store.rows(project.baseId).find((file) => db.store.rowId(file) === project.rowId);
      if (target) db.openRow(target);
      else new Notice(t('unavailable'));
    },
    done,
    chooseProject: () => {
      const info = db.store.base(ref.baseId);
      const id = info?.role?.fields.project;
      const project = id ? db.store.fieldById(ref.baseId, id) : undefined;
      if (project?.type === 'relation' && !project.reverseOf)
        openRelationPicker(db, anchor, file, project.prop, done);
      else new Notice(t('unavailable'));
    },
  });
  return true;
}

/** The same native linked row used by relation lists, with the task's own schema and ID. */
export function renderMilestoneTaskRow(host: HTMLElement, db: Db, item: MilestoneTaskItem): HTMLElement {
  return renderLinkedRow(host, db, {
    key: JSON.stringify(item.ref),
    file: item.file,
    baseId: item.ref.baseId,
    label: item.title,
  });
}
