// One native list row, shared by a milestone and every relation's page presentation.
import { Platform, type Menu, type TFile } from 'obsidian';
import { TITLE_PROP, type FieldSchema } from '../../../core/bases/fields.ts';
import { linkedNumberWidth } from '../../../core/bases/linked-rows.ts';
import { screenFields } from '../../../core/bases/screens.ts';
import { t } from '../../../core/i18n/dict/bases-relations.ts';
import { t as tm } from '../../../core/i18n/dict/bases-milestones.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';
import type { Db } from './db.ts';
import { projectMilestoneMenus } from './milestone-project.ts';
import { editValue, renderValue } from './cells.ts';
import { markLinkedStatus } from './value-anchor.ts';

export interface LinkedRow {
  key: string;
  file: TFile | null;
  baseId?: string;
  label: string;
  taskCount?: number;
  archived?: boolean;
  milestoneMenu?: (menu: Menu) => void;
}

export function linkedDb(db: Db, row: LinkedRow): Db {
  const base = row.baseId ?? (row.file ? db.store.baseIdOf(row.file.path) : null);
  return base ? db.other(base) : db;
}

export function linkedStatus(db: Db, base: string | null): FieldSchema | null {
  if (!base) return null;
  const fields = db.store.fields(base);
  return (
    screenFields(db.store.base(base), fields)?.status ??
    fields.find((f) => f.type === 'status' && !f.archived) ??
    null
  );
}

function statusField(db: Db, row: LinkedRow): FieldSchema | null {
  return linkedStatus(db, row.baseId ?? (row.file ? db.store.baseIdOf(row.file.path) : null));
}

/** Widths include unseen rows too, so scrolling and the five-row preview never move a title's start. */
export function linkedColumns(host: HTMLElement, db: Db, rows: readonly LinkedRow[]): void {
  const sample = host.createSpan({
    cls: 'buba-screen-number-sample buba-screen-number',
    attr: { 'aria-hidden': 'true' },
  });
  const context = host.ownerDocument.createElement('canvas').getContext?.('2d');
  if (context) {
    const css = host.win.getComputedStyle(sample);
    context.font = css.font || `${css.fontSize} ${css.fontFamily}`;
  }
  const numbers = rows.map((r) => (r.file ? (linkedDb(db, r).rowNumber(r.file) ?? '') : ''));
  const width = linkedNumberWidth(numbers, (text) => context?.measureText(text).width ?? text.length * 8);
  host.setCssProps({ '--buba-screen-number-width': `${width}px` });
  host.toggleClass('is-number-hidden', !width);
  host.toggleClass(
    'has-status',
    rows.some((r) => !!statusField(db, r)),
  );
  sample.remove();
}

export function renderLinkedRow(
  host: HTMLElement,
  db: Db,
  item: LinkedRow,
  open: (file: TFile) => void = db.openRow,
  statusEditable = true,
  keyboardStatus = false,
): HTMLElement {
  const row = host.createDiv({
    cls: 'buba-base-list-row is-aligned buba-screen-row buba-linked-row',
    attr: item.file
      ? { role: 'button', tabindex: '0', 'data-buba-open': item.file.path }
      : { 'aria-disabled': 'true' },
  });
  if (item.milestoneMenu) projectMilestoneMenus.set(row, item.milestoneMenu);
  const left = row.createDiv({ cls: 'buba-base-list-props mod-left' });
  // Empty cells reserve the same columns even for a row without a status or ID.
  const status = left.createDiv({ cls: 'buba-base-list-prop buba-screen-col mod-status' });
  status.setCssProps({ '--buba-base-list-w': Platform.isPhone ? '44px' : '24px' });
  const other = linkedDb(db, item);
  const field = statusField(db, item);
  if (item.file && field) {
    const file = item.file;
    renderValue(other, status, file, field.prop);
    if (!statusEditable) status.inert = true;
    else {
      markLinkedStatus(status, field.prop, db, item.key);
      if (keyboardStatus && !other.baseLocked()) {
        status.setAttrs({ role: 'button', tabindex: '0', 'aria-label': other.displayName(field.prop) });
        pressByKeys(status);
      }
      status.addEventListener('click', (e) => {
        e.stopPropagation();
        editValue(other, status, file, field.prop, () => renderValue(other, status, file, field.prop));
      });
    }
  }
  const number = item.file ? (other.rowNumber(item.file) ?? '') : '';
  left.createSpan({
    cls: 'buba-base-list-prop buba-screen-col mod-number buba-screen-number',
    text: number,
    attr: { title: number },
  });
  const title = row.createDiv({ cls: 'buba-base-list-title' });
  if (item.file) renderValue(other, title, item.file, TITLE_PROP, { icon: false });
  else title.setText(item.label || t('unavailableRow'));
  if (item.taskCount !== undefined)
    row.createSpan({
      cls: 'buba-milestone-count',
      text: String(item.taskCount),
      attr: { 'aria-label': tm('taskCount', { count: item.taskCount }) },
    });
  if (item.archived) row.createSpan({ cls: 'buba-base-empty', text: tm('archived') });
  if (item.file) {
    row.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.stopPropagation();
      open(item.file!);
    });
    pressByKeys(row);
  }
  return row;
}
