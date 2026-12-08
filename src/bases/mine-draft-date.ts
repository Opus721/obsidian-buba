import { type App } from 'obsidian';
import { dateInputMask, maskedDateText, parseMaskedDate } from '../core/bases/date-input.ts';
import { ordered, readDate, withDay, writeDate, type DateValue } from '../core/bases/date-value.ts';
import { dayNumber } from '../core/bases/dates.ts';
import { intlLanguage } from '../core/bases/values.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { DatePicker, type DatePickerOpts } from '../platform/bases/ui/date-picker.ts';
import { focusSearch, menuRow, Popover } from '../platform/bases/ui/popover.ts';

interface DraftDate {
  read(): unknown;
  readEnd?(): unknown;
  write(start: string | null, end: string | null): void;
}

type Boundary = 'start' | 'end';

/** Use the standard calendar and date mask. Only an end already configured in the base can be edited here. */
export function openDraftDatePicker(app: App, anchor: HTMLElement, target: DraftDate): Popover {
  const pop = new Popover(app, anchor, 'buba-base-picker buba-date-cell', 290);
  let start = readDate(target.read());
  let end = readDate(target.readEnd?.());
  let active: Boundary = 'start';
  const rows = pop.el.createDiv({ cls: 'buba-date-cell-rows' });
  const calendar = pop.el.createDiv();
  const timeBox = pop.el.createDiv({ cls: 'buba-date-cell-fields buba-mine-draft-date-time' });
  const time = timeBox.createEl('input', {
    type: 'time',
    cls: 'buba-date-cell-time',
    attr: { 'aria-label': t('dateTimePlaceholder'), step: '60' },
  });
  const current = () => (active === 'start' ? start : end);
  const commit = (value: DateValue) => {
    const previous = current();
    if (previous && writeDate(previous) === writeDate(value)) return;
    if (active === 'start' || !start) start = value;
    else end = value;
    [start, end] = ordered(start, end);
    active = start === value ? 'start' : 'end';
    target.write(writeDate(start), end ? writeDate(end) : null);
  };
  const settings = (): DatePickerOpts => ({
    value: current()?.date,
    range: start && end ? [dayNumber(start.date), dayNumber(end.date)] : undefined,
    field: { text: '', placeholder: t(active === 'start' ? 'dateStart' : 'dateEnd') },
    onPick(day) {
      if (pop.isClosed) return;
      commit(withDay(current(), day));
      syncTime();
      // DatePicker may redraw synchronously after the callback (for example on Today).
      queueMicrotask(() => {
        if (!pop.isClosed) {
          picker.update(settings(), current()?.date);
          drawBoundaries();
        }
      });
    },
  });
  const picker = new DatePicker(calendar, settings());
  const syncTime = () => {
    time.value = current()?.time ?? '';
    time.disabled = !current();
  };
  const sync = () => {
    syncTime();
    picker.update(settings(), current()?.date);
    drawBoundaries();
  };
  const drawBoundaries = () => {
    rows.empty();
    if (!target.readEnd) return;
    for (const boundary of ['start', 'end'] as const)
      menuRow(
        rows,
        {
          label: t(boundary === 'start' ? 'dateStart' : 'dateEnd'),
          checked: active === boundary,
          disabled: boundary === 'end' && !start,
        },
        () => {
          active = boundary;
          sync();
        },
      );
  };
  // The native time widget can report an incomplete segment as empty. Treat it as pending.
  time.addEventListener('change', () => {
    const value = current();
    if (pop.isClosed || !value || time.validity?.badInput || (value.time ?? '') === time.value) return;
    commit({ ...value, time: time.value || null });
    syncTime();
  });
  // On click outside, the popover closes before native blur. Complete masked dates already belong to the draft.
  const mask = dateInputMask(intlLanguage());
  calendar.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    if (!input.hasClass('buba-date-field')) return;
    const day = parseMaskedDate(input.value, mask);
    if (!day || input.value !== maskedDateText(mask, day)) return;
    commit(withDay(current(), day));
    syncTime();
    drawBoundaries();
  });
  menuRow(pop.el, { label: t('dateClear') }, () => {
    if (active === 'end') {
      end = null;
      target.write(start ? writeDate(start) : null, null);
      sync();
    } else {
      target.write(null, null);
      pop.close();
    }
  });
  drawBoundaries();
  syncTime();
  const input = calendar.querySelector<HTMLInputElement>('.buba-date-field');
  if (input) focusSearch(input);
  return pop;
}
