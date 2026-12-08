// An ordinary row page includes this section only for a service-recognized milestone.
import type { TFile } from 'obsidian';
import type { Db } from '../platform/bases/ui/db.ts';
import { milestoneRowRef, milestonesFor, renderMilestoneTaskRow } from '../platform/bases/ui/milestone-ui.ts';
import { linkedColumns, type LinkedRow } from '../platform/bases/ui/linked-rows.ts';
import { openLinkedRows } from '../platform/bases/ui/linked-list.ts';
import { t } from '../core/i18n/dict/bases-milestones.ts';
import type { MilestoneTaskItem } from '../platform/bases/milestone-contract.ts';
import { MilestoneTaskList } from './milestone-tasks.ts';

export interface MilestonePageSection {
  refresh(): void;
  destroy(): void;
}

export function milestonePageSection(host: HTMLElement, db: Db, file: TFile): MilestonePageSection | null {
  const ref = milestoneRowRef(db, file);
  if (!ref) return null;
  const service = milestonesFor(db);
  if (!service) return null;
  if (service.describeMilestone(ref).kind === 'none') return null;
  const section = host.createDiv({ cls: 'buba-base-page-milestone-tasks buba-linked-list buba-base-list' });
  const rows = (items: readonly MilestoneTaskItem[]): LinkedRow[] =>
    items.map((item) => ({
      key: JSON.stringify(item.ref),
      file: item.file,
      baseId: item.ref.baseId,
      label: item.title,
    }));
  const read = (): LinkedRow[] | null => {
    if (service.describeMilestone(ref).kind !== 'ready') return null;
    const snapshot = service.tasksForMilestone(ref);
    return snapshot.kind === 'ready' ? rows(snapshot.items) : null;
  };
  const list = new MilestoneTaskList(section, {
    columns: (items) => linkedColumns(section, db, rows(items)),
    all: (anchor) => openLinkedRows(db, anchor, t('tasks'), read),
    row: (item) => renderMilestoneTaskRow(section, db, item),
    version: (item) => JSON.stringify([item.title, item.done, db.store.rowVersion(item.file.path)]),
  });
  const refresh = (): void => {
    const current = service.describeMilestone(ref);
    list.render(
      current.kind === 'ready'
        ? service.tasksForMilestone(ref)
        : {
            kind: 'held',
            readonly: true,
            reason: current.kind === 'held' ? current.reason : 'missing',
          },
    );
  };
  refresh();
  return {
    refresh,
    destroy: () => {
      list.destroy();
      section.remove();
    },
  };
}
