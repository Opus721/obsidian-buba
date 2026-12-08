//                                                                                                                  
//                                                                                                                
//                                                                                                            
//                            

/** A row's list and how its items are told apart (a relation's link by the note it leads to). */
export interface KeyedList {
  readonly values: readonly unknown[];
  readonly key: (value: unknown) => string;
}

/** The items every list holds, in the first list's order. */
export function sharedItems(lists: readonly KeyedList[]): unknown[] {
  const [first, ...rest] = lists;
  if (!first) return [];
  const others = rest.map((l) => new Set(l.values.map(l.key)));
  return first.values.filter((v) => others.every((o) => o.has(first.key(v))));
}

/**
 * A row's own list after a pick in the editor: the shared items `was` (their keys) the editor showed became `next`;
 * an item gone from them leaves the row, an item new to them joins it once, the row's other items stay in place.
 * `excludes(added, held)` — an added item takes a held one's place (a group of options with «only one»): a row
 * with A got [A, C] when C of A's group was picked for several rows, while one row's picker leaves [C].
 */
export function pickedFor(
  own: KeyedList,
  was: ReadonlySet<string>,
  next: KeyedList,
  excludes?: (added: unknown, held: unknown) => boolean,
): unknown[] {
  const nextKeys = new Set(next.values.map(next.key));
  const ownKeys = new Set(own.values.map(own.key));
  const added = next.values.filter((v) => !was.has(next.key(v)) && !ownKeys.has(next.key(v)));
  const kept = own.values.filter((v) => {
    const k = own.key(v);
    if (was.has(k) && !nextKeys.has(k)) return false;
    // An item the pick holds stays; one an added item replaces goes.
    return nextKeys.has(k) || !excludes || !added.some((a) => excludes(a, v));
  });
  return [...kept, ...added];
}
