// The ordinary property picker: Popover supplies desktop positioning, keyboard scope and the phone sheet.
import type { App, TFile } from 'obsidian';
import type { MilestoneItem, MilestoneRef, MilestoneService } from '../milestone-contract.ts';
import { t } from '../../../core/i18n/dict/bases-milestones.ts';
import { sameMilestoneRef } from '../../../core/bases/milestone.ts';
import { milestoneLabel } from './milestone-label.ts';
import {
  focusSearch,
  menuRow,
  optionActions,
  pickerKeys,
  popHeader,
  Popover,
  valuePickerSearch,
} from './popover.ts';

export interface MilestonePickerOptions {
  app: App;
  anchor: HTMLElement;
  service: MilestoneService;
  task: MilestoneRef;
  open(file: TFile): void;
  openProject(project: MilestoneRef): void;
  chooseProject(): void;
  date(item: MilestoneItem): string;
  done(): void;
}

/** One selection, scoped to the task's project. Every write uses the snapshot actually shown to the person. */
export function openMilestonePicker(opts: MilestonePickerOptions): Popover {
  const pop = new Popover(opts.app, opts.anchor, 'buba-base-picker buba-base-value-picker', 340);
  pop.backTo = opts.anchor;
  let closed = false;
  let busy = false;
  pop.onClose = () => {
    closed = true;
    opts.done();
  };
  const draw = (failed = false): void => {
    if (closed) return;
    pop.el.empty();
    popHeader(pop.el, t('choose'));
    if (failed) pop.el.createDiv({ cls: 'buba-base-pop-hint', text: t('changed') });
    const current = opts.service.currentForTask(opts.task);
    if (current.kind === 'held') {
      pop.el.createDiv({ cls: 'buba-base-pop-hint', text: current.display || t('unavailable') });
      return;
    }
    if (!current.project) {
      pop.el.createDiv({ cls: 'buba-base-pop-hint', text: t('chooseProjectFirst') });
      if (!current.readonly)
        menuRow(pop.el, { icon: 'folder', label: t('chooseProject') }, () => {
          pop.close();
          opts.chooseProject();
        });
      return;
    }
    const project = current.project;
    const snapshot = opts.service.listForProject(project);
    if (snapshot.kind === 'held') {
      pop.el.createDiv({ cls: 'buba-base-pop-hint', text: t('unavailable') });
      return;
    }
    const readonly = current.readonly || snapshot.readonly;
    const selected = current.kind === 'value' ? current.value : null;
    const input = valuePickerSearch(pop.el, t('search'), (head) => {
      if (!selected) return;
      const value = menuRow(head, { icon: 'external-link', label: selected.title }, () => {
        pop.close();
        opts.open(selected.file);
      });
      if (selected.archived) value.createSpan({ cls: 'buba-base-pop-value', text: t('archived') });
      return value;
    });
    const list = pop.el.createDiv({ cls: 'buba-base-picker-list' });
    const choose = async (item: MilestoneItem | null): Promise<void> => {
      if (busy || readonly || closed) return;
      busy = true;
      pop.el.setAttr('aria-busy', 'true');
      try {
        await opts.service.assign(opts.task, item?.ref ?? null, {
          expected: current.expected,
          ...(item ? { stageExpected: item.expected } : {}),
        });
        pop.close();
      } catch {
        // The writer keeps the current row intact on conflict; a second choice uses a fresh snapshot.
        busy = false;
        pop.el.removeAttribute('aria-busy');
        draw(true);
      }
    };
    const keys = pickerKeys(input, list, '.buba-base-pop-row', {
      scrollResults: true,
      first: '[data-current="true"]',
      skip: (row) => row.getAttribute('aria-disabled') === 'true',
    });
    const render = (): void => {
      list.empty();
      const query = input.value.trim().toLocaleLowerCase();
      if (!query) {
        const none = menuRow(
          list,
          { icon: 'minus', label: t('none'), checked: !selected, disabled: readonly },
          () => void choose(null),
        );
        none.addClass('buba-base-picker-choice');
        if (!selected) none.setAttr('data-current', 'true');
      }
      const active = snapshot.items.filter((item) => !item.archived);
      const items = active.filter((item) => item.title.toLocaleLowerCase().includes(query));
      for (const item of items) {
        const label = milestoneLabel(item, active, (stage) => opts.date(stage));
        const row = menuRow(
          list,
          {
            icon: 'diamond',
            label: item.title,
            value: label.date || label.id,
            checked: sameMilestoneRef(item.ref, selected?.ref ?? null),
            disabled: readonly,
          },
          () => void choose(item),
        );
        row.addClass('buba-base-picker-choice');
        if (label.date && label.id) row.createSpan({ cls: 'buba-base-pop-value', text: label.id });
        row.setAttr('data-milestone', item.ref.rowId);
        if (sameMilestoneRef(item.ref, selected?.ref ?? null)) row.setAttr('data-current', 'true');
        optionActions(row, t('openMilestone'), () => {
          pop.close();
          opts.open(item.file);
        });
      }
      if (!items.length)
        list.createDiv({ cls: 'buba-base-pop-hint', text: active.length ? t('nothingFound') : t('empty') });
      keys();
    };
    input.addEventListener('input', render);
    render();
    if (!snapshot.items.some((item) => !item.archived))
      menuRow(pop.el, { icon: 'external-link', label: t('openProject') }, () => {
        pop.close();
        opts.openProject(project);
      });
    focusSearch(input);
  };
  draw();
  return pop;
}
