import MarkdownIt from 'markdown-it';

// Parse only, never render: no resource loading, DOM, image decoder or note traversal. This is the same pinned
// CommonMark engine already used by the project; wiki image tokens are the only Obsidian-specific addition.
let inlineImages: InstanceType<typeof MarkdownIt> | undefined;
const wikiClosers = new WeakMap<object, number>();
function imageParser(): InstanceType<typeof MarkdownIt> {
  if (inlineImages) return inlineImages;
  const parser = new MarkdownIt('commonmark', { html: true });
  parser.inline.ruler.before('image', 'buba-wiki-image', (state, silent) => {
    if (!state.src.startsWith('![[', state.pos)) return false;
    let closer = wikiClosers.get(state);
    if (closer === -1) return false;
    if (closer === undefined || closer < state.pos) {
      closer = state.src.indexOf(']]', state.pos + 3);
      wikiClosers.set(state, closer);
    }
    if (closer < 0) return false;
    const match = /^!\[\[([^[\]|#\r\n]+)(?:#[^\]|\r\n]*)?(?:\|[^\]\r\n]*)?\]\]/.exec(
      state.src.slice(state.pos),
    );
    if (!match) return false;
    if (!silent) {
      const token = state.push('image', 'img', 0);
      token.attrs = [['src', match[1]!.trim()]];
      token.children = [];
    }
    state.pos += match[0].length;
    return true;
  });
  return (inlineImages = parser);
}
export function inlineImageTargets(text: string): string[] {
  if (!text.includes('![')) return [];
  const out: string[] = [];
  const html: string[] = [];
  const tag = (content: string): void => {
    const match = /^<(\/?)([a-z][a-z0-9:-]*)(?=[\s/>])/i.exec(content);
    if (!match) return;
    const name = match[2]!.toLowerCase();
    if (match[1]) {
      const at = html.lastIndexOf(name);
      if (at >= 0) html.splice(at);
    } else if (
      !/\/\s*>$/.test(content) &&
      !/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(name)
    )
      html.push(name);
  };
  for (const block of imageParser().parse(text, {})) {
    if (block.type === 'html_block') {
      for (const closing of block.content.matchAll(/^\s*(<\/[a-z][a-z0-9:-]*\s*>)/gim)) tag(closing[1]!);
      continue;
    }
    if (block.type !== 'inline') continue;
    for (const token of block.children ?? []) {
      if (token.type === 'html_inline') {
        tag(token.content);
        continue;
      }
      if (token.type !== 'image' || html.length) continue;
      // Deliberately never recurse into image alt children: nested image syntax is text in alt, not a resource.
      const raw = token.attrGet('src');
      if (typeof raw !== 'string') continue;
      let target: string;
      try {
        target = decodeURIComponent(raw.split('#')[0]!);
      } catch {
        continue;
      }
      if (
        target &&
        !/^[a-z][a-z0-9+.-]*:/i.test(target) &&
        !target.startsWith('//') &&
        /\.(png|apng|jpe?g|jpe|gif|webp|svg|bmp|avif|heic|heif|tiff?|ico)$/i.test(target)
      )
        out.push(target);
    }
  }
  return out;
}
