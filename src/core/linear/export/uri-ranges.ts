/** Exact source ranges only. No scheme is fetched, resolved or granted network access here. */
export class CredentialSourceError extends Error {
  readonly code = 'credential-uri-source-unclassified';
  constructor() {
    super('credential-uri-source-unclassified');
  }
}
export type HttpUriRange = { start: number; end: number; url: string; markdown?: boolean };
function readRanges(source: string, starts: RegExp, whole = false, privacy = false): HttpUriRange[] {
  if (whole && /^[a-z][a-z\d+.-]*:/i.test(source) && !/[\r\n<>"'`]/.test(source))
    return [{ start: 0, end: source.length, url: source }];
  const ranges: HttpUriRange[] = [];
  let consumed = 0;
  for (const match of source.matchAll(starts)) {
    const start = match.index;
    if (start < consumed) continue;
    let end = start,
      round = 0,
      square = 0,
      curly = 0;
    for (; end < source.length; end++) {
      const c = source[end]!;
      if (/[\s<>"'`]/.test(c)) break;
      let slashes = 0;
      for (let at = end - 1; at >= start && source[at] === '\\'; at--) slashes++;
      if (slashes % 2 === 1 && /[()[\]{}]/.test(c)) continue;
      if (privacy && c === '[' && square === 0) {
        const prefix = source.slice(start, end).replace(/^[a-z][a-z\d+.-]*:\/\//i, '');
        if (/[/?#]/.test(prefix) || !/^\[[a-f\d:.%a-z_-]+\]/i.test(source.slice(end))) break;
      }
      if (c === '(') round++;
      else if (c === ')') {
        if (!round && !privacy) break;
        round--;
      }
      if (c === '[') square++;
      else if (c === ']') {
        if (!square && !privacy) break;
        square--;
      }
      if (c === '{') curly++;
      else if (c === '}') {
        if (!curly && !privacy) break;
        curly--;
      }
    }
    while (end > start) {
      const last = source[end - 1]!;
      if (/[.,;:!?]/.test(last)) {
        end--;
        continue;
      }
      if (privacy && last === ')' && round < 0) {
        end--;
        round++;
        continue;
      }
      if (privacy && last === ']' && square < 0) {
        end--;
        square++;
        continue;
      }
      if (privacy && last === '}' && curly < 0) {
        end--;
        curly++;
        continue;
      }
      break;
    }
    if (end > start) {
      ranges.push({ start, end, url: source.slice(start, end) });
      consumed = end;
    }
  }
  return ranges;
}
/** Network consumers deliberately retain HTTP-only discovery. */
export function httpUriRanges(source: string, options: { whole?: boolean } = {}): HttpUriRange[] {
  return readRanges(source, /https?:\/\//gi, !!options.whole && /^https?:\/\//i.test(source));
}
/** Privacy discovery includes unsupported URI schemes and encoded URI representations. This is not a downloader. */
export function sourceUriRanges(source: string, options: { whole?: boolean } = {}): HttpUriRange[] {
  if (
    options.whole &&
    (/^[a-z][a-z\d+.-]*:/i.test(source) || /^[a-z\d+.%_-]+%(?:25)*3a/i.test(source)) &&
    !/[\r\n<>"'`]/.test(source)
  )
    return [{ start: 0, end: source.length, url: source }];
  const ranges: HttpUriRange[] = [];
  let consumed = 0;
  // Find delimiters first, then a bounded preceding token. This avoids a quadratic search over long ordinary text.
  const delimiters = /:|%(?:25)*3a|&colon;|&#0*58;|&#x0*3a;/gi;
  const pair = /^(?:\/|%(?:25)*2f|&sol;|&#0*47;|&#x0*2f;){2}/i;
  for (const delimiter of source.matchAll(delimiters)) {
    const colon = delimiter.index;
    if (colon < consumed) continue;
    let start = colon;
    while (start > 0 && /[a-z\d+.%_-]/i.test(source[start - 1]!)) start--;
    let scheme = source.slice(start, colon);
    const hierarchical = pair.test(source.slice(colon + delimiter[0].length));
    if (scheme.length > 256) {
      if (hierarchical) throw new CredentialSourceError();
      continue;
    }
    for (let n = 0; n < 8 && scheme.includes('%'); n++) {
      try {
        const decoded = decodeURIComponent(scheme);
        if (decoded === scheme) break;
        scheme = decoded;
      } catch {
        break;
      }
    }
    if (!/^[a-z][a-z\d+.-]*$/i.test(scheme)) {
      if (hierarchical && scheme.includes('%')) throw new CredentialSourceError();
      continue;
    }
    if (!hierarchical && !/^(?:mailto|tel|urn|data|file|blob)$/i.test(scheme)) continue;
    // Reuse the same exact end-boundary reader; matching the literal token is not another URI grammar.
    const token = source.slice(start, colon + delimiter[0].length).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const range = readRanges(source.slice(start), new RegExp('^' + token, 'g'), false, true)[0];
    if (range) {
      ranges.push({ start, end: start + range.end, url: range.url });
      consumed = start + range.end;
    }
  }
  return ranges;
}
