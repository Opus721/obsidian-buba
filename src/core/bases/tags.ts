// The "Tags" field (stage 5): Obsidian's own tags in the row's `tags` property, so the row is found under the tag
// in Buba's "Tags" section, in Obsidian's tag pane and by `tag:` search. The field always lives under the key
// `tags`; its label is the person's.

/** Frontmatter key of the tags field: Obsidian's own. */
export const TAGS_KEY = 'tags';
export const TAGS_PROP = `note.${TAGS_KEY}`;

/**
 * A tag as Obsidian writes it in `tags`: no `#`, no spaces (they become `-`), none of the characters a tag
 * cannot hold; `null` when nothing is left or it is only digits (Obsidian does not take `#123` as a tag).
 */
export function cleanTag(text: string): string | null {
  const tag = text
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .replace(/[!"#$%&'()*+,.:;<=>?@^`{|}~[\]\\]/g, '')
    .replace(/^\/+|\/+$/g, '');
  if (!tag || /^[0-9/]+$/.test(tag)) return null;
  return tag;
}

/** Tags in a frontmatter value: a list, or a string split at commas and spaces; each cleaned, no repeats. */
export function tagList(raw: unknown): string[] {
  const parts: string[] = [];
  if (Array.isArray(raw)) {
    for (const x of raw) if (typeof x === 'string' || typeof x === 'number') parts.push(String(x));
  } else if (typeof raw === 'string') parts.push(...raw.split(/[,\s]+/));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const tag = cleanTag(p);
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out;
}

/**
 * The vault's tags for the picker, from Obsidian's `getTags()` (`#tag` → count): most used first, then by
 * name; `typed` filters by a part of the name.
 */
export function tagChoices(counts: Readonly<Record<string, number>>, typed = ''): string[] {
  const q = typed.trim().replace(/^#+/, '').toLowerCase();
  return Object.entries(counts)
    .map(([tag, n]) => [tag.replace(/^#/, ''), n] as const)
    .filter(([tag]) => !q || tag.toLowerCase().includes(q))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag);
}
