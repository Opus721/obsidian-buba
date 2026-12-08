import { sourceUriRanges } from './uri-ranges.ts';
import { CredentialSourceError } from './credential-ranges.ts';
export type UriPrivacyReason = 'upload-url' | 'external-credential-url' | 'url-userinfo';
type Cut = { start: number; end: number };
type Analysis = { cuts: Cut[]; reasons: Set<UriPrivacyReason> };
const AUTH =
  /^(?:token|access[-_]?token|refresh[-_]?token|id[-_]?token|secret|signature|credential|authorization|api[-_]?key|access[-_]?key|awsaccesskeyid|client[-_]?secret|jwt|sig|key|auth|policy|key[-_]?pair[-_]?id|password|passwd|pwd)$/i;
const MAX_DEPTH = 8,
  MAX_VIEW = 256 * 1024;
function merged(cuts: Cut[]): Cut[] {
  const sorted = cuts.filter((c) => c.end > c.start).sort((a, b) => a.start - b.start || a.end - b.end),
    result: Cut[] = [];
  for (const cut of sorted) {
    const last = result.at(-1);
    if (last && cut.start <= last.end) last.end = Math.max(last.end, cut.end);
    else result.push({ ...cut });
  }
  return result;
}
function apply(source: string, cuts: Cut[]): string {
  let out = '',
    at = 0;
  for (const cut of merged(cuts)) {
    out += source.slice(at, cut.start);
    at = cut.end;
  }
  return out + source.slice(at);
}
type View = { text: string; offsets: number[] };
function decodedView(source: string, kind: 'percent' | 'html' | 'markdown'): View {
  if (source.length > MAX_VIEW) throw new CredentialSourceError();
  let text = '';
  const offsets = [0];
  for (let at = 0; at < source.length;) {
    const start = at;
    let value = source[at]!,
      end = at + 1;
    if (kind === 'percent' && source[at] === '%' && /^[a-f\d]{2}$/i.test(source.slice(at + 1, at + 3))) {
      const byte = parseInt(source.slice(at + 1, at + 3), 16),
        count =
          byte < 128
            ? 1
            : byte >= 0xc2 && byte <= 0xdf
              ? 2
              : byte >= 0xe0 && byte <= 0xef
                ? 3
                : byte >= 0xf0 && byte <= 0xf4
                  ? 4
                  : 0;
      const token = source.slice(at, at + count * 3);
      if (count && new RegExp(`^(?:%[a-f\\d]{2}){${count}}$`, 'i').test(token)) {
        try {
          value = decodeURIComponent(token);
          end = at + count * 3;
        } catch {
          /* Keep invalid bytes exactly. */
        }
      }
    } else if (
      kind === 'markdown' &&
      source[at] === '\\' &&
      /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(source[at + 1] ?? '')
    ) {
      value = source[at + 1]!;
      end = at + 2;
    } else if (kind === 'html' && source[at] === '&') {
      const match = /^&(#\d+|#x[a-f\d]+|amp|colon|sol|commat|quest|num|equals|percnt);/i.exec(
        source.slice(at),
      );
      if (match) {
        const key = match[1]!.toLowerCase(),
          named: Record<string, string> = {
            amp: '&',
            colon: ':',
            sol: '/',
            commat: '@',
            quest: '?',
            num: '#',
            equals: '=',
            percnt: '%',
          };
        const code = key.startsWith('#x')
          ? parseInt(key.slice(2), 16)
          : key.startsWith('#')
            ? parseInt(key.slice(1), 10)
            : -1;
        if (named[key] !== undefined) value = named[key]!;
        else if (code >= 0 && code <= 0x10ffff) value = String.fromCodePoint(code);
        end = at + match[0].length;
      }
    }
    text += value;
    for (let n = 1; n <= value.length; n++) offsets.push(n === value.length ? end : start);
    at = end;
  }
  return { text, offsets };
}
function add(target: Analysis, source: Analysis, offset = 0, view?: View): void {
  for (const cut of source.cuts)
    target.cuts.push({
      start: offset + (view ? view.offsets[cut.start]! : cut.start),
      end: offset + (view ? view.offsets[cut.end]! : cut.end),
    });
  for (const reason of source.reasons) target.reasons.add(reason);
}
function nested(source: string, depth: number): Analysis {
  const result: Analysis = { cuts: [], reasons: new Set() };
  if (depth > MAX_DEPTH) throw new CredentialSourceError();
  for (const range of sourceUriRanges(source)) add(result, analyze(range.url, depth + 1), range.start);
  return result;
}
function analyze(raw: string, depth: number, markdown = false): Analysis {
  if (depth > MAX_DEPTH) throw new CredentialSourceError();
  const result: Analysis = { cuts: [], reasons: new Set() },
    scheme = /^[a-z][a-z\d+.-]*:/i.exec(raw);
  // Decode only an encoded URI representation, never percent-encoded structural bytes of an ordinary URI path.
  if (!scheme) {
    if (/%[a-f\d]{2}/i.test(raw)) {
      const view = decodedView(raw, 'percent');
      if (view.text !== raw) add(result, analyze(view.text, depth + 1, markdown), 0, view);
    }
    if (/&(?:#\d+|#x[a-f\d]+|colon|sol|commat);/i.test(raw)) {
      const view = decodedView(raw, 'html');
      if (view.text !== raw) add(result, analyze(view.text, depth + 1, markdown), 0, view);
    }
    return result;
  }
  const body = scheme[0].length;
  let pathAt = body,
    host = '';
  if (raw.slice(body, body + 2) === '//') {
    const start = body + 2;
    let end = raw.length;
    for (const delimiter of ['/', '?', '#']) {
      const at = raw.indexOf(delimiter, start);
      if (at >= 0) end = Math.min(end, at);
    }
    const at = raw.lastIndexOf('@', end - 1);
    if (at >= start && at > start) {
      result.cuts.push({ start, end: at + 1 });
      result.reasons.add('url-userinfo');
    }
    host = raw.slice(at >= start ? at + 1 : start, end).toLowerCase();
    pathAt = end;
  }
  const signedHost = /^uploads\.linear\.app(?::\d+)?$/i.test(host);
  const hash = raw.indexOf('#', body),
    question = raw.indexOf('?', body),
    query = question >= 0 && (hash < 0 || question < hash) ? question : -1;
  const pathEnd = query >= 0 ? query : hash >= 0 ? hash : raw.length;
  add(result, nested(raw.slice(pathAt, pathEnd), depth + 1), pathAt);
  const signatureContext =
    signedHost ||
    /[?&#](?:Signature|Policy|Key[-_]?Pair[-_]?Id|AWSAccessKeyId|X-Amz-[^=&]+|X-Goog-[^=&]+)=/i.test(raw);
  function parameters(start: number, end: number, delimiter: number): void {
    const fields: { start: number; end: number; remove: boolean }[] = [];
    let at = start;
    for (let i = start; i <= end; i++)
      if (i === end || raw[i] === '&') {
        const text = raw.slice(at, i),
          equals = text.indexOf('=');
        let key = equals < 0 ? text : text.slice(0, equals);
        try {
          key = decodeURIComponent(key.replaceAll('+', ' '));
        } catch {
          /* Raw malformed key stays visible, not guessed. */
        }
        const remove =
          AUTH.test(key) ||
          /^(?:x-amz-|x-goog-)/i.test(key) ||
          (signatureContext && /^(?:expires|expiry|expiration)$/i.test(key));
        fields.push({ start: at, end: i, remove });
        if (remove) result.reasons.add(signedHost ? 'upload-url' : 'external-credential-url');
        else add(result, nested(text, depth + 1), at);
        at = i + 1;
      }
    if (!fields.some((field) => field.remove)) return;
    const keep = fields.filter((field) => !field.remove);
    if (!keep.length) {
      result.cuts.push({ start: delimiter, end });
      return;
    }
    result.cuts.push({ start, end: keep[0]!.start });
    for (let n = 1; n < keep.length; n++)
      result.cuts.push({ start: keep[n - 1]!.end, end: keep[n]!.start - 1 });
    result.cuts.push({ start: keep.at(-1)!.end, end });
  }
  if (query >= 0) parameters(query + 1, hash < 0 ? raw.length : hash, query);
  if (hash >= 0) {
    const fragment = raw.slice(hash + 1);
    if (fragment.includes('=')) parameters(hash + 1, raw.length, hash);
    else add(result, nested(fragment, depth + 1), hash + 1);
  }
  if (markdown) {
    const views: ('markdown' | 'html')[] = [];
    if (/\\[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(raw)) views.push('markdown');
    if (/&(?:#\d+|#x[a-f\d]+|amp|colon|sol|commat|quest|num|equals|percnt);/i.test(raw)) views.push('html');
    for (const kind of views) {
      const view = decodedView(raw, kind);
      if (view.text !== raw) add(result, analyze(view.text, depth + 1, false), 0, view);
    }
  }
  return result;
}
/** Returns a source-preserving identity. Changes are deletions inside the exact URI only. */
export function redactUriCredentials(
  raw: string,
  markdown = false,
): { text: string; reasons: UriPrivacyReason[] } {
  const found = analyze(raw, 0, markdown);
  return { text: apply(raw, found.cuts), reasons: [...found.reasons] };
}
