//                                                                                                                    
//                                                                                                                      
// the drawing in its text colour. «letter» — the name's first letter instead of a drawing. The drawings are
// core/bases/person-glyph.ts; who has which comes from the people list (person-color.ts `personGlyph`).
import { GLYPHS, nameGlyph, type PersonGlyph } from '../../core/bases/person-glyph.ts';
import type { Plugin } from 'obsidian';
import { onSettingsChange, settingsOf } from '../settings.ts';
import { closeInitials, personInitial, refreshInitials } from './person-initial.ts';
import './person-mark.css';

/** The letter of an icon: the name's first character, upper case; `?` for a name of spaces. */
export function personLetter(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toLocaleUpperCase() : '?';
}

/* 
                                                                                                                       
                                                                                                 
 */
export function onAccent(me: boolean, color: string | null | undefined): boolean {
  return me && (!color || color === 'blue');
}

/**
 * Draws the drawing of `name` into the icon `el` (its circle or square is the element's own box and fill): `glyph` —
 * the chosen one; none — counted from the name.
 */
export function drawPersonGlyph(el: HTMLElement, name: string, glyph: PersonGlyph = nameGlyph(name)): void {
  el.empty();
  el.dataset.glyph = glyph;
  if (glyph === 'letter') {
    personInitial(el, personLetter(name));
    return;
  }
  const svg = el.createSvg('svg', {
    cls: 'buba-person-glyph',
    attr: { viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'currentColor' },
  });
  for (const [tag, attr] of GLYPHS[glyph]) svg.createSvg(tag, { attr: { ...attr } });
}

/** Actual avatar display. The raw glyph renderer is also used by the individual icon chooser. */
export function drawPersonMark(el: HTMLElement, name: string, glyph: PersonGlyph = nameGlyph(name)): void {
  drawPersonGlyph(el, name, glyph);
  el.dataset.initial = personLetter(name);
  el.toggleClass('buba-person-mark', glyph !== 'letter');
  if (glyph !== 'letter') {
    personInitial(el, el.dataset.initial, true);
  }
}

/**
 * Change the visible mark in place, including open popovers and discussions, without rebuilding their editors.
 * Use each Obsidian window's document since pop-outs can already be open or added later.
 */
export function registerPersonMarkStyle(plugin: Plugin): void {
  const cls = 'buba-people-letters';
  let letters = settingsOf(plugin).personMarkStyle === 'letter';
  const docs = new Set<Document>();
  const attach = (doc: Document): void => {
    docs.add(doc);
    doc.body.classList.toggle(cls, letters);
  };
  const detach = (doc: Document): void => {
    doc.body.classList.remove(cls);
    docs.delete(doc);
  };
  const { workspace } = plugin.app;
  plugin.registerEvent(workspace.on('css-change', refreshInitials));
  plugin.register(closeInitials);
  attach(document);
  workspace.iterateAllLeaves((leaf) => attach(leaf.view.containerEl.doc));
  plugin.registerEvent(workspace.on('window-open', (win) => attach(win.doc)));
  plugin.registerEvent(workspace.on('window-close', (win) => detach(win.doc)));
  const off = onSettingsChange(plugin, (settings) => {
    const next = settings.personMarkStyle === 'letter';
    if (letters === next) return;
    letters = next;
    for (const doc of docs) doc.body.classList.toggle(cls, letters);
  });
  plugin.register(() => {
    off();
    for (const doc of docs) detach(doc);
  });
}
