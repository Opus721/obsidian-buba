// The date window as in Notion: a field with the date on top, the month with its weeks (from the language's first
// weekday — Monday, Sunday in English), today marked, the chosen day or a whole period lit. One component for every
// place a date is chosen: the view filter (block B) and, later, a date cell (block E, E5). The arithmetic is in
// core/bases/calendar.ts; this file only draws and reports what was picked.
import { setIcon } from 'obsidian';
import { dateInputMask, maskedDateText, parseMaskedDate } from '../../../core/bases/date-input.ts';
import { monthGrid, rangePlace, shiftMonth, weekdayColumns } from '../../../core/bases/calendar.ts';
import { civilToday, dayNumber, weekStart, type CivilDate } from '../../../core/bases/dates.ts';
import { fromDayNumber } from '../../../core/bases/days.ts';
import { intlLanguage } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { bindDateInput } from './date-input.ts';
import './date-picker.css';

export interface DatePickerOpts {
  /** The chosen day, lit; `null` — none. */
  value?: CivilDate | null;
  /** A period lit as a band (its ends as the chosen day), both ends included: day numbers. */
  range?: readonly [number, number] | null;
  /** Called with the day clicked, typed into the field or taken by «Today». */
  onPick?: (day: CivilDate) => void;
  /** The field over the month: the value as text, and how a typed text becomes a date. Without it — no field. */
  field?: { text: string; placeholder?: string };
  /** A line under the month («The filter updates with the current date»). */
  footer?: string;
  /** Days can be looked at, not picked (a period relative to today). */
  readOnly?: boolean;
}

const UTC = 'UTC';

/** A drawn date window; `update` redraws it with new options, keeping the month shown unless told otherwise. */
export class DatePicker {
  readonly el: HTMLElement;
  #opts: DatePickerOpts;
  #year: number;
  #month: number;
  readonly #language = intlLanguage();
  readonly #start: 0 | 1;

  constructor(parent: HTMLElement, opts: DatePickerOpts) {
    this.el = parent.createDiv({ cls: 'buba-date-picker' });
    this.#opts = opts;
    this.#start = weekStart(this.#language);
    const first =
      opts.value ?? (opts.range ? fromDayNumber(Math.min(opts.range[0], opts.range[1])) : civilToday());
    this.#year = first.year;
    this.#month = first.month;
    this.#draw();
  }

  /** New options; `show` — turn to the month holding that day. */
  update(opts: DatePickerOpts, show?: CivilDate | null): void {
    this.#opts = opts;
    if (show) {
      this.#year = show.year;
      this.#month = show.month;
    }
    this.#draw();
  }

  #draw(): void {
    const el = this.el;
    el.empty();
    const o = this.#opts;
    el.toggleClass('is-read-only', !!o.readOnly);
    if (o.field) {
      const mask = dateInputMask(this.#language);
      const text = o.value ? maskedDateText(mask, o.value) : o.field.text;
      let committed = text;
      const input = el.createEl('input', {
        cls: 'buba-date-field',
        value: text,
        attr: { placeholder: o.field.placeholder ?? '', spellcheck: 'false' },
      });
      const syncInput = bindDateInput(input, mask);
      const take = () => {
        const typed = input.value.trim();
        if (!typed || typed === committed) return;
        const d = parseMaskedDate(typed, mask);
        if (!d) {
          input.addClass('is-invalid');
          return;
        }
        input.removeClass('is-invalid');
        input.value = committed = maskedDateText(mask, d);
        syncInput();
        this.#year = d.year;
        this.#month = d.month;
        o.onPick?.(d);
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          take();
        }
      });
      input.addEventListener('change', take);
      input.addEventListener('blur', take);
      input.addEventListener('input', () => input.removeClass('is-invalid'));
    }
    const head = el.createDiv({ cls: 'buba-date-head' });
    head.createSpan({ cls: 'buba-date-title', text: this.#monthTitle() });
    if (!o.readOnly) {
      const todayBtn = head.createSpan({ cls: 'buba-date-today', text: t('dateToday') });
      todayBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const d = civilToday();
        this.#year = d.year;
        this.#month = d.month;
        o.onPick?.(d);
        this.#draw();
      });
    }
    const nav = (icon: string, by: number, label: string) => {
      const b = head.createSpan({ cls: 'buba-date-nav clickable-icon', attr: { 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const next = shiftMonth(this.#year, this.#month, by);
        this.#year = next.year;
        this.#month = next.month;
        this.#draw();
      });
    };
    nav('chevron-left', -1, t('datePrevMonth'));
    nav('chevron-right', 1, t('dateNextMonth'));
    const grid = el.createDiv({ cls: 'buba-date-grid' });
    const names = new Intl.DateTimeFormat(this.#language, { weekday: 'short', timeZone: UTC });
    for (const wd of weekdayColumns(this.#start))
      // 2023-01-01 was a Sunday: + wd days is that weekday.
      grid.createSpan({ cls: 'buba-date-weekday', text: names.format(new Date(Date.UTC(2023, 0, 1 + wd))) });
    const todayN = dayNumber(civilToday());
    const chosen = o.value ? dayNumber(o.value) : null;
    for (const cell of monthGrid(this.#year, this.#month, this.#start)) {
      const d = grid.createSpan({ cls: 'buba-date-day', text: String(cell.date.day) });
      if (!cell.inMonth) d.addClass('is-other');
      if (cell.n === todayN) d.addClass('is-today');
      const place = rangePlace(cell.n, o.range ?? null);
      if (place !== 'out') d.addClass('in-range', `mod-${place}`);
      if (cell.n === chosen) d.addClass('is-chosen');
      if (o.readOnly) continue;
      d.addEventListener('click', (e) => {
        e.stopPropagation();
        o.onPick?.(cell.date);
      });
    }
    if (o.footer) el.createDiv({ cls: 'buba-date-footer', text: o.footer });
  }

  #monthTitle(): string {
    //                                                                                          
    const month = new Intl.DateTimeFormat(this.#language, { month: 'long', timeZone: UTC }).format(
      new Date(Date.UTC(this.#year, this.#month - 1, 1)),
    );
    return t('monthTitle', {
      month: month.charAt(0).toLocaleUpperCase(this.#language) + month.slice(1),
      year: String(this.#year),
    });
  }
}
