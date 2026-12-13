// Showing and editing one field value: in a table cell, on a card and on the row page.
import { t as tr } from '../../../core/i18n/dict/bases-roles.ts';
import { openTagsPicker, renderTags } from './tags-cell.ts';
import {
  civilToday,
  formatFieldDate,
  isDateText,
  parseCivil,
  shortFieldDate,
} from '../../../core/bases/dates.ts';
import { DEFAULT_DATE_LOOK, formatDateTime, type DateLook } from '../../../core/inspector/date.ts';
import { Notice, Platform, Scope, setIcon, type TFile } from 'obsidian';
import { formatPhone } from '../../../core/bases/phone.ts';
import {
  colorLabel,
  isMarkField,
  nextColor,
  optionToCreate,
  type FieldSchema,
  type SelectOption,
} from '../../../core/bases/fields.ts';
import { optionColorCss, optionColorName, PICKER_COLORS } from '../../../core/bases/colors.ts';
import {
  canAddOption,
  FILES_IN_CARD,
  FILES_IN_CELL,
  OPTIONS_LIMIT,
  shownFiles,
  TEXT_LIMIT,
} from '../../../core/bases/limits.ts';
import { parseLink } from '../../../core/bases/links.ts';
import {
  groupLabel,
  groupOf,
  parsePriority,
  statusDefault,
  statusLook,
  statusOption,
  type StatusGroup,
  type StatusKind,
} from '../../../core/bases/status.ts';
import {
  asList,
  contactHref,
  formatMaybeNumber,
  editInput,
  editOutcome,
  formatNumber,
  intlLanguage,
  githubPullRequest,
  shortUrl,
  splitLinks,
  textValues,
  webHref,
} from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { isRow, rowTitlePlaceholder, type Db } from './db.ts';
import {
  canDownload,
  downloadFiles,
  fileIcon,
  filesOf,
  hasPreview,
  isImage,
  makeDropTarget,
  openFile,
  pickAndUpload,
  removeFile,
  renderThumb,
  saveToRowFolder,
  showInFolder,
} from './files.ts';
import { renderBadge } from './comments.ts';
import { fitsType, relationLinks } from '../../../core/bases/fits.ts';
import { emptyPerson, personChip, renderPeople, type AvatarContext } from './people.ts';
import { peopleOptions, type Person, type PersonKind } from '../../../core/bases/people.ts';
import { peopleOrderRow, sortablePeople } from './people-directory.ts';
import { addPerson, askNewPerson } from './people-add.ts';
import { told } from './refused.ts';
import { optionSetRows } from './option-set-menu.ts';
import { movedToSet, pickValue } from '../../../core/bases/labels.ts';
import { optionGrip, optionRuns } from './option-order.ts';
import { renderIcon } from './icon.ts';
import { openBaseColorPicker } from './color-dots.ts';
import { colorPickerLabel } from '../../color/picker.ts';
import { isHexColor } from '../../../core/color/palette.ts';
import { showTruncatedMenuText } from '../../ui/menu-row.ts';
import { deleteOption, renameOption } from './mass-edit.ts';
import { editPropertyRow, openRollupPanel } from './field-panel.ts';
import { openFormulaEditor } from './formula-edit.ts';
import { captureValueAnchor } from './value-anchor.ts';
import { addChoiceRemove, PickerSelection } from './picker-selection.ts';
import {
  focusSearch,
  menuRow,
  optionActions,
  pickerKeys,
  type PickerSearchState,
  popHeader,
  Popover,
  swallowClick,
} from './popover.ts';
import { openRelationPicker } from './relation-picker.ts';
import { editMilestoneValue, renderMilestoneValue, milestoneOwnerField } from './milestone-ui.ts';
import { renderRelationPage, missingRelationLabel } from './relation-page.ts';
import { t as tm } from '../../../core/i18n/dict/bases-milestones.ts';
import { openRepeatPicker, renderRepeat } from './repeat-cell.ts';
import {
  openPriorityPicker,
  openStatusPicker,
  priorityMark,
  releaseTapFocus,
  renderPriority,
  renderStatus,
  statusMark,
} from './status-cell.ts';
import { openDatePicker, renderDateValue } from './date-cell.ts';
import { rule } from '../../ui/rule.ts';
import { fitChipRow } from '../../ui/chip-row.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';
import { renderChip, renderOptionChip, renderRelationChip } from '../../ui/chip.ts';
import { numberText } from '../../../core/bases/log/numbers.ts';

/* 
                                                                                                                
                                                                                                      
 */
export function setOptionColor(el: HTMLElement, color: string): void {
  el.dataset.color = color;
  const css = optionColorCss(color);
  if (css) el.setCssProps({ '--buba-base-pill': css });
  //                                                                                                                 
  // keep the neutral ground and the primary text (popover.css `.is-toned`).
  el.toggleClass('is-toned', css !== null);
}

/** Buba's "Language and region" date settings, read at the moment of drawing (set by src/bases/index.ts). */
let dateLook: () => DateLook = () => DEFAULT_DATE_LOOK;
export function setDateLook(read: () => DateLook): void {
  dateLook = read;
}

/** Views to draw again when dates read differently: the settings changed, or midnight passed. */
const dateListeners = new Set<() => void>();
export function onDatesChange(listener: () => void): () => void {
  dateListeners.add(listener);
  return () => dateListeners.delete(listener);
}
export function datesChanged(): void {
  for (const listener of dateListeners) listener();
}

/** A date value as its field shows it: the field's format, else Buba's settings; relative to today. */
export function showDate(s: FieldSchema, raw: unknown, time = true): string {
  return formatFieldDate(
    raw,
    { date: s.dateFormat, time: time ? s.timeFormat : 'hidden' },
    dateLook(),
    civilToday(),
    intlLanguage(),
  );
}

/** What a date's words depend on besides the value and its field: the look, the day and the language, as text. */
export function dateWordsKey(): string {
  return JSON.stringify([dateLook(), civilToday(), intlLanguage()]);
}

/** A moment as Buba's settings write a date and time ("13 Nov 2026, 14:02"). */
export function showDateTime(ms: number): string {
  return formatDateTime(ms, intlLanguage(), dateLook());
}

/*                                                                                                            */
export function showShortDate(s: FieldSchema, raw: unknown): string {
  return shortFieldDate(raw, dateLook(), civilToday(), intlLanguage(), s.dateFormat === 'relative');
}

/** Timed dates and ranges keep their full text even in a short list column. */
export function shortListDate(schema: FieldSchema, raw: unknown, end: unknown): string {
  return parseCivil(raw)?.hour != null || end ? '' : showShortDate(schema, raw);
}

/**
 * An option as its field shows it: a pill, or an avatar with the name for a field of people (people.ts) — in
 * pickers, group heads and condition rows.
 */
export function optionLabel(
  parent: HTMLElement,
  field: Pick<FieldSchema, 'people'>,
  name: string,
  color = 'gray',
  kind?: PersonKind,
  context: AvatarContext = 'option',
): HTMLElement {
  return field.people ? personChip(parent, name, color, kind, context) : pill(parent, name, color);
}

export function pill(parent: HTMLElement, text: string, color = 'gray', cls = ''): HTMLElement {
  const { chip } = renderOptionChip(parent, {
    cls: `buba-base-pill ${cls}`.trim(),
    label: text,
    labelClass: 'buba-base-pill-text',
    color: optionColorCss(color),
    attr: { 'data-color': color },
  });
  return chip;
}

/** Plain array values and status summaries retain their original cell representation. */
function valuePill(parent: HTMLElement, text: string, color = 'gray'): HTMLElement {
  const el = renderChip(parent, {
    cls: 'buba-base-pill',
    label: text,
    labelClass: 'buba-base-pill-text',
  });
  setOptionColor(el, color);
  return el;
}

export interface RenderOpts {
  /** A picker preview can be hovered on desktop, but its row owns activation. */
  previewAddresses?: boolean;
  /** Task screens already have the status of the row. */
  done?: boolean;
  openRelation?: (anchor: HTMLElement, revealPath?: string) => void;
  openValue?: (anchor: HTMLElement) => void;
  /** A selected visible people field in the desktop list keeps an empty avatar's place. */
  emptyPeople?: boolean;
  /** On a card: no empty places, smaller files. */
  card?: boolean;
  /** The row icon before the title; off when the base has row icons off or the card hides it. */
  icon?: boolean;
  /** A row made in this view that its filter does not take: shown until the view is opened again, with a hint. */
  outside?: boolean;
  /** On the row page: a status and a priority show their label beside the mark. */
  page?: boolean;
  /** Complete metadata content without row-page relation presentation. */
  full?: boolean;
}

function addressHint(raw: string): Record<string, string> {
  // Obsidian already shows the accessible name on hover. A title adds a second browser tooltip.
  return { 'aria-label': raw };
}

function keepLinkAction(link: HTMLElement): void {
  link.addEventListener('click', (event) => event.stopPropagation());
  if (Platform.isPhone && link.matches('a.buba-base-url, a.buba-base-link-chip.is-address'))
    link.addEventListener('contextmenu', (event) => event.preventDefault());
}

function showAddress(
  el: HTMLElement,
  raw: string,
  label: string,
  href: string | null,
  preview = false,
): void {
  const options = {
    cls: href ? 'buba-base-url' : 'buba-base-url is-text',
    text: label,
    attr: addressHint(raw),
  };
  if (preview || !href) {
    el.createSpan(options);
    return;
  }
  keepLinkAction(el.createEl('a', { ...options, href }));
}

// A related tab may store its row link in a text or list property. Only a whole value pointing at a real
// row is a chip. The editor, ordinary notes, prose with embedded links and mixed lists keep their own text.
export function renderRowReference(
  db: Db,
  parent: HTMLElement,
  file: TFile,
  value: string,
  open = (_chip: HTMLElement, target: TFile) => db.openRow(target),
): HTMLElement | null {
  if (!/^\[\[[^\]#|]+(?:\|[^\]]*)?\]\]$/.test(value)) return null;
  const link = parseLink(value);
  if (!link) return null;
  const target = db.resolve(link.path, file.path);
  if (!target || !isRow(db.store, target)) return null;
  const alias = value.includes('|') && link.label !== link.path ? link.label : '';
  const chip = renderRelationChip(parent, {
    label: db.title(target) || alias || t('untitled'),
    icon: (slot) => renderIcon(slot, db.rowIcon(target), 'file-text'),
    attr: { role: 'link', tabindex: '0', 'data-buba-open': target.path },
  });
  pressByKeys(chip);
  chip.addEventListener('click', (event) => {
    event.stopPropagation();
    open(chip, target);
  });
  return chip;
}

/** Shows a field value; `false` when there is none. */
export function renderValue(
  db: Db,
  el: HTMLElement,
  file: TFile,
  prop: string,
  opts: RenderOpts = {},
): boolean {
  releasePageInput(el);
  const s = db.schema(prop);
  if (opts.page && s.type === 'date') el.removeAttribute('aria-description');
  if (s.type === 'relation' && opts.page && !opts.full)
    return renderRelationPage(db, el, file, s, opts.openRelation);
  const milestone = renderMilestoneValue(db, el, file, prop, s);
  if (milestone !== null) return milestone;
  const raw = db.raw(file, prop);
  el.empty();
  if (
    opts.emptyPeople &&
    s.people &&
    (s.type === 'select' || s.type === 'multi') &&
    !textValues(raw).length
  ) {
    emptyPerson(el, t('empty'));
    return true;
  }
  // A value the type cannot read — left by a type change, or typed by hand — shows as empty in every type, as
  // Notion shows it after a type change (C8); the file keeps it, so turning the type back shows it again until it
  // is written. A checkbox that cannot read its value is an unticked box.
  const multipleUrls = s.type === 'url' && s.many && Array.isArray(raw);
  if (s.type !== 'checkbox' && !multipleUrls && !fitsType(s.type, raw)) return false;
  switch (s.type) {
    case 'title': {
      const box = el.createSpan({ cls: 'buba-base-title' });
      if (opts.icon !== false && db.rowIcons())
        renderIcon(box.createSpan({ cls: 'buba-base-title-icon' }), db.rowIcon(file), 'file-text');
      const title = db.title(file);
      const empty = !title.trim();
      box.createSpan({
        cls: 'buba-base-title-text' + (empty ? ' is-untitled' : ''),
        text: empty ? rowTitlePlaceholder(file) : title,
      });
      //                                                                                           
      const blockers = db.blockers(file);
      if (blockers.length)
        blockedMark(
          box,
          blockers.map((f) => db.title(f)),
        );
      // Comments of the row, as Notion marks them beside the title: count, accent while any is open.
      renderBadge(box, file.path, async (files) =>
        (await saveToRowFolder(db, file, files)).map((f) => f.path),
      );
      if (opts.outside)
        box.createSpan({
          cls: 'buba-base-outside-hint',
          text: t('outsideFilter'),
          attr: { 'aria-label': t('outsideFilterTip') },
        });
      return true;
    }
    case 'relation': {
      const vals = relationLinks(raw);
      if (!vals.length) return false;
      relationPills(
        db,
        el.createDiv({ cls: 'buba-base-pills' }),
        file,
        vals,
        s,
        opts.openRelation ??
          ((anchor, path) => openRelationPicker(db, anchor, file, prop, () => {}, undefined, path)),
      );
      return true;
    }
    case 'status':
      return renderStatus(db, el, file, prop, s, opts);
    case 'priority':
      return renderPriority(db, el, file, prop, s, opts);
    case 'rollup':
      return renderRollup(db, el, file, s, !!opts.card);
    case 'files': {
      const files = filesOf(db, file, prop);
      if (!files.length) return false;
      const box = el.createDiv({ cls: opts.card ? 'buba-base-thumbs is-card' : 'buba-base-thumbs' });
      // A cell shows the first few; the rest are a count, so a full field never looks like three files.
      const max = opts.card ? FILES_IN_CARD : FILES_IN_CELL;
      const { shown, rest } = shownFiles(files, max);
      for (const f of shown) {
        if (isImage(f) || hasPreview(f) || opts.card) renderThumb(db.app, box, f);
        else {
          const chip = box.createDiv({ cls: 'buba-base-file-chip' });
          setIcon(chip.createSpan({ cls: 'buba-base-file-chip-icon' }), fileIcon(f));
          chip.createSpan({ text: f.name });
        }
      }
      if (rest.length)
        box.createDiv({
          cls: 'buba-base-thumb-more',
          text: `+${rest.length}`,
          attr: { 'aria-label': rest.map((f) => f.name).join('\n') },
        });
      return true;
    }
    case 'checkbox': {
      const cb = el.createEl('input', {
        type: 'checkbox',
        cls: 'buba-base-check buba-base-property-check buba-square-check',
      });
      cb.checked = raw === true;
      cb.disabled = opts.previewAddresses === true || db.baseLocked();
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        releaseTapFocus(cb);
        db.put(file, prop, cb.checked);
      });
      return true;
    }
    case 'formula':
    case 'file': {
      const text = db.view.computed(file, prop);
      if (!text) return false;
      // A date of the file or of a formula comes from Bases as «2026-10-30T00:43:24»: shown as dates are (A13).
      if (isDateText(text)) {
        el.createSpan({ cls: 'buba-base-date-stamp', text: showDate(s, text.trim()) });
        return true;
      }
      const num = /^-?\d+(\.\d+)?$/.test(text.trim());
      el.createSpan({
        cls: num ? 'buba-base-num' : '',
        text: num ? formatNumber(Number(text), s.format, undefined, s.decimals) : formatMaybeNumber(text),
      });
      return true;
    }
    default:
      return renderStoredValue(db, el, s, raw, opts, file);
  }
}

/** Render a stored property value on a saved row or an unsaved page. Only the caller can edit it. */
export function renderStoredValue(
  db: Db,
  el: HTMLElement,
  s: FieldSchema,
  raw: unknown,
  opts: RenderOpts & { endValue?: unknown },
  file?: TFile,
): boolean {
  const prop = s.prop;
  switch (s.type) {
    case 'number': {
      if (typeof raw !== 'number') return false;
      el.createSpan({ cls: 'buba-base-num', text: formatNumber(raw, s.format, undefined, s.decimals) });
      return true;
    }
    case 'select':
    case 'multi': {
      const vals = textValues(raw);
      if (!vals.length) return false;
      // People: avatars; the name beside them where there is room — a table cell, the row page (people.ts).
      if (s.people) {
        renderPeople(
          el,
          vals,
          (v) => db.optionColor(prop, v),
          !opts.card,
          (v) => db.personKind(v),
          true,
          'value',
          opts.openValue ?? (file ? (anchor) => editValue(db, anchor, file, prop, () => {}) : undefined),
        );
        return true;
      }
      const box = el.createDiv({ cls: 'buba-base-pills' });
      for (const v of vals) {
        if (s.type === 'multi' && file && renderRowReference(db, box, file, v)) continue;
        pill(box, v, db.optionColor(prop, v));
      }
      return true;
    }
    case 'repeat':
      return renderRepeat(el, raw);
    case 'tags':
      return renderTags(el, raw);
    case 'date': {
      if (!raw) return false;
      // A date with an end (E5): «start → end».
      const endRaw = s.end ? (file ? db.raw(file, `note.${s.end}`) : opts.endValue) : null;
      const text = endRaw ? `${showDate(s, raw)} → ${showDate(s, endRaw)}` : showDate(s, raw);
      const value = renderDateValue(el, s, raw, text, () => opts.done ?? (file ? db.rowDone(file) : null));
      if (opts.page) el.setAttr('aria-description', value.getAttribute('aria-label') ?? text);
      return true;
    }
    case 'created':
    case 'edited': {
      // The row's own stamp (G22), in the field's date and time format; nothing to click: the module sets it.
      if (!raw) return false;
      el.createSpan({ cls: 'buba-base-stamp buba-base-date-stamp', text: showDate(s, raw) });
      return true;
    }
    case 'uid': {
      //                                                                           
      if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) return false;
      el.createSpan({ cls: 'buba-base-stamp', text: s.prefix ? numberText(s.prefix, raw) : String(raw) });
      return true;
    }
    case 'url': {
      //                                                                                                          
      if (s.many) {
        const links = asList(raw).filter((v): v is string => typeof v === 'string' && !!v.trim());
        if (!links.length) return false;
        const box = el.createSpan({ cls: 'buba-base-links' });
        for (const link of links) {
          const href = webHref(link);
          if (!href) {
            renderRelationChip(box, {
              cls: 'buba-base-link-chip is-text',
              label: link.trim(),
              attr: addressHint(link.trim()),
            });
            continue;
          }
          const pr = githubPullRequest(href);
          const a = renderRelationChip(box, {
            tag: opts.previewAddresses ? 'span' : 'a',
            cls: pr ? 'buba-base-link-chip' : 'buba-base-link-chip is-address',
            label: pr ? '' : shortUrl(href),
            attr: {
              ...(!opts.previewAddresses && { href }),
              ...(pr ? { 'aria-label': href, title: href } : addressHint(link.trim())),
            },
            icon: (slot) => setIcon(slot, pr ? 'git-pull-request' : 'link'),
          });
          if (pr) {
            const label = a.querySelector<HTMLElement>('.buba-chip__label')!;
            label.createSpan({ text: `${pr.owner}/` });
            label.createEl('wbr');
            label.createSpan({ text: pr.repository });
            label.createEl('wbr');
            label.createSpan({ cls: 'buba-base-pr-number', text: `#${pr.number}` });
          }
          if (!opts.previewAddresses) keepLinkAction(a);
        }
        if (el.hasClass('buba-base-cell')) {
          fitChipRow(box, {
            overflow: 'more',
            open: (anchor, hidden) => {
              const pop = new Popover(db.app, anchor, 'buba-base-menu buba-base-link-preview', 240);
              for (const chip of hidden) {
                const row = pop.el.createDiv({ cls: 'buba-base-pop-row' });
                const copy = chip.cloneNode(true) as HTMLElement;
                copy.removeClass('is-folded');
                keepLinkAction(copy);
                row.appendChild(copy);
              }
              pop.place(anchor);
            },
          });
        }
        return true;
      }
      if (typeof raw !== 'string' || !raw.trim()) return false;
      //                                                                                                         
      // from Sync, a transfer or a hand edit as text, and a click on them must run nothing — they stay text.
      const href = webHref(raw);
      showAddress(el, raw.trim(), href ? shortUrl(href) : raw.trim(), href, opts.previewAddresses);
      return true;
    }
    case 'email':
    case 'phone': {
      // As in Notion (audit 31.10): the address writes a letter, the number calls; a click beside it edits it.
      const href = contactHref(s.type, raw);
      if (!href) return false;
      //                                                                                                  
      const shown = s.type === 'phone' ? formatPhone(String(raw), intlLanguage()) : String(raw).trim();
      showAddress(el, String(raw).trim(), shown, href, opts.previewAddresses);
      return true;
    }
    case 'text': {
      if (raw === undefined || raw === null || raw === '') return false;
      // A list in a text field (from Notion or Obsidian's Properties panel) is shown as pills, not flattened.
      if (Array.isArray(raw)) {
        const vals = textValues(raw);
        if (!vals.length) return false;
        const box = el.createDiv({ cls: 'buba-base-pills' });
        for (const v of vals) if (!(file && renderRowReference(db, box, file, v))) valuePill(box, v);
        return true;
      }
      if (typeof raw === 'string' && file && renderRowReference(db, el, file, raw)) return true;
      el.createSpan({ cls: 'buba-base-text', text: textValues(raw).join(', ') });
      return true;
    }
    default:
      return false;
  }
}

/** Ordinary relation chips enter the picker at that record. A rollup's links defer to the computed field. */
function relationPills(
  db: Db,
  box: HTMLElement,
  file: TFile,
  vals: readonly unknown[],
  field?: FieldSchema,
  open?: (anchor: HTMLElement, path?: string) => void,
): void {
  for (const v of vals) {
    const l = parseLink(v);
    const target = l ? db.resolve(l.path, file.path, field) : null;
    const p = renderRelationChip(box, {
      label: target ? db.title(target) || t('untitled') : missingRelationLabel(v),
      icon: (slot) => renderIcon(slot, target ? db.rowIcon(target) : null, 'file-text'),
    });
    if (open) {
      if (target) p.dataset.bubaOpen = target.path;
      p.setAttrs({ role: 'button', tabindex: '0', 'aria-haspopup': 'dialog' });
      pressByKeys(p);
      p.addEventListener('click', (event) => {
        event.stopPropagation();
        open(p, target?.path);
      });
    }
  }
}

/** Compact views retain whole relation links and open the complete typed list from +N. */
export function fitRelationsIn(
  db: Db,
  el: HTMLElement,
  file: TFile,
  prop: string,
  open?: (anchor: HTMLElement) => void,
  wrap = false,
): boolean {
  if (db.schema(prop).type !== 'relation') return false;
  const box = el.querySelector<HTMLElement>(':scope > .buba-base-pills');
  if (!box) return false; // Count and milestone presentations keep their own controls.
  box.addClass('buba-relation-chips', 'is-fill');
  for (const chip of box.querySelectorAll<HTMLElement>(':scope > .buba-base-rel')) {
    if (!chip.dataset.bubaOpen || chip.hasAttribute('tabindex')) continue;
    chip.setAttrs({ role: 'link', tabindex: '0' });
    pressByKeys(chip);
  }
  // The board's explicit wrapping mode shows every relation on as many lines as it needs.
  if (wrap) return true;
  fitChipRow(box, {
    overflow: 'more',
    hoverPreview: false,
    open: (anchor) => {
      if (open) open(anchor);
      else openRelationPicker(db, anchor, file, prop, () => {});
    },
  });
  return true;
}

/** Whether a count rollup counts tasks: the module answers for the related base (Bases: one made from «Tasks»). */
function countsTasks(db: Db, file: TFile, s: FieldSchema): boolean {
  const relation = s.rollup?.relation;
  const target = relation ? db.relatedBase(db.schemaOf(file, relation)) : null;
  return !!target && !!db.hooks.countsTasks?.(db, target);
}

/** A rollup: a number (a percent with a bar, as Notion's "bar"), a date, or the values of the related rows. */
function renderRollup(db: Db, el: HTMLElement, file: TFile, s: FieldSchema, card = false): boolean {
  const r = db.rollup(file, s);
  const target = db.rollupTarget(s);
  if (r.kind === 'none') return false;
  if (r.kind === 'number') {
    if (r.percent && s.percentStyle === 'ring') {
      // A project's progress as Notion's ring: the share done drawn round, the number beside it.
      const share = Math.max(0, Math.min(1, r.value));
      const box = el.createSpan({ cls: 'buba-base-rollup-ring' });
      const svg = box.createSvg('svg', { attr: { viewBox: '0 0 20 20', width: '16', height: '16' } });
      svg.createSvg('circle', { cls: 'buba-base-ring-track', attr: { cx: '10', cy: '10', r: '8' } });
      // Nothing done is the empty ring, as Notion's: an arc of no length still drew its round cap, a dot on top.
      if (share > 0) {
        const arc = svg.createSvg('circle', {
          cls: 'buba-base-ring-fill',
          attr: { cx: '10', cy: '10', r: '8' },
        });
        const length = 2 * Math.PI * 8;
        arc.setAttr('stroke-dasharray', `${(share * length).toFixed(2)} ${length.toFixed(2)}`);
      }
      if (share >= 1) box.addClass('is-full');
      box.createSpan({
        cls: 'buba-base-num',
        text: formatNumber(Math.round(r.value * 100) / 100, 'percent'),
      });
      return true;
    }
    if (r.percent) {
      const box = el.createSpan({ cls: 'buba-base-rollup-pct' });
      const bar = box.createSpan({ cls: 'buba-base-rollup-bar' });
      bar.createSpan({ cls: 'buba-base-rollup-fill' }).setCssProps({
        '--buba-base-fill': `${Math.round(Math.max(0, Math.min(1, r.value)) * 100)}%`,
      });
      box.createSpan({
        cls: 'buba-base-num',
        text: formatNumber(Math.round(r.value * 100) / 100, 'percent'),
      });
      return true;
    }
    const fn = s.rollup?.fn;
    //                                                                                                     
    if (card && fn === 'count' && countsTasks(db, file, s)) {
      el.createSpan({ cls: 'buba-base-num', text: t('cardTaskCount', { count: r.value }) });
      return true;
    }
    const own = fn && !fn.startsWith('count') && target?.type === 'number';
    const format = own ? target.format : undefined;
    //                                                                                                               
    const decimals = own ? target.decimals : undefined;
    const value = fn === 'average' && decimals === undefined ? Math.round(r.value * 100) / 100 : r.value;
    el.createSpan({ cls: 'buba-base-num', text: formatNumber(value, format, undefined, decimals) });
    return true;
  }
  if (r.kind === 'date') {
    el.createSpan({
      cls: 'buba-base-date-stamp',
      text: showDate(target ?? { id: '', prop: '', type: 'date' }, r.value),
    });
    return true;
  }
  const box = el.createDiv({ cls: 'buba-base-pills' });
  if (target?.type === 'relation') relationPills(db, box, file, r.values);
  else if (target?.type === 'status')
    for (const v of textValues(r.values)) valuePill(box, v, target.options?.find((o) => o.name === v)?.color);
  else if (target?.type === 'select' || target?.type === 'multi')
    for (const v of textValues(r.values)) pill(box, v, target.options?.find((o) => o.name === v)?.color);
  else if (target?.type === 'priority') for (const v of r.values) priorityMark(box, parsePriority(v));
  else if (target?.type === 'date')
    box.createSpan({
      cls: 'buba-base-date-stamp',
      text: r.values.map((v) => showDate(target, v)).join(', '),
    });
  else if (target?.type === 'checkbox')
    box.createSpan({ text: r.values.map((v) => (v === true ? '\u2611' : '\u2610')).join(' ') });
  else {
    const addresses = target && ['url', 'email', 'phone'].includes(target.type);
    if (addresses) box.addClass('buba-base-address-summary');
    for (const v of textValues(r.values)) {
      const href = target?.type === 'url' ? webHref(v) : null;
      const chip = valuePill(box, href ? shortUrl(href) : v);
      if (addresses) chip.setAttrs(addressHint(v));
    }
  }
  return true;
}

/**
 * Starts an edit: an input in the cell; a panel for select, relation and files. `changed` — the value was written
 * while the panel stays open (the date window: a day picked is written at once, S4-12), so the place
 * it was opened from can show it.
 */
export function editValue(
  db: Db,
  cell: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
  changed?: () => void,
  draftPanel?: Popover,
): void {
  const s = db.schema(prop);
  if (s.type === 'rollup') return openRollupPanel(db, cell, prop, done);
  if (s.type === 'formula')
    return openFormulaEditor(db.app, db, cell, db.store.baseFile(db.baseId), prop, done);
  if (s.type === 'relation' && !s.milestone && !milestoneOwnerField(db, file, s)) {
    openRelationPicker(db, cell, file, prop, done);
    return;
  }
  if (s.type !== 'title' && db.rowRefused()) return done();
  if (milestoneOwnerField(db, file, s)) {
    new Notice(tm('ownerFixed'));
    return done();
  }
  if (editMilestoneValue(db, cell, file, prop, done)) return;
  switch (s.type) {
    case 'title':
      db.openRow(file);
      return done();
    case 'select':
    case 'multi':
      return openSelectPicker(db, cell, file, prop, done);
    case 'tags':
      return openTagsPicker(db, cell, file, prop, done);
    case 'relation':
      openRelationPicker(db, cell, file, prop, done);
      return;
    case 'status':
      // Shown as a checkbox, only the box marks it done (its own handler); a click on the words or beside the box
      // opens the list of statuses — «In progress», «Canceled» — and never completes a task by accident (T5).
      return openStatusPicker(db, cell, file, prop, done);
    case 'priority':
      return openPriorityPicker(db, cell, file, prop, done);
    case 'repeat':
      return openRepeatPicker(db, cell, file, prop, done);
    case 'date':
      // The date window as in Notion (E5): no native date box with its blue parts.
      return openDatePicker(db, cell, file, prop, done, changed);
    case 'created':
    case 'edited':
    case 'uid':
      return done();
    case 'files':
      return openFilesPanel(db, cell, file, prop, done);
    case 'file':
    case 'checkbox':
      return done();
    default:
      return inlineInput(db, cell, file, prop, s, done, draftPanel);
  }
}

/** The least width of a field typed into a list's or a card's value (view.css `.is-held`). */
const HELD_FIELD_MIN = 140;
/** The least width of the box a text with line breaks is typed in (view.css `.mod-lines`). */
const LINES_MIN = 260;

/** Only a live page text/contact editor owns this hold, until its saved value is actually drawn. */
const pageInputs = new WeakMap<HTMLElement, { minHeight: string; pin?: HTMLElement }>();
function releasePageInput(cell: HTMLElement): void {
  const held = pageInputs.get(cell);
  if (!held) return;
  pageInputs.delete(cell);
  cell.style.minHeight = held.minHeight;
  held.pin?.style.removeProperty('width');
  cell.removeClass('is-page-input', 'is-editing', 'is-lines-end');
}

/**
 * A list's or a card's value is as wide as its text and the field typed into it is wider: grown in place, it pushed
 * the values beside it aside as the edit began — in a list on a computer the columns before it went 60 px to the
 * left, over the labels (audit 31.10, «nothing jumps»). The value keeps its box, and the field lies over it and, when
 * wider, over the values after it — before them at the right edge of its row or card.
 */
function holdPlace(cell: HTMLElement, wraps: boolean): void {
  if (cell.matches('.buba-base-page-value, .buba-base-page-hvalue')) {
    if (!pageInputs.has(cell)) {
      // Replacing a compact value with an input must not rewrap adjacent properties.
      const pin =
        cell.closest<HTMLElement>('.buba-base-page-heading.is-wrap > .buba-base-page-hprop') ?? undefined;
      if (pin) pin.style.width = pin.getBoundingClientRect().width + 'px';
      pageInputs.set(cell, { minHeight: cell.style.minHeight || '', pin });
      if (!wraps) cell.style.minHeight = `${cell.getBoundingClientRect().height}px`;
      cell.addClass('is-page-input');
    }
    return;
  }
  if (wraps || !cell.matches('.buba-base-list-prop, .buba-base-card-prop')) return;
  const cs = getComputedStyle(cell);
  const r = cell.getBoundingClientRect();
  // The box's outer size: on a phone a value takes taps by padding that negative margins give back (view.css).
  cell.style.width = `${r.width + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight)}px`;
  cell.style.height = `${r.height + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom)}px`;
  cell.addClass('is-held');
  const edge = cell.closest('.buba-base-card, .buba-base-list-row')?.getBoundingClientRect();
  if (edge && r.left + Math.max(r.width, HELD_FIELD_MIN) > edge.right) cell.addClass('is-held-end');
}

/** A wrapping property owns its available width. Pins, table cells and list columns are one-line slots. */
function wrapsEditor(cell: HTMLElement, type: FieldSchema['type'], raw: unknown): boolean {
  if (Array.isArray(raw)) return false;
  if (cell.hasClass('buba-base-pin-content')) return type === 'text';
  if (
    !cell.matches('.buba-base-page-value, .buba-base-metadata-value') &&
    !(cell.hasClass('buba-base-card-prop') && cell.closest('.buba-base-card.is-wrapped'))
  )
    return false;
  if (type === 'text') return !cell.querySelector('[data-buba-open]');
  // A clipped address opens the full wrapping editor. Short addresses keep their native one-line control.
  if (type !== 'url' && type !== 'email' && type !== 'phone') return false;
  const label = cell.querySelector('.buba-base-url, .buba-base-text');
  if (label?.hasClass('buba-base-url')) return label.scrollWidth > label.clientWidth;
  if (!label || !cell.ownerDocument.createRange) return false;
  const range = cell.ownerDocument.createRange();
  range.selectNodeContents(label);
  const rects = range.getClientRects();
  return rects.length > 1 && Math.abs(rects[rects.length - 1]!.top - rects[0]!.top) > 1;
}

function inlineInput(
  db: Db,
  cell: HTMLElement,
  file: TFile,
  prop: string,
  s: FieldSchema,
  done: () => void,
  draftPanel?: Popover,
  /** A one-line text whose Shift+Enter broke the line: the box of lines goes on with what was typed. */
  typing?: { value: string; caret: number },
): void {
  const raw = db.raw(file, prop);
  const wraps = wrapsEditor(cell, s.type, raw);
  const contact = wraps && !!cell.querySelector('a.buba-base-url');
  const cardWidth = wraps && cell.hasClass('buba-base-card-prop') ? cell.getBoundingClientRect().width : 0;
  holdPlace(cell, wraps);
  cell.empty();
  cell.addClass('is-editing');
  const typed = editInput(raw, s.type, s.format);
  //                                                                                                              
  //                                                                                                              
  //                                                                                                               
  const lines = typed.kind === 'text' && (!!typing || /[\r\n]/.test(typed.value));
  // The box keeps a line break as LF: a CRLF untouched is no change.
  const start = lines ? { ...typed, value: typed.value.replace(/\r\n?/g, '\n') } : typed;
  let input: HTMLInputElement | HTMLTextAreaElement;
  if (wraps || lines)
    input = cell.createEl('textarea', {
      cls: wraps ? 'buba-base-input mod-wrap-input' : 'buba-base-input mod-lines',
      attr: { rows: '1' },
    });
  else {
    const one = cell.createEl('input', { cls: 'buba-base-input' });
    if (start.kind !== 'text') one.type = start.kind;
    input = one;
  }
  if (s.type === 'number') {
    input.inputMode = 'decimal';
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-description');
      input.title = '';
    });
  }
  if (contact) input.addClass('mod-contact');
  // A phone's keyboard: the address one with «@», the digits one for a number to call.
  if (s.type === 'email') input.inputMode = 'email';
  if (Platform.isPhone && cell.hasClass('buba-base-card-prop') && s.type === 'url' && !s.many)
    input.inputMode = 'url';
  if (s.type === 'phone') input.inputMode = 'tel';
  //                                                                                                  
  if (start.kind === 'text') input.maxLength = TEXT_LIMIT;
  input.value = typing?.value ?? start.value;
  let observeWidth: ResizeObserver | undefined;
  if (wraps) {
    if (cardWidth) input.style.width = `${cardWidth}px`;
    // On WebViews without native textarea autosizing, also refit when a split or a phone changes width.
    const win = cell.win as Window & typeof window;
    if (!win.CSS?.supports?.('field-sizing', 'content')) {
      const fit = () => {
        input.setCssStyles({ height: '' });
        input.addClass('is-measuring-height');
        const height = input.scrollHeight;
        input.removeClass('is-measuring-height');
        input.setCssStyles({ height: `${height}px` });
      };
      input.addEventListener('input', fit);
      fit();
      if (win.ResizeObserver) {
        let width = input.clientWidth;
        observeWidth = new win.ResizeObserver(() => {
          if (width === input.clientWidth) return;
          width = input.clientWidth;
          fit();
        });
        observeWidth.observe(input);
      }
    }
  } else if (lines) {
    if (pageInputs.has(cell)) input.style.maxHeight = cell.style.minHeight;
    // At the right edge of the view the box stands left of its value's right edge, not past the view.
    const edge = cell.closest('.buba-base-scroll, .buba-base-page')?.getBoundingClientRect();
    if (edge && cell.getBoundingClientRect().left + LINES_MIN > edge.right) cell.addClass('is-lines-end');
    // As tall as its lines, up to the most the CSS allows; then it scrolls.
    const fit = () => {
      input.setCssProps({ height: '' });
      input.setCssProps({ height: `${input.scrollHeight + 2}px` });
    };
    input.addEventListener('input', fit);
    fit();
  }
  input.focus();
  //                                                                                                              
  //                                                              
  try {
    const caret = typing?.caret ?? input.value.length;
    input.setSelectionRange(caret, caret);
  } catch {
    // a date or time box has no caret to place
  }
  // A phone tap outside a property ends just this edit. Remember the press before native blur,
  // but let scrolling, selection and the page's Back swipe run without dismissing on finger-down.
  // A sheet's earlier capture listener already owns presses outside the sheet itself.
  const doc = cell.ownerDocument;
  const outside = (event: PointerEvent) => {
    if (doc.activeElement !== input) return doc.removeEventListener('pointerdown', outside, true);
    if (event.button === 0 && event.isPrimary !== false && !cell.contains(event.target as Node))
      swallowClick(doc, input);
  };
  if (Platform.isPhone) {
    doc.addEventListener('pointerdown', outside, true);
    // Selecting text can raise contextmenu. Keep the native selection menu, not the pin's settings.
    (input as HTMLElement).addEventListener('contextmenu', (event) => event.stopPropagation());
  }
  let finished = false;
  // Desktop row properties allow discarding a draft. Other surfaces keep the historical save-on-Escape.
  // The editor's own scope consumes the first Escape before the enclosing window can close.
  const scope = new Scope(db.app.scope);
  scope.register([], 'Escape', (event) => {
    if (event?.isComposing) return;
    void finish(!draftPanel || Platform.isPhone, true);
    return false;
  });
  db.app.keymap.pushScope(scope);
  const finish = async (commit: boolean, escape = false) => {
    if (finished) return;
    const out = editOutcome(start, commit ? input.value : start.value, s.type, s.format);
    if ('error' in out && !escape) {
      const message = t(out.error);
      if (input.title !== message) new Notice(message);
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-description', message);
      input.title = message;
      if (input.isConnected && doc.activeElement !== input) input.focus({ preventScroll: true });
      return;
    }
    finished = true;
    observeWidth?.disconnect();
    doc.removeEventListener('pointerdown', outside, true);
    if (draftPanel?.cancelDraft === cancel) draftPanel.cancelDraft = undefined;
    db.app.keymap.popScope(scope);
    // The page draws after its asynchronous write (and its short pointer-dismiss interval). Keep the same box
    // through that interval: restoring padding while the input remains made the next property jump for a frame.
    if (!pageInputs.has(cell)) cell.removeClass('is-editing', 'is-lines-end');
    if (out.write) {
      try {
        await db.write(
          file,
          prop,
          s.type === 'url' && s.many && typeof out.value === 'string' ? splitLinks(out.value) : out.value,
        );
      } catch {
        // told by `write`; the cell is drawn again from the file below
      }
    }
    if (!commit && draftPanel && input === cell.ownerDocument.activeElement) {
      const target = cell.parentElement?.querySelector<HTMLElement>('.buba-base-metadata-edit') ?? cell;
      target.focus({ preventScroll: true });
    }
    done();
  };
  const cancel = () => void finish(false);
  if (draftPanel) draftPanel.cancelDraft = cancel;
  // A textarea can show a soft-wrapped address while the stored contact still follows single-line input rules.
  if (wraps && s.type !== 'text' && !lines) {
    const oneLine = () => {
      if (!input.value.includes('\n')) return;
      const clean = (text: string) => text.replace(/\n/g, '');
      const at = clean(input.value.slice(0, input.selectionStart ?? input.value.length)).length;
      input.value = clean(input.value);
      input.setSelectionRange(at, at);
    };
    input.addEventListener('input', (event) => {
      if (!(event as InputEvent).isComposing) oneLine();
    });
    input.addEventListener('compositionend', oneLine);
  }
  (input as HTMLElement).addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    //                                                                                                            
    //                            
    if (e.key === 'Enter' && e.shiftKey && !wraps && !lines && s.type === 'text' && !Platform.isPhone) {
      e.preventDefault();
      const at = input.selectionStart ?? input.value.length;
      const value = `${input.value.slice(0, at)}\n${input.value.slice(input.selectionEnd ?? at)}`;
      finished = true;
      db.app.keymap.popScope(scope);
      inlineInput(db, cell, file, prop, s, done, draftPanel, { value, caret: at + 1 });
      return;
    }
    const acceptsLines = lines || (wraps && s.type === 'text');
    const phoneBreak = Platform.isPhone && (lines || input.value.includes('\n'));
    if (e.key === 'Enter' && !(acceptsLines && (e.shiftKey || phoneBreak))) {
      e.preventDefault();
      void finish(true);
    }
    // Tab in a view's rows ends the edit and stays: the browser's next stop was a checkbox columns away, and the
    // table jumped sideways to it (audit 31.10). On a row's page Tab goes on as the browser takes it.
    if (e.key === 'Tab' && cell.closest('.buba-base-scroll')) {
      e.preventDefault();
      void finish(true);
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      void finish(!draftPanel || Platform.isPhone, true);
    }
  });
  input.addEventListener('blur', () => void finish(true));
}

/** Adds an option to a select field, unless the field already has the most options allowed. */
function addOption(db: Db, prop: string, name: string): boolean {
  if (db.structureRefused()) return false;
  const field = db.schema(prop);
  if (isMarkField(field)) return false;
  const options = field.options ?? [];
  const existing = statusOption(options, name);
  if (existing) {
    new Notice(t('optionNameTaken', { name: existing.name }));
    return false;
  }
  if (!canAddOption(options.length)) {
    new Notice(t('optionsLimit', { count: OPTIONS_LIMIT }));
    return false;
  }
  db.saveSchema(prop, { ...field, options: [...options, { name, color: nextColor(options, name) }] });
  return true;
}

export { addOption };

/** Panel of a select field: search, colored options, "Create". */
export function openSelectPicker(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
  resume?: PickerSearchState,
  currentAnchor = captureValueAnchor(db, anchor, file, prop),
): void {
  const opened = db.schema(prop);
  const multi = opened.type === 'multi';
  // A «People» field picks from the vault's people (D-4): «+ New person» instead of «Create», no option menu.
  const people = db.schema(prop).people ? db.store.people : null;
  const read = () => textValues(db.raw(file, prop));
  const selection = new PickerSelection(
    read(),
    (values, edit) => db.writePickerValues(file, prop, opened, values, edit),
    read,
  );
  const pop = new Popover(db.app, anchor, 'buba-base-picker', 280);
  pop.onClose = done;
  const head = pop.el.createDiv({ cls: 'buba-base-picker-head' });
  const chosen = head.createDiv({ cls: 'buba-base-pills' });
  const input = head.createEl('input', {
    cls: 'buba-base-picker-input',
    attr: {
      placeholder: people
        ? t('findOrAddPerson')
        : isMarkField(opened)
          ? t('search')
          : t('findOrCreateOption'),
    },
  });
  input.value = resume?.query ?? '';
  //                                                         
  pop.cover(anchor);
  pop.el.createDiv({
    cls: pop.el.hasClass('mod-sheet') ? 'buba-base-pop-section' : 'buba-base-pop-hint',
    text: people
      ? multi
        ? t('choosePeople')
        : t('choosePerson')
      : multi
        ? t('chooseOptions')
        : t('chooseOption'),
  });
  const orderBox = people ? pop.el.createDiv() : null;
  const peopleRefused = () => {
    const field = db.schema(prop);
    return db.structureRefused() || field.id !== opened.id || field.type !== opened.type || !field.people;
  };
  const list = pop.el.createDiv({ cls: 'buba-base-picker-list' });

  const renderChosen = () => {
    chosen.empty();
    for (const v of selection.values) {
      const p = optionLabel(
        chosen,
        db.schema(prop),
        v,
        db.optionColor(prop, v),
        db.personKind(v),
        'selected',
      );
      addChoiceRemove(p, v, input, selection, () => {
        for (const check of list.querySelectorAll<HTMLElement>('.buba-base-option-check')) {
          if (check.dataset.choice === v) check.empty();
        }
      });
    }
  };

  const renderList = () => {
    list.empty();
    const q = input.value.trim().toLowerCase();
    const field = db.schema(prop);
    const directory = people?.list();
    const byName = directory && new Map(directory.map((person) => [person.name, person]));
    const options = directory ? peopleOptions(directory) : (field.options ?? []);
    const found = options.filter((o) => o.name.toLowerCase().includes(q));
    if (people && orderBox) {
      orderBox.empty();
      if (!db.structureLocked() && !q) peopleOrderRow(orderBox, db.app, people, peopleRefused, renderList);
    }
    // A search shows only matches, never the manual order.
    const sortable =
      !q &&
      !db.structureLocked() &&
      field.id === opened.id &&
      field.type === opened.type &&
      !!field.people === !!opened.people;
    if (people && directory) {
      const box = list.createDiv({ cls: 'buba-base-picker-run' });
      for (const o of found) optionRow(o, box, sortable, byName?.get(o.name));
      if (sortable)
        sortablePeople(
          box,
          people,
          directory.map((person) => person.id),
          peopleRefused,
          renderList,
        );
    } else {
      optionRuns(list, db, field, found, sortable, (box, o) => optionRow(o, box, sortable), renderList);
    }
    renderCreate();
    keys();
  };
  const optionRow = (o: SelectOption, parent: HTMLElement, sortable: boolean, person?: Person) => {
    const row = parent.createDiv({
      cls: 'buba-base-picker-row buba-base-picker-choice buba-base-option-control',
    });
    row.dataset.choice = o.name;
    if (person) row.dataset.choiceId = person.id;
    if (sortable) optionGrip(row);
    optionLabel(row, db.schema(prop), o.name, o.color, person?.kind ?? db.personKind(o.name));
    const check = row.createSpan({ cls: 'buba-base-option-check buba-base-pop-check' });
    check.dataset.choice = o.name;
    if (selection.values.includes(o.name)) setIcon(check, 'check');
    if (!people && !db.structureLocked())
      optionActions(row, o.name, (button) =>
        openOptionEditor(db, button, prop, o, () => {
          if (pop.isClosed) return;
          selection.refresh();
          renderChosen();
          renderList();
        }),
      );
    showTruncatedMenuText(row, '.buba-base-pill-text');
    row.addEventListener('click', () => {
      void (async () => {
        // «Only one of the group»: a second option of the group replaces the first. The search is done with once
        // an option is picked: kept, it made the next Enter «Create» it again (G02 review F1).
        if (multi) {
          if (!(await selection.change((values) => pickValue(db.schema(prop), values, o.name)))) return;
          input.value = '';
        } else {
          if (!(await selection.change((values) => (values.includes(o.name) ? [] : [o.name])))) return;
          pop.close();
          return;
        }
        renderChosen();
        renderList();
      })();
    });
  };
  const renderCreate = () => {
    if (db.structureLocked() || isMarkField(opened)) return;
    const typed = input.value.trim();
    const options = db.schema(prop).options ?? [];
    if (people) {
      // «+ New person»: the name typed, else the window asking a name and person or agent.
      if (typed && people.find(typed)) return;
      if (list.childElementCount) rule(list);
      const row = list.createDiv({ cls: 'buba-base-picker-row is-create buba-menu-option-lines' });
      setIcon(row.createSpan({ cls: 'buba-base-pop-icon buba-menu-option-icon' }), 'user-plus');
      row.createSpan({
        cls: 'buba-menu-option-title',
        text: typed ? t('newPersonNamed', { name: typed }) : t('newPerson'),
      });
      const take = (name: string) => {
        input.value = '';
        void selection
          .change((values) => (multi ? [...values, name] : [name]))
          .then((saved) => {
            if (!saved || pop.isClosed) return;
            if (!multi) return pop.close();
            renderChosen();
            renderList();
          });
      };
      row.addEventListener('click', () => {
        if (peopleRefused()) return;
        if (typed) void addPerson(people, typed).then((p) => p && take(p.name));
        else askNewPerson(db.app, people, (p) => take(p.name), peopleRefused);
      });
      return;
    }
    // Text that is no option yet (any case): «Create …» with the palette's next colour, as in Notion (A14).
    if (optionToCreate(options, typed)) {
      if (list.childElementCount) rule(list);
      const row = list.createDiv({ cls: 'buba-base-picker-row buba-base-option-control is-create' });
      row.createSpan({ text: t('createOption') });
      pill(row, typed, nextColor(options, typed));
      row.addEventListener('click', () => {
        if (!addOption(db, prop, typed)) return;
        input.value = '';
        void selection
          .change((values) => (multi ? [...values, typed] : [typed]))
          .then((saved) => {
            if (!saved || pop.isClosed) return;
            if (!multi) return pop.close();
            renderChosen();
            renderList();
          });
      });
    }
  };
  input.addEventListener('input', renderList);
  const keys = pickerKeys(input, list, '.buba-base-picker-row', { resume });
  renderChosen();
  renderList();
  editPropertyRow(
    db,
    pop,
    anchor,
    prop,
    (next) => openSelectPicker(db, next, file, prop, done, keys.searchState(input), currentAnchor),
    currentAnchor,
  );
  focusSearch(input);
}

/** Both status menus choose the same schema default, which is consumed only at row creation. */
export function chooseStatusDefault(db: Db, opened: FieldSchema, name: string): void {
  if (db.structureRefused()) return;
  const field = db.schema(opened.prop);
  if (field.id !== opened.id || field.type !== 'status' || !field.options?.some((o) => o.name === name))
    return;
  db.saveSchema(field.prop, { ...field, default: name });
}

/** Menu of an option: rename, color, delete. */
export function openOptionEditor(
  db: Db,
  anchor: HTMLElement,
  prop: string,
  o: Readonly<SelectOption>,
  changed: () => void,
): void {
  if (db.structureRefused()) return;
  const initial = db.schema(prop);
  const baseId = db.baseId;
  const pop = new Popover(db.app, anchor, 'buba-base-menu buba-base-option-editor', 248);
  //                                                                                                         
  popHeader(pop.el, t('option'), () => pop.close());
  const name = pop.el.createEl('input', { cls: 'buba-base-picker-input', value: o.name });
  window.setTimeout(() => {
    name.focus();
    name.select();
  }, 30);
  let currentName = o.name;
  let renaming: Promise<boolean> | null = null;
  const afterRename = (action: () => void) => {
    if (renaming)
      void renaming.then((ok) => {
        if (ok) action();
      });
    else action();
  };
  const currentOption = () => {
    if (db.baseId !== baseId || db.view?.gone?.() || db.structureRefused()) return null;
    const schema = db.schema(prop);
    if (schema.id !== initial.id || schema.type !== initial.type || schema.people) return null;
    const option = schema.options?.find((entry) => entry.name === currentName);
    if (isMarkField(initial) && option?.color !== o.color) return null;
    return option ? { schema, option } : null;
  };
  const save = (mut: (option: SelectOption) => SelectOption) =>
    afterRename(() => {
      const state = currentOption();
      if (!state) return;
      const { schema, option: current } = state;
      const next = mut(current);
      if (next === current) return;
      db.saveSchema(prop, {
        ...schema,
        options: schema.options?.map((option) => (option === current ? next : option)),
      });
      changed();
    });
  //                                                                                                                                         
  //                                                                                                
  const commitName = () => {
    const next = name.value.trim();
    if (!next || next === currentName || renaming) return;
    const state = currentOption();
    if (!state) return;
    const existing = statusOption(state.schema.options, next);
    if (existing && existing !== state.option && (isMarkField(initial) || existing.name !== next)) {
      new Notice(t('optionNameTaken', { name: existing.name }));
      name.value = currentName;
      return;
    }
    name.readOnly = true;
    renaming = renameOption(db, prop, currentName, next)
      .then((ok) => {
        if (ok) currentName = next;
        return ok;
      })
      .catch((error: unknown) => {
        console.error('Buba: option rename failed', error);
        new Notice(t('saveFailed'));
        return false;
      });
    void renaming.then((ok) => {
      renaming = null;
      name.readOnly = false;
      name.value = currentName;
      if (ok) changed();
    });
  };
  name.addEventListener('change', commitName);
  name.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    commitName();
    afterRename(() => pop.close());
  });
  // Escape cancels the draft even if removing the focused input triggers a change event.
  pop.cancelDraft = () => {
    name.value = currentName;
    pop.close();
  };
  // Dismissing a popover can detach its focused input before a native change fires.
  pop.onClose = commitName;
  // A file mark is identified by its palette color. Only the display name is editable.
  if (isMarkField(initial)) return;
  const deleteRow = () =>
    menuRow(pop.el, { icon: 'trash-2', label: t('deleteOption'), danger: true }, () => {
      pop.close();
      afterRename(() => {
        if (currentOption()) void told(deleteOption(db, prop, currentName), 'delete option').then(changed);
      });
    });
  // A status option belongs to a group; "Incoming", "Backlog" and "Cancelled" are looks within "Not started" and
  // "Done".
  if (initial.type === 'status') {
    const selected = statusDefault(initial) === o.name;
    menuRow(
      pop.el,
      {
        icon: 'star',
        label: t(selected ? 'statusDefault' : 'makeStatusDefault'),
        checked: selected,
        disabled: selected,
      },
      () =>
        afterRename(() => {
          chooseStatusDefault(db, initial, currentName);
          pop.close();
          changed();
        }),
    );
    pop.el.createDiv({ cls: 'buba-base-pop-section', text: t('statusGroup') });
    const looks: { group: StatusGroup; kind?: StatusKind; label: string }[] = [
      { group: 'todo', kind: 'inbox', label: tr('statusInbox') },
      { group: 'todo', kind: 'backlog', label: t('statusBacklog') },
      { group: 'todo', label: groupLabel('todo') },
      { group: 'progress', label: groupLabel('progress') },
      { group: 'done', label: groupLabel('done') },
      { group: 'done', kind: 'cancelled', label: t('statusCancelled') },
    ];
    for (const l of looks) {
      const same = groupOf(o) === l.group && o.kind === l.kind;
      const row = menuRow(pop.el, { label: l.label, checked: same }, () => {
        save((option) => {
          if (groupOf(option) === l.group && option.kind === l.kind) return option;
          const next: SelectOption = { ...option, group: l.group };
          if (l.kind) next.kind = l.kind;
          else delete next.kind;
          return next;
        });
        pop.close();
      });
      const icon = row.querySelector<HTMLElement>('.buba-base-pop-icon');
      if (icon) statusMark(icon, statusLook({ ...o, group: l.group, kind: l.kind }), o.color);
    }
  } else deleteRow();
  optionSetRows(initial, pop.el, o, (set) =>
    afterRename(() => {
      const state = currentOption();
      if (!state || (set && !state.schema.optionSets?.some((s) => s.name === set))) return;
      db.saveSchema(prop, movedToSet(state.schema, currentName, set));
      changed();
      pop.close();
    }),
  );
  pop.el.createDiv({ cls: 'buba-base-pop-section', text: t('color') });
  //                                                                                                                
  // on the color it reads as, a stored hex on itself.
  const chosen = optionColorName(o.color) ?? (typeof o.color === 'string' ? o.color.toLowerCase() : null);
  const selectedTone = optionColorCss(o.color);
  for (const c of PICKER_COLORS) {
    const label = isHexColor(c) ? colorPickerLabel(c) : colorLabel(c);
    const matched =
      chosen === c || (isHexColor(chosen) && selectedTone !== null && optionColorCss(c) === selectedTone);
    const row = menuRow(pop.el, { label, checked: matched }, () => {
      save((option) => (option.color === c ? option : { ...option, color: c }));
      pop.close();
    });
    const sw = row.querySelector<HTMLElement>('.buba-base-pop-icon');
    if (sw) {
      sw.addClass('buba-base-swatch');
      setOptionColor(sw, c);
    }
  }
  menuRow(pop.el, { icon: 'palette', label: t('customColor'), arrow: true }, () =>
    afterRename(() => {
      const state = currentOption();
      if (!state) return;
      openBaseColorPicker(db.app, anchor, t('color'), state.option.color, (value) => {
        const color = value ?? 'default';
        save((option) =>
          option.color === color || (value !== null && optionColorCss(option.color) === value)
            ? option
            : { ...option, color },
        );
      });
      pop.close();
    }),
  );
  if (initial.type === 'status') {
    pop.el.createDiv({ cls: 'buba-base-pop-sep' });
    deleteRow();
  }
}

/** Panel of a files field: list with open and delete, "Add a file", "Download all". */
export function openFilesPanel(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
  readOnly = db.baseLocked(),
): void {
  const pop = new Popover(db.app, anchor, 'buba-base-picker buba-base-files-pop', 340);
  pop.onClose = done;
  const list = pop.el.createDiv({ cls: 'buba-base-picker-list' });
  const actions = pop.el.createDiv({ cls: 'buba-base-files-actions' });
  if (!readOnly) makeDropTarget(pop.el, db, () => file, prop);
  let all: HTMLElement | null = null;
  const render = () => {
    list.empty();
    const files = filesOf(db, file, prop);
    all?.toggle(files.length > 0);
    if (!files.length) list.createDiv({ cls: 'buba-base-pop-hint', text: t('noFiles') });
    for (const f of files) {
      const row = list.createDiv({ cls: 'buba-base-picker-row buba-base-file-row' });
      if (isImage(f) || hasPreview(f)) renderThumb(db.app, row, f, 'buba-base-thumb is-small');
      else setIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), fileIcon(f));
      row.createSpan({ cls: 'buba-base-file-name', text: f.name });
      row.addEventListener('click', () => {
        pop.close();
        openFile(db.app, f, files);
      });
      const more = row.createSpan({ cls: 'buba-base-pop-btn buba-base-more' });
      setIcon(more, 'more-horizontal');
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        const m = new Popover(db.app, more, 'buba-base-menu', 220);
        menuRow(m.el, { icon: 'eye', label: t('open') }, () => {
          m.close();
          pop.close();
          openFile(db.app, f, files);
        });
        if (canDownload()) {
          menuRow(m.el, { icon: 'download', label: t('download') }, () => {
            m.close();
            void downloadFiles(db.app, [f]);
          });
          menuRow(m.el, { icon: 'folder-open', label: t('showInFolder') }, () => {
            m.close();
            showInFolder(db.app, f);
          });
        }
        if (readOnly) return;
        rule(m.el);
        menuRow(m.el, { icon: 'trash-2', label: t('delete'), danger: true }, () => {
          m.close();
          void removeFile(db, file, prop, f).then(() => window.setTimeout(render, 150));
        });
      });
    }
  };
  actions.empty();
  if (canDownload())
    all = menuRow(
      actions,
      { icon: 'download', label: t('downloadAll') },
      () => void downloadFiles(db.app, filesOf(db, file, prop)),
    );
  if (!readOnly) menuRow(actions, { icon: 'plus', label: t('addFile') }, () => pickAndUpload(db, file, prop));
  render();
  const ref = db.app.metadataCache.on('changed', (f) => {
    if (f.path === file.path && !pop.isClosed) render();
  });
  const prev = pop.onClose;
  pop.onClose = () => {
    db.app.metadataCache.offref(ref);
    prev?.();
  };
}

/*                                                                                        */
export function blockedMark(parent: HTMLElement, names: readonly string[]): HTMLElement {
  const mark = parent.createSpan({
    cls: 'buba-base-blocked',
    attr: { 'aria-label': tr('roleBlockedBy2', { names: names.map((n) => n || t('untitled')).join(', ') }) },
  });
  setIcon(mark, 'octagon-alert');
  return mark;
}
