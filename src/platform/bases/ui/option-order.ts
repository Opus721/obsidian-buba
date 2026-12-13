import { setIcon } from 'obsidian';
import type { FieldSchema, SelectOption } from '../../../core/bases/fields.ts';
import { optionsBySet, reorderedRun } from '../../../core/bases/labels.ts';
import { moveItem } from '../../../core/bases/order.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Db } from './db.ts';
import { makeSortable } from './drag.ts';

export function optionGrip(row: HTMLElement): void {
  setIcon(
    row.createSpan({ cls: 'buba-base-drag', attr: { 'aria-label': t('dragToMove') } }),
    'grip-vertical',
  );
}

/** A drag can outlive the panel, the view or the field that supplied its indices. */
export function optionTarget(db: Db, list: HTMLElement, opened: FieldSchema): () => FieldSchema | null {
  const base = db.baseId;
  const scope = db.view?.valuePickerScope?.();
  return () => {
    if (
      !list.isConnected ||
      list.closest('.is-closing') ||
      db.baseId !== base ||
      db.view?.valuePickerScope?.() !== scope ||
      db.structureRefused()
    )
      return null;
    const now = db.schema(opened.prop);
    return now.id === opened.id && now.type === opened.type && !now.people ? now : null;
  };
}

function runs(field: FieldSchema, options: SelectOption[]) {
  return field.type === 'multi' && !field.people ? optionsBySet(field, options) : [{ set: null, options }];
}

/** The picker and settings use the same headings and reorder only the options under one heading.
 * A search result is not an order; people are ordered by their directory, never by a schema write. */
export function optionRuns(
  parent: HTMLElement,
  db: Db,
  opened: FieldSchema,
  options: SelectOption[],
  sortable: boolean,
  render: (box: HTMLElement, option: SelectOption) => void,
  changed: () => void,
): void {
  if (!options.length) return;
  for (const run of runs(opened, options)) {
    if (run.set)
      parent.createDiv({
        cls: 'buba-base-pop-section',
        text: run.set.one ? `${run.set.name} · ${t('optionSetOne').toLowerCase()}` : run.set.name,
      });
    const box = parent.createDiv({ cls: 'buba-base-picker-run' });
    for (const option of run.options) render(box, option);
    if (!sortable || opened.people || run.options.length < 2) continue;
    const current = optionTarget(db, box, opened);
    const names = run.options.map((o) => o.name);
    makeSortable(box, {
      item: '.buba-base-picker-row',
      handle: '.buba-base-drag',
      onDrop: (from, to) => {
        const now = current();
        if (!now?.options) return;
        const live = runs(now, now.options).find((r) => r.set?.name === run.set?.name);
        if (!live || live.options.length !== names.length || live.options.some((o, i) => o.name !== names[i]))
          return;
        db.saveSchema(now.prop, { ...now, options: reorderedRun(now.options, moveItem(names, from, to)) });
        changed();
      },
    });
  }
}
