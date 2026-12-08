// «Rows from CSV» of the view's menu, as Notion's «Merge with CSV»: the system's file chooser, then rows made in the
// base from the table (core/bases/csv-import.ts) as one step — Ctrl+Z or «Undo» in the notice takes them all back.
import { Notice, type TFile } from 'obsidian';
import {
  CSV_ROWS_MAX,
  csvPlan,
  csvText,
  parseCsv,
  type ImportField,
  type ImportLink,
} from '../../../core/bases/csv-import.ts';
import { isStampType, nextColor, noteKey, TITLE_PROP } from '../../../core/bases/fields.ts';
import { canAddOption } from '../../../core/bases/limits.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { pickFiles } from '../../files/pick.ts';
import type { Db } from './db.ts';
import { asStep, historyOf, takeBack } from './history.ts';
import { progressNotice } from './progress.ts';
import { errorText } from './refused.ts';
import { undoNotice } from './status-cell.ts';

/** What the file chooser offers: the CSV and TSV that Excel, Google Sheets and Numbers save. */
const ACCEPT = '.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain';

/** Opens the system's file chooser and makes the rows of the chosen table; the views show them as notes appear. */
export function importCsv(db: Db, win: Window): void {
  if (db.rowRefused()) return;
  pickFiles(
    win,
    ACCEPT,
    ([file]) => {
      if (!file) return;
      fromFile(db, file).catch((error: unknown) => {
        console.error('Buba: CSV not imported', error);
        new Notice(t('csvFailed', { error: errorText(error) }));
      });
    },
    { multiple: false },
  );
}

/** Makes the rows of `file` in the base as one step (exported for the tests of review 11). */
export async function fromFile(db: Db, file: File): Promise<void> {
  const table = parseCsv(csvText(new Uint8Array(await file.arrayBuffer())));
  if (table.length < 2) {
    new Notice(t('csvEmpty', { name: file.name }));
    return;
  }
  //                                                                                             
  if (table.length - 1 > CSV_ROWS_MAX) {
    new Notice(t('csvTooBig', { count: table.length - 1, max: CSV_ROWS_MAX, name: file.name }), 0);
    return;
  }
  if (db.rowRefused()) return;
  const fields = importFields(db);
  const titleName = db.displayName(TITLE_PROP);
  const link = relationLinks(db);
  let plan = csvPlan(table, fields, titleName, link, undefined, db.structureLocked());
  if ((plan.newFields.length || plan.newOptions.size) && db.structureRefused()) return;
  // A column with no field of its name becomes a text field, then the table is read again with it.
  if (plan.newFields.length) {
    for (const name of plan.newFields) {
      const prop = db.createProp(name, true);
      if (!prop) break;
      fields.push({ key: noteKey(prop)!, name, type: 'text' });
    }
    plan = csvPlan(table, fields, titleName, link);
  }
  // A key no field has (the field limit was reached) is not written into the notes.
  const keys = new Set(fields.map((f) => f.key));
  for (const [key, names] of plan.newOptions) {
    const prop = `note.${key}`;
    const field = db.schema(prop);
    // A new name in a people field becomes a person of the vault: the field's own options are not its list (D-4).
    if (field.people) {
      await db.store.people?.ensure(names.map((name) => ({ name })));
      continue;
    }
    const options = [...(field.options ?? [])];
    for (const name of names) {
      if (!canAddOption(options.length)) break;
      options.push({ name, color: nextColor(options, name) });
    }
    db.saveSchema(prop, { ...field, options });
  }
  const progress = progressNotice((done, total) => t('csvProgress', { done, total, name: file.name }));
  let done = 0;
  const changes = await asStep(async (step) => {
    try {
      for (const row of plan.rows) {
        const values = Object.fromEntries(Object.entries(row.values).filter(([k]) => keys.has(k)));
        const made = await db.createRow(row.title, values);
        step.record({ kind: 'create', app: db.app, store: db.store, file: made });
        progress.step(++done, plan.rows.length);
      }
    } finally {
      progress.close();
    }
  }, historyOf(db.store));
  const text = t('csvImported', { count: plan.rows.length, name: file.name });
  const left = plan.skipped ? ` ${t('csvSkipped', { count: plan.skipped })}` : '';
  const ranges = plan.skippedDateRanges
    ? ` ${t('csvSkippedDateRanges', { count: plan.skippedDateRanges })}`
    : '';
  const out = plan.ignored.length
    ? ` ${t('csvColumnsLeft', { names: plan.ignored.map((n) => `«${n}»`).join(', ') })}`
    : '';
  undoNotice(text + left + ranges + out, () => takeBack(changes));
}

/** The fields of the base as the import matches columns to them; computed ones take no column. */
function importFields(db: Db): ImportField[] {
  return db
    .knownProps()
    .filter((p) => p !== TITLE_PROP)
    .map((p) => {
      const s = db.schema(p);
      const key = noteKey(p);
      return {
        key: key ?? p,
        name: db.displayName(p),
        type: s.type,
        options: s.options,
        format: s.format,
        limit: s.limit,
        // «Created», «Last edited» (G22) are set by the module: a column of a table never writes them.
        computed: key === null || !!s.reverseOf || isStampType(s.type),
        people: s.people,
      };
    });
}

/** The link to the row of a relation's base that a cell names by its title; a base's titles are read once. */
export function relationLinks(db: Db): ImportLink {
  const byBase = new Map<string, Map<string, { file: TFile; ambiguous: boolean }>>();
  return (key, title, requireUnique) => {
    const target = db.schema(`note.${key}`).target;
    if (!target) return null;
    let rows = byBase.get(target);
    if (!rows) {
      rows = new Map();
      for (const f of db.rowsOf(target)) {
        const name = db.store.title(f).trim().toLocaleLowerCase();
        if (!name) continue;
        const entry = rows.get(name);
        if (entry) entry.ambiguous = true;
        else rows.set(name, { file: f, ambiguous: false });
      }
      byBase.set(target, rows);
    }
    const row = rows.get(title.trim().toLocaleLowerCase());
    return row && !(requireUnique && row.ambiguous) ? db.rowLink(row.file) : null;
  };
}
