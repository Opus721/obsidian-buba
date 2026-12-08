// Words a person types, in every language of the dictionary at once (quick add, repeat rules): what is typed
//                                                                                                          
// entry lists the words of one meaning, `|` between them. No `obsidian` import.
import { strings } from '../i18n/dict/bases.ts';

const cache = new Map<string, Set<string>>();

/** All words of a meaning key, lower case, from every language. */
export function wordsOf(key: string): ReadonlySet<string> {
  let set = cache.get(key);
  if (!set) {
    set = new Set<string>();
    for (const dict of Object.values(strings)) {
      const entry = (dict as Partial<Record<string, unknown>>)[key];
      if (typeof entry === 'string')
        for (const w of entry.split('|')) if (w.trim()) set.add(w.trim().toLocaleLowerCase());
    }
    cache.set(key, set);
  }
  return set;
}

/** Whether `word` is one of the words of a meaning key. */
export const isWord = (key: string, word: string): boolean => wordsOf(key).has(word.toLocaleLowerCase());
