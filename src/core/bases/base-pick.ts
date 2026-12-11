//                                                                                                                     
//                                                                                                                 
//                                                                                     

export interface BaseChoice {
  id: string;
  name: string;
  /** The titles of the pages the base sits in, top first; empty at the top of the section. */
  path: string[];
}

/*                                                                        */
export const foldSearchText = (s: string): string =>
  s
    .toLocaleLowerCase()
    .replace(/\u0451/g, '\u0435')
    .trim();

/**
 * The bases the query finds, best first: a name starting with the query, then a word of the name starting with it,
 * then the name or the path containing it; each kind in the given order. Every word of the query must be found in
 * the name or the path. An empty query keeps the list as it is.
 */
export function searchBases<T extends BaseChoice>(bases: readonly T[], query: string): T[] {
  const q = foldSearchText(query);
  if (!q) return [...bases];
  const words = q.split(/\s+/).filter(Boolean);
  const scored: { b: T; rank: number; i: number }[] = [];
  bases.forEach((b, i) => {
    const name = foldSearchText(b.name);
    const all = `${name} ${b.path.map(foldSearchText).join(' ')}`;
    if (!words.every((w) => all.includes(w))) return;
    const rank = name.startsWith(q)
      ? 0
      : name.split(/[\s\-—–«»"(),.]+/).some((w) => w.startsWith(q))
        ? 1
        : name.includes(q)
          ? 2
          : 3;
    scored.push({ b, rank, i });
  });
  return scored.sort((a, b) => a.rank - b.rank || a.i - b.i).map((s) => s.b);
}
