// The vault's people on disk (core/bases/people.ts): `__buba-data/people/<id>.json`, read once at start and then
// following the vault's events, so a person added on the phone shows on the computer without a restart. A write
// changes memory at once and the file right after, as the bases' own descriptions (store.ts).
import { normalizePath, TFile, TFolder, type App, type EventRef, type TAbstractFile } from 'obsidian';
import { jsonText } from '../../core/bases/late-json.ts';
import { JOURNAL_DIR } from '../../core/storage/types.ts';
import {
  PEOPLE_ORDER_PATH,
  orderPeople,
  readPeopleOrder,
  type PeopleOrder,
  type PeopleOrderMode,
} from '../../core/bases/people-order.ts';
import {
  findPerson,
  mePerson,
  missingPeople,
  parsePerson,
  peopleList,
  PEOPLE_DIR,
  personIdOf,
  personJson,
  personPath,
  type Person,
  type PersonKind,
} from '../../core/bases/people.ts';
import { t } from '../../core/i18n/dict/bases.ts';
import type { Backup } from './backup.ts';
import { madeByBuba } from './made.ts';

export class PeopleStore {
  readonly app: App;
  readonly #people = new Map<string, Person>();
  readonly #listeners = new Set<() => void>();
  #ready: Promise<void> | null = null;
  #order: PeopleOrder = { mode: 'manual', ids: [] };
  #orderRead = 0;
  #orderWrite = Promise.resolve();

  constructor(app: App) {
    this.app = app;
  }

  ready(): Promise<void> {
    this.#ready ??= this.#loadAll();
    return this.#ready;
  }

  watch(register: (ref: EventRef) => void): void {
    const { vault } = this.app;
    const changed = (file: TAbstractFile) => void this.#reload(file.path);
    register(vault.on('modify', changed));
    register(vault.on('create', changed));
    register(vault.on('delete', (file) => this.#forget(file.path)));
    register(
      vault.on('rename', (file, old) => {
        this.#forget(old);
        void this.#reload(file.path);
      }),
    );
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        console.error('Buba: people listener failed', error);
      }
    }
  }

  async #loadAll(): Promise<void> {
    await this.#reload(PEOPLE_ORDER_PATH, false);
    const dir = this.app.vault.getAbstractFileByPath(PEOPLE_DIR);
    if (dir instanceof TFolder)
      for (const f of dir.children) if (f instanceof TFile) await this.#reload(f.path, false);
    this.#emit();
  }

  async #reload(path: string, emit = true): Promise<void> {
    const isOrder = path === PEOPLE_ORDER_PATH;
    const id = personIdOf(path);
    if (!id && !isOrder) return;
    const readVersion = isOrder ? ++this.#orderRead : 0;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    let text = '';
    try {
      text = await this.app.vault.cachedRead(file);
    } catch (error) {
      console.error(`Buba: ${path} not read`, error);
      return;
    }
    const read = jsonText(text);
    // An empty file is Sync's first step of a new one; the second step is a change that reads it again.
    if (!read.ok) return;
    if (isOrder) {
      const order = readPeopleOrder(read.value);
      if (!order || readVersion !== this.#orderRead) return;
      this.#order = order;
    } else if (id) {
      const person = parsePerson(read.value, id);
      if (!person) return;
      this.#people.set(id, person);
    }
    if (emit) this.#emit();
  }

  #forget(path: string): void {
    if (path === PEOPLE_ORDER_PATH) {
      this.#orderRead++;
      this.#order = { mode: 'manual', ids: [] };
      this.#emit();
      return;
    }
    const id = personIdOf(path);
    if (id && this.#people.delete(id)) this.#emit();
  }

  /** The vault's directory and all people pickers share an order; archived people appear only with `all`. */
  list(all = false): Person[] {
    return orderPeople(peopleList(this.#people.values(), t('tplMe'), all), this.#order);
  }

  get orderMode(): PeopleOrderMode {
    return this.#order.mode;
  }

  /** A drag supplies the resulting visible order, in stable person IDs. Changing mode alone keeps it. */
  setOrder(mode: PeopleOrderMode, orderedIds?: readonly string[]): Promise<void> {
    const write = this.#orderWrite.then(async () => {
      await this.ready();
      const { vault } = this.app;
      const patch = (text: string): string => {
        const raw: unknown = JSON.parse(text);
        const prior = readPeopleOrder(raw);
        if (!prior) throw new Error('Buba: unreadable people order');
        let ids = prior.ids;
        if (orderedIds) {
          const visible = new Set(orderedIds);
          const moved = [...visible];
          // Only visible positions move. Archived people and ids not yet received over Sync keep their slots.
          const directory = peopleList(this.#people.values(), t('tplMe'), true);
          const all = orderPeople(directory, prior).map((person) => person.id);
          const slots = new Set(
            prior.mode === 'manual' ? [...prior.ids, ...all, ...moved] : [...all, ...prior.ids, ...moved],
          );
          let position = 0;
          ids = [...slots].map((id) => (visible.has(id) ? moved[position++]! : id));
        }
        return `${JSON.stringify({ ...(raw as object), mode, ids }, null, 2)}\n`;
      };
      const existing = vault.getFileByPath(PEOPLE_ORDER_PATH);
      if (existing) await vault.process(existing, patch);
      else {
        if (!vault.getAbstractFileByPath(JOURNAL_DIR)) {
          try {
            await vault.createFolder(JOURNAL_DIR);
          } catch (error) {
            if (!vault.getFolderByPath(JOURNAL_DIR)) throw error;
          }
        }
        try {
          await vault.create(PEOPLE_ORDER_PATH, patch('{"mode":"manual"}'));
        } catch (error) {
          const raced = vault.getFileByPath(PEOPLE_ORDER_PATH);
          if (!raced) throw error;
          await vault.process(raced, patch);
        }
      }
      await this.#reload(PEOPLE_ORDER_PATH);
    });
    this.#orderWrite = write.catch(() => {});
    return write;
  }

  /** The vault's owner («Me»). */
  me(): Person {
    return mePerson(this.list(true), t('tplMe'));
  }

  find(name: string): Person | undefined {
    return findPerson(this.list(true), name);
  }

  /** Writes a person's file; `backup` — the copy of the change that writes it, when a change does (made.ts). */
  async save(person: Person, backup?: Backup | null): Promise<void> {
    this.#people.set(person.id, person);
    this.#emit();
    const path = normalizePath(personPath(person.id));
    if (!this.app.vault.getAbstractFileByPath(PEOPLE_DIR)) {
      try {
        await this.app.vault.createFolder(PEOPLE_DIR);
      } catch {
        // Made by a parallel write in the meantime.
      }
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) await this.app.vault.modify(file, personJson(person));
    else madeByBuba(this.app, await this.app.vault.create(path, personJson(person)), backup);
  }

  /** Deletes a person's file (to Obsidian's trash setting): values that hold the name keep it. */
  async remove(id: string): Promise<void> {
    this.#people.delete(id);
    this.#emit();
    const file = this.app.vault.getAbstractFileByPath(personPath(id));
    if (file) await this.app.fileManager.trashFile(file);
  }

  /**
   * Writes people for names not in the list yet (core `missingPeople`), «Me» first when it is one of them, so its
   * file says it is the owner. Returns the people as the list then has them, in the order asked. `backup` — the copy
   * of the change that makes them (people from the options of fields at start); a person's pick has none.
   */
  async ensure(
    wanted: readonly { name: string; color?: string; kind?: PersonKind }[],
    backup?: Backup | null,
  ): Promise<Person[]> {
    const fresh = missingPeople([...this.#people.values()], wanted);
    for (const p of fresh) {
      if (p.kind === 'person' && p.name === this.me().name && ![...this.#people.values()].some((x) => x.me))
        p.me = true;
      await this.save(p, backup);
    }
    const list = this.list(true);
    return wanted.map((w) => findPerson(list, w.name)).filter((p): p is Person => !!p);
  }
}
