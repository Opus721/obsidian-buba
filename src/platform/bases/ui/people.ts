//                                                                                                               
// schema) shows its options as round avatars — a drawing or the first letter on the option's Buba color, the name
// on hover — as Linear shows an assignee. There is no type "Person": who the people are is the field's options,
//                                                                                                             
// spec-vs-build gaps). Beside the avatar the name shows where there is room for it: a table cell, the row page,
// a picker; a list row and a card show the avatar alone. The shape says who it is (engine.md E15): a person is a
// circle, an agent a rounded square, as in Linear.
import type { PersonKind } from '../../../core/bases/people.ts';
import { personGlyph, personKind } from '../../person-color.ts';
import { drawPersonMark, onAccent, personLetter } from '../../ui/person-mark.ts';
import { setOptionColor } from './cells.ts';
import { stackPeople } from '../../../core/bases/chip-fit.ts';
import { valueListTrigger } from '../../ui/chip-row.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import './people.css';

/** The letter of an avatar: the name's first character, upper case; `?` for a name of spaces. */
export const avatarLetter = personLetter;

/** A visible people field keeps its avatar footprint even before anybody is selected. */
export function emptyPerson(parent: HTMLElement, label: string): void {
  const box = parent.createDiv({ cls: 'buba-base-people is-stack' });
  const frame = box.createSpan({ cls: 'buba-base-avatar is-empty', attr: { 'aria-label': label } });
  const svg = frame.createSvg('svg', {
    attr: { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
  });
  svg.createSvg('circle', { cls: 'buba-empty-person-orbit', attr: { cx: 12, cy: 12, r: 11.4 } });
  svg.createSvg('path', {
    cls: 'buba-empty-person-profile',
    attr: {
      d: 'M12 6.8a2.65 2.65 0 1 0 0 5.3 2.65 2.65 0 0 0 0-5.3ZM12 13.2c-2.75 0-4.85 1.45-5.1 3.65a8.2 8.2 0 0 0 10.2 0c-.25-2.2-2.35-3.65-5.1-3.65Z',
    },
  });
}

/** Optical placement belongs to the avatar's use, never its circle/square or the surrounding hit area. */
export type AvatarContext = 'value' | 'option' | 'selected' | 'default-value';

/**
 * An avatar of `name` in `color` (an option color), the name on hover: round for a person, square for an agent.
 * `kind` not given — as the vault's people list says; a name it does not know is a person.
 */
export function avatar(
  parent: HTMLElement,
  name: string,
  color: string,
  kind: PersonKind = personKind(name) ?? 'person',
  context: AvatarContext = 'value',
): HTMLElement {
  const cls = kind === 'agent' ? 'buba-base-avatar is-agent' : 'buba-base-avatar';
  const el = parent.createSpan({ cls, attr: { 'aria-label': name } });
  el.dataset.personContext = context;
  //                                                                           
  const look = personGlyph(name);
  drawPersonMark(el, name, look?.glyph);
  el.toggleClass('is-me', onAccent(look?.me === true, color));
  setOptionColor(el, color);
  return el;
}

/** An avatar and the name beside it: a value in a table, on the page, an option in a picker. */
export function personChip(
  parent: HTMLElement,
  name: string,
  color: string,
  kind?: PersonKind,
  context: AvatarContext = 'value',
): HTMLElement {
  const el = parent.createSpan({ cls: 'buba-base-person' });
  avatar(el, name, color, kind, context);
  el.createSpan({ cls: 'buba-base-person-name', text: name });
  return el;
}

/* 
                                                                                                              
                                                                                                                
                                                               
 */
export function renderPeople(
  el: HTMLElement,
  values: readonly string[],
  colorOf: (name: string) => string,
  names: boolean,
  kindOf: (name: string) => PersonKind | undefined = () => undefined,
  /** The stack opens the list of all of them; not where it stands in a button itself (a menu row's value). */
  expandable = true,
  context: AvatarContext = 'value',
  edit?: (anchor: HTMLElement) => void,
): void {
  const box = el.createDiv({ cls: 'buba-base-people' + (names ? ' has-names' : ' is-stack') });
  if (names) {
    for (const v of values) personChip(box, v, colorOf(v), kindOf(v), context);
    return;
  }
  const { shown, more } = stackPeople(values.length);
  for (const v of values.slice(0, shown)) avatar(box, v, colorOf(v), kindOf(v), context);
  if (more) {
    const count = box.createSpan({ cls: 'buba-base-people-more', text: `+${more}` });
    if (edit) {
      count.setAttrs({
        role: 'button',
        tabindex: '0',
        'aria-haspopup': 'dialog',
        'aria-label': `${t('showAllValues')} (${values.length})`,
      });
      pressByKeys(count);
      count.addEventListener('click', (event) => {
        event.stopPropagation();
        edit(count);
      });
    }
  }
  if (!edit && expandable && values.length > 1)
    valueListTrigger(box, () =>
      values.map((v) => ({
        label: v,
        mark: (row: HTMLElement) => void avatar(row, v, colorOf(v), kindOf(v), 'option'),
      })),
    );
}
