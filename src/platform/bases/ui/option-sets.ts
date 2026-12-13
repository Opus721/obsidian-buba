//                                                                                                                  
//                                                                                                                   
//                                                       
import { Notice, setIcon } from 'obsidian';
import type { FieldSchema } from '../../../core/bases/fields.ts';
import { addedSet, removedSet, renamedSet, setOne } from '../../../core/bases/labels.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { optionLabel } from './cells.ts';
import type { FieldNav } from './field-extra.ts';
import { menuRow, popHeader } from './popover.ts';
import './labels.css';

/** «Option groups» in a multi-select's settings: the count, and its page. */
export function optionSetsRow(nav: FieldNav, s: FieldSchema): void {
  const count = s.optionSets?.length ?? 0;
  menuRow(
    nav.el,
    { icon: 'group', label: t('optionSets'), value: count ? String(count) : '', arrow: true },
    () => optionSetsPage(nav),
  );
}

function optionSetsPage(nav: FieldNav, focusNew = false): void {
  const { db, el, prop } = nav;
  const again = (focus = false) => optionSetsPage(nav, focus);
  const save = (next: FieldSchema | null, taken?: string) => {
    if (!next) {
      if (taken) new Notice(t('optionSetTaken', { name: taken }));
      return again();
    }
    db.saveSchema(prop, next);
    again();
  };
  el.empty();
  popHeader(el, t('optionSets'), nav.back);
  const s = db.schema(prop);
  if (!s.optionSets?.length) el.createDiv({ cls: 'buba-base-pop-hint', text: t('noOptionSets') });
  for (const set of s.optionSets ?? []) {
    const box = el.createDiv({ cls: 'buba-base-option-set' });
    const head = box.createDiv({ cls: 'buba-base-option-set-head' });
    const name = head.createEl('input', { cls: 'buba-base-picker-input', value: set.name });
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) name.blur();
    });
    name.addEventListener('change', () => {
      const next = name.value.trim();
      if (next === set.name) return;
      save(renamedSet(db.schema(prop), set.name, next), next || undefined);
    });
    const remove = head.createSpan({
      cls: 'buba-base-pop-btn',
      attr: { 'aria-label': t('deleteOptionSet') },
    });
    setIcon(remove, 'trash-2');
    remove.addEventListener('click', (e) => {
      e.stopPropagation();
      save(removedSet(db.schema(prop), set.name));
    });
    const one = menuRow(box, { icon: 'circle-dot', label: t('optionSetOne'), toggle: !!set.one }, () =>
      save(setOne(db.schema(prop), set.name, !set.one)),
    );
    one.setAttr('title', t('optionSetOneDesc'));
    const own = (s.options ?? []).filter((o) => o.set === set.name);
    if (own.length) {
      const pills = box.createDiv({ cls: 'buba-base-pills buba-base-option-set-pills' });
      for (const o of own) optionLabel(pills, s, o.name, o.color);
    }
  }
  const add = el.createEl('input', {
    cls: 'buba-base-picker-input',
    attr: { placeholder: t('newOptionSet') },
  });
  add.addEventListener('keydown', (e) => {
    const value = add.value.trim();
    if (e.key !== 'Enter' || e.isComposing || !value) return;
    const next = addedSet(db.schema(prop), value);
    if (!next) return void new Notice(t('optionSetTaken', { name: value }));
    db.saveSchema(prop, next);
    again(true);
  });
  if (focusNew) window.setTimeout(() => add.focus(), 30);
  nav.replace();
}
