// One text and icon line for metadata chips. Callers retain their navigation and editing contracts.
import { readableOptionTones } from '../../core/color/contrast.ts';
import './chip.css';

export interface ChipOptions {
  label: string;
  cls?: string;
  labelClass?: string;
  iconClass?: string;
  icon?: (slot: HTMLElement) => void;
  tag?: 'span' | 'a';
  attr?: Record<string, string>;
}

/** Shared geometry and label baseline; no click, permission or storage behavior is owned here. */
export function renderChip(parent: HTMLElement, options: ChipOptions): HTMLElement {
  const chip = parent.createEl(options.tag ?? 'span', {
    cls: ['buba-chip', options.cls].filter(Boolean).join(' '),
    attr: options.attr,
  });
  if (options.icon)
    options.icon(chip.createSpan({ cls: ['buba-chip__icon', options.iconClass].filter(Boolean).join(' ') }));
  chip.createSpan({
    cls: ['buba-chip__label', options.labelClass].filter(Boolean).join(' '),
    text: options.label,
  });
  return chip;
}

/** A choice or file tag: the caller resolves its stored color and keeps its own click/remove actions. */
export function renderOptionChip(
  parent: HTMLElement,
  options: {
    label: string;
    color: string | null;
    /** Preset name or validated hex used to evaluate contrast on both theme backgrounds. */
    colorValue?: string | null;
    cls?: string;
    labelClass?: string;
    prefix?: string;
    attr?: Record<string, string>;
  },
) {
  const chip = parent.createSpan({
    cls: ['buba-chip buba-option-chip', options.color && 'is-toned', options.cls].filter(Boolean).join(' '),
    attr: options.attr,
  });
  if (options.color) {
    chip.setCssProps({ '--buba-base-pill': options.color });
    const weights = readableOptionTones(options.colorValue ?? options.color.toLowerCase());
    if (weights.light !== undefined) chip.setCssProps({ '--buba-option-text-light': weights.light + '%' });
    if (weights.dark !== undefined) chip.setCssProps({ '--buba-option-text-dark': weights.dark + '%' });
  }
  const label = chip.createSpan({ cls: ['buba-chip__label', options.labelClass].filter(Boolean).join(' ') });
  if (options.prefix) {
    label.createSpan({ cls: 'buba-option-prefix', text: options.prefix });
    label.createSpan({ text: options.label });
  } else label.setText(options.label);
  return { chip, label };
}

/** Keep the established relation selectors used by page navigation, anchors and list fitting. */
export function renderRelationChip(parent: HTMLElement, options: ChipOptions): HTMLElement {
  return renderChip(parent, {
    ...options,
    cls: ['buba-base-rel', options.cls].filter(Boolean).join(' '),
    iconClass: ['buba-base-rel-icon', options.iconClass].filter(Boolean).join(' '),
    labelClass: ['buba-base-rel-text', options.labelClass].filter(Boolean).join(' '),
  });
}
