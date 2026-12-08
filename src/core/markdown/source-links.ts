import MarkdownIt from 'markdown-it/browser';
import { markdownLineContext } from './line-context.ts';
import { footnoteSources } from './footnote-source.ts';
import { htmlImageSource } from './html-image-source.ts';

export interface MarkdownSourceLink {
  /** UTF-16 destination boundaries in the unchanged source, including optional angle delimiters. */
  sourceStart: number;
  sourceEnd: number;
  url: string;
  kind: 'link' | 'image' | 'definition' | 'autolink';
  /** Present only when a single-line plain label can be rendered losslessly as an Obsidian wiki link. */
  wholeStart?: number;
  wholeEnd?: number;
  label?: string;
  image?: boolean;
  angle?: boolean;
}
export interface MarkdownSourceProblem {
  code: 'html-preserved' | 'ambiguous-source-range';
  target?: string;
  sourceStart: number;
}
export type MarkdownSourceLinks =
  | { ok: true; links: MarkdownSourceLink[]; warnings: MarkdownSourceProblem[] }
  | { ok: false; links: []; warnings: MarkdownSourceProblem[]; errors: MarkdownSourceProblem[] };

interface Candidate {
  kind: MarkdownSourceLink['kind'];
  referenceLabel?: string;
  start: number;
  end: number;
  href: string;
  /** Whole link span, only for a lossless conversion to a wiki link. */
  whole?: [number, number];
  label?: string;
  image?: boolean;
  angle?: boolean;
}

/** Normalize exactly as markdown-it, keeping an offset for every original UTF-16 boundary. */
function normalized(source: string): { text: string; offsets: number[] } {
  let text = '';
  const offsets = [0];
  for (let at = 0; at < source.length; at++) {
    const char = source[at]!;
    if (char === '\r' && source[at + 1] === '\n') at++;
    text += char === '\r' ? '\n' : char === '\u0000' ? '\ufffd' : char;
    offsets.push(at + 1);
  }
  return { text, offsets };
}

/** Default link readers retain raw HTML; the privacy option also reads tokenized img src/footnote destinations. */
export function extractMarkdownSourceLinks(
  source: string,
  options: { localImageUris?: boolean } = {},
): MarkdownSourceLinks {
  const input = normalized(source);
  const lines = input.text.split('\n');
  const starts = [0];
  for (let at = input.text.indexOf('\n'); at >= 0; at = input.text.indexOf('\n', at + 1)) starts.push(at + 1);
  const contexts = markdownLineContext(source);
  const parser = new MarkdownIt('commonmark', { linkify: true });
  if (options.localImageUris) {
    const validate = parser.validateLink.bind(parser);
    // Syntax analysis only: these destinations are never loaded or rendered by this parser.
    parser.validateLink = (url) => /^(?:data|file):/i.test(url) || validate(url);
    footnoteSources(parser);
  }
  parser.enable('linkify');
  parser.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });
  const candidates: Candidate[] = [];
  const imageReferences = new Set<string>();
  const warnings: MarkdownSourceProblem[] = [];
  const errors: MarkdownSourceProblem[] = [];
  let inlineOffsets: number[] | undefined;
  let inlineSource: string | undefined;
  let htmlStack: string[] = [];

  const sourceAt = (position: number): number => input.offsets[position] ?? source.length;
  const lineAt = (position: number): number => {
    let low = 0;
    let high = starts.length;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (starts[middle]! <= position) low = middle;
      else high = middle;
    }
    return low;
  };
  const warnHtml = (position: number): void => {
    const sourceStart = sourceAt(position);
    if (!warnings.some((warning) => warning.code === 'html-preserved' && warning.sourceStart === sourceStart))
      warnings.push({ code: 'html-preserved', sourceStart });
  };
  const addInline = (candidate: Candidate): void => {
    const start = inlineOffsets?.[candidate.start];
    const end = inlineOffsets?.[candidate.end];
    if (start === undefined || end === undefined) {
      errors.push({ code: 'ambiguous-source-range', target: candidate.href, sourceStart: 0 });
      return;
    }
    const insideHtml = options.localImageUris
      ? htmlStack.some((name) =>
          /^(script|style|textarea|title|xmp|iframe|noembed|noframes|plaintext|template)$/.test(name),
        )
      : htmlStack.length || contexts[lineAt(start)]?.containers.includes('html');
    if (insideHtml) {
      warnHtml(start);
      return;
    }
    const whole = candidate.whole;
    candidates.push({
      ...candidate,
      start,
      end,
      whole:
        whole && inlineOffsets?.[whole[0]] !== undefined && inlineOffsets?.[whole[1]] !== undefined
          ? [inlineOffsets[whole[0]]!, inlineOffsets[whole[1]]!]
          : undefined,
    });
  };

  // Obsidian links are already local. Do not let CommonMark interpret their inner brackets or URLs.
  parser.inline.ruler.before('link', 'linear_existing_wiki', (state, silent) => {
    const match = /^!?\[\[[^\r\n]*?\]\]/.exec(state.src.slice(state.pos));
    if (!match) return false;
    if (!silent) state.pending += match[0];
    state.pos += match[0].length;
    return true;
  });

  const htmlRule = parser.inline.ruler.__rules__.find((entry) => entry.name === 'html_inline')!.fn;
  const htmlSource = (content: string, start: number) => {
    const src = options.localImageUris && htmlImageSource(content, parser.utils.unescapeAll);
    if (src && /^(?:data|file):/i.test(src.url))
      addInline({
        kind: 'image',
        start: start + src.start,
        end: start + src.end,
        href: src.url,
        image: true,
      });
    const tag = /^<(\/?)([a-z][a-z0-9-]*)(?=[\s/>])/i.exec(content);
    if (!tag) return;
    const name = tag[2]!.toLowerCase();
    if (tag[1]) {
      const index = htmlStack.lastIndexOf(name);
      if (index >= 0) htmlStack.splice(index);
    } else if (!/^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(name))
      htmlStack.push(name);
  };
  parser.inline.ruler.at('html_inline', (state, silent) => {
    const start = state.pos;
    const accepted = htmlRule(state, silent);
    if (!accepted || silent || state.src !== inlineSource) return accepted;
    htmlSource(state.src.slice(start, state.pos), start);
    const position = inlineOffsets?.[start];
    if (position !== undefined) warnHtml(position);
    return accepted;
  });

  for (const name of ['link', 'image', 'autolink', 'linkify'] as const) {
    const rule = parser.inline.ruler.__rules__.find((entry) => entry.name === name)!.fn;
    parser.inline.ruler.at(name, (state, silent) => {
      const start = state.pos;
      const before = state.tokens.length;
      // Nested image-alt parsing has its own source string. Its contents are labels, not links to rewrite.
      const accepted = rule(state, silent);
      if (silent || !accepted || state.src !== inlineSource) return accepted;
      const produced = state.tokens.slice(before);
      const token = produced.find((child) => child.type === (name === 'image' ? 'image' : 'link_open'));
      if (!token) return accepted;
      if (typeof token.meta?.label === 'string') {
        if (name === 'image') imageReferences.add(token.meta.label);
        return accepted; // usages retain the accepted reference definition's destination
      }
      const href = token.attrGet(name === 'image' ? 'src' : 'href');
      if (typeof href !== 'string') return accepted;
      if (name === 'autolink' || name === 'linkify') {
        let from = start;
        if (name === 'linkify') {
          while (from > 0 && /[a-z0-9+.-]/i.test(state.src[from - 1]!)) from--;
        }
        const label = state.src.slice(from, state.pos).replace(/^<|>$/g, '');
        addInline({
          kind: 'autolink',
          start: from,
          end: state.pos,
          href: href.startsWith('mailto:') ? href : label,
          whole: [from, state.pos],
          label,
        });
        return accepted;
      }
      const image = name === 'image';
      const open = start + (image ? 1 : 0);
      const labelEnd = parser.helpers.parseLinkLabel(state, open, !image);
      if (labelEnd < 0 || state.src[labelEnd + 1] !== '(') return accepted;
      let destination = labelEnd + 2;
      while (/[\t\n ]/.test(state.src[destination] ?? 'x')) destination++;
      const parsed = parser.helpers.parseLinkDestination(state.src, destination, state.src.length);
      if (!parsed.ok) return accepted;
      const label = state.src.slice(open + 1, labelEnd);
      const plain = !/[[\]|*_`~<>\\&\r\n]/.test(label);
      const children = image ? token.children : produced.slice(produced.indexOf(token) + 1, -1);
      const plainTokens =
        (children ?? []).every((child) => child.type === 'text') &&
        (children ?? []).map((child) => child.content).join('') === label;
      const noTitle = /^\s*\)$/.test(state.src.slice(parsed.pos, state.pos));
      const wiki =
        noTitle &&
        plain &&
        plainTokens &&
        !state.src.slice(start, state.pos).includes('\n') &&
        (image ? label === '' : !!label.trim());
      addInline({
        kind: image ? 'image' : 'link',
        start: destination,
        end: parsed.pos,
        href: parsed.str,
        image,
        angle: state.src[destination] === '<',
        ...(wiki ? { whole: [start, state.pos] as [number, number], label } : {}),
      });
      return accepted;
    });
  }

  // Inline content differs from source only by container prefixes and trimmed line edges. Locate each
  // tokenizer-provided line in its mapped source line; never search the document for a repeated label.
  parser.core.ruler.at('inline', (state) => {
    for (const token of state.tokens) {
      const htmlBlock = options.localImageUris && token.type === 'html_block';
      if (token.type !== 'inline' && !htmlBlock) continue;
      inlineOffsets = [];
      let offset = 0;
      const parts = token.content.split('\n');
      for (let index = 0; index < parts.length; index++) {
        const line = (token.map?.[0] ?? -1) + index;
        const part = parts[index]!;
        const raw = lines[line];
        const column = raw?.lastIndexOf(part) ?? -1;
        if (
          column >= 0 &&
          (!raw!.slice(column + part.length).trim() ||
            (raw!.indexOf(part) === column && /^\s+#+\s*$/.test(raw!.slice(column + part.length))))
        ) {
          for (let char = 0; char <= part.length; char++)
            inlineOffsets[offset + char] = starts[line]! + column + char;
        }
        offset += part.length + 1;
      }
      token.children = [];
      inlineSource = token.content;
      htmlStack = [];
      if (htmlBlock) {
        const html = new state.md.inline.State(token.content, state.md, state.env, []);
        while (html.pos < html.posMax) {
          const start = html.pos;
          if (html.src[start] === '<' && htmlRule(html, false))
            htmlSource(html.src.slice(start, html.pos), start);
          else html.pos++;
        }
      } else state.md.inline.parse(token.content, state.md, state.env, token.children);
    }
    inlineOffsets = undefined;
    inlineSource = undefined;
  });

  // The reference rule has already accepted the definition. Read only its destination coordinates,
  // using the same destination helper and block-state line shifts as the pinned CommonMark rule.
  const reference = parser.block.ruler.__rules__.find((entry) => entry.name === 'reference')!.fn;
  parser.block.ruler.at('reference', (state, startLine, endLine, silent) => {
    const accepted = reference(state, startLine, endLine, silent);
    if (!accepted || silent) return accepted;
    let line = startLine;
    let pos = state.bMarks[line]! + state.tShift[line]! + 1;
    while (pos < state.src.length) {
      if (state.src[pos] === '\\') pos++;
      else if (state.src[pos] === ']') break;
      if (state.src[pos] === '\n') pos = state.bMarks[++line]! + state.tShift[line]!;
      else pos++;
    }
    pos += 2; // ]:
    while (/[\t\n ]/.test(state.src[pos] ?? 'x')) {
      if (state.src[pos] === '\n') pos = state.bMarks[++line]! + state.tShift[line]!;
      else pos++;
    }
    const destination = parser.helpers.parseLinkDestination(state.src, pos, state.eMarks[line]!);
    if (destination.ok) {
      const referenceLabel = state.tokens.at(-1)?.meta?.label;
      candidates.push({
        kind: 'definition',
        ...(typeof referenceLabel === 'string' ? { referenceLabel } : {}),
        start: pos,
        end: destination.pos,
        href: destination.str,
        angle: state.src[pos] === '<',
      });
    } else errors.push({ code: 'ambiguous-source-range', sourceStart: sourceAt(pos) });
    return accepted;
  });

  const tokens = parser.parse(input.text, {});
  for (const token of tokens) {
    if (token.type === 'html_block' && token.map) warnHtml(starts[token.map[0]]!);
  }

  const links: MarkdownSourceLink[] = [];
  for (const candidate of candidates) {
    if (!options.localImageUris && contexts[lineAt(candidate.start)]?.containers.includes('html')) {
      warnHtml(candidate.start);
      continue;
    }
    links.push({
      sourceStart: sourceAt(candidate.start),
      sourceEnd: sourceAt(candidate.end),
      url: candidate.href,
      kind: candidate.kind,
      ...(candidate.whole
        ? {
            wholeStart: sourceAt(candidate.whole[0]),
            wholeEnd: sourceAt(candidate.whole[1]),
            label: candidate.label,
          }
        : {}),
      ...(candidate.image || (candidate.referenceLabel && imageReferences.has(candidate.referenceLabel))
        ? { image: true }
        : {}),
      ...(candidate.angle ? { angle: true } : {}),
    });
  }
  if (errors.length) return { ok: false, links: [], warnings, errors };
  return { ok: true, links: links.sort((left, right) => left.sourceStart - right.sourceStart), warnings };
}
