//                                                                                                                
//                                                                                                               
//                                                                                                                    
//                                                                                                             
import { nextColor, type FieldSchema, type OptionSet, type SelectOption } from './fields.ts';
import { tagList, TAGS_KEY } from './tags.ts';

/** The group option `name` is in, `null` when none (or its group is not declared any more). */
export function setOf(field: Pick<FieldSchema, 'options' | 'optionSets'>, name: string): OptionSet | null {
  const set = field.options?.find((o) => o.name === name)?.set;
  return (set && field.optionSets?.find((x) => x.name === set)) || null;
}

/**
 * The values after option `name` is pressed in a multi-select's picker: taken off when held; else added, and in a
 * group with «only one» the other options of that group go.
 */
export function pickValue(
  field: Pick<FieldSchema, 'options' | 'optionSets'>,
  values: readonly string[],
  name: string,
): string[] {
  if (values.includes(name)) return values.filter((v) => v !== name);
  const set = setOf(field, name);
  const kept = set?.one ? values.filter((v) => setOf(field, v)?.name !== set.name) : values;
  return [...kept, name];
}

/**
 * Options as the picker lists them: the ones without a group first, then each group in its order with its options
 * in theirs. A field without groups is one run without a heading.
 */
export function optionsBySet(
  field: Pick<FieldSchema, 'options' | 'optionSets'>,
  options: readonly SelectOption[],
): { set: OptionSet | null; options: SelectOption[] }[] {
  const out: { set: OptionSet | null; options: SelectOption[] }[] = [];
  const loose = options.filter((o) => !setOf(field, o.name));
  if (loose.length) out.push({ set: null, options: loose });
  for (const set of field.optionSets ?? []) {
    const own = options.filter((o) => setOf(field, o.name)?.name === set.name);
    if (own.length) out.push({ set, options: own });
  }
  return out;
}

/**
 * The options after one run of the picker was reordered by its handles: the run's options (`names`, in their new
 * order) take the places the run held, the others stay where they are. A name the options lack is ignored.
 */
export function reorderedRun(options: readonly SelectOption[], names: readonly string[]): SelectOption[] {
  const byName = new Map(options.map((o) => [o.name, o]));
  const order = names.filter((n) => byName.has(n));
  const run = new Set(order);
  let next = 0;
  return options.map((o) => (run.has(o.name) ? byName.get(order[next++]!)! : o));
}

/** The field with group `name` added at the end; `null` when the name is empty or taken. */
export function addedSet(field: FieldSchema, name: string): FieldSchema | null {
  const next = name.trim();
  if (!next || field.optionSets?.some((x) => x.name === next)) return null;
  return { ...field, optionSets: [...(field.optionSets ?? []), { name: next }] };
}

/** The field with group `from` renamed, its options following; `null` when the new name is empty or taken. */
export function renamedSet(field: FieldSchema, from: string, to: string): FieldSchema | null {
  const next = to.trim();
  if (!next || next === from || field.optionSets?.some((x) => x.name === next)) return null;
  return {
    ...field,
    optionSets: (field.optionSets ?? []).map((x) => (x.name === from ? { ...x, name: next } : x)),
    options: field.options?.map((o) => (o.set === from ? { ...o, set: next } : o)),
  };
}

/** The field without group `name`: its options stay, without a group. */
export function removedSet(field: FieldSchema, name: string): FieldSchema {
  const sets = (field.optionSets ?? []).filter((x) => x.name !== name);
  const next: FieldSchema = {
    ...field,
    options: field.options?.map((o) => {
      if (o.set !== name) return o;
      const { set: _set, ...rest } = o;
      return rest;
    }),
  };
  if (sets.length) next.optionSets = sets;
  else delete next.optionSets;
  return next;
}

/** The field with group `name` holding «only one» or any number. */
export function setOne(field: FieldSchema, name: string, one: boolean): FieldSchema {
  return {
    ...field,
    optionSets: (field.optionSets ?? []).map((x) =>
      x.name === name ? (one ? { name: x.name, one: true } : { name: x.name }) : x,
    ),
  };
}

/** The field with option `option` put in group `set` (`null` — out of any group). */
export function movedToSet(field: FieldSchema, option: string, set: string | null): FieldSchema {
  return {
    ...field,
    options: field.options?.map((o) => {
      if (o.name !== option) return o;
      const { set: _set, ...rest } = o;
      return set ? { ...rest, set } : rest;
    }),
  };
}

/**
 * The key an old `tags` field moves to: its label when it is one a property can have and no other property of the
 * base holds, else «Labels» in the base's language (`fallback`), numbered past the ones taken.
 */
export function labelsKey(label: string, fallback: string, taken: ReadonlySet<string>): string {
  const free = (key: string) => key !== TAGS_KEY && !taken.has(key) && !taken.has(key.toLowerCase());
  const own = label.trim();
  if (own && !/[:#\n]/.test(own) && free(own)) return own;
  if (free(fallback)) return fallback;
  for (let n = 2; ; n++) if (free(`${fallback} ${n}`)) return `${fallback} ${n}`;
}

/** A row's values as the moved field holds them, `tags` taken away; `null` when the row has no tags. */
export function tagsMoved(
  fm: Readonly<Record<string, unknown>>,
  key: string,
): Record<string, unknown> | null {
  const tags = tagList(fm[TAGS_KEY]);
  if (!tags.length && !(TAGS_KEY in fm)) return null;
  // A value the row already holds under the new key stays first (a move repeated after a sync conflict).
  const held = Array.isArray(fm[key]) ? (fm[key] as unknown[]).filter((v) => typeof v === 'string') : [];
  const all = [...new Set([...held, ...tags])];
  return { [key]: all.length ? all : null, [TAGS_KEY]: null };
}

/** The moved field: a multi-select under `key`, the tags met in the rows its options, in the order met. */
export function labelsField(field: FieldSchema, key: string, met: readonly string[]): FieldSchema {
  const options: SelectOption[] = [];
  for (const name of met)
    if (!options.some((o) => o.name === name)) options.push({ name, color: nextColor(options) });
  const next: FieldSchema = { ...field, prop: `note.${key}`, type: 'multi', options };
  // The label was the old key's name for the person; the key carries it now.
  if (next.label === key) delete next.label;
  delete next.default;
  return next;
}

/**
 * A base's stored row page (`base.json` `page`) with property `from` named `to` wherever it stands — the heading,
 * the groups, the hidden ones: a property id is a whole string there, so every string equal to it is it.
 */
export function renamedInPage(page: unknown, from: string, to: string): unknown {
  if (page === from) return to;
  if (Array.isArray(page)) return page.map((x) => renamedInPage(x, from, to));
  if (page && typeof page === 'object')
    return Object.fromEntries(Object.entries(page).map(([k, v]) => [k, renamedInPage(v, from, to)]));
  return page;
}
