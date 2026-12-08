//                                                                                                              
// colour window, in Eagle's order), its name, its place in the sort «By mark», and the tile's marks from a file's
// mark and its open discussions. No `obsidian` import.
import { openMessages } from '../comments/comments.ts';
import { t } from '../i18n/dict/marks.ts';
import { MARKS, type FileComment, type Mark } from '../storage/types.ts';

/*                                                                                                                 */
const MARK_HEX: Readonly<Record<Exclude<Mark, 'grey'>, string>> = {
  red: '#ff007e',
  orange: '#ff9c00',
  yellow: '#bfd300',
  green: '#00ff8f',
  blue: '#4ea7fc',
  purple: '#b18cff',
};

/** The CSS colour of a mark: its tone of the bright row; grey follows the theme, as the palette's own grey. */
export function markCss(mark: Mark): string {
  return mark === 'grey' ? 'var(--text-muted)' : MARK_HEX[mark];
}

const NAMES = {
  red: 'markRed',
  orange: 'markOrange',
  yellow: 'markYellow',
  green: 'markGreen',
  blue: 'markBlue',
  purple: 'markPurple',
  grey: 'markGrey',
} as const satisfies Record<Mark, string>;

/** A mark's name in the current language: the colour's name (names of one's own come with the settings). */
export const markName = (mark: Mark): string => t(NAMES[mark]);

/** The sort «By mark»: the palette's order, a file without a mark after every marked one. */
export function markRank(mark: Mark | null): number {
  return mark === null ? MARKS.length : MARKS.indexOf(mark);
}

/** The mark all `paths` have; `null` — none, or they differ. */
export function commonMark(markOf: (path: string) => Mark | null, paths: readonly string[]): Mark | null {
  const first = paths.length ? markOf(paths[0]!) : null;
  return paths.every((path) => markOf(path) === first) ? first : null;
}

/** What a pick writes: the mark picked, or none when it is the mark all the files have already (a toggle). */
export const pickedMark = (shared: Mark | null, picked: Mark | null): Mark | null =>
  picked !== null && shared === picked ? null : picked;

/** The most a tile's number shows; more reads «99+». */
export const TILE_COUNT_MAX = 99;

/* 
                                                                                                                    
                                                                                                          
                                                                             
 */
export function tileMarks(comments: readonly FileComment[], mark: Mark | null): string[] {
  const out: string[] = [];
  const open = comments.length ? openMessages(comments) : 0;
  if (open > 0)
    out.push('has-comment', 'has-open-comment', `buba-count-${Math.min(open, TILE_COUNT_MAX + 1)}`);
  if (mark) out.push('has-mark', `buba-mark-${mark}`);
  return out;
}

/** The number a tile shows from its marks: `0` — none; above the maximum, «99+». */
export function tileCount(marks: readonly string[]): string {
  const cls = marks.find((each) => each.startsWith('buba-count-'));
  const n = cls ? Number(cls.slice('buba-count-'.length)) : 0;
  return n > TILE_COUNT_MAX ? `${TILE_COUNT_MAX}+` : n > 0 ? String(n) : '';
}

/** The mark a tile's marks name; `null` — none. */
export function tileMark(marks: readonly string[]): Mark | null {
  const cls = marks.find((each) => each.startsWith('buba-mark-'));
  const mark = cls?.slice('buba-mark-'.length);
  return mark && (MARKS as readonly string[]).includes(mark) ? (mark as Mark) : null;
}
