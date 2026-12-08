//                                                                                                                    
// paired with an agents' service (this device or another), on a computer and a phone alike. Its window is Obsidian's
// window with its own rows (`Setting`), as the pairing window: what the revert does, «What to revert» — Buba's own
// list of spans («From the last 24 hours»…) or a time of the person's own, what will go back and what stays as it is
// (counted again when the time changes), «Cancel» and «Revert». The rows are named, not only counted (review of wave
//                                                                                                                    
// first `NAMES_SHOWN`, then «and N more». «Revert» plans again from the log as it is then and writes with a copy first
// (`revert-run.ts`). The result lists any rows that stayed.
import { Modal, Notice, Setting, ButtonComponent, type App, type Plugin } from 'obsidian';
import { parseTypedDate } from '../core/bases/calendar.ts';
import { civilToday, type CivilDate } from '../core/bases/dates.ts';
import { intlLanguage } from '../core/bases/values.ts';
import { t } from '../core/i18n/dict/bases-revert.ts';
import { t as baseWords } from '../core/i18n/dict/bases.ts';
import { rowPath } from '../core/bases/paths.ts';
import { TITLE_FIELD } from '../core/bases/log/line.ts';
import { PART_TEXT } from '../core/link/replica.ts';
import {
  countRevert,
  planRevert,
  revertRowNames,
  revertPreview,
  revertStays,
  RevertNoCopy,
  runRevert,
  type NamedStay,
  type RevertComments,
  type RevertCount,
  type RevertPreview,
} from '../platform/bases/service/revert-run.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { DatePicker } from '../platform/bases/ui/date-picker.ts';
import { dropdown, Popover } from '../platform/bases/ui/popover.ts';
import { iconButton } from '../platform/ui/icon-button.ts';
import { markBubaModal } from '../platform/ui/buba-modal.ts';

const HOUR = 60 * 60_000;
/** How many rows, and parts that stay, the window and the notice name before «and N more». */
export const NAMES_SHOWN = 20;

/** The spans of «After», by the words of their option. */
type Span = 'hour' | 'day' | 'week' | 'month' | 'own';

const SPANS = [
  { id: 'hour', ms: HOUR, word: 'revertHour' },
  { id: 'day', ms: 24 * HOUR, word: 'revertDay' },
  { id: 'week', ms: 7 * 24 * HOUR, word: 'revertWeek' },
  { id: 'month', ms: 30 * 24 * HOUR, word: 'revertMonth' },
] as const;

const two = (n: number) => String(n).padStart(2, '0');

/** An own time as its field says it: `YYYY-MM-DD HH:mm`, local. */
export function ownText(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * The time a person typed (local): a day the way a date field takes it (`2026-11-13`, `13.11.2026`, `11/13` in
 * English…) and, after a space, an hour `HH:mm`; no hour — the start of the day. `null` — not a time.
 */
export function ownTime(text: string, language: string, today: CivilDate): number | null {
  const m = /^(.*?)(?:[\sT,]+(\d{1,2}):(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const day = parseTypedDate(m[1]!, language, today);
  const hour = m[2] === undefined ? 0 : +m[2];
  const minute = m[3] === undefined ? 0 : +m[3];
  if (!day || hour > 23 || minute > 59) return null;
  const ms = new Date(day.year, day.month - 1, day.day, hour, minute).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** The day of a time, as the date window takes it. */
function civilOf(ms: number): CivilDate {
  const d = new Date(ms);
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

/** The lines of «Will go back»: one per kind of change, none — «Nothing». */
export function willLines(count: RevertCount): string[] {
  const out: string[] = [];
  if (count.fields) out.push(t('revertWillFields', { count: count.fields }));
  if (count.pages) out.push(t('revertWillPages', { count: count.pages }));
  if (count.trash) out.push(t('revertWillTrash', { count: count.trash }));
  return out.length ? out : [t('revertWillNothing')];
}

/** Titles in a line: the first `NAMES_SHOWN`, each once, then «and N more». */
export function namesText(names: readonly string[]): string {
  const once = [...new Set(names)];
  const shown = once.slice(0, NAMES_SHOWN).map((n) => `«${n}»`);
  const rest = once.length - shown.length;
  return rest > 0 ? `${shown.join(', ')} ${t('revertMore', { count: rest })}` : shown.join(', ');
}

/** One part that stays, in words: its row, what of it, why. */
export function stayText(s: NamedStay): string {
  const what =
    s.f === undefined
      ? t('revertWhatRow')
      : s.f === PART_TEXT
        ? t('revertWhatText')
        : s.f === TITLE_FIELD
          ? t('revertWhatTitle')
          : t('revertWhatField', { field: s.field ?? s.f });
  const why =
    s.why === 'copy'
      ? t('revertWhyCopy')
      : s.why === 'clipped'
        ? t('revertWhyClipped')
        : s.why === 'gone'
          ? t('revertWhyGone')
          : s.why === 'value'
            ? t('revertWhyValue')
            : t('revertWhyChanged');
  return t('revertStay', { row: s.name, what, why });
}

/** The lines of «Stays as it is»: the count, then each part (the first `NAMES_SHOWN`, then «and N more»). */
export function keptLines(stays: readonly NamedStay[]): string[] {
  if (!stays.length) return [t('revertKeptNothing')];
  const lines = [t('revertKeptRows', { count: stays.length }), ...stays.slice(0, NAMES_SHOWN).map(stayText)];
  if (stays.length > NAMES_SHOWN) lines.push(t('revertMore', { count: stays.length - NAMES_SHOWN }));
  return lines;
}

/** The notice after a revert: what went back, and what stayed — with the titles of the rows that stayed. */
export function doneText(done: number, kept: number, keptRows: readonly string[] = []): string {
  if (!done && !kept) return t('revertNothing');
  const lines = done ? [t('revertDone', { count: done })] : [t('revertNothing')];
  if (kept) lines.push(t('revertDoneKept', { count: kept }));
  if (kept && keptRows.length) lines.push(t('revertRows', { names: namesText(keptRows) }));
  return lines.join('\n');
}

export function registerRevertCommand(
  plugin: Plugin,
  store: BasesStore,
  paired: () => boolean,
  comments?: RevertComments,
): void {
  plugin.addCommand({
    id: 'bases-revert-service',
    name: t('revertCommand'),
    icon: 'undo-2',
    checkCallback: (checking) => {
      if (!paired() || !store.history) return false;
      if (!checking) new RevertModal(plugin.app, store, comments).open();
      return true;
    },
  });
}

export class RevertModal extends Modal {
  readonly #store: BasesStore;
  readonly #comments: RevertComments | undefined;
  #span: Span = 'day';
  /** The own time; `null` — what was typed is not a time. */
  #own: number | null;
  #opened = 0;
  #round = 0;
  #timer = 0;
  #preview: RevertPreview | null = null;
  #busy = false;
  #count: RevertCount | null = null;
  #will: Setting | null = null;
  #kept: Setting | null = null;
  #ownRow: Setting | null = null;
  #button: ButtonComponent | null = null;

  constructor(app: App, store: BasesStore, comments?: RevertComments) {
    super(app);
    markBubaModal(this);
    this.#store = store;
    this.#comments = comments;
    this.#own = Date.now() - HOUR;
    this.modalEl.addClass('buba-revert-window');
  }

  /** The time the revert starts after, `toISOString`; `null` — an own time not given. */
  #after(): string | null {
    if (this.#span === 'own') return this.#own === null ? null : new Date(this.#own).toISOString();
    const span = SPANS.find((s) => s.id === this.#span)!;
    return new Date(this.#opened - span.ms).toISOString();
  }

  override onOpen(): void {
    this.#opened = Date.now();
    const el = this.contentEl;
    this.setTitle(t('revertTitle'));
    el.createEl('p', { text: t('revertIntro') });
    el.createEl('p', { text: t('revertBefore') });
    this.#preview = revertPreview(this.app, this.#store, () => true);
    //                                                                 
    const spanRow = new Setting(el).setName(t('revertAfter'));
    const drawSpan = (): void => {
      spanRow.controlEl.empty();
      dropdown<Span>(this.app, spanRow.controlEl, {
        items: [
          ...SPANS.map((s) => ({ value: s.id, label: t(s.word) })),
          { value: 'own', label: t('revertOwn') },
        ],
        value: this.#span,
        label: t('revertAfter'),
        onPick: (value) => {
          this.#span = value;
          drawSpan();
          this.#ownRow?.settingEl.toggle(value === 'own');
          this.#recount();
        },
      });
    };
    drawSpan();
    //                                                                                                           
    const ownRow = new Setting(el).setName(t('revertOwnTime')).setDesc(t('revertOwnHint'));
    this.#ownRow = ownRow;
    let field: { setValue(v: string): unknown } | null = null;
    ownRow.addText((text) => {
      field = text;
      text.setPlaceholder(ownText(this.#opened - HOUR));
      text.setValue(ownText(this.#own ?? this.#opened - HOUR)).onChange((value) => {
        this.#own = ownTime(value, intlLanguage(), civilToday());
        this.#recount(180);
      });
    });
    ownRow.addExtraButton((b) => {
      iconButton(b.extraSettingsEl);
      b.setIcon('calendar')
        .setTooltip(t('revertPickDay'))
        .onClick(() => {
          const anchor = b.extraSettingsEl;
          const pop = new Popover(this.app, anchor, 'buba-base-picker', 290);
          new DatePicker(pop.el, {
            value: civilOf(this.#own ?? this.#opened),
            onPick: (d) => {
              pop.close();
              const at = new Date(this.#own ?? this.#opened - HOUR);
              this.#own = new Date(d.year, d.month - 1, d.day, at.getHours(), at.getMinutes()).getTime();
              field?.setValue(ownText(this.#own));
              this.#recount();
            },
          });
          pop.place(anchor);
        });
    });
    this.#ownRow.settingEl.toggle(false);
    this.#will = new Setting(el).setName(t('revertWill'));
    this.#kept = new Setting(el).setName(t('revertKept'));

    const buttons = this.modalEl.createDiv({ cls: 'modal-button-container' });
    const cancel = new ButtonComponent(buttons).setButtonText(t('revertCancel')).onClick(() => this.close());
    const revert = new ButtonComponent(buttons)
      .setButtonText(t('revertButton'))
      .setDestructive()
      .setCta()
      .setDisabled(true)
      .onClick(() => {
        if (this.#busy || !this.#count) return;
        const after = this.#after();
        if (!after) return;
        this.#busy = true;
        cancel.setDisabled(true);
        revert.setDisabled(true).setButtonText(t('revertBusy'));
        void this.#revert(after);
      });
    this.#button = revert;
    this.#recount();
  }

  /** Counts what the revert would do for the time chosen now; a later count wins over an earlier one. */
  #recount(delay = 0): void {
    if (this.#busy) return;
    window.clearTimeout(this.#timer);
    const preview = this.#preview;
    const after = this.#after();
    const round = ++this.#round;
    this.#count = null;
    this.#button?.setDisabled(true);
    this.#will?.setDesc(t('revertCounting'));
    this.#kept?.setDesc('');
    if (!after) {
      this.#will?.setDesc(t('revertOwnBad'));
      return;
    }
    if (!preview) return;
    const current = () => round === this.#round && !this.#busy;
    const draw = () => {
      if (!current()) return;
      void planRevert(this.app, this.#store, after, this.#comments, { ...preview, current })
        .then((all) => {
          if (!current()) return;
          const count = countRevert(all);
          this.#count = count;
          const rows = revertRowNames(all);
          this.#will?.setDesc(
            createFragment((f) => {
              for (const line of willLines(count)) f.createDiv({ text: line });
              if (rows.length) drawNames(f, rows);
            }),
          );
          const stays = revertStays(
            all,
            all.bases.flatMap((b) => b.plan.kept),
          );
          this.#kept?.setDesc(
            createFragment((f) => {
              const [summary, ...lines] = keptLines(stays);
              f.createDiv({ text: summary ?? '' });
              if (lines.length) drawNames(f, lines, false);
            }),
          );
          this.#button?.setDisabled(!(count.fields || count.pages || count.trash));
        })
        .catch((error: unknown) => {
          if (!current()) return;
          console.error('Buba: the revert of the agents’ service was not planned', error);
          this.#will?.setDesc(t('revertPlanFailed'));
        });
    };
    if (delay) this.#timer = window.setTimeout(draw, delay);
    else draw();
  }

  /** Plans again from the log as it is now and writes, a copy first. */
  async #revert(after: string): Promise<void> {
    try {
      const all = await planRevert(this.app, this.#store, after, this.#comments);
      const out = await runRevert(this.app, this.#store, all, this.#comments);
      const done = out.fields + out.pages + out.trashed;
      this.close();
      if (out.stayed.length)
        new RevertResult(this.app, done, revertStays(all, out.stayed), this.#store.root).open();
      else new Notice(doneText(done, 0));
    } catch (error) {
      this.close();
      if (error instanceof RevertNoCopy) {
        console.error('Buba: the copy before the revert was not written', error);
        new Notice(t('revertNoCopy'), 0);
        return;
      }
      console.error('Buba: the revert of the agents’ service stopped', error);
      new Notice(
        t('revertFailed', { label: t('revertBackupLabel'), command: baseWords('restoreCommand') }),
        0,
      );
    }
  }

  override onClose(): void {
    this.#round++;
    window.clearTimeout(this.#timer);
    this.#preview = null;
    this.contentEl.empty();
  }
}

function drawNames(parent: HTMLElement | DocumentFragment, names: readonly string[], limit = true): void {
  const list = parent.createEl('ul', { cls: 'buba-revert-list' });
  const shown = limit ? names.slice(0, NAMES_SHOWN) : names;
  for (const name of shown) list.createEl('li', { text: name });
  if (names.length > shown.length)
    list.createEl('li', { text: t('revertMore', { count: names.length - shown.length }) });
}

class RevertResult extends Modal {
  readonly #affected = new Map<string, string>();
  readonly #summary: string;

  constructor(app: App, done: number, stays: readonly NamedStay[], root: string) {
    super(app);
    markBubaModal(this);
    this.modalEl.addClass('buba-revert-window');
    this.#summary = doneText(done, stays.length);
    for (const stay of stays) this.#affected.set(rowPath(stay.base, stay.row, root), stay.name);
  }

  override onOpen(): void {
    this.setTitle(t('revertResultTitle'));
    for (const text of this.#summary.split('\n')) this.contentEl.createEl('p', { text });
    drawNames(this.contentEl, [...this.#affected.values()]);
    const buttons = this.modalEl.createDiv({ cls: 'modal-button-container' });
    new ButtonComponent(buttons).setButtonText(t('revertCopyPaths')).onClick(() => {
      void navigator.clipboard.writeText([...this.#affected.keys()].join('\n')).then(
        () => new Notice(t('revertPathsCopied')),
        () => new Notice(t('revertCopyFailed'), 0),
      );
    });
    new ButtonComponent(buttons)
      .setButtonText(t('revertResultClose'))
      .setCta()
      .onClick(() => this.close());
  }
}
