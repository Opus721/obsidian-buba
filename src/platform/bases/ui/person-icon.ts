//                                                                                                               
// grid of drawings — «letter» first — in circles of 24 on the person's tone, a row of colours under it and «Shuffle»
// under a line: a random drawing and tone nobody has yet. A pick is written at once; the window stays open.
import type { App } from 'obsidian';
import { GLYPH_CHOICES, freeGlyph, freeTone, glyphOf } from '../../../core/bases/person-glyph.ts';
import type { Person } from '../../../core/bases/people.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { drawPersonGlyph, onAccent } from '../../ui/person-mark.ts';
import { rule } from '../../ui/rule.ts';
import { setOptionColor } from './cells.ts';
import { drawColorDots } from './color-dots.ts';
import { menuRow, popHeader, Popover } from './popover.ts';
import './person-icon.css';

export function openPersonIcon(
  app: App,
  anchor: HTMLElement,
  person: Person,
  others: () => readonly Person[],
  save: (next: Person) => void,
): Popover {
  const pop = new Popover(app, anchor, 'buba-person-icon-pop');
  let now = person;
  const put = (patch: Partial<Person>): void => {
    now = { ...now, ...patch };
    save(now);
    draw();
  };
  const draw = (): void => {
    pop.el.empty();
    popHeader(pop.el, t('personIcon'));
    const grid = pop.el.createDiv({ cls: 'buba-person-icon-grid' });
    const chosen = glyphOf(now);
    for (const g of GLYPH_CHOICES) {
      const cell = grid.createDiv({
        cls: 'buba-person-icon-cell' + (g === chosen ? ' is-active' : ''),
        attr: { role: 'button', tabindex: 0, 'aria-label': g === 'letter' ? t('personIconLetter') : g },
      });
      const icon = cell.createSpan({
        cls:
          'buba-person-icon' +
          (now.kind === 'agent' ? ' is-agent' : '') +
          (onAccent(now.me === true, now.color) ? ' is-me' : ''),
      });
      setOptionColor(icon, now.color);
      drawPersonGlyph(icon, now.name, g);
      cell.addEventListener('click', (e) => {
        e.stopPropagation();
        put({ glyph: g });
      });
    }
    const dots = pop.el.createDiv({ cls: 'buba-base-icon-colors buba-person-icon-colors' });
    drawColorDots(app, dots, now.color, (c) => c && put({ color: c }), {
      title: t('personIcon'),
      none: false,
      beforeCustom: () => pop.close(),
    });
    rule(pop.el);
    menuRow(pop.el, { icon: 'shuffle', label: t('personShuffle') }, () => {
      const rest = others().filter((p) => p.id !== now.id);
      put({
        glyph: freeGlyph(rest),
        color: freeTone(rest),
      });
    });
  };
  draw();
  pop.place(anchor);
  return pop;
}
