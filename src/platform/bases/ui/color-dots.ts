// A row of color dots as in Buba's color window (src/platform/color/picker.ts), for icon colors and conditional
// color rules: the Buba palette, "No color", pinned and recent colors, then "Custom color…" — which opens that
// window itself, the same one folders and tags use, with the same pinned colors (the vault journal).
import { setIcon, type App } from 'obsidian';
import { OPTION_COLORS, optionColorCss } from '../../../core/bases/colors.ts';
import { colorLabel } from '../../../core/bases/fields.ts';
import { colorRows, isHexColor, type PinnedColors } from '../../../core/color/palette.ts';
import { isColorValue, type ColorValue } from '../../../core/color/value.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { contrastClasses } from '../../color/dot.ts';
import { colorPickerLabel, openColorPicker, type ColorPickerModal } from '../../color/picker.ts';
import { recentColors } from '../../color/recent.ts';

/** The palette's colours with a tone of their own: Default follows the theme and is «No color» here. */
const PALETTE: readonly string[] = OPTION_COLORS.filter((c) => c !== 'default');

/** Pinned colors of Buba's color window (the vault journal, shared with tags and folders); set by index.ts. */
let pinnedColors: () => PinnedColors | null = () => null;
export function setPinnedColors(read: () => PinnedColors | null): void {
  pinnedColors = read;
}

/** Opens the vault's shared color picker, including the existing pins and device recents. */
export function openBaseColorPicker(
  app: App,
  near: HTMLElement,
  title: string,
  current: string | null,
  onPick: (value: ColorValue | null) => void,
  onClose?: () => void,
): ColorPickerModal {
  const css = optionColorCss(current);
  return openColorPicker(app, {
    title,
    near,
    // Keep the source identity for explicit pin/unpin; the dialog interprets it exactly as Bases render it.
    value: isColorValue(current) ? current : isHexColor(css) ? css : null,
    resolveValue: (value) => {
      const fixed = optionColorCss(value);
      return isHexColor(fixed) ? fixed : value;
    },
    pinned: pinnedColors(),
    onPick,
    onClose,
  });
}

export interface ColorDotsOptions {
  /** Title of Buba's color window opened by "Custom color…". */
  title: string;
  /** Offer "No color" (`null`). */
  none: boolean;
  /** A first dot with an icon and its own value (a rule's "as the option"). */
  lead?: { value: string; label: string; icon: string };
  /* 
                                                                                                               
                                           
   */
  beforeCustom?: () => void;
  /** The underlying rule can return focus to its color control once the modal closes. */
  afterCustom?: () => void;
}

/**
 * Draws the dots into `parent` (emptied first), `current` marked. A pick calls `onPick`; the caller redraws.
 * Values are `#rrggbb` (the palette, custom colors) or what was set before (an option color name), shown marked.
 */
export function drawColorDots(
  app: App,
  parent: HTMLElement,
  current: string | null,
  onPick: (value: string | null) => void,
  opts: ColorDotsOptions,
): void {
  parent.empty();
  const dot = (c: string | null, label: string, icon?: string): HTMLElement => {
    const el = parent.createDiv({
      cls: 'buba-base-icon-dot' + (c === current ? ' is-active' : '') + (icon ? ' mod-none' : ''),
      attr: { 'aria-label': label, role: 'button', tabindex: 0 },
    });
    const css = c && !icon ? optionColorCss(c) : null;
    if (css) {
      el.setCssProps({ '--buba-base-icon': css });
      // A dark color on the dark popover (a light one on the light) gets a thin ring, as in Buba's color
      // window (review 2B, I-4).
      el.addClasses(contrastClasses(css));
    }
    if (icon) setIcon(el, icon);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      onPick(c);
    });
    return el;
  };
  if (opts.lead) dot(opts.lead.value, opts.lead.label, opts.lead.icon);
  //                                                                                                     
  for (const c of PALETTE) dot(c, colorLabel(c));
  // "No color" after the palette, crossed out, as in Buba's color window.
  if (opts.none) dot(null, t('noColor'), 'ban');
  const { pinned, recent } = colorRows(recentColors(app), pinnedColors()?.list() ?? []);
  const shown: string[] = [...PALETTE];
  if (opts.lead) shown.push(opts.lead.value);
  const extra: string[] = [...pinned, ...recent].filter((c) => !shown.includes(c));
  // A color set before (a name from Notion, a custom one no longer recent) is still shown, marked.
  if (current && !shown.includes(current) && !extra.includes(current)) extra.push(current);
  for (const c of extra) dot(c, isHexColor(c) ? colorPickerLabel(c) : colorLabel(c));
  const custom = parent.createDiv({
    cls: 'buba-base-icon-dot mod-custom',
    attr: { 'aria-label': t('customColor'), role: 'button', tabindex: 0 },
  });
  setIcon(custom, 'palette');
  custom.addEventListener('click', (e) => {
    e.stopPropagation();
    opts.beforeCustom?.();
    openBaseColorPicker(app, custom, opts.title, current, onPick, opts.afterCustom);
  });
  custom.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    custom.click();
  });
}
