import type { TFile } from 'obsidian';
import { optionColorCss } from '../core/bases/colors.ts';
import type { FieldSchema } from '../core/bases/fields.ts';
import { relationLinks } from '../core/bases/fits.ts';
import { parseLink } from '../core/bases/links.ts';
import { tagList } from '../core/bases/tags.ts';
import { textValues } from '../core/bases/values.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { t as tm } from '../core/i18n/dict/bases-milestones.ts';
import { pill, renderRowReference, renderValue } from '../platform/bases/ui/cells.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { renderIcon } from '../platform/bases/ui/icon.ts';
import { openLinkedRows } from '../platform/bases/ui/linked-list.ts';
import {
  milestoneField,
  milestoneOwnerField,
  milestoneRowRef,
  milestonesFor,
} from '../platform/bases/ui/milestone-ui.ts';
import { Popover } from '../platform/bases/ui/popover.ts';
import {
  missingRelationLabel,
  relationPageRows,
  renderRelationPage,
} from '../platform/bases/ui/relation-page.ts';
import { renderChip, renderRelationChip } from '../platform/ui/chip.ts';
import { pressByKeys } from '../platform/ui/press-by-keys.ts';
import { textButton } from '../platform/ui/text-button.ts';
import './pinned-value.css';

type OpenValue = (anchor: HTMLElement, revealPath?: string) => void;

function hint(name: string, first: string, count: number): string {
  return count > 1 ? t('pinnedSummary', { name, first, count: count - 1 }) : name + ': ' + first;
}

function activate(chip: HTMLElement, hint: string, open: () => void): void {
  chip.setAttrs({
    role: 'button',
    tabindex: '0',
    'aria-haspopup': 'dialog',
    'aria-label': hint,
  });
  pressByKeys(chip);
  chip.addEventListener('click', (event) => {
    event.stopPropagation();
    open();
  });
}

function preview(db: Db, chip: HTMLElement, name: string, width: number, draw: (pop: Popover) => void): void {
  const pop = new Popover(db.app, chip, 'buba-pinned-preview', width);
  pop.backTo = chip;
  pop.el.setAttrs({ role: 'dialog', 'aria-label': name, tabindex: '-1' });
  pop.el.createDiv({ cls: 'buba-base-pop-section', text: name });
  draw(pop);
  pop.reposition();
  pop.el.focus({ preventScroll: true });
}

interface RelationSummary {
  label: string;
  target?: TFile | null;
  count: number;
}

/** Use only the admitted snapshot. Held stages must never fall back to raw frontmatter. */
function stageSummary(db: Db, file: TFile, field: FieldSchema, side: 'task' | 'project'): RelationSummary {
  const ref = milestoneRowRef(db, file);
  const service = milestonesFor(db);
  const unavailable = { label: tm('unavailable'), count: 0 };
  if (!ref || !service) return unavailable;
  if (side === 'task') {
    const state = service.currentForTask(ref);
    if (state.kind === 'held') return { label: state.display || unavailable.label, count: 0 };
    if (state.binding.field.id !== field.id) return unavailable;
    if (state.kind === 'empty') return { label: tm('none'), count: 0 };
    return { label: state.value.title || t('untitled'), target: state.value.file, count: 1 };
  }
  const state = service.listForProject(ref);
  if (state.kind !== 'ready' || state.binding.field.id !== field.id) return unavailable;
  const first = state.items.find((item) => !item.archived);
  if (!first) return { label: tm('empty'), count: 0 };
  return {
    label: first.title || t('untitled'),
    target: first.file,
    count: state.items.reduce((n, item) => (item.archived ? n : n + 1), 0),
  };
}

function linkSummary(db: Db, file: TFile, field: FieldSchema): RelationSummary | null {
  const links = relationLinks(db.raw(file, field.prop));
  const first = parseLink(links[0]);
  if (!first) return null;
  const target = db.resolve(first.path, file.path, field);
  const label = target ? db.title(target) || t('untitled') : missingRelationLabel(links[0]);
  return { label, target, count: links.length };
}

/** Compact header presentation. Its controls use the same property editor as the ordinary value. */
export function renderPinnedValue(
  db: Db,
  val: HTMLElement,
  file: TFile,
  prop: string,
  openValue: OpenValue,
  labels: boolean,
  individualLabels = false,
): boolean {
  const field = db.schema(prop);
  // Empty pins keep the same slot and action as filled ones. In particular, a relation in
  // count mode must never mount the ordinary page's counter or its own redraw callbacks here.
  const empty = (): true => {
    val.empty();
    val.createSpan({ cls: 'buba-base-empty', text: labels ? t('empty') : db.displayName(prop) });
    return true;
  };
  if (field.type === 'relation') {
    const side = milestoneField(field);
    const owner = !side && milestoneOwnerField(db, file, field);
    const summary = side ? stageSummary(db, file, field, side) : linkSummary(db, file, field);
    if (!summary && !owner) return empty();
    const { label, target, count } = summary ?? { label: t('empty'), count: 0, target: null };
    const name = db.displayName(prop);
    val.empty();
    const chip = renderRelationChip(val, {
      cls: 'buba-pinned-value',
      label,
      attr: target ? { 'data-buba-open': target.path } : {},
      icon: (slot) => renderIcon(slot, target ? db.rowIcon(target) : null, side ? 'diamond' : 'file-text'),
    });
    if (count > 1)
      chip.createSpan({
        cls: 'buba-pinned-more',
        text: '+' + (count - 1),
        attr: { 'aria-hidden': 'true' },
      });
    activate(chip, hint(name, label, count), () => {
      // The owner of a stage can be visited but never reassigned with the ordinary relation picker.
      if (owner) return openLinkedRows(db, chip, name, () => relationPageRows(db, file, field));
      if (!side) return openValue(chip, target?.path);
      preview(db, chip, name, 400, (pop) => {
        const current = db.schema(prop);
        if (current.id !== field.id || milestoneField(current) !== side) {
          pop.el.createDiv({ cls: 'buba-base-pop-hint', text: tm('unavailable') });
          return;
        }
        renderRelationPage(db, pop.el.createDiv(), file, current);
        if (side !== 'task') return;
        const ref = milestoneRowRef(db, file);
        const state = ref && milestonesFor(db)?.currentForTask(ref);
        if (
          !ref ||
          !state ||
          state.kind === 'held' ||
          state.binding.field.id !== field.id ||
          state.readonly ||
          db.baseLocked(ref.baseId)
        )
          return;
        textButton(pop.el, tm('choose'), 'quiet', {
          onClick: () => {
            pop.close();
            openValue(chip);
          },
        });
      });
    });
    return true;
  }

  if (field.people || !['select', 'multi', 'tags'].includes(field.type)) return false;
  const name = db.displayName(prop);
  const choose = (chip: HTMLElement, inspect = false): void => {
    const raw = db.raw(file, prop);
    const hasLinks = field.type === 'multi' && textValues(raw).some((v) => v.startsWith('[['));
    const locked = db.baseLocked(db.store.baseIdOf(file.path) ?? db.baseId);
    if (!inspect && !locked && (individualLabels || !hasLinks)) return openValue(chip);
    // The preview retains navigation for actual linked rows and inspection of locked choices.
    preview(db, chip, name, 280, (pop) => {
      renderValue(db, pop.el.createDiv(), file, prop, { full: true });
      if (!locked)
        textButton(pop.el, t('editProperty'), 'quiet', {
          onClick: () => {
            pop.close();
            openValue(chip);
          },
        });
    });
  };
  return renderPinnedLabels(
    db,
    val,
    field,
    db.raw(file, prop),
    labels,
    individualLabels,
    choose,
    (value, openLink) => renderRowReference(db, val, file, value, openLink),
  );
}

export function renderPinnedLabels(
  db: Db,
  val: HTMLElement,
  field: FieldSchema,
  raw: unknown,
  labels: boolean,
  individualLabels: boolean,
  choose: (chip: HTMLElement, inspect?: boolean) => void,
  reference?: (value: string, open: (chip: HTMLElement, target: TFile) => void) => HTMLElement | null,
): boolean {
  const prop = field.prop;
  if (field.people || !['select', 'multi', 'tags'].includes(field.type)) return false;
  const tags = field.type === 'tags';
  const individual = individualLabels && (field.type === 'multi' || tags);
  const values = tags ? tagList(raw) : textValues(raw);
  const first = values[0];
  val.empty();
  if (first === undefined) {
    val.createSpan({ cls: 'buba-base-empty', text: labels ? t('empty') : db.displayName(prop) });
    return true;
  }
  const color = (value: string) => (tags ? 'gray' : db.optionColor(prop, value));
  const name = db.displayName(prop);
  if (values.length === 1 || individual) {
    const links: HTMLElement[] = [];
    // A field made entirely of row links needs a visible touch target for editing. Each chip opens
    // the existing preview with both navigation and the editor. Mixed fields can edit from their labels.
    const openLink = (chip: HTMLElement, target: TFile): void => {
      if (links.length === values.length) choose(chip, true);
      else db.openRow(target);
    };
    for (const value of values) {
      const link = individual && field.type === 'multi' && reference?.(value, openLink);
      if (link) {
        links.push(link);
        link.addClass('buba-pinned-value');
        if (values.length > 1) link.addClass('buba-pinned-individual');
        link.setAttr('aria-label', hint(name, link.textContent || value, 1));
        continue;
      }
      const chip = pill(val, value, color(value), tags ? 'buba-pinned-value is-tag' : 'buba-pinned-value');
      if (values.length > 1) chip.addClass('buba-pinned-individual');
      activate(chip, hint(name, value, 1), () => choose(chip));
    }
    if (links.length === values.length) {
      for (const link of links) {
        link.setAttrs({ role: 'button', 'aria-haspopup': 'dialog' });
        link.removeAttribute('data-buba-open');
      }
    }
  } else {
    const chip = renderChip(val, {
      cls: 'buba-base-pill buba-pinned-value has-dots',
      label: t('pinnedLabelCount', { count: values.length }),
      icon: (slot) => {
        slot.setAttr('aria-hidden', 'true');
        for (const value of values.slice(0, 3)) {
          const dot = slot.createSpan({ cls: 'buba-pinned-dot' });
          const tone = optionColorCss(color(value));
          if (tone) dot.setCssProps({ '--buba-base-pill': tone });
        }
      },
    });
    activate(chip, hint(name, first, values.length), () => choose(chip));
  }
  return true;
}
