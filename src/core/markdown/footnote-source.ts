import type MarkdownIt from 'markdown-it/browser';

/** Source analysis only: native footnote bodies re-enter the same block parser, retaining original offsets.
 * Follows the block-state strategy of markdown-it-footnote; no renderer/tail or resource loading is installed.
 * https://github.com/markdown-it/markdown-it-footnote
 */
export function footnoteSources(parser: InstanceType<typeof MarkdownIt>): void {
  parser.block.ruler.before(
    'reference',
    'buba-footnote-source',
    (state, first, end, silent) => {
      const start = state.bMarks[first]! + state.tShift[first]!,
        last = state.eMarks[first]!;
      const prefix = /^\[\^[^\] \r\n]+\]:/.exec(state.src.slice(start, last));
      if (!prefix) return false;
      if (silent) return true;
      const frame = {
        mark: state.bMarks[first]!,
        shift: state.tShift[first]!,
        count: state.sCount[first]!,
        indent: state.blkIndent,
        parent: state.parentType,
      };
      const body = start + prefix[0].length;
      let cursor = body,
        indent = 0;
      const column = frame.count + prefix[0].length;
      while (cursor < last && /[\t ]/.test(state.src[cursor]!)) {
        indent += state.src[cursor] === '\t' ? 4 - ((column + indent) % 4) : 1;
        cursor++;
      }
      state.bMarks[first] = body;
      state.tShift[first] = cursor - body;
      state.blkIndent = frame.indent + 4;
      state.sCount[first] = indent < state.blkIndent ? indent + state.blkIndent : indent;
      state.parentType = 'footnote';
      const token = state.push('buba_footnote_open', '', 1);
      token.map = [first, end];
      try {
        state.md.block.tokenize(state, first, end);
      } finally {
        state.bMarks[first] = frame.mark;
        state.tShift[first] = frame.shift;
        state.sCount[first] = frame.count;
        state.blkIndent = frame.indent;
        state.parentType = frame.parent;
      }
      state.push('buba_footnote_close', '', -1);
      return true;
    },
    { alt: ['paragraph', 'reference'] },
  );
}
