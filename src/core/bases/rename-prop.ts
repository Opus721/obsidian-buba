//                                                                                                            
//                                                                                                                
//                                                                                                                  
//                                                              
//                                                                                                             
//                                                                                                              
//                                                                                                                 
//                                                                                                               
import { fullProp, noteKey } from './fields.ts';
import { parseRules, renameRuleProp, rulesData } from './conditional.ts';
import { keysInFilter, namesKey, renameInExpression, renameInFilter } from './filters.ts';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * `p` renamed if it names `from` (`note.X` or a bare `X`), written the way it was: a bare name stays bare.
 * `from` and `to` are full ids (`note.X`).
 */
function renamed(p: unknown, from: string, to: string): unknown {
  if (typeof p !== 'string' || fullProp(p) !== from) return p;
  return p.startsWith('note.') ? to : to.replace(/^note\./, '');
}

function renamedKeys(map: unknown, from: string, to: string): unknown {
  if (!isObj(map)) return map;
  const out: Obj = {};
  for (const [k, v] of Object.entries(map)) out[renamed(k, from, to) as string] = v;
  return out;
}

function renamedView(view: Obj, from: string, to: string): Obj {
  const v: Obj = { ...view };
  for (const key of ['order', 'phonePropertyOrder', 'relationCountProps'])
    if (Array.isArray(v[key])) v[key] = v[key].map((p) => renamed(p, from, to));
  if (Array.isArray(v.sort))
    v.sort = (v.sort as unknown[]).map((s) =>
      isObj(s) ? { ...s, property: renamed(s.property, from, to) } : s,
    );
  if (isObj(v.groupBy)) v.groupBy = { ...v.groupBy, property: renamed(v.groupBy.property, from, to) };
  for (const key of ['summaries', 'columnSize', 'groupPrefs'])
    if (key in v) v[key] = renamedKeys(v[key], from, to);
  for (const key of ['boardBy', 'subGroupBy', 'cardCover', 'image'])
    if (key in v) v[key] = renamed(v[key], from, to);
  const keys = noteKeys(from, to);
  if ('filters' in v && keys) v.filters = renameInFilter(v.filters, keys[0], keys[1]);
  if (Array.isArray(v.bubaFilter)) v.bubaFilter = v.bubaFilter.map((x: unknown) => renamedOwn(x, from, to));
  if ('colorRules' in v) {
    const rules = rulesData(renameRuleProp(parseRules(v.colorRules), from, to));
    if (rules === null || rules === undefined) delete v.colorRules;
    else v.colorRules = rules;
  }
  return v;
}

/** The frontmatter keys of a rename of two note properties; `null` when either is not one. */
function noteKeys(from: string, to: string): [string, string] | null {
  const a = noteKey(from);
  const b = noteKey(to);
  return a !== null && b !== null ? [a, b] : null;
}

/**
 * One stored item of a view's `bubaFilter` with `from` renamed: a rule's property and its kept expression, a
 * group's items, a kept Bases expression; every other key (`op`, `value`, `at`, `conj`) as it was.
 */
function renamedOwn(item: unknown, from: string, to: string): unknown {
  if (!isObj(item)) return item;
  const out: Obj = { ...item };
  const keys = noteKeys(from, to);
  if (typeof out.prop === 'string') out.prop = renamed(out.prop, from, to);
  if (typeof out.expr === 'string' && keys) out.expr = renameInExpression(out.expr, keys[0], keys[1]);
  if (Array.isArray(out.items)) out.items = out.items.map((x: unknown) => renamedOwn(x, from, to));
  if ('raw' in out && keys) out.raw = renameInFilter(out.raw, keys[0], keys[1]);
  return out;
}

/** The parsed `.base` with property `from` renamed to `to` everywhere it is named (full ids, `note.X`). */
export function renamePropInBase(yaml: Obj, from: string, to: string): Obj {
  const out: Obj = { ...yaml };
  const keys = noteKeys(from, to);
  if ('filters' in out && keys) out.filters = renameInFilter(out.filters, keys[0], keys[1]);
  if (isObj(out.properties)) out.properties = renamedKeys(out.properties, from, to);
  if (Array.isArray(out.views))
    out.views = (out.views as unknown[]).map((v) => (isObj(v) ? renamedView(v, from, to) : v));
  return out;
}

const names = (p: unknown, prop: string): boolean => typeof p === 'string' && fullProp(p) === prop;

function withoutKey(map: unknown, prop: string): unknown {
  if (!isObj(map)) return map;
  return Object.fromEntries(Object.entries(map).filter(([k]) => !names(k, prop)));
}

/**
 * A serialized Bases filter without the conditions that name frontmatter `key`, at any depth (`and`, `or`, `not`);
 * a group left empty goes too. `undefined` when nothing is left.
 */
export function filterWithout(filter: unknown, key: string): unknown {
  if (typeof filter === 'string') return keysInFilter(filter, [key]).length ? undefined : filter;
  if (!isObj(filter)) return filter;
  const out: Obj = {};
  for (const [op, list] of Object.entries(filter)) {
    if (!Array.isArray(list)) {
      out[op] = list;
      continue;
    }
    const kept = list.map((c) => filterWithout(c, key)).filter((c) => c !== undefined);
    if (kept.length) out[op] = kept;
  }
  return Object.keys(out).length ? out : undefined;
}

/** `filters` of a base or a view without conditions on `prop`; the key goes when nothing is left. */
function dropFilters(o: Obj, prop: string): void {
  const key = noteKey(prop);
  if (!key || !('filters' in o)) return;
  const next = filterWithout(o.filters, key);
  if (next === undefined) delete o.filters;
  else o.filters = next;
}

/**
 * Items of a view's `bubaFilter` without the ones on `prop`: a rule on it (by its property or its kept expression),
 * a kept Bases expression's conditions on it; a group left empty goes too. Items that do not name it stay as they
 * were, `at` and all.
 */
function ownWithout(items: readonly unknown[], prop: string): unknown[] {
  const key = noteKey(prop);
  const out: unknown[] = [];
  for (const item of items) {
    if (!isObj(item)) {
      out.push(item);
      continue;
    }
    if (typeof item.prop === 'string') {
      if (fullProp(item.prop) === prop) continue;
      if (typeof item.expr === 'string' && key !== null && namesKey(item.expr, key)) continue;
      out.push(item);
      continue;
    }
    if (Array.isArray(item.items)) {
      const kept = ownWithout(item.items, prop);
      if (!kept.length) continue;
      out.push(kept.length === item.items.length ? item : { ...item, items: kept });
      continue;
    }
    if ('raw' in item && key !== null) {
      const raw = filterWithout(item.raw, key);
      if (raw === undefined) continue;
      out.push(raw === item.raw ? item : { ...item, raw });
      continue;
    }
    out.push(item);
  }
  return out;
}

function withoutInView(view: Obj, prop: string): Obj {
  const v: Obj = { ...view };
  dropFilters(v, prop);
  // Buba's own part of the view's filter (filter-tree.ts).
  if (Array.isArray(v.bubaFilter)) {
    const own = ownWithout(v.bubaFilter, prop);
    if (own.length) v.bubaFilter = own;
    else {
      delete v.bubaFilter;
      delete v.bubaFilterAny;
    }
  }
  for (const key of ['order', 'phonePropertyOrder', 'relationCountProps'])
    if (Array.isArray(v[key])) v[key] = v[key].filter((p) => !names(p, prop));
  if (Array.isArray(v.sort))
    v.sort = (v.sort as unknown[]).filter((s) => !(isObj(s) && names(s.property, prop)));
  if (isObj(v.groupBy) && names(v.groupBy.property, prop)) delete v.groupBy;
  for (const key of ['summaries', 'columnSize', 'groupPrefs'])
    if (key in v) v[key] = withoutKey(v[key], prop);
  for (const key of ['boardBy', 'subGroupBy', 'cardCover', 'image']) if (names(v[key], prop)) delete v[key];
  if ('colorRules' in v) {
    const rules = rulesData(parseRules(v.colorRules).filter((r) => fullProp(r.prop) !== prop));
    if (rules === null || rules === undefined) delete v.colorRules;
    else v.colorRules = rules;
  }
  return v;
}

/* 
                                                                                                                
                                                                                                                   
                                                                                                                 
                                                                                  
 */
export function removePropInBase(yaml: Obj, prop: string): Obj {
  const out: Obj = { ...yaml };
  dropFilters(out, prop);
  if (isObj(out.properties)) out.properties = withoutKey(out.properties, prop);
  if (Array.isArray(out.views))
    out.views = (out.views as unknown[]).map((v) => (isObj(v) ? withoutInView(v, prop) : v));
  return out;
}

/**
 * The parsed `.base` with an empty property `from` turned into the stamp `to` (G22, «Created» or «Last edited» picked
 * as its type, review r2 of b2-stamps): what reads a time stays and follows — the column at its place, its width,
 * the sorts and the group by it; what was set for its old values goes, as for a deleted property — filters (a
 * condition on an empty text would hide every row once it holds a time), colour rules, summaries, group settings,
 * board columns, cover — and its label (the stamp's field carries the name).
 */
export function stampPropInBase(yaml: Obj, from: string, to: string): Obj {
  const out: Obj = { ...yaml };
  dropFilters(out, from);
  if (isObj(out.properties)) out.properties = withoutKey(out.properties, from);
  if (Array.isArray(out.views))
    out.views = (out.views as unknown[]).map((v) => (isObj(v) ? stampedView(v, from, to) : v));
  return out;
}

const KEPT_FOR_TIME = ['order', 'phonePropertyOrder', 'sort', 'groupBy', 'columnSize'] as const;

function stampedView(view: Obj, from: string, to: string): Obj {
  const kept: Obj = {};
  for (const key of KEPT_FOR_TIME) if (key in view) kept[key] = view[key];
  const renamedKept = renamedView(kept, from, to);
  const v = withoutInView(view, from);
  for (const key of KEPT_FOR_TIME) if (key in renamedKept) v[key] = renamedKept[key];
  // The stamp named twice (it was in the order already): its first place.
  if (Array.isArray(v.order))
    v.order = (v.order as unknown[]).filter(
      (p, i, all) => !names(p, to) || all.findIndex((q) => names(q, to)) === i,
    );
  return v;
}
