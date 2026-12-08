// A rollback owns values, not historical GitHub authorship. Resolve the status source from actual vault files,
// then use it synchronously inside the row's native mutation; metadata changes during an await refuse the row.
import {
  parseYaml,
  stringifyYaml,
  TFile,
  TFolder,
  type App,
  type EventRef,
  type TAbstractFile,
} from 'obsidian';
import { parseBase, newerBaseVersion } from '../../core/bases/base.ts';
import { parseField, newerField, noteKey, type FieldSchema } from '../../core/bases/fields.ts';
import { basePaths, locateAny } from '../../core/bases/paths.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import { sameValue } from '../../core/bases/backup.ts';
import { rowFormat, ROW_FORMAT_KEY, STATUS_RECEIPT_KEY } from '../../core/bases/row-format.ts';
import { nonGithubRestore, StatusReceiptWriteRefused } from '../../core/bases/status-receipt-write.ts';
import { readGitHubRowReceipt, type GitHubStatusReceipt } from '../../core/link/github-proof.ts';
import { SERVICE_KEYS, type Frontmatter } from '../../core/bases/row.ts';
import { isEmpty } from '../../core/bases/values.ts';
import type { BasesStore } from './store.ts';

const localReceipt = (value: unknown): GitHubStatusReceipt | null => {
  const parsed = readGitHubRowReceipt(value);
  return parsed.kind === 'legacy' || parsed.kind === 'writer' ? parsed.receipt : null;
};

/** A recovery return must never replace a different file that took the old path. */
export async function returnMovedRow(app: App, file: TFile, path: string): Promise<boolean> {
  if (app.vault.getFileByPath(file.path) !== file || app.vault.getAbstractFileByPath(path)) return false;
  try {
    await app.vault.rename(file, path);
    return true;
  } catch (error) {
    if (app.vault.getAbstractFileByPath(path)) return false;
    throw error;
  }
}

/** A human edit cannot own a receipt for the field it just changed, even if one arrived before its await returned. */
export function receiptAfterHumanEdit(store: BasesStore, file: TFile, keys: readonly string[]): unknown {
  const receipt = store.frontmatter(file)[STATUS_RECEIPT_KEY];
  const parsed = localReceipt(receipt);
  if (!parsed) return undefined;
  const base = store.baseIdOf(file.path);
  const field = base ? store.fields(base).find((candidate) => candidate.id === parsed.field) : undefined;
  const key = field ? noteKey(field.prop) : null;
  return key && !keys.includes(key) ? structuredClone(receipt) : undefined;
}

/** Checked inside a native undo write; unrelated fields do not belong to this comparison. */
export function rowRevertGuard(
  store: BasesStore,
  file: TFile,
  expected: Readonly<Frontmatter>,
  receipt?: unknown,
): (actual: Readonly<Frontmatter>) => boolean {
  const claim = structuredClone(
    arguments.length >= 4 ? receipt : store.frontmatter(file)[STATUS_RECEIPT_KEY],
  );
  const base = store.baseIdOf(file.path);
  const fields = base ? store.fields(base) : [];
  const status = localReceipt(claim)?.field ?? (base ? store.base(base)?.role?.fields.status : undefined);
  const field = fields.find((candidate) => candidate.id === status && candidate.type === 'status');
  const key = field ? noteKey(field.prop) : null;
  const values = structuredClone(expected);
  return (actual) => {
    const actualField = localReceipt(actual[STATUS_RECEIPT_KEY])?.field;
    const actualSchema = fields.find(
      (candidate) => candidate.id === actualField && candidate.type === 'status',
    );
    const actualKey = actualSchema ? noteKey(actualSchema.prop) : null;
    const touchesStatus =
      (key && Object.hasOwn(values, key)) || (actualKey && Object.hasOwn(values, actualKey));
    return (
      // UI values represent a missing Files/multi value as []; the native writer removes every empty value.
      Object.keys(values).every((name) =>
        sameValue(isEmpty(actual[name]) ? null : actual[name], isEmpty(values[name]) ? null : values[name]),
      ) &&
      (!touchesStatus || sameValue(actual[STATUS_RECEIPT_KEY], claim))
    );
  };
}

export function rowProperties(text: string): Frontmatter | null {
  const source = text.replace(/^\uFEFF/, '');
  const note = splitNote(source);
  if (!note.front) return /^---[ \t]*(?:\r?\n|$)/.test(source) ? null : {};
  try {
    const raw: unknown = parseYaml(note.front.replace(/^---[^\n]*\n|\r?\n---[ \t]*(?:\r?\n|$)/g, '')) ?? {};
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Frontmatter) : null;
  } catch {
    return null;
  }
}

function protectedMetadata(fm: Frontmatter): boolean {
  const format = rowFormat(fm);
  return (
    Object.hasOwn(fm, STATUS_RECEIPT_KEY) ||
    format === 'unreadable' ||
    (typeof format === 'number' && format >= 3)
  );
}

export interface RowReceiptRestore {
  current(): boolean;
  close(): void;
  apply(before: Frontmatter, target: Frontmatter): Frontmatter;
  text(before: string | null, target: string): string;
}

export async function prepareRowReceiptRestore(
  app: App,
  path: string,
  before: string | null,
  target: string,
  from = path,
): Promise<RowReceiptRestore | null> {
  const at = locateAny(path);
  if (at?.kind !== 'row') return null;
  const was = before === null ? {} : rowProperties(before);
  const next = rowProperties(target);
  if (!was || !next) {
    if (
      [before ?? '', target].some(
        (text) => text.includes(ROW_FORMAT_KEY) || text.includes(STATUS_RECEIPT_KEY),
      )
    )
      throw new StatusReceiptWriteRefused();
    return null; // An ordinary opaque legacy text has no GitHub provenance to reinterpret.
  }
  const needsSource = protectedMetadata(was) || protectedMetadata(next);
  const origin = locateAny(from);
  const identityChanged =
    from !== path &&
    (origin?.kind !== 'row' ||
      origin.root !== at.root ||
      origin.baseId !== at.baseId ||
      origin.rowId !== at.rowId);
  const refs: EventRef[] = [];
  const snapshots: { path: string; file: TFile; mtime: number; size: number }[] = [];
  let changed = false;
  let fields: FieldSchema[] = [];
  let sourceFields: FieldSchema[] = [];
  let status: string | undefined;
  const paths = basePaths(at.baseId, at.root);
  const sourcePaths = origin?.kind === 'row' ? basePaths(origin.baseId, origin.root) : paths;
  const scopes = sourcePaths.dir === paths.dir ? [paths] : [paths, sourcePaths];
  const metadata = (p: string) =>
    scopes.some(
      (scope) =>
        p === scope.dir || p === scope.json || p === scope.schema || p.startsWith(`${scope.schema}/`),
    );
  const close = () => {
    for (const ref of refs.splice(0)) app.vault.offref(ref);
  };
  const schemas: { path: string; files: string[] }[] = [];
  const names = (schema: string) => {
    const dir = app.vault.getAbstractFileByPath(schema);
    return dir instanceof TFolder
      ? dir.children
          .filter((f): f is TFile => f instanceof TFile && f.extension === 'json')
          .map((f) => f.path)
          .sort()
      : [];
  };
  const current = () =>
    !changed &&
    (!needsSource ||
      (schemas.every((schema) => JSON.stringify(schema.files) === JSON.stringify(names(schema.path))) &&
        snapshots.every(
          (s) =>
            app.vault.getFileByPath(s.path) === s.file &&
            s.file.path === s.path &&
            s.file.stat.mtime === s.mtime &&
            s.file.stat.size === s.size,
        )));
  try {
    if (needsSource) {
      const touched = (file: TAbstractFile) => {
        if (metadata(file.path)) changed = true;
      };
      refs.push(
        app.vault.on('create', touched),
        app.vault.on('modify', touched),
        app.vault.on('delete', touched),
      );
      refs.push(
        app.vault.on('rename', (file, old) => {
          if (metadata(file.path) || metadata(old)) changed = true;
        }),
      );
      const read = async (p: string) => {
        const file = app.vault.getFileByPath(p);
        if (!file) throw new StatusReceiptWriteRefused();
        const snapshot = { path: p, file, mtime: file.stat.mtime, size: file.stat.size };
        const text = await app.vault.read(file);
        snapshots.push(snapshot);
        return JSON.parse(text) as unknown;
      };
      const validStatus = (field: FieldSchema) =>
        field.type === 'status' &&
        !field.archived &&
        !!noteKey(field.prop) &&
        !SERVICE_KEYS.has(noteKey(field.prop)!);
      const load = async (scope: typeof paths, id: string) => {
        const base = parseBase(await read(scope.json));
        if (!base || base.id !== id || newerBaseVersion(base)) throw new StatusReceiptWriteRefused();
        const schemaFiles = names(scope.schema);
        schemas.push({ path: scope.schema, files: schemaFiles });
        const loaded: FieldSchema[] = [];
        for (const p of schemaFiles) {
          const field = parseField(await read(p));
          if (!field || newerField(field) || field.rawType) throw new StatusReceiptWriteRefused();
          loaded.push({ ...field, id: p.slice(p.lastIndexOf('/') + 1, -'.json'.length) });
        }
        const role = base.role?.fields.status;
        if (role && !loaded.some((field) => field.id === role && validStatus(field)))
          throw new StatusReceiptWriteRefused();
        return { fields: loaded, status: role };
      };
      const destination = await load(paths, at.baseId);
      fields = destination.fields;
      status = destination.status;
      sourceFields =
        sourcePaths.dir === paths.dir ? fields : (await load(sourcePaths, origin!.baseId)).fields;
      for (const fm of [was, next])
        if (Object.hasOwn(fm, STATUS_RECEIPT_KEY)) {
          const receipt = localReceipt(fm[STATUS_RECEIPT_KEY]);
          const oldClaim =
            fm === was || (identityChanged && sameValue(fm[STATUS_RECEIPT_KEY], was[STATUS_RECEIPT_KEY]));
          const available = oldClaim ? sourceFields : fields;
          if (!receipt || !available.some((field) => field.id === receipt.field && validStatus(field)))
            throw new StatusReceiptWriteRefused();
        }
      if (!current()) throw new StatusReceiptWriteRefused();
    }
    const apply = (actual: Frontmatter, proposed: Frontmatter) => {
      if (!current()) throw new StatusReceiptWriteRefused();
      const receipt = localReceipt(actual[STATUS_RECEIPT_KEY]);
      const field = fields.find(
        (candidate) => candidate.type === 'status' && candidate.id === (receipt?.field ?? status),
      );
      const key = field ? noteKey(field.prop) : null;
      if (
        (identityChanged || (key && !sameValue(actual[key] ?? null, proposed[key] ?? null))) &&
        (!sameValue(actual[STATUS_RECEIPT_KEY], was[STATUS_RECEIPT_KEY]) ||
          !sameValue(actual[ROW_FORMAT_KEY], was[ROW_FORMAT_KEY]))
      )
        throw new StatusReceiptWriteRefused();
      return nonGithubRestore(
        actual,
        proposed,
        identityChanged ? [...sourceFields, ...fields] : fields,
        status,
        identityChanged,
      );
    };
    return {
      current,
      close,
      apply,
      text(actual, proposed) {
        const a = actual === null ? {} : rowProperties(actual),
          b = rowProperties(proposed);
        if (!a || !b) throw new StatusReceiptWriteRefused();
        const restored = apply(a, b);
        if (
          actual !== null &&
          sameValue(restored, a) &&
          splitNote(actual.replace(/^\uFEFF/, '')).body === splitNote(proposed.replace(/^\uFEFF/, '')).body
        )
          return actual;
        if (sameValue(restored, b)) return proposed;
        const source = proposed.replace(/^\uFEFF/, '');
        const note = splitNote(source);
        const nl = note.front.includes('\r\n') ? '\r\n' : '\n';
        const yaml = stringifyYaml(restored).replace(/\r?\n/g, nl);
        return `${proposed.startsWith('\uFEFF') ? '\uFEFF' : ''}---${nl}${yaml.endsWith(nl) ? yaml : yaml + nl}---${nl}${note.body}`;
      },
    };
  } catch (error) {
    close();
    throw error instanceof StatusReceiptWriteRefused ? error : new StatusReceiptWriteRefused();
  }
}
