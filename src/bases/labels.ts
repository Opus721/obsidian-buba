//                                                                                                                 
//                                                                                                                 
import type { App } from 'obsidian';
import { noteKey, type FieldSchema } from '../core/bases/fields.ts';
import { labelsKey, renamedInPage } from '../core/bases/labels.ts';
import { TAGS_PROP } from '../core/bases/tags.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { basePaths } from '../core/bases/paths.ts';
import { baseAndViews } from '../platform/bases/backup.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { baseDb } from '../platform/bases/ui/foreign.ts';
import { moveFromTags } from '../platform/bases/ui/mass-edit.ts';

/**
 * Old «Tags» fields become each base's own «Labels» (D4): run once the bases are read, as a mass edit with
 * «Undo»; a field moved already is a multi-select and is not met again, so a second device finds nothing to do.
 * The base's files are copied before the first write (platform/bases/backup.ts); without a copy nothing moves.
 */
export async function moveTagsFields(app: App, store: BasesStore): Promise<void> {
  const backups = store.backups;
  // Held after a restore of its copy on this device: not made again by this build (recheck of 03.11, r2).
  if (!backups || backups.held('tags')) return;
  const byBase = new Map<string, FieldSchema[]>();
  for (const { baseId, field } of store.rawFields()) {
    if (field.type !== 'tags' || field.archived || field.prop !== TAGS_PROP) continue;
    // A base of a newer Buba is not moved by this one (data safety, base.ts `BASES_FORMAT`).
    if (store.refusal(baseId, 'structure-write')) continue;
    byBase.set(baseId, [...(byBase.get(baseId) ?? []), field]);
  }
  for (const [baseId, tagFields] of byBase) {
    const label = t('backupTags', { base: store.baseName(baseId) });
    await backups.around('tags', label, [basePaths(baseId).dir], async (backup) => {
      await backup.keep(await baseAndViews(app, baseId));
      const [field, ...copies] = tagFields as [FieldSchema, ...FieldSchema[]];
      const { db } = await baseDb(app, store, baseId, () => {});
      const taken = new Set<string>();
      for (const f of store.fields(baseId)) {
        const key = noteKey(f.prop);
        if (key) taken.add(key);
      }
      for (const row of store.rows(baseId)) for (const k of Object.keys(store.frontmatter(row))) taken.add(k);
      const name = field.label ?? db.displayName(TAGS_PROP);
      const key = labelsKey(name, t('tplLabels'), taken);
      if (!(await moveFromTags(db, key, true))) return;
      // A second schema file of the same `tags` (a sync conflict made two): the values went with the first one.
      for (const copy of copies) await store.deleteField(baseId, copy.id);
      // The row page's heading and groups follow the property, as the views do.
      const info = store.base(baseId);
      if (info?.page)
        await store.saveBase({
          ...info,
          page: renamedInPage(info.page, TAGS_PROP, `note.${key}`) as Record<string, unknown>,
        });
    });
  }
}
