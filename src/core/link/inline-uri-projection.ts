import { extractMarkdownSourceLinks } from '../markdown/source-links.ts';
import { TEXT_WIRE_MAX } from './wire-limits.ts';

export const hasInlineUriCandidate = (source: string): boolean =>
  (source.includes('![') || /<img(?=[\s/>])/i.test(source)) &&
  /(?:(?:data|file)(?:\\)?:|&(?:#|[a-z]))/i.test(source);

/** Local-only denial: a snapshot caller must withhold this row rather than acknowledge a substitute. */
export class InlineUriProjectionHold extends RangeError {}

/** The native writer clips quote text before it reaches the wire. Never mistake a cut image URI for prose. */
export function checkTruncatedInlineUriQuote(source: string): void {
  if (!hasInlineUriCandidate(source)) return;
  const current = extractMarkdownSourceLinks(source, { localImageUris: true });
  if (!current.ok) throw new InlineUriProjectionHold('Uncertain truncated quote source');
  const known = new Set(current.links.filter((link) => link.image).map((link) => link.sourceStart));
  for (const suffix of [')'.repeat(32), `>${')'.repeat(32)}`, '">', "'>", '>']) {
    const parsed = extractMarkdownSourceLinks(source + suffix, { localImageUris: true });
    if (
      !parsed.ok ||
      parsed.links.some(
        (link) =>
          link.image &&
          /^(?:data|file):/i.test(link.url) &&
          !known.has(link.sourceStart) &&
          link.sourceEnd >= source.length,
      )
    )
      throw new InlineUriProjectionHold('Truncated quote has an uncertain embedded image destination');
  }
}

/** Outgoing copy only. Inline bytes/local file URLs must never bypass the separately authorized media relay. */
export function projectInlineUris(source: string): string {
  // Ordinary prose, file names and relative/web destinations do not need a parser.
  // Entities may spell a scheme, so let the pinned parser resolve them only when image syntax is present.
  if (!hasInlineUriCandidate(source)) return source;
  if (source.length > TEXT_WIRE_MAX)
    throw new InlineUriProjectionHold(
      'Embedded image text exceeds the outgoing text limit; keep it as a local attachment',
    );
  const parsed = extractMarkdownSourceLinks(source, { localImageUris: true });
  if (!parsed.ok) throw new RangeError('Uncertain outgoing inline image range');
  const edits = parsed.links.filter((link) => link.image && /^(?:data|file):/i.test(link.url));
  let out = source;
  for (let index = edits.length - 1; index >= 0; index--) {
    const edit = edits[index]!;
    // A standard inert destination retains alt text, titles, reference definitions and all surrounding source.
    // It is not a fabricated buba-image ref or permission, and no binary data are decoded.
    out =
      out.slice(0, edit.sourceStart) +
      (edit.angle ? '<about:blank>' : 'about:blank') +
      out.slice(edit.sourceEnd);
  }
  return out;
}
