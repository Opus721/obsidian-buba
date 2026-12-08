import type { TFile } from 'obsidian';
import { isMarkField, noteKey, type FieldSchema } from '../../../core/bases/fields.ts';
import { sameValue } from '../../../core/bases/mass-edit.ts';
import { PASTE_ROWS_MAX } from '../../../core/bases/paste.ts';
import { ID_KEY } from '../../../core/bases/row.ts';
import { STATUS_RECEIPT_KEY } from '../../../core/bases/row-format.ts';
import type { Cell, Rect } from '../../../core/bases/cell-nav.ts';
import type { Db } from './db.ts';

export interface PasteRows {
  readonly length: number;
  file(index: number): TFile | null;
}

/** The ordinary write only. Undo uses its own recorded values and can run after the view is closed. */
export type PasteGuard = (
  props: readonly string[],
  actual: Readonly<Record<string, unknown>>,
  // A status may advance a date that this very paste has just written.
  written?: Readonly<Record<string, unknown>>,
) => boolean;

/** Capture the possible destinations before clipboard access. A larger explicit fill also owns every selected row. */
export function pasteTarget(
  db: Db,
  rows: PasteRows,
  props: readonly string[],
  start: Cell,
  fill: Rect | null,
  shown?: (path: string, prop?: string) => boolean,
) {
  const fields = new Map<string, FieldSchema>();
  for (const prop of props.slice(start.col)) {
    const field = db.schema(prop);
    fields.set(prop, structuredClone(field));
    if (field.end) fields.set(`note.${field.end}`, structuredClone(db.schema(`note.${field.end}`)));
  }
  const visible = new Set(props.slice(start.col));
  // Completing a repeating status may also write its due date, even when that date is hidden.
  if ([...fields.values()].some((field) => field.type === 'status')) {
    for (const field of db.store.fields(db.baseId))
      if (field.type === 'repeat' || field.type === 'date')
        fields.set(field.prop, structuredClone(db.schema(field.prop)));
  }
  const noteKeys = [ID_KEY, STATUS_RECEIPT_KEY, ...[...fields.keys()].map(noteKey).filter((k) => k !== null)];
  const mark = [...fields.values()].find(isMarkField);
  const last = Math.min(rows.length, Math.max(start.row + PASTE_ROWS_MAX, (fill?.bottom ?? -1) + 1));
  const targets = new Map<number, TFile>();
  const guards = new Map<TFile, PasteGuard>();
  for (let row = start.row; row < last; row++) {
    const file = rows.file(row);
    if (!file) continue;
    targets.set(row, file);
    if (guards.has(file)) continue;
    const path = file.path; // A Buba row's filename is its id. Another TFile at the same path is a replacement.
    const fm = db.frontmatter(file);
    const before = structuredClone(
      Object.fromEntries(noteKeys.filter((k) => Object.hasOwn(fm, k)).map((k) => [k, fm[k]])),
    );
    const oldMark = mark && db.raw(file, mark.prop);
    guards.set(file, (keys, actual, written) => {
      if (
        file.path !== path ||
        db.app.vault.getFileByPath(path) !== file ||
        !sameValue(actual[ID_KEY], before[ID_KEY])
      )
        return false;
      if (shown && !shown(path)) return false;
      return keys.every((prop) => {
        const field = fields.get(prop);
        if (visible.has(prop) && shown && !shown(path, prop)) return false;
        if (!field || !sameValue(field, db.schema(prop))) return false;
        if (isMarkField(field)) return sameValue(oldMark, db.raw(file, prop));
        if (field.type === 'status' && !sameValue(actual[STATUS_RECEIPT_KEY], before[STATUS_RECEIPT_KEY]))
          return false;
        const key = noteKey(prop);
        return (
          key !== null &&
          sameValue(written && Object.hasOwn(written, key) ? written[key] : before[key], actual[key])
        );
      });
    });
  }
  return { targets, guards, fields };
}
