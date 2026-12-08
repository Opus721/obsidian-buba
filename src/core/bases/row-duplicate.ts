// «Duplicate» of a row, as Notion's (audit 31.10): a new row of the same base, right under the original, with the
// same title, icon, values and text. Its files are its own: the original's files folder is copied to the new row's
// and every link into it — in a value or in the text — points at the copy, so deleting either row never takes the
// other's files. Comments stay with the original (they are a conversation about that row). Who made it and when are
// the new row's; its place in a manual order is set by the view (under the original).
import { NUMBER_KEY } from './log/numbers.ts';
import { RANK_KEY } from './rank.ts';
import {
  ALIASES_KEY,
  CREATED_BY_KEY,
  CREATED_KEY,
  EDITED_KEY,
  ID_KEY,
  TITLE_KEY,
  type Frontmatter,
} from './row.ts';

/* 
                                                                                                                    
                                                                                                                   
 */
const NOT_COPIED: ReadonlySet<string> = new Set([
  ID_KEY,
  CREATED_KEY,
  EDITED_KEY,
  TITLE_KEY,
  ALIASES_KEY,
  CREATED_BY_KEY,
  RANK_KEY,
  NUMBER_KEY,
]);

/** `value` with every text naming `from` (the original's files folder, `…/files/<id>/`) naming `to` instead. */
export function relinked(value: unknown, from: string, to: string): unknown {
  if (typeof value === 'string') return value.split(from).join(to);
  if (Array.isArray(value)) return value.map((v) => relinked(v, from, to));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, relinked(v, from, to)]));
  return value;
}

/**
 * The values a duplicate gets from the original's frontmatter: all but the original's own keys, links into the
 * original's files folder `fromDir` pointing at the copy's `toDir`.
 */
export function duplicateValues(fm: Frontmatter, fromDir: string, toDir: string): Frontmatter {
  const out: Frontmatter = {};
  const from = `${fromDir}/`;
  const to = `${toDir}/`;
  for (const [key, value] of Object.entries(fm))
    if (!NOT_COPIED.has(key) && value !== undefined) out[key] = relinked(value, from, to);
  return out;
}

/* 
                                                                                                                     
                                                                                                                   
                                                                                                              
 */
export function relinkedNames(value: unknown, targets: Readonly<Record<string, string>>): unknown {
  if (typeof value === 'string') {
    let out = value;
    for (const [text, path] of Object.entries(targets)) {
      if (!text || text === path) continue;
      for (const end of [']]', '|', '#']) out = out.split(`[[${text}${end}`).join(`[[${path}${end}`);
      // A Markdown link is written as Obsidian writes it: spaces as `%20`, the rest as it is.
      for (const written of new Set([text, text.replace(/ /g, '%20')]))
        for (const end of [')', '#'])
          out = out.split(`](${written}${end}`).join(`](${path.replace(/ /g, '%20')}${end}`);
    }
    return out;
  }
  if (Array.isArray(value)) return value.map((v) => relinkedNames(v, targets));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, relinkedNames(v, targets)]));
  return value;
}
