//                                                                                                              
//                                                                                                                      
// stand one under another (RK). By stages:
//
// 0. Everything whole.
// 1. The title gives way: cut («…») down to `TITLE_FIT` px (or its own width when shorter). The «Edit» button that
//    hover shows after the title (A10) takes the end of that box, so hovering never squeezes the title to nothing.
//                                                                                                                   
//    and options give way here, each whole, to keep the title its `TITLE_FIT`.
// 2–3. The labels give way in their own cell (core/bases/chip-fit.ts): they overlap, then fold into a counter. The
//    plan counts them at their least — the counter (`labelsMin`).
// 4. When the title would keep less than `TITLE_MIN`, the values go whole, one by one: the labels' counter and the
//                                                                                                                  
//    the title's box; they go when they would leave its text less than `TITLE_MIN`. When even the person and the
//    floor do not fit, the title takes what is left: the row never runs past the view (no sideways scroll in a list).
//
// No `obsidian` import: the widths come measured from the page (rows-layout.ts `#replan`).

/** How a column gives way: a status or priority with its word, a relation, a person, a name or number, an option,
 * or a column that keeps its width (a date, a mark). */
export type PlanColumnKind = 'word' | 'relation' | 'person' | 'name' | 'option' | 'date' | 'fixed';

export interface PlanColumn {
  kind: PlanColumnKind;
  /** A narrow checkbox/priority before the title, sharing the tightly spaced leading strip. */
  leading?: boolean;
  /** A compact representation, measured independently from the previous width's plan. */
  compactWidth?: number;
  /** Outer space after an edge-aligned full value. Compact marks include that space in their hit width. */
  fullInset?: number;
  /** Width drawn whole, px. */
  width: number;
  /*                                                                                  */
  after?: boolean;
  /*                                                                                                                  
                             */
  pinned?: boolean;
}

export interface ListPlanInput {
  /** The desktop view provides compact marks/short dates before values move into overflow. */
  compactValues?: boolean;
  /** Room of a row's content, px: the row less its padding. */
  row: number;
  /** Gap between the row's parts, px. */
  gap: number;
  leadingGap?: number;
  /** Width of the properties before the title (the checkbox, the priority), px, their gap after them included. */
  left: number;
  /* 
                                                                                                                    
                                                                                                       
   */
  titleNeed: number;
  /** Structural marks beside the title (blocked): always reserved outside the text's 120/240 px thresholds. */
  structural?: number;
  /** Width the widest marks by a title take (comments, paperclip, repeat), px; 0 — none. */
  marks: number;
  /** Room the «Edit» button takes after the title on hover; 0 when the base is locked. */
  edit: number;
  /** The view shows labels after the title: their cell is a part of the row, with its gap. */
  labels?: boolean;
  /** The least the labels' cell takes: their counter «●●● N» (stage 3), px; 0 — not counted. */
  labelsMin?: number;
  /** Number of label slots sharing the optional metadata budget. */
  labelColumns?: number;
  columns: readonly PlanColumn[];
}

export interface ListPlanOut {
  /** Final fallback for excess fixed/mark columns, by their index in the input. */
  hiddenColumns?: readonly number[];
  /** Labels have given way to type marks and short dates, before any value is hidden. */
  compact?: boolean;
  /** A shared picker keeps every hidden value accessible. */
  overflow?: boolean;
  /** The columns of another form right of the pinned run are hidden. */
  hideAfter: boolean;
  marksOnly: boolean;
  hideNames: boolean;
  hideOptions: boolean;
  hidePeople: boolean;
  hideRelations: boolean;
  /*                                                                                                      */
  hideDates: boolean;
  /** The marks by the title (comments, paperclip, repeat) are hidden. */
  hideMarks: boolean;
  /** The cell of labels is left out: the title is short of its floor with every other column given way. */
  hideLabels: boolean;
  /** Maximum room for each label slot. Reclaimed room goes to the title, never back to the chips. */
  labelsRoom: number;
  /*                                                                                                    */
  relation: Map<number, number>;
  /** The floor of the title's box (its text and the marks shown), px, «Edit» not included: no title is cut below
   * it. */
  titleFloor: number;
}

/*                                                                                          */
export const TITLE_FIT = 240;
/** …and below this the values go whole, one by one (stage 4), px. */
export const TITLE_MIN = 120;
/** A status or priority with its mark alone. */
export const MARK_WIDTH = 24;

export function planList(input: ListPlanInput): ListPlanOut {
  if (input.compactValues || input.columns.some((c) => c.compactWidth !== undefined))
    return planCompactList(input);
  const { row, gap, left, edit, columns } = input;
  const plan: ListPlanOut = {
    hideAfter: false,
    marksOnly: false,
    hideNames: false,
    hideOptions: false,
    hidePeople: false,
    hideRelations: false,
    hideDates: false,
    hideMarks: false,
    hideLabels: false,
    labelsRoom: 0,
    relation: new Map(),
    titleFloor: 0,
  };
  columns.forEach((c, i) => {
    if (c.kind === 'relation') plan.relation.set(i, c.width);
  });
  // The last steps take a date and a person even from the pinned run; the others leave the run alone.
  const shown = (c: PlanColumn): boolean =>
    !(
      (plan.hideDates && c.kind === 'date') ||
      (plan.hidePeople && c.kind === 'person') ||
      (c.pinned !== true &&
        ((plan.hideAfter && c.after === true) ||
          (plan.hideNames && c.kind === 'name') ||
          (plan.hideOptions && c.kind === 'option') ||
          (plan.hideRelations && c.kind === 'relation')))
    );
  const width = (c: PlanColumn, i: number): number =>
    c.kind === 'word' && plan.marksOnly
      ? MARK_WIDTH
      : c.kind === 'relation'
        ? plan.relation.get(i)!
        : c.width;
  const labelColumns = input.labels ? (input.labelColumns ?? 1) : 0;
  const labelMin = input.labelsMin ?? 0;
  const labelsShown = (): boolean => labelColumns > 0 && !plan.hideLabels;
  const taken = (): number =>
    columns.reduce(
      (sum, c, i) => (shown(c) ? sum + gap + width(c, i) : sum),
      left + (labelsShown() ? labelColumns * (gap + labelMin) : 0),
    );
  const marks = (): number => (plan.hideMarks ? 0 : input.marks);
  //                                                                                                                    
  // being typed is not an input here: a key never moves the values. «Edit» on hover takes the box's end.
  const structural = input.structural ?? 0;
  const want = (): number => Math.min(input.titleNeed + marks(), TITLE_FIT) + structural;
  // A width reclaimed by removing another kind of metadata cannot make labels expand. Their capacity is
  // measured against the same full set of columns at every width, then held at counter size until hidden.
  if (labelColumns) plan.labelsRoom = labelMin + Math.max(0, (row - taken() - want() - edit) / labelColumns);
  const short = (): boolean => want() > row - taken();
  //                                                                                                              
  // the assignee's room at 125 %, live pass 10.11); then, each whole, the words of the marks, names, options.
  const steps = ['hideAfter', 'marksOnly', 'hideNames', 'hideOptions'] as const;
  for (const step of steps) if (short()) plan[step] = true;
  // Stage 4: the title would keep less than `TITLE_MIN` beside «Edit» — the values go whole, one by one: the labels'
  // counter and the relations, the date, the person (Linear's pinned run goes last). The marks by the title go
  // before the date: a date says more than a count.
  const minimum = Math.min(input.titleNeed, TITLE_MIN) + structural;
  const starved = (): boolean => minimum + marks() + edit > row - taken();
  if (input.labels && starved()) plan.hideLabels = true;
  if (starved()) plan.hideRelations = true;
  for (const step of ['hideDates', 'hidePeople'] as const) if (starved()) plan[step] = true;
  // Only the row's fixed leading controls can displace a structural mark. Do not test against a
  // moving optional-column allocation: dropping a date must never make comments reappear.
  plan.hideMarks = input.marks > 0 && row - left - edit < minimum + input.marks;
  if (plan.hideLabels) plan.labelsRoom = 0;
  plan.titleFloor = Math.max(0, Math.min(want(), row - taken() - edit));
  return plan;
}

/** Desktop metadata gives way in its current panel, never according to the application's window width. */
function planCompactList(input: ListPlanInput): ListPlanOut {
  const { row, left, gap, edit, columns } = input;
  const plan: ListPlanOut = {
    compact: false,
    overflow: false,
    hideAfter: false,
    marksOnly: false,
    hideNames: false,
    hideOptions: false,
    hidePeople: false,
    hideRelations: false,
    hideDates: false,
    hideMarks: false,
    hideLabels: false,
    labelsRoom: 0,
    relation: new Map(),
    titleFloor: 0,
  };
  const labels = input.labels ? (input.labelColumns ?? 1) : 0;
  const labelMin = input.labelsMin ?? 0;
  const hiddenColumns = new Set<number>();
  const shown = (c: PlanColumn, i: number): boolean =>
    !(
      hiddenColumns.has(i) ||
      (plan.hideAfter && c.after) ||
      (plan.hideNames && c.kind === 'name' && !c.pinned) ||
      (plan.hideOptions && c.kind === 'option') ||
      (plan.hideRelations && c.kind === 'relation') ||
      (plan.hideDates && c.kind === 'date') ||
      (plan.hidePeople && c.kind === 'person')
    );
  const columnWidth = (c: PlanColumn): number => (plan.compact ? (c.compactWidth ?? c.width) : c.width);
  const spacing = (): number => (plan.compact ? Math.min(gap, 6) : gap);
  const leadingTaken = (): number => {
    const leading = columns.filter((c, i) => c.leading && shown(c, i));
    const inner = input.leadingGap ?? 4;
    return leading.length
      ? leading.reduce((sum, c) => sum + columnWidth(c), 0) + (leading.length - 1) * inner + spacing() - inner
      : 0;
  };
  const taken = (): number =>
    left +
    leadingTaken() +
    columns.reduce(
      (sum, c, i) =>
        sum +
        (!c.leading && shown(c, i)
          ? spacing() + columnWidth(c) + (plan.compact ? 0 : (c.fullInset ?? 0))
          : 0),
      0,
    ) +
    (labels && !plan.hideLabels ? labels * (spacing() + (plan.compact ? 24 : labelMin)) : 0) +
    (plan.overflow ? 24 + spacing() : 0);
  const structural = input.structural ?? 0;
  const want = Math.min(input.titleNeed + input.marks, TITLE_FIT) + structural;
  const minimum = Math.min(input.titleNeed, TITLE_MIN) + structural;
  if (taken() + want + edit > row) plan.compact = plan.marksOnly = true;
  const starved = (): boolean => taken() + minimum + input.marks + edit > row;
  // Compact everything first. Only a genuinely cramped panel starts moving values into the shared picker.
  for (const step of [
    'hideAfter',
    'hideNames',
    'hideOptions',
    'hideLabels',
    'hideRelations',
    'hideDates',
    'hidePeople',
  ] as const) {
    if (!starved()) break;
    const before = taken();
    plan[step] = true;
    if (taken() < before) plan.overflow = true;
  }
  plan.hideMarks = input.marks > 0 && taken() + minimum + input.marks + edit > row;
  if (plan.hideMarks) plan.overflow = true;
  const marks = plan.hideMarks ? 0 : input.marks;
  // A base may show arbitrarily many fixed marks/checkboxes, or a manually pinned name.
  // Type-wide stages cannot remove those: move individual trailing fields into the same picker.
  for (let i = columns.length - 1; i >= 0 && taken() + minimum + marks + edit > row; i--) {
    if (!shown(columns[i]!, i)) continue;
    hiddenColumns.add(i);
    plan.overflow = true;
  }
  plan.hiddenColumns = [...hiddenColumns];
  if (labels && !plan.hideLabels)
    plan.labelsRoom = plan.compact ? 24 : labelMin + Math.max(0, (row - taken() - want - edit) / labels);
  columns.forEach((c, i) => {
    if (c.kind === 'relation') plan.relation.set(i, columnWidth(c));
  });
  plan.titleFloor = Math.max(0, Math.min(minimum + marks, row - taken() - edit));
  if (!plan.compact) plan.titleFloor = Math.max(0, Math.min(want, row - taken() - edit));
  return plan;
}

/** The leading prefix of full-width empty actions that fits beside the existing visible tracks. */
export function fitEmptyActions(widths: readonly number[], gap: number, room: number): number {
  let shown = 0;
  for (const width of widths) {
    room -= width + gap;
    if (room < 0) break;
    shown++;
  }
  return shown;
}

/*                                                                         */
export interface PinColumn {
  prop: string;
  /** Its values have one form — a date, a person, a number, a mark, a stamp: they read as a column. */
  even: boolean;
  /** Empty in every row of the view: it takes no room, and «Auto» passes over it (live pass 10.11). */
  blank?: boolean;
}

/* 
                                                                                                                   
                                                                                                                      
                                                                                                                    
                                                                         
 */
export function evenColumns(columns: readonly PinColumn[], pin: string | false | null): Set<string> {
  if (pin === false) return new Set();
  const at = pin === null ? -1 : columns.findIndex((c) => c.prop === pin);
  if (at >= 0)
    return new Set(
      columns
        .slice(at)
        .filter((c) => !c.blank)
        .map((c) => c.prop),
    );
  // «Auto»: a column empty in every row neither ends the run nor stands in it — an empty «New property» at the
  // right end left the date and the person hugging, squeezed, beside 80 px of nothing (live pass 10.11). A value of
  //                                                                                                              
  // assignee left them hugging, in another place in every row and cut at 125 % (second live pass 10.11).
  let to = columns.length;
  while (to > 0 && !(columns[to - 1]!.even && !columns[to - 1]!.blank)) to--;
  if (to === 0) return new Set();
  let from = to;
  while (from > 0 && (columns[from - 1]!.even || columns[from - 1]!.blank)) from--;
  return new Set(
    columns
      .slice(from)
      .filter((c) => !c.blank)
      .map((c) => c.prop),
  );
}

/** The property «Auto» pins: the leftmost of the even run, `null` when there is none. */
export function autoPin(columns: readonly PinColumn[]): string | null {
  const even = evenColumns(columns, null);
  return columns.find((c) => even.has(c.prop))?.prop ?? null;
}

/** Types shown by a list row's title, not in a column: files are a paperclip, a repeat a mark. */
const BY_TITLE_TYPES = ['files', 'repeat'];
/** Types shown as labels: they take what the title leaves, not a column. */
const LABEL_TYPES = ['multi', 'tags'];
/** Values of one form that read as a column: «Auto» pins the run of them at the right end. People too. */
const EVEN_TYPES = ['date', 'number', 'checkbox', 'status', 'priority', 'created', 'edited'];

/*                                                                                                          */
export function pinColumnsOf(
  after: readonly string[],
  schema: (prop: string) => { type: string; people?: boolean },
  blank: (prop: string) => boolean = () => false,
): PinColumn[] {
  const out: PinColumn[] = [];
  for (const prop of after) {
    const s = schema(prop);
    if (BY_TITLE_TYPES.includes(s.type)) continue;
    if (LABEL_TYPES.includes(s.type) && s.people !== true) continue;
    const column: PinColumn = { prop, even: EVEN_TYPES.includes(s.type) || s.people === true };
    if (blank(prop)) column.blank = true;
    out.push(column);
  }
  return out;
}
