// Milestone values use the existing relation links, icon buttons and measured chip overflow.
import { setIcon, type TFile } from 'obsidian';
import type { MilestoneItem, MilestoneListSnapshot, MilestoneTaskSnapshot } from '../milestone-contract.ts';
import { t } from '../../../core/i18n/dict/bases-milestones.ts';
import { fitChipRow } from '../../ui/chip-row.ts';
import { renderRelationChip } from '../../ui/chip.ts';
import { iconButton } from '../../ui/icon-button.ts';
import './milestone-value.css';

function link(parent: HTMLElement, item: MilestoneItem, open: (file: TFile) => void): HTMLElement {
  const el = renderRelationChip(parent, {
    label: item.title,
    attr: { role: 'link', tabindex: '0', 'data-buba-open': item.file.path },
    icon: (slot) => setIcon(slot, 'diamond'),
  });
  el.addEventListener('click', (event) => {
    event.stopPropagation();
    open(item.file);
  });
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    el.click();
  });
  return el;
}

export function renderTaskMilestone(
  el: HTMLElement,
  snapshot: MilestoneTaskSnapshot,
  open: (file: TFile) => void,
): void {
  el.empty();
  if (snapshot.kind === 'value') {
    const box = el.createDiv({ cls: 'buba-base-pills' });
    link(box, snapshot.value, open);
    if (snapshot.value.archived) box.createSpan({ cls: 'buba-base-empty', text: t('archived') });
    return;
  }
  el.createSpan({
    cls: 'buba-base-empty',
    text: snapshot.kind === 'held' ? snapshot.display || t('unavailable') : t('none'),
  });
}

export interface ProjectMilestoneActions {
  open(file: TFile): void;
  create(anchor: HTMLElement): void;
  more(anchor: HTMLElement): void;
}

export function renderProjectMilestones(
  el: HTMLElement,
  snapshot: MilestoneListSnapshot,
  actions: ProjectMilestoneActions,
): void {
  el.empty();
  if (snapshot.kind === 'held') {
    el.createSpan({ cls: 'buba-base-empty', text: t('unavailable') });
    return;
  }
  const row = el.createDiv({ cls: 'buba-milestone-value' });
  const links = row.createDiv({ cls: 'buba-base-pills buba-milestone-links' });
  for (const item of snapshot.items.filter((item) => !item.archived)) {
    const pill = link(links, item, (file) => actions.open(file));
    pill.createSpan({
      cls: 'buba-milestone-count',
      text: String(item.counts.total),
      attr: { 'aria-label': t('taskCount', { count: item.counts.total }) },
    });
  }
  if (!links.children.length) links.createSpan({ cls: 'buba-base-empty', text: t('empty') });
  else fitChipRow(links, { overflow: 'more', open: (anchor) => actions.more(anchor) });
  const more = iconButton(
    row.createEl('button', {
      cls: 'clickable-icon',
      attr: { type: 'button', 'aria-label': t('more') },
    }),
  );
  setIcon(more, 'more-horizontal');
  more.addEventListener('click', (event) => {
    event.stopPropagation();
    actions.more(more);
  });
  if (!snapshot.readonly) {
    const add = iconButton(
      row.createEl('button', {
        cls: 'clickable-icon',
        attr: { type: 'button', 'aria-label': t('create') },
      }),
    );
    setIcon(add, 'plus');
    add.addEventListener('click', (event) => {
      event.stopPropagation();
      actions.create(add);
    });
  }
}
