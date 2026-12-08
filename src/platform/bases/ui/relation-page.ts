// Every relation's page presentation is independent of the stored links and of its reverse field.
import { setIcon, type TFile } from 'obsidian';
import { relationLinks } from '../../../core/bases/fits.ts';
import { parseLink } from '../../../core/bases/links.ts';
import { LINKED_PREVIEW } from '../../../core/bases/linked-rows.ts';
import type { FieldSchema } from '../../../core/bases/fields.ts';
import { t } from '../../../core/i18n/dict/bases-relations.ts';
import { t as tb } from '../../../core/i18n/dict/bases.ts';
import { t as tm } from '../../../core/i18n/dict/bases-milestones.ts';
import { fitChipRow } from '../../ui/chip-row.ts';
import { renderRelationChip } from '../../ui/chip.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';
import { iconButton } from '../../ui/icon-button.ts';
import { showDate, type RenderOpts } from './cells.ts';
import { openRelationPicker } from './relation-picker.ts';
import {
  openMilestoneCreate,
  openProjectMilestones,
  projectMilestoneMenu,
  projectMilestoneMenus,
} from './milestone-project.ts';
import { propIcon } from './menus.ts';
import { textButton } from '../../ui/text-button.ts';
import type { Db } from './db.ts';
import { renderIcon } from './icon.ts';
import { allLinkedButton, openLinkedRows } from './linked-list.ts';
import { linkedColumns, renderLinkedRow, type LinkedRow } from './linked-rows.ts';
import { milestoneField, milestoneRowRef, milestonesFor } from './milestone-ui.ts';

/** A missing target may still have a useful title; opaque row IDs are never a displayed title. */
export function missingRelationLabel(value: unknown): string {
  const link = parseLink(value);
  if (!link) return t('unavailableRow');
  return link.label &&
    (link.label !== link.path || !/^[a-z0-9]{14,}$/i.test(link.label)) &&
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(link.label)
    ? link.label
    : t('unavailableRow');
}

export function relationPageRows(
  db: Db,
  file: TFile,
  field: FieldSchema,
  changed?: () => void,
): LinkedRow[] | null {
  const side = milestoneField(field);
  if (side) {
    const service = milestonesFor(db);
    const ref = milestoneRowRef(db, file);
    if (!service || !ref) return null;
    if (side === 'task') {
      const snapshot = service.currentForTask(ref);
      if (snapshot.kind === 'held' || snapshot.binding.field.id !== field.id) return null;
      return snapshot.kind === 'value'
        ? [
            {
              key: snapshot.value.file.path,
              file: snapshot.value.file,
              baseId: snapshot.value.ref.baseId,
              label: snapshot.value.title,
              archived: snapshot.value.archived,
            },
          ]
        : [];
    }
    const snapshot = service.listForProject(ref);
    if (snapshot.kind === 'held' || snapshot.binding.field.id !== field.id) return null;
    return snapshot.items
      .filter((item) => !item.archived)
      .map((item) => ({
        key: item.file.path,
        file: item.file,
        baseId: item.ref.baseId,
        label: item.title,
        taskCount: item.counts.total,
        ...(changed && !snapshot.readonly && !db.baseLocked(ref.baseId)
          ? {
              milestoneMenu: projectMilestoneMenu(
                { app: db.app, service, project: ref, done: changed },
                item,
              ),
            }
          : {}),
      }));
  }
  return storedRelationRows(db, field, db.raw(file, field.prop), file.path);
}

export function storedRelationRows(
  db: Db,
  field: FieldSchema,
  raw: unknown,
  sourcePath: string,
): LinkedRow[] {
  const occurrences = new Map<string, number>();
  return relationLinks(raw).map((value) => {
    const link = parseLink(value);
    const target = link ? db.resolve(link.path, sourcePath, field) : null;
    const identity = link?.path ?? '';
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    return {
      key: JSON.stringify([identity, occurrence]),
      file: target,
      label: target ? db.title(target) || tb('untitled') : missingRelationLabel(value),
    };
  });
}

/** Count stored links, including unresolved ones, without resolving every target just to display a total. */
export function relationTotal(db: Db, file: TFile, field: FieldSchema): number | null {
  if (milestoneField(field)) return relationPageRows(db, file, field)?.length ?? null;
  return relationLinks(db.raw(file, field.prop)).length;
}

/** Prefer the complete-list control over its preceding visible links when returning from that list. */
export function relationFocusTarget(field: HTMLElement, from?: HTMLElement): HTMLElement | null {
  if (
    (from === field || (from?.dataset.prop && from.dataset.prop === field.dataset.prop)) &&
    field.hasAttribute('tabindex')
  )
    return field;
  if (from?.dataset.bubaOpen) {
    const chip = [...field.querySelectorAll<HTMLElement>('[data-buba-open]:not(.is-folded)')].find(
      (target) => !target.hidden && target.dataset.bubaOpen === from.dataset.bubaOpen,
    );
    if (chip) return chip;
  }
  for (const kind of [
    'buba-base-list-compact-marker',
    'buba-relation-count',
    'buba-chip-count',
    'buba-base-subitems-button',
  ]) {
    if (!from?.hasClass(kind)) continue;
    const button = field.querySelector<HTMLElement>('.' + kind + ':not(.is-hidden):not([hidden])');
    if (button) return button;
  }
  return (
    field.querySelector<HTMLElement>(
      '.buba-relation-count, .buba-chip-count:not(.is-hidden), .buba-base-subitems-button',
    ) ??
    field.querySelector<HTMLElement>('[data-buba-open]:not(.is-folded)') ??
    (field.hasAttribute('tabindex') ? field : null)
  );
}

export function relationCountButton(
  parent: HTMLElement,
  db: Db,
  prop: string,
  count: number,
  open: (anchor: HTMLElement) => void,
  page = false,
): HTMLButtonElement {
  const button = textButton(
    parent,
    String(count),
    'quiet',
    {
      onClick: (event) => {
        event.stopPropagation();
        open(button);
      },
    },
    page ? 'buba-relation-count buba-linked-all' : 'buba-relation-count',
  );
  const icon = button.createSpan({ cls: 'buba-text-button-icon', attr: { 'aria-hidden': 'true' } });
  propIcon(icon, db, prop);
  button.prepend(icon);
  button.setAttrs({
    'aria-haspopup': 'dialog',
    'aria-label': db.displayName(prop) + ': ' + t('openAll', { count }),
  });
  return button;
}

export function renderRelationPage(
  db: Db,
  el: HTMLElement,
  file: TFile,
  field: FieldSchema,
  openRelation?: RenderOpts['openRelation'],
): boolean {
  // A note save refreshes the same fields while the caret is far below them. Keep the previous fold until
  // the next batched measurement; otherwise all links expand for one frame and push the editor off screen.
  const previous = el.querySelector<HTMLElement>(
    ':scope > .buba-relation-page > .buba-relation-chips.mod-two-lines',
  );
  el.empty();
  const changed = (): void => {
    if (el.isConnected) renderRelationPage(db, el, file, db.schema(field.prop), openRelation);
  };
  const read = (): readonly LinkedRow[] | null => relationPageRows(db, file, db.schema(field.prop), changed);
  const rows = relationPageRows(db, file, field, changed);
  if (!rows) {
    const ref = milestoneRowRef(db, file);
    const snapshot = ref && milestoneField(field) === 'task' ? milestonesFor(db)?.currentForTask(ref) : null;
    el.createSpan({
      cls: 'buba-base-empty',
      text: snapshot?.kind === 'held' ? snapshot.display || tm('unavailable') : tm('unavailable'),
    });
    return true;
  }
  const title = db.displayName(field.prop);
  const ordinary = !milestoneField(field);
  const open = (anchor: HTMLElement, path?: string) => {
    if (!ordinary) return openLinkedRows(db, anchor, title, read);
    if (openRelation) return openRelation(anchor, path);
    return openRelationPicker(db, anchor, file, field.prop, () => {}, undefined, path);
  };
  const project = milestoneField(field) === 'project';
  const addControls = (parent: HTMLElement): HTMLElement | undefined => {
    // Preserve the project's one-click create and archive/manage entry points in every presentation.
    if (project) {
      const service = milestonesFor(db);
      const ref = milestoneRowRef(db, file);
      const snapshot = service && ref ? service.listForProject(ref) : null;
      if (service && ref && snapshot?.kind === 'ready') {
        const controls = parent.createDiv({ cls: 'buba-milestone-controls' });
        const options = (anchor: HTMLElement) => ({
          app: db.app,
          anchor,
          project: ref,
          service,
          open: (target: TFile) => db.openRow(target),
          date: (item: import('../milestone-contract.ts').MilestoneItem) =>
            item.due && item.dueField ? showDate(item.dueField, item.due) : '',
          done: () => renderRelationPage(db, el, file, db.schema(field.prop)),
        });
        const more = iconButton(
          controls.createEl('button', {
            cls: 'clickable-icon',
            attr: { type: 'button', 'aria-label': tm('more') },
          }),
        );
        setIcon(more, 'more-horizontal');
        more.addEventListener('click', (event) => {
          event.stopPropagation();
          openProjectMilestones(options(more));
        });
        if (!snapshot.readonly && !db.baseLocked(ref.baseId)) {
          const add = iconButton(
            controls.createEl('button', {
              cls: 'clickable-icon',
              attr: { type: 'button', 'aria-label': tm('create') },
            }),
          );
          setIcon(add, 'plus');
          add.addEventListener('click', (event) => {
            event.stopPropagation();
            openMilestoneCreate(options(add));
          });
        }
        return controls;
      }
    }
  };
  return renderRelationRows(db, el, field, rows, read, open, {
    previous,
    addControls,
    picker: !!openRelation,
    editTargetStatus: !ordinary,
  });
}

/** Page presentation works on resolved links; editing and any record-specific actions belong to its caller. */
export function renderRelationRows(
  db: Db,
  el: HTMLElement,
  field: FieldSchema,
  rows: LinkedRow[],
  read: () => readonly LinkedRow[] | null,
  open: (anchor: HTMLElement, path?: string) => void,
  options: {
    previous?: HTMLElement | null;
    addControls?: (parent: HTMLElement) => HTMLElement | undefined;
    picker?: boolean;
    editTargetStatus?: boolean;
  } = {},
): boolean {
  const {
    previous = null,
    addControls = () => undefined,
    picker = false,
    editTargetStatus = false,
  } = options;
  const box = el.createDiv({ cls: 'buba-relation-page' });
  const mode = field.relationDisplay ?? 'chips';
  const ordinary = !milestoneField(field);
  const project = milestoneField(field) === 'project';
  const title = db.displayName(field.prop);
  if (project) box.addClass('is-project-milestone');
  if (mode === 'count') {
    relationCountButton(box, db, field.prop, rows.length, open, true);
    addControls(box);
    return true;
  }
  if (!rows.length) {
    if (project) box.addClass('is-empty-project-milestone');
    box.createSpan({
      cls: 'buba-base-empty',
      text:
        milestoneField(field) === 'task'
          ? tm('none')
          : milestoneField(field) === 'project'
            ? tm('empty')
            : t('empty'),
    });
    addControls(box);
    return true;
  }
  if (mode === 'list') {
    if (project) box.addClass('has-milestone-list');
    const list = box.createDiv({ cls: 'buba-linked-list buba-base-list' });
    linkedColumns(list, db, rows);
    for (const row of rows.slice(0, LINKED_PREVIEW)) {
      const link = renderLinkedRow(
        list,
        db,
        row,
        ordinary ? (target) => open(link, target.path) : db.openRow,
        editTargetStatus,
      );
    }
    if (rows.length > LINKED_PREVIEW) allLinkedButton(box, db, title, read, rows.length, open);
    addControls(box);
    return true;
  }
  const chips = box.createDiv({ cls: 'buba-base-pills buba-relation-chips' });
  for (const row of rows) {
    const chip = renderRelationChip(chips, {
      label: row.label,
      attr: row.file ? { role: 'link', tabindex: '0', 'data-buba-open': row.file.path } : {},
      icon: (slot) =>
        renderIcon(
          slot,
          row.file ? db.rowIcon(row.file) : null,
          milestoneField(field) ? 'diamond' : 'file-text',
        ),
    });
    if (row.milestoneMenu) projectMilestoneMenus.set(chip, row.milestoneMenu);
    if (row.taskCount !== undefined)
      chip.createSpan({
        cls: 'buba-milestone-count',
        text: String(row.taskCount),
        attr: { 'aria-label': tm('taskCount', { count: row.taskCount }) },
      });
    if (row.archived) chip.createSpan({ cls: 'buba-base-empty', text: tm('archived') });
    if (row.file) {
      if (ordinary && picker) {
        chip.setAttrs({
          'data-buba-relation-picker-prop': field.prop,
          'data-buba-relation-picker-path': row.file.path,
        });
      }
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        if (ordinary) open(chip, row.file!.path);
        else db.openRow(row.file!);
      });
      pressByKeys(chip);
    }
  }
  const controls = addControls(chips);
  fitChipRow(chips, {
    overflow: 'more',
    lines: project ? 1 : 2,
    replaces: project ? null : previous,
    hoverPreview: !ordinary,
    phonePreview: project,
    trailingControl: controls,
    open: (anchor) => open(anchor),
  });
  return true;
}
