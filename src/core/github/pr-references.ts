//                                                                                                               
// to the space's number index. A parsed reference never establishes access or authorizes a status by itself.
import { numberText, parseNumberText } from '../bases/log/numbers.ts';
import { markdownLineContext } from '../markdown/line-context.ts';

export const MAX_PR_REFERENCES = 32;

export interface PullRequestReferenceText {
  headBranch: string;
  title: string;
  /** The current API body, never a webhook's old body. The parser retains no source text. */
  body: string;
}

export interface PullRequestReferenceDiagnostic {
  code: 'invalid-closes-line';
  /** One-based body line; diagnostics deliberately contain no PR text. */
  line: number;
}

export type PullRequestReferences =
  | {
      ok: true;
      /** Distinct canonical references, in first occurrence order: branch, title, body. Links only. */
      references: string[];
      /** Only the references explicitly listed on valid, separate Closes lines of the current body. */
      closes: string[];
      diagnostics: PullRequestReferenceDiagnostic[];
    }
  | { ok: false; reason: 'too-many-references'; limit: typeof MAX_PR_REFERENCES };

// A branch's hyphens and slashes separate tokens; Unicode letters, marks, digits and connectors do not. No
// lookbehind: this also runs in the plugin's supported browsers. Match the whole candidate before validating it
// with 1.6's parser, so an invalid long prefix/number never turns into a shorter, valid reference.
const wordEnd = /[\p{L}\p{N}\p{M}\p{Pc}\p{Join_Control}]$/u;
const wordStart = /^[\p{L}\p{N}\p{M}\p{Pc}\p{Join_Control}]/u;

function* referencesIn(text: string): Generator<string> {
  // Consume even non-reference ASCII words in one pass; repeatedly searching for a mandatory hyphen in a long
  // attacker-controlled word would otherwise rescan every suffix of that word.
  for (const match of text.matchAll(/[A-Za-z0-9]+(?:-[0-9]+)?/g)) {
    const at = match.index;
    if (wordEnd.test(text.slice(Math.max(0, at - 2), at)) || wordStart.test(text.slice(at + match[0].length)))
      continue;
    const parsed = parseNumberText(match[0]);
    if (parsed) yield numberText(parsed.prefix, parsed.n);
  }
}

/**
 * A deliberately narrow marker grammar, not GitHub's issue-closing grammar. Punctuation, prose, links, lists,
 * colon variants and partially valid lists cannot grant status authority to any of their numbers.
 */
function closesLine(line: string): string[] | null {
  const match = /^ {0,3}closes[ \t]+/i.exec(line);
  if (!match) return null;
  let end = line.length;
  while (end > match[0].length && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--;
  const list = line.slice(match[0].length, end);
  const tokens = list.split(/[ \t]*,[ \t]*|[ \t]+/);
  if (!tokens.length) return null;
  const result: string[] = [];
  for (const token of tokens) {
    if (token !== token.trim()) return null;
    const parsed = parseNumberText(token);
    if (!parsed) return null;
    result.push(numberText(parsed.prefix, parsed.n));
  }
  return result;
}

/** Only standalone current-body markers in unambiguous root Markdown can grant status authority. */
function bodyCloses(body: string): {
  closes: string[];
  diagnostics: PullRequestReferenceDiagnostic[];
} {
  const closes = new Set<string>();
  const diagnostics: PullRequestReferenceDiagnostic[] = [];
  const lines = body.split(/\r\n|\n|\r/);
  const contexts = markdownLineContext(body);
  for (let index = 0; index < lines.length; index++) {
    const context = contexts[index]!;
    if (!context.rootParagraph || context.literal || context.containers.length || context.ambiguousInlineCode)
      continue;
    const line = lines[index]!;
    const parsed = closesLine(line);
    if (parsed) for (const ref of parsed) closes.add(ref);
    else if (/^ {0,3}closes(?:$|[^A-Za-z0-9_])/i.test(line))
      diagnostics.push({ code: 'invalid-closes-line', line: index + 1 });
  }
  return { closes: [...closes], diagnostics };
}

/** Pure parser. Overflow refuses the entire PR, exposing neither a partial link list nor status authority. */
export function parsePullRequestReferences(text: PullRequestReferenceText): PullRequestReferences {
  const references = new Set<string>();
  for (const source of [text.headBranch, text.title, text.body]) {
    for (const reference of referencesIn(source)) {
      references.add(reference);
      if (references.size > MAX_PR_REFERENCES)
        return { ok: false, reason: 'too-many-references', limit: MAX_PR_REFERENCES };
    }
  }
  return { ok: true, references: [...references], ...bodyCloses(text.body) };
}
