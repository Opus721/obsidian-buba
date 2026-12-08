/** Attribute coordinates inside one HTML tag already accepted by the pinned Markdown tokenizer.
 * This does not scan prose, render HTML or read any resource. Only the first src of an img is effective.
 */
export function htmlImageSource(
  tag: string,
  decodeEntity: (entity: string) => string,
): { start: number; end: number; url: string } | null {
  if (!/^<img(?=[\s/>])/i.test(tag)) return null;
  let at = 4;
  while (at < tag.length) {
    while (/[\t\n\f\r /]/.test(tag[at] ?? 'x')) at++;
    if (tag[at] === '>' || at >= tag.length) return null;
    const name = /^[^\t\n\f\r />=]+/.exec(tag.slice(at));
    if (!name) return null;
    at += name[0].length;
    while (/[\t\n\f\r ]/.test(tag[at] ?? 'x')) at++;
    let start = at,
      end = at;
    if (tag[at] === '=') {
      at++;
      while (/[\t\n\f\r ]/.test(tag[at] ?? 'x')) at++;
      const quote = tag[at] === '"' || tag[at] === "'" ? tag[at++] : null;
      start = at;
      while (at < tag.length && (quote ? tag[at] !== quote : !/[\t\n\f\r >]/.test(tag[at]!))) at++;
      end = at;
      if (quote) at++;
    }
    if (name[0].toLowerCase() !== 'src') continue;
    const decoded = tag
      .slice(start, end)
      .replace(/&(?:#x[\da-f]+;?|#\d+;?|[a-z][\da-z]+;)/gi, (entity) =>
        decodeEntity(entity.endsWith(';') ? entity : `${entity};`),
      );
    // URL parsing ignores ASCII tabs/newlines and leading C0/space before a scheme; do not decode image bytes.
    const normalized = decoded.replace(/[\t\n\r]/g, '');
    let prefix = 0;
    while (normalized.charCodeAt(prefix) > 0 && normalized.charCodeAt(prefix) <= 32) prefix++;
    return { start, end, url: normalized.slice(prefix) };
  }
  return null;
}
