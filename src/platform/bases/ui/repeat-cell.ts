// The "Repeat" field (stage 6) in a cell and its editor: the rule in words with a repeat icon; the panel picks
// none, every day / week (with weekdays) / month (on the due day or the last day) / year, or N days after done,
// and writes the rule as the plain English text an agent writes too (core/bases/repeat.ts).
import { setIcon, type App, type TFile } from 'obsidian';
import {
  parseRepeat,
  repeatLabel,
  repeatText,
  type Repeat,
  type RepeatUnit,
} from '../../../core/bases/repeat.ts';
import { intlLanguage } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Db } from './db.ts';
import { menuRow, Popover } from './popover.ts';
import { groupTitle } from '../../ui/section-title.ts';
import './repeat-cell.css';

/** Most of any count typed in the panel, as the stored rule allows. */
const MAX_COUNT = 999;

/*                                                                             */
export function weekdayName(day: number): string {
  // 1 January 2023 was a Sunday.
  return new Date(2023, 0, 1 + day).toLocaleDateString(intlLanguage(), { weekday: 'short' });
}

export function renderRepeat(el: HTMLElement, raw: unknown): boolean {
  const rule = parseRepeat(raw);
  if (!rule) {
    // Text that is not a rule (typed by hand) is shown as it is, so nothing is hidden.
    if (typeof raw !== 'string' || !raw.trim()) return false;
    el.createSpan({ cls: 'buba-base-text', text: raw });
    return true;
  }
  const label = repeatLabel(rule, weekdayName);
  // In a list with aligned columns only the icon is shown: the words are its tooltip.
  const box = el.createSpan({ cls: 'buba-base-repeat', attr: { 'aria-label': label } });
  setIcon(box.createSpan({ cls: 'buba-base-repeat-icon' }), 'repeat');
  box.createSpan({ cls: 'buba-base-repeat-text', text: label });
  return true;
}

type Kind = 'none' | RepeatUnit | 'after';

const KINDS: { kind: Kind; label: () => string }[] = [
  { kind: 'none', label: () => t('repeatNone') },
  { kind: 'day', label: () => t('repeatEveryDay', { count: 1 }) },
  { kind: 'week', label: () => t('repeatEveryWeek', { count: 1 }) },
  { kind: 'month', label: () => t('repeatEveryMonth', { count: 1 }) },
  { kind: 'year', label: () => t('repeatEveryYear', { count: 1 }) },
  { kind: 'after', label: () => t('repeatAfterDone') },
];

/** Weekdays from Monday, as a week is shown in Russia and in ISO. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function openRepeatPicker(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
): void {
  const pop = openRepeatValuePicker(
    db.app,
    anchor,
    () => db.raw(file, prop),
    (next) => db.write(file, prop, next),
  );
  pop.onClose = done;
}

export function openRepeatValuePicker(
  app: App,
  anchor: HTMLElement,
  read: () => unknown,
  write: (value: string | null) => Promise<void>,
): Popover {
  let rule = parseRepeat(read());
  const pop = new Popover(app, anchor, 'buba-base-picker buba-base-repeat-pop', 260);
  const list = pop.el.createDiv({ cls: 'buba-base-picker-list' });
  const more = pop.el.createDiv({ cls: 'buba-base-repeat-more' });

  const save = (next: Repeat | null) => {
    rule = next;
    //                                                                                                            
    //                
    write(next ? repeatText(next) : null).catch(() => {
      rule = parseRepeat(read());
      if (pop.el.isConnected) render();
    });
  };
  const kindOf = (r: Repeat | null): Kind => (!r ? 'none' : r.kind === 'after' ? 'after' : r.unit);

  const countRow = (label: string, value: number, set: (n: number) => void) => {
    const row = more.createEl('label', { cls: 'buba-base-field-name buba-base-repeat-row' });
    row.createSpan({ cls: 'buba-base-pop-label', text: label });
    const input = row.createEl('input', {
      cls: 'buba-base-picker-input buba-base-repeat-count',
      attr: {
        type: 'number',
        inputmode: 'numeric',
        min: '1',
        max: String(MAX_COUNT),
        step: '1',
        'aria-label': label,
      },
    });
    let current = value;
    input.value = String(value);
    input.addEventListener('change', () => {
      const n = Math.round(Number(input.value));
      if (!Number.isFinite(n) || n < 1 || n > MAX_COUNT) {
        input.value = String(current);
        return;
      }
      current = n;
      input.value = String(n);
      set(n);
    });
  };

  const render = () => {
    list.empty();
    more.empty();
    const current = kindOf(rule);
    for (const k of KINDS) {
      menuRow(list, { label: k.label(), checked: k.kind === current }, () => {
        if (k.kind === current) return;
        if (k.kind === 'none') {
          save(null);
          pop.close();
          return;
        }
        save(k.kind === 'after' ? { kind: 'after', days: 1 } : { kind: 'every', unit: k.kind, every: 1 });
        render();
      }).addClass('buba-base-picker-choice');
    }
    if (!rule) return;
    const r = rule;
    groupTitle(more, t('repeatSettings'), '', { first: true, inset: true });
    if (r.kind === 'after') {
      countRow(t('repeatDaysAfter'), r.days, (n) => save({ kind: 'after', days: n }));
      return;
    }
    countRow(t('repeatInterval'), r.every, (n) => {
      save({ ...r, every: n });
      render();
    });
    if (r.unit === 'week') {
      groupTitle(more, t('repeatWeekdays'), '', { inset: true });
      const days = more.createDiv({ cls: 'buba-base-repeat-days' });
      for (const d of WEEK_ORDER) {
        const on = r.days?.includes(d) ?? false;
        const b = days.createEl('button', {
          cls: on ? 'buba-base-repeat-day is-on' : 'buba-base-repeat-day',
          text: weekdayName(d),
          attr: { 'aria-pressed': String(on) },
        });
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const set = new Set(r.days ?? []);
          if (on) set.delete(d);
          else set.add(d);
          const next: Repeat = { ...r };
          if (set.size) next.days = [...set].sort((a, b) => a - b);
          else delete next.days;
          save(next);
          render();
        });
      }
    }
    if (r.unit === 'month') {
      groupTitle(more, t('repeatMonthlyOn'), '', { inset: true });
      for (const [label, last] of [
        [t('repeatDueDay'), false],
        [t('repeatLastDay'), true],
      ] as const) {
        menuRow(more, { label, checked: (r.monthDay === 'last') === last }, () => {
          const next: Repeat = { ...r };
          if (last) next.monthDay = 'last';
          else delete next.monthDay;
          save(next);
          render();
        });
      }
    }
  };
  render();
  return pop;
}
