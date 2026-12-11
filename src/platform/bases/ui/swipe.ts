//                                                                                                            
// not done, left offers its due date — today, tomorrow, next week, clear, another date. The row follows the
// finger over the action it would do; each action shows a notice with «Undo». The decisions are in
// core/bases/swipe.ts. A touch at the left edge stays Obsidian's (it opens the left sidebar): elsewhere on the row
// `data-ignore-swipe` keeps Obsidian's own swipe off for that touch.
import { setIcon, type App, type TFile } from 'obsidian';
import { movedDateEnd } from '../../../core/bases/date-value.ts';
import { civilToday, parseCivil } from '../../../core/bases/dates.ts';
import { civilText } from '../../../core/bases/days.ts';
import { valueGroup } from '../../../core/bases/status.ts';
import {
  quickDates,
  swipeAction,
  swipeAxis,
  swipeOffset,
  SWIPE_ACT_PX,
  SWIPE_EDGE_PX,
  type QuickDate,
  type SwipeFields,
} from '../../../core/bases/swipe.ts';
import { editInput, editOutcome, intlLanguage } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { showDate } from './cells.ts';
import type { Db } from './db.ts';
import { actionCross } from '../../ui/cross-icon.ts';
import { menuRow, popHeader, Popover } from './popover.ts';
import { ASK, markDone, quickNext, undoNotice } from './status-cell.ts';
import { asStep, historyOf, takeBack } from './history.ts';

/** Class of a row a finger lifted to carry it (rows-touch.ts, G30b): it takes no swipe while held. */
export const ROW_HELD = 'is-touch-held';

/** How long the row takes to come back after the finger lets go (view.css, «Swipes»). */
const BACK_MS = 160;
/** A click right after a swipe is the end of the swipe, not a tap on the row. */
const CLICK_AFTER_MS = 400;

export interface SwipeHost {
  app: App;
  db: Db;
  fields(): SwipeFields;
}

/** Makes `row` (the row of `file`) swipeable. */
export function makeSwipeable(row: HTMLElement, file: TFile, host: SwipeHost): void {
  let start: { x: number; y: number } | null = null;
  let axis: 'x' | 'y' | null = null;
  let dx = 0;
  let under: HTMLElement | null = null;
  let fields: SwipeFields = { status: null, date: null };
  let next: ReturnType<typeof quickNext> = null;
  let swipedAt = 0;
  let returning: number | null = null;

  const reset = () => {
    start = null;
    axis = null;
    delete row.dataset.ignoreSwipe;
  };
  row.addEventListener(
    'touchstart',
    (e) => {
      // A new finger contact owns its click, even while the preceding row swipe is sliding back.
      swipedAt = 0;
      if (under) end(true); // Another finger cancels a swipe, even if it lands on this same row.
      const touch = e.touches[0];
      if (e.touches.length !== 1 || !touch || touch.clientX < SWIPE_EDGE_PX) return reset();
      if ((e.target as Element).closest('input, textarea, button, .is-editing, .is-phone-selecting'))
        return reset();
      const leading = (e.target as Element).closest<HTMLElement>('.buba-base-list-props.mod-left');
      if (leading && leading.scrollWidth > leading.clientWidth) return reset();
      //                                                                                                             
      if (host.db.baseLocked()) return reset();
      fields = host.fields();
      if (!fields.status && !fields.date) return reset();
      start = { x: touch.clientX, y: touch.clientY };
      axis = null;
      dx = 0;
      row.dataset.ignoreSwipe = 'true';
    },
    { passive: true },
  );
  row.addEventListener(
    'touchmove',
    (e) => {
      const touch = e.touches[0];
      if (!start || !touch || axis === 'y') return;
      if (e.touches.length !== 1) return end(true);
      // Lifted by a long press: a sideways move carries the row, it does not swipe it.
      if (row.hasClass(ROW_HELD) && !under) return;
      dx = touch.clientX - start.x;
      axis ??= swipeAxis(dx, touch.clientY - start.y);
      if (axis !== 'x') return;
      e.preventDefault();
      if (!under) {
        if (returning !== null) {
          window.clearTimeout(returning);
          returning = null;
          row.removeClass('is-swipe-back');
        }
        // Preview the same transition as the checkbox. A status without a destination has no action.
        next = fields.status ? quickNext(host.db, file, fields.status, 'swipe') : null;
        if (next === null) fields = { ...fields, status: null };
        under = showUnder(row, fields, host.db, next);
      }
      const at = swipeOffset(dx, fields);
      row.addClass('is-swiping');
      row.setCssProps({ '--buba-base-swipe-x': `${at}px` });
      under.setCssProps({ '--buba-base-swipe-x': `${at}px` });
      under.toggleClass('is-done', at > 0);
      under.toggleClass('is-date', at < 0);
      under.toggleClass('is-armed', Math.abs(at) >= SWIPE_ACT_PX);
    },
    { passive: false },
  );
  const end = (cancelled: boolean) => {
    const action = !cancelled && axis === 'x' ? swipeAction(dx, fields) : null;
    if (axis === 'x') swipedAt = Date.now();
    reset();
    if (!under) return;
    // A filtered-out parent or child has opacity .5. Clear the strip before the very first return
    // frame, even if a write replaces the row or a new swipe interrupts the transition.
    under.remove();
    under = null;
    row.removeClass('is-swiping');
    row.addClass('is-swipe-back');
    row.setCssProps({ '--buba-base-swipe-x': '0px' });
    returning = window.setTimeout(() => {
      row.removeClass('is-swipe-back');
      returning = null;
    }, BACK_MS);
    // A sync while the finger was down must not turn an advertised completion into a reopen.
    if (action === 'done' && fields.status && quickNext(host.db, file, fields.status, 'swipe') === next)
      void markDone(host.db, file, fields.status, 'swipe', row);
    if (action === 'date' && fields.date) dateSheet(host, row, file, fields.date);
  };
  row.addEventListener('touchend', (e) => {
    // A final movement can arrive with the lift. Only commit an action that was shown as armed
    // and is still the same action at release.
    const last = e.changedTouches?.[0];
    const pulledBack =
      start && last && swipeAction(last.clientX - start.x, fields) !== swipeAction(dx, fields);
    end(e.touches.length !== 0 || !!pulledBack);
  });
  row.addEventListener('touchcancel', () => end(true));
  // The click a browser may still send after the finger lifts is the swipe's, not a tap that opens the row.
  row.addEventListener(
    'click',
    (e) => {
      if (!e.detail || Date.now() - swipedAt > CLICK_AFTER_MS) return;
      swipedAt = 0;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}

/** The layer under the row: «Done» on the left (a swipe right), the date field on the right (a swipe left). */
function showUnder(
  row: HTMLElement,
  fields: SwipeFields,
  db: Db,
  next: ReturnType<typeof quickNext>,
): HTMLElement {
  const under = createDiv({ cls: 'buba-base-swipe-under' });
  under.setCssStyles({ transform: row.style.transform });
  under.setCssProps({
    '--buba-base-y': row.style.getPropertyValue('--buba-base-y'),
    '--buba-base-swipe-h': `${row.offsetHeight}px`,
  });
  if (fields.status && next !== null) {
    const done = next !== ASK && valueGroup(db.schema(fields.status).options, next) === 'done';
    const label = next === ASK ? t('typeStatus') : done ? t('swipeDone') : t('swipeUndone');
    const left = under.createDiv({
      cls: 'buba-base-swipe-side mod-done',
      attr: { role: 'img', 'aria-label': label },
    });
    left.toggleClass('mod-reopen', !done);
    const icon = next === ASK ? 'list' : done ? 'check' : 'rotate-ccw';
    setIcon(left.createSpan({ cls: 'buba-base-swipe-icon', attr: { 'aria-hidden': 'true' } }), icon);
  }
  if (fields.date) {
    const right = under.createDiv({
      cls: 'buba-base-swipe-side mod-date',
      attr: { role: 'img', 'aria-label': t('typeDate') },
    });
    setIcon(right.createSpan({ cls: 'buba-base-swipe-icon', attr: { 'aria-hidden': 'true' } }), 'calendar');
  }
  row.before(under);
  return under;
}

/**
 * The left swipe's sheet: quick dates for `prop`, «Clear» when it has one, «Another date…»; also the command
 * «Change the due date» (commands.ts).
 */
export function dateSheet(
  host: Pick<SwipeHost, 'app' | 'db'>,
  row: HTMLElement,
  file: TFile,
  prop: string,
): void {
  const { db } = host;
  //                                                                                               
  if (db.rowRefused()) return;
  const pop = new Popover(host.app, row, 'buba-base-menu', 260);
  const field = db.displayName(prop);
  const raw = db.raw(file, prop);
  const was = parseCivil(raw);
  const { id: fieldId, end: endKey } = db.schema(prop);
  const endRaw = endKey ? db.raw(file, `note.${endKey}`) : null;
  const dates = quickDates(civilToday(), intlLanguage(), was);
  const label: Record<QuickDate, string> = {
    today: t('dateToday'),
    tomorrow: t('dateTomorrow'),
    nextWeek: t('dateNextWeek'),
  };
  const write = (value: string | null, text: string) => {
    pop.close();
    const values: [string, unknown][] = [[prop, value]];
    const expected: Record<string, unknown> = { [prop]: raw };
    let valid = true;
    if (endKey) {
      const end = movedDateEnd(endKey, was, endRaw, parseCivil(value));
      valid = end !== undefined;
      values.push([`note.${endKey}`, end]);
      expected[`note.${endKey}`] = endRaw;
    }
    asStep(
      (step) =>
        db.writeRow(file, values, step, expected, undefined, () => {
          const current = db.schema(prop);
          return valid && current.id === fieldId && current.type === 'date' && current.end === endKey;
        }),
      historyOf(db.store),
    )
      // Nothing written (the same date), nothing to undo: no notice saying the date changed.
      .then((step) => step.length && undoNotice(text, () => takeBack(step)))
      .catch(() => undefined); // a refusal is told by `write`
  };
  const quick = () => {
    pop.el.empty();
    popHeader(pop.el, field);
    for (const key of ['today', 'tomorrow', 'nextWeek'] as const) {
      const day = dates[key];
      const checked = !!was && civilText(was) === civilText(day);
      menuRow(pop.el, { icon: 'calendar', label: label[key], checked }, () =>
        write(civilText(day), t('swipeDateNotice', { field, value: label[key] })),
      );
    }
    if (was)
      menuRow(pop.el, { icon: actionCross, label: t('dateClear') }, () =>
        write(null, t('swipeDateCleared', { field })),
      );
    menuRow(pop.el, { icon: 'calendar-days', label: t('datePick') }, other);
  };
  // Another date: a date field across the sheet, the system's picker on it at once; the row's own field was
  // 96 px wide and cut the year (R7-8).
  const other = () => {
    pop.el.empty();
    popHeader(pop.el, t('datePick'), quick);
    const start = editInput(raw, 'date');
    const input = pop.el.createEl('input', { cls: 'buba-base-swipe-date' });
    input.type = start.kind === 'text' ? 'date' : start.kind;
    input.value = start.kind === 'text' ? '' : start.value;
    const apply = () => {
      const out = editOutcome(start, input.value, 'date');
      if (!out.write || !('value' in out)) return pop.close();
      const value = typeof out.value === 'string' ? out.value : null;
      const text = value
        ? t('swipeDateNotice', { field, value: showDate(db.schema(prop), value) })
        : t('swipeDateCleared', { field });
      write(value, text);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') apply();
    });
    menuRow(pop.el, { icon: 'check', label: t('pageDone') }, apply);
    input.focus();
    try {
      input.showPicker();
    } catch {
      // No picker without the tap's permission (or in this WebView): the field is there to tap.
    }
  };
  quick();
}
