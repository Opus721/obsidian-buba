//                                                                                                       
// `src/platform/ui/` in its states on one page. For checking, not for the person: opened by the plugin's
//                                                                                                                
//                                                                                     
import { Modal, setIcon, type App } from 'obsidian';
import { markCss, markName } from '../../core/marks/mark.ts';
import { t } from '../../core/i18n/dict/platform.ts';
import { MARKS } from '../../core/storage/types.ts';
import { FIXED_COLORS } from '../../core/color/palette.ts';
import { colorCss } from '../../core/color/value.ts';
import { colorDot } from './color-dot.ts';
import { foldMark, setFolded } from './fold-mark.ts';
import { collapseMotion, expandMotion } from './fold-motion.ts';
import { iconButton, type IconButtonLook } from './icon-button.ts';
import { menuRow, windowHead } from './menu-row.ts';
import { plate } from './plate.ts';
import { priorityMark } from './priority-mark.ts';
import { groupTitle, sectionTitle } from './section-title.ts';
import { segmented } from './segmented.ts';
import { tab } from './tab.ts';
import { textButton } from './text-button.ts';
import './gallery.css';
import { markBubaModal } from './buba-modal.ts';

export class GalleryModal extends Modal {
  constructor(app: App) {
    super(app);
    markBubaModal(this, { sheet: false });
  }

  override onOpen(): void {
    this.modalEl.addClass('buba-gallery');
    this.setTitle(t('galleryTitle'));
    drawGallery(this.contentEl);
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

/** Every shared element in its states, one section each. */
export function drawGallery(el: HTMLElement): void {
  el.empty();
  //                                                                
  sectionTitle(el, t('galleryText'));
  const text = el.createDiv({ cls: 'buba-gallery-row' });
  text.createSpan({ cls: 'buba-gallery-text-main', text: t('galleryTextMain') });
  text.createSpan({ cls: 'buba-gallery-text-quiet', text: t('galleryTextQuiet') });
  text.createSpan({ cls: 'buba-gallery-text-faint', text: t('galleryTextFaint') });
  text.createSpan({ cls: 'buba-gallery-text-quiet buba-gallery-digits', text: '10 · 11 · 18 · 111' });
  //                                                                     
  sectionTitle(el, t('galleryTitles'));
  const titles = el.createDiv({ cls: 'buba-gallery-window' });
  sectionTitle(titles, t('gallerySample'));
  groupTitle(titles, t('galleryGroupSample'), '', {
    first: true,
    action: { text: t('galleryGroupAction'), onClick: () => {} },
  });
  menuRow(
    titles,
    { icon: 'list', name: t('galleryMenuLayout'), value: t('galleryMenuLayoutValue'), mark: 'arrow' },
    '',
  );
  //                                                                                               
  sectionTitle(el, t('galleryMenu'));
  const win = el.createDiv({ cls: 'buba-gallery-window' });
  windowHead(win, { title: t('galleryMenuTitle'), back: () => {}, close: () => {} });
  groupTitle(win, t('galleryGroupSample'), '', { first: true, inset: true });
  menuRow(win, {
    icon: 'layout-list',
    name: t('galleryMenuLayout'),
    value: t('galleryMenuLayoutValue'),
    mark: 'arrow',
  });
  menuRow(win, { icon: 'ruler', name: t('galleryMenuSize'), value: '14', mark: 'arrow' });
  groupTitle(win, t('galleryTitles'), '', { inset: true });
  menuRow(win, { icon: 'circle', name: t('galleryMenuChosen'), mark: 'check', grip: true }).row.addClass(
    'is-selected',
  );
  menuRow(win, { icon: 'circle-dashed', name: t('galleryMenuOther'), mark: null, grip: true });
  menuRow(win, { icon: 'plus', name: t('galleryMenuAdd'), quiet: true });
  //                                                                            
  sectionTitle(el, t('galleryButtons'));
  const buttons = el.createDiv({ cls: 'buba-gallery-row' });
  textButton(buttons, t('galleryButtonQuiet'), 'quiet');
  textButton(buttons, t('galleryButtonNormal'), 'normal');
  textButton(buttons, t('galleryButtonMain'), 'main');
  textButton(buttons, t('galleryButtonAdd'), 'quiet', { icon: 'plus' });
  textButton(buttons, t('galleryButtonMain'), 'main', { foot: true });
  //                                                          
  sectionTitle(el, t('galleryIconButton'));
  const icons = el.createDiv({ cls: 'buba-gallery-row' });
  const looks: (IconButtonLook[] | 'disabled')[] = [[], ['small'], ['medium'], ['filled'], 'disabled'];
  for (const look of looks) {
    const b = iconButton(
      icons.createDiv({ cls: 'clickable-icon', attr: { 'aria-label': t('galleryLooks') } }),
      ...(look === 'disabled' ? [] : look),
    );
    setIcon(b, 'settings');
    if (look === 'disabled') b.addClass('is-disabled');
  }
  el.createDiv({ cls: 'buba-gallery-note', text: t('galleryLooks') });
  //                                               
  sectionTitle(el, t('gallerySegmented'));
  segmented(
    el.createDiv({ cls: 'buba-gallery-row' }),
    [
      { value: 'one', label: t('gallerySegmentOne') },
      { value: 'two', label: t('gallerySegmentTwo') },
    ],
    'two',
    () => {},
  );
  sectionTitle(el, t('galleryTabs'));
  const tabs = el.createDiv({ cls: 'buba-gallery-row buba-gallery-tight' });
  tab(tabs, t('galleryTabActive'), { icon: 'list', active: true });
  tab(tabs, t('galleryTabOther'), { icon: 'list' });
  tab(tabs, t('galleryTabOther'), {});
  //                   
  sectionTitle(el, t('galleryPlate'));
  const p = plate(el);
  groupTitle(p, t('galleryGroupSample'), '', { first: true });
  p.createDiv({ text: t('galleryTextMain') });
  //                                                             
  sectionTitle(el, t('galleryPriority'));
  const flags = el.createDiv({ cls: 'buba-gallery-row' });
  for (const level of ['urgent', 'high', 'medium', 'low', null] as const) priorityMark(flags, level);
  sectionTitle(el, t('galleryFoldMarks'));
  const folds = el.createDiv({ cls: 'buba-gallery-row' });
  foldMark(folds, true);
  foldMark(folds, false);
  //                                                                                         
  sectionTitle(el, t('galleryPalette'));
  const swatches = el.createDiv({ cls: 'buba-gallery-row buba-gallery-tight' });
  for (const value of FIXED_COLORS)
    swatches.createSpan({
      cls: 'buba-gallery-swatch',
      attr: { style: `--buba-dot: ${colorCss(value) ?? ''}` },
    });
  const row = el.createDiv({ cls: 'buba-gallery-row buba-gallery-tight' });
  for (const value of FIXED_COLORS) colorDot(row, colorCss(value) ?? '');
  sectionTitle(el, t('galleryColorDot'));
  const dots = el.createDiv({ cls: 'buba-gallery-row' });
  for (const mark of MARKS) {
    const item = dots.createDiv({ cls: 'buba-gallery-dot' });
    colorDot(item, markCss(mark));
    item.createSpan({ text: markName(mark) });
  }
  //                                                                                                     
  sectionTitle(el, t('galleryFold'));
  const head = el.createDiv({ cls: 'buba-gallery-fold-head' });
  const arrow = foldMark(head, true);
  head.createSpan({ text: t('galleryFold') });
  const body = el.createDiv({ cls: 'buba-gallery-fold-body' });
  for (let n = 1; n <= 4; n++) body.createDiv({ text: t('galleryFoldItem', { n }) });
  let open = true;
  head.addEventListener('click', () => {
    open = !open;
    setFolded(arrow, !open);
    if (open) {
      body.show();
      expandMotion(body);
    } else collapseMotion(body, () => body.hide());
  });
}
