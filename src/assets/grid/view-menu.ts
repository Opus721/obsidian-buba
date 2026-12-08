// The grid's settings have one summary page and one level of choices. Commands and the toolbar update the
// same GridViewState; this menu owns only its current page and focus.
import { Platform } from 'obsidian';
import { t } from '../../core/i18n/dict/grid.ts';
import { nextGridState, type GridViewState } from '../../core/layout/view-state.ts';
import { Popover } from '../../platform/bases/ui/popover.ts';
import { menuRow, windowHead } from '../../platform/ui/menu-row.ts';
import { rule } from '../../platform/ui/rule.ts';
import type { ToolbarContext } from './toolbar.ts';
import './view-menu.css';

type SettingsKey = 'sort' | 'dir' | 'thenSort' | 'thenDir' | 'layout' | 'fit';
type Choice = { label: string; patch: Partial<GridViewState>; selected: boolean; disabled?: boolean };
const DIRS = { asc: 'ascending', desc: 'descending' } as const;
const LAYOUTS = {
  uniform: 'layoutUniform',
  justified: 'layoutJustified',
  waterfall: 'layoutWaterfall',
} as const;
const FITS = { contain: 'fitContain', cover: 'fitCover' } as const;

interface ViewMenuOptions {
  anchor: HTMLElement | DOMRect;
  state: GridViewState;
  ctx: ToolbarContext;
  setGridState: (patch: Partial<GridViewState>) => void;
  fileType?: () => void;
  sizePanel?: (
    parent: HTMLElement,
    state: GridViewState,
    apply: (patch: Partial<GridViewState>) => void,
  ) => void;
}

export function openGridViewMenu({
  anchor,
  state,
  ctx,
  setGridState,
  fileType,
  sizePanel,
}: ViewMenuOptions): Popover {
  const menu = new Popover(ctx.app, anchor, 'buba-grid-view-menu', 320);
  if ('focus' in anchor) menu.backTo = anchor;
  menu.el.setAttr('role', 'dialog');
  menu.el.setAttr('aria-label', t('viewAndSort'));
  menu.el.tabIndex = -1;

  let now = state;
  const apply = (patch: Partial<GridViewState>): void => {
    now = nextGridState(now, patch);
    setGridState(patch);
  };
  const label = (key: SettingsKey): string => {
    switch (key) {
      case 'sort':
        return t('menuSortBy');
      case 'dir':
        return t('menuDirection');
      case 'thenSort':
        return t('menuThenBy');
      case 'thenDir':
        return t('menuThenDirection');
      case 'layout':
        return t('menuLayout');
      case 'fit':
        return t('menuFit');
    }
  };
  const keys = ctx.assets.sortKeys();
  const primary = (): string => (keys.some((key) => key.id === now.sort) ? now.sort : 'created');
  const secondary = (): string => (keys.some((key) => key.id === now.thenSort) ? now.thenSort : 'none');
  const value = (key: SettingsKey): string => {
    switch (key) {
      case 'sort':
        return keys.find((key) => key.id === primary())?.title ?? t('sortCreated');
      case 'thenSort':
        return keys.find((key) => key.id === secondary())?.title ?? t('thenNone');
      case 'dir':
      case 'thenDir':
        return t(DIRS[now[key]]);
      case 'layout':
        return t(LAYOUTS[now.layout]);
      case 'fit':
        return t(FITS[now.fit]);
    }
  };
  const choices = (key: SettingsKey): Choice[] => {
    switch (key) {
      case 'sort':
        return keys.map(({ id, title }) => ({
          label: title,
          patch: { sort: id },
          selected: id === primary(),
          disabled: id === secondary(),
        }));
      case 'thenSort':
        return [
          { label: t('thenNone'), patch: { thenSort: 'none' }, selected: secondary() === 'none' },
          ...keys.map(({ id, title }) => ({
            label: title,
            patch: { thenSort: id },
            selected: id === secondary(),
            disabled: id === primary(),
          })),
        ];
      case 'dir':
      case 'thenDir':
        return (['asc', 'desc'] as const).map((dir) => ({
          label: t(DIRS[dir]),
          patch: { [key]: dir },
          selected: now[key] === dir,
        }));
      case 'layout':
        return (['uniform', 'justified', 'waterfall'] as const).map((layout) => ({
          label: t(LAYOUTS[layout]),
          patch: { layout },
          selected: now.layout === layout,
        }));
      case 'fit':
        return (['contain', 'cover'] as const).map((fit) => ({
          label: t(FITS[fit]),
          patch: { fit },
          selected: now.fit === fit,
        }));
    }
  };
  const actions = (): HTMLElement[] => [
    ...menu.el.querySelectorAll<HTMLElement>('.buba-menu-row[tabindex="0"]'),
  ];
  const focus = (target?: HTMLElement): void => {
    if (!Platform.isPhone) (target ?? menu.el).focus({ preventScroll: true });
  };
  const head = (title: string, back?: () => void): HTMLElement => {
    menu.el.empty();
    windowHead(menu.el, { title, ...(back && { back }) });
    rule(menu.el);
    return menu.el.createDiv({ cls: 'buba-grid-view-menu-rows', attr: { role: 'menu' } });
  };
  const layout = (): void => {
    menu.el.scrollTop = 0;
    menu.reposition();
  };
  const drawRoot = (returnTo?: SettingsKey | 'size' | 'deep' | 'showNames'): void => {
    const rows = head(t('viewAndSort'));
    const toggle = (key: 'deep' | 'showNames', title: string): void => {
      const on = now[key];
      const { row } = menuRow(rows, {
        name: title,
        onClick: () => {
          apply({ [key]: !on });
          drawRoot(key);
        },
      });
      row.dataset.setting = key;
      row.setAttr('role', 'menuitemcheckbox');
      row.setAttr('aria-checked', String(on));
      row.createSpan({
        cls: on ? 'checkbox-container is-enabled' : 'checkbox-container',
        attr: { 'aria-hidden': 'true' },
      });
    };
    if (now.folder !== null && ctx.sourceTitle() === null) toggle('deep', t('includeSubfolders'));
    const setting = (key: SettingsKey): void => {
      const { row } = menuRow(rows, {
        name: label(key),
        value: value(key),
        mark: 'arrow',
        onClick: () => drawChoices(key),
      });
      row.dataset.setting = key;
    };
    for (const key of ['sort', 'dir', 'thenSort'] as const) setting(key);
    if (secondary() !== 'none') setting('thenDir');
    setting('layout');
    if (now.layout === 'uniform') setting('fit');
    toggle('showNames', t('showFileNames'));
    if (fileType || sizePanel || ctx.look?.own) {
      rule(rows);
      if (fileType)
        menuRow(rows, {
          name: t('fileTypeItem'),
          onClick: () => {
            menu.close();
            fileType();
          },
        });
      if (sizePanel) {
        const { row } = menuRow(rows, {
          name: t('tileSize'),
          value: String(now.size),
          mark: 'arrow',
          onClick: () => {
            const content = head(t('tileSize'), () => drawRoot('size'));
            content.removeAttribute('role');
            sizePanel(content, now, apply);
            layout();
            focus(content.querySelector<HTMLElement>('input') ?? undefined);
          },
        });
        row.dataset.setting = 'size';
      }
      const look = ctx.look;
      if (look?.own) {
        menuRow(rows, {
          name: t('lookReset'),
          icon: 'rotate-ccw',
          onClick: () => {
            menu.close();
            look.reset();
          },
        });
        menuRow(rows, {
          name: t('lookMakeDefault'),
          icon: 'copy-check',
          onClick: () => {
            menu.close();
            look.makeCommon();
          },
        });
      }
    }
    layout();
    focus(
      returnTo ? (rows.querySelector<HTMLElement>(`[data-setting="${returnTo}"]`) ?? undefined) : undefined,
    );
  };
  const drawChoices = (key: SettingsKey): void => {
    const rows = head(label(key), () => drawRoot(key));
    let current: HTMLElement | undefined;
    for (const option of choices(key)) {
      const { row } = menuRow(rows, {
        name: option.label,
        mark: option.selected ? 'check' : null,
        ...(option.disabled
          ? {}
          : {
              onClick: () => {
                if (!option.selected) apply(option.patch);
                drawRoot(key);
              },
            }),
      });
      row.setAttr('role', 'menuitemradio');
      row.setAttr('aria-checked', String(option.selected));
      if (option.disabled) row.setAttr('aria-disabled', 'true');
      if (option.selected) current = row;
    }
    layout();
    focus(current ?? actions()[0]);
  };
  menu.el.addEventListener('keydown', (evt) => {
    if (evt.defaultPrevented || evt.isComposing || evt.altKey || evt.ctrlKey || evt.metaKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(evt.key)) return;
    if ((evt.target as HTMLElement).matches('input')) return;
    const rows = actions();
    if (!rows.length) return;
    evt.preventDefault();
    const at = rows.indexOf(evt.target as HTMLElement);
    const next =
      evt.key === 'Home'
        ? 0
        : evt.key === 'End'
          ? rows.length - 1
          : evt.key === 'ArrowDown'
            ? (at + 1) % rows.length
            : at < 0
              ? rows.length - 1
              : (at - 1 + rows.length) % rows.length;
    rows[next]?.focus();
  });
  drawRoot();
  return menu;
}
