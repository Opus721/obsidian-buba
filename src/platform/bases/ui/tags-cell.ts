// The "Tags" field in a cell and on the page (stage 5): Obsidian's tags of the row, as grey pills; the picker
// offers the vault's tags, most used first, and makes a new one from what is typed. The value is written to
// `tags`, so Obsidian's tag pane and its search find the row. Buba's own tags are another thing: they live in
//                                                                                                      
import { setIcon, type TFile } from 'obsidian';
import { cleanTag, tagChoices, tagList } from '../../../core/bases/tags.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { pill } from './cells.ts';
import type { Db } from './db.ts';
import { focusSearch, pickerKeys, Popover } from './popover.ts';
import { rule } from '../../ui/rule.ts';
import { addChoiceRemove, PickerSelection } from './picker-selection.ts';

/** Most tags the picker lists while nothing is typed. */
const LISTED = 60;

export function renderTags(el: HTMLElement, raw: unknown): boolean {
  const tags = tagList(raw);
  if (!tags.length) return false;
  const box = el.createDiv({ cls: 'buba-base-pills' });
  for (const tag of tags) pill(box, tag, 'gray', 'is-tag');
  return true;
}

/** The vault's tags with their counts, from Obsidian's metadata cache (`#tag` → notes). */
function vaultTags(db: Db): Record<string, number> {
  const cache = db.app.metadataCache as unknown as { getTags?(): Record<string, number> };
  return cache.getTags?.() ?? {};
}

export function openTagsPicker(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
): void {
  const opened = db.schema(prop);
  const read = () => tagList(db.raw(file, prop));
  const selection = new PickerSelection(
    read(),
    (values, edit) => db.writePickerValues(file, prop, opened, values, edit),
    read,
  );
  const pop = new Popover(db.app, anchor, 'buba-base-picker', 280);
  pop.onClose = done;
  const head = pop.el.createDiv({ cls: 'buba-base-picker-head' });
  const chosen = head.createDiv({ cls: 'buba-base-pills' });
  //                                                       
  pop.cover(anchor);
  const input = head.createEl('input', {
    cls: 'buba-base-picker-input',
    attr: { placeholder: t('tagsFind') },
  });
  pop.el.createDiv({
    cls: pop.el.hasClass('mod-sheet') ? 'buba-base-pop-section' : 'buba-base-pop-hint',
    text: t('tagsPick'),
  });
  const list = pop.el.createDiv({ cls: 'buba-base-picker-list' });
  const counts = vaultTags(db);

  const has = (tag: string) => selection.values.some((v) => v.toLowerCase() === tag.toLowerCase());

  const renderChosen = () => {
    chosen.empty();
    for (const v of selection.values) {
      const p = pill(chosen, v, 'gray', 'is-tag');
      addChoiceRemove(p, v, input, selection, () => {
        for (const row of list.querySelectorAll<HTMLElement>('.buba-base-picker-row')) {
          if (row.dataset.choice === v.toLowerCase()) row.querySelector('.buba-base-pop-check')?.remove();
        }
        // A tag just created may not be indexed yet. Its former name is now a valid creation candidate.
        if (cleanTag(input.value)?.toLowerCase() === v.toLowerCase()) renderList();
      });
    }
  };

  const toggle = (tag: string) =>
    void selection
      .change((values) =>
        values.some((v) => v.toLowerCase() === tag.toLowerCase())
          ? values.filter((v) => v.toLowerCase() !== tag.toLowerCase())
          : [...values, tag],
      )
      .then((saved) => {
        if (!saved || pop.isClosed) return;
        renderChosen();
        renderList();
      });

  const renderList = () => {
    list.empty();
    const typed = input.value;
    const choices = tagChoices(counts, typed).slice(0, typed.trim() ? undefined : LISTED);
    for (const tag of choices) {
      const row = list.createDiv({ cls: 'buba-base-picker-row buba-base-picker-choice' });
      row.dataset.choice = tag.toLowerCase();
      pill(row, tag, 'gray', 'is-tag');
      if (has(tag)) setIcon(row.createSpan({ cls: 'buba-base-pop-check' }), 'check');
      row.addEventListener('click', () => toggle(tag));
    }
    const fresh = cleanTag(typed);
    if (fresh && !choices.some((c) => c.toLowerCase() === fresh.toLowerCase()) && !has(fresh)) {
      if (list.childElementCount) rule(list);
      const row = list.createDiv({ cls: 'buba-base-picker-row is-create' });
      row.createSpan({ text: t('tagsCreate') });
      pill(row, fresh, 'gray', 'is-tag');
      row.addEventListener('click', () => {
        input.value = '';
        toggle(fresh);
      });
    }
    if (!list.childElementCount) list.createDiv({ cls: 'buba-base-pop-hint', text: t('tagsNone') });
    keys();
  };
  input.addEventListener('input', renderList);
  const keys = pickerKeys(input, list, '.buba-base-picker-row');
  renderChosen();
  renderList();
  focusSearch(input);
}
