/** Supported read ceiling. A row gains marker3 only with its actual protected mutation, never at startup. */
export const ROWS_FORMAT = 4;

export const ROW_FORMAT_KEY = 'buba-row-format';
export const STATUS_RECEIPT_KEY = 'buba-status-receipt';

export type RowFormat = number | 'unreadable' | null;

export function rowFormat(fm: unknown): RowFormat {
  if (!fm || typeof fm !== 'object' || !Object.hasOwn(fm, ROW_FORMAT_KEY)) return null;
  const value = (fm as Record<string, unknown>)[ROW_FORMAT_KEY];
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 'unreadable';
}

export const unsupportedRowFormat = (format: RowFormat): boolean =>
  format === 'unreadable' || (format !== null && format > ROWS_FORMAT);
