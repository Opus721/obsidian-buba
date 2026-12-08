//                                                                               
import { noteKey, type FieldSchema } from './fields.ts';
import {
  ROWS_FORMAT,
  ROW_FORMAT_KEY,
  STATUS_RECEIPT_KEY,
  rowFormat,
  unsupportedRowFormat,
} from './row-format.ts';
import { readGitHubRowReceipt, type GitHubStatusReceipt } from '../link/github-proof.ts';
import { SERVICE_KEYS, type Frontmatter } from './row.ts';

/** The caller must not repair or downgrade an unknown source to make a human write possible. */
export class StatusReceiptWriteRefused extends Error {
  constructor() {
    super('Status provenance or row format is not known for this mutation');
    this.name = 'StatusReceiptWriteRefused';
  }
}

function checkedFormat(fm: Frontmatter): number {
  const format = rowFormat(fm);
  if (unsupportedRowFormat(format)) throw new StatusReceiptWriteRefused();
  return typeof format === 'number' ? format : 0;
}

function statusKey(fields: readonly FieldSchema[], field: string | undefined): string | null {
  const schema = fields.find(
    (candidate) => candidate.id === field && candidate.type === 'status' && !candidate.archived,
  );
  const key = schema ? noteKey(schema.prop) : null;
  return key && !SERVICE_KEYS.has(key) ? key : null;
}

function checkedReceipt(fm: Frontmatter, fields: readonly FieldSchema[]): GitHubStatusReceipt | null {
  if (!Object.hasOwn(fm, STATUS_RECEIPT_KEY)) return null;
  const read = readGitHubRowReceipt(fm[STATUS_RECEIPT_KEY]);
  if ((read.kind !== 'legacy' && read.kind !== 'writer') || !statusKey(fields, read.receipt.field))
    throw new StatusReceiptWriteRefused();
  return read.receipt;
}

const value = (fm: Frontmatter, key: string) => JSON.stringify(fm[key] ?? null);
function replace(fm: Frontmatter, next: Frontmatter): void {
  // Preserve deliberate key placement by the native mutation, such as a new title below the creation keys.
  for (const key of Object.keys(fm)) delete fm[key];
  Object.defineProperties(fm, Object.getOwnPropertyDescriptors(next));
}

/** Runs within the actual frontmatter mutation. No-op/other-field writes keep the receipt unchanged.
 * Returns whether an existing receipt was invalidated; the four-argument caller contract stays unchanged. */
export function nonGithubStatusEdit(
  fm: Frontmatter,
  fields: readonly FieldSchema[],
  roleStatus: string | undefined,
  edit: (fm: Frontmatter) => void,
): boolean {
  const beforeFormat = checkedFormat(fm);
  const hadReceipt = Object.hasOwn(fm, STATUS_RECEIPT_KEY);
  const receipt = checkedReceipt(fm, fields);
  const declared = fields.find((candidate) => candidate.id === (receipt?.field ?? roleStatus));
  const key = declared ? noteKey(declared.prop) : null;
  const before = key ? value(fm, key) : null;
  const next = { ...fm };
  const claim = hadReceipt ? structuredClone(fm[STATUS_RECEIPT_KEY]) : undefined;
  if (hadReceipt) next[STATUS_RECEIPT_KEY] = structuredClone(claim);
  edit(next);
  const afterFormat = checkedFormat(next);
  if (beforeFormat > afterFormat) next[ROW_FORMAT_KEY] = beforeFormat;
  const changed = !!key && value(next, key) !== before;
  if (changed && hadReceipt) {
    if (!receipt || !statusKey(fields, receipt.field) || ROWS_FORMAT < 3)
      throw new StatusReceiptWriteRefused();
    delete next[STATUS_RECEIPT_KEY];
    next[ROW_FORMAT_KEY] = Math.max(beforeFormat, afterFormat, 3);
  } else if (hadReceipt) next[STATUS_RECEIPT_KEY] = claim;
  else delete next[STATUS_RECEIPT_KEY];
  replace(fm, next);
  return changed && hadReceipt;
}

/** Rollback restores values, never an old claim of GitHub authorship. `before` is the actual current row. */
export function nonGithubRestore(
  before: Frontmatter,
  target: Frontmatter,
  fields: readonly FieldSchema[],
  roleStatus: string | undefined,
  identityChanged = false,
): Frontmatter {
  const beforeFormat = checkedFormat(before);
  const targetFormat = checkedFormat(target);
  const hadReceipt = Object.hasOwn(before, STATUS_RECEIPT_KEY);
  const savedReceipt = Object.hasOwn(target, STATUS_RECEIPT_KEY);
  const currentReceipt = checkedReceipt(before, fields);
  const targetReceipt = checkedReceipt(target, fields);
  const receipt = currentReceipt ?? targetReceipt;
  const key = statusKey(fields, receipt?.field ?? roleStatus);
  const changed = identityChanged || (!!key && value(before, key) !== value(target, key));
  const next = { ...target };
  if (hadReceipt) next[STATUS_RECEIPT_KEY] = before[STATUS_RECEIPT_KEY];
  else delete next[STATUS_RECEIPT_KEY];
  const format = Math.max(beforeFormat, targetFormat);
  if (format) next[ROW_FORMAT_KEY] = format;
  if (changed && (hadReceipt || savedReceipt || format >= 3)) {
    if (ROWS_FORMAT < 3) throw new StatusReceiptWriteRefused();
    delete next[STATUS_RECEIPT_KEY];
    next[ROW_FORMAT_KEY] = Math.max(format, 3);
  }
  return next;
}
