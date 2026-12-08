import { Notice, type App } from 'obsidian';
import { noteKey } from '../../../core/bases/fields.ts';
import { findPerson, withPersonName, type Person } from '../../../core/bases/people.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { PeopleStore } from '../people.ts';
import type { BasesStore } from '../store.ts';
import type { Db } from './db.ts';
import { baseDb } from './foreign.ts';
import { massBusy, renamePersonValues } from './mass-edit.ts';

/* 
                                                                                                                  
                                                                                                                 
                                             
 */
export async function renamePerson(
  app: App,
  store: BasesStore,
  people: PeopleStore,
  person: Person,
  name: string,
): Promise<boolean> {
  const next = name.trim();
  if (!next || next === person.name) return false;
  if (massBusy()) {
    new Notice(t('massBusy'));
    return false;
  }
  const taken = findPerson(people.list(true), next);
  if (taken && taken.id !== person.id) {
    new Notice(t('personTaken', { name: next }));
    return false;
  }
  const old = person.name;
  const fields: { db: Db; prop: string }[] = [];
  for (const { baseId, field } of store.rawFields()) {
    if (!field.people || field.archived || !noteKey(field.prop)) continue;
    store.refuse(baseId, 'structure-write');
    const { db } = await baseDb(app, store, baseId, () => {});
    fields.push({ db, prop: field.prop });
  }
  // The person as the list holds it at that moment: a color picked since is kept.
  const current = () => people.list(true).find((p) => p.id === person.id) ?? person;
  let original: Person;
  let renamed: Person;
  return renamePersonValues(fields, old, next, {
    save: async () => {
      original = current();
      renamed = withPersonName(original, next);
      await people.save(renamed);
    },
    undo: async () => {
      const restored = { ...current(), name: old };
      // Remove only the alias this rename appended. Sync may have added more since then.
      const aliases = restored.extra?.aliases;
      if (renamed.extra?.aliases !== original.extra?.aliases && Array.isArray(aliases)) {
        const remaining = aliases.filter((alias) => alias !== old);
        restored.extra = { ...restored.extra, aliases: remaining };
        if (!remaining.length && !original.extra?.aliases) delete restored.extra.aliases;
        if (!Object.keys(restored.extra).length) delete restored.extra;
      }
      await people.save(restored);
    },
  });
}
