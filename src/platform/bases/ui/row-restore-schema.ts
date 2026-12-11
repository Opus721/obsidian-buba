import type { App, TFile } from 'obsidian';
import { fieldLabel, noteKey, parseField, type FieldSchema } from '../../../core/bases/fields.ts';
import { isDateText } from '../../../core/bases/dates.ts';
import { convertedValue, sameValue } from '../../../core/bases/mass-edit.ts';
import { peopleOptions } from '../../../core/bases/people.ts';
import { fieldPath } from '../../../core/bases/paths.ts';
import { isEmpty } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { rowProperties } from '../row-receipt-restore.ts';
import type { BasesStore } from '../store.ts';
import type { SetAside } from './row-delete.ts';

const sources = new WeakMap<SetAside, { store: BasesStore; fields: readonly FieldSchema[] }>();
const marker = 'buba-restore-conflict.txt';
const markText = 'Buba: retain this row and its files for recovery after a schema conflict.\n';
export class RestoreFieldConflict extends Error {}

/** The undo descriptor keeps its original wire shape. Only this session needs the pre-deletion types. */
export function rememberRowSchema(aside: SetAside, store: BasesStore): SetAside {
  sources.set(aside, { store, fields: store.fields(aside.baseId) });
  return aside;
}

export const restoreConflictPath = (dir: string): string => `${dir}/${marker}`;

async function hold(app: App, note: TFile, aside: SetAside, field: FieldSchema | string): Promise<never> {
  const markerPath = restoreConflictPath(note.path.slice(0, note.path.lastIndexOf('/')));
  if (!app.vault.getAbstractFileByPath(markerPath)) await app.vault.create(markerPath, markText);
  throw new RestoreFieldConflict(
    t('rowRestoreFieldConflict', {
      row: aside.rowId,
      field: typeof field === 'string' ? field : fieldLabel(field),
      path: note.path,
    }),
  );
}

export async function clearRestoreConflict(app: App, dir: string): Promise<void> {
  const file = app.vault.getFileByPath(restoreConflictPath(dir));
  if (file && (await app.vault.read(file)) === markText) await app.fileManager.trashFile(file);
}

function fits(field: FieldSchema, value: unknown): boolean {
  switch (field.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'checkbox':
      return typeof value === 'boolean';
    case 'date':
      return typeof value === 'string' && isDateText(value);
    case 'tags':
      return Array.isArray(value) && value.every((tag) => typeof tag === 'string');
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return typeof value === 'string';
    case 'select':
    case 'status':
      return !!field.options?.some((o) => o.name === value);
    case 'multi':
      return Array.isArray(value) && value.every((item) => field.options?.some((o) => o.name === item));
    default:
      return false;
  }
}

/** A native type edit on another device may have missed the set-aside row entirely. Check its current file. */
export async function prepareRowRestore(app: App, aside: SetAside, note: TFile): Promise<void> {
  const source = sources.get(aside);
  if (!source?.fields.length) return;
  const noteTime = note.stat.mtime;
  const fm = rowProperties(await app.vault.read(note));
  if (!fm) return hold(app, note, aside, 'YAML');
  const patch: Record<string, unknown> = {};
  const expected: Record<string, unknown> = {};
  const files: { file: TFile; mtime: number; schema: FieldSchema }[] = [];
  for (const old of source.fields) {
    const key = noteKey(old.prop);
    if (!key || isEmpty(fm[key])) continue;
    const path = fieldPath(aside.baseId, old.id, aside.root);
    const file = app.vault.getFileByPath(path);
    let current: FieldSchema | null | undefined;
    if (file) {
      files.push({ file, mtime: file.stat.mtime, schema: old });
      try {
        current = parseField(JSON.parse(await app.vault.read(file)));
      } catch {
        current = null;
      }
    } else current = old.fixed ? source.store.fieldById(aside.baseId, old.id) : null;
    if (!current || current.id !== old.id || current.prop !== old.prop) return hold(app, note, aside, old);
    if (current.type === old.type && current.rawType === old.rawType) continue;
    if (current.rawType || old.rawType || Object.hasOwn(current, 'unreadVersion'))
      return hold(app, note, aside, current);
    // People options live in the vault directory, not in the field file.
    if (current.people && source.store.people)
      current = { ...current, options: peopleOptions(source.store.people.list(true)) };
    const raw = fm[key];
    expected[key] = raw;
    if (fits(current, raw)) continue;
    const next = convertedValue(raw, old.type, current.type);
    // A list of several values does not have an unambiguous scalar representation.
    if (next === undefined || !fits(current, next) || (Array.isArray(raw) && raw.length > 1))
      return hold(app, note, aside, current);
    patch[key] = next;
  }
  const unchanged = () =>
    files.every(
      ({ file, mtime }) => file.stat.mtime === mtime && app.vault.getFileByPath(file.path) === file,
    );
  const stale = files.find(
    ({ file, mtime }) => file.stat.mtime !== mtime || app.vault.getFileByPath(file.path) !== file,
  );
  if (stale) return hold(app, note, aside, stale.schema);
  if (note.stat.mtime !== noteTime) return hold(app, note, aside, Object.keys(expected).join(', ') || 'YAML');
  if (!Object.keys(patch).length) return;
  try {
    await source.store.writeMany(note, patch, {
      stamp: false,
      history: false,
      guard: (now) => unchanged() && Object.entries(expected).every(([key, raw]) => sameValue(now[key], raw)),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'WriteRefused')
      return hold(app, note, aside, Object.keys(patch).join(', '));
    throw error;
  }
}
