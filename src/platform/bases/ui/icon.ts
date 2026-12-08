// Icons of rows and fields, as in Notion: a value is `<lucide id>:<color>` (`box:red`) or, for icons that came
// from Notion, an emoji shown as is. The picker offers Lucide icons only: icons without emoji was decided on
// 27.10 (spec, addition item 9), and an emoji already in a row stays.
import { getIconIds, setIcon, type App } from 'obsidian';
import { optionColorCss } from '../../../core/bases/colors.ts';
import {
  parseIconValue,
  recentIcons,
  rememberIcon,
  SEARCH_MIN,
  searchIcons,
} from '../../../core/bases/icon-value.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { drawColorDots } from './color-dots.ts';
import { focusSearch, Popover } from './popover.ts';
import './icon.css';

/** Recently picked icons, per vault (Obsidian's local storage). */
const RECENT_KEY = 'buba-bases-recent-icons';

export function isIconValue(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

/** Drawn for a value that is not an icon (text, markup, a broken color, an id Lucide does not have). */
const UNKNOWN_ICON = 'circle-dashed';
/** Longest piece of a bad value quoted in its tooltip. */
const QUOTE_MAX = 60;

/**
 * Draws an icon into `el`; `false` when there is none (then `fallback` is drawn if given). A value that is not an
 * icon or an emoji is drawn as a neutral icon of the same size, never as its text, and says so on hover
 * (review 2B, I-1, I-2): text could run over the tabs, and an unknown id left an empty slot.
 */
export function renderIcon(el: HTMLElement, value: unknown, fallback?: string): boolean {
  el.empty();
  el.removeAttribute('data-color');
  el.removeClass('is-emoji', 'has-color', 'is-unknown');
  if (el.dataset.unknownTip) {
    // The slot's own tooltip (as "Base icon") comes back once the value is an icon again.
    if (el.dataset.ownTip) el.setAttr('aria-label', el.dataset.ownTip);
    else el.removeAttribute('aria-label');
    delete el.dataset.unknownTip;
    delete el.dataset.ownTip;
  }
  if (!isIconValue(value)) {
    if (fallback) setIcon(el, fallback);
    return false;
  }
  const p = parseIconValue(value);
  if (p.kind === 'emoji') {
    // An emoji that came from Notion is shown as is; the picker offers icons only.
    el.addClass('is-emoji');
    el.setText(p.text);
    return true;
  }
  if (p.kind === 'icon') {
    setIcon(el, p.id);
    if (el.querySelector('svg')) {
      const css = optionColorCss(p.color);
      if (css) {
        el.addClass('has-color');
        el.setCssProps({ '--buba-base-icon': css });
      }
      return true;
    }
  }
  el.empty();
  el.addClass('is-unknown');
  setIcon(el, UNKNOWN_ICON);
  // The tooltip tells what is wrong, also on a slot with a tooltip of its own (the base icon, review 3, P-11):
  // that one is kept aside and comes back with a good value.
  const own = el.getAttribute('aria-label');
  if (own && !el.dataset.unknownTip) el.dataset.ownTip = own;
  const v = value.trim();
  el.setAttr(
    'aria-label',
    t('iconUnknown', { value: v.length > QUOTE_MAX ? `${v.slice(0, QUOTE_MAX)}\u2026` : v }),
  );
  el.dataset.unknownTip = '1';
  return true;
}

function recent(app: App): string[] {
  return recentIcons(app.loadLocalStorage(RECENT_KEY));
}

function remember(app: App, v: string): void {
  app.saveLocalStorage(RECENT_KEY, rememberIcon(app.loadLocalStorage(RECENT_KEY), v));
}

/** The icon picker: search, color, recent icons, "Remove". */
export function openIconPicker(
  app: App,
  anchor: HTMLElement,
  current: unknown,
  onPick: (value: string | null) => void,
): Popover {
  const pop = new Popover(app, anchor, 'buba-base-icon-pop', 360);
  const parsed = isIconValue(current) ? parseIconValue(current) : null;
  const now = parsed?.kind === 'icon' ? parsed : null;
  let color: string | null = now?.color && now.color !== 'gray' ? now.color : null;
  const value = (id: string) => (color ? `${id}:${color}` : id);
  const pick = (v: string | null) => {
    if (v) remember(app, v);
    pop.close();
    onPick(v);
  };

  const head = pop.el.createDiv({ cls: 'buba-base-icon-tabs' });
  head.createDiv({ cls: 'buba-base-icon-tab is-active', text: t('iconsTab') });
  head.createDiv({ cls: 'buba-base-icon-spacer' });
  const remove = head.createDiv({ cls: 'buba-base-icon-tab mod-remove', text: t('removeIcon') });
  remove.addEventListener('click', () => pick(null));

  const searchRow = pop.el.createDiv({ cls: 'buba-base-icon-search' });
  const input = searchRow.createEl('input', {
    cls: 'buba-base-picker-input',
    attr: { placeholder: t('search') },
  });
  // Colors as in Buba's color window: the palette, then pinned and recent colors, then "Custom" — the window
  // itself, the same one folders and tags use, with its pinned colors.
  const colors = pop.el.createDiv({ cls: 'buba-base-icon-colors' });
  const body = pop.el.createDiv({ cls: 'buba-base-icon-body' });
  input.addEventListener('input', () => fill());

  const ids = getIconIds()
    .map(String)
    .filter((id) => id.startsWith('lucide-'))
    .map((id) => id.slice('lucide-'.length));

  /** A color chosen while an icon is set recolors it at once; the picker stays open, as Buba's window does. */
  function setColor(next: string | null): void {
    color = next;
    drawColors();
    fill();
    if (now) onPick(value(now.id));
  }

  function drawColors(): void {
    // «Custom color…» closes the picker: Buba's color window is not covered by it, and its color applies to the
    //                             
    drawColorDots(app, colors, color, setColor, {
      title: t('iconColor'),
      none: true,
      beforeCustom: () => pop.close(),
    });
  }

  function cell(grid: HTMLElement, v: string, title: string): void {
    const b = grid.createDiv({ cls: 'buba-base-icon-cell', attr: { 'aria-label': title } });
    renderIcon(b, v);
    b.addEventListener('click', () => pick(v));
  }

  function fill(): void {
    body.empty();
    const typed = input.value.trim().toLowerCase();
    // One letter is no search yet: the picker stays as it opened (review 3, P-13).
    const q = typed.length < SEARCH_MIN ? '' : typed;
    const rec = recent(app);
    if (!q && rec.length) {
      body.createDiv({ cls: 'buba-base-pop-section', text: t('recent') });
      const grid = body.createDiv({ cls: 'buba-base-icon-grid' });
      // Each recent icon in the color it was last picked with (review 2B, I-5).
      for (const v of rec) {
        const p = parseIconValue(v);
        if (p.kind === 'icon') cell(grid, v, p.id);
      }
    }
    const found = searchIcons(ids, q);
    const grid = body.createDiv({ cls: 'buba-base-icon-grid mod-icons' });
    // More than a thousand icons: drawn in portions while scrolling.
    let at = 0;
    const more = () => {
      for (const id of found.slice(at, at + 240)) cell(grid, value(id), id);
      at += 240;
    };
    more();
    body.onscroll = () => {
      if (at < found.length && body.scrollTop + body.clientHeight > body.scrollHeight - 200) more();
    };
    if (!found.length) body.createDiv({ cls: 'buba-base-pop-hint', text: t('nothingFound') });
  }

  drawColors();
  fill();
  focusSearch(input);
  return pop;
}
