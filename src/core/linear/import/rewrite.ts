import { extractMarkdownSourceLinks } from '../../markdown/source-links.ts';

export interface LinearMarkdownMap {
  /** Exact source UUIDs, identifiers (including previous identifiers), and URLs. */
  references: Readonly<Record<string, { row: string; title?: string }>>;
  /** Only files already downloaded, checked, and materialized by the import plan. */
  files: Readonly<Record<string, { path: string; name?: string }>>;
}

export interface LinearMarkdownReplacement {
  sourceStart: number;
  sourceEnd: number;
  targetStart: number;
  targetEnd: number;
  target: string;
}

export interface LinearMarkdownProblem {
  code:
    | 'unresolved-link'
    | 'html-preserved'
    | 'ambiguous-target'
    | 'ambiguous-query'
    | 'ambiguous-source-range'
    | 'unsafe-local-target'
    | 'overlapping-rewrites';
  target?: string;
  /** UTF-16 source offset; the immutable source can be used to recover line and column. */
  sourceStart: number;
}

export type LinearMarkdownResult =
  | {
      ok: true;
      text: string;
      replacements: LinearMarkdownReplacement[];
      warnings: LinearMarkdownProblem[];
    }
  | {
      ok: false;
      text: string;
      replacements: [];
      warnings: LinearMarkdownProblem[];
      errors: LinearMarkdownProblem[];
    };

function own<T>(map: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

/** Vault paths are supplied by the verified plan; refuse separators with wiki/URI meaning. */
function safePath(path: string): boolean {
  return (
    !!path &&
    !/^[/\\]|[\\:#?[\]|<>]/.test(path) &&
    ![...path].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f) &&
    path.split('/').every((part) => !!part && part !== '.' && part !== '..')
  );
}

function mdDestination(path: string, angle: boolean): string {
  // The plan supplies actual filenames, not already URI-encoded paths.
  const encoded = path.replace(/[\s()<>\\%&]/g, (char) =>
    char === '(' || char === ')'
      ? `%${char.charCodeAt(0).toString(16).toUpperCase()}`
      : encodeURIComponent(char),
  );
  return angle ? `<${encoded}>` : encoded;
}

/**
 * Rewrite actual CommonMark links, images, reference definitions and HTTP(S) autolinks only.
 * Built-in markdown-it rules decide syntax; their accepted ranges are mapped back to untouched source.
 * Complex aliases, titles and reference usages retain native Markdown and change only their destination.
 * Queries need an exact full-URL mapping; fragments on a mapped base survive unchanged. No I/O occurs.
 */
export function rewriteLinearMarkdown(source: string, map: LinearMarkdownMap): LinearMarkdownResult {
  const parsed = extractMarkdownSourceLinks(source);
  if (!parsed.ok)
    return { ok: false, text: source, replacements: [], warnings: parsed.warnings, errors: parsed.errors };
  const warnings: LinearMarkdownProblem[] = [...parsed.warnings];
  const errors: LinearMarkdownProblem[] = [];
  const edits: { start: number; end: number; text: string; target: string }[] = [];
  for (const candidate of parsed.links) {
    const href = candidate.url;
    let key = href;
    let fragment = '';
    let row = own(map.references, key);
    let file = own(map.files, key);
    if (!row && !file) {
      const hash = key.indexOf('#');
      if (hash >= 0) {
        fragment = key.slice(hash);
        key = key.slice(0, hash);
        row = own(map.references, key);
        file = own(map.files, key);
      }
    }
    if (!row && !file) {
      const query = key.indexOf('?');
      if (query >= 0 && (own(map.references, key.slice(0, query)) || own(map.files, key.slice(0, query)))) {
        errors.push({ code: 'ambiguous-query', target: href, sourceStart: candidate.sourceStart });
        continue;
      }
      // Already local Markdown destinations stay unchanged and do not acquire warnings on a repeat.
      if (/^(?:[a-z][a-z0-9+.-]*:|[A-Za-z]+-\d+$|[0-9a-f]{8}-[0-9a-f-]{27}$)/i.test(href))
        warnings.push({ code: 'unresolved-link', target: href, sourceStart: candidate.sourceStart });
      continue;
    }
    const path = row?.row ?? file!.path;
    if (row && file) {
      errors.push({ code: 'ambiguous-target', target: href, sourceStart: candidate.sourceStart });
      continue;
    }
    if (!safePath(path) || /[\r\n[\]|<>]/.test(fragment)) {
      errors.push({ code: 'unsafe-local-target', target: href, sourceStart: candidate.sourceStart });
      continue;
    }
    const target = path + fragment;
    const wikiTarget = file && path.endsWith('.md') ? path.slice(0, -3) + fragment : target;
    const whole =
      candidate.wholeStart !== undefined && candidate.wholeEnd !== undefined
        ? [candidate.wholeStart, candidate.wholeEnd]
        : undefined;
    const label = candidate.label ?? '';
    if (whole && !/[\r\n[\]|]/.test(label)) {
      edits.push({
        start: whole[0]!,
        end: whole[1]!,
        text: `${candidate.image ? '!' : ''}[[${wikiTarget}${label ? `|${label}` : ''}]]`,
        target,
      });
    } else {
      edits.push({
        start: candidate.sourceStart,
        end: candidate.sourceEnd,
        text: mdDestination(target, !!candidate.angle),
        target,
      });
    }
  }
  edits.sort((left, right) => left.start - right.start || left.end - right.end);
  for (let index = 1; index < edits.length; index++) {
    if (edits[index]!.start < edits[index - 1]!.end)
      errors.push({ code: 'overlapping-rewrites', sourceStart: edits[index]!.start });
  }
  if (errors.length) return { ok: false, text: source, replacements: [], warnings, errors };
  const replacements: LinearMarkdownReplacement[] = [];
  const pieces: string[] = [];
  let cursor = 0;
  let length = 0;
  for (const edit of edits) {
    const before = source.slice(cursor, edit.start);
    pieces.push(before, edit.text);
    length += before.length;
    replacements.push({
      sourceStart: edit.start,
      sourceEnd: edit.end,
      targetStart: length,
      targetEnd: length + edit.text.length,
      target: edit.target,
    });
    length += edit.text.length;
    cursor = edit.end;
  }
  pieces.push(source.slice(cursor));
  return { ok: true, text: pieces.join(''), replacements, warnings };
}
