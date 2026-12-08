//                                                                                                              
// over the cell, «Save» or Ctrl+Enter writes it into the base's `.base` file (`formulas`), and Bases computes the
// column anew. A rollup stays read only, as in Notion. A locked base shows the formula without editing it.
import { Notice, type App, type TFile } from 'obsidian';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Db } from './db.ts';
import { popHeader, Popover } from './popover.ts';
import { readBaseYaml, writeBaseYaml } from '../yaml.ts';
import './formula-edit.css';

/*                                                                     */
export function formulaName(prop: string): string | null {
  return prop.startsWith('formula.') ? prop.slice('formula.'.length) : null;
}

export function openFormulaEditor(
  app: App,
  db: Db,
  anchor: HTMLElement,
  base: TFile | null,
  prop: string,
  done?: () => void,
): void {
  const name = formulaName(prop);
  if (!name || !base) return done?.();
  const pop = new Popover(app, anchor, 'buba-base-menu buba-base-formula-edit', 360);
  pop.onClose = done;
  pop.cover(anchor);
  popHeader(pop.el, db.displayName(prop));
  const locked = db.structureLocked();
  const area = pop.el.createEl('textarea', {
    cls: 'buba-base-formula-input',
    attr: { spellcheck: 'false', rows: '4', 'aria-label': t('typeFormula') },
  });
  area.disabled = true;
  pop.el.createDiv({ cls: 'buba-base-pop-hint', text: locked ? db.lockedNotice() : t('formulaHint') });
  const foot = pop.el.createDiv({ cls: 'buba-base-formula-foot' });
  const save = foot.createEl('button', { cls: 'mod-cta', text: t('formulaSave') });
  save.disabled = true;
  let was = '';
  void readBaseYaml(app, base).then((yaml) => {
    if (pop.isClosed) return;
    const all = yaml.formulas as Record<string, unknown> | undefined;
    was = typeof all?.[name] === 'string' ? all[name] : '';
    area.value = was;
    area.disabled = locked;
    save.disabled = locked;
    if (!locked) {
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
    }
    pop.place(anchor);
  });
  const write = async (): Promise<void> => {
    const next = area.value.trim();
    pop.close();
    if (locked || next === was.trim() || db.structureRefused()) return;
    try {
      const yaml = await readBaseYaml(app, base);
      const formulas = { ...((yaml.formulas as Record<string, unknown> | undefined) ?? {}), [name]: next };
      await writeBaseYaml(app, base, { ...yaml, formulas });
    } catch (error) {
      console.error('Buba: formula not saved', error);
      new Notice(t('formulaFailed'));
    }
  };
  save.addEventListener('click', () => void write());
  // Obsidian handles Mod+Enter before the key reaches the textarea.
  pop.scope.register(['Mod'], 'Enter', (event) => {
    if (event.target !== area || area.disabled || event.isComposing) return true;
    void write();
    return false;
  });
}
