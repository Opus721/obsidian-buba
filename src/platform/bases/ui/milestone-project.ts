// The full project list and title-only creation use the existing picker and confirmation components.
import { Notice, setIcon, type App, type Menu, type TFile } from 'obsidian';
import type { MilestoneItem, MilestoneRef, MilestoneService } from '../milestone-contract.ts';
import { t } from '../../../core/i18n/dict/bases-milestones.ts';
import { t as tb } from '../../../core/i18n/dict/bases.ts';
import { sameMilestoneRef } from '../../../core/bases/milestone.ts';
import { milestoneLabel } from './milestone-label.ts';
import { createLine } from '../../ui/create-line.ts';
import { confirm } from './confirm.ts';
import { focusSearch, menuRow, optionActions, pickerKeys, popHeader, Popover } from './popover.ts';

export interface MilestoneProjectOptions {
  app: App;
  anchor: HTMLElement;
  project: MilestoneRef;
  service: MilestoneService;
  open(file: TFile): void;
  date(item: MilestoneItem): string;
  done(): void;
}

export interface MilestoneStageActions {
  app: App;
  service: MilestoneService;
  item: MilestoneItem;
  close(): void;
  changed(): void;
  removed?(): void;
}

/** Project-owned links augment the native link menu without replacing its navigation actions. */
export const projectMilestoneMenus = new WeakMap<HTMLElement, (menu: Menu) => void>();

function confirmEmptyMilestoneRemoval(
  opts: Omit<MilestoneStageActions, 'close'>,
  stillAllowed?: () => boolean,
): void {
  const { app, service, item } = opts;
  confirm(app, t('removeConfirm', { title: item.title }), [t('removeHint')], t('remove'), () => {
    if (stillAllowed && !stillAllowed()) return void new Notice(t('failed'));
    void service
      .removeEmpty(item.ref, { expected: item.expected })
      .then((receipt) => {
        if (receipt.changed && opts.removed) opts.removed();
        else opts.changed();
      })
      .catch(() => new Notice(t('failed')));
  });
}

function changeMilestoneArchiveState(
  opts: Pick<MilestoneStageActions, 'service' | 'item' | 'changed'>,
): void {
  const { item, service } = opts;
  const operation = item.archived
    ? service.restore(item.ref, { expected: item.expected })
    : service.archive(item.ref, { expected: item.expected });
  void operation.then(opts.changed).catch(() => new Notice(t('failed')));
}

export function projectMilestoneMenu(
  opts: Pick<MilestoneProjectOptions, 'app' | 'service' | 'project' | 'done'>,
  item: MilestoneItem,
): (menu: Menu) => void {
  // The project list checks both project and catalogue permissions. The item's token also protects
  // against changes while its menu or confirmation is open.
  const writable = (): MilestoneItem | undefined => {
    const snapshot = opts.service.listForProject(opts.project, { includeArchived: true });
    if (snapshot.kind !== 'ready' || snapshot.readonly) return;
    return snapshot.items.find((stage) => sameMilestoneRef(stage.ref, item.ref));
  };
  return (menu) => {
    const current = writable();
    if (!current) return;
    const actions = { app: opts.app, service: opts.service, item: current, changed: opts.done };
    menu.addItem((action) =>
      action
        .setTitle(t(current.archived ? 'restore' : 'archive'))
        .setIcon(current.archived ? 'archive-restore' : 'archive')
        .onClick(() => {
          if (writable()) changeMilestoneArchiveState(actions);
        }),
    );
    if (current.counts.total) {
      menu.addItem((action) => action.setTitle(t('removeHasTasks')).setIcon('trash-2').setDisabled(true));
    } else {
      menu.addItem((action) =>
        action
          .setTitle(tb('itemDelete'))
          .setIcon('trash-2')
          .setWarning(true)
          .onClick(() => confirmEmptyMilestoneRemoval(actions, () => writable()?.counts.total === 0)),
      );
    }
  };
}

/** The guarded actions in a project's full list and the stage's own card menu. */
export function milestoneStageActions(parent: HTMLElement, opts: MilestoneStageActions): void {
  const item = opts.item;
  menuRow(
    parent,
    { icon: item.archived ? 'archive-restore' : 'archive', label: t(item.archived ? 'restore' : 'archive') },
    () => {
      opts.close();
      changeMilestoneArchiveState(opts);
    },
  );
  if (item.counts.total === 0)
    menuRow(parent, { icon: 'trash-2', label: t('remove'), danger: true }, () => {
      opts.close();
      confirmEmptyMilestoneRemoval(opts);
    });
}

export function openMilestoneCreate(opts: MilestoneProjectOptions): Popover {
  const pop = new Popover(opts.app, opts.anchor, 'buba-base-picker', 340);
  let closed = false;
  pop.onClose = () => {
    closed = true;
    opts.done();
  };
  pop.backTo = opts.anchor;
  popHeader(pop.el, t('create'));
  const snapshot = opts.service.listForProject(opts.project);
  if (snapshot.kind === 'held' || snapshot.readonly) {
    pop.el.createDiv({ cls: 'buba-base-pop-hint', text: t('unavailable') });
    return pop;
  }
  const { input: name, button } = createLine(pop.el, t('createAction'), t('title'), () => void create());
  button.disabled = true;
  const hint = pop.el.createDiv({ cls: 'buba-base-pop-hint' });
  hint.hide();
  let busy = false;
  const create = async (): Promise<void> => {
    const title = name.value.trim();
    if (!title || busy) return;
    busy = true;
    button.disabled = true;
    try {
      const receipt = await opts.service.createForProject(opts.project, {
        title,
        expected: snapshot.expected,
      });
      if (closed) return;
      const now = opts.service.listForProject(opts.project, { includeArchived: true });
      const created =
        now.kind === 'ready' && now.items.find((item) => sameMilestoneRef(item.ref, receipt.ref ?? null));
      pop.close();
      if (created) opts.open(created.file);
    } catch {
      busy = false;
      button.disabled = false;
      hint.show();
      hint.setText(t('failed'));
    }
  };
  name.addEventListener('input', () => {
    button.disabled = busy || !name.value.trim();
  });
  name.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    void create();
  });
  focusSearch(name);
  return pop;
}

export function openProjectMilestones(opts: MilestoneProjectOptions): Popover {
  const pop = new Popover(opts.app, opts.anchor, 'buba-base-picker buba-base-rel-picker', 360);
  let closed = false;
  pop.onClose = () => {
    closed = true;
    opts.done();
  };
  pop.backTo = opts.anchor;
  let archived = false;
  const draw = (): void => {
    if (closed) return;
    pop.el.empty();
    popHeader(pop.el, t('milestones'));
    const snapshot = opts.service.listForProject(opts.project, { includeArchived: true });
    if (snapshot.kind === 'held') {
      pop.el.createDiv({ cls: 'buba-base-pop-hint', text: t('unavailable') });
      return;
    }
    const input = pop.el.createEl('input', {
      cls: 'buba-base-picker-input',
      attr: { placeholder: t('search') },
    });
    const choices = pop.el.createDiv({ cls: 'buba-milestone-choices' });
    const list = choices.createDiv({ cls: 'buba-base-picker-list' });
    const keys = pickerKeys(input, choices, '.buba-base-pop-row');
    const actions = (anchor: HTMLElement, item: MilestoneItem): void => {
      const menu = new Popover(opts.app, anchor, 'buba-base-menu');
      milestoneStageActions(menu.el, {
        app: opts.app,
        service: opts.service,
        item,
        close: () => menu.close(),
        changed: draw,
      });
    };
    const render = (): void => {
      list.empty();
      const query = input.value.trim().toLocaleLowerCase();
      const visible = snapshot.items.filter((item) => archived || !item.archived);
      const items = visible.filter((item) => item.title.toLocaleLowerCase().includes(query));
      for (const item of items) {
        const row = menuRow(
          list,
          { icon: 'diamond', label: item.title, value: String(item.counts.total) },
          () => {
            pop.close();
            opts.open(item.file);
          },
        );
        row.addClass('buba-milestone-choice');
        const label = milestoneLabel(item, visible, (stage) => opts.date(stage));
        if (label.date) row.createSpan({ cls: 'buba-base-pop-value', text: label.date });
        if (label.id) row.createSpan({ cls: 'buba-base-pop-value', text: label.id });
        if (item.archived) row.createSpan({ cls: 'buba-base-pop-value', text: t('archived') });
        row.dataset.bubaOpen = item.file.path;
        if (!snapshot.readonly) {
          projectMilestoneMenus.set(row, projectMilestoneMenu({ ...opts, done: draw }, item));
          optionActions(row, t('milestone'), (anchor) => actions(anchor, item));
        }
      }
      if (!items.length)
        list.createDiv({ cls: 'buba-base-pop-hint', text: query ? t('nothingFound') : t('empty') });
      keys();
    };
    input.addEventListener('input', render);
    const toggle = menuRow(
      choices,
      { icon: 'archive', label: t('showArchived'), checked: archived },
      (row) => {
        archived = !archived;
        row.setAttr('aria-pressed', String(archived));
        const mark = row.querySelector<HTMLElement>('.buba-base-pop-mark, .buba-base-pop-check')!;
        mark.toggleClass('buba-base-pop-mark', !archived);
        mark.toggleClass('buba-base-pop-check', archived);
        mark.empty();
        if (archived) setIcon(mark, 'check');
        render();
        row.focus({ preventScroll: true });
      },
    );
    toggle.setAttr('aria-pressed', String(archived));
    if (!snapshot.readonly)
      menuRow(choices, { icon: 'plus', label: t('create') }, () => {
        pop.close();
        openMilestoneCreate(opts);
      });
    render();
    focusSearch(input);
  };
  draw();
  return pop;
}
