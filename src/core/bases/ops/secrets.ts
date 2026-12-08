//                                                                                                                   
// the branch `claude/tracker-server-next`), brought here for the operations, plus the agents' own bundle of keys
// (`buba-agents-v1.…`, src/core/link/bundle.ts). A text found here is refused before it becomes a line of a log or a
// page: logs are never cleaned, and a key in one would stay on every device for good. Nothing here returns the value
// it found — only the kind and the place. No lookbehind (the phone bundle has none), no `obsidian` import.

import { PKCS8_P256_START } from '../../link/bundle.ts';

/** A kind of key, for the refusal; never the value. */
export type SecretKind =
  | 'buba'
  | 'linear'
  | 'github'
  | 'notion'
  | 'slack'
  | 'openai'
  | 'aws'
  | 'telegram'
  | 'privateKey'
  | 'nearKeyWord';

// Each pattern: an optional left boundary (no lookbehind), then the token in the group `tok`.
const EDGE = '(?:^|[^A-Za-z0-9_])';
const PATTERNS: readonly { kind: SecretKind; re: RegExp }[] = [
  { kind: 'buba', re: new RegExp(`${EDGE}(?<tok>bubat_[A-Za-z0-9_-]{16,})`, 'g') },
  { kind: 'buba', re: new RegExp(`${EDGE}(?<tok>buba-agents-v1\\.[A-Za-z0-9_-]{40,})`, 'g') },
  { kind: 'linear', re: new RegExp(`${EDGE}(?<tok>lin_(?:api|oauth)_[A-Za-z0-9]{20,})`, 'g') },
  { kind: 'github', re: new RegExp(`${EDGE}(?<tok>gh[pousr]_[A-Za-z0-9]{30,})`, 'g') },
  { kind: 'github', re: new RegExp(`${EDGE}(?<tok>github_pat_[A-Za-z0-9_]{40,})`, 'g') },
  { kind: 'notion', re: new RegExp(`${EDGE}(?<tok>(?:ntn|secret)_[A-Za-z0-9]{30,})`, 'g') },
  { kind: 'slack', re: new RegExp(`${EDGE}(?<tok>xox[abpr]-[A-Za-z0-9-]{10,})`, 'g') },
  { kind: 'openai', re: new RegExp(`${EDGE}(?<tok>sk-[A-Za-z0-9_-]{20,})`, 'g') },
  { kind: 'aws', re: new RegExp(`${EDGE}(?<tok>(?:AKIA|ASIA)[0-9A-Z]{16})(?![0-9A-Z])`, 'g') },
  { kind: 'telegram', re: new RegExp(`${EDGE}(?<tok>\\d{8,10}:[A-Za-z0-9_-]{35})(?![A-Za-z0-9_-])`, 'g') },
  {
    kind: 'privateKey',
    re: /(?<tok>-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$))/g,
  },
  // A PKCS #8 P-256 private key in base64: the role keys of a decoded bundle, the service's key file (review of wave
  //               
  { kind: 'privateKey', re: new RegExp(`(?<tok>${PKCS8_P256_START}[A-Za-z0-9+/_-]{40,})`, 'g') },
  // A long base64 or hex string on the same line, at most 40 characters after a key word. The word stands alone
  // («monkey», «keyboard» are no key word; `SECRET_KEY` is), and the token is one piece with no `/` in it and none
  //                                                                        
  {
    kind: 'nearKeyWord',
    re: /(?:^|[^a-z])(?:key|token|secret|password|passwd|pwd|bearer|apikey|api_key)(?![a-z])(?:[^\n]{0,40}?[^a-z0-9+/_-])?(?<tok>[a-z0-9+_-]{32,}={0,2})(?![a-z0-9+/_=-])/gi,
  },
];

/** The first key-like kind in a text; `null` — none. */
export function secretKind(text: string): SecretKind | null {
  let first: { kind: SecretKind; start: number } | null = null;
  for (const { kind, re } of PATTERNS) {
    re.lastIndex = 0;
    for (const match of text.matchAll(re)) {
      const token = match.groups?.tok;
      if (!token) continue;
      const start = (match.index ?? 0) + match[0].lastIndexOf(token);
      if (!first || start < first.start) first = { kind, start };
      break;
    }
  }
  return first?.kind ?? null;
}

/** The value of a text that is a JSON object or list with an escape in it; `undefined` — any other text. */
function jsonOf(text: string): unknown {
  const start = text.trimStart()[0];
  if ((start !== '{' && start !== '[') || !text.includes('\\')) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The first place of an input whose text looks like a key, as a dotted path (`values.Note`, `text`), with its kind;
 * `null` — none. A number, a flag or a link has no key in it; only text is looked at.
 */
export function secretPlace(input: unknown, path = ''): { place: string; kind: SecretKind } | null {
  if (typeof input === 'string') {
    const kind = secretKind(input);
    if (kind) return { place: path, kind };
    //                                                                                                                      
    const json = jsonOf(input);
    return json === undefined ? null : secretPlace(json, path);
  }
  if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i++) {
      const hit = secretPlace(input[i], path ? `${path}.${i}` : String(i));
      if (hit) return hit;
    }
    return null;
  }
  if (input && typeof input === 'object')
    for (const [key, value] of Object.entries(input)) {
      const hit = secretPlace(value, path ? `${path}.${key}` : key);
      if (hit) return hit;
    }
  return null;
}
