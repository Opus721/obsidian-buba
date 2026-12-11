// Values a new row takes from its view's filter, as in Notion: a row created in a view filtered by
// `Status == "Waiting"` gets that status at once instead of vanishing from the view it was created in.

/** Conditions of a serialized Bases filter: one string, or the `and` list of strings. `or` lists give nothing. */
function conditions(filter: unknown): string[] {
  if (typeof filter === 'string') return [filter];
  if (filter && typeof filter === 'object' && Array.isArray((filter as { and?: unknown }).and))
    return (filter as { and: unknown[] }).and.flatMap(conditions);
  return [];
}

const KEY = String.raw`(?:note\[("(?:[^"\\]|\\.)*")\]|note\.([^\s=!.()]+)|([^\s.()=!"\[\]]+))`;
const VALUE = String.raw`("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false|this\.file|link\(\s*"(?:[^"\\]|\\.)*"\s*(?:,\s*"(?:[^"\\]|\\.)*"\s*)?\))`;
const EQUALS = new RegExp(String.raw`^\s*${KEY}\s*==\s*${VALUE}\s*$`);
const CONTAINS = new RegExp(String.raw`^\s*(?:list\(\s*${KEY}\s*\)|${KEY})\.contains\(\s*${VALUE}\s*\)\s*$`);

/** How links of a new row are written: the view knows the notes, the core only the filter text. */
export interface LinkWriter {
  /**
   * The link to the note the base is embedded in (Bases' `this.file`), `null` when there is none (a base opened
   * on its own): a row on the page of a row links to that row, as in Notion.
   */
  thisLink?: string | null;
  /** The link to the note at `path` (`link("…")` in a filter), in the form rows use: `[[id|Title]]`. */
  link?(path: string, display?: string): string;
}

/** A literal of a filter expression as a frontmatter value: text, number, `true`/`false`, a link; `undefined` if none. */
function literal(text: string, links: LinkWriter): unknown {
  if (text === 'true' || text === 'false') return text === 'true';
  if (/^-?\d/.test(text)) return Number(text);
  if (text.startsWith('"')) return JSON.parse(text) as string;
  if (text === 'this.file') return links.thisLink ?? undefined;
  const args = [...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);
  if (links.link) return links.link(args[0] ?? '', args[1]);
  const path = (args[0] ?? '').replace(/\.md$/, '');
  return args[1] ? `[[${path}|${args[1]}]]` : `[[${path}]]`;
}

const keyOf = (quoted: string | undefined, dotted: string | undefined, bare: string | undefined) =>
  quoted !== undefined ? (JSON.parse(quoted) as string) : (dotted ?? bare)!;

// Several positive conditions may describe one list. A disagreement on a scalar has no safe default.
function mergeDefault(out: Map<string, unknown>, key: string, value: unknown): void {
  if (!out.has(key)) {
    out.set(key, value);
    return;
  }
  const before = out.get(key);
  if (Array.isArray(before) && Array.isArray(value)) {
    const previousValues: unknown[] = before;
    const nextValues: unknown[] = value;
    out.set(key, [...new Set([...previousValues, ...nextValues])]);
  } else if (before !== value) out.set(key, undefined);
}

const assignedDefaults = (out: Map<string, unknown>): Record<string, unknown> =>
  Object.fromEntries([...out].filter(([, value]) => value !== undefined));

/**
 * Frontmatter values implied by a serialized filter's `and` conditions: `key == value` (text, number,
 * checkbox, link) sets the value; `key.contains(value)` and `list(key).contains(value)` (multi-select,
 * relation) add the value to a list; `this.file` is the note the base is embedded in. A new row created in
 * the view then stays in it, as in Notion. Other conditions (`or`, `!=`, `>`) give nothing: the view keeps
 * such a row shown until it is opened again (review 2A, N9).
 */
export function filterDefaults(filter: unknown, links: LinkWriter = {}): Record<string, unknown> {
  const out = new Map<string, unknown>();
  for (const condition of conditions(filter)) {
    const eq = EQUALS.exec(condition);
    if (eq) {
      const key = keyOf(eq[1], eq[2], eq[3]);
      if (key.startsWith('file.') || key.startsWith('formula.')) continue;
      const value = literal(eq[4]!, links);
      if (value !== undefined) mergeDefault(out, key, value);
      continue;
    }
    const has = CONTAINS.exec(condition);
    if (has) {
      const key = keyOf(has[1] ?? has[4], has[2] ?? has[5], has[3] ?? has[6]);
      if (key.startsWith('file.') || key.startsWith('formula.') || key === 'this') continue;
      const value = literal(has[7]!, links);
      if (value === undefined) continue;
      mergeDefault(out, key, [value]);
    }
  }
  return assignedDefaults(out);
}

/* 
                                                                                                              
                                                                                                                  
 */
export function relatedToThis(key: string): string {
  return `list(note[${JSON.stringify(key)}]).contains(this.file)`;
}

/** Every condition string of a serialized Bases filter, at any depth (`and`, `or`, `not`). */
function allConditions(filter: unknown): string[] {
  if (typeof filter === 'string') return [filter];
  if (Array.isArray(filter)) return filter.flatMap(allConditions);
  if (filter && typeof filter === 'object') return Object.values(filter).flatMap(allConditions);
  return [];
}

/** How an expression names a note property: `note["Key"]`, `note.Key` or the bare `Key`. */
type RefForm = 'quoted' | 'dotted' | 'bare';

/** A note property named in an expression: where (`start`…`end`), which frontmatter key, and how. */
export interface PropRef {
  start: number;
  end: number;
  key: string;
  form: RefForm;
}

const WORD = /[\p{L}_][\p{L}\p{N}_]*/uy;
const NUMBER = /[\p{N}][\p{L}\p{N}_.]*/uy;
const SPACE = /\s*/y;
/** Words of the formula language that are not properties: values, the objects `file`, `formula`, `this`, `note`. */
const NOT_PROPS = new Set(['true', 'false', 'null', 'this', 'note', 'file', 'formula']);

/** The end of the string literal that opens at `at` (its quote), escapes included. */
function stringEnd(text: string, at: number): number {
  const quote = text[at];
  let i = at + 1;
  while (i < text.length && text[i] !== quote) i += text[i] === '\\' ? 2 : 1;
  return Math.min(i + 1, text.length);
}

function matchAt(re: RegExp, text: string, at: number): string | null {
  re.lastIndex = at;
  const m = re.exec(text);
  return m ? m[0] : null;
}

const skipSpace = (text: string, at: number): number => at + (matchAt(SPACE, text, at) ?? '').length;

/* 
                                                                                                                 
                                                                                                                  
                                                                                                                     
 */
export function propRefs(text: string): PropRef[] {
  const out: PropRef[] = [];
  let i = 0;
  // The last character that is not a space: a word after `.` is a member, not a property.
  let prev = '';
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"' || c === "'") {
      i = stringEnd(text, i);
      prev = c;
      continue;
    }
    const num = matchAt(NUMBER, text, i);
    if (num) {
      i += num.length;
      prev = '0';
      continue;
    }
    const word = matchAt(WORD, text, i);
    if (!word) {
      if (!/\s/.test(c)) prev = c;
      i++;
      continue;
    }
    const start = i;
    let end = i + word.length;
    const member = prev === '.';
    prev = 'a';
    i = end;
    if (member) continue;
    const after = skipSpace(text, end);
    if (word === 'note') {
      if (text[after] === '.') {
        const at = skipSpace(text, after + 1);
        const key = matchAt(WORD, text, at);
        if (key) {
          end = at + key.length;
          out.push({ start, end, key, form: 'dotted' });
          i = end;
        }
        continue;
      }
      if (text[after] === '[') {
        const at = skipSpace(text, after + 1);
        if (text[at] === '"' || text[at] === "'") {
          const close = stringEnd(text, at);
          const shut = skipSpace(text, close);
          if (text[shut] === ']') {
            const literal = text.slice(at, close);
            let key: string | null = null;
            try {
              key = literal.startsWith('"')
                ? (JSON.parse(literal) as string)
                : (JSON.parse(
                    `"${literal.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"')}"`,
                  ) as string);
            } catch {
              key = null;
            }
            if (key !== null) out.push({ start, end: shut + 1, key, form: 'quoted' });
            i = shut + 1;
            prev = ']';
          }
        }
      }
      continue;
    }
    if (NOT_PROPS.has(word) || text[after] === '(') continue;
    out.push({ start, end, key: word, form: 'bare' });
  }
  return out;
}

const BARE = /^[\p{L}_][\p{L}\p{N}_]*$/u;

/** `key` named the way `form` names a property, where it can be: a name with a space only as `note["…"]`. */
function refText(key: string, form: RefForm): string {
  const plain = BARE.test(key) && !NOT_PROPS.has(key);
  if (form === 'bare' && plain) return key;
  if (form === 'dotted' && plain) return `note.${key}`;
  return `note[${JSON.stringify(key)}]`;
}

/**
 * The expression with every reference to note property `from` naming `to` instead, written the way it was (a bare
 * name stays bare when it can); the rest of the text — strings, other properties, `file.*`, `formula.*` — as it was.
 */
export function renameInExpression(text: string, from: string, to: string): string {
  const refs = propRefs(text).filter((r) => r.key === from);
  if (!refs.length) return text;
  let out = text;
  for (const r of refs.reverse()) out = out.slice(0, r.start) + refText(to, r.form) + out.slice(r.end);
  return out;
}

/** A serialized Bases filter with every condition's references to `from` naming `to`; groups as they were. */
export function renameInFilter(filter: unknown, from: string, to: string): unknown {
  if (typeof filter === 'string') return renameInExpression(filter, from, to);
  if (Array.isArray(filter)) return filter.map((x) => renameInFilter(x, from, to));
  if (filter && typeof filter === 'object')
    return Object.fromEntries(
      Object.entries(filter as Record<string, unknown>).map(([k, v]) => [k, renameInFilter(v, from, to)]),
    );
  return filter;
}

/** Whether an expression names note property `key` (`propRefs`). */
export const namesKey = (text: string, key: string): boolean => propRefs(text).some((r) => r.key === key);

/**
 * Which of `keys` (frontmatter keys) a serialized Bases filter names (review 4, NEW-4): `note["Key"]`,
 * `note.Key` or the bare `Key` (`propRefs`: not inside a string, not `file.*`). A key the module computes (a rollup,
 * the reverse side of a relation) is not in the notes, so Obsidian's filter on it sees nothing; the view says so and
 * points to "More conditions".
 */
export function keysInFilter(filter: unknown, keys: readonly string[]): string[] {
  const texts = allConditions(filter);
  if (!texts.length) return [];
  const named = new Set(texts.flatMap((t) => propRefs(t).map((r) => r.key)));
  return keys.filter((key) => named.has(key));
}
