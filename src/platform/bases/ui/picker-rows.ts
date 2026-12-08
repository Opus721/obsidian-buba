// Selection and browsing use the same typed filter, sort order and grouped row labels.
import { Platform, type TFile } from 'obsidian';
import { TITLE_PROP, type PickCondition } from '../../../core/bases/fields.ts';
import { matchAll } from '../../../core/bases/conditional.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Db } from './db.ts';
import type { PickerOptions } from './picker-tools.ts';
import { civilToday } from '../../../core/bases/dates.ts';
import { defaultGroupOrder, groupRows, valueKeys } from '../../../core/bases/groups.ts';
import { parsePriority, priorityLabel } from '../../../core/bases/status.ts';
import { sortKey, sortRows } from '../../../core/bases/own-sort.ts';
import { parseLink } from '../../../core/bases/links.ts';
import { asList, intlLanguage, isEmpty } from '../../../core/bases/values.ts';
import { renderValue, shortListDate } from './cells.ts';
import { filesOf, listFileCount } from './files.ts';
import { makeStackField } from './desktop-list-stack.ts';

/** Read-only picker previews show stored values, including false and zero. */
export function renderPickerProperty(db: Db, cell: HTMLElement, row: TFile, prop: string): boolean {
  const field = db.schema(prop);
  if (field.type === 'checkbox' && typeof db.raw(row, prop) !== 'boolean') return false;
  if (field.type === 'status' && field.display === 'checkbox' && isEmpty(db.raw(row, prop))) return false;
  if (!Platform.isPhone && field.type === 'files') {
    const files = filesOf(db, row, prop);
    if (!files.length) return false;
    listFileCount(cell, files);
    return true;
  }
  if (!renderValue(db, cell, row, prop, { card: true, previewAddresses: true })) return false;
  const date = cell.querySelector<HTMLElement>('.buba-base-date-value, .buba-base-date-stamp');
  cell.toggleClass('has-preview-date', !!date);
  cell.dataset.type = field.type;
  if (Platform.isPhone) {
    if (date && field.type === 'date') {
      const short = shortListDate(field, db.raw(row, prop), field.end && db.raw(row, `note.${field.end}`));
      if (short) date.setText(short);
    }
  } else if (field.type === 'repeat') {
    cell.addClass('buba-base-list-repeat');
  } else {
    cell.toggleClass('mod-person', !!field.people);
    cell.toggleClass('mod-word', (field.type === 'status' || field.type === 'priority') && !!field.showLabel);
    makeStackField(cell, false, null);
  }
  // Inert descendants cannot receive hover. Address previews contain only labels, so their desktop
  // tooltip can be reached without intercepting the row's selection or adding a keyboard stop.
  if (
    !Platform.isPhone &&
    (['url', 'email', 'phone'].includes(field.type) || cell.querySelector('.buba-base-address-summary'))
  )
    cell.inert = false;
  return true;
}

/** Whether a row of the related base meets the field's filter. */
export function pickable(
  db: Db,
  other: Db,
  filter: readonly PickCondition[] | undefined,
  row: TFile,
): boolean {
  if (!filter?.length) return true;
  return matchAll(
    filter,
    (p) => {
      const s = other.schema(p);
      return {
        raw: p === TITLE_PROP ? other.title(row) : other.raw(row, p),
        type: s.type,
        options: s.options,
      };
    },
    civilToday(),
    { rowDone: other.rowDone(row), language: intlLanguage() },
  );
}

const valueOf = (other: Db, f: TFile, p: string) => (p === TITLE_PROP ? other.title(f) : other.raw(f, p));

export function orderedPickerRows(
  db: Db,
  other: Db,
  rows: readonly TFile[],
  { pickerSort, pickerDescending }: PickerOptions,
): readonly TFile[] {
  if (!pickerSort) return rows;
  const field = other.schema(pickerSort);
  return sortRows(rows, [
    {
      key: (f) =>
        sortKey(valueOf(other, f, pickerSort), field, (raw) =>
          asList(raw).map((v) => {
            const link = parseLink(v);
            const row = link && db.resolve(link.path, f.path);
            return row ? db.title(row) : (link?.label ?? '');
          }),
        ),
      descending: !!pickerDescending,
    },
  ]);
}

export function pickerGroups(db: Db, other: Db, files: readonly TFile[], group?: string) {
  if (!group) return [{ key: '', label: null, rows: files }];
  const groupField = other.schema(group);
  const groups = groupRows(files, (f) =>
    valueKeys(valueOf(other, f, group), groupField.type, (path) => db.resolve(path, f.path)?.path ?? null),
  );
  const order = defaultGroupOrder(groupField.type, groupField.options, groups.keys());
  const result: { key: string; label: string | null; rows: readonly TFile[] }[] = [];
  for (const key of order) {
    const section = groups.get(key);
    if (!section) continue;
    const rows = section.items;
    let label = key || t('noValue');
    if (key && groupField.type === 'checkbox') label = t(key === 'true' ? 'checked' : 'unchecked');
    if (key && groupField.type === 'priority') label = priorityLabel(parsePriority(key));
    if (key && groupField.type === 'relation') {
      const row = db.resolve(key, rows[0]!.path);
      label = row ? db.title(row) : (parseLink(section.sample)?.label ?? key);
    }
    result.push({ key, label, rows });
  }
  return result;
}
