import { Platform, Scope, setIcon, type App } from 'obsidian';
import { noteKey, type FieldSchema } from '../core/bases/fields.ts';
import { optionsBySet, pickValue } from '../core/bases/labels.ts';
import { TEXT_LIMIT } from '../core/bases/limits.ts';
import type { PageLayout } from '../core/bases/page.ts';
import { fitsType } from '../core/bases/fits.ts';
import { parseLink } from '../core/bases/links.ts';
import { peopleOptions } from '../core/bases/people.ts';
import { SERVICE_KEYS, type Frontmatter } from '../core/bases/row.ts';
import {
  PRIORITIES,
  STATUS_GROUPS,
  groupLabel,
  groupOf,
  parsePriority,
  priorityLabel,
  statusLook,
  statusOption,
  toggledStatus,
} from '../core/bases/status.ts';
import { cleanTag, tagChoices, tagList } from '../core/bases/tags.ts';
import { editInput, editOutcome, splitLinks, textValues } from '../core/bases/values.ts';
import { t } from '../core/i18n/dict/bases.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { optionLabel, renderStoredValue } from '../platform/bases/ui/cells.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { standaloneDb } from '../platform/bases/ui/foreign.ts';
import { renderIcon } from '../platform/bases/ui/icon.ts';
import { renderRelationRows, storedRelationRows } from '../platform/bases/ui/relation-page.ts';
import { createPinnedPropertyValue, renderPagePropertyLabel } from './page-property.ts';
import { renderPinnedLabels } from './pinned-value.ts';
import { orderedPickerRows, pickable, pickerGroups } from '../platform/bases/ui/picker-rows.ts';
import { focusSearch, pickerKeys, Popover } from '../platform/bases/ui/popover.ts';
import { openRepeatValuePicker } from '../platform/bases/ui/repeat-cell.ts';
import {
  priorityMark,
  statusMark,
  renderStatusValue,
  renderPriorityValue,
} from '../platform/bases/ui/status-cell.ts';
import { pressByKeys } from '../platform/ui/press-by-keys.ts';
import { renderRelationChip } from '../platform/ui/chip.ts';
import { openDraftDatePicker } from './mine-draft-date.ts';
import { draftFieldKey, draftInputErrors, type InvalidDraftInput } from './mine-draft-validity.ts';
export {
  hasInvalidMineDraftField,
  invalidMineDraftIssue,
  invalidMineDraftProperty,
} from './mine-draft-validity.ts';
import './mine-draft-fields.css';

interface DraftFieldsModel {
  baseId: string | null;
  fields: readonly FieldSchema[];
  values: Frontmatter;
  store: BasesStore;
  editableKey(field: FieldSchema): string | null;
  setValue(field: FieldSchema, value: unknown): void;
  setDateEnd(field: FieldSchema, value: unknown): void;
}

interface DraftField {
  db: Db;
  field: FieldSchema;
  read: () => unknown;
  write: (value: unknown) => void;
}

interface Choice {
  key: string;
  label: string;
  group?: string;
  queryAlias?: string;
  current?: () => boolean;
  draw?(parent: HTMLElement): unknown;
}

interface ChoicePicker {
  choices(query: string): Choice[];
  read(): string[];
  choose(current: string[], value: string): string[];
  write(values: string[]): void;
  multi?: boolean;
  placeholder?: string;
}

const isProperty = (field: FieldSchema) => {
  const key = noteKey(field.prop);
  return (
    field.type !== 'title' && (!key || !SERVICE_KEYS.has(key) || ['created', 'edited'].includes(field.type))
  );
};

const canRenderInput = (type: FieldSchema['type']) =>
  type === 'text' || type === 'number' || type === 'url' || type === 'email' || type === 'phone';

export function mineDraftPropertyOrder(model: DraftFieldsModel, db: Db): string[] {
  const props = new Set(model.fields.filter(isProperty).map((field) => field.prop));
  return [...new Set([...db.view.getOrder().filter((prop) => props.has(prop)), ...props])];
}

export function renderMineDraftFields(
  app: App,
  host: HTMLElement,
  model: DraftFieldsModel,
  sourceDb?: Db,
): () => void {
  if (!model.baseId) return () => {};
  const db =
    sourceDb?.baseId === model.baseId ? sourceDb : standaloneDb(app, model.store, model.baseId, () => {});
  const properties = host.createDiv({ cls: 'buba-base-page-props' });
  const list = properties.createDiv({ cls: 'buba-base-page-proplist' });
  host.closest('.buba-base-page')?.toggleClass('no-prop-icons', !db.pageLayout().propIcons);
  const close = renderMineDraftFieldRows(app, list, model, db, mineDraftPropertyOrder(model, db));
  return () => {
    close();
    properties.remove();
  };
}

/** A draft owns its edits. Its source Db supplies the same property labels, formatting and lookup as a saved page. */
export function renderMineDraftFieldRows(
  app: App,
  list: HTMLElement,
  model: DraftFieldsModel,
  db: Db,
  props: readonly string[],
  pinned?: PageLayout,
  scope: Scope = app.scope,
): () => void {
  const baseId = model.baseId;
  if (db.baseId !== baseId || !baseId) return () => {};
  const byProp = new Map(model.fields.filter(isProperty).map((field) => [field.prop, field]));
  const rows: HTMLElement[] = [];
  const focusedEditors = new Set<() => void>();
  let active = true;
  let picker: Popover | null = null;
  const inputDrafts = draftInputErrors(model);
  const current = () => active && model.baseId === baseId;
  const labels = !pinned || (pinned.pinnedLayout !== 'wrap' && pinned.labels);
  for (const prop of props) {
    const field = byProp.get(prop);
    if (!field) continue;
    const key = noteKey(prop);
    const name = db.displayName(prop);
    const row = list.createDiv({ cls: pinned ? 'buba-base-page-hprop' : 'buba-base-page-prop' });
    rows.push(row);
    if (labels)
      renderPagePropertyLabel(row, db, prop, pinned ? 'buba-base-page-hlabel' : 'buba-base-page-label');
    const value = pinned
      ? createPinnedPropertyValue(row, db, prop, pinned)
      : row.createDiv({ cls: 'buba-base-page-value', attr: { 'data-prop': prop } });
    const zone = pinned ? row : value;
    const config: DraftField = {
      db,
      field,
      read: () => {
        const values = model.values;
        return key && Object.hasOwn(values, key) ? values[key] : undefined;
      },
      write: (next) => {
        if (current() && model.editableKey(field)) model.setValue(field, next);
      },
    };
    const edit = model.editableKey(field);
    if (field.type === 'checkbox') {
      value.addClass(edit ? 'is-editable' : 'is-readonly');
      const box = value.createEl('input', {
        type: 'checkbox',
        cls: 'buba-base-check buba-base-property-check buba-square-check',
        attr: { 'aria-label': name },
      });
      box.checked = config.read() === true;
      box.disabled = !edit;
      box.addEventListener('change', () => config.write(box.checked));
      continue;
    }
    const dataKey = draftFieldKey(baseId, field);
    const options = edit && choicePicker(config);
    const inline = edit && canRenderInput(field.type);
    const editable = !!edit && !!(inline || options || field.type === 'date' || field.type === 'repeat');
    value.addClass(editable ? 'is-editable' : 'is-readonly');
    if (editable && pinned) row.addClass('is-editable');
    const draw = () => {
      value.empty();
      value.removeClass('is-editing', 'is-page-input');
      if (editable) value.setAttrs({ role: 'button', tabindex: '0', 'aria-label': name });
      const raw = config.read();
      const empty = labels ? t('empty') : name;
      if (field.type === 'status') {
        if (
          renderStatusValue(
            value,
            field,
            raw,
            { page: true },
            {
              disabled: () => !editable,
              name: () => name,
              toggle: () => {
                const next = toggledStatus(field, config.read());
                if (!current() || !next || !model.editableKey(field)) return false;
                config.write(next);
                draw();
                return true;
              },
            },
          )
        )
          return;
      } else if (field.type === 'priority') {
        if (renderPriorityValue(value, field, raw, { page: true })) return;
      } else if (field.type === 'relation') {
        const read = () => storedRelationRows(db, field, config.read(), '');
        const links = read();
        const first = links[0];
        if (!pinned) {
          renderRelationRows(db, value, field, links, read, open);
          return;
        }
        if (first) {
          const chip = renderRelationChip(value, {
            cls: 'buba-pinned-value',
            label: first.label,
            icon: (slot) => renderIcon(slot, first.file ? db.rowIcon(first.file) : null, 'file-text'),
          });
          if (links.length > 1) chip.createSpan({ cls: 'buba-pinned-more', text: '+' + (links.length - 1) });
          return;
        }
      } else if (field.type === 'files') {
        const files = textValues(raw);
        if (files.length) {
          const box = value.createDiv({ cls: 'buba-base-page-files' });
          for (const path of files) renderRelationChip(box, { label: parseLink(path)?.label ?? path });
          return;
        }
      } else if (
        pinned &&
        editable &&
        renderPinnedLabels(db, value, field, raw, labels, pinned.pinnedTagDisplay === 'individual', open)
      )
        return;
      else if (
        (fitsType(field.type, raw) || (field.type === 'url' && field.many && Array.isArray(raw))) &&
        renderStoredValue(db, value, field, raw, {
          page: true,
          previewAddresses: true,
          card: !!pinned && !!field.people && textValues(raw).length > 1,
          openValue: editable ? open : undefined,
          endValue: field.end ? model.values[field.end] : undefined,
        })
      )
        return;
      value.createSpan({ cls: 'buba-base-empty', text: empty });
    };
    const startInput = (focus: boolean) => {
      if (value.hasClass('is-editing')) return;
      value.empty();
      value.addClass('is-editing', 'is-page-input');
      value.removeAttribute('role');
      value.removeAttribute('tabindex');
      renderDraftInput(
        value,
        name,
        config,
        inputDrafts,
        dataKey,
        draw,
        current,
        focus,
        scope,
        focusedEditors,
      );
    };
    const open = (anchor: HTMLElement) => {
      if (!editable || !current() || !model.editableKey(field)) return;
      if (inline) return startInput(true);
      picker?.close();
      value.setAttr('aria-expanded', 'true');
      if (options) picker = openChoices(app, anchor, options, draw);
      else if (field.type === 'date') {
        const end = field.end;
        picker = openDraftDatePicker(app, anchor, {
          read: config.read,
          write: (start, last) => {
            config.write(start);
            if (end && current()) model.setDateEnd(field, last);
            draw();
          },
          readEnd: end ? () => model.values[end] : undefined,
        });
      } else {
        picker = openRepeatValuePicker(app, anchor, config.read, async (next) => {
          config.write(next);
          draw();
        });
      }
      const opened = picker;
      const close = opened.onClose;
      opened.onClose = () => {
        close?.();
        value.setAttr('aria-expanded', 'false');
        if (picker === opened) picker = null;
      };
    };
    draw();
    if (!editable) continue;
    if (!inline) value.setAttrs({ 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
    pressByKeys(value);
    zone.addEventListener('click', (event) => {
      if (value.hasClass('is-editing') || (event.target as HTMLElement).closest('input, textarea, button'))
        return;
      open(value);
    });
    if (inline && inputDrafts.has(dataKey)) startInput(false);
  }
  return () => {
    active = false;
    for (const release of focusedEditors) release();
    picker?.close();
    rows.forEach((row) => row.remove());
  };
}

function renderDraftInput(
  host: HTMLElement,
  name: string,
  { field, read, write, db }: DraftField,
  invalid: Map<string, InvalidDraftInput>,
  dataKey: string,
  draw: () => void,
  current: () => boolean,
  focus: boolean,
  parentScope: Scope,
  focusedEditors: Set<() => void>,
): void {
  const input = host.createEl(field.type === 'text' || field.many ? 'textarea' : 'input', {
    cls: 'buba-base-input' + (field.type === 'text' ? ' mod-wrap-input' : field.many ? ' mod-lines' : ''),
    attr: { 'aria-label': name, placeholder: t('empty'), rows: '1', maxlength: String(TEXT_LIMIT) },
  });
  const modes = { email: 'email', phone: 'tel', number: 'decimal', url: 'url' } as const;
  if (field.type in modes) input.inputMode = modes[field.type as keyof typeof modes];
  // The same field may have a numeric default or an array of URLs from the base's template.
  const start = editInput(read(), field.type, field.format);
  if (field.type === 'text' || field.many) start.value = start.value.replace(/\r\n?/g, '\n');
  const original = read();
  let value = original;
  const issue = invalid.get(dataKey);
  input.value = issue?.text ?? start.value;
  if (issue) {
    input.setCustomValidity(t(issue.reason));
    input.setAttribute('aria-invalid', 'true');
  }
  let finished = false;
  const take = () => {
    if (finished || !current()) return;
    const out = editOutcome(start, input.value, field.type, field.format);
    if ('error' in out) {
      input.setCustomValidity(t(out.error));
      input.setAttribute('aria-invalid', 'true');
      invalid.set(dataKey, { text: input.value, label: name, reason: out.error });
      return;
    }
    input.setCustomValidity('');
    input.removeAttribute('aria-invalid');
    invalid.delete(dataKey);
    const next =
      field.type === 'url' && field.many && out.write && typeof out.value === 'string'
        ? splitLinks(out.value)
        : out.write
          ? out.value
          : start.value
            ? original
            : null;
    if (next === value) return;
    value = next;
    write(next);
  };
  input.addEventListener('input', (event) => {
    if (!(event as InputEvent).isComposing) take();
  });
  input.addEventListener('compositionend', take);
  const finish = (restoreFocus: boolean) => {
    if (finished || !current()) return;
    finished = true;
    release();
    draw();
    if (restoreFocus) host.focus({ preventScroll: true });
  };
  const cancel = () => {
    invalid.delete(dataKey);
    if (value !== original) write(original);
    finish(true);
  };
  // Obsidian dispatches Escape to the active scope before the input. Retain the composer's other shortcuts.
  const scope = new Scope(parentScope);
  scope.register([], 'Escape', (event) => {
    if (event?.isComposing) return true;
    cancel();
    return false;
  });
  const release = () => {
    if (focusedEditors.delete(release)) db.app.keymap.popScope(scope);
  };
  input.addEventListener('focus', () => {
    if (focusedEditors.has(release)) return;
    focusedEditors.add(release);
    db.app.keymap.pushScope(scope);
  });
  input.addEventListener('blur', () => {
    release();
    if (!invalid.has(dataKey)) finish(false);
  });
  (input as HTMLElement).addEventListener('keydown', (event) => {
    if (event.isComposing || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !(Platform.isPhone && input.tagName === 'TEXTAREA')
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (invalid.has(dataKey)) input.reportValidity();
      else finish(true);
    }
  });
  if (focus) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

function choicePicker(config: DraftField): ChoicePicker | null {
  const { db, field, read, write } = config;
  const single = (values: string[]) => write(values[0] ?? null);
  const multi = (values: string[]) => write(values.length ? values : null);
  const toggle = (values: string[], key: string) =>
    values.includes(key) ? values.filter((v) => v !== key) : [...values, key];
  switch (field.type) {
    case 'status':
      return {
        choices: () =>
          STATUS_GROUPS.flatMap((group) =>
            (field.options ?? [])
              .filter((option) => groupOf(option) === group)
              .map((option) => ({
                key: option.name,
                label: option.name,
                group: groupLabel(group),
                draw: (parent) => {
                  statusMark(parent, statusLook(option), option.color);
                  parent.createSpan({ cls: 'buba-base-pop-label', text: option.name });
                },
              })),
          ),
        read: () => {
          const option = statusOption(field.options, read());
          return option ? [option.name] : [];
        },
        choose: (_values, key) => [key],
        write: single,
        placeholder: t('findStatus'),
      };
    case 'priority':
      return {
        choices: () =>
          [null, ...PRIORITIES].map((priority) => ({
            key: priority ?? '',
            label: priorityLabel(priority),
            draw: (parent) => {
              priorityMark(parent, priority);
              parent.createSpan({ cls: 'buba-base-pop-label', text: priorityLabel(priority) });
            },
          })),
        read: () => [parsePriority(read()) ?? ''],
        choose: (_values, key) => (key ? [key] : []),
        write: single,
      };
    case 'select':
    case 'multi': {
      const multiple = field.type === 'multi';
      return {
        choices: () => {
          const options =
            field.people && db.store.people ? peopleOptions(db.store.people.list()) : (field.options ?? []);
          const choices = new Map(options.map((option) => [option.name, option]));
          // Removed/archived choices stay clearable if a template supplied them.
          for (const name of textValues(read())) {
            if (!choices.has(name)) choices.set(name, { name, color: 'gray' });
          }
          const runs =
            multiple && !field.people
              ? optionsBySet(field, [...choices.values()])
              : [{ set: null, options: [...choices.values()] }];
          return runs.flatMap(({ set, options }) =>
            options.map((option) => ({
              key: option.name,
              label: option.name,
              group: set?.name,
              draw: (parent) =>
                optionLabel(parent, field, option.name, option.color, db.personKind(option.name)),
            })),
          );
        },
        read: () => textValues(read()),
        choose: multiple
          ? (values, key) => pickValue(field, values, key)
          : (values, key) => (values.includes(key) ? [] : [key]),
        write: multiple ? multi : single,
        multi: multiple,
      };
    }
    case 'tags':
      return {
        choices: (query) => {
          const metadata = db.app.metadataCache as typeof db.app.metadataCache & {
            getTags?(): Record<string, number>;
          };
          const known = tagChoices(metadata.getTags?.() ?? {}, query);
          const typed = cleanTag(query);
          const keys = new Set([...tagList(read()), ...known]);
          const alias =
            typed && [...keys].find((name) => name.toLocaleLowerCase() === typed.toLocaleLowerCase());
          if (typed && !alias) keys.add(typed);
          return [...keys].map((key) => ({
            key,
            label: '#' + key,
            queryAlias: key === (alias || typed) ? query : undefined,
          }));
        },
        read: () => tagList(read()),
        choose: toggle,
        write: multi,
        multi: true,
        placeholder: t('tagsFind'),
      };
    case 'relation': {
      const target = db.relatedBase(field);
      if (!target || !db.store.base(target)) return null;
      const other = db.other(target);
      const multiple = field.limit !== 'one';
      const valueKey = (value: string) => {
        const link = parseLink(value);
        return (link && db.resolve(link.path, '', field)?.path) || value;
      };
      return {
        choices: () => {
          const rows = db.rowsOf(target).filter((row) => pickable(db, other, field.pickerFilter, row));
          const ordered = orderedPickerRows(db, other, rows, field);
          const groups = pickerGroups(db, other, ordered, field.pickerGroup);
          const choices = groups.flatMap(({ label, rows }) =>
            rows.map((row): Choice => ({
              key: row.path,
              label: db.title(row) || t('untitled'),
              group: label ?? undefined,
              current: () =>
                db.app.vault.getFileByPath(row.path) === row && db.store.baseIdOf(row.path) === target,
            })),
          );
          const keys = new Set(choices.map((choice) => choice.key));
          for (const value of textValues(read())) {
            const key = valueKey(value);
            if (!keys.has(key)) choices.push({ key, label: parseLink(value)?.label ?? value });
          }
          return choices;
        },
        read: () => textValues(read()).map(valueKey),
        choose: (values, key) => (multiple ? toggle(values, key) : values.includes(key) ? [] : [key]),
        write: (keys) => {
          const old = new Map(textValues(read()).map((value) => [valueKey(value), value]));
          const links = keys.flatMap((key) => {
            const kept = old.get(key);
            if (kept) return [kept];
            const row = db.app.vault.getFileByPath(key);
            return row && db.store.baseIdOf(row.path) === target ? [db.rowLink(row)] : [];
          });
          write(links.length > 1 && multiple ? links : (links[0] ?? null));
        },
        multi: multiple,
      };
    }
    default:
      return null;
  }
}

function openChoices(app: App, anchor: HTMLElement, options: ChoicePicker, changed: () => void): Popover {
  const pop = new Popover(app, anchor, 'buba-base-picker buba-base-value-picker', 280);
  const input = pop.el.createDiv({ cls: 'buba-base-picker-head' }).createEl('input', {
    cls: 'buba-base-picker-input',
    attr: {
      placeholder: options.placeholder ?? t('search'),
      'aria-label': options.placeholder ?? t('search'),
    },
  });
  const list = pop.el.createDiv({ cls: 'buba-base-picker-list' });
  const keys = pickerKeys(input, list, '.buba-base-picker-choice', { scrollResults: true });
  const draw = () => {
    list.empty();
    const typed = input.value.trim();
    const query = typed.toLocaleLowerCase();
    const picked = options.read();
    const choices = options
      .choices(typed)
      .filter((choice) => choice.queryAlias === typed || choice.label.toLocaleLowerCase().includes(query));
    const groups = new Map<string | undefined, Choice[]>();
    for (const choice of choices) {
      const group = groups.get(choice.group);
      if (group) group.push(choice);
      else groups.set(choice.group, [choice]);
    }
    for (const [name, group] of groups) {
      if (name) list.createDiv({ cls: 'buba-base-pop-section', text: name });
      for (const choice of group) {
        const row = list.createDiv({ cls: 'buba-base-picker-row buba-base-picker-choice' });
        row.dataset.choice = choice.key;
        const selected = picked.includes(choice.key);
        row.setAttribute('aria-selected', String(selected));
        if (choice.draw) choice.draw(row);
        else row.createSpan({ cls: 'buba-base-pop-label', text: choice.label });
        if (selected) setIcon(row.createSpan({ cls: 'buba-base-pop-check' }), 'check');
        row.addEventListener('click', () => {
          if (pop.isClosed || choice.current?.() === false) return;
          options.write(options.choose(options.read(), choice.key));
          changed();
          if (!options.multi) pop.close();
          else draw();
        });
      }
    }
    if (!choices.length) list.createDiv({ cls: 'buba-base-pop-hint', text: t('nothingFound') });
    keys();
  };
  input.addEventListener('input', draw);
  draw();
  pop.cover(anchor);
  focusSearch(input);
  return pop;
}
