/** Interpret only the source span occupied by a native Mermaid widget. The adjacent line break
 * can be included in CodeMirror's DOM boundary, but is never part of the clipboard Markdown. */
export function mermaidBlock(span: string) {
  const markdown = span.endsWith('\n') ? span.slice(0, -1) : span;
  const lines = markdown.split('\n');
  const opening = /^ {0,3}(`{3,}|~{3,})[ \t]*mermaid[ \t]*$/i.exec(lines[0] ?? '');
  const fence = opening?.[1];
  if (!fence || lines.length < 3) return null;
  const close = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`);
  if (!close.test(lines.at(-1)!)) return null;
  const interior = lines.slice(1, -1);
  if (interior.some((line) => close.test(line))) return null;
  const source = interior.join('\n');
  return source.trim() ? { markdown, source } : null;
}

/** Native discussions anchor an exact, unique substring. Include adjacent text when two diagrams
 * are identical, and respect the journal's quote length limit even for very large diagrams. */
export function mermaidQuote(body: string, at: number, markdown: string, limit: number): string | null {
  if (at < 0 || !body.startsWith(markdown, at)) return null;
  const unique = (start: number, end: number): string | null => {
    const quote = body.slice(start, end);
    return quote && body.indexOf(quote) === start && body.indexOf(quote, start + 1) < 0 ? quote : null;
  };
  const end = at + markdown.length;
  const whole = unique(at, Math.min(end, at + limit));
  if (whole) return whole;
  // Prefer a complete adjacent line in the visible discussion quote.
  const previous = at > 1 ? body.lastIndexOf('\n', at - 2) + 1 : 0;
  const nextBreak = body.indexOf('\n', end + 1);
  const next = nextBreak < 0 ? body.length : nextBreak;
  if (end - previous <= limit) {
    const before = unique(previous, end);
    if (before) return before;
  }
  if (next - at <= limit) {
    const after = unique(at, next);
    if (after) return after;
  }
  // Grow from each edge. Even a repeated diagram longer than the limit can anchor by its context.
  for (let padding = 1; padding < limit; padding = Math.min(limit, padding * 2)) {
    const before = Math.max(0, at - padding);
    const after = Math.min(body.length, end + padding);
    const quote = unique(before, Math.min(end, before + limit)) ?? unique(Math.max(at, after - limit), after);
    if (quote) return quote;
  }
  return null;
}
