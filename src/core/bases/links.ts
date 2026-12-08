//                                                                                                           
// touches its file and links survive even with Obsidian's link updating off; a file of a "Files" field is
// `[[<path>|<name>]]`.

const LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/;
const ALL_LINKS = /(!?)\[\[([^\]|#]+)((?:#[^\]|]*)?)((?:\|[^\]]*)?)\]\]/g;

export interface ParsedLink {
  /** Link path as written: a row id, a file path, a note name. */
  path: string;
  /** Text after `|`, else the last part of the path. */
  label: string;
}

/** The first wiki link in a value, or `null`. */
export function parseLink(value: unknown): ParsedLink | null {
  if (typeof value !== 'string') return null;
  const m = LINK.exec(value);
  if (!m) return null;
  const path = m[1]!.trim();
  const label = (m[2] ?? path.split('/').pop() ?? path).trim();
  return { path, label };
}

/** A label safe inside `[[…|label]]`: no brackets or bars, one line. */
export function linkLabel(text: string): string {
  return text
    .replace(/[[\]|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Link to a row: `[[<rowId>|Title]]`. */
export function rowLink(rowId: string, title: string): string {
  const label = linkLabel(title);
  return label ? `[[${rowId}|${label}]]` : `[[${rowId}]]`;
}

/** Link to a file in the vault: a note without `.md`, anything else with its extension. */
export function fileLink(path: string, name: string): string {
  const target = path.endsWith('.md') ? path.slice(0, -3) : path;
  const label = linkLabel(name.endsWith('.md') ? name.slice(0, -3) : name);
  return label ? `[[${target}|${label}]]` : `[[${target}]]`;
}

/**
 * Rewrites every wiki link and embed in `text`: `map` gets the link path and the label after `|` (without the
 * bar, `null` if none) and returns the new `[path, label]`, or `null` to keep the link as written. The `#…`
 * part is kept.
 */
export function rewriteLinks(
  text: string,
  map: (path: string, label: string | null) => [path: string, label: string | null] | null,
): string {
  return text.replace(ALL_LINKS, (whole, bang: string, path: string, sub: string, label: string) => {
    const next = map(path.trim(), label ? label.slice(1) : null);
    if (!next) return whole;
    const [p, l] = next;
    return `${bang}[[${p}${sub}${l === null ? '' : `|${l}`}]]`;
  });
}

const MD_LINKS = /(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^)\s]+)(\s+"[^"\n]*")?\)/g;

/** A Markdown link target as Obsidian reads it: without `<…>`, `%20` decoded. */
function mdTarget(raw: string): string {
  const bare = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw;
  try {
    return decodeURI(bare);
  } catch {
    return bare;
  }
}

/**
 * Rewrites Markdown links and embeds `[text](path)` in `text` (review 4, NEW-2): `map` gets the target as
 * Obsidian reads it (decoded, without `#…`) and the link text, and returns the new target or `null` to keep the
 * link. The text, the `#…` part and a title stay; the new target is written with spaces and brackets encoded, letters as they are, as Obsidian writes it.
 * Web links are never touched.
 */
export function rewriteMdLinks(text: string, map: (path: string, label: string) => string | null): string {
  return text.replace(MD_LINKS, (whole, bang: string, label: string, raw: string, title?: string) => {
    const target = mdTarget(raw);
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return whole;
    const hash = target.indexOf('#');
    const path = hash < 0 ? target : target.slice(0, hash);
    const sub = hash < 0 ? '' : target.slice(hash);
    const next = path ? map(path, label) : null;
    if (next === null) return whole;
    return `${bang}[${label}](${(next + sub).replace(/[ ()<>]/g, (c) => encodeURIComponent(c))}${title ?? ''})`;
  });
}

/**
 * A frontmatter value with every link to `id` labelled `title` (review 4, NEW-6): `[[id|Old]]` → `[[id|New]]`,
 * in a text or a list of texts; anything else as it is. `null` when nothing changes, so the note is not written.
 */
export function relabelValue(value: unknown, id: string, title: string): unknown {
  const label = linkLabel(title);
  const text = (v: string) =>
    rewriteLinks(v, (path, old) =>
      path === id && (old ?? '') !== label ? [id, label ? label : null] : null,
    );
  if (typeof value === 'string') {
    const next = text(value);
    return next === value ? null : next;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((v: unknown) => {
      if (typeof v !== 'string') return v;
      const n = text(v);
      if (n !== v) changed = true;
      return n;
    });
    return changed ? next : null;
  }
  return null;
}
