//                                                                                                             
//                                                                                                                
//                                                                                                                
//                                                                                                                   
//                              
//
//                                                                                          
//                                                                                                            
//                                                                                                               
//                                                                                                                
import { JOURNAL_DIR } from '../storage/types.ts';
import { textHash } from './ids.ts';
import { COLOR_IDS, type SelectOption } from './fields.ts';
import { freeGlyph, freeTone, isPersonGlyph, type PersonGlyph } from './person-glyph.ts';

export const PEOPLE_DIR = `${JOURNAL_DIR}/people`;

export const PERSON_KINDS = ['person', 'agent'] as const;
export type PersonKind = (typeof PERSON_KINDS)[number];

export interface Person {
  /** The file name in `people/`: made from the first name, kept on a rename. */
  id: string;
  name: string;
  /** An option color (fields.ts `COLOR_IDS`): the avatar's. */
  color: string;
  kind: PersonKind;
  /*                                                                                                                   
                                                  */
  glyph?: PersonGlyph;
  /** The vault's owner: «Me», the default of a new row and the author of what the person does by hand. */
  me?: true;
  /** Hidden from the pickers; values that hold the name still show it. */
  archived?: true;
  /** Keys of a newer build, written back untouched. */
  extra?: Record<string, unknown>;
}

const KNOWN = new Set(['id', 'name', 'color', 'kind', 'me', 'archived']);

/** The id of a person first named `name`: the same on every device. */
export const personId = (name: string): string => `p${textHash(name.trim().toLocaleLowerCase())}`;

export const personPath = (id: string): string => `${PEOPLE_DIR}/${id}.json`;

/** The person id of a file path in `people/`, else `null`. */
export function personIdOf(path: string): string | null {
  if (!path.startsWith(`${PEOPLE_DIR}/`) || !path.endsWith('.json')) return null;
  const id = path.slice(PEOPLE_DIR.length + 1, -'.json'.length);
  return id && !id.includes('/') ? id : null;
}

/** A person from its file; `null` for what is not one (no name). The file name is the id. */
export function parsePerson(data: unknown, id: string): Person | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  const name = typeof d.name === 'string' ? d.name.trim() : '';
  if (!name) return null;
  const color = typeof d.color === 'string' && d.color ? d.color : 'gray';
  const kind: PersonKind = d.kind === 'agent' ? 'agent' : 'person';
  const person: Person = { id, name, color, kind };
  if (d.me === true) person.me = true;
  if (d.archived === true) person.archived = true;
  // A drawing this build does not know (a newer build's) stays in the file untouched, as any key it does not know.
  const glyph = isPersonGlyph(d.glyph);
  if (glyph) person.glyph = d.glyph as PersonGlyph;
  const extra = Object.fromEntries(
    Object.entries(d).filter(([k]) => !KNOWN.has(k) && !(k === 'glyph' && glyph)),
  );
  if (Object.keys(extra).length) person.extra = extra;
  return person;
}

export function personJson(person: Person): string {
  const out: Record<string, unknown> = { ...person.extra, id: person.id, name: person.name };
  out.color = person.color;
  out.kind = person.kind;
  if (person.glyph) out.glyph = person.glyph;
  if (person.me) out.me = true;
  if (person.archived) out.archived = true;
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** «Me» before anyone is written: the list is never empty, and the first edit writes the file. */
export function defaultMe(name: string): Person {
  return { id: personId(name), name, color: 'blue', kind: 'person', me: true };
}

/**
 * The list as the pickers show it: the written people, «Me» added when no written person is the owner; the owner
 * first, then people by name, then agents by name. Archived people are left out unless `all`.
 */
export function peopleList(written: Iterable<Person>, meName: string, all = false): Person[] {
  const list = [...written];
  // The owner: the one marked so, else the one named «Me» (a written option of the old «Assignee»), else the default.
  const owner = list.find((p) => p.me) ?? list.find((p) => sameName(p.name, meName));
  if (!owner) list.push(defaultMe(meName));
  else if (!owner.me) list.splice(list.indexOf(owner), 1, { ...owner, me: true });
  const rank = (p: Person) => (p.me ? 0 : p.kind === 'person' ? 1 : 2);
  return list
    .filter((p) => all || !p.archived)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

export const sameName = (a: string, b: string): boolean =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** A current name wins over a previous spelling. The original id also recognizes files renamed by older builds. */
export function findPerson(people: readonly Person[], name: string): Person | undefined {
  const named = people.find((p) => sameName(p.name, name));
  if (named) return named;
  const originalId = personId(name);
  return (
    people.find((p) => personKeys(p).aliases?.some((alias) => sameName(alias, name))) ??
    people.find((p) => p.id === originalId)
  );
}

/** The owner of the vault: the one marked so, else the default «Me». */
export const mePerson = (people: readonly Person[], meName: string): Person =>
  people.find((p) => p.me) ?? findPerson(people, meName) ?? defaultMe(meName);

/** The people as options of a field: what the picker, the colors, groups and conditions read. */
export const peopleOptions = (people: readonly Person[]): SelectOption[] =>
  people.map((p) => ({ name: p.name, color: p.color }));

/**
 * New people for names that are not in the list yet (an option of a field that showed its options as people, an
 * agent's role, a name typed in the picker): an id from the name, a color of the option when there is one, else
 * the next free one. One entry per name.
 */
export function missingPeople(
  people: readonly Person[],
  wanted: readonly { name: string; color?: string; kind?: PersonKind }[],
  random: () => number = Math.random,
): Person[] {
  const out: Person[] = [];
  for (const w of wanted) {
    const name = w.name.trim();
    if (!name || findPerson(people, name) || findPerson(out, name)) continue;
    //                                                                                       
    const color =
      w.color && (COLOR_IDS as readonly string[]).includes(w.color)
        ? w.color
        : freeTone([...people, ...out], random);
    //                                                                                                               
    const glyph = freeGlyph([...people, ...out], random);
    out.push({ id: personId(name), name, color, kind: w.kind ?? 'person', glyph });
  }
  return out;
}

/**
 * A person's keys in other systems (engine.md E9): GitHub login, Linear and Notion user ids, other spellings of the
 * name. The tracker matches authors, assignees and imported people by them. Bases keep them as any key of a newer
 * build (`extra`), so the file is written back byte for byte and older builds keep them too.
 */
export interface PersonKeys {
  github?: string;
  linearId?: string;
  notionId?: string;
  aliases?: string[];
}

const KEY_NAMES = ['github', 'linearId', 'notionId'] as const;
/** The longest key or alias kept. */
const KEY_MAX = 200;
const keyText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() && value.trim().length <= KEY_MAX ? value.trim() : undefined;

/** The person's keys of their shape; a key of another shape is not read (and stays in the file untouched). */
export function personKeys(person: Person): PersonKeys {
  const extra = person.extra ?? {};
  const out: PersonKeys = {};
  for (const name of KEY_NAMES) {
    const value = keyText(extra[name]);
    if (value) out[name] = value;
  }
  if (Array.isArray(extra.aliases)) {
    const aliases = extra.aliases.map(keyText).filter((a): a is string => !!a);
    if (aliases.length) out.aliases = [...new Set(aliases)];
  }
  return out;
}

/** The person with these keys set (`undefined` or an empty list removes a key); other keys are untouched. */
export function withPersonKeys(person: Person, keys: PersonKeys): Person {
  const extra: Record<string, unknown> = { ...person.extra };
  for (const name of KEY_NAMES) {
    if (!(name in keys)) continue;
    const value = keyText(keys[name]);
    if (value) extra[name] = value;
    else delete extra[name];
  }
  if ('aliases' in keys) {
    const aliases = [...new Set((keys.aliases ?? []).map(keyText).filter((a): a is string => !!a))];
    if (aliases.length) extra.aliases = aliases;
    else delete extra.aliases;
  }
  const out: Person = { ...person };
  if (Object.keys(extra).length) out.extra = extra;
  else delete out.extra;
  return out;
}

/** Keep the stable id and recognize previous names in imports, historical rows and author references. */
export function withPersonName(person: Person, name: string): Person {
  const renamed = { ...person, name };
  const aliases = person.extra?.aliases;
  // Unknown alias formats from newer builds must survive a rename.
  if (sameName(name, person.name) || (aliases !== undefined && !Array.isArray(aliases))) return renamed;
  const previous: readonly unknown[] = aliases ?? [];
  if (previous.some((alias) => typeof alias === 'string' && sameName(alias, person.name))) return renamed;
  return { ...renamed, extra: { ...person.extra, aliases: [...previous, person.name] } };
}

/**
 * The person a foreign record names: by a system key first (GitHub login in any case, Linear or Notion id exactly),
 * then by name or alias in any case. Archived people count: an old record still names them.
 */
export function findPersonBy(
  people: readonly Person[],
  wanted: { github?: string; linearId?: string; notionId?: string; name?: string },
): Person | undefined {
  const keyed = people.map((p) => ({ p, keys: personKeys(p) }));
  const github = wanted.github?.trim().toLocaleLowerCase();
  const byKey = keyed.find(
    ({ keys }) =>
      (github && keys.github?.toLocaleLowerCase() === github) ||
      (wanted.linearId && keys.linearId === wanted.linearId) ||
      (wanted.notionId && keys.notionId === wanted.notionId),
  );
  if (byKey) return byKey.p;
  const name = wanted.name;
  if (!name?.trim()) return undefined;
  return findPerson(people, name);
}
