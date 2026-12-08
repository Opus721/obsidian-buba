// Icon values of rows, fields and bases (`box`, `box:red`, `box:#ff007e`, or an emoji from Notion), what the
// picker remembers as recent, and its search. No `obsidian` here: which Lucide ids exist is the caller's list.
import { strings } from '../i18n/dict/bases.ts';

export type IconValue =
  | { kind: 'icon'; id: string; color?: string }
  | { kind: 'emoji'; text: string }
  /** Anything else (text, markup, a broken color): drawn as a neutral "unknown icon", never as text. */
  | { kind: 'bad' };

const ICON = /^([a-z0-9-]+)(?::(#[0-9a-fA-F]{6}|[a-z]+))?$/;
/** Emoji pieces: pictographs, flags, skin tones, keycap parts, joiners and the emoji variation selector. */
const EMOJI_PART =
  /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\p{Emoji_Component}|‍|️|⃣)+$/u;
const EMOJI_CORE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
/** The longest emoji (a family, a flag with tags) is about ten code points; longer is a string of emoji. */
const EMOJI_MAX = 12;

/**
 * Whether `s` is one emoji (or a short run of them), not text that happens to hold one. A pictograph drawn as a
 * text character by default (©, ❤, ☺ without the emoji selector U+FE0F) is a symbol, not an emoji, and not an
 * icon (review 3, P-10); "❤️" with the selector is.
 */
export function isEmoji(s: string): boolean {
  if (!EMOJI_PART.test(s) || !EMOJI_CORE.test(s) || [...s].length > EMOJI_MAX) return false;
  const points = [...s];
  return points.every(
    (p, i) =>
      !/\p{Extended_Pictographic}/u.test(p) ||
      /\p{Emoji_Presentation}/u.test(p) ||
      points[i + 1] === '\ufe0f',
  );
}

/** Reads an icon value (review 2B, I-1): only an icon id with an optional color, or an emoji, is drawn as such. */
export function parseIconValue(raw: string): IconValue {
  const v = raw.trim();
  const m = ICON.exec(v);
  if (m) return m[2] ? { kind: 'icon', id: m[1]!, color: m[2] } : { kind: 'icon', id: m[1]! };
  if (isEmoji(v)) return { kind: 'emoji', text: v };
  return { kind: 'bad' };
}

export const RECENT_MAX = 24;

/**
 * Recent icons as remembered, newest first: icons only, one entry per icon id, with the color it was last
 * picked with (review 2B, I-5: "anchor" and "anchor:#00ff8f" were two entries).
 */
export function recentIcons(stored: unknown): string[] {
  if (!Array.isArray(stored)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of stored) {
    if (typeof v !== 'string') continue;
    const p = parseIconValue(v);
    if (p.kind !== 'icon' || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(v.trim());
    if (out.length === RECENT_MAX) break;
  }
  return out;
}

/** The recent list after picking `value`: it goes first and replaces the same icon in another color. */
export function rememberIcon(stored: unknown, value: string): string[] {
  return recentIcons([value, ...(Array.isArray(stored) ? (stored as unknown[]) : [])]);
}

/** Keyword groups: words in every language of the dictionary (stems for Russian) and the icons they find. */
const ICON_WORDS = [
  ['iconWordsHome', ['house', 'building', 'building-2', 'hotel']],
  ['iconWordsCalendar', ['calendar', 'calendar-days', 'calendar-check', 'calendar-clock', 'calendar-range']],
  ['iconWordsTask', ['square-check', 'circle-check', 'check', 'list-checks', 'list-todo', 'clipboard-check']],
  [
    'iconWordsProject',
    ['folder-kanban', 'square-kanban', 'kanban', 'briefcase', 'layout-dashboard', 'target', 'rocket'],
  ],
  ['iconWordsFolder', ['folder', 'folder-open', 'folders', 'archive']],
  ['iconWordsFile', ['file', 'file-text', 'files', 'notebook', 'sticky-note']],
  [
    'iconWordsMoney',
    [
      'banknote',
      'wallet',
      'coins',
      'credit-card',
      'receipt',
      'piggy-bank',
      'russian-ruble',
      'dollar-sign',
      'circle-dollar-sign',
    ],
  ],
  [
    'iconWordsPerson',
    ['user', 'users', 'user-round', 'users-round', 'contact', 'person-standing', 'id-card'],
  ],
  ['iconWordsStar', ['star', 'sparkles']],
  ['iconWordsFlag', ['flag', 'bookmark', 'tag', 'tags']],
  ['iconWordsMail', ['mail', 'inbox', 'send']],
  ['iconWordsPhone', ['phone', 'smartphone']],
  ['iconWordsTime', ['clock', 'timer', 'hourglass', 'alarm-clock']],
  ['iconWordsImage', ['image', 'images', 'camera']],
  ['iconWordsVideo', ['video', 'film', 'clapperboard']],
  ['iconWordsMusic', ['music', 'headphones', 'volume-2']],
  ['iconWordsSettings', ['settings', 'sliders-horizontal', 'wrench']],
  ['iconWordsSearch', ['search']],
  ['iconWordsHeart', ['heart']],
  ['iconWordsWarning', ['triangle-alert', 'circle-alert', 'octagon-alert']],
  ['iconWordsIdea', ['lightbulb']],
  ['iconWordsLink', ['link', 'link-2']],
  ['iconWordsPlace', ['map-pin', 'map', 'globe']],
  ['iconWordsShop', ['shopping-cart', 'shopping-bag', 'store']],
  ['iconWordsBox', ['box', 'package', 'truck']],
  ['iconWordsBook', ['book', 'book-open', 'library', 'graduation-cap']],
  ['iconWordsChat', ['message-circle', 'message-square', 'messages-square']],
  ['iconWordsLock', ['lock', 'key', 'shield']],
  ['iconWordsCar', ['car', 'bus', 'truck']],
  ['iconWordsFood', ['utensils', 'coffee', 'chef-hat']],
  ['iconWordsWork', ['briefcase', 'building-2']],
  ['iconWordsTrash', ['trash-2', 'trash']],
  ['iconWordsChart', ['chart-bar', 'chart-line', 'chart-pie', 'trending-up']],
  ['iconWordsRepair', ['hammer', 'wrench', 'drill', 'paint-roller', 'ruler']],
  ['iconWordsWeather', ['sun', 'cloud', 'moon']],
  ['iconWordsGift', ['gift', 'party-popper']],
  ['iconWordsTravel', ['plane', 'luggage', 'map']],
  ['iconWordsHealth', ['heart-pulse', 'stethoscope', 'pill', 'dumbbell']],
  //                                                                                                       
  ['iconWordsCat', ['cat']],
  ['iconWordsDog', ['dog']],
  ['iconWordsFish', ['fish', 'fish-symbol']],
  ['iconWordsBird', ['bird', 'feather', 'egg']],
  ['iconWordsRabbit', ['rabbit']],
  ['iconWordsSquirrel', ['squirrel']],
  ['iconWordsTurtle', ['turtle']],
  ['iconWordsRat', ['rat']],
  ['iconWordsSnail', ['snail']],
  ['iconWordsBug', ['bug', 'worm']],
  [
    'iconWordsAnimal',
    [
      'paw-print',
      'cat',
      'dog',
      'fish',
      'bird',
      'rabbit',
      'squirrel',
      'turtle',
      'rat',
      'snail',
      'bug',
      'bone',
    ],
  ],
] as const satisfies readonly (readonly [string, readonly string[]])[];

let wordIndex: [string, readonly string[]][] | null = null;

/** Every keyword of every language with its icons, built once. */
function words(): [string, readonly string[]][] {
  if (wordIndex) return wordIndex;
  wordIndex = [];
  for (const [key, ids] of ICON_WORDS)
    for (const dict of Object.values(strings)) {
      const w = (dict as Partial<Record<string, unknown>>)[key];
      if (typeof w === 'string')
        for (const word of w.split('|')) if (word.trim()) wordIndex.push([word.trim().toLowerCase(), ids]);
    }
  return wordIndex;
}

/** Queries shorter than this search nothing: one letter matches half the dictionary (review 3, P-13). */
export const SEARCH_MIN = 2;

/* 
                                                                                                            
                                                                                                           
                                                                                                            
                                                                                                                 
                                                                                                              
                                                                                                         
            
 */
export function searchIcons(ids: readonly string[], query: string): string[] {
  const q = query.trim().toLowerCase();
  if (q.length < SEARCH_MIN) return [...ids];
  const rank = (id: string) => (id === q ? 0 : id.startsWith(q) ? 1 : id.split('-').includes(q) ? 2 : 3);
  const out = ids.filter((id) => id.includes(q)).sort((a, b) => rank(a) - rank(b));
  const seen = new Set(out);
  const known = new Set(ids);
  const exact: (readonly string[])[] = [];
  const typed: (readonly string[])[] = [];
  let stem = '';
  let stemGroups: (readonly string[])[] = [];
  for (const [word, group] of words()) {
    if (word === q) exact.push(group);
    else if (word.startsWith(q)) typed.push(group);
    else if (q.startsWith(word) && word.length >= stem.length) {
      if (word.length > stem.length) stemGroups = [];
      stem = word;
      stemGroups.push(group);
    }
  }
  const groups = exact.length ? exact : [...typed, ...stemGroups];
  for (const group of groups)
    for (const id of group)
      if (known.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
  return out;
}
