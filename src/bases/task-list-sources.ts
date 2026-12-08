import { Keymap, type TFile } from 'obsidian';
import { TITLE_PROP, type FieldSchema } from '../core/bases/fields.ts';
import type { TaskViewCatalog } from '../core/bases/task-views.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { Db } from '../platform/bases/ui/db.ts';
import { isIconValue, renderIcon } from '../platform/bases/ui/icon.ts';
import type { ListSources } from '../platform/bases/ui/rows-layout.ts';
import { onMiddleClick } from '../platform/middle-click.ts';
import { renderRelationChip } from '../platform/ui/chip.ts';

const BASE = 'file.bubaSourceBase';

/** Each row uses an ordinary Db bound to its own source. Only the read-only source label is computed here. */
export class TaskListSources implements ListSources {
  readonly sourceProp = BASE;
  #active = true;
  readonly #schemas = new Map<string, FieldSchema>();
  readonly #bases = new Map<
    string,
    {
      db: Db;
      properties: Map<string, string>;
      columns: Map<string, string>;
    }
  >();
  readonly #baseOf: (path: string) => string | null;

  constructor(
    catalog: TaskViewCatalog,
    sources: ReadonlyMap<string, Db>,
    columns: readonly string[],
    baseOf: (path: string) => string | null,
  ) {
    this.#baseOf = baseOf;
    const sourceLabel = catalog.fields.find((field) => field.key === 'base')?.label ?? t('viewSectionBase');
    this.#schemas.set(TITLE_PROP, { prop: TITLE_PROP, id: '', type: 'title' });
    // Its column fits like a relation. Its underlying file property remains computed and read-only.
    this.#schemas.set('base', { prop: BASE, id: '', type: 'relation' });
    for (const [id, source] of sources) {
      const properties = new Map([
        [TITLE_PROP, TITLE_PROP],
        ['base', BASE],
      ]);
      for (const key of columns) {
        const field = catalog.resolve(id, key);
        if (!field) continue;
        properties.set(key, field.prop);
        if (!this.#schemas.has(key)) this.#schemas.set(key, field);
      }
      const db = new Db(
        source.app,
        source.store,
        id,
        {
          ...source.view,
          gone: () => !this.#active || !!source.view.gone?.(),
          displayName: (prop) => (prop === BASE ? sourceLabel : source.view.displayName(prop)),
          computed: (file, prop) => (prop === BASE ? source.baseName() : source.view.computed(file, prop)),
        },
        source.openRow,
      );
      this.#bases.set(id, { db, properties, columns: new Map([...properties].map(([k, p]) => [p, k])) });
    }
  }

  dispose(): void {
    this.#active = false;
  }

  #source(file: TFile) {
    const id = this.#baseOf(file.path);
    const source = id && this.#bases.get(id);
    if (!source) throw new Error('Task row is no longer in a source base');
    return source;
  }

  db(file: TFile): Db {
    return this.#source(file).db;
  }
  renderSource(el: HTMLElement, file: TFile): void {
    const db = this.db(file);
    const target = db.store.baseFile(db.baseId);
    const name = db.baseName();
    const icon = db.baseIcon();
    const box = el.createDiv({ cls: 'buba-base-pills' });
    const chip = renderRelationChip(box, {
      cls: isIconValue(icon) ? undefined : 'buba-source-text-only',
      label: name,
      icon: isIconValue(icon) ? (slot) => renderIcon(slot, icon) : undefined,
      attr: target
        ? { role: 'link', tabindex: '0', title: target.path, 'aria-label': `${name} — ${target.path}` }
        : { 'aria-disabled': 'true' },
    });
    const open = (event: MouseEvent | KeyboardEvent, middle = false) => {
      event.preventDefault();
      event.stopPropagation();
      if (
        !target ||
        !this.#active ||
        db.app.vault.getFileByPath(file.path) !== file ||
        this.#baseOf(file.path) !== db.baseId ||
        db.store.baseFile(db.baseId) !== target
      )
        return;
      void db.app.workspace.getLeaf(middle ? 'tab' : Keymap.isModEvent(event)).openFile(target);
    };
    chip.addEventListener('click', (event) => open(event));
    onMiddleClick(
      chip,
      () => true,
      (_, event) => open(event, true),
    );
    chip.addEventListener('keydown', (event) => {
      if (!event.isComposing && event.key === 'Enter') open(event);
    });
  }
  schema(column: string): FieldSchema {
    return this.#schemas.get(column) ?? { prop: column, type: 'text', id: '' };
  }
  prop(file: TFile, column: string): string | null {
    return this.#source(file).properties.get(column) ?? null;
  }
  column(file: TFile, prop: string): string {
    return this.#source(file).columns.get(prop) ?? prop;
  }
}
