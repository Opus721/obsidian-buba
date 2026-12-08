//                                                                                                                    
//                                                                                                              
//                                                                                                                   
//                                                                                                              
//                                                                            
//                                                                                                             
import { Platform, Scope, setIcon, type TFile } from 'obsidian';
import {
  dateInputMask,
  maskedDateText,
  parseMaskedDate,
  parseMaskedTime,
} from '../../../core/bases/date-input.ts';
import {
  nextField,
  ordered,
  parseTime,
  readDate,
  withDay,
  writeDate,
  type DateValue,
} from '../../../core/bases/date-value.ts';
import { civilToday, dayNumber, type CivilDate } from '../../../core/bases/dates.ts';
import { dateHighlight } from '../../../core/bases/groups.ts';
import { noteKey, type FieldSchema } from '../../../core/bases/fields.ts';
import { intlLanguage, isEmpty } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { actionCross, setCrossIcon } from '../../ui/cross-icon.ts';
import { DatePicker } from './date-picker.ts';
import { bindDateInput } from './date-input.ts';
import type { Db } from './db.ts';
import { historyOf, inText, redo, undo } from './history.ts';
import { menuRow, Popover } from './popover.ts';
import './date-cell.css';

/** Shared by page, compact list, table, card, picker and task screens. */
export function renderDateValue(
  el: HTMLElement,
  field: FieldSchema,
  raw: unknown,
  text: string,
  isDone: () => boolean | null,
): HTMLElement {
  const mark = dateHighlight(field, raw, civilToday(), isDone);
  const value = el.createSpan({ cls: 'buba-base-date-value', text });
  if (mark) {
    value.addClass('is-' + mark);
    const label = t(mark === 'overdue' ? 'dateOverdue' : mark === 'today' ? 'dateToday' : 'dateTomorrow');
    value.setAttrs({ role: 'time', 'aria-label': text.startsWith(label) ? text : text + ', ' + label });
  }
  return value;
}

type Which = 'start' | 'end';

// A first end adds a schema field while the user is still editing. Keep its own phone panel
// and pinned row through that redraw, until the parent closes or the field is replaced.
const boundPanels = new WeakMap<HTMLElement, () => boolean>();

export function ownsDateEndBinding(panel: HTMLElement): boolean {
  return boundPanels.get(panel)?.() ?? false;
}

/** The day in the field as the language writes it in numbers (`30.10.2026`, `10/30/2026`): typed back the same way. */
function dayText(d: CivilDate | undefined): string {
  return maskedDateText(dateInputMask(intlLanguage()), d);
}

export function openDatePicker(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
  changed?: () => void,
): void {
  const field = db.schema(prop);
  const fieldId = field.id;
  const fieldType = field.type;
  const key = noteKey(prop);
  if (!key) return done();
  let endKey = field.end ?? null;
  let start = readDate(db.raw(file, prop));
  let end = endKey ? readDate(db.raw(file, `note.${endKey}`)) : null;
  let hasEnd = !!end;
  let active: Which = 'start';
  // A time without a day belongs only to this open field. Never invent today's date or write this draft.
  const draftTime: Record<Which, string | null> = { start: null, end: null };
  const files = db.editedWith(file);
  const committed = new Map(files.map((row) => [row, { ...db.frontmatter(row) }]));

  /** The place the window was opened from shows each written value while the window is open (S4-12). */
  const shown = () => {
    try {
      changed?.();
    } catch (error) {
      console.error('Buba: date shown', error);
    }
  };
  //                                                                                                              
  //                                                    
  let refused = false;
  let queue = Promise.resolve();
  let revision = 0;
  const writePair = (
    a: DateValue | null,
    b: DateValue | null,
    which: Which | 'both' | { clearTime: Which } = 'both',
  ): Promise<void> => {
    const ownRevision = ++revision;
    // Capture both ends before yielding: rapid edits never borrow an end from a later queued edit.
    const first = a ? writeDate(a) : null;
    const last = b ? writeDate(b) : null;
    const valueFor = (boundary: Which, previous: unknown) => {
      if (typeof which === 'object') {
        if (which.clearTime !== boundary) return previous;
        const date = readDate(previous);
        return date?.time ? writeDate({ ...date, time: null }) : previous;
      }
      if (which !== 'both' && which !== boundary) return previous;
      return boundary === 'start' ? first : last;
    };
    queue = queue
      .then(async () => {
        if (refused) return;
        const firstBinding = !endKey && !!last;
        if (firstBinding) {
          const panel = Platform.isPhone && anchor.closest<HTMLElement>('.buba-base-metadata-panel');
          if (panel)
            boundPanels.set(panel, () => {
              const current = db.schema(prop);
              return (
                current.id === fieldId &&
                current.type === fieldType &&
                (!endKey || current.end === endKey) &&
                !!db.app.vault.getFileByPath(file.path)
              );
            });
          endKey = await db.ensureDateEnd(prop, field);
        }
        const claimedEnd = endKey;
        // Bulk editing still owns every selected row. Atomicity is per note, as in writeRow/undo, not across files.
        await historyOf(db.store).batch(async (step) => {
          for (const row of files) {
            const before = committed.get(row)!;
            const values: [string, unknown][] = [[prop, valueFor('start', before[key])]];
            if (endKey) values.push([`note.${endKey}`, valueFor('end', before[endKey])]);
            // Shared bulk values can be mixed. Order each concrete row's full pair, never treat a mixed half as clear.
            const ownStart = readDate(values[0]![1]);
            const ownEnd = values[1] && readDate(values[1][1]);
            if (typeof which !== 'object' && ownStart && ownEnd) {
              const [orderedStart] = ordered(ownStart, ownEnd);
              if (orderedStart === ownEnd) [values[0]![1], values[1]![1]] = [values[1]![1], values[0]![1]];
            }
            const expected = Object.fromEntries(values.map(([p]) => [p, before[noteKey(p)!]]));
            const firstConflict = !!(
              firstBinding &&
              before[claimedEnd!] != null &&
              !readDate(before[claimedEnd!])
            );
            await db.writeRow(row, values, step, expected, undefined, (replay, actualRow) => {
              const actual = db.schema(prop);
              const endMatches =
                (actual.end ?? null) === claimedEnd ||
                (!!replay &&
                  claimedEnd === null &&
                  !!actual.end &&
                  db.store.dateEndCreated(db.baseId, fieldId, actual.end) &&
                  isEmpty(actualRow?.[actual.end]));
              return (
                actual.id === fieldId &&
                actual.type === fieldType &&
                endMatches &&
                // A concurrent first binding cannot claim unrelated text from an existing row property.
                !firstConflict
              );
            });
            for (const [p, value] of values) before[noteKey(p)!] = value;
          }
        });
        if (revision === ownRevision) {
          start = readDate(db.raw(file, prop));
          end = endKey ? readDate(db.raw(file, `note.${endKey}`)) : null;
        }
        shown();
      })
      .catch(() => {
        refused = true;
        pop.close();
      });
    return queue;
  };
  /** Both ends written in order: an end picked before the start swaps them. */
  const save = async (clearTime?: Which) => {
    // An aggregate can be mixed, but an actually empty start must remain a local draft until explicitly chosen.
    if (!start && !(hasEnd && end && files.every((row) => readDate(committed.get(row)![key])))) return;
    // Removing a clock retains the identity of both boundaries, even on a single day.
    if (clearTime) return writePair(null, null, { clearTime });
    if (!start) return writePair(null, end, 'end');
    const [a, b] = ordered(start, hasEnd ? end : null);
    start = a;
    end = hasEnd ? b : end;
    await writePair(start, hasEnd ? end : null, hasEnd ? 'both' : 'start');
  };

  const owner = Platform.isPhone ? anchor.closest<HTMLElement>('.buba-base-page, .buba-base') : null;
  const pop = new Popover(db.app, anchor, 'buba-base-picker buba-date-cell', 290, owner);
  pop.onClose = done;
  // Esc closes the window only, not the row page around it.
  const scope = new Scope(db.app.scope);
  scope.register([], 'Escape', () => {
    pop.close();
    return false;
  });
  // Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y outside its fields: the undo and redo of the row's module (its store's stack, G02
  // R4), as after Esc. The window's scope stands over the view's and the page's, whose keys a click on a day left out
  // of reach (G02 review R3). The window closes first: the day it shows would be the one taken back.
  const historyKey = (run: typeof undo) => () => {
    if (inText()) return true;
    pop.close();
    void run(historyOf(db.store));
    return false;
  };
  scope.register(['Mod'], 'Z', historyKey(undo));
  scope.register(['Mod', 'Shift'], 'Z', historyKey(redo));
  scope.register(['Mod'], 'Y', historyKey(redo));
  db.app.keymap.pushScope(scope);
  const closeBase = pop.onClose;
  pop.onClose = () => {
    db.app.keymap.popScope(scope);
    closeBase?.();
  };

  const fields = pop.el.createDiv({ cls: 'buba-date-cell-fields' });
  const timeHint = pop.el.createDiv({
    cls: 'buba-date-cell-time-hint',
    text: t('dateTimeChooseDay'),
    attr: { role: 'status' },
  });
  const calendar = pop.el.createDiv();
  const rows = pop.el.createDiv({ cls: 'buba-date-cell-rows' });
  let picker: DatePicker | null = null;
  const inputSync = new WeakMap<HTMLInputElement, () => void>();
  let calendarPointer = false;
  // The native picker can take focus out of the webview before it delivers its final change.
  let lastControl: EventTarget | null = null;
  pop.el.addEventListener('focusin', (event) => {
    lastControl = event.target;
  });
  pop.el.addEventListener(
    'pointerdown',
    (event) => {
      lastControl = event.target;
      calendarPointer = !!event.target && calendar.contains(event.target as Node);
    },
    true,
  );
  pop.el.addEventListener(
    'keydown',
    () => {
      calendarPointer = false;
    },
    true,
  );

  // Text commits keep the actual inputs alive: Tab, click and the user's next keystroke keep their target.
  const syncFields = (includeFocused = false) => {
    const pairs = fields.querySelectorAll<HTMLElement>('.buba-date-cell-pair');
    for (const [i, w] of (hasEnd ? (['start', 'end'] as const) : (['start'] as const)).entries()) {
      const pair = pairs[i];
      if (!pair) continue;
      pair.toggleClass('is-active', active === w);
      const v = valueOf(w);
      for (const [selector, value] of [
        ['.buba-date-cell-day', dayText(v?.date)],
        ['.buba-date-cell-time', v?.time ?? draftTime[w] ?? ''],
      ] as const) {
        const input = pair.querySelector<HTMLInputElement>(selector);
        if (!input || input.value === value) continue;
        const editing =
          input === fields.ownerDocument.activeElement || (input.type === 'time' && input === lastControl);
        if (editing && !includeFocused) continue;
        input.value = value;
        inputSync.get(input)?.();
      }
      if (Platform.isMobile) {
        const label = t(
          Platform.isPhone && hasEnd
            ? w === 'start'
              ? 'dateStartTime'
              : 'dateEndTime'
            : 'dateTimePlaceholder',
        );
        for (const [selector, name] of [
          ['.buba-date-cell-time', label],
          ['.buba-date-clock-hour', `${label} HH`],
          ['.buba-date-clock-minute', `${label} MM`],
          [
            '.buba-date-clock-clear',
            t(hasEnd ? (w === 'start' ? 'dateClearStartTime' : 'dateClearEndTime') : 'dateClearTime'),
          ],
        ] as const) {
          const control = pair.querySelector<HTMLElement>(selector);
          if (control && control.getAttribute('aria-label') !== name)
            control.setAttribute('aria-label', name);
        }
      }
    }
    timeHint.hidden = !Platform.isMobile || !!valueOf(active);
  };

  const valueOf = (w: Which) => (w === 'start' ? start : end);
  const setValue = (w: Which, v: DateValue | null) => {
    if (w === 'start') start = v;
    else end = v;
  };

  const drawFields = () => {
    // WebKit attaches the system clock to this input. A pending file write may finish while it is open.
    // Keep each surviving boundary mounted; only the end switch adds or removes a field.
    fields.toggleClass('has-range-labels', Platform.isPhone && hasEnd);
    if (!hasEnd) fields.children[1]?.remove();
    for (const [i, w] of (hasEnd ? (['start', 'end'] as const) : (['start'] as const)).entries()) {
      if (fields.children[i]) continue;
      const v = valueOf(w);
      const box = fields.createDiv({ cls: 'buba-date-cell-pair' + (w === active ? ' is-active' : '') });
      if (Platform.isPhone)
        box.createDiv({ cls: 'buba-date-cell-boundary', text: t(w === 'start' ? 'dateStart' : 'dateEnd') });
      const date = box.createEl('input', {
        cls: 'buba-date-cell-day',
        type: 'text',
        value: dayText(v?.date),
        attr: {
          placeholder: w === 'end' ? t('dateEnd') : t('dateStart'),
          spellcheck: 'false',
          'aria-label': w === 'end' ? t('dateEnd') : t('dateStart'),
        },
      });
      inputSync.set(date, bindDateInput(date, dateInputMask(intlLanguage())));
      const timeBox = box.createDiv({ cls: 'buba-date-cell-clock' });
      const time = timeBox.createEl('input', {
        cls: 'buba-date-cell-time',
        type: Platform.isMobile ? 'time' : 'text',
        value: v?.time ?? draftTime[w] ?? '',
        attr: {
          spellcheck: 'false',
          'aria-label': t('dateTimePlaceholder'),
          step: '60',
        },
      });
      if (!Platform.isMobile) {
        inputSync.set(time, bindDateInput(time, dateInputMask(intlLanguage(), true)));
      }
      const activate = () => {
        if (active === w) return;
        active = w;
        box.parentElement
          ?.querySelectorAll('.buba-date-cell-pair')
          .forEach((b) => b.removeClass('is-active'));
        box.addClass('is-active');
        drawCalendar(valueOf(w)?.date);
        timeHint.hidden = !Platform.isMobile || !!valueOf(w);
      };
      date.addEventListener('focus', activate);
      time.addEventListener('focus', activate);
      let pendingDay: string | null = null;
      let pendingTime: string | null = null;
      const takeDay = () => {
        const typed = date.value.trim();
        if (typed === pendingDay || typed === dayText(valueOf(w)?.date)) return;
        if (!typed) {
          // An empty end takes the end away; an empty start clears the date.
          if (w === 'end') {
            end = null;
            draftTime.end = null;
            time.value = '';
            inputSync.get(time)?.();
            const keepCalendar = calendarPointer;
            void writePair(start, null, 'end').then(() => {
              syncFields();
              if (!keepCalendar) drawCalendar();
            });
          } else {
            start = null;
            end = null;
            draftTime.start = null;
            draftTime.end = null;
            const cleared = writePair(null, null);
            if (!Platform.isMobile) void cleared.then(() => pop.close());
            else {
              syncFields();
              if (!calendarPointer) drawCalendar();
            }
          }
          return;
        }
        const d = parseMaskedDate(typed, dateInputMask(intlLanguage()));
        if (!d) return date.addClass('is-invalid');
        date.removeClass('is-invalid');
        const value = withDay(valueOf(w), d);
        if (!valueOf(w)) value.time = draftTime[w];
        draftTime[w] = null;
        setValue(w, value);
        pendingDay = typed;
        const keepCalendar = calendarPointer;
        void save().then(() => {
          // Ordering can move this field to the other end. Show its committed value even while focused, but
          // never replace another keystroke that arrived while the file was being written.
          if (date.value.trim() === typed) {
            date.value = dayText(valueOf(w)?.date);
            inputSync.get(date)?.();
          }
          if (pendingDay === typed) pendingDay = null;
          syncFields();
          if (!keepCalendar) drawCalendar(valueOf(active)?.date ?? d);
        });
      };
      const takeTime = () => {
        if (time.type === 'time') {
          inputSync.get(time)?.();
          // The native value is empty until all segments are complete. That state is an edit, not a clear.
          if (time.validity?.badInput) return;
        }
        const text = time.value;
        if (text === pendingTime) return;
        const typed = Platform.isMobile
          ? parseTime(time.value)
          : parseMaskedTime(time.value, dateInputMask(intlLanguage(), true));
        if (typed === undefined) return time.addClass('is-invalid');
        time.removeClass('is-invalid');
        const v = valueOf(w);
        if (!v) {
          draftTime[w] = typed;
          syncFields();
          return;
        }
        if (v.time === typed) return;
        setValue(w, { ...v, time: typed });
        pendingTime = text;
        const keepCalendar = calendarPointer;
        void save(typed === null ? w : undefined).then(() => {
          const committedTime = valueOf(w)?.time ?? '';
          if (time.value === text && text !== committedTime) {
            time.value = committedTime;
            inputSync.get(time)?.();
          }
          if (pendingTime === text) pendingTime = null;
          syncFields();
          if (!keepCalendar) drawCalendar();
        });
      };
      if (Platform.isMobile) {
        timeBox.addClass('is-mobile');
        timeBox.tabIndex = -1;
        const icon = timeBox.createSpan({ cls: 'buba-date-clock-icon', attr: { 'aria-hidden': 'true' } });
        setIcon(icon, 'clock');
        const clear = timeBox.createEl('button', {
          cls: 'buba-date-clock-clear clickable-icon',
          type: 'button',
        });
        setCrossIcon(clear);
        const syncSlot = (hasTime: boolean) => {
          timeBox.toggleClass('has-time', hasTime);
          icon.hidden = hasTime;
          clear.hidden = !hasTime;
        };

        // iOS presents the system time picker on focus; showPicker() is deliberately not used.
        // Older webviews that treat type=time as text get actual native selects, never a number keyboard.
        let focusClock: HTMLInputElement | HTMLSelectElement = time;
        if (time.type === 'time') {
          const syncClock = () => {
            const hasTime = time.value !== '' || !!time.validity?.badInput;
            time.toggleClass('is-empty', !hasTime);
            syncSlot(hasTime);
          };
          inputSync.set(time, syncClock);
          time.addEventListener('input', syncClock);
          time.addEventListener('keyup', (event) => {
            // Removing the last segment may change validity without emitting change (the value was already empty).
            if (event.key === 'Backspace' || event.key === 'Delete') takeTime();
            else inputSync.get(time)?.();
          });
        } else {
          timeBox.addClass('is-fallback');
          time.hidden = true;
          const hour = timeBox.createEl('select', {
            cls: 'buba-date-clock-hour',
            attr: { 'aria-label': `${t('dateTimePlaceholder')} HH` },
          });
          const minute = timeBox.createEl('select', {
            cls: 'buba-date-clock-minute',
            attr: { 'aria-label': `${t('dateTimePlaceholder')} MM` },
          });
          focusClock = hour;
          const syncSelects = () => {
            const [h = '', m = ''] = time.value.split(':');
            hour.value = h;
            minute.value = m;
            syncSlot(!!time.value);
          };
          inputSync.set(time, syncSelects);
          for (const [select, count] of [
            [hour, 24],
            [minute, 60],
          ] as const) {
            select.createEl('option', { value: '', attr: { 'aria-label': t('empty') } });
            for (let n = 0; n < count; n++) {
              const text = String(n).padStart(2, '0');
              select.createEl('option', { value: text, text });
            }
            select.addEventListener('focus', activate);
            select.addEventListener('change', () => {
              // Minutes may be picked first in the native fallback. This is still an incomplete local edit:
              // synchronizing an empty time here would erase the minute before the hour can be chosen.
              if (select === minute && !hour.value && minute.value) return syncSlot(true);
              time.value = hour.value ? `${hour.value}:${minute.value || '00'}` : '';
              syncSelects();
              takeTime();
            });
          }
        }
        inputSync.get(time)?.();
        clear.addEventListener('click', (event) => {
          time.value = '';
          inputSync.get(time)?.();
          takeTime();
          // Keep focus in this boundary after the button hides. A tap must not reopen the system picker.
          (event.detail === 0 ? focusClock : timeBox).focus({ preventScroll: true });
        });
      }
      for (const [input, take] of [
        [date, takeDay],
        [time, takeTime],
      ] as const) {
        input.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          take();
        });
        input.addEventListener('change', take);
        // Masked edits set .value after cancelling beforeinput; a browser need not emit change for that.
        if (input !== time || !Platform.isMobile) input.addEventListener('blur', take);
        input.addEventListener('input', () => input.removeClass('is-invalid'));
      }
    }
  };

  const drawCalendar = (show?: CivilDate) => {
    const opts = {
      value: valueOf(active)?.date ?? null,
      range:
        hasEnd && start && end ? ([dayNumber(start.date), dayNumber(end.date)] as [number, number]) : null,
      onPick: (day: CivilDate) => {
        const value = withDay(valueOf(active) ?? (active === 'end' ? start : null), day);
        if (!valueOf(active) && draftTime[active]) value.time = draftTime[active];
        draftTime[active] = null;
        setValue(active, value);
        // With an end, the next pick goes to the other field (Notion: start → end → start).
        active = nextField(active, hasEnd);
        const saved = save();
        // The calendar choice supersedes the old text now, before the next tap or keystroke.
        syncFields(true);
        void saved.then(() => redraw());
      },
    };
    if (!picker) picker = new DatePicker(calendar, opts);
    else picker.update(opts, show ?? null);
  };

  const drawRows = () => {
    rows.empty();
    menuRow(rows, { icon: 'calendar-range', label: t('dateEndDate'), toggle: hasEnd }, () => {
      hasEnd = !hasEnd;
      if (hasEnd) {
        end = end ?? (start ? { ...start } : null);
        active = 'end';
        void save().then(() => {
          const doc = fields.ownerDocument;
          const focusEnd =
            Platform.isPhone &&
            hasEnd &&
            active === 'end' &&
            !pop.isClosed &&
            (doc.activeElement === doc.body ||
              doc.activeElement === pop.el ||
              rows.contains(doc.activeElement));
          redraw();
          if (focusEnd)
            fields.querySelector<HTMLInputElement>(':nth-child(2) > .buba-date-cell-day')?.focus();
        });
      } else {
        end = null;
        draftTime.end = null;
        active = 'start';
        void writePair(start, null, 'end').then(() => redraw());
      }
    });
    menuRow(rows, { icon: actionCross, label: t('dateClear') }, () => {
      start = null;
      end = null;
      void writePair(null, null).then(() => pop.close());
    });
  };

  const redraw = (show?: CivilDate) => {
    if (pop.isClosed) return;
    drawFields();
    syncFields();
    drawCalendar(show);
    drawRows();
  };
  redraw(start?.date);
  // The cursor in the time on a computer when the day is set: the time is what is left to type (C25); in the day
  // while there is none.
  if (!Platform.isMobile)
    fields.querySelector<HTMLInputElement>(start ? '.buba-date-cell-time' : '.buba-date-cell-day')?.focus();
}
