// «Group» in the menu of a multi-select's option (D-5, core/bases/labels.ts): apart from labels.ts, so the option
// editor in cells.ts takes it without importing back what imports cells.
import type { SelectOption } from '../../../core/bases/fields.ts';
import { movedToSet } from '../../../core/bases/labels.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Db } from './db.ts';
import { menuRow } from './popover.ts';

/** «Group» in an option's menu of a multi-select with groups: none, or one of them. */
export function optionSetRows(
  db: Db,
  parent: HTMLElement,
  prop: string,
  o: Readonly<SelectOption>,
  done: () => void,
): void {
  const s = db.schema(prop);
  if (s.type !== 'multi' || s.people || !s.optionSets?.length) return;
  parent.createDiv({ cls: 'buba-base-pop-section', text: t('optionSet') });
  for (const set of [null, ...s.optionSets]) {
    const name = set?.name ?? null;
    menuRow(parent, { label: name ?? t('optionSetNone'), checked: (o.set ?? null) === name }, () => {
      if (db.structureRefused()) return;
      db.saveSchema(prop, movedToSet(db.schema(prop), o.name, name));
      done();
    });
  }
}
