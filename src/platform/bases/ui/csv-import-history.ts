import { Notice } from 'obsidian';
import { fieldJson, fullProp, noteKey, type FieldSchema } from '../../../core/bases/fields.ts';
import { JOURNAL_DIR } from '../../../core/storage/types.ts';
import { basePaths, fieldPath } from '../../../core/bases/paths.ts';
import { personJson, personPath, type Person } from '../../../core/bases/people.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { rowProperties } from '../row-receipt-restore.ts';
import type { Db } from './db.ts';
import type { Change } from './history.ts';

export type CsvFieldEdit = { before?: FieldSchema; after: FieldSchema; removed?: boolean };
export type CsvPersonEdit = { person: Person; removed?: boolean };

/** Runs after the imported rows go aside, and before redo restores them. Only replays files owned by this import. */
export function csvStructure(
  db: Db,
  fields: CsvFieldEdit[],
  people: CsvPersonEdit[],
): Extract<Change, { kind: 'run' }> {
  const { store, baseId, app } = db;
  const dir = basePaths(baseId, store.root).dir;
  const order = () => db.view.deviceOrder ?? db.view;
  const contents = async (path: string) => {
    const file = app.vault.getFileByPath(path);
    return file ? app.vault.read(file) : null;
  };
  return {
    kind: 'run',
    undo: async () => {
      // The directory is shared by collections. A name now present on another row or template must survive.
      const keys = new Set(fields.map((change) => noteKey(change.after.prop)!));
      const peopleNames = new Set(people.map(({ person }) => person.name.toLocaleLowerCase()));
      const usedKeys = new Set<string>();
      const usedOptions = new Map<string, Set<unknown>>();
      const usedNames = new Set<string>();
      let unknownLocal = false;
      let unknownPeople = false;
      for (const file of app.vault.getMarkdownFiles()) {
        const local = file.path.startsWith(dir + '/');
        if (!local && !people.length) continue;
        if (!file.path.startsWith(JOURNAL_DIR + '/') || !/\/(rows|templates)\/[^/]+\.md$/.test(file.path))
          continue;
        const fm = rowProperties(await app.vault.cachedRead(file));
        if (!fm) {
          unknownLocal ||= local;
          unknownPeople = true;
          continue;
        }
        for (const [key, value] of Object.entries(fm)) {
          if ((!local || !keys.has(key)) && !people.length) continue;
          if (local && keys.has(key)) usedKeys.add(key);
          const values = Array.isArray(value) ? value : [value];
          if (local && keys.has(key)) {
            let held = usedOptions.get(key);
            if (!held) usedOptions.set(key, (held = new Set()));
            for (const entry of values) held.add(entry);
          }
          if (people.length)
            for (const entry of values) {
              if (typeof entry === 'string' && peopleNames.has(entry.toLocaleLowerCase()))
                usedNames.add(entry.toLocaleLowerCase());
            }
        }
      }
      let kept = 0;
      for (const change of fields) {
        if (change.removed) continue;
        const { before, after } = change;
        const key = noteKey(after.prop)!;
        const current = store.field(baseId, after.prop);
        const prior = new Set(before?.options?.map((o) => o.name));
        const used = before
          ? after.options?.some((o) => !prior.has(o.name) && usedOptions.get(key)?.has(o.name))
          : usedKeys.has(key);
        if (
          unknownLocal ||
          used ||
          !current ||
          fieldJson(current) !== fieldJson(after) ||
          (await contents(fieldPath(baseId, after.id, store.root))) !== fieldJson(after)
        ) {
          kept++;
          continue;
        }
        if (before) await store.saveField(baseId, before, undefined, true);
        else {
          await store.deleteField(baseId, after.id);
          const view = order();
          view.setOrder(view.getOrder().filter((prop) => fullProp(prop) !== after.prop));
        }
        change.removed = true;
      }
      for (const change of people) {
        if (change.removed) continue;
        const { person } = change;
        if (
          !store.people ||
          unknownPeople ||
          usedNames.has(person.name.toLocaleLowerCase()) ||
          (await contents(personPath(person.id))) !== personJson(person)
        ) {
          kept++;
          continue;
        }
        await store.people.remove(person.id);
        change.removed = true;
      }
      if (kept) new Notice(t('csvUndoKept', { count: kept }));
    },
    redo: async () => {
      for (const change of fields) {
        if (!change.removed) continue;
        const { before, after } = change;
        const current = store.field(baseId, after.prop);
        if (
          before
            ? !current || fieldJson(current) !== fieldJson(before)
            : current || (await contents(fieldPath(baseId, after.id, store.root))) !== null
        )
          throw new Error(t('csvUndoChanged'));
        await store.saveField(baseId, after, undefined, !!before);
        change.removed = false;
        if (!before) {
          const view = order();
          if (!view.getOrder().includes(after.prop)) view.setOrder([...view.getOrder(), after.prop]);
        }
      }
      for (const change of people) {
        if (!change.removed) continue;
        const { person } = change;
        if (
          !store.people ||
          store.people.find(person.name) ||
          (await contents(personPath(person.id))) !== null
        )
          throw new Error(t('csvUndoChanged'));
        await store.people.save(person);
        change.removed = false;
      }
    },
  };
}
