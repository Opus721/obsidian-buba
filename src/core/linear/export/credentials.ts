import { redactUriCredentials } from './uri-privacy.ts';
import { credentialUriRanges } from './credential-ranges.ts';
export type SourceRedaction = {
  path: string[];
  reason: 'upload-url' | 'external-credential-url' | 'url-userinfo' | 'credential-field';
};
/** Signed upload URLs are ephemeral credentials. A downloader may consume them in the request port;
 * durable pages receive stable URLs. Source prose changes only for credential-bearing URLs (§5.2). */
export function redactSourceCredentials(
  value: unknown,
  notify?: (redaction: SourceRedaction) => void,
): unknown {
  function visit(value: unknown, path: string[]): unknown {
    if (Array.isArray(value)) return value.map((item, index) => visit(item, [...path, String(index)]));
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
          const next = [...path, key];
          if (
            /^(?:authorization|access[-_]?token|refresh[-_]?token|api[-_]?key|client[-_]?secret|password|secret|token)$/i.test(
              key,
            )
          ) {
            notify?.({ path: next, reason: 'credential-field' });
            return [key, '[redacted]'];
          }
          return [key, visit(item, next)];
        }),
      );
    if (typeof value !== 'string') return value;
    const pieces: string[] = [];
    let cursor = 0;
    const semanticKey = [...path].reverse().find((key) => !/^\d+$/.test(key));
    const whole = !!semanticKey && /(?:url|urls|uri|uris|href|src)$/i.test(semanticKey);
    for (const range of credentialUriRanges(value, whole)) {
      const cleaned = redactUriCredentials(range.url, !!range.markdown);
      for (const reason of cleaned.reasons) notify?.({ path, reason });
      const safe = cleaned.text,
        changed = safe !== range.url;
      if (changed) {
        pieces.push(value.slice(cursor, range.start), safe);
        cursor = range.end;
      }
    }
    if (!cursor) return value;
    pieces.push(value.slice(cursor));
    return pieces.join('');
  }
  return visit(value, []);
}
