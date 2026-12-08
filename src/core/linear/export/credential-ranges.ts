import { extractMarkdownSourceLinks } from '../../markdown/source-links.ts';
import { sourceUriRanges, CredentialSourceError } from './uri-ranges.ts';
import type { HttpUriRange } from './uri-ranges.ts';
export { CredentialSourceError } from './uri-ranges.ts';
/** Actual marked destinations take precedence over literal URI prefixes. Literal code/HTML still uses
 * the raw reader, so this does not let Markdown parsing hide credentials or append duplicate source spans. */
export function credentialUriRanges(source: string, whole = false): HttpUriRange[] {
  const raw = sourceUriRanges(source, { whole });
  if (whole || (!source.includes('](') && !source.includes(']:'))) return raw;
  const parsed = extractMarkdownSourceLinks(source);
  if (!parsed.ok) throw new CredentialSourceError();
  const marked: HttpUriRange[] = [];
  for (const link of parsed.links) {
    if (!/^[a-z][a-z\d+.-]*:/i.test(link.url) || link.kind === 'autolink') continue;
    let start = link.sourceStart,
      end = link.sourceEnd;
    if (source[start] === '<' && source[end - 1] === '>') {
      start++;
      end--;
    }
    const url = source.slice(start, end);
    marked.push({ start, end, url, markdown: true });
  }
  const ranges = [
    ...marked,
    ...raw.filter((range) => !marked.some((item) => range.start < item.end && item.start < range.end)),
  ];
  return [...new Map(ranges.map((range) => [`${range.start}:${range.end}`, range])).values()].sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );
}
