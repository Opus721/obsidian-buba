//                                                                                                               
// window, the file panel and the file menu. A click sets the mark on every file given; a click on the mark they
// all have takes it off. Text is only ever text.
import { Notice, setIcon } from 'obsidian';
import { commonMark as sharedMark, markCss, markName, pickedMark } from '../../core/marks/mark.ts';
import { t } from '../../core/i18n/dict/marks.ts';
import { MARKS, type FileMarks, type Mark } from '../../core/storage/types.ts';
import './mark-row.css';

/** The mark all `paths` have; `null` — none, or they differ. */
export const commonMark = (storage: Pick<FileMarks, 'mark'>, paths: readonly string[]): Mark | null =>
  sharedMark((path) => storage.mark(path), paths);

/** Sets `mark` on `paths`; the mark they all have already is taken off. Says so when the write fails. */
export async function pickMark(
  storage: FileMarks,
  paths: readonly string[],
  mark: Mark | null,
): Promise<void> {
  const next = pickedMark(commonMark(storage, paths), mark);
  try {
    await storage.setMark([...paths], next);
  } catch (error) {
    console.error('Buba: mark not set', error);
    new Notice(t('markFailed'));
  }
}

/**
 * Draws the row into `el`: a circle per mark, the current one ringed, then «No mark». `done` runs after a pick,
 * once the mark is written (the window draws itself again).
 */
export function drawMarkRow(
  el: HTMLElement,
  storage: FileMarks,
  paths: readonly string[],
  done?: () => void,
): HTMLElement {
  const row = el.createDiv({ cls: 'buba-mark-row', attr: { role: 'radiogroup', 'aria-label': t('mark') } });
  const now = commonMark(storage, paths);
  const pick = (mark: Mark | null) => void pickMark(storage, paths, mark).then(() => done?.());
  for (const mark of MARKS) {
    const dot = row.createDiv({
      cls: 'buba-mark-dot' + (mark === now ? ' is-chosen' : ''),
      attr: {
        role: 'radio',
        'aria-checked': String(mark === now),
        'aria-label': markName(mark),
        tabindex: '0',
      },
    });
    dot.setCssProps({ '--buba-mark': markCss(mark) });
    dot.addEventListener('click', () => pick(mark));
    dot.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick(mark);
      }
    });
  }
  const none = row.createDiv({
    cls: 'buba-mark-dot mod-none' + (now === null ? ' is-chosen' : ''),
    attr: { role: 'radio', 'aria-checked': String(now === null), 'aria-label': t('markNone'), tabindex: '0' },
  });
  setIcon(none, 'ban');
  none.addEventListener('click', () => pick(null));
  return row;
}
