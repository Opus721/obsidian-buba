import MarkdownIt, { type StateInline, type Token } from 'markdown-it/browser';

export interface MarkdownLineContext {
  /** Fenced/indented code, raw HTML, or a line touched by parsed inline code/HTML/link/image. */
  literal: boolean;
  containers: ('blockquote' | 'list-item' | 'html')[];
  /** A stricter authority policy may reject the remainder of a paragraph after an unmatched backtick run. */
  ambiguousInlineCode: boolean;
  /** Positively mapped visible root paragraph; absent tokens and headings never grant authority. */
  rootParagraph: boolean;
}

let cachedParser: InstanceType<typeof MarkdownIt> | undefined;
const lineIndexes = new WeakMap<StateInline, number[]>();

function inlineLine(state: StateInline, position: number): number {
  let offsets = lineIndexes.get(state);
  if (!offsets) {
    offsets = [0];
    for (let at = state.src.indexOf('\n'); at >= 0; at = state.src.indexOf('\n', at + 1))
      offsets.push(at + 1);
    lineIndexes.set(state, offsets);
  }
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (offsets[middle]! <= position) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

function sourceRange(token: Token): [number, number] | undefined {
  const range = token.meta?.sourceLines;
  return Array.isArray(range) &&
    range.length === 2 &&
    range.every((value) => Number.isSafeInteger(value) && value >= 0) &&
    range[0] <= range[1]
    ? (range as [number, number])
    : undefined;
}
function lineParser(): InstanceType<typeof MarkdownIt> {
  if (cachedParser) return cachedParser;
  const parser = new MarkdownIt('commonmark');
  // Retain the pinned, typed built-in rules: they decide code/HTML syntax. The wrapper records consumed
  // source lines only. markdown-it exposes replacement but no public getter by rule name.
  for (const [name, type] of [
    ['backticks', 'code_inline'],
    ['html_inline', 'html_inline'],
    ['link', 'link_close'],
    ['autolink', 'link_close'],
    ['image', 'image'],
  ] as const) {
    const rule = parser.inline.ruler.__rules__.find((entry) => entry.name === name)!.fn;
    parser.inline.ruler.at(name, (state, silent) => {
      const start = state.pos;
      const count = state.tokens.length;
      const accepted = rule(state, silent);
      if (silent || !accepted) return accepted;
      const token = state.tokens.at(-1);
      if (state.tokens.length > count && token?.type === type) {
        token.meta = { sourceLines: [inlineLine(state, start), inlineLine(state, state.pos)] };
      } else if (name === 'backticks') {
        const unmatched = state.env.unmatchedBackticks as Map<string, number> | undefined;
        if (unmatched) {
          const line = inlineLine(state, start);
          unmatched.set(state.src, Math.min(unmatched.get(state.src) ?? line, line));
        }
      }
      return accepted;
    });
  }

  return (cachedParser = parser);
}

const voidTags = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
const rawTags = new Set(['pre', 'script', 'style', 'textarea']);
interface HtmlTag {
  name: string;
  closing: boolean;
  inline: boolean;
}

/** Source line maps, never rendered HTML. CRLF, CR and LF each count as one source line. */
export function markdownLineContext(source: string): MarkdownLineContext[] {
  const parser = lineParser();
  const sourceLines = source.split(/\r\n|\r|\n/);
  const result = Array.from(sourceLines, (): MarkdownLineContext => ({
    literal: false,
    containers: [],
    ambiguousInlineCode: false,
    rootParagraph: false,
  }));
  const scopes: string[][] = result.map(() => []);
  const unmatchedBackticks = new Map<string, number>();
  const tokens = parser.parse(source, { unmatchedBackticks });
  const tagsByLine = new Map<number, HtmlTag[]>();
  const htmlBlocks = new Map<number, number>();
  const addHtml = (content: string, line: number, inline: boolean): boolean => {
    // The HTML tokenizer has already read attribute quotes/comments/CDATA. Inspect only the tag's
    // name; apparent tags inside an attribute or comment cannot become independent close events.
    const tag = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)(?=[\s/>]|$)/.exec(content);
    if (!tag) return false;
    const tags = tagsByLine.get(line) ?? [];
    tags.push({ closing: !!tag[1], name: tag[2]!.toLowerCase(), inline });
    tagsByLine.set(line, tags);
    return true;
  };

  for (const token of tokens) {
    if (!token.map) continue;
    const [start, end] = token.map;
    const literal = ['fence', 'code_block', 'html_block'].includes(token.type);
    const container =
      token.type === 'blockquote_open'
        ? 'blockquote'
        : token.type === 'list_item_open'
          ? 'list-item'
          : undefined;
    for (let line = start; line < end; line++) {
      if (literal) result[line]!.literal = true;
      if (token.type === 'paragraph_open' && token.level === 0) result[line]!.rootParagraph = true;
      if (container) {
        result[line]!.containers.push(container);
        scopes[line]!.push(`${container}:${start}:${end}`);
      }
    }
    if (token.type === 'inline') {
      for (const child of token.children ?? []) {
        if (!['code_inline', 'html_inline', 'link_close', 'image'].includes(child.type)) continue;
        const range = sourceRange(child);
        if (!range) {
          // Generated structural close tokens need not carry source metadata. A future unsupported
          // inline producer stays fail-closed for the paragraph instead of throwing or authorizing it.
          for (let line = start; line < end; line++) result[line]!.literal = true;
          continue;
        }
        const [from, to] = range;
        for (let line = start + from; line <= start + to; line++) result[line]!.literal = true;
        if (child.type === 'html_inline') addHtml(child.content, start + from, true);
      }
      const unmatched = unmatchedBackticks.get(token.content);
      if (unmatched !== undefined) {
        for (let line = start + unmatched; line < end; line++) result[line]!.ambiguousInlineCode = true;
      }
    } else if (token.type === 'html_block') {
      htmlBlocks.set(start, end);
      let tagged = false;
      // HTML tokens contain entire comments and attribute values, unlike a regex over raw source.
      for (const child of parser.parseInline(token.content, {})[0]?.children ?? []) {
        if (child.type !== 'html_inline') continue;
        const range = sourceRange(child);
        if (!range) continue;
        const [from] = range;
        tagged = addHtml(child.content, start + from, false) || tagged;
      }
      // CommonMark passes an unfinished block-level HTML tag through verbatim. If its attributes
      // never finish, do not expose subsequent paragraphs as top-level authority.
      if (!tagged && /^ {0,3}<[A-Za-z][A-Za-z0-9-]*(?=[\s/>]|$)/.test(token.content)) {
        const tags = tagsByLine.get(start) ?? [];
        tags.push({ name: '!unfinished-html', closing: false, inline: false });
        tagsByLine.set(start, tags);
      }
    }
  }

  // Blank lines may end html_block, but not its rendered HTML containers. The scopes come from
  // CommonMark container maps: HTML inside an ended quote/list cannot leak into a later root block.
  const htmlStack: { name: string; scope: string[]; inline: boolean }[] = [];
  const released = new Map<number, MarkdownLineContext>();
  for (let line = 0; line < result.length; line++) {
    const tail = released.get(line);
    if (tail) {
      result[line]!.literal = tail.literal;
      result[line]!.ambiguousInlineCode ||= tail.ambiguousInlineCode;
      result[line]!.rootParagraph = tail.rootParagraph;
      result[line]!.containers.push(...tail.containers);
    }
    const scope = scopes[line]!;
    const outside = htmlStack.findIndex((entry) => !entry.scope.every((part, at) => scope[at] === part));
    if (outside >= 0) htmlStack.splice(outside);
    const inside = htmlStack.length > 0;
    for (const tag of tagsByLine.get(line) ?? []) {
      const raw = htmlStack.at(-1)?.name;
      if (raw && rawTags.has(raw)) {
        if (tag.closing && tag.name === raw) htmlStack.pop();
        continue;
      }
      if (tag.closing) {
        const at = htmlStack.map((entry) => entry.name).lastIndexOf(tag.name);
        if (at >= 0) {
          // A closing tag at a new source line is classified as html_block even when its opener
          // was inline prose. Once that inline container ends, tokenize its tail again rather
          // than promoting raw lines by stripping Markdown (fences/lists/comments remain hidden).
          const end = htmlBlocks.get(line);
          if (at === 0 && htmlStack[at]!.inline && end !== undefined && end > line + 1) {
            const contexts = markdownLineContext(sourceLines.slice(line + 1, end).join('\n'));
            for (let after = line + 1; after < end; after++) released.set(after, contexts[after - line - 1]!);
          }
          htmlStack.splice(at);
        }
      } else if (!voidTags.has(tag.name)) htmlStack.push({ name: tag.name, scope, inline: tag.inline });
    }
    if (inside || htmlStack.length) result[line]!.containers.push('html');
  }
  return result;
}
