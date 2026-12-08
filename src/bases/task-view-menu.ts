import { Notice, type App } from 'obsidian';
import { TITLE_PROP, TYPE_ICONS, type FieldSchema } from '../core/bases/fields.ts';
import { tasksLink } from '../core/bases/screens.ts';
import { countRules } from '../core/bases/filter-tree.ts';
import { parseGroupPrefs, type GroupPrefs } from '../core/bases/groups.ts';
import { pinColumnsOf } from '../core/bases/list-plan.ts';
import { aroundTitle } from '../core/bases/order.ts';
import { subitemsMode } from '../core/bases/subitems.ts';
import {
  TASK_NO_GROUP,
  taskViewFilters,
  taskViewSorts,
  type TaskView,
  type TaskViewCatalog,
  type TaskViewSection,
} from '../core/bases/task-views.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { t as tr } from '../core/i18n/dict/bases-roles.ts';
import type { TaskScreens } from '../platform/bases/screens.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { openFilterEditor, tagValues } from '../platform/bases/ui/filter-panel.ts';
import { prepareSettingsPage } from '../platform/bases/ui/settings-motion.ts';
import { groupMembersRows, groupMethodRow, groupOrderRow } from '../platform/bases/ui/group-settings.ts';
import {
  densityLabel,
  listDensityRows,
  listOpenRows,
  listPinRows,
  OPEN_ICONS,
  openLabel,
} from '../platform/bases/ui/list-settings.ts';
import { listSubitemSettings, subShowLabel, toggleRow } from '../platform/bases/ui/menus.ts';
import { focusSearch, menuRow, pickerKeys, popHeader, Popover } from '../platform/bases/ui/popover.ts';
import { propertyVisibilityRows } from '../platform/bases/ui/property-visibility.ts';
import { viewSortRows } from '../platform/bases/ui/view-sort-rows.ts';
import { rule } from '../platform/ui/rule.ts';
import { taskPropertyKey, taskPropertyOrder, taskPropertyProp } from './task-view-menu-properties.ts';

export interface TaskViewMenuHost {
  store: Pick<TaskScreens['savedViews'], 'snapshot' | 'onChange' | 'update'>;
  catalog(): TaskViewCatalog;
  phone(): boolean;
  hasSubitems?(): boolean;
  databases?(): ReadonlyMap<string, Db>;
  groups?(view: TaskView): readonly TaskViewSection[];
}

type LaunchPage = 'filters' | 'sort';

export function openTaskViewMenu(
  app: App,
  anchor: HTMLElement,
  host: TaskViewMenuHost,
  initial?: LaunchPage,
): Popover {
  const { store } = host;
  const current = (): TaskView =>
    store.snapshot().views.find((view) => view.id === 'mine') ?? { id: 'mine', preset: 'mine' };
  const pop = new Popover(app, anchor, 'buba-base-menu buba-base-settings buba-task-view-menu', 320);
  pop.backTo = anchor;
  let displayed = current();
  let placed = false;

  const page = (fill: (el: HTMLElement) => void, refill = false) => {
    if (pop.isClosed) return;
    const top = refill ? pop.el.scrollTop : 0;
    const present = prepareSettingsPage(pop.el, placed && !refill);
    displayed = current();
    pop.el.empty();
    fill(pop.el);
    pop.el.scrollTop = top;
    pop.place(anchor, placed);
    placed = true;
    present();
  };

  const catalog = host.catalog();
  const fields = catalog.fields;
  const availableFields = (keep?: string) => {
    const { bases } = displayed;
    if (!bases) return fields;
    return fields.filter(
      (field) => field.key === keep || !field.sourceIds || field.sourceIds.some((id) => bases.includes(id)),
    );
  };
  const field = (prop: string) => fields.find((entry) => entry.key === taskPropertyKey(prop));
  const label = (prop: string) => field(prop)?.label ?? tr('taskViewUnavailable');
  const schema = (prop: string): FieldSchema => {
    const f = field(prop);
    const sample = f?.sourceIds?.[0];
    const source = f && sample ? catalog.resolve(sample, f.key) : null;
    return {
      id: prop,
      prop,
      type: f?.type ?? 'text',
      icon: prop === 'base' ? 'database' : undefined,
      label: label(prop),
      options: f?.options,
      people: source?.people,
    };
  };
  const icon = (prop: string) => {
    const field = schema(prop);
    return field.icon ?? TYPE_ICONS[field.type];
  };
  const columns = () =>
    pinColumnsOf(aroundTitle(taskPropertyOrder(displayed, availableFields(), false)).after, schema);
  type ViewPatch = Partial<Omit<TaskView, 'id'>>;
  const saveView = async (patch: ViewPatch): Promise<boolean> => {
    if (pop.isClosed || pop.el.inert) return false;
    const focused = pop.el.ownerDocument.activeElement as HTMLElement | null;
    const expected = Object.fromEntries(
      Object.keys(patch).map((key) => [key, displayed[key as keyof TaskView]]),
    );
    pop.el.inert = true;
    try {
      await store.update('mine', patch, expected);
    } catch (error) {
      new Notice(
        error instanceof Error && error.name === 'TaskViewConflict' ? tr('taskViewChanged') : t('saveFailed'),
      );
      if (JSON.stringify(displayed) !== JSON.stringify(current())) pop.close();
      return false;
    } finally {
      pop.el.inert = false;
      if (
        focused &&
        pop.el.contains(focused) &&
        !pop.isClosed &&
        pop.el.ownerDocument.activeElement === pop.el.ownerDocument.body
      )
        focused.focus({ preventScroll: true });
    }
    displayed = current();
    return true;
  };
  const update = (patch: ViewPatch, next: () => void): void => {
    void saveView(patch)
      .then((saved) => {
        if (saved && !pop.isClosed) next();
      })
      .catch((error: unknown) => console.error('Buba: task settings could not be redrawn', error));
  };
  const backTo = (setting: string) => () => {
    settings();
    const row = pop.el.querySelector<HTMLElement>(`[data-setting="${setting}"]`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  };
  const searchProperties = (el: HTMLElement, resume = '', focus = true, text = t('filterSearchProperty')) => {
    const input = el.createEl('input', {
      cls: 'buba-base-picker-input buba-base-settings-search',
      value: resume,
      attr: { type: 'text', 'aria-label': text, placeholder: text },
    });
    const change = () => {
      const query = input.value.trim().toLowerCase();
      for (const row of el.querySelectorAll<HTMLElement>('.buba-base-pop-row')) {
        if (!row.dataset.keep)
          row.toggleClass('is-filtered-out', !!query && !row.textContent?.toLowerCase().includes(query));
      }
    };
    input.addEventListener('input', change);
    pickerKeys(input, el, '.buba-base-pop-row', {
      skip: (row) =>
        row.hasClass('is-filtered-out') ||
        row.hasClass('is-disabled') ||
        row.hasClass('buba-base-choice-row'),
      pick: (row) => (row.dataset.pick ? row.querySelector<HTMLElement>(row.dataset.pick) : row)?.click(),
    })();
    queueMicrotask(() => {
      if (pop.isClosed || !el.contains(input)) return;
      change();
      if (focus) focusSearch(input);
    });
    return input;
  };
  const props = (phone: boolean, focus?: string, search = '', refill = false) =>
    page((el) => {
      const available = availableFields();
      popHeader(
        el,
        t(phone ? 'phonePropertyVisibility' : 'desktopPropertyVisibility'),
        backTo(phone ? 'phone-visibility' : 'visibility'),
      );
      const input = searchProperties(el, search, !focus);
      const write = (order: string[], focus?: string) =>
        update(phone ? { phone: order.map(taskPropertyKey) } : { desktop: order.map(taskPropertyKey) }, () =>
          props(phone, focus, input.value, true),
        );
      if (phone)
        menuRow(el, { icon: 'monitor', label: t('copyDesktopProperties') }, () =>
          write(taskPropertyOrder(displayed, available, false)),
        ).dataset.keep = 'true';
      propertyVisibilityRows(el, {
        shown: taskPropertyOrder(displayed, available, phone),
        candidates: available.map((field) => taskPropertyProp(field.key)),
        listed: true,
        phone,
        schema,
        labelFor: label,
        icon,
        write,
        pin: {
          value: displayed.listPin ? taskPropertyProp(displayed.listPin) : (displayed.listPin ?? null),
          write: (p) =>
            update({ listPin: p === false ? p : taskPropertyKey(p) }, () =>
              props(phone, undefined, input.value, true),
            ),
        },
      });
      if (focus) {
        Array.from(el.querySelectorAll<HTMLElement>('[data-prop]'))
          .find((row) => row.dataset.prop === focus)
          ?.querySelector<HTMLElement>('.buba-base-drag-handle')
          ?.focus({ preventScroll: true });
      }
    }, refill);
  const filters = () => {
    displayed = current();
    const databases = host.databases?.() ?? new Map<string, Db>();
    const directory = databases.values().next().value?.store.people;
    const sources = (prop: string) =>
      [...databases].flatMap(([id, db]) => {
        const field = catalog.resolve(id, prop);
        return field ? [{ db, field }] : [];
      });
    openFilterEditor(
      {
        app,
        properties: () => availableFields().map((f) => f.key),
        schema,
        label,
        me: () =>
          directory?.me() ?? (catalog.me ? { name: catalog.me, color: 'gray', kind: 'person' } : undefined),
        optionColor: (prop, name) =>
          field(prop)?.options?.find((option) => option.name === name)?.color ?? 'gray',
        personKind: (name) => databases.values().next().value?.personKind(name) ?? 'person',
        tags: (prop) => [...new Set(sources(prop).flatMap(({ db, field }) => tagValues(db, field.prop)))],
        relations: ({ prop }) => {
          const targets = new Map<string, Db>();
          for (const { db, field } of sources(prop)) {
            const target = db.relatedBase(field);
            if (target && !targets.has(target)) targets.set(target, db.other(target));
          }
          if (!targets.size) return null;
          return [...targets].flatMap(([target, db]) =>
            db.rowsOf(target).map((file) => ({
              path: file.path,
              title: db.title(file) || t('untitled'),
              icon: db.rowIcon(file),
            })),
          );
        },
        relationTitle: (path) => {
          const db = databases.values().next().value;
          const file = app.vault.getFileByPath(path);
          return db && file ? db.title(file) || t('untitled') : null;
        },
        filterTree: () => taskViewFilters(displayed),
        setFilterTree: (filterTree) => saveView({ filterTree, filters: undefined }),
      },
      anchor,
      pop,
      { back: initial === 'filters' ? () => pop.close() : backTo('filter'), transition: placed },
    );
  };
  const sort = (refill = false) =>
    page((el) => {
      popHeader(el, t('sort'), initial === 'sort' ? () => pop.close() : backTo('sort'));
      viewSortRows(el, {
        sorts: taskViewSorts(displayed),
        prop: (rule) => rule.prop,
        label,
        icon,
        write: (sorts) => update({ sorts, sort: undefined }, () => sort(true)),
        add: sortBy,
      });
    }, refill);
  const sortBy = () =>
    page((el) => {
      popHeader(el, t('sortBy'), () => {
        sort();
        el.querySelector<HTMLElement>('[data-setting="sort-add"]')?.focus({ preventScroll: true });
      });
      searchProperties(el);
      const sorts = taskViewSorts(displayed);
      for (const f of availableFields().filter((field) => !sorts.some((rule) => rule.prop === field.key)))
        menuRow(el, { icon: icon(f.key), label: f.label }, () =>
          update({ sorts: [...sorts, { prop: f.key, direction: 'ASC' }], sort: undefined }, () => sort()),
        );
    });
  const groupLabel = () =>
    displayed.group === TASK_NO_GROUP
      ? t('none')
      : displayed.group
        ? label(displayed.group)
        : t('templateDefault');
  const group = (refill = false, search = '') =>
    page((el) => {
      const head = popHeader(el, t('group'), backTo('group'));
      const input = searchProperties(el, search, true, t('search'));
      menuRow(el, { icon: 'rows-3', label: t('groupBy'), value: groupLabel(), arrow: true }, groupBy);
      if (displayed.group === TASK_NO_GROUP) return;
      const prop = displayed.group;
      const type = prop ? field(prop)?.type : undefined;
      const currentPrefs = parseGroupPrefs(prop ? displayed.groupPrefs?.[prop] : undefined);
      const prefs = () => currentPrefs;
      const hidden = new Set(currentPrefs.hidden);
      const write = (next: GroupPrefs) => {
        if (prop)
          update({ groupPrefs: { ...displayed.groupPrefs, [prop]: next } }, () =>
            group(el.contains(head), input.value),
          );
      };
      const back = () => group(false, input.value);
      const sections = type ? (host.groups?.(displayed) ?? []) : [];
      const items = sections.flatMap((s) =>
        s.key === undefined
          ? []
          : [
              {
                key: s.key,
                label: (row: HTMLElement) => row.setText(s.label ?? ''),
                count: s.items.length,
                hidden: hidden.has(s.key),
                pinned: false,
              },
            ],
      );
      if (type) {
        groupMethodRow(el, { type, prefs, draw: page, back, write });
        groupOrderRow(el, {
          prefs: prefs(),
          descending: prefs().desc === true,
          allowManual: items.length > 0,
          draw: page,
          back,
          pick: (mode) => {
            const next = { ...prefs(), order: mode === 'manual' ? items.map(({ key }) => key) : [] };
            if (mode !== 'manual') next.desc = mode === 'desc' || undefined;
            write(next);
          },
        });
        if (items.some((item) => item.count === 0) || prefs().hideEmpty)
          toggleRow(el, { icon: 'eye-off', label: t('hideEmptyGroups') }, prefs().hideEmpty, (on) =>
            write({ ...prefs(), hideEmpty: on }),
          );
      }
      toggleRow(
        el,
        { icon: 'separator-horizontal', label: t('groupLines') },
        displayed.groupLines === true,
        (on) => update({ groupLines: on }, () => group(true, input.value)),
      );
      if (items.length) groupMembersRows(el, items, prefs, write);
    }, refill);
  const groupBy = () =>
    page((el) => {
      popHeader(el, t('groupBy'), () => group());
      searchProperties(el);
      menuRow(
        el,
        { icon: 'rotate-ccw', label: t('templateDefault'), checked: displayed.group === undefined },
        () => update({ group: undefined }, () => group()),
      ).dataset.keep = 'true';
      menuRow(el, { icon: 'minus', label: t('none'), checked: displayed.group === TASK_NO_GROUP }, () =>
        update({ group: TASK_NO_GROUP }, () => group()),
      ).dataset.keep = 'true';
      for (const f of availableFields(displayed.group))
        menuRow(el, { icon: icon(f.key), label: f.label, checked: displayed.group === f.key }, () =>
          update({ group: f.key }, () => group()),
        );
    });
  const pin = (refill = false) =>
    page((el) => {
      popHeader(el, t('pinnedColumn'), backTo('pin'));
      listPinRows(el, columns(), displayed.listPin ?? null, label, (picked) =>
        update({ listPin: picked ?? undefined }, () => pin(true)),
      );
    }, refill);
  const density = (refill = false) =>
    page((el) => {
      popHeader(el, t('listDensity'), backTo('density'));
      listDensityRows(el, displayed.listDensity ?? 'medium', (picked) =>
        update({ listDensity: picked }, () => density(true)),
      );
    }, refill);
  const rowsOpen = (refill = false) =>
    page((el) => {
      popHeader(el, t('pageOpenIn'), backTo('open'));
      listOpenRows(el, displayed.openIn ?? 'center', (picked) =>
        update({ openIn: picked }, () => rowsOpen(true)),
      );
    }, refill);
  const subitems = (refill = false) =>
    page((el) => {
      popHeader(el, t('subitemsSettings'), backTo('subitems'));
      const mode = subitemsMode(displayed.subitemsShow, displayed.subitemsInclude);
      listSubitemSettings(el, app, 'list', mode, false, (patch) =>
        update(
          { subitemsShow: patch.show ?? mode.show, subitemsInclude: patch.include ?? mode.include },
          () => subitems(true),
        ),
      );
    }, refill);
  const settings = (refill = false) =>
    page((el) => {
      popHeader(el, t('viewSettings'));
      const body = el.createDiv({ cls: 'buba-base-settings-body' });
      body.createDiv({ cls: 'buba-base-pop-section', text: t('viewSectionShow') });
      const available = availableFields();
      for (const phone of [false, true]) {
        const visible = taskPropertyOrder(displayed, available, phone);
        const row = menuRow(
          body,
          {
            icon: phone ? 'smartphone' : 'eye',
            label: t(
              phone
                ? host.phone()
                  ? 'phonePropertyVisibility'
                  : 'phoneFields'
                : 'desktopPropertyVisibility',
            ),
            value: phone ? visible.filter((p) => p !== TITLE_PROP).length : visible.length,
            arrow: true,
          },
          () => props(phone),
        );
        row.dataset.setting = phone ? 'phone-visibility' : 'visibility';
        if (phone) row.addClass('buba-base-phone-fields-setting', 'buba-menu-option-lines');
      }
      const filterCount = countRules(taskViewFilters(displayed));
      menuRow(
        body,
        {
          icon: 'list-filter',
          label: t('filter'),
          value: filterCount || undefined,
          arrow: true,
        },
        filters,
      ).setAttr('data-setting', 'filter');
      const sorts = taskViewSorts(displayed);
      menuRow(
        body,
        {
          icon: 'arrow-up-down',
          label: t('sort'),
          value: sorts.length || undefined,
          arrow: true,
        },
        () => sort(),
      ).setAttr('data-setting', 'sort');
      menuRow(body, { icon: 'rows-3', label: t('group'), value: groupLabel(), arrow: true }, () =>
        group(),
      ).dataset.setting = 'group';
      body.createDiv({ cls: 'buba-base-pop-section', text: t('viewSectionLook') });
      const listPin = displayed.listPin;
      if (!host.phone()) {
        if (columns().length)
          menuRow(
            body,
            {
              icon: 'pin',
              label: t('pinnedColumn'),
              value: listPin === false ? t('none') : !listPin ? t('pinAuto') : label(listPin),
              arrow: true,
            },
            () => pin(),
          ).dataset.setting = 'pin';
        menuRow(
          body,
          {
            icon: 'align-justify',
            label: t('listDensity'),
            value: densityLabel(displayed.listDensity ?? 'medium'),
            arrow: true,
          },
          () => density(),
        ).dataset.setting = 'density';
        toggleRow(
          body,
          { icon: 'mouse-pointer', label: t('listHoverReveal') },
          displayed.listHoverReveal !== false,
          (on) => update({ listHoverReveal: on }, () => settings(true)),
        );
      }
      toggleRow(
        body,
        { icon: 'smartphone', label: t('phoneTwoLines') },
        displayed.phoneTwoLines === true,
        (on) => update({ phoneTwoLines: on }, () => settings(true)),
      );
      if (!host.phone()) {
        const openIn = displayed.openIn ?? 'center';
        menuRow(
          body,
          { icon: OPEN_ICONS[openIn], label: t('pageOpenIn'), value: openLabel(openIn), arrow: true },
          () => rowsOpen(),
        ).dataset.setting = 'open';
      }
      if (host.hasSubitems?.())
        menuRow(
          body,
          {
            icon: 'list-tree',
            label: t('subItems'),
            value: subShowLabel(displayed.subitemsShow ?? 'nested'),
            arrow: true,
          },
          () => subitems(),
        ).dataset.setting = 'subitems';
      rule(body);
      body.createDiv({ cls: 'buba-base-pop-section', text: t('mobileActions') });
      menuRow(body, { icon: 'link', label: tr('screenCopyLink') }, () => {
        pop.close();
        void navigator.clipboard.writeText(tasksLink(app.vault.getName())).then(
          () => new Notice(t('linkCopied')),
          (e: unknown) => new Notice(t('copyFailed', { error: String(e) })),
        );
      }).dataset.setting = 'copy-link';
      menuRow(body, { icon: 'rotate-ccw', label: tr('taskViewReset') }, () =>
        update(
          {
            desktop: undefined,
            phone: undefined,
            sort: undefined,
            sorts: undefined,
            group: undefined,
            groupPrefs: undefined,
            filterTree: undefined,
            filters: undefined,
            listDensity: undefined,
            listHoverReveal: undefined,
            phoneTwoLines: undefined,
            listPin: undefined,
            groupLines: undefined,
            subitemsShow: undefined,
            subitemsInclude: undefined,
            openIn: undefined,
          },
          () => settings(true),
        ),
      );
    }, refill);

  // A rule index or a drag gap belongs to the settings displayed when the menu opened.
  pop.onClose = store.onChange(() => {
    if (!pop.el.inert && JSON.stringify(displayed) !== JSON.stringify(current())) pop.close();
  });
  if (initial === 'filters') filters();
  else if (initial === 'sort') sort();
  else settings();
  return pop;
}
