// Desktop-specific geometry (title, leading columns and nested editors). Chip stages and their paint
// are shared with cell, board and page presentations.
import {
  fitPropertyRow,
  moreChipWidth,
  listChipPreview,
  desktopHiddenFields,
  expandedPropertyRow,
  type DesktopFieldTrack,
  type FieldFit,
  type ChipField,
} from '../../../core/bases/chip-fit.ts';
import { chipsOf, drawChipFit, setChipSizes, setRelationCounter } from '../../ui/chip-row.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';
import { canvasFont, textWidth } from './list-text-metrics.ts';
import './desktop-list-stack.css';

interface MeasuredField extends ChipField {
  cell: HTMLElement;
  box: HTMLElement | null;
  children: HTMLElement[];
  naturalSlot: number;
  styled?: boolean;
}

const markerDraws = new WeakMap<HTMLElement, (marker: HTMLElement) => void>();

export function deferStackMarker(cell: HTMLElement, draw: (marker: HTMLElement) => void): void {
  markerDraws.set(cell, draw);
}

function bindMarker(cell: HTMLElement, marker: HTMLElement): void {
  marker.setAttrs({ role: 'button', 'aria-label': cell.getAttribute('aria-label') ?? '' });
  pressByKeys(marker);
}

function fitStackMarker(cell: HTMLElement, iconMode: boolean): void {
  const focusable = iconMode && !cell.matches('.has-single-relation, .has-single-option');
  let marker = cell.querySelector<HTMLElement>(':scope > .buba-base-list-compact-marker');
  const draw = focusable ? markerDraws.get(cell) : undefined;
  if (!marker && draw) {
    marker = cell.createSpan({ cls: 'buba-base-list-compact-marker' });
    draw(marker);
    bindMarker(cell, marker);
    markerDraws.delete(cell);
  }
  if (marker) marker.tabIndex = focusable ? 0 : -1;
}

/** Retain typed nodes (including native controls and link handlers). Each field owns its actions throughout the reveal. */
export function makeStackField(
  cell: HTMLElement,
  pinned: boolean,
  width: number | null,
  openRelations?: (anchor: HTMLElement) => void,
): void {
  const content = cell.querySelector<HTMLElement>(':scope > .buba-base-list-value') ?? cell;
  const pills = content.querySelector<HTMLElement>(':scope > .buba-base-pills');
  const parts = [...(pills ?? content).children].filter(
    (node): node is HTMLElement => !node.matches('.buba-base-list-compact-marker, .buba-base-date-short'),
  );
  if (!parts.length) return;
  cell.addClass('buba-stack-field');
  if (pinned) cell.addClass('is-stack-pinned');
  if (width !== null) cell.dataset.stackWidth = String(width);
  const fixed =
    cell.hasClass('mod-person') ||
    cell.hasClass('is-empty-relation') ||
    cell.dataset.type === 'checkbox' ||
    (['priority', 'status'].includes(cell.dataset.type ?? '') && !cell.hasClass('mod-word'));
  cell.toggleClass('is-stack-fixed', fixed);
  if (pills && parts.every((node) => node.matches('.buba-base-rel, .buba-base-pill'))) {
    cell.appendChild(pills);
    pills.addClass('buba-chip-row');
    if (parts.length > 1 && !cell.inert && !cell.hasClass('is-leading-column')) {
      const prefix = pills.createSpan({ cls: 'buba-list-chip-prefix' });
      for (const chip of parts) prefix.appendChild(chip);
      pills.addClass('has-list-prefix');
    }
    const relation = parts.every((node) => node.hasClass('buba-base-rel'));
    pills.toggleClass('buba-relation-group', relation && parts.length > 1);
    if (parts.length === 1) cell.addClass(relation ? 'has-single-relation' : 'has-single-option');
    if (cell.hasClass('is-leading-column')) cell.dataset.leadingLinks = String(parts.length);
    if (relation && openRelations) setRelationCounter(pills, openRelations);
    for (const chip of parts) {
      if (!chip.hasAttribute('data-buba-open') || chip.hasAttribute('tabindex')) continue;
      chip.setAttrs({ role: 'link', tabindex: '0' });
      pressByKeys(chip);
    }
    if (!relation && cell.hasClass('is-editable')) {
      setRelationCounter(pills, () => cell.click());
      pills.setAttrs({ role: 'button', tabindex: '0', 'aria-label': cell.getAttribute('aria-label') ?? '' });
      pressByKeys(pills);
    }
  } else {
    const slot = cell.createSpan({ cls: 'buba-stack-slot' });
    const surface = slot.createSpan({ cls: 'buba-stack-surface' });
    for (const part of parts) surface.appendChild(part);
    const fullText = surface.textContent?.trim();
    const short = content.querySelector<HTMLElement>(':scope > .buba-base-date-short');
    if (short) {
      short.setAttr('aria-hidden', 'true');
      surface.appendChild(short);
    }
    if (
      cell.hasClass('is-editable') &&
      !cell.hasClass('is-empty-relation') &&
      !surface.querySelector('a,input,button,[tabindex]')
    ) {
      surface.setAttrs({
        role: 'button',
        tabindex: '0',
        'aria-label':
          (cell.dataset.type === 'date' && parts[0]?.getAttribute('aria-label')) ||
          fullText ||
          cell.getAttribute('aria-label') ||
          '',
      });
      pressByKeys(surface);
    }
    if (fullText) surface.title = fullText;
    pills?.remove();
  }
  if (content !== cell) content.remove();
  const marker = cell.querySelector<HTMLElement>(':scope > .buba-base-list-compact-marker');
  if (marker) bindMarker(cell, marker);
}

function measureField(cell: HTMLElement): MeasuredField {
  const box = cell.querySelector<HTMLElement>(':scope > .buba-chip-row');
  const surface = cell.querySelector<HTMLElement>(':scope > .buba-stack-slot > .buba-stack-surface');
  const children = box ? chipsOf(box) : surface ? [surface] : [];
  const readable: number[] = [];
  const widths = children.map((child, i) => {
    const drawn = child.getBoundingClientRect().width;
    const label =
      (child.hasClass('buba-option-chip') || cell.hasClass('has-single-relation')) &&
      child.querySelector<HTMLElement>('.buba-chip__label');
    // A new row may already have a squeezed track when first measured. Keep the actual
    // insets, but replace the ellipsized label box with the full single-line text advance.
    let natural = drawn;
    if (label && label.scrollWidth > label.clientWidth) {
      const text = label.ownerDocument.createRange();
      text.selectNodeContents(label);
      natural += text.getBoundingClientRect().width - label.getBoundingClientRect().width;
    }
    // Only the first two options can slide out from a counter. Measure the actual typeface,
    // preserving short whole names and the first five letters plus an ellipsis of a long one.
    if (i < 2 && child.hasClass('buba-option-chip') && label) {
      const name = label.textContent ?? '';
      const first = Array.from(name).slice(0, 5).join('');
      const style = child.win.getComputedStyle(child);
      const inset = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      readable[i] = Math.min(
        natural,
        inset + textWidth(first === name ? name : first + '…', canvasFont(label)),
      );
    }
    return Math.max(24, natural);
  });
  if (box) setChipSizes(box, widths);
  const date = surface?.querySelector<HTMLElement>('.buba-base-date-short');
  const full = surface?.querySelector<HTMLElement>('.buba-base-date-full');
  const shortDate =
    date && full
      ? Math.ceil(date.getBoundingClientRect().width + widths[0]! - full.getBoundingClientRect().width)
      : undefined;
  const own = Number(cell.dataset.stackWidth);
  return {
    cell,
    box,
    children,
    naturalSlot: cell.getBoundingClientRect().width,
    widths,
    readable,
    chips: !!box,
    option:
      !!box &&
      (children[0]?.hasClass('buba-option-chip') ||
        ['select', 'multi', 'tags'].includes(cell.dataset.type ?? '')) &&
      !cell.hasClass('mod-person'),
    relation: box?.hasClass('buba-relation-group') ?? false,
    fixed:
      cell.hasClass('is-stack-fixed') ||
      !!surface?.querySelector('.buba-relation-count') ||
      (cell.dataset.type === 'date' && !shortDate),
    pinned: cell.hasClass('is-stack-pinned') || cell.hasClass('mod-person'),
    ...(shortDate ? { shortDate } : {}),
    ...(own > 0 ? { column: own } : {}),
  };
}

const revealField = '.buba-stack-field:not(.is-metadata-hidden):not(.buba-base-empty-action)';
const revealSurface = [
  '.buba-stack-field > .buba-base-list-compact-marker',
  '.buba-stack-field:not(.is-stack-fixed) > .buba-stack-slot > .buba-stack-surface',
  '.buba-stack-field.is-stack-fixed > .buba-stack-slot > .buba-stack-surface > *',
  '.buba-chip-row > .buba-chip-count',
  '.buba-chip-row > .buba-base-rel',
  '.buba-chip-row > .buba-base-pill',
  '.buba-list-chip-prefix > .buba-base-rel',
  '.buba-list-chip-prefix > .buba-base-pill',
].join(', ');

/** Follow the painted group in its current frame, including gaps between values and before the ellipsis. */
function hoverRightFields(row: HTMLElement): () => void {
  const right = row.querySelector<HTMLElement>(':scope > .mod-right');
  const overflow = row.querySelector<HTMLElement>(':scope > .buba-base-metadata-overflow');
  const win = row.win;
  let pointer: { x: number; y: number } | null = null;
  let pending: 'gap' | 'fit' | null = null;
  let frame = 0;

  const show = (active: boolean) => row.toggleClass('is-revealing-right', active);
  const isStacked = () => row.dataset.stack === 'stack' && !row.hasClass('is-expanded');
  const hitSurface = (target: Element | null): boolean | undefined => {
    if (!target?.closest) return false;
    if (overflow?.contains(target)) return true;
    if (target !== row && !right?.contains(target)) return false;
    if (target.closest(revealField)?.parentElement === right && target.closest(revealSurface)) return true;
  };
  const checkPointer = () => {
    frame = 0;
    const check = pending;
    pending = null;
    if (!check || !pointer || !row.isConnected || !isStacked()) return;
    const { x, y } = pointer;
    if (check === 'fit') {
      const active = hitSurface(row.doc.elementFromPoint(x, y));
      if (active !== undefined) return show(active);
    }
    let left = Infinity;
    let rightEdge = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    const include = (surface: HTMLElement, within?: DOMRect) => {
      const rect = surface.getBoundingClientRect();
      const start = within ? Math.max(rect.left, within.left) : rect.left;
      const end = within ? Math.min(rect.right, within.right) : rect.right;
      if (end <= start || !rect.height) return;
      left = Math.min(left, start);
      rightEdge = Math.max(rightEdge, end);
      top = Math.min(top, rect.top);
      bottom = Math.max(bottom, rect.bottom);
    };
    for (const field of right?.querySelectorAll<HTMLElement>(revealField) ?? []) {
      const slot = field.getBoundingClientRect();
      if (!slot.width) continue;
      for (const surface of field.querySelectorAll<HTMLElement>(revealSurface)) include(surface, slot);
    }
    if (overflow) include(overflow);
    show(x >= left && x < rightEdge && y >= top && y < bottom);
  };
  const schedule = (check: 'gap' | 'fit') => {
    pending = check;
    frame ||= win.requestAnimationFrame(checkPointer);
  };

  const track = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || !isStacked()) return;
    pointer = { x: event.clientX, y: event.clientY };
    const active = hitSurface(event.target as Element | null);
    // Browser hit testing handles actual controls, including a chip that has just moved. Only otherwise
    // ambiguous gaps need a geometry read, coalesced into one per frame. Do not refit here.
    if (active === undefined) return schedule('gap');
    pending = null;
    show(active);
  };
  row.addEventListener('pointermove', track);
  row.addEventListener('pointerover', (event) => {
    // This also catches a replacement row appearing under a stationary pointer. Inside a row,
    // the slide itself can send boundary events. The pointer's own movement controls reversal.
    if (!row.contains(event.relatedTarget as Node | null)) track(event);
  });
  row.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'touch') return;
    pointer = null;
    pending = null;
    show(false);
  });
  return () => {
    if (pointer) schedule('fit');
  };
}

// Only the pressed gesture owns the geometry.
function holdDuringPress(row: HTMLElement): void {
  row.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || row.hasClass('is-holding-reveal')) return;
    if (
      !(event.target as Element | null)?.closest(
        '.mod-right .buba-stack-field, .buba-base-list-title, .buba-base-metadata-overflow',
      )
    )
      return;
    const win = row.win;
    const style = win.getComputedStyle(row);
    row.style.setProperty('--buba-list-reveal', style.getPropertyValue('--buba-list-reveal'));
    row.toggleClass(
      'is-holding-right-reveal',
      style.getPropertyValue('--buba-list-reveal-target').trim() === '1',
    );
    row.addClass('is-holding-reveal');
    const controller = new AbortController();
    const release = () => {
      controller.abort();
      row.style.removeProperty('--buba-list-reveal');
      row.removeClass('is-holding-reveal', 'is-holding-right-reveal');
    };
    // A capture listener sees up before the native click. Releasing after dispatch preserves its visible target.
    win.addEventListener(
      'pointerup',
      (up) => {
        if (up.pointerId === event.pointerId) win.requestAnimationFrame(release);
      },
      { capture: true, signal: controller.signal },
    );
    win.addEventListener(
      'pointercancel',
      (cancel) => {
        if (cancel.pointerId === event.pointerId) release();
      },
      { capture: true, signal: controller.signal },
    );
    win.addEventListener('blur', release, { signal: controller.signal });
  });
}
/** The occupied width of a visible fixed title part, including its own margins and the real parent gap. */
export function titlePartWidth(part: HTMLElement): number {
  if (!part.offsetWidth) return 0;
  const style = part.win.getComputedStyle(part);
  const parent = part.parentElement;
  const gap = parent ? parseFloat(part.win.getComputedStyle(parent).columnGap) || 0 : 0;
  return (
    part.getBoundingClientRect().width +
    (parseFloat(style.marginLeft) || 0) +
    (parseFloat(style.marginRight) || 0) +
    gap
  );
}

function titleGeometry(row: HTMLElement): { fixed: number; words: number } {
  const title = row.querySelector<HTMLElement>(':scope > .buba-base-list-title');
  const group = title?.querySelector<HTMLElement>(':scope > .buba-base-list-title-actions');
  const line = title?.querySelector<HTMLElement>(':scope > .buba-base-title');
  const words = line?.querySelector<HTMLElement>('.buba-base-title-text');
  let fixed = group ? titlePartWidth(group) : 0;
  for (const part of line?.children ?? []) {
    if (part !== words && !part.matches('.buba-base-title-edit-slot, .buba-base-empty-overflow'))
      fixed += titlePartWidth(part as HTMLElement);
  }
  return { fixed, words: words?.scrollWidth ?? 0 };
}

type Measured = {
  fields: MeasuredField[];
  fitted: number;
  title: ReturnType<typeof titleGeometry>;
  refreshHover?: () => void;
};
export class DesktopListStack {
  readonly #rows = new WeakMap<HTMLElement, Measured>();
  #width = 0;
  #planKey = '';
  #overflow: string[] = [];
  readonly #tracks: () => DesktopFieldTrack[];
  constructor(tracks: () => DesktopFieldTrack[]) {
    this.#tracks = tracks;
  }
  overflowProps(row: HTMLElement): string[] | null {
    return this.#rows.has(row) ? this.#overflow : null;
  }
  readonly #leading = new WeakMap<HTMLElement, MeasuredField>();

  fit(body: HTMLElement, changed: boolean, refreshed?: HTMLElement, leadingChanged = false): boolean {
    const width = body.clientWidth;
    if (!width || (!changed && width === this.#width && !refreshed && !leadingChanged)) return false;
    if (!refreshed) this.#width = width;
    const pending = [];
    let rows =
      refreshed && !leadingChanged
        ? [refreshed]
        : body.querySelectorAll<HTMLElement>(':scope > .buba-base-list-row.is-aligned:not(.buba-base-add)');
    const sample = rows[0];
    if (!sample) return false;
    const style = sample.win.getComputedStyle(sample);
    const lead = sample.querySelector<HTMLElement>(':scope > .mod-left');
    const left = lead?.getBoundingClientRect().width ?? 0;
    const gap = parseFloat(style.columnGap) || 0;
    const room = Math.max(
      0,
      width -
        left -
        (parseFloat(style.paddingLeft) || 0) -
        (parseFloat(style.paddingRight) || 0) -
        gap * (left ? 2 : 1),
    );
    const leadingHidden = Array.from(
      lead?.querySelectorAll<HTMLElement>('.is-metadata-hidden:is([data-prop], [data-column])') ?? [],
      (cell) => cell.dataset.column ?? cell.dataset.prop!,
    );
    const tracks = this.#tracks();
    const minimums = new Map(tracks.map((f) => [f.prop, f.minimum]));
    const manual = body.dataset.listReveal === 'manual';
    const sharedRoom = Math.max(0, room - 146);
    const hidden = desktopHiddenFields(tracks, sharedRoom, manual || !!leadingHidden.length);
    const overflow = [...leadingHidden, ...tracks.filter((f) => hidden.has(f.prop)).map((f) => f.prop)];
    const key = JSON.stringify([room, overflow]);
    if (key !== this.#planKey) {
      leadingChanged = true;
      if (refreshed)
        rows = body.querySelectorAll<HTMLElement>(
          ':scope > .buba-base-list-row.is-aligned:not(.buba-base-add)',
        );
      this.#planKey = key;
    }
    this.#overflow = overflow;
    for (const row of rows) {
      if (row.querySelector('.buba-stack-field.is-editing')) continue;
      let memo = this.#rows.get(row);
      if (memo?.fitted === width && !leadingChanged) continue;
      if (!memo) {
        const fields = [...row.querySelectorAll<HTMLElement>(':scope > .mod-right > .buba-stack-field')].map(
          measureField,
        );
        memo = { fields, fitted: 0, title: titleGeometry(row) };
        this.#rows.set(row, memo);
        if (!manual) {
          memo.refreshHover = hoverRightFields(row);
          holdDuringPress(row);
        }
      }
      const lead = row.querySelector<HTMLElement>(':scope > .mod-left');
      const title = row.querySelector<HTMLElement>(':scope > .buba-base-list-title');
      const marks = Number(title?.dataset.marks ?? 0) + Number(title?.dataset.structural ?? 0);
      const saved = Number(title?.dataset.need ?? 120);
      const action = title?.querySelector('.buba-base-open') ? 26 : 0;
      const floor = Math.min(146, Math.min(saved, 120) + marks + action);
      const preferred = Math.min(saved, Math.max(180, room * 0.36)) + marks + action;
      const reserved = manual || overflow.length ? 24 + gap : 0;
      const available = Math.max(0, room - floor - reserved);
      const visible = memo.fields.filter((f) => !hidden.has(f.cell.dataset.column ?? f.cell.dataset.prop!));
      const local = fitPropertyRow(visible, Math.max(0, room - preferred - reserved), available);
      // A particularly long timestamp, custom width or people stack cannot alter the view's hidden set.
      // Constrain that row to the same minimum tracks which the shared visibility plan reserved.
      const fitted: FieldFit[] = local.overflow
        ? visible.map((v) => {
            const width = minimums.get(v.cell.dataset.column ?? v.cell.dataset.prop!) ?? 24;
            if (v.chips && v.widths.length > 1) {
              const preview = listChipPreview(v.widths, width);
              return { width: preview.width, occupied: preview.width, mode: 'value', chips: preview.fit };
            }
            const fixed = v.fixed || v.shortDate || v.column;
            const size = fixed ? Math.min(v.widths[0] ?? width, width) : 24;
            return {
              width: size,
              occupied: size,
              mode: v.shortDate && v.shortDate <= size ? 'short-date' : fixed ? 'value' : 'icon',
            };
          })
        : local.fields;
      const occupied = fitted.reduce((sum, f) => sum + f.occupied, Math.max(0, fitted.length - 1) * 4);
      const restTitle = room - reserved - occupied;
      const expanded = expandedPropertyRow(
        visible,
        fitted,
        restTitle - memo.title.fixed - 24,
        restTitle - Math.max(floor, memo.title.fixed + 24),
        restTitle - (saved + marks + action),
      );
      const growth = expanded[0]?.shift ?? 0;
      const finalTitle =
        room - reserved - expanded.reduce((sum, f) => sum + f.width, Math.max(0, expanded.length - 1) * 4);
      const fade = growth > 0 && memo.title.words > finalTitle - memo.title.fixed;
      const presentation = new Map(visible.map((field, i) => [field, expanded[i]!]));
      const placeholders = [
        ...row.querySelectorAll<HTMLElement>(':scope > .mod-right > .buba-base-empty-action'),
      ];
      const leading = [
        ...(lead?.querySelectorAll<HTMLElement>(':scope > .is-leading-relation:not(.is-metadata-hidden)') ??
          []),
      ].map((cell) => {
        let measured = this.#leading.get(cell);
        if (!measured) {
          measured = measureField(cell);
          this.#leading.set(cell, measured);
        }
        const width = cell.clientWidth;
        return {
          measured,
          width,
          fit: listChipPreview(measured.widths, width).fit,
        };
      });
      pending.push({ row, memo, presentation, fade, leading, placeholders });
    }
    for (const { row, memo, presentation, fade, leading, placeholders } of pending) {
      for (const { measured, width, fit } of leading) {
        measured.cell.setCssProps({ '--buba-field-width': width + 'px' });
        if (measured.box && measured.children.length > 1) drawChipFit(measured.box, measured.children, fit);
      }
      memo.fitted = width;
      const mode = manual ? 'manual' : 'stack';
      if (row.dataset.stack !== mode) row.dataset.stack = mode;
      row.toggleClass('has-metadata-overflow', manual || overflow.length > 0);
      row.toggleClass('fades-title-words', fade);
      for (const placeholder of placeholders)
        placeholder.toggleClass(
          'is-metadata-hidden',
          hidden.has(placeholder.dataset.column ?? placeholder.dataset.prop!),
        );
      for (const measured of memo.fields) {
        const { cell, box, children } = measured;
        const reveal = presentation.get(measured);
        cell.toggleClass('is-metadata-hidden', !reveal);
        if (!reveal) continue;
        const field = reveal.rest;
        // When the native slot already paints the complete field, there are no fitted dimensions to apply.
        // A field previously squeezed at another width still needs the ordinary restoration path.
        if (
          !measured.styled &&
          field.mode === 'value' &&
          children.length === 1 &&
          !reveal.fit &&
          Math.abs(field.width - measured.naturalSlot) < 0.05 &&
          Math.abs(field.occupied - field.width) < 0.05 &&
          Math.abs(reveal.width - field.occupied) < 0.05
        )
          continue;
        measured.styled = true;
        cell.setCssProps({
          '--buba-field-width': field.width + 'px',
          '--buba-slot-width': field.occupied + 'px',
          '--buba-reveal-width': reveal.width + 'px',
          '--buba-reveal-ink': reveal.ink + 'px',
        });
        cell.toggleClass('can-reveal-field', reveal.width > field.occupied);
        cell.toggleClass('is-stack-short-date', field.mode === 'short-date');
        cell.toggleClass('is-field-icon', field.mode === 'icon');
        if (measured.option && measured.readable?.length) {
          const count = children.length;
          const shown = reveal.fit?.shown ?? count;
          const unfolding = reveal.fit?.revealShown ?? shown;
          const reserved = shown < count ? moreChipWidth(count - shown) + 4 : 0;
          let start = reserved;
          for (const [i, min] of measured.readable.entries()) {
            const chip = children[i]!;
            // A multi-value track reserves its original counter for the entire reveal.
            // The prefix clips each additional chip until enough of it has cleared that counter.
            const active =
              count === 1 ? field.width < min || field.mode === 'icon' : i >= shown && i < unfolding;
            chip.toggleClass('has-compact-option-face', active);
            if (active) {
              const rest = count === 1 ? field.width : field.occupied - start;
              const end = count === 1 ? reveal.ink : reveal.width - start;
              const crossing = (width: number) =>
                rest >= width ? 0 : end < width || end <= rest ? 2 : (width - rest) / (end - rest);
              chip.setCssProps({
                '--buba-option-text-at': String(crossing(min)),
                '--buba-option-dot-at': String(count === 1 ? 0 : crossing(24)),
              });
            }
            start += measured.widths[i]! + 4;
          }
        }
        fitStackMarker(cell, field.mode === 'icon');
        if (box && children.length > 1) {
          drawChipFit(box, children, reveal.fit ?? { stage: 'whole', advance: [] });
        }
      }
      memo.refreshHover?.();
    }
    return pending.length > 0;
  }
}
