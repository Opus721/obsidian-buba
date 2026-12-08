import { PEOPLE_DIR, type PersonKind } from '../core/bases/people.ts';
import { t } from '../core/i18n/dict/bases.ts';
import type { PeopleStore } from '../platform/bases/people.ts';
import type { BasesStore } from '../platform/bases/store.ts';
export { renamePerson } from '../platform/bases/ui/person-rename.ts';

/** The people fields' options are the vault's people: the options their files held become people (start-up, D-4). */
export async function adoptPeople(
  store: BasesStore,
  people: PeopleStore,
  isAgent: (name: string) => boolean,
): Promise<void> {
  const wanted: { name: string; color?: string; kind?: PersonKind }[] = [];
  for (const { field } of store.rawFields()) {
    if (!field.people) continue;
    for (const o of field.options ?? [])
      wanted.push({ name: o.name, color: o.color, kind: isAgent(o.name) ? 'agent' : 'person' });
  }
  if (!wanted.length) return;
  // Only the missing ones are written; their ids come from their names, the same on every device.
  if (wanted.every((w) => people.find(w.name))) return;
  // New files only: the copy lists them (platform/bases/backup.ts), so «Restore» takes them away again.
  if (!store.backups) return;
  await store.backups.around('people', t('backupPeople'), [PEOPLE_DIR], (backup) =>
    people.ensure(wanted, backup),
  );
}
