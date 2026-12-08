//                                                                                                           
// `buba-created` (creation time, ISO: file dates change with Sync and copying), `title`, `aliases: [title]`
// (search and link suggestions find the row by title) and the field values under their keys.
import { createdOf, knownTime, SEED_TIME } from './created.ts';
import { noteKey, type FieldSchema } from './fields.ts';
import { idTime, seededId, textHash } from './ids.ts';
import { civilToday } from './dates.ts';
import { civilText } from './days.ts';
import { RANK_KEY } from './rank.ts';
import { parsePriority, statusDefault } from './status.ts';
import { isEmpty } from './values.ts';
import { ROW_FORMAT_KEY, STATUS_RECEIPT_KEY } from './row-format.ts';

export const ID_KEY = 'buba-id';
export const CREATED_KEY = 'buba-created';
/* 
                                                                                                                    
                                                                                                    
 */
export const EDITED_KEY = 'buba-edited';
export const TITLE_KEY = 'title';
export const ALIASES_KEY = 'aliases';
/**
 * Who made the row (D6, D-4): the vault owner's name for a row made by hand, the agent's role for one made by an
 * agent command. A plain property: a «People» field on it shows it as «Created by».
 */
export const CREATED_BY_KEY = 'buba-created-by';
/** Row icon: a Lucide id with an optional `:color`, or an emoji from Notion. Not a field. */
export const ICON_KEY = 'icon';

/** Keys the module writes itself: not fields, never offered as properties. */
export const SERVICE_KEYS: ReadonlySet<string> = new Set([
  ID_KEY,
  CREATED_KEY,
  TITLE_KEY,
  ALIASES_KEY,
  ICON_KEY,
  RANK_KEY,
  EDITED_KEY,
  ROW_FORMAT_KEY,
  STATUS_RECEIPT_KEY,
]);

export type Frontmatter = Record<string, unknown>;

/** Title of a row: `title`, else `fallback` (the file name). */
export function titleOf(fm: Frontmatter | null | undefined, fallback = ''): string {
  const title = fm?.[TITLE_KEY];
  if (typeof title === 'string') return title;
  if (typeof title === 'number') return String(title);
  return fallback;
}

/**
 * Sets the title in place: `title`, and in `aliases` the old title replaced by the new one, other aliases
 * kept. An empty title removes both.
 */
export function applyTitle(fm: Frontmatter, title: string): void {
  const next = title.trim();
  const old = titleOf(fm);
  const aliases = Array.isArray(fm[ALIASES_KEY])
    ? (fm[ALIASES_KEY] as unknown[]).filter((a): a is string => typeof a === 'string')
    : typeof fm[ALIASES_KEY] === 'string'
      ? [fm[ALIASES_KEY]]
      : [];
  const kept = aliases.filter((a) => a !== old && a !== next);
  if (next) {
    fm[TITLE_KEY] = next;
    fm[ALIASES_KEY] = [next, ...kept];
  } else {
    delete fm[TITLE_KEY];
    if (kept.length) fm[ALIASES_KEY] = kept;
    else delete fm[ALIASES_KEY];
  }
}

/**
 * «Last edited» of a row that has none yet (G22): its «Created», else the seed time — «unknown» (D2). Written with the
 * row from its first moment, so the first edit on two devices changes that one line on both instead of each adding
 * its own `buba-edited:` line, which Sync's merge of the two would keep twice — YAML no frontmatter reads.
 */
export function firstEdited(fm: Frontmatter): string {
  const created = fm[CREATED_KEY];
  return typeof created === 'string' && knownTime(created) !== null
    ? created
    : new Date(SEED_TIME).toISOString();
}

/**
 * Frontmatter of a new row: «Last edited», id, creation time, title, aliases and the given values (empty ones left
 * out). «Last edited» is the creation time (G22, `firstEdited`) and is the first line, the id between it and
 * «Created»: when two devices edit a row before Sync (each restamps it), Obsidian's merge of the two texts lays a
 * stamp's change on the line most like it — «Created», which is read from the id now (`stampValue`) — and never on a
 * line of the person's; nor a rename or a value change on the stamp. Measured over Obsidian 1.14.4's merge (G02,
 * review R2): no value or title lost in more than 0.2 % of merges of any kind of row, against up to 12 % with the line
 * under «Created» (542194e4) and up to 16 % under the title (3ead08ea), where a rename against a value on a row made
 * by «New» left its properties unreadable in up to 12 %. The title comes next from the start; a row made untitled
 * gets it there when it is named (`placeTitle`). Rows written before keep their order — nothing rewrites them.
 */
export function newRowFrontmatter(
  rowId: string,
  created: number,
  title: string,
  values: Frontmatter = {},
): Frontmatter {
  const at = new Date(created).toISOString();
  const fm: Frontmatter = { [EDITED_KEY]: at, [ID_KEY]: rowId, [CREATED_KEY]: at };
  applyTitle(fm, title);
  for (const [key, value] of Object.entries(values))
    if (!SERVICE_KEYS.has(key) && !isEmpty(value)) fm[key] = value;
  return fm;
}

/** Keys a row's properties open with, in any order Buba wrote them; its title comes under them (`placeTitle`). */
const LEAD: ReadonlySet<string> = new Set([EDITED_KEY, ID_KEY, CREATED_KEY]);

/**
 * A row named for the first time (`applyTitle` on a row without `title`): `title` and `aliases` move from the end,
 * where a new key goes, to right under the keys the properties open with («Last edited», id, «Created») — away from
 * the line a value changes on the other device (G02 R2). In place, keys in that order; nothing else moves.
 */
export function placeTitle(fm: Frontmatter): void {
  if (!(TITLE_KEY in fm)) return;
  const keys = Object.keys(fm);
  let lead = 0;
  while (lead < keys.length && LEAD.has(keys[lead]!)) lead++;
  const named = [TITLE_KEY, ALIASES_KEY].filter((k) => k in fm);
  const order = [...keys.slice(0, lead), ...named, ...keys.slice(lead).filter((k) => !named.includes(k))];
  if (order.every((k, i) => k === keys[i])) return;
  const entries = order.map((k) => [k, fm[k]] as const);
  for (const k of keys) delete fm[k];
  Object.defineProperties(fm, Object.getOwnPropertyDescriptors(Object.fromEntries(entries)));
}

/* 
                                                                                                             
                                                                                                    
                                                                                                             
                                                            
 */
export function defaultValue(f: FieldSchema, today: string): unknown {
  const def = f.default;
  const option = (name: unknown) => typeof name === 'string' && !!f.options?.some((o) => o.name === name);
  switch (f.type) {
    case 'status':
      return statusDefault(f);
    case 'select':
      return option(def) ? def : null;
    case 'multi': {
      const list = (Array.isArray(def) ? def : [def]).filter(option);
      return list.length ? list : null;
    }
    case 'priority':
      return typeof def === 'string' ? parsePriority(def) : null;
    case 'checkbox':
      return def === CHECKED ? true : null;
    case 'date':
      return def === TODAY ? today : null;
    default:
      return null;
  }
}

/** `default` of a checkbox that starts checked, of a date that starts today. */
export const CHECKED = 'checked';
export const TODAY = 'today';

/**
 * The values a new row starts with ("New" in a view, a relation's "Create", quick add, the agent's
 * `buba:row-new`): `values` plus the defaults of the fields not given (`defaultValue`). `today` is the
 * device's day, for a date that starts today.
 */
export function newRowValues(
  fields: readonly FieldSchema[],
  values: Frontmatter = {},
  today: string = civilText(civilToday()),
): Frontmatter {
  const all = { ...values };
  for (const f of fields) {
    const key = noteKey(f.prop);
    // A link a filter gives as a list (`list(note["Project"]).contains(this.file)`) is one link in a field
    // limited to one: the row is written as the field's own "Choose" would write it.
    if (key && key in all && f.type === 'relation' && f.limit === 'one' && Array.isArray(all[key]))
      all[key] = (all[key] as unknown[])[0] ?? null;
    if (!key || key in all) continue;
    const value = defaultValue(f, today);
    if (!isEmpty(value)) all[key] = value;
  }
  return all;
}

/** What adopting a note found in `rows/` without an id does (review 2A, N2; review 3, P-8). */
export interface Adoption {
  /** The row id: the file name when it is an id already, else the first seeded candidate. */
  id: string;
  /**
   * The n-th candidate id (0 is `id`), for when a file of that name is there already: the same list on every
   * device, so two devices adopting the same note write the same file.
   */
  candidate(n: number): string;
  /** The file is renamed to `<id>.md`. */
  rename: boolean;
  /** Fills a frontmatter in place: the id, a creation time if one is known, title from the file name, aliases. */
  apply(fm: Frontmatter, id?: string): void;
}

/**
 * Adopts a note put in a base's `rows/` by hand, by Obsidian's own "New" or by an agent: a row needs `buba-id`
 * and is named by it. `null` when the note is a row already. A note named by an id keeps its name (a row being
 * created: same id, created at the id's time); any other gets an id seeded by `seed` (the base and the note's
 * path) and the creation date written in the note — the same on every device, never the file's time or a
 * random one, so two devices that both see the note before Sync carries the other's rename write one row, not
 * two. Without a written date the creation time is unknown: `buba-created` is left out (review 3, D2) and the
 * id is seeded with SEED_TIME. Its file name becomes its title unless it has one.
 */
/**
 * The seed of an adopted note's id (review 4, NEW-1): the base, the path and a hash of the note's text as it
 * was found. The same note brought to two devices gets one id, so the two adoptions write one file; two
 * different notes of one path — "Untitled.md" made by Obsidian's own "New" on two devices before Sync — get
 * two ids, two rows. Line ends and trailing spaces do not count: Sync and editors differ in them.
 */
export function adoptionSeed(baseId: string, path: string, text: string): string {
  const norm = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trimEnd();
  return `${baseId}:${path}:${textHash(norm)}`;
}

export function adoption(
  fm: Frontmatter | null | undefined,
  basename: string,
  seed: string,
  isId: (text: unknown) => boolean,
): Adoption | null {
  if (isId(fm?.[ID_KEY])) return null;
  const named = isId(basename);
  const written = fm ? createdOf(fm) : null;
  const idAt = named ? idTime(basename) : Number.NaN;
  const created = written ?? (Number.isFinite(idAt) && idAt !== SEED_TIME ? idAt : null);
  const candidate = (n: number) =>
    named && n === 0
      ? basename
      : seededId(written ?? SEED_TIME, n ? `adopt:${seed}#${n + 1}` : `adopt:${seed}`);
  const first = candidate(0);
  return {
    id: first,
    candidate,
    rename: !named,
    apply(f, id = first) {
      f[ID_KEY] = id;
      if (knownTime(f[CREATED_KEY]) === null) {
        if (created !== null) f[CREATED_KEY] = new Date(created).toISOString();
        else delete f[CREATED_KEY];
      }
      // The line «Last edited» changes from now on (G22, `firstEdited`).
      if (typeof f[EDITED_KEY] !== 'string') f[EDITED_KEY] = firstEdited(f);
      const title = titleOf(f, named ? '' : basename);
      if (title) applyTitle(f, title);
    },
  };
}
