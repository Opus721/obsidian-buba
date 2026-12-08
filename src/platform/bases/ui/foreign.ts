// A base seen without a view open: a row page opened from a link, as a full page, at the side, or a row of another
// base opened through a relation. Field descriptions come from that base's schema files, labels and order from its
// first view in its `.base` file; the settings of that view are not changed from here, only values of the rows.
import { type App, type TFile } from 'obsidian';
import { TITLE_PROP } from '../../../core/bases/fields.ts';
import type { BasesStore } from '../store.ts';
import { readBaseOutline, renamePropInFiles, type BaseOutline } from '../yaml.ts';
import { Db, type ViewAccess } from './db.ts';
import { renameInRules } from './rules.ts';

/** Schema and row operations for this base, independent of every live view configuration. */
export function standaloneDb(
  app: App,
  store: BasesStore,
  baseId: string,
  openRow: (file: TFile) => void,
  outline: BaseOutline = { order: [], labels: {} },
  gone?: () => boolean,
): Db {
  const view: ViewAccess = {
    gone,
    displayName: (prop) => outline.labels[prop] ?? '',
    // Only the copy read at open follows (a deleted property leaves an open page at once, C8); the file is
    // written by whoever changes it.
    setDisplayName: (prop, name) => {
      if (name === null) delete outline.labels[prop];
    },
    getOrder: () => outline.order,
    setOrder: (order) => {
      outline.order = [...order];
    },
    declaredProps: () => Object.keys(outline.labels),
    computed: () => '',
    // Values of its rows are, and conditional color rules compare with values: they follow a renamed option.
    renameInRules: (edit) => renameInRules(app, store.baseFile(baseId), edit),
    renamePropInFile: (from, to) =>
      renamePropInFiles(app, baseId, from, to, store.baseFile(baseId), store.root),
  };
  return new Db(app, store, baseId, view, openRow);
}

/** A `Db` of base `baseId` and the user properties of its rows in the order of its first view. */
export async function baseDb(
  app: App,
  store: BasesStore,
  baseId: string,
  openRow: (file: TFile) => void,
): Promise<{ db: Db; props: () => string[] }> {
  const outline = await readBaseOutline(app, store.baseFile(baseId));
  const db = standaloneDb(app, store, baseId, openRow, outline);
  return { db, props: () => basePageProps(db) };
}

/** All note properties in the source base's display order for an independently opened row page. */
export function basePageProps(db: Db): string[] {
  const known = db.knownProps().filter((p) => p.startsWith('note.') && p !== TITLE_PROP);
  const first = db.view.getOrder().filter((p) => known.includes(p));
  return [...first, ...known.filter((p) => !first.includes(p))];
}
