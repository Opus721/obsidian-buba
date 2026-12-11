// Color window for tag and folder colors: a row of dots, a custom color and a HEX field. Values work like
// colors on Obsidian's canvas: a preset or a custom hex. A click on a color applies it at once (`onPick`) and
// the window stays open; only on close does the chosen custom color go first in "Recent", so the row does not
// reshuffle under the finger. The legacy presets `red…pink` are not offered, but a current one still shows as
// selected. A picker choice reaches `onPick` once per gesture (after `PALETTE_SETTLE_MS`, on close or before
// the next choice): the iPhone system picker sends `change` on every finger move, and every `onPick` is a
// journal line. Recent colors live on the device (src/platform/color/recent.ts), the caller stores pinned
// ones. A color reaches only a dot's `style`, and only after the pattern check (`colorCss`). On a phone the
// window is a full-screen sheet (`mod-lg`).
import { ButtonComponent, Modal, Notice, Platform, TextComponent, setIcon, type App } from 'obsidian';
import { themeHex, type Theme } from '../../core/color/contrast.ts';
import { PINNED_MAX, colorRows, planPin, topRow, type PinnedColors } from '../../core/color/palette.ts';
import {
  colorCss,
  isPresetColor,
  parseHexInput,
  type ColorValue,
  type HexColor,
  type PresetColor,
} from '../../core/color/value.ts';
import { t } from '../../core/i18n/dict/color.ts';
import { recentColors, rememberColor } from './recent.ts';
import { iconButton } from '../ui/icon-button.ts';
import { groupTitle } from '../ui/section-title.ts';
import { menuRow, windowHead } from '../ui/menu-row.ts';
import { rule } from '../ui/rule.ts';
import { contrastClasses } from './dot.ts';
import { Spectrum } from './spectrum.ts';
import './picker.css';
import { markBubaModal } from '../ui/buba-modal.ts';

/**
 * Label keys of the legacy presets (src/core/i18n/dict/color.ts): the button name for screen readers and the
 * hover tooltip.
 */
const PRESET_NAMES = {
  red: 'colorRed',
  orange: 'colorOrange',
  yellow: 'colorYellow',
  green: 'colorGreen',
  cyan: 'colorCyan',
  blue: 'colorBlue',
  purple: 'colorPurple',
  pink: 'colorPink',
} as const satisfies Record<PresetColor, Parameters<typeof t>[0]>;
/** HEX sample for the hint and the empty field; substituted so translations cannot change the format. */
const HEX_FORMAT = '#rrggbb';

/** Display names for the fixed tones and old presets; custom colors keep their exact HEX. */
const FIXED_COLOR_NAMES: Readonly<Partial<Record<HexColor, Parameters<typeof t>[0]>>> = {
  '#ff007e': 'colorRed',
  '#ff9c00': 'colorOrange',
  '#bfd300': 'colorYellow',
  '#00ff8f': 'colorGreen',
  '#00deff': 'colorCyan',
  '#4ea7fc': 'colorBlue',
  '#b18cff': 'colorPurple',
  '#ff00f8': 'colorFuchsia',
  '#ff00a5': 'colorRaspberry',
  '#ff7ab9': 'colorLightPink',
};

export function colorPickerLabel(value: ColorValue): string {
  // A legacy variable and a fixed HEX can share the color's name but save different values.
  if (isPresetColor(value)) return t('themeColor', { color: t(PRESET_NAMES[value]) });
  const name = FIXED_COLOR_NAMES[value];
  return name ? t(name) : value;
}
/**
 * Pause after the last picker `change` before the color is applied. iOS WebKit sets the value with `input`
 * and `change` on every finger move in the system picker (WKFormColorControl.mm ignores `continuously` in
 * `didSelectColor:continuously:`; WebPageIOS.mm uses `DispatchInputAndChangeEvent`), about 60 times a second,
 * and the journal is append-only. Desktop Chromium sends `change` once, when the picker closes.
 */
const PALETTE_SETTLE_MS = 400;

export interface ColorPickerOptions {
  /** Window title, e.g. `Color of tag "reference"`. */
  title: string;
  /** Current color: its dot is selected and its HEX is in the field; `null` for no color. */
  value: ColorValue | null;
  /** Pinned colors, stored by the caller. */
  pinned: PinnedColors | null;
  /**
   * Interpret a stored color in the caller's context (Bases have fixed named tones). Existing pins keep
   * their source identity; appearance, selection, new pins and onPick use the interpreted color. Omitted for
   * folders and tags, whose named colors follow the theme. Never rewrites the shared pinned list.
   */
  resolveValue?(value: ColorValue): ColorValue;
  /**
   * Called on every click on a color, on "No color" and on Enter with a valid HEX; a picker choice comes once
   * per gesture: after the pause, on close or before the next choice. The window stays open.
   */
  onPick(value: ColorValue | null): void;
  /** The window was closed: Esc, the close button or a click outside. */
  onClose?(): void;
  /* 
                                                                                                           
                                                                                                    
   */
  near?: HTMLElement;
}

/** A dot in the window and its value, used to mark the selected one. */
interface Swatch {
  el: HTMLElement;
  value: ColorValue | null;
}

/*                                                                                                    */
const SECOND_GAP = 4;
/** The screen's edge the windows keep off, px. */
const EDGE = 8;

export class ColorPickerModal extends Modal {
  readonly #options: ColorPickerOptions;
  /** The selected color, the last one applied; the current color on open. */
  #selected: ColorValue | null;
  /** Something was picked, so on close the chosen custom color goes to "Recent". */
  #picked = false;
  #theme: Theme = 'light';
  #top: Swatch[] = [];
  #topEl: HTMLElement | null = null;
  #rows: Swatch[] = [];
  #rowsEl: HTMLElement | null = null;
  /** Buba's own color field (spectrum.ts), under the custom color row; the dot opens and hides it. */
  #palette: Spectrum | null = null;
  /** Custom color dot: a button of the custom color, its color is `--buba-color`. */
  #well: HTMLElement | null = null;
  #hex: TextComponent | null = null;
  #hint: HTMLElement | null = null;
  #copy: ButtonComponent | null = null;
  #pin: ButtonComponent | null = null;
  /** A picker choice not yet sent to `onPick`, and its pause timer (`PALETTE_SETTLE_MS`). */
  #pending: HexColor | null = null;
  #settle = 0;
  /**
   * A "Pin" or "Unpin" write is in flight, so new presses are ignored: the rows redraw only after the write,
   * and a second tap on the old list would bypass the limit or pin a color twice.
   */
  #busy = false;

  constructor(app: App, options: ColorPickerOptions) {
    super(app);
    markBubaModal(this, { sheet: false });
    this.#options = options;
    this.#selected = options.value;
  }

  override onOpen(): void {
    this.containerEl.addClass('buba-color-picker-host');
    this.modalEl.addClass('mod-lg', 'buba-color-modal');
    this.contentEl.addClass('buba-color-content');
    //                                                                                                             
    // outside and Esc close it. A phone keeps Obsidian's sheet with its own head.
    if (Platform.isPhone) this.setTitle(this.#options.title);
    else {
      windowHead(this.contentEl, { title: this.#options.title }, 'buba-color-head');
      rule(this.contentEl);
    }
    this.#theme = this.modalEl.doc?.body?.hasClass('theme-dark') ? 'dark' : 'light';
    //                                                                                                            
    const palette = this.contentEl.createDiv({ cls: 'buba-color-group mod-palette' });
    groupTitle(palette, t('groupPalette'), 'buba-color-label', { first: true, inset: true });
    this.#topEl = palette.createDiv({ cls: 'buba-color-row' });
    this.#drawTop();
    this.#rowsEl = this.contentEl.createDiv({ cls: 'buba-color-rows' });
    this.#drawRows();
    this.#drawCustom(this.contentEl);
    this.#showSelected();
    this.#placeNear();
  }

  /**
   * Beside what is colored (`near`): a wide row (a folder, a tag) has the window at its right, a small dot has
   * it under itself; always inside the window. The dim behind is gone: the color is seen on the row as it is.
   */
  #placeNear(): void {
    const near = this.#options.near;
    if (!near || Platform.isPhone || !near.isConnected) return;
    this.containerEl.addClass('buba-color-anchored');
    const place = () => {
      const r = near.getBoundingClientRect();
      const win = this.modalEl.win;
      const w = this.modalEl.offsetWidth;
      const h = this.modalEl.offsetHeight;
      const wide = r.width > w / 2;
      let left = wide ? r.right + EDGE : r.left;
      let top = wide ? r.top : r.bottom + SECOND_GAP;
      if (wide && left + w > win.innerWidth - EDGE) {
        left = r.left;
        top = r.bottom + SECOND_GAP;
      }
      left = Math.max(EDGE, Math.min(left, win.innerWidth - w - EDGE));
      top = Math.max(EDGE, Math.min(top, win.innerHeight - h - EDGE));
      this.modalEl.setCssProps({ '--buba-color-left': `${left}px`, '--buba-color-top': `${top}px` });
    };
    place();
    this.modalEl.win.requestAnimationFrame(place);
  }

  /** The second window: as wide as this one, under it, or over it where the screen ends below. */
  #placeSecond(el: HTMLElement): void {
    const place = () => {
      const r = this.modalEl.getBoundingClientRect();
      const win = this.modalEl.win;
      const h = el.offsetHeight;
      let top = r.bottom + SECOND_GAP;
      if (top + h > win.innerHeight - EDGE) top = Math.max(EDGE, r.top - h - SECOND_GAP);
      el.setCssProps({
        '--buba-color-second-left': `${r.left}px`,
        '--buba-color-second-top': `${top}px`,
        '--buba-color-second-width': `${r.width}px`,
      });
    };
    place();
    this.modalEl.win.requestAnimationFrame?.(place);
  }

  override onClose(): void {
    const typed = this.#target();
    if (typed !== null && typed !== this.#selected) this.#pick(typed);
    else this.#applyPalette();
    this.contentEl.empty();
    if (this.#picked) rememberColor(this.app, this.#color(this.#selected));
    this.#options.onClose?.();
  }

  #color(value: ColorValue | null): ColorValue | null {
    return value === null ? null : (this.#options.resolveValue?.(value) ?? value);
  }

  /** A color dot: click, Enter or Space selects it. A value that is not a color by pattern gets no dot. */
  #swatch(parent: HTMLElement, value: ColorValue, list: Swatch[]): void {
    const shown = this.#options.resolveValue?.(value) ?? value;
    const css = colorCss(shown);
    if (css === null) return;
    const name = colorPickerLabel(shown);
    // Same fixed tone here, different shared pin identity: a user must know which pin Unpin removes.
    const label =
      this.#options.resolveValue && isPresetColor(value) ? t('sourceThemeColor', { color: name }) : name;
    const el = parent.createDiv({
      cls: ['buba-color-swatch', ...contrastClasses(shown)].join(' '),
      attr: {
        role: 'button',
        tabindex: 0,
        'aria-label': label,
      },
    });
    el.setCssProps({ '--buba-color': css });
    el.setAttr('title', label);
    list.push({ el, value });
    onActivate(el, () => this.#pick(value));
  }

  /** "No color" clears the color. */
  #none(parent: HTMLElement): void {
    const el = parent.createDiv({
      cls: 'buba-color-swatch mod-none',
      attr: { role: 'button', tabindex: 0, 'aria-label': t('noColor') },
    });
    setIcon(el, 'ban');
    this.#top.push({ el, value: null });
    onActivate(el, () => this.#pick(null));
  }

  /**
   * Top row: the fixed colors, the current legacy theme color if it is not pinned, and "No color". Also
   * redrawn after "Pin / Unpin": a pinned legacy color appears only in "Pinned" (`topRow`).
   */
  #drawTop(): void {
    const el = this.#topEl;
    if (!el) return;
    el.empty();
    this.#top = [];
    for (const value of topRow(this.#color(this.#options.value), this.#options.pinned?.list() ?? []))
      this.#swatch(el, value, this.#top);
    this.#none(el);
  }

  /** Pinned, then recent without pinned: plain dots without icons; each group is a label and a row. */
  #drawRows(): void {
    const el = this.#rowsEl;
    if (!el) return;
    el.empty();
    this.#rows = [];
    const { pinned, recent } = colorRows(recentColors(this.app), this.#options.pinned?.list() ?? []);
    const group = (title: string, values: readonly ColorValue[]): void => {
      if (!values.length) return;
      const box = el.createDiv({ cls: 'buba-color-group' });
      groupTitle(box, title, 'buba-color-label', { inset: true });
      const row = box.createDiv({ cls: 'buba-color-row' });
      for (const value of values) this.#swatch(row, value, this.#rows);
    };
    group(t('groupPinned'), pinned);
    group(t('groupRecent'), recent);
  }

  /* 
                                                                                                                        
                                                                                                                   
                                                                                                                    
                                            
   */
  #drawCustom(parent: HTMLElement): void {
    const box = parent.createDiv({ cls: 'buba-color-group mod-custom' });
    const { row: opener } = menuRow(
      box,
      { icon: 'pipette', name: t('groupCustom'), mark: 'drop' },
      'buba-color-opener',
    );
    opener.setAttr('role', 'button');
    opener.setAttr('tabindex', '0');
    opener.setAttr('aria-expanded', 'false');
    const second = Platform.isPhone ? null : this.containerEl.createDiv({ cls: 'buba-color-second' });
    const holder = second ?? box.createDiv({ cls: 'buba-color-inside' });
    const row = holder.createDiv({ cls: 'buba-color-custom' });
    const well = row.createDiv({
      cls: 'buba-color-well',
      attr: { role: 'img', 'aria-label': t('groupCustom') },
    });
    this.#well = well;
    // The hint for a wrong HEX stands under the field's row, before the color field.
    this.#hint = holder.createDiv({ cls: 'buba-color-hint' });
    const spectrum = new Spectrum(holder, (hex) => this.#fromPalette(hex));
    this.#palette = spectrum;
    holder.addClass('buba-color-hidden');
    onActivate(opener, () => {
      const open = holder.hasClass('buba-color-hidden');
      holder.toggleClass('buba-color-hidden', !open);
      opener.setAttr('aria-expanded', String(open));
      if (open && second) this.#placeSecond(second);
    });
    this.#paintWell(spectrum.value);
    row.createSpan({ cls: 'buba-color-hex', text: 'HEX', attr: { 'aria-hidden': 'true' } });
    this.#hex = new TextComponent(row).setPlaceholder(HEX_FORMAT).onChange((text) => this.#typed(text));
    this.#hex.inputEl.setAttr('aria-label', 'HEX');
    this.#hex.inputEl.setAttr('autocapitalize', 'off');
    this.#hex.inputEl.setAttr('spellcheck', 'false');
    this.#hex.inputEl.addEventListener('keydown', (evt) => {
      if (evt.key !== 'Enter' || evt.isComposing) return;
      evt.preventDefault();
      const target = this.#target();
      if (target !== null) this.#pick(target);
    });
    this.#copy = new ButtonComponent(row)
      .setClass('buba-color-round')
      .setIcon('copy')
      .setTooltip(t('copyHex'))
      .onClick(() => this.#copyHex());
    if (this.#options.pinned) {
      this.#pin = new ButtonComponent(row).setClass('buba-color-round').onClick(() => void this.#togglePin());
      iconButton(this.#pin.buttonEl);
    }
    iconButton(this.#copy.buttonEl);
  }

  /** A choice: the color applies at once, the window stays open, the selection and HEX move to it. */
  #pick(value: ColorValue | null): void {
    this.#applyPalette();
    this.#choose(value);
    this.#options.onPick(this.#color(value));
  }

  /** Shows the chosen color in the window (selection, HEX field, picker); on close it goes to "Recent". */
  #choose(value: ColorValue | null): void {
    this.#selected = value;
    this.#picked = true;
    this.#showSelected();
  }

  /** The selected color is marked, its HEX in the field and picker; without a color the field is empty. */
  #showSelected(): void {
    this.#mark();
    const hex = themeHex(this.#color(this.#selected), this.#theme);
    this.#hex?.setValue(hex ?? '');
    if (hex) this.#setPalette(hex);
    this.#hint?.setText('');
    this.#updateButtons();
  }

  #mark(): void {
    const swatches = [...this.#top, ...this.#rows];
    if (this.#options.resolveValue) {
      // Prefer the chosen source pin; without one, select the fixed palette tone it renders as.
      const chosen =
        swatches.find(({ value }) => value === this.#selected) ??
        swatches.find(({ value }) => this.#color(value) === this.#color(this.#selected));
      for (const { el } of swatches) el.toggleClass('is-active', el === chosen?.el);
      return;
    }
    for (const { el, value } of swatches) el.toggleClass('is-active', value === this.#selected);
  }

  #setPalette(hex: HexColor): void {
    this.#palette?.setHex(hex);
    this.#paintWell(hex);
  }

  /** Custom color dot gets the picker color; it reaches `style` only after the pattern check. */
  #paintWell(value: string): void {
    const hex = parseHexInput(value);
    if (hex) this.#well?.setCssProps({ '--buba-color': hex });
  }

  /**
   * Typed into the HEX field: a valid color goes into the picker and applies on Enter or close; the typed text is not
   * rewritten.
   */
  #typed(text: string): void {
    const hex = parseHexInput(text);
    if (hex) this.#setPalette(hex);
    this.#hint?.setText(hex === null && text.trim() !== '' ? t('hexHint', { format: HEX_FORMAT }) : '');
    this.#updateButtons();
  }

  /**
   * Chosen in the picker (`change` event): the window shows the color at once, but `onPick` gets it after a
   * pause, so one finger move in the iPhone system picker is one choice, not one per frame.
   */
  #fromPalette(value: string): void {
    const hex = parseHexInput(value);
    if (!hex) return;
    this.#choose(hex);
    this.#pending = hex;
    const win = this.modalEl.win;
    win.clearTimeout(this.#settle);
    this.#settle = win.setTimeout(() => this.#applyPalette(), PALETTE_SETTLE_MS);
  }

  /** Sends the deferred picker choice to `onPick` now: on the pause, on close and before any next choice. */
  #applyPalette(): void {
    if (this.#settle) this.modalEl.win.clearTimeout(this.#settle);
    this.#settle = 0;
    const hex = this.#pending;
    if (hex === null) return;
    this.#pending = null;
    this.#options.onPick(hex);
  }

  /**
   * The HEX field's color, which Enter, "Copy" and "Pin" act on: if the field holds the selected color's HEX,
   * the selected color (a legacy theme color by name, not hex); another valid HEX, that one; empty or
   * invalid, `null`.
   */
  #target(): ColorValue | null {
    const hex = parseHexInput(this.#hex?.getValue() ?? '');
    if (hex === null) return null;
    return hex === themeHex(this.#color(this.#selected), this.#theme) ? this.#selected : hex;
  }

  /** An existing pin is removed by its source key; a new pin stores the color this consumer actually uses. */
  #pinTarget(): ColorValue | null {
    const target = this.#target();
    return target !== null && this.#options.pinned?.list().includes(target) ? target : this.#color(target);
  }

  /** Without a valid HEX "Copy" and "Pin" are disabled; a pinned color shows "Unpin". */
  #updateButtons(): void {
    const target = this.#pinTarget();
    const pinned = target !== null && (this.#options.pinned?.list().includes(target) ?? false);
    this.#copy?.setDisabled(target === null);
    this.#pin
      ?.setIcon(pinned ? 'pin-off' : 'pin')
      .setTooltip(pinned ? t('unpin') : t('pin'))
      .setDisabled(target === null);
  }

  #copyHex(): void {
    const hex = parseHexInput(this.#hex?.getValue() ?? '');
    if (!hex) return;
    navigator.clipboard.writeText(hex).then(
      () => new Notice(t('hexCopied')),
      (error: unknown) => {
        console.error('Buba: HEX not copied', error);
        new Notice(t('hexCopyFailed'));
      },
    );
  }

  async #togglePin(): Promise<void> {
    const target = this.#pinTarget();
    if (target === null || this.#busy || !this.#options.pinned) return;
    this.#applyPalette();
    if (this.#options.pinned.list().includes(target)) await this.#unpin(target);
    else await this.#doPin(target);
  }

  async #doPin(value: ColorValue): Promise<void> {
    const pinned = this.#options.pinned;
    if (!pinned) return;
    const plan = planPin(pinned.list(), value);
    if (plan === 'full') {
      new Notice(t('pinnedFull', { count: PINNED_MAX }));
      return;
    }
    if (plan !== 'pin') return;
    await this.#write(() => pinned.pin(value), t('pinFailed'), 'pinned');
  }

  async #unpin(value: ColorValue): Promise<void> {
    const pinned = this.#options.pinned;
    if (pinned) await this.#write(() => pinned.unpin(value), t('unpinFailed'), 'unpinned');
  }

  /**
   * Writes the pinned list: presses are ignored while it runs, then the rows and button follow the new list.
   * `failed` is the notice text in the Buba language, `action` a word for the error log (English, for
   * developers).
   */
  async #write(run: () => Promise<void>, failed: string, action: 'pinned' | 'unpinned'): Promise<void> {
    this.#busy = true;
    try {
      await run();
    } catch (error) {
      console.error(`Buba: color not ${action}`, error);
      new Notice(failed);
      return;
    } finally {
      this.#busy = false;
    }
    this.#drawTop();
    this.#drawRows();
    this.#mark();
    this.#updateButtons();
  }
}

/** Opens the color window; every choice arrives in `onPick`, closing in `onClose`. */
export function openColorPicker(app: App, options: ColorPickerOptions): ColorPickerModal {
  const modal = new ColorPickerModal(app, options);
  modal.open();
  return modal;
}

/** A dot is a button: click, tap, Enter and Space. */
function onActivate(el: HTMLElement, run: () => void): void {
  el.addEventListener('click', run);
  el.addEventListener('keydown', (evt) => {
    if (evt.key !== 'Enter' && evt.key !== ' ') return;
    evt.preventDefault();
    run();
  });
}
