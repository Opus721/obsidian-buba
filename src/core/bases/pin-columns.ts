//                                                                                                                
// right; at most 4 in a column; as many columns as fit the plate (a column at least 250 wide, 160 without labels,
// 24 between columns; the plate's padding 12); more properties than 4 × columns — the columns grow taller evenly, no
// new band under them. The same numbers stand as the roles `--buba-pin-*` in src/platform/ui/tokens.css. No `obsidian`
// import.

/** Properties in a column before the next one begins. */
export const PIN_PER_COLUMN = 4;
export const PIN_COLUMN = 250;
export const PIN_COLUMN_BARE = 160;
export const PIN_COLUMN_GAP = 24;
export const PIN_PAD = 12;
/** The widest a label is; longer — cut with «…», whole in the tooltip. */
export const PIN_LABEL_MAX = 120;

export interface PinColumns {
  /** Columns that hold properties. */
  columns: number;
  /** Columns that fit the plate: the plate is split into this many equal parts, the used ones fill from the left. */
  fit: number;
  /** Rows of each column (the last may hold fewer). */
  rows: number;
}

/** How `n` pinned properties stand on a plate `plate` px wide; `labels` — labels to the left of the values. */
export function pinColumns(n: number, plate: number, labels = true): PinColumns {
  if (n <= 0) return { columns: 0, fit: 0, rows: 0 };
  const least = labels ? PIN_COLUMN : PIN_COLUMN_BARE;
  const inner = Math.max(0, plate - 2 * PIN_PAD);
  const fit = Math.max(1, Math.floor((inner + PIN_COLUMN_GAP) / (least + PIN_COLUMN_GAP)));
  const wanted = Math.ceil(n / PIN_PER_COLUMN);
  const across = Math.min(fit, wanted);
  const rows = Math.max(Math.min(n, PIN_PER_COLUMN), Math.ceil(n / across));
  return { columns: Math.ceil(n / rows), fit, rows };
}

/** How many properties stand in each column, left to right. */
export function columnSizes(n: number, at: PinColumns): number[] {
  const out: number[] = [];
  for (let left = n; left > 0; left -= at.rows) out.push(Math.min(at.rows, left));
  return out;
}

/** The one label width of a plate: the longest label, at most `PIN_LABEL_MAX`. */
export function labelWidth(widths: readonly number[]): number {
  return Math.min(PIN_LABEL_MAX, Math.ceil(Math.max(0, ...widths)));
}
