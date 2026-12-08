//                                                                                                                   
// and 3 of a list row, and the same inside a table cell and a board card — one rule for all three.
//
// 0. Whole: every chip whole, `gap` between them.
// 2. Overlap: the chips run over one another left to right — the last whole, of each closed one its left part of one
//    width for all, from whole down to `FIT_PEEK` (its colour still reads).
// 3. Counter: not even `FIT_PEEK` fits, or there are more than `FIT_COUNT_MAX` chips — they fold into one chip: up to
//    three colour dots and the number, «●●● 5».
//
// People are a stack (`stackPeople`): circles of 20 with a step of 14; more than three — three and «+N».
//
// No `obsidian` import: the widths come measured from the page.

/** The least of a closed chip that shows, px: its colour. */
export const FIT_PEEK = 16;
/** More chips than this fold into the counter at once. */
export const FIT_COUNT_MAX = 5;
/** The counter's dots: size, step, how many at most. */
export const FIT_DOT = 10;
export const FIT_DOT_STEP = 6;
export const FIT_DOTS = 3;
/** The counter's padding at each end and the gap between its dots and the number, px (as a chip's). */
export const FIT_COUNT_PAD = 8;
export const FIT_COUNT_GAP = 4;

export type ChipStage = 'whole' | 'overlap' | 'count';

export interface ChipFit {
  stage: ChipStage;
  /** Desktop list preview: keep this many whole chips before an actionable +N. */
  shown?: number;
  /** Whole values that may additionally unfold over the title while retaining the same count button. */
  revealShown?: number;
  /** How far each chip takes the row before the next begins, px: its width and the gap when whole; the shared peek
   * for a closed one; the last one's own width. Empty for the counter. */
  advance: number[];
}

/**
 * The stage of a row of chips of `sizes` (each chip's whole width) in `room` px, `gap` between whole chips.
 * The overlap keeps the peek as large as the room allows, never more than a closed chip's whole width and the gap.
 */
export function fitChips(
  sizes: readonly number[],
  room: number,
  opts: { gap?: number; peek?: number; max?: number } = {},
): ChipFit {
  const gap = opts.gap ?? 4;
  const least = opts.peek ?? FIT_PEEK;
  const max = opts.max ?? FIT_COUNT_MAX;
  const n = sizes.length;
  if (!n) return { stage: 'whole', advance: [] };
  if (n > max) return { stage: 'count', advance: [] };
  const whole = sizes.reduce((s, w) => s + w, 0) + gap * (n - 1);
  if (whole <= room) return { stage: 'whole', advance: sizes.map((w, i) => (i < n - 1 ? w + gap : w)) };
  const closed = sizes.slice(0, -1);
  const last = sizes[n - 1]!;
  const takes = (peek: number): number => atReveal(sizes, peek, gap);
  if (takes(least) > room) return { stage: 'count', advance: [] };
  // The largest whole-pixel peek that fits: `takes` only grows with it.
  let lo = least;
  let hi = Math.max(least, ...closed.map((w) => w + gap));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (takes(mid) <= room) lo = mid;
    else hi = mid - 1;
  }
  return { stage: 'overlap', advance: [...closed.map((w) => Math.min(w + gap, lo)), last] };
}

/** The counter's width: its dots (up to three), the number's text `text` px wide, its padding. */
export function countWidth(chips: number, text: number): number {
  const dots = Math.max(1, Math.min(FIT_DOTS, chips));
  return FIT_COUNT_PAD * 2 + FIT_DOT + FIT_DOT_STEP * (dots - 1) + FIT_COUNT_GAP + text;
}

/** People shown in a stack before «+N». */
export const PEOPLE_SHOWN = 3;
/** A person's circle and the step of the stack, px; «+N» stands this far after the last circle. */
export const PERSON = 20;
export const PERSON_STEP = 14;
export const PEOPLE_MORE_GAP = 4;

/** How a stack of `n` people is drawn: how many circles, how many are «+N». */
export function stackPeople(n: number): { shown: number; more: number } {
  if (n <= PEOPLE_SHOWN) return { shown: n, more: 0 };
  return { shown: PEOPLE_SHOWN, more: n - PEOPLE_SHOWN };
}

/** The width of a stack of `n` people; `moreText` — the width of «+N»'s text when there is one. */
export function stackWidth(n: number, moreText = 0): number {
  const { shown, more } = stackPeople(n);
  if (!shown) return 0;
  return PERSON + PERSON_STEP * (shown - 1) + (more ? PEOPLE_MORE_GAP + moreText : 0);
}
/** Width occupied by the preceding chips and the final whole value at one shared advance. */
function atReveal(widths: readonly number[], reveal: number, gap: number): number {
  return widths.reduce(
    (sum, width, i) => sum + (i === widths.length - 1 ? width : Math.min(width + gap, reveal)),
    0,
  );
}

export const PROPERTY_GAP = 4;
const FIELD_CIRCLE = 24;
const MIN_LABEL = 56;
export const LIST_PREVIEW_MAX = 420;

/** Exact box reserved in the list for its tabular +N label, including its padding. */
export function moreChipWidth(hidden: number): number {
  return 16 + 9 * (1 + String(hidden).length);
}

/** A short group may fit in full. A longer group previews its first two whole values, or fewer
 * when even those cannot fit beside the count. Never take the width of the last unseen value. */
export function listChipPreview(
  widths: readonly number[],
  room: number,
  retainedCount?: number,
): { width: number; fit: ChipFit } {
  if (widths.length <= 3 && retainedCount === undefined) {
    const width = atReveal(widths, Infinity, PROPERTY_GAP);
    if (width <= room) return { width, fit: { stage: 'whole', advance: [] } };
  }
  for (let shown = Math.min(2, widths.length - 1); shown >= 0; shown--) {
    const width =
      widths.slice(0, shown).reduce((sum, w) => sum + w + PROPERTY_GAP, 0) +
      moreChipWidth(Math.max(widths.length - shown, retainedCount ?? 0));
    if (!shown || width <= room) return { width, fit: { stage: 'count', advance: [], shown } };
  }
  return { width: 0, fit: { stage: 'whole', advance: [] } };
}

export interface ChipField {
  widths: readonly number[];
  chips?: boolean;
  /** A saved select/multi/tags value with the shared option surface. */
  option?: boolean;
  /** Minimum measured width for a meaningful option prefix, including its ellipsis and insets. */
  readable?: readonly number[];
  relation?: boolean;
  fixed?: boolean;
  pinned?: boolean;
  shortDate?: number;
  column?: number;
}
export interface FieldFit {
  /** Painted width inside the occupied track. A user-sized track may have unused space. */
  width: number;
  occupied: number;
  chips?: ChipFit;
  mode: 'value' | 'short-date' | 'icon' | 'hidden';
}
export interface PropertyRowFit {
  fields: FieldFit[];
  overflow: boolean;
}

/** Fit the typed values to this row. Adjacent flexible fields share the available budget.
 * A date, assignee, fixed control or user-sized column keeps its own track. */
export function fitPropertyRow(
  values: readonly ChipField[],
  preferredRoom: number,
  maximumRoom: number,
  existingOverflow = false,
): PropertyRowFit {
  const room = Math.max(0, maximumRoom);
  const cap = Math.max(MIN_LABEL, Math.min(LIST_PREVIEW_MAX, Math.floor(room * 0.72)));
  const fields: FieldFit[] = values.map((value) => {
    const budget = Math.min(cap, value.column ?? cap);
    const multi = value.chips && value.widths.length > 1;
    const preview = multi ? listChipPreview(value.widths, budget) : null;
    const natural = preview?.width ?? value.widths[0] ?? 0;
    const width =
      value.column === undefined
        ? value.fixed || value.shortDate
          ? natural
          : Math.min(cap, natural)
        : Math.max(preview?.width ?? FIELD_CIRCLE, Math.min(room, value.column));
    return { width, occupied: width, mode: 'value', ...(preview && { chips: preview.fit }) };
  });
  const eligible = values.map((v) => !v.fixed && !v.shortDate && !v.column);
  const gutters = Math.max(0, values.length - 1) * PROPERTY_GAP;
  const occupied = (i: number, peek: number) =>
    eligible[i] && eligible[i + 1] ? Math.min(fields[i]!.width, peek) : fields[i]!.width;
  const taken = (peek: number) => fields.reduce((sum, _, i) => sum + occupied(i, peek), gutters);

  // Give neighboring flexible fields an equal maximum track. At least a full circular target survives.
  let lo = FIELD_CIRCLE;
  let hi = Math.ceil(Math.max(lo, ...fields.map((f) => f.width)));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (taken(mid) <= preferredRoom) lo = mid;
    else hi = mid - 1;
  }
  fields.forEach((field, i) => {
    const track = occupied(i, lo);
    if (field.width <= track) return;
    if (field.chips) {
      const preview = listChipPreview(values[i]!.widths, track);
      field.chips = preview.fit;
      field.width = preview.width;
    } else if (track < (values[i]!.readable?.[0] ?? MIN_LABEL)) {
      field.width = FIELD_CIRCLE;
      field.mode = 'icon';
    } else field.width = track;
    field.occupied = field.width;
  });
  let used = fields.reduce((sum, field) => sum + field.occupied, gutters);
  const resize = (i: number, width: number) => {
    const field = fields[i]!;
    const occupied = Math.min(field.occupied, width);
    used -= field.occupied - occupied;
    field.width = width;
    field.occupied = occupied;
  };
  // Remove trailing preview values and ellipsize long single labels before switching to icons.
  // Start with the widest exposed field so an outlier need not abbreviate every neighbor.
  for (const i of fields.map((_, i) => i).sort((a, b) => fields[b]!.occupied - fields[a]!.occupied)) {
    if (used <= room) break;
    const v = values[i]!;
    if (!eligible[i]) continue;
    const budget = Math.max(0, fields[i]!.occupied - (used - room));
    if (fields[i]!.chips) {
      const preview = listChipPreview(v.widths, budget);
      resize(i, preview.width);
      fields[i]!.chips = preview.fit;
    } else if (fields[i]!.occupied > MIN_LABEL) resize(i, Math.max(MIN_LABEL, budget));
  }

  const order = values
    .map((_, i) => i)
    .reverse()
    .sort((a, b) => Number(!!values[a]!.pinned) - Number(!!values[b]!.pinned));
  for (const i of order) {
    if (used <= room) break;
    const v = values[i]!;
    if (v.fixed || v.column || !v.shortDate || v.shortDate >= fields[i]!.width) continue;
    resize(i, v.shortDate);
    fields[i]!.mode = 'short-date';
  }
  if (used > room) {
    for (const i of order) {
      if (!eligible[i]) continue;
      const field = fields[i]!;
      if (field.chips) {
        const preview = listChipPreview(values[i]!.widths, 0);
        field.width = preview.width;
        field.chips = preview.fit;
      } else {
        field.width = FIELD_CIRCLE;
        field.mode = 'icon';
      }
      used += field.width - field.occupied;
      field.occupied = field.width;
    }
  }
  const overflow = used > room;
  if (overflow) {
    if (!existingOverflow) used += FIELD_CIRCLE + PROPERTY_GAP;
    // Dates and people survive after ordinary metadata. A pinned person is the last to give way.
    const keep = (i: number) => Number(!!values[i]!.pinned) * 2 + Number(!eligible[i]);
    for (const i of order.sort((a, b) => keep(a) - keep(b))) {
      if (used <= room) break;
      used -= fields[i]!.occupied + PROPERTY_GAP;
      fields[i]!.mode = 'hidden';
    }
  }
  return { fields, overflow: overflow || existingOverflow };
}

/** The minimum readable track for each configured field is shared by every row of this list.
 * Its inputs deliberately exclude selection counts, nesting, title length and the virtual window. */
export interface DesktopFieldTrack {
  prop: string;
  minimum: number;
  priority: number;
}
export function desktopHiddenFields(
  fields: readonly DesktopFieldTrack[],
  room: number,
  leadingHidden: boolean,
): Set<string> {
  let used = fields.reduce((sum, f) => sum + f.minimum, Math.max(0, fields.length - 1) * PROPERTY_GAP);
  const hidden = new Set<string>();
  if (!leadingHidden && used <= room) return hidden;
  const budget = Math.max(0, room - FIELD_CIRCLE - PROPERTY_GAP);
  const order = [...fields].reverse().sort((a, b) => a.priority - b.priority);
  for (const field of order) {
    if (used <= budget) break;
    hidden.add(field.prop);
    used -= field.minimum + PROPERTY_GAP;
  }
  return hidden;
}

/** Expand the visible controls together to the left, within the available title space.
 * The trailing fixed controls keep their right edge. An interior date moves whole with the
 * fields after it. A collapsed counter remains the same button. */
export function expandedPropertyRow(
  values: readonly ChipField[],
  fields: readonly FieldFit[],
  extra: number,
  restingExtra = 0,
  unusedTitle = restingExtra,
) {
  // Start with already readable values. An obscured scalar only has two legal endpoints:
  // the native mark, or its complete measured label. Counters grow in whole-prefix steps.
  const plans = fields.map((f, i) => {
    const v = values[i]!;
    const multi = !!v.chips && v.widths.length > 1;
    const protectedValue = !!v.fixed || !!v.shortDate || f.mode === 'hidden';
    const cap = Math.min(LIST_PREVIEW_MAX, v.column === undefined ? Infinity : f.occupied);
    const original = f.chips?.shown;
    const preview =
      multi && !protectedValue
        ? listChipPreview(
            v.widths,
            Math.min(f.occupied, cap),
            original === undefined ? undefined : v.widths.length - original,
          )
        : undefined;
    const shown = preview?.fit.shown ?? (multi ? v.widths.length : 0);
    const natural = v.widths[0] ?? 0;
    const complete =
      protectedValue || (!multi && natural <= f.occupied && natural <= cap && f.mode !== 'icon');
    const partial = !multi && v.option && f.occupied >= (v.readable?.[0] ?? MIN_LABEL);
    const ink = protectedValue
      ? f.occupied
      : (preview?.width ?? (complete ? natural : partial ? Math.min(f.occupied, cap) : FIELD_CIRCLE));
    return {
      shown,
      restShown: shown,
      restInk: ink,
      ink,
      width: v.column ? f.occupied : ink,
      complete,
      multi,
      cap,
      protectedValue,
    };
  });
  let spare = Math.max(0, extra) + fields.reduce((sum, f, i) => sum + f.occupied - plans[i]!.width, 0);
  // In field order, give each property one complete value before offering second or third
  // values. A skipped long label cannot consume the space for a shorter whole neighbor.
  for (let pass = 1; pass <= 3; pass++) {
    for (const [i, p] of plans.entries()) {
      if (p.protectedValue || p.complete) continue;
      const v = values[i]!;
      let next = v.widths[0] ?? 0;
      if (p.multi) {
        const n = v.widths.length;
        // A counter which was available at rest remains the same actionable button.
        const limit = p.restShown < n ? Math.min(2, n - 1) : Math.min(3, n);
        if (p.shown >= limit || p.shown >= pass) continue;
        const kept = p.shown + 1;
        next =
          atReveal(v.widths.slice(0, kept), Infinity, PROPERTY_GAP) +
          (kept < n ? PROPERTY_GAP + moreChipWidth(n - p.restShown) : 0);
      } else if (pass !== 1) continue;
      const width = v.column ? p.width : next;
      if (next > p.cap || width - p.width > spare) continue;
      spare -= width - p.width;
      p.width = width;
      p.ink = next;
      if (p.multi) p.shown++;
      else p.complete = true;
    }
  }
  // With every whole value paid for, a long option may still show a meaningful abbreviated name.
  for (const [i, p] of plans.entries()) {
    const v = values[i]!;
    if (p.complete || p.multi || p.protectedValue || !v.option) continue;
    const available = Math.min(v.widths[0]!, p.cap, p.width + (v.column ? 0 : spare));
    if (available <= p.ink || available < (v.readable?.[0] ?? MIN_LABEL)) continue;
    p.ink = available;
    if (!v.column) {
      spare -= available - p.width;
      p.width = available;
    }
  }
  const expanded = plans.map((p, i) => {
    const v = values[i]!,
      f = fields[i]!;
    let rest = f;
    let fit = f.chips;
    if (!p.protectedValue && p.multi) {
      const n = v.widths.length;
      fit =
        p.restShown < n
          ? {
              stage: 'count' as const,
              advance: [],
              shown: p.restShown,
              ...(p.shown > p.restShown && { revealShown: p.shown }),
            }
          : { stage: 'whole' as const, advance: [] };
      // There is no borrowed width behind +N. Its button and its clipped prefix share the real track.
      const occupied = v.column ? f.occupied : Math.min(f.occupied, p.restInk);
      rest = { ...f, width: occupied, occupied, chips: fit };
    } else if (!p.protectedValue && !p.complete) {
      const occupied = v.column ? f.occupied : FIELD_CIRCLE;
      rest = { ...f, mode: 'icon', width: FIELD_CIRCLE, occupied };
    }
    return { rest, fit, width: p.width, ink: p.ink, shift: 0 };
  });
  // A folded group only needs the painted prefix and its real +N. Return the empty
  // part of that track to ordinary one-value options before narrowing their labels.
  // The remaining resting budget may borrow title space only above its readable floor.
  let roomForOptions =
    Math.max(0, restingExtra) +
    fields.reduce((sum, f, i) => sum + f.occupied - expanded[i]!.rest.occupied, 0);
  expanded.forEach((item, i) => {
    const value = values[i]!;
    if (!value.option || value.widths.length !== 1 || item.rest.mode === 'hidden') return;
    const natural = value.widths[0]!;
    const track = item.rest.occupied;
    // Keep the saved title whole beside a folded group when it is already using this space.
    const besideCounter = expanded[i + 1]?.rest.chips?.shown === 0;
    const reserve = besideCounter ? Math.max(0, restingExtra - Math.max(0, unusedTitle)) : 0;
    const available = value.column !== undefined ? track : track + Math.max(0, roomForOptions - reserve);
    const ink = Math.min(natural, available, item.ink);
    if (ink < natural && ink < (value.readable?.[0] ?? MIN_LABEL)) {
      // A single hidden option is still the same focusable picker. Its visible face is the option's color.
      item.rest = {
        ...item.rest,
        mode: 'icon',
        width: FIELD_CIRCLE,
        occupied: value.column !== undefined ? track : FIELD_CIRCLE,
      };
    } else {
      // Constrain the chip box itself. The text span owns the ellipsis and its entire
      // right inset and rounded border remain visible, including before a counter.
      item.rest = {
        ...item.rest,
        mode: 'value',
        width: ink,
        occupied: value.column !== undefined ? track : ink,
      };
    }
    roomForOptions += track - item.rest.occupied;
  });
  let after = 0;
  for (let i = expanded.length - 1; i >= 0; i--) {
    const item = expanded[i]!;
    after += item.width - item.rest.occupied;
    item.shift = after;
  }
  return expanded;
}
