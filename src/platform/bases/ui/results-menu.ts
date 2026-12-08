import { Platform, type App } from 'obsidian';
import { t } from '../../../core/i18n/dict/bases.ts';
import { menuRow, windowHead } from '../../ui/menu-row.ts';
import { rule } from '../../ui/rule.ts';
import type { BaseResults } from '../api.ts';
import { focusSearch, Popover } from './popover.ts';
import './results-menu.css';

export interface ResultsMenu {
  close(): void;
  refresh(): void;
}

/**
 * The limit as typed: an empty field clears it (0); a whole number from 1 is the limit; anything else — «0», «-3»,
 * «2.5», «abc» — is refused, the field marked and the limit left as it was. Obsidian's own field read «2.5» as 2 and
 * «0» as «show all» (live pass 15.11); a number field gave no text for «abc», so it cleared the limit.
 */
export function readLimit(value: string): number | null {
  const text = value.trim();
  if (text === '') return 0;
  if (!/^\d+$/.test(text)) return null;
  const limit = Number(text);
  return Number.isSafeInteger(limit) && limit >= 1 ? limit : null;
}

export function openResultsMenu(
  app: App,
  anchor: HTMLElement,
  results: BaseResults,
  exportCsv: () => Promise<void>,
  closed: () => void,
): ResultsMenu {
  const pop = new Popover(app, anchor, 'buba-base-results', 320);
  pop.backTo = anchor;
  pop.onClose = closed;
  pop.el.setAttr('role', 'dialog');
  pop.el.setAttr('aria-label', t('mobileResults'));
  windowHead(pop.el, { title: t('mobileResults') });
  rule(pop.el);
  pop.el.createDiv({ cls: 'buba-base-results-label', text: t('resultsLimit') });
  const field = pop.el.createEl('input', {
    cls: 'buba-base-picker-input',
    attr: {
      // A text field: a number field hides what was typed when it is not a number (`readLimit`).
      type: 'text',
      inputmode: 'numeric',
      'aria-label': t('resultsLimit'),
      placeholder: t('resultsLimitExample'),
      spellcheck: 'false',
    },
  });
  const updateField = () => {
    const limit = results.limit();
    field.value = limit ? String(limit) : '';
  };
  updateField();
  let focused = false;
  rule(pop.el);
  const rows = pop.el.createDiv({ attr: { role: 'menu' } });
  const run = (action: () => unknown) => () => {
    // Check before closing: closing may move focus or unload the view.
    if (!results.current() || pop.isClosed) return;
    pop.close();
    if (results.current()) void action();
  };
  const { row: reset } = menuRow(rows, {
    icon: 'rotate-ccw',
    name: '',
    onClick: () => {
      if (pop.isClosed || !results.current() || !results.limit() || !results.setLimit(0)) return;
      pop.close();
    },
  });
  function refresh(): void {
    if (pop.isClosed) return;
    if (!results.current()) {
      pop.close();
      return;
    }
    const canWrite = results.canWrite();
    if (!canWrite || !focused) updateField();
    field.disabled = !canWrite;
    const limit = results.limit();
    const disabled = !limit || !canWrite;
    reset.tabIndex = disabled ? -1 : 0;
    reset.setAttr('aria-disabled', String(disabled));
    reset
      .querySelector('.buba-menu-row-name')
      ?.setText(limit ? t('resultsShowAllCount', { count: results.total() }) : t('resultsShowAll'));
  }
  field.addEventListener('input', () => {
    if (pop.isClosed || !results.current()) return;
    const limit = readLimit(field.value);
    const invalid = limit === null;
    field.classList.toggle('mod-error', invalid);
    field.setAttr('aria-invalid', String(invalid));
    if (!invalid && limit !== null) results.setLimit(limit);
    refresh();
  });
  field.addEventListener('focus', () => {
    focused = true;
  });
  field.addEventListener('blur', () => {
    focused = false;
  });
  field.addEventListener('keydown', (event) => {
    if (event.isComposing || event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    pop.close();
  });
  const { row: copy } = menuRow(rows, {
    icon: 'copy',
    name: t('resultsCopy'),
    onClick: run(() => results.copy()),
  });
  menuRow(rows, { icon: 'file-down', name: t('exportCsv'), onClick: run(exportCsv) });
  for (const action of results.actions) {
    const { row } = menuRow(rows, {
      name: action.getName?.() ?? action.name ?? '',
      icon: action.icon,
      onClick: run(() => action.callback()),
    });
    row.toggleClass('mod-destructive', !!action.destructive);
  }
  refresh();
  pop.reposition();
  if (!Platform.isPhone) focusSearch(field.disabled ? copy : field);
  return { close: () => pop.close(), refresh };
}
