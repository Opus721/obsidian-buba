import MarkdownIt, { type Token } from 'markdown-it/browser';
import { AUDIO_EXTS, IMAGE_EXTS, OWN_VIEW_EXTS, VIDEO_EXTS } from '../format/obsidian-types.ts';

export type MarkdownBlock = {
  from: number;
  to: number;
  kind:
    | 'blank'
    | 'paragraph'
    | 'heading'
    | 'checklist'
    | 'list-item'
    | 'image'
    | 'embed'
    | 'table'
    | 'code'
    | 'quote'
    | 'rule'
    | 'math'
    | 'html'
    | 'comment'
    | 'reference';
  depth?: number;
  parentFrom?: number;
  separator?: true;
};
type Kind = MarkdownBlock['kind'] | 'protected';
type Side = 'before' | 'after' | 'inside';
interface Line {
  id: number;
  text: string;
  eol: string;
}
interface Unit {
  first: number;
  end: number;
  kind: Kind;
  parent: Unit | null;
  depth: number;
  /** Columns consumed by this item's indentation and its list marker, excluding the checkbox. */
  contentColumn: number;
  markerColumn: number;
  children: Unit[];
}
const parser = new MarkdownIt({ html: true });
const item = (u: Unit) => u.kind === 'checklist' || u.kind === 'list-item';
const indent = (s: string) => /^[ \t]*/.exec(s)![0];
function columns(s: string) {
  let col = 0;
  for (const ch of s) col += ch === '\t' ? 4 - (col % 4) : 1;
  return col;
}
function linesOf(doc: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const m of doc.matchAll(/\r\n|\n|\r/g)) {
    lines.push({ id: lines.length, text: doc.slice(start, m.index), eol: m[0] });
    start = m.index + m[0].length;
  }
  lines.push({ id: lines.length, text: doc.slice(start), eol: '' });
  return lines;
}

function embedKind(raw: string, inline: Token[]): Kind | null {
  const line = raw.trim();
  // A standalone wiki link can be moved independently even between two lines of prose.
  if (/^\[\[[^[\]\n]+\]\]$/.test(line)) return 'embed';
  const wiki = /^!\[\[([^[\]]+)\]\]$/.exec(line);
  const markdownImage = inline.length === 1 && inline[0]?.type === 'image';
  const path = wiki
    ? wiki[1]!.split(/[|#]/)[0]
    : markdownImage
      ? String(inline[0]!.attrGet('src') ?? '')
      : undefined;
  if (path === undefined) return null;
  const ext = path.split(/[?#]/)[0]!.split('.').at(-1)!.toLowerCase();
  if (AUDIO_EXTS.has(ext) || VIDEO_EXTS.has(ext) || OWN_VIEW_EXTS.has(ext)) return 'embed';
  // Markdown image URLs without a recognised extension can still serve an image.
  return markdownImage || IMAGE_EXTS.has(ext) ? 'image' : 'embed';
}

function indexLines(lines: Line[], defaultEol: string, includeFrontmatter = true) {
  const starts: number[] = [];
  let length = 0;
  for (const line of lines) {
    starts.push(length);
    length += line.text.length + line.eol.length;
  }
  const units = new Array<Unit | undefined>(lines.length);
  let body = 0;
  if (includeFrontmatter && /^\uFEFF?---[ \t]*$/.test(lines[0]?.text ?? '')) {
    const close = lines.findIndex((l, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(l.text));
    body = close < 0 ? lines.length : close + 1;
  }
  const markdown = lines.slice(body).map((l) => l.text);
  let tokens = parser.parse(markdown.join('\n'), {});
  // Model Obsidian's opaque blocks at the same physical lines and indentation as their source,
  // so surrounding list ranges still come from the Markdown parser. Never scan code or quotes.
  const literal = new Set<number>(),
    special = new Map<number, Kind>();
  for (const t of tokens)
    if (t.map && ['fence', 'code_block', 'html_block', 'blockquote_open'].includes(t.type))
      for (let n = t.map[0]; n < t.map[1]; n++) literal.add(n);
  for (let n = 0; n < markdown.length; n++) {
    if (literal.has(n)) continue;
    const raw = markdown[n]!,
      prefix = indent(raw),
      text = raw.trimStart();
    const delimiter = text.startsWith('$$') ? '$$' : text.startsWith('%%') ? '%%' : null;
    if (!delimiter) {
      if (!/^\[\^[^\]\s]+\]:/.test(text)) continue;
      let last = n;
      for (let k = n + 1; k < markdown.length; k++) {
        if (!markdown[k]!.trim()) continue;
        if (columns(indent(markdown[k]!)) < columns(prefix) + 4) break;
        last = k;
      }
      special.set(n + body, 'reference');
      if (last === n) markdown[n] = prefix + '***';
      else {
        markdown[n] = prefix + '~~~';
        for (let k = n + 1; k < last; k++) markdown[k] = prefix + 'x';
        markdown[last] = prefix + '~~~';
      }
      n = last;
      continue;
    }
    let last = n;
    let closed = text.indexOf(delimiter, 2) >= 0;
    while (!closed && last + 1 < markdown.length) {
      last++;
      closed = markdown[last]!.trimEnd().endsWith(delimiter);
    }
    special.set(n + body, closed ? (delimiter === '$$' ? 'math' : 'comment') : 'protected');
    if (last === n) markdown[n] = prefix + '***';
    else {
      markdown[n] = prefix + '~~~';
      for (let k = n + 1; k < last; k++) markdown[k] = prefix + 'x';
      markdown[last] = prefix + '~~~';
    }
    n = last;
  }
  if (special.size) tokens = parser.parse(markdown.join('\n'), {});
  function add(
    first: number,
    end: number,
    kind: Kind,
    parent: Unit | null,
    contentColumn = 0,
    markerColumn = 0,
  ) {
    // Only list_item maps include the blank separator after the last child. Opaque
    // blocks own every physical line in their ranges (including unfinished math/comments).
    if (kind === 'checklist' || kind === 'list-item')
      while (end > first + 1 && !lines[end - 1]!.text.trim()) end--;
    const u: Unit = {
      first,
      end,
      kind,
      parent,
      depth: parent ? parent.depth + 1 : 0,
      contentColumn,
      markerColumn,
      children: [],
    };
    parent?.children.push(u);
    for (let n = first; n < end; n++) units[n] = u;
    return u;
  }
  const stack: Unit[] = [];
  const opened = new Map<number, Unit>();
  let opaqueUntil = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.type === 'list_item_close') {
      if (opened.has(token.level) && stack.at(-1) === opened.get(token.level)) stack.pop();
      opened.delete(token.level);
      continue;
    }
    if (!token.map) continue;
    const first = body + token.map[0],
      end = body + token.map[1];
    if (first < opaqueUntil) continue;
    const parent = stack.at(-1) ?? null;
    if (token.type === 'list_item_open') {
      const m = /^([ \t]*)([-+*]|\d{1,9}[.)])([ \t]*)(.*)$/.exec(lines[first]!.text);
      if (!m || parent?.first === first) {
        opaqueUntil = end;
        continue;
      }
      const markerColumn = columns(m[1]!),
        after = markerColumn + m[2]!.length;
      const padding = columns(m[1]! + m[2]! + m[3]!) - after;
      const kind = /^\[[^\]\r\n]\](?:\s|$)/.test(m[4]!) ? 'checklist' : 'list-item';
      stack.push(
        add(first, end, kind, parent, after + (padding >= 1 && padding <= 4 ? padding : 1), markerColumn),
      );
      opened.set(token.level, stack.at(-1)!);
      continue;
    }
    if (token.type === 'paragraph_open') {
      const parts: Token[][] = [[]];
      for (const c of tokens[i + 1]?.children ?? []) {
        if (c.type === 'softbreak' || c.type === 'hardbreak') parts.push([]);
        else parts.at(-1)!.push(c);
      }
      let start = first + (parent?.first === first ? 1 : 0);
      const flush = (until: number) => {
        if (start < until) add(start, until, 'paragraph', parent);
      };
      for (let n = start; n < end && parts.length === end - first; n++) {
        const raw = lines[n]!.text;
        const kind = embedKind(raw, parts[n - first]!) ?? (/^\s*\^[\w-]+\s*$/.test(raw) ? 'protected' : null);
        if (kind) {
          flush(n);
          add(n, n + 1, kind, parent);
          start = n + 1;
        }
      }
      flush(end);
      continue;
    }
    const kinds: Record<string, Kind> = {
      heading_open: 'heading',
      table_open: 'table',
      fence: 'code',
      code_block: 'code',
      blockquote_open: 'quote',
      hr: 'rule',
      reference_definition: 'protected',
      html_block: 'html',
    };
    const k = special.get(first) ?? kinds[token.type];
    if (k && token.type !== 'inline' && !token.type.endsWith('list_open')) {
      // If a quote or heading starts on the marker itself, the enclosing item's handle owns that line.
      if (parent?.first !== first) add(first, end, k, parent);
      opaqueUntil = end;
    }
  }
  // A standalone Obsidian block ID identifies the preceding block. Carry it with a simple
  // block. For a complete list ID keep its membership fixed: there is no whole-list handle.
  const boundLists = new Map<number, string>();
  const listRanges = tokens
    .filter((t) => t.map && (t.type === 'ordered_list_open' || t.type === 'bullet_list_open'))
    .map((t) => t.map!);
  for (let n = body; n < lines.length; n++) {
    if (!/^\s*\^[\w-]+\s*$/.test(lines[n]!.text) || units[n]?.kind !== 'protected') continue;
    let previous = n - 1;
    while (previous >= body && !lines[previous]!.text.trim()) previous--;
    const owner = units[previous];
    if (!owner) continue;
    const range = listRanges.find(([lo, hi]) => lo + body <= previous && previous < hi + body);
    if (range && (item(owner) || owner.parent !== units[n]?.parent)) {
      boundLists.set(
        lines[n]!.id,
        lines
          .slice(range[0] + body, previous + 1)
          .filter((l) => l.text.trim())
          .map((l) => l.id)
          .join(','),
      );
    } else if (owner.end === previous + 1 && owner.kind !== 'protected') {
      owner.end = n + 1;
      for (let k = previous + 1; k <= n; k++) units[k] = owner;
    }
  }
  // The editor exposes every physical line, including its final empty caret line. Opaque
  // Markdown (fences, YAML, explicit anchors, etc.) keeps any internal whitespace of its own.
  const last = lines.length - 1;
  // Markdown-it represents the final LF-terminated caret line outside the token map.
  // An unclosed fence consumes every line in its map except the opening delimiter.
  const unclosedFence = tokens.some(
    (t) =>
      t.type === 'fence' &&
      t.map &&
      t.map[1] + body === last &&
      t.content.split('\n').length - 1 === t.map[1] - t.map[0] - 1,
  );
  for (let n = body; n < lines.length; n++) {
    if (lines[n]!.text.trim()) continue;
    if (literal.has(n - body) || (n === last && unclosedFence)) continue;
    const scope = units[n];
    if (scope && !item(scope)) continue;
    let owningItem = scope ?? null;
    const column = columns(lines[n]!.text);
    // The parser trims trailing lines out of list items. An editable blank at the
    // item's continuation indentation still belongs to that item, even at EOF.
    if (column) {
      for (let u = units[n - 1]; u; u = u.parent ?? undefined) {
        if (!item(u) || u.contentColumn !== column) continue;
        owningItem = u;
        break;
      }
    }
    add(n, n + 1, 'blank', owningItem);
    for (let u = owningItem; u && u.end < n + 1; u = u.parent) u.end = n + 1;
  }
  return {
    lines,
    starts,
    units,
    defaultEol,
    length,
    boundLists,
    bodyStart: body,
    separators: new Map<number, boolean>(),
  };
}
type Index = ReturnType<typeof indexLines>;
let cached: { doc: string; index: Index } | undefined;
function indexed(doc: string) {
  if (cached?.doc === doc) return cached.index;
  const lines = linesOf(doc);
  const index = indexLines(lines, lines.find((l) => l.eol)?.eol ?? '\n');
  cached = { doc, index };
  return index;
}
function lineAt(ix: Index, pos: number) {
  let lo = 0,
    hi = ix.starts.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (ix.starts[mid]! <= pos) lo = mid;
    else hi = mid;
  }
  return lo;
}
function exposed(ix: Index, u: Unit): MarkdownBlock | null {
  if (u.kind === 'protected') return null;
  return {
    from: ix.starts[u.first]!,
    to: ix.starts[u.end - 1]! + ix.lines[u.end - 1]!.text.length,
    kind: u.kind,
    depth: u.depth,
    ...(u.parent ? { parentFrom: ix.starts[u.parent.first] } : {}),
    ...(u.kind === 'blank' && listSeparator(ix, u.first) ? { separator: true } : {}),
  };
}
export function markdownBlockAt(doc: string, pos: number): MarkdownBlock | null {
  const ix = indexed(doc);
  if (!Number.isInteger(pos) || pos < 0 || pos > doc.length) return null;
  const n = lineAt(ix, pos),
    u = ix.units[n];
  return u &&
    (u.kind === 'blank' || ix.lines[n]!.text.trim()) &&
    pos <= ix.starts[n]! + ix.lines[n]!.text.length
    ? exposed(ix, u)
    : null;
}
function resolve(ix: Index, b: MarkdownBlock) {
  const u = ix.units[lineAt(ix, b.from)];
  const shape = u && exposed(ix, u);
  return u && shape && shape.from === b.from && shape.to === b.to && shape.kind === b.kind ? u : null;
}
function insideAt(u: Unit) {
  return u.children.find(item)?.first ?? u.end;
}
/** Location shared by the drag indicator and insertion of both internal and external blocks. */
export function markdownItemInsertion(doc: string, target: MarkdownBlock) {
  const ix = indexed(doc),
    u = resolve(ix, target);
  if (!u || !item(u)) return null;
  const child = u.children.find(item);
  return { pos: child ? ix.starts[child.first]! : target.to, depth: u.depth + 1, column: u.contentColumn };
}

/** Obsidian's indentation fold may nominate continuation prose as a second owner of a list. */
export function isParagraphListFold(doc: string, from: number, to: number) {
  const ix = indexed(doc);
  const first = lineAt(ix, from);
  if (ix.units[first]?.kind !== 'paragraph') return false;
  for (let n = first + 1; n <= lineAt(ix, to); n++) {
    const unit = ix.units[n];
    if (unit && unit.first === n && item(unit)) return true;
  }
  return false;
}

function reindent(s: string, from: number, to: number) {
  if (!s.trim() || from === to) return s;
  let i = 0,
    col = 0;
  while (i < s.length && col < from && (s[i] === ' ' || s[i] === '\t')) {
    col += s[i] === '\t' ? 4 - (col % 4) : 1;
    i++;
  }
  return ' '.repeat(to + Math.max(0, col - from)) + s.slice(i);
}
const ownerId = (ix: Index, u: Unit | null | undefined) => (u ? ix.lines[u.first]!.id : null);
function belongs(u: Unit | null | undefined, ancestor: Unit) {
  for (let p = u; p; p = p.parent) if (p === ancestor) return true;
  return false;
}
function minimalChange(doc: string, result: string) {
  let from = 0;
  while (from < doc.length && from < result.length && doc[from] === result[from]) from++;
  let to = doc.length,
    last = result.length;
  while (to > from && last > from && doc[to - 1] === result[last - 1]) {
    to--;
    last--;
  }
  return { from, to, insert: result.slice(from, last) };
}

/** Preserve the identity and parent of each existing block, including duplicates with identical bytes.
 * Only the requested subtree may change parent. The test also detects lazy list continuations,
 * code-fence capture, a split table, or a paragraph accidentally merged at a new seam. */
function validate(ix: Index, next: Index, source: Unit | null, parent: Unit | null) {
  for (const [id, members] of ix.boundLists) if (next.boundLists.get(id) !== members) return false;
  const parentId = ownerId(ix, parent);
  for (let n = 0; n < next.lines.length; n++) {
    const line = next.lines[n]!;
    if (!line.text.trim()) continue;
    const now = next.units[n];
    if (line.id < 0) {
      let root = now;
      while (root?.parent && ownerId(next, root.parent)! < 0) root = root.parent;
      if (!root || ownerId(next, root)! >= 0 || ownerId(next, root.parent) !== parentId) return false;
      continue;
    }
    const old = ix.units[line.id];
    if (ownerId(next, now) !== ownerId(ix, old) || now?.kind !== old?.kind) return false;
    if (ownerId(next, now?.parent) !== (old === source ? parentId : ownerId(ix, old?.parent))) return false;
  }
  return true;
}

function quoteNeedsSeparator(left: Unit | undefined, right: Unit | undefined) {
  // Live Preview can extend a nested quote through the next block even when
  // CommonMark has already assigned that block its own range.
  return left?.kind === 'quote' && !!left.parent && !!right && left !== right;
}

function sameTopology(ix: Index, parsed: Index, start: number, end: number, dropFrom = end, dropTo = end) {
  const position = (n: number | undefined) =>
    n === undefined || n < start ? undefined : n - start - (n >= dropTo ? dropTo - dropFrom : 0);
  for (let n = start; n < end; n++) {
    if (!ix.lines[n]!.text.trim()) continue;
    const before = ix.units[n];
    const after = parsed.units[position(n)!];
    if (
      before?.kind !== after?.kind ||
      position(before?.first) !== after?.first ||
      position(before?.parent?.first) !== after?.parent?.first
    )
      return false;
  }
  return true;
}

/** Reserve just one physical line where removing all whitespace changes a list boundary.
 * Additional blank lines in the run are independent editor blocks. */
function listSeparator(ix: Index, first: number) {
  if (ix.units[first]?.kind !== 'blank' || ix.units[first - 1]?.kind === 'blank') return false;
  const known = ix.separators.get(first);
  if (known !== undefined) return known;
  let end = first + 1;
  while (ix.units[end]?.kind === 'blank') end++;
  const left = ix.units[first - 1];
  const right = ix.units[end];
  if (!left || !right || !(item(left) || item(right) || left.parent || right.parent)) return false;
  if (quoteNeedsSeparator(left, right)) {
    ix.separators.set(first, true);
    return true;
  }
  // Reparse the nearest surrounding siblings, including any subtrees. Check that
  // the excerpt parses the same way first: a distant link definition, for
  // example, may be needed to recognize an image in the excerpt.
  let before = left;
  let after = right;
  while (before.parent !== after.parent) {
    if (before.depth >= after.depth) before = before.parent!;
    else after = after.parent!;
  }
  const column = before.parent?.contentColumn ?? 0;
  const local = ix.lines.slice(before.first, after.end).map((line) => ({
    ...line,
    text: reindent(line.text, column, 0),
  }));
  const original = indexLines(local, ix.defaultEol, false);
  const useExcerpt = sameTopology(ix, original, before.first, after.end);
  const start = useExcerpt ? before.first : 0;
  const stop = useExcerpt ? after.end : ix.lines.length;
  const scope = useExcerpt ? local : ix.lines;
  const reduced = indexLines(
    [...scope.slice(0, first - start), ...scope.slice(end - start)],
    ix.defaultEol,
    !useExcerpt,
  );
  const required = !sameTopology(ix, reduced, start, stop, first, end);
  ix.separators.set(first, required);
  return required;
}

function spliceBlocks(
  doc: string,
  ix: Index,
  source: Unit | null,
  at: number,
  parent: Unit | null,
  incoming: Line[],
  replaceBlank = false,
) {
  const raw = ix.lines;
  // linesOf exposes the empty editor line after the final EOL. It can be targeted
  // explicitly, but is not a following content block when placing a moved separator.
  const finalCaret = raw.at(-1)?.text === '' && raw.at(-1)?.eol === '' ? raw.at(-1) : undefined;
  const contentEnd = raw.length - (finalCaret ? 1 : 0);
  const separator = (n: number) => {
    const row = raw[n];
    if (!row || row.text.trim() || ix.units[n]?.kind !== 'blank') return false;
    // Preserve a file's final newline when it wasn't explicitly selected as a source or target.
    return n < raw.length - 1 || !!row.text || !!row.eol;
  };
  let lo = source?.first ?? at,
    hi = source?.end ?? at;
  const listEdit = !!(parent || source?.parent || (source && item(source)));
  if (source && !replaceBlank && parent === source.parent && at >= lo && at <= hi) return null;
  let space: Line[] = [];
  // Take the adjoining paragraph separator with the source so ordinary reorders retain their whitespace.
  if (source && !source.parent && source.kind !== 'blank' && !replaceBlank) {
    if (separator(hi) && !listSeparator(ix, hi)) {
      hi++;
      space = raw.slice(source.end, hi);
    } else if (hi >= contentEnd && separator(lo - 1) && !listSeparator(ix, lo - 1)) {
      lo--;
      space = raw.slice(lo, source.first);
    }
  }
  const excluded = new Set<number>();
  for (let n of [lo - 1, hi, at - 1, at + Number(replaceBlank)]) {
    if (ix.units[n]?.kind !== 'blank') continue;
    while (ix.units[n - 1]?.kind === 'blank') n--;
    if (listSeparator(ix, n)) excluded.add(raw[n]!.id);
  }
  const kept = (start: number, end: number) => raw.slice(start, end).filter((row) => !excluded.has(row.id));
  const beforeSource = kept(0, lo);
  const afterSource = kept(hi, raw.length);
  const preceding = at <= lo ? kept(0, at) : [...beforeSource, ...kept(hi, at)];
  const afterTarget = at + Number(replaceBlank);
  const following = at >= hi ? kept(afterTarget, raw.length) : [...kept(afterTarget, lo), ...afterSource];
  const slot = preceding.length;
  const beforeSpace = parent ? [] : space;
  let left: Line[] = [],
    right: Line[] = [];
  if (beforeSpace.length) {
    // The YAML delimiter precedes the body in the editor but is not a preceding Markdown block.
    const hasPreceding = preceding.length > ix.bodyStart;
    const hasFollowing = following.length > 0 && following[0] !== finalCaret;
    if (hasFollowing && hasPreceding && !preceding.at(-1)!.text.trim()) right = beforeSpace;
    else if (hasFollowing && (!hasPreceding || !following[0]!.text.trim()))
      right = hasPreceding ? [] : beforeSpace;
    else left = beforeSpace;
  }
  const inserted = [...left, ...incoming, ...right];
  const base = [...preceding, ...inserted, ...following];
  const seams = [
    slot,
    slot + inserted.length,
    beforeSource.length + (at < lo ? inserted.length - Number(replaceBlank) : 0),
  ];
  const positions = [...new Set(seams)]
    .filter((n) => n > 0 && n < base.length && base[n - 1]!.text.trim() && base[n]!.text.trim())
    .sort((a, b) => a - b);
  const variants = [0, 1, 2, 4, 3, 5, 6, 7].filter((m) => m < 1 << positions.length);
  const delimiter = { id: -2147483648, text: '', eol: ix.defaultEol };
  for (const mask of variants) {
    if (source?.kind === 'blank' && mask !== 0 && !listEdit) continue;
    const out = [...base];
    const joined: number[] = [];
    let added = 0;
    for (const [i, position] of positions.entries()) {
      const n = position + added;
      if (mask & (1 << i)) {
        out.splice(n, 0, delimiter);
        added++;
      } else joined.push(n);
    }
    const lines = out.map((l, i) => ({
      ...l,
      eol: i + 1 === out.length ? raw.at(-1)!.eol : l.eol || ix.defaultEol,
    }));
    let next = indexLines(lines, ix.defaultEol);
    if (joined.some((n) => quoteNeedsSeparator(next.units[n - 1], next.units[n]))) continue;
    if (!validate(ix, next, source, parent)) continue;
    if (source?.kind === 'blank') {
      let n = lines.findIndex((l) => l.id === source.first);
      if (listSeparator(next, n)) {
        lines.splice(n++, 0, delimiter);
        next = indexLines(lines, ix.defaultEol);
        if (!validate(ix, next, source, parent)) continue;
      }
      const slotOwner = next.units[n];
      if (slotOwner?.kind !== 'blank' || ownerId(next, slotOwner.parent) !== ownerId(ix, parent)) continue;
    }
    const result = lines.map((l) => l.text + l.eol).join('');
    if (result === doc) return null;
    const locations = new Map(lines.map((l, n) => [l.id, n]));
    const movedLine = locations.get(incoming[0]!.id)!;
    return {
      ...minimalChange(doc, result),
      movedFrom: next.starts[movedLine]!,
      mapOffset(pos: number) {
        if (pos >= doc.length && raw.at(-1)?.eol) return result.length;
        const n = lineAt(ix, pos),
          row = raw[n]!;
        const now = locations.get(row.id);
        if (now === undefined) {
          for (let k = n + 1; k < raw.length; k++) {
            const nextLine = locations.get(raw[k]!.id);
            if (nextLine !== undefined) return next.starts[nextLine]!;
          }
          return result.length;
        }
        const oldPrefix = indent(row.text).length,
          newPrefix = indent(lines[now]!.text).length;
        const offset = pos - ix.starts[n]!;
        return (
          next.starts[now]! +
          (offset >= oldPrefix ? newPrefix + offset - oldPrefix : Math.min(offset, newPrefix))
        );
      },
    };
  }
  return null;
}

/** A menu move swaps adjacent siblings, leaving the blank lines between them in place. */
export function adjacentMove(doc: string, source: MarkdownBlock, direction: -1 | 1) {
  const ix = indexed(doc);
  const unit = resolve(ix, source);
  if (!unit) return null;
  let n = direction < 0 ? unit.first - 1 : unit.end;
  while (ix.units[n]?.kind === 'blank') n += direction;
  let other = ix.units[n];
  while (direction < 0 && other?.parent && other.depth > unit.depth) other = other.parent;
  if (!other || other.kind === 'protected' || unit.parent !== other.parent) return null;
  const [a, b] = direction < 0 ? [other, unit] : [unit, other];
  const lines = ix.lines.slice();
  const swapped = [
    ...lines.slice(b.first, b.end),
    ...lines.slice(a.end, b.first),
    ...lines.slice(a.first, a.end),
  ];
  for (const [i, row] of swapped.entries()) lines[a.first + i] = { ...row, eol: ix.lines[a.first + i]!.eol };
  const result = lines.map((row) => row.text + row.eol).join('');
  if (result === doc) return null;
  if (validate(ix, indexLines(lines, ix.defaultEol), unit, unit.parent)) return minimalChange(doc, result);
  const target = exposed(ix, other);
  return target && moveMarkdownBlock(doc, source, target, direction < 0 ? 'before' : 'after');
}

export function moveMarkdownBlock(doc: string, source: MarkdownBlock, target: MarkdownBlock, side: Side) {
  const ix = indexed(doc),
    a = resolve(ix, source),
    b = resolve(ix, target);
  if (!a || !b || a === b || (side === 'inside' && !item(b) && b.kind !== 'blank')) return null;
  if (
    (a.kind === 'blank' && listSeparator(ix, a.first)) ||
    (b.kind === 'blank' && listSeparator(ix, b.first))
  )
    return null;

  const replaceBlank = b.kind === 'blank' && a.kind !== 'blank';
  const parent = side === 'inside' && item(b) ? b : b.parent;
  if (belongs(parent, a)) return null;
  const at = replaceBlank
    ? b.first
    : side === 'inside' && item(b)
      ? insideAt(b)
      : side === 'before'
        ? b.first
        : b.end;
  const from = a.parent?.contentColumn ?? 0,
    to = item(a)
      ? ((side === 'inside' ? b.children.find(item)?.markerColumn : item(b) ? b.markerColumn : undefined) ??
        parent?.contentColumn ??
        0)
      : (parent?.contentColumn ?? 0);
  const oldColumn = item(a) && a.parent !== parent ? a.markerColumn : from;
  const original = ix.lines.slice(a.first, a.end);
  const moveFrom = (column: number) =>
    spliceBlocks(
      doc,
      ix,
      a,
      at,
      parent,
      original.map((line) => ({
        ...line,
        text:
          a.parent === parent
            ? line.text
            : a.kind === 'blank'
              ? ' '.repeat(to)
              : !line.text.trim() && ix.units[line.id]?.kind === 'blank' && line.text
                ? ' '.repeat(Math.max(0, columns(line.text) - column + to))
                : reindent(line.text, column, to),
      })),
      replaceBlank,
    );
  const change = moveFrom(oldColumn);
  if (change || a.parent === parent || item(a) || !a.parent) return change;
  // A continuation may be aligned at a tab stop rather than the minimum column of the marker.
  // Keeping that extra margin on outdent can make it a child of the preceding list again.
  // Remove only a common left margin. Literal indented code retains its four significant columns.
  let margin = Infinity;
  for (const line of original) if (line.text.trim()) margin = Math.min(margin, columns(indent(line.text)));
  if (a.kind === 'code' && !/^(?:`{3,}|~{3,})/.test(original[0]!.text.trimStart())) margin -= 4;
  return margin > oldColumn ? moveFrom(margin) : null;
}

/** Insert external Markdown inside or beside a list item using the same parent as an internal move. */
export function insertMarkdownInItem(
  doc: string,
  target: MarkdownBlock,
  text: string,
  side: Side = 'inside',
) {
  if (!text.trim()) return null;
  const ix = indexed(doc),
    anchor = resolve(ix, target);
  if (!anchor || !item(anchor)) return null;
  const parent = side === 'inside' ? anchor : anchor.parent;
  const at = side === 'inside' ? insideAt(anchor) : side === 'before' ? anchor.first : anchor.end;
  const lines = linesOf(text).map((l, i) => ({
    ...l,
    id: -i - 1,
    text: reindent(l.text, 0, parent?.contentColumn ?? 0),
  }));
  return spliceBlocks(doc, ix, null, at, parent, lines);
}

/** Fill one editor line with external Markdown. Seams are checked with the same parser as moves. */
export function insertMarkdownInBlank(doc: string, target: MarkdownBlock, text: string) {
  if (!text.trim()) return null;
  const ix = indexed(doc),
    slot = resolve(ix, target);
  if (!slot || slot.kind !== 'blank' || listSeparator(ix, slot.first)) return null;
  const lines = linesOf(text).map((l, i) => ({
    ...l,
    id: -i - 1,
    text: reindent(l.text, 0, slot.parent?.contentColumn ?? 0),
  }));
  return spliceBlocks(doc, ix, null, slot.first, slot.parent, lines, true);
}

/** Cut a single unit for another page. Keep the source's line endings and
 * verify the neighbours, including any bound list or explicit block id. */
export function takeMarkdownBlock(text: string, block: MarkdownBlock) {
  const ix = indexed(text),
    unit = resolve(ix, block);
  if (!unit || block.separator || (unit.kind === 'blank' && listSeparator(ix, unit.first))) return null;
  const { first, end } = unit;
  const lines = ix.lines.slice(first, end);
  const column = unit.parent ? (item(unit) ? unit.markerColumn : unit.parent.contentColumn) : 0;
  const content = lines.map((l) => reindent(l.text, column, 0)).join('\n');
  const extracted = indexLines(linesOf(content), '\n', false);
  if (!sameTopology(ix, extracted, first, end)) return null;
  const before = ix.lines.slice(0, first),
    after = ix.lines.slice(end);
  // Do not strand a paragraph separator at the beginning of the note, or
  // double the separator between neighbours. Preserve extra user blank lines.
  if (
    unit.kind !== 'blank' &&
    !unit.parent &&
    (first === ix.bodyStart || before.at(-1)?.text === '') &&
    after[0]?.text === '' &&
    after[0].eol &&
    !listSeparator(ix, end)
  )
    after.shift();
  // The closing newline of YAML belongs to the header, even when the last block leaves.
  if (!after.length && before.length > ix.bodyStart && !lines.at(-1)?.eol) {
    before[before.length - 1] = { ...before.at(-1)!, eol: '' };
  }
  const gap = { text: '', eol: ix.defaultEol, id: -1 };
  for (const middle of [[], [gap]]) {
    const out = [...before, ...middle, ...after];
    if (!validate(ix, indexLines(out, ix.defaultEol), null, null)) continue;
    const remaining = out.map((l) => l.text + l.eol).join('');
    if (remaining !== text) return { remaining, content };
  }
  return null;
}

/** No implicit continuation of a paragraph, fence, quote or list at the destination. */
export function appendMarkdownBlock(text: string, content: string, kind: MarkdownBlock['kind']) {
  const ix = indexed(text),
    eol = ix.defaultEol;
  if (kind === 'blank') {
    const next = text + eol;
    return markdownBlockAt(next, next.length)?.kind === 'blank' ? next : null;
  }
  const extracted = indexLines(linesOf(content), '\n', false);
  if (extracted.units[0]?.kind !== kind) return null;
  const suffix = content.replaceAll('\n', eol);
  const prefix = text && !text.endsWith('\n') ? text + eol : text;
  const gap =
    prefix && ix.lines.slice(ix.bodyStart).some((l) => l.text.trim()) && !prefix.endsWith(eol + eol)
      ? eol
      : '';
  // Compact cards normally sit on consecutive lines. Keep a separator only
  // when otherwise absorbed into a list, paragraph or another block.
  const gaps = gap && kind === 'embed' ? ['', gap] : [gap];
  for (const separator of gaps) {
    const result = prefix + separator + suffix + eol;
    const next = indexed(result);
    const start = lineAt(next, prefix.length + separator.length);
    if (
      sameTopology(ix, next, 0, ix.lines.length) &&
      sameTopology(next, extracted, start, start + extracted.lines.length) &&
      !next.units[start]?.parent
    )
      return result;
  }
  return null;
}
