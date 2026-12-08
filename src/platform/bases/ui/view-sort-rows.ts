import { setIcon } from 'obsidian';
import { moveItem } from '../../../core/bases/order.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { setCrossIcon } from '../../ui/cross-icon.ts';
import { makeSortable } from './drag.ts';
import { menuRow } from './popover.ts';

interface SortOptions<Rule> {
  sorts: readonly Rule[];
  prop: (rule: Rule) => string;
  label: (prop: string) => string;
  icon: (prop: string) => string;
  write: (sorts: Rule[]) => void;
  add: () => void;
}

export function viewSortRows<Rule extends { direction: 'ASC' | 'DESC' }>(
  el: HTMLElement,
  { sorts, prop, label, icon, write, add }: SortOptions<Rule>,
): void {
  const list = el.createDiv({ cls: 'buba-base-sort-list' });
  for (const sort of sorts) {
    const property = prop(sort);
    const row = menuRow(
      list,
      {
        icon: icon(property),
        label: label(property),
        value: sort.direction === 'ASC' ? t('ascending') : t('descending'),
      },
      () =>
        write(
          sorts.map((rule) =>
            rule === sort ? { ...rule, direction: rule.direction === 'ASC' ? 'DESC' : 'ASC' } : rule,
          ),
        ),
    );
    row.addClass('buba-base-sort-row', 'buba-base-sort-rule');
    const grip = row.createSpan({
      cls: 'buba-base-drag-handle',
      attr: { 'aria-label': t('dragToMove') },
    });
    setIcon(grip, 'grip-vertical');
    row.prepend(grip);
    const remove = row.createSpan({ cls: 'buba-base-pop-btn', attr: { 'aria-label': t('removeSort') } });
    setCrossIcon(remove);
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      write(sorts.filter((rule) => rule !== sort));
    });
  }
  makeSortable(list, {
    item: '.buba-base-sort-row',
    handle: '.buba-base-drag-handle',
    onDrop: (from, to) => write(moveItem(sorts, from, to)),
  });
  const addSort = menuRow(el, { icon: 'plus', label: t('addSort'), arrow: true }, add);
  addSort.dataset.keep = 'true';
  addSort.setAttr('data-setting', 'sort-add');
}
