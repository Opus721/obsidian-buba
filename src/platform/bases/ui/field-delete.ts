//                                                                                                                
//                                                                                                             
//                                                                                                                
//                                                                                                                
import { Notice } from 'obsidian';
import { roleRefusal } from '../../../core/bases/base-role.ts';
import { isStampType, noteKey, TITLE_PROP, typeLabel } from '../../../core/bases/fields.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as ts } from '../../../core/i18n/dict/bases-stamps.ts';
import type { Db } from './db.ts';
import { deleteProperty } from './mass-edit.ts';
import { confirm } from './confirm.ts';

/** Whether the person can delete `prop` here: a note property of this base, not its title, the base not locked. */
export function canDeleteProperty(db: Db, prop: string): boolean {
  if (prop === TITLE_PROP || !prop.startsWith('note.') || !noteKey(prop)) return false;
  if (db.structureLocked()) return false;
  const field = db.schema(prop);
  if (field.reverseOf) return false;
  //                                                                                                          
  const rev = db.reverseOf(field);
  return !rev || !db.structureLocked(rev.baseId);
}

/** Asks, then deletes: the dialog names the property, how many rows lose a value and that it is for good. */
export function askDeleteProperty(db: Db, prop: string, after?: () => void): void {
  if (!canDeleteProperty(db, prop)) return;
  //                                                                                                          
  const refused = roleRefusal(db.store.base(db.baseId), db.schema(prop), null);
  if (refused) {
    new Notice(refused);
    return;
  }
  const key = noteKey(prop)!;
  const name = db.displayName(prop);
  // «Created», «Last edited» (G22): the field goes, the rows keep their times — nothing in them is lost.
  const stamp = db.schema(prop).type;
  if (isStampType(stamp)) {
    confirm(
      db.app,
      t('deletePropTitle', { name }),
      [ts('stampDeleteText', { type: typeLabel(stamp) })],
      ts('stampDeleteButton'),
      () => {
        void deleteProperty(db, prop)
          .then((done) => {
            if (done) after?.();
          })
          .catch((error: unknown) => console.error(`Buba: property ${prop} not deleted`, error));
      },
    );
    return;
  }
  const count = db.store.rows(db.baseId).filter((r) => Object.hasOwn(db.store.frontmatter(r), key)).length;
  const lines = [t('deletePropText', { count })];
  const rev = db.reverseOf(db.schema(prop));
  if (rev)
    lines.push(
      t('deletePropShown', {
        base: db.store.baseName(rev.baseId),
        field: db.other(rev.baseId).displayName(rev.field.prop),
      }),
    );
  lines.push(t('deletePropKept'));
  confirm(db.app, t('deletePropTitle', { name }), lines, t('deletePropButton'), () => {
    void deleteProperty(db, prop)
      .then((done) => {
        if (done) after?.();
      })
      .catch((error: unknown) => console.error(`Buba: property ${prop} not deleted`, error));
  });
}
