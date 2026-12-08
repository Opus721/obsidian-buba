import type { App, TFile } from 'obsidian';
import { fieldLabel, newerField, noteKey, READ_ONLY_TYPES, type FieldSchema } from '../core/bases/fields.ts';
import { CREATED_BY_KEY, SERVICE_KEYS, type Frontmatter } from '../core/bases/row.ts';
import { parseLink } from '../core/bases/links.ts';
import { locateIn } from '../core/bases/paths.ts';
import { findPerson, sameName } from '../core/bases/people.ts';
import { asList } from '../core/bases/values.ts';
import { standaloneDb } from '../platform/bases/ui/foreign.ts';
import { initialRowTitle } from '../core/bases/row-creation.ts';
import { templateBody as readBody } from '../core/bases/row-templates.ts';
import { t } from '../core/i18n/dict/task-creation.ts';
import type { RowTemplate } from '../platform/bases/row-templates.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import type { BaseItem } from '../platform/bases/ui/base-picker.ts';
import type { TaskDraftContext } from '../platform/bases/ui/task-draft-host.ts';
import { historyOf } from '../platform/bases/ui/history.ts';
import { invalidMineDraftIssue } from './mine-draft-validity.ts';

export interface MineDraftSource extends TaskDraftContext {
  fields: FieldSchema[];
  assignee: FieldSchema | null;
  status: FieldSchema | null;
  values: Frontmatter;
  template: RowTemplate | null;
}

function allowedKey(key: string | null): key is string {
  return !!key && key !== CREATED_BY_KEY && !SERVICE_KEYS.has(key) && !(key in Object.prototype);
}

function editKey(source: MineDraftSource, field: FieldSchema): string | null {
  const key = noteKey(field.prop);
  if (
    !allowedKey(key) ||
    source.lockedKeys?.includes(key) ||
    READ_ONLY_TYPES.includes(field.type) ||
    field.type === 'files' ||
    field.rawType ||
    newerField(field) ||
    field.archived ||
    field.reverseOf ||
    field.milestone
  )
    return null;
  return key;
}

interface Edit {
  fieldId: string;
  schema: string;
  end: boolean;
  value: unknown;
  peopleIds?: Map<string, string | undefined>;
}

function editProperty(source: MineDraftSource, field: FieldSchema, end: boolean): string | null {
  const key = editKey(source, field);
  if (!key || !end) return key;
  return field.type === 'date' &&
    allowedKey(field.end ?? null) &&
    !source.fields.some((f) => noteKey(f.prop) === field.end && (!editKey(source, f) || f.type !== 'date'))
    ? field.end!
    : null;
}

function contract(source: MineDraftSource): string {
  return JSON.stringify([
    source.assignee?.id,
    source.lockedKeys,
    source.presetTitle,
    source.bodyLink,
    source.status?.id,
    source.fields,
    source.values,
    source.template?.id,
    source.template?.name,
    source.template?.file.stat?.mtime,
  ]);
}

/** A single unsaved task. Only submit may allocate a row or a number. */
export class MineTaskDraft {
  readonly store: BasesStore;
  result: { id: string; file: TFile } | null = null;
  title = '';
  body = '';
  baseId: string | null = null;
  items: BaseItem[] = [];
  #source: MineDraftSource | null = null;
  #expected = '';
  #edits = new Map<string, Map<string, Edit>>();
  #pending: Promise<void> | null = null;
  #resume: (() => Promise<TFile>) | null = null;
  #finished = false;

  private readonly app: App;
  private readonly choices: () => BaseItem[];
  private readonly fixedSource: () => string | undefined;
  private readonly read: (id: string) => MineDraftSource | null;

  constructor(
    app: App,
    store: BasesStore,
    choices: () => BaseItem[],
    read: (id: string) => MineDraftSource | null,
    initial: unknown,
    fixedSource: () => string | undefined = () => undefined,
  ) {
    this.app = app;
    this.store = store;
    this.choices = choices;
    this.fixedSource = fixedSource;
    this.read = read;
    this.#load(typeof initial === 'string' ? initial : null, true);
  }

  get canChooseSource(): boolean {
    return !this.fixedSource();
  }

  get busy(): boolean {
    return this.#pending !== null;
  }
  get published(): boolean {
    return this.#resume !== null;
  }
  get dirty(): boolean {
    return !!(this.title || this.body || [...this.#edits.values()].some((e) => e.size));
  }
  get fields(): FieldSchema[] {
    return this.#source?.fields ?? [];
  }
  get assignee(): FieldSchema | null {
    return this.#source?.assignee ?? null;
  }
  get status(): FieldSchema | null {
    return this.#source?.status ?? null;
  }
  get presetTitle(): string | undefined {
    return this.#source?.presetTitle;
  }
  get templateName(): string | null {
    return this.#source?.template?.name ?? null;
  }

  async templateBody(): Promise<string> {
    const template = this.#source?.template;
    return template ? readBody(await this.app.vault.cachedRead(template.file)) : '';
  }

  availableSources(): BaseItem[] {
    return this.choices();
  }

  select(id: string | null): void {
    if (this.busy || this.published || this.#finished) return;
    this.#load(id);
  }

  #load(id: string | null, initial = false): void {
    this.items = this.choices();
    // A source removed from My Tasks can still create locally. Keep a failed foreign save
    // in the draft and show its fixed origin for the next explicit confirmation.
    if (!this.items.some((item) => item.id === id)) id = this.fixedSource() ?? null;
    if (initial && !this.items.some((item) => item.id === id)) id = this.items[0]?.id ?? null;
    this.#source = id && this.items.some((item) => item.id === id) ? this.read(id) : null;
    this.#expected = this.#source ? contract(this.#source) : '';
    this.baseId = this.#source ? id : null;
    if (!this.baseId || !this.#source) return;
    const edits = this.#edits.get(this.baseId);
    for (const [key, edit] of edits ?? []) {
      const field = this.fields.find((field) => field.id === edit.fieldId);
      if (
        !field ||
        JSON.stringify(field) !== edit.schema ||
        editProperty(this.#source, field, edit.end) !== key
      )
        edits!.delete(key);
    }
  }

  editableKey(field: FieldSchema): string | null {
    return this.#source && this.fields.includes(field) ? editKey(this.#source, field) : null;
  }

  setValue(field: FieldSchema, value: unknown): void {
    this.#edit(field, value, false);
  }
  setDateEnd(field: FieldSchema, value: unknown): void {
    this.#edit(field, value, true);
  }

  #edit(field: FieldSchema, value: unknown, end: boolean): void {
    if (
      this.#finished ||
      this.busy ||
      this.published ||
      !this.baseId ||
      !this.#source ||
      !this.editableKey(field)
    )
      return;
    const key = editProperty(this.#source, field, end);
    if (!key) return;
    let edits = this.#edits.get(this.baseId);
    if (!edits) {
      edits = new Map();
      this.#edits.set(this.baseId, edits);
    }
    if (JSON.stringify(value ?? null) === JSON.stringify(this.#source.values[key] ?? null)) edits.delete(key);
    else {
      const was = edits.get(key)?.peopleIds;
      const peopleIds = new Map<string, string | undefined>();
      if (field.people && this.store.people) {
        const people = this.store.people.list();
        for (const name of asList(value)) {
          if (typeof name !== 'string') continue;
          peopleIds.set(name, was?.has(name) ? was.get(name) : findPerson(people, name)?.id);
        }
      }
      edits.set(key, { fieldId: field.id, schema: JSON.stringify(field), end, value, peopleIds });
    }
  }

  /** Recheck only picks made here. Historical values copied from the template keep their native meaning. */
  #checkPicks(id: string, source: MineDraftSource): void {
    for (const [key, edit] of this.#edits.get(id) ?? []) {
      const field = source.fields.find((f) => f.id === edit.fieldId);
      if (!field || (!field.people && field.type !== 'relation')) continue;
      const initial = new Set(asList(source.values[key]));
      const added = asList(edit.value).filter((v) => !initial.has(v));
      if (!added.length) continue;
      const invalid = () => new Error(t('selectionChanged', { field: fieldLabel(field) }));
      if (field.type === 'relation') {
        const db = standaloneDb(this.app, this.store, id, () => {});
        if (!field.target || !this.store.base(field.target)) throw invalid();
        for (const value of added) {
          const link = parseLink(value);
          const file = link && db.resolve(link.path, '', field);
          const at = file && locateIn(this.store.root, file.path);
          if (at?.kind !== 'row' || at.baseId !== field.target) throw invalid();
        }
      } else {
        const people = this.store.people?.list();
        for (const value of added) {
          if (typeof value !== 'string') throw invalid();
          if (!people) {
            if (!field.options?.some((o) => sameName(o.name, value))) throw invalid();
            continue;
          }
          const person = findPerson(people, value);
          if (!person || person.id !== edit.peopleIds?.get(value) || !sameName(person.name, value))
            throw invalid();
        }
      }
    }
  }

  get values(): Frontmatter {
    const edits = this.baseId && this.#edits.get(this.baseId);
    return {
      ...this.#source?.values,
      ...Object.fromEntries(edits ? [...edits].map(([key, edit]) => [key, edit.value]) : []),
    };
  }

  cancel(): void {
    if (!this.busy) this.#finished = true;
  }

  submit(): Promise<void> {
    if (this.#finished) return Promise.resolve();
    if (!this.#pending)
      this.#pending = Promise.resolve()
        .then(() => this.#write())
        .finally(() => {
          this.#pending = null;
        });
    return this.#pending;
  }

  async #write(): Promise<void> {
    const id = this.baseId;
    const source = this.#source;
    if (!id || !source) throw new Error(t('noWritableSource'));
    const invalid = invalidMineDraftIssue(this);
    if (invalid) throw new Error(invalid.message);
    const expected = this.#expected;
    const check = () => {
      const next = this.read(id);
      if (!next || contract(next) !== expected) {
        if (!this.published) this.#load(id);
        throw new Error(t(next ? 'sourceChanged' : 'noWritableSource'));
      }
      this.#checkPicks(id, next);
    };
    check();
    let file: TFile;
    if (this.#resume) file = await this.#resume();
    else {
      const template = await this.templateBody();
      let body = template || this.body;
      if (template && this.body) {
        const join = /\r?\n\r?\n$/.test(template) ? '' : template.endsWith('\n') ? '\n' : '\n\n';
        body = template + join + this.body;
      }
      check();
      if (source.bodyLink) body += (body && !body.endsWith('\n') ? '\n' : '') + source.bodyLink + '\n';
      const title = initialRowTitle(this.title, source.presetTitle, this.templateName ?? undefined);
      file = await historyOf(this.store).batch((step) => {
        const create = (record: (row: TFile) => void) =>
          this.store.createRow(id, title, this.values, {
            showOnCreate: true,
            append: source.append?.(),
            body,
            confirmDraft: check,
            onCreated: (row, resume) => {
              this.#resume = resume;
              record(row);
            },
          });
        if (source.atEnd) return source.atEnd(create, step);
        return create((row) => step.record({ kind: 'create', app: this.app, store: this.store, file: row }));
      });
    }
    this.#finished = true;
    this.result = { id, file };
  }
}
