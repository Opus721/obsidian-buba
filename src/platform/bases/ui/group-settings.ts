import { setIcon } from 'obsidian';
import { isDateLike, type FieldType } from '../../../core/bases/fields.ts';
import {
  BOARD_GROUPS_MAX,
  DATE_GROUPINGS,
  hideAllGroups,
  toggleGroup,
  type DateGrouping,
  type GroupPrefs,
} from '../../../core/bases/groups.ts';
import { moveItem } from '../../../core/bases/order.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { showTruncatedMenuText } from '../../ui/menu-row.ts';
import { makeSortable } from './drag.ts';
import { choiceRow } from './setting-rows.ts';
import { menuRow, popHeader } from './popover.ts';

type Draw = (fill: (el: HTMLElement) => void) => void;

interface GroupMethodOptions {
  type: FieldType;
  prefs: () => GroupPrefs;
  draw: Draw;
  back: () => void;
  write: (prefs: GroupPrefs) => void;
}

export function groupMethodRow(
  el: HTMLElement,
  { type, prefs, draw, back, write }: GroupMethodOptions,
): void {
  if (isDateLike(type)) {
    const labels: Record<DateGrouping, string> = {
      day: t('dateGroupDay'),
      week: t('dateGroupWeek'),
      month: t('dateGroupMonth'),
      year: t('dateGroupYear'),
      relative: t('dateGroupRelative'),
    };
    const cur: DateGrouping = prefs().dates ?? 'day';
    menuRow(el, { icon: 'calendar', label: t('dateGrouping'), value: labels[cur], arrow: true }, () =>
      draw((p) => {
        popHeader(p, t('dateGrouping'), back);
        // «Relative» looks ahead (overdue, today, tomorrow…): every «Created» would fall into «Overdue» (G22).
        for (const id of DATE_GROUPINGS.filter((x) => type === 'date' || x !== 'relative'))
          menuRow(p, { label: labels[id], checked: id === cur }, () => {
            const next = { ...prefs(), order: [] as string[] };
            if (id === 'day') delete next.dates;
            else next.dates = id;
            write(next);
          });
      }),
    );
  } else if (type === 'status' || type === 'text' || type === 'title') {
    const status = type === 'status';
    choiceRow<'value' | 'group' | 'letter'>(
      el,
      status ? t('statusGrouping') : t('textGrouping'),
      status
        ? [
            { id: 'value', label: t('statusGroupOption') },
            { id: 'group', label: t('statusGroupGroup') },
          ]
        : [
            { id: 'value', label: t('textGroupExact') },
            { id: 'letter', label: t('textGroupLetter') },
          ],
      prefs().by ?? 'value',
      (v) => {
        const next = { ...prefs(), order: [] as string[] };
        if (v === 'value') delete next.by;
        else next.by = v;
        write(next);
      },
    );
  }
}

type GroupOrder = 'manual' | 'asc' | 'desc';

export function groupOrderRow(
  el: HTMLElement,
  options: {
    prefs: GroupPrefs;
    descending: boolean;
    allowManual?: boolean;
    draw: Draw;
    back: () => void;
    pick: (order: GroupOrder) => void;
  },
): void {
  const { prefs, descending, allowManual = true, draw, back, pick } = options;
  const current = prefs.order.length ? 'manual' : descending ? 'desc' : 'asc';
  const labels = { manual: t('groupSortManual'), asc: t('groupSortAsc'), desc: t('groupSortDesc') };
  const kinds: GroupOrder[] = allowManual ? ['manual', 'asc', 'desc'] : ['asc', 'desc'];
  menuRow(el, { icon: 'arrow-up-down', label: t('groupSort'), value: labels[current], arrow: true }, () =>
    draw((page) => {
      popHeader(page, t('groupSort'), back);
      for (const kind of kinds)
        menuRow(page, { label: labels[kind], checked: kind === current }, () => pick(kind));
    }),
  );
}
/** One group in the groups menu. */
export interface GroupListItem {
  key: string;
  label(el: HTMLElement): void;
  count: number;
  hidden: boolean;
  pinned: boolean;
}

export function groupMembersRows(
  el: HTMLElement,
  items: readonly GroupListItem[],
  prefs: () => GroupPrefs,
  write: (prefs: GroupPrefs) => void,
): void {
  const head = el.createDiv({ cls: 'buba-base-pop-section buba-base-groups-head' });
  head.createSpan({ text: t('groups') });
  const links = head.createSpan({ cls: 'buba-base-groups-links' });
  const link = (text: string, title: string | null, run: () => void) => {
    const a = links.createSpan({
      cls: 'buba-base-groups-link',
      text,
      attr: title ? { 'aria-label': title } : {},
    });
    a.addEventListener('click', (e) => {
      e.stopPropagation();
      run();
    });
  };
  if (prefs().order.length)
    link(t('groupsReset'), t('groupsResetHint'), () => write({ ...prefs(), order: [] }));
  const allHidden = items.length > 0 && items.every((g) => g.hidden);
  link(allHidden ? t('showAllGroups') : t('hideAllGroups'), null, () =>
    write(
      hideAllGroups(
        prefs(),
        items.map((g) => g.key),
        !allHidden,
      ),
    ),
  );
  const list = el.createDiv({ cls: 'buba-base-sort-list' });
  // A property with thousands of values lists as many groups as the board draws; the rest are counted.
  for (const g of items.slice(0, BOARD_GROUPS_MAX)) {
    const row = list.createDiv({
      cls: 'buba-base-pop-row buba-base-sort-row' + (g.hidden ? ' is-hidden-prop' : ''),
    });
    // Enter on a group hides or shows it, as its eye does.
    row.dataset.pick = '.buba-base-pop-btn';
    setIcon(
      row.createSpan({ cls: 'buba-base-drag-handle', attr: { 'aria-label': t('dragToMove') } }),
      'grip-vertical',
    );
    g.label(row.createDiv({ cls: 'buba-base-pop-label buba-base-group-label' }));
    row.createSpan({ cls: 'buba-base-pop-value', text: String(g.count) });
    showTruncatedMenuText(row, '.buba-base-pop-label');
    const eye = row.createSpan({
      cls: 'buba-base-pop-btn buba-base-no-drag',
      attr: { 'aria-label': g.hidden ? t('showGroup') : t('hideGroup') },
    });
    setIcon(eye, g.hidden ? 'eye-off' : 'eye');
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      write(toggleGroup(prefs(), 'hidden', g.key));
    });
  }
  if (items.length > BOARD_GROUPS_MAX)
    el.createDiv({
      cls: 'buba-base-pop-hint',
      text: t('otherGroups', { count: items.length - BOARD_GROUPS_MAX }),
    });
  makeSortable(list, {
    item: '.buba-base-sort-row',
    handle: '.buba-base-drag-handle',
    onDrop: (from, to) =>
      write({
        ...prefs(),
        order: moveItem(
          items.map((g) => g.key),
          from,
          to,
        ),
      }),
  });
}
