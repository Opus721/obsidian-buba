//                                                                                                            
// the text below the properties, everything else owns the properties (Buba's cells, Obsidian's Properties and
// Bases, agents, Sync). The editor never writes properties: a save keeps the properties the file has now and
// replaces only the text; a property change from outside reaches the editor as its properties block alone,
// without touching the text or the cursor. A text changed outside while something typed waits to be saved is
//                                                                           
import { t } from '../i18n/dict/bases.ts';
import { formatDateTime } from '../inspector/date.ts';

/** The note split at the end of its properties block: `front` is the block with its closing line, or ''. */
export function splitNote(text: string): { front: string; body: string } {
  // Obsidian's rule: "---" on the first line, closed by the next "---" line (an empty block is allowed).
  const m = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  return m ? { front: m[0], body: text.slice(m[0].length) } : { front: '', body: text };
}

/** What the editor's save writes: the properties of the file as it is now, the text of the editor. */
export function withBody(current: string, editorText: string): string {
  return joinNote(splitNote(current).front, splitNote(editorText).body);
}

/** A note may end on the closing YAML delimiter. Its first body text needs a separate line. */
function frontForBody(front: string, needsLine: boolean): string {
  if (front && needsLine && !front.endsWith('\n')) return front + (front.includes('\r\n') ? '\r\n' : '\n');
  return front;
}

export function joinNote(front: string, body: string): string {
  return frontForBody(front, body.length > 0) + body;
}

/** One replacement in the editor's text: offsets in the editor's text as it is now. */
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

/** Line ends as the editor holds them: CodeMirror keeps `\n` only, a file may have `\r\n`. */
const lf = (text: string): string => text.replace(/\r\n/g, '\n');

/** The title line of the block that keeps the other version: the words and the local time of the merge. */
export function otherVersionTitle(at: number, language?: string): string {
  return t('otherVersion', { when: formatDateTime(at, language) });
}

/* 
                                                                                                              
                                                                                                                  
                                                                                     
                                                                                          
                                                                                                         
                                                                                                              
                                                                                                              
                                                                                                                
                                                                                       
                                                                                                          
                                                                         
 */
export function outsideEdits(
  editor: string,
  base: string,
  file: string,
  title: () => string = () => otherVersionTitle(Date.now()),
): { edits: TextEdit[]; synced: boolean; merged?: true; both?: number } {
  const ours = splitNote(lf(editor));
  const theirs = splitNote(lf(file));
  const previous = splitNote(lf(base));
  const was = previous.body;
  const openedBody = !!previous.front && !previous.front.endsWith('\n') && ours.front.endsWith('\n');
  const typed = ours.body !== was;
  const edits: TextEdit[] = [];
  const at = ours.front.length;
  let merge: LineMerge | null = null;
  if (!typed && ours.body !== theirs.body) {
    const a = ours.body;
    const b = theirs.body;
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (
      tail < a.length - head &&
      tail < b.length - head &&
      a[a.length - 1 - tail] === b[b.length - 1 - tail]
    )
      tail++;
    edits.push({ from: at + head, to: at + a.length - tail, insert: b.slice(head, b.length - tail) });
  } else if (typed && theirs.body !== was && theirs.body !== ours.body) {
    merge = mergeLines(was, ours.body, theirs.body, title);
    edits.push(...lineEdits(ours.body, merge.steps, at));
  }
  const front = frontForBody(theirs.front, openedBody || (typed ? ours.body : theirs.body).length > 0);
  if (ours.front !== front) edits.push({ from: 0, to: ours.front.length, insert: front });
  const synced =
    front === theirs.front && (!typed || ours.body === theirs.body || merge?.text === theirs.body);
  return merge ? { edits, synced, merged: true, both: merge.both } : { edits, synced };
}

/* 
                                                                                                                
                                                                                                                 
                                                                                                                 
                                                                                                          
 */
export function savedNote(
  current: string,
  editorText: string,
  base: string,
  title: () => string = () => otherVersionTitle(Date.now()),
): { text: string; merged: boolean; both: number } {
  const editor = splitNote(editorText);
  // Preserve a deliberately opened first line, even if the native autosave runs before the first character.
  if (!editor.body && editor.front.endsWith('\n') && current === splitNote(current).front)
    current = frontForBody(current, true);
  return savedBody(current, editor.body, base, title);
}

/**
 * `savedNote` for an editor that holds the text alone, without the properties (the plain text box of a page): its
 * text is the body as it is — a `---` block at its start is the text's own, never taken for properties and dropped.
 */
export function savedBody(
  current: string,
  body: string,
  base: string,
  title: () => string = () => otherVersionTitle(Date.now()),
): { text: string; merged: boolean; both: number } {
  const was = lf(splitNote(base).body);
  const now = lf(splitNote(current).body);
  const front = splitNote(current).front;
  if (now === was) return { text: joinNote(front, body), merged: false, both: 0 };
  const merge = mergeLines(was, lf(body), now, title);
  return { text: joinNote(front, merge.text), merged: true, both: merge.both };
}

//                                                    

/** A replacement of lines `[from, to)` of our text by `lines`. */
export interface LineStep {
  from: number;
  to: number;
  lines: string[];
}

export interface LineMerge {
  /** Both texts merged. */
  text: string;
  /** Places where the same lines were changed differently: ours stayed, theirs went right below in a block. */
  both: number;
  /** The replacements that turn our text into the merged one, in our line numbers, from the start. */
  steps: LineStep[];
  /*                                   */
  compared: number;
  /** The budget ran out or a side was too long: a differing middle was taken as one piece. */
  coarse: boolean;
}

/*                                                                                                              */
export const MERGE_BUDGET = 500_000;
/** A side longer than this is compared by its common start and end only. */
export const MERGE_MAX_LINES = 20_000;

/** One side's change of the base: base lines `[s, e)` became the side's lines `[ss, se)`. */
interface Hunk {
  s: number;
  e: number;
  ss: number;
  se: number;
  side: 0 | 1;
}

interface Spend {
  used: number;
  limit: number;
  coarse: boolean;
}

/* 
                                                                                                              
                                                                                                                 
                                                                                                                  
                                                                                                                     
                                                                                                                   
                                                                                                                 
 */
export function mergeLines(
  base: string,
  ours: string,
  theirs: string,
  title: () => string = () => otherVersionTitle(Date.now()),
  budget = MERGE_BUDGET,
): LineMerge {
  const b = base.split('\n');
  const o = ours.split('\n');
  const th = theirs.split('\n');
  const ids = new Map<string, number>();
  const id = (line: string): number => {
    let n = ids.get(line);
    if (n === undefined) ids.set(line, (n = ids.size));
    return n;
  };
  const bi = b.map(id);
  const spend: Spend = { used: 0, limit: budget, coarse: false };
  const hunks = [...changes(bi, o.map(id), 0, spend), ...changes(bi, th.map(id), 1, spend)].sort(
    (x, y) => x.s - y.s || x.e - y.e || x.side - y.side,
  );
  const sides = [o, th];
  const out: string[] = [];
  const steps: LineStep[] = [];
  let both = 0;
  let pos = 0;
  let at = 0;
  let header: string | null = null;
  for (let i = 0; i < hunks.length;) {
    // A group: hunks of the two sides that touch the same base lines or add at the same place — or that only meet,
    // lines added by one side right where the other's change starts or ends (`meet`).
    const group = [hunks[i++]!];
    while (
      i < hunks.length &&
      group.some((h) => h.side !== hunks[i]!.side && (clash(h, hunks[i]!) || meet(h, hunks[i]!)))
    )
      group.push(hunks[i++]!);
    const strict = group.some((h, j) => group.some((g, k) => k > j && g.side !== h.side && clash(h, g)));
    const gs = Math.min(...group.map((h) => h.s));
    const ge = Math.max(...group.map((h) => h.e));
    for (; pos < gs; pos++, at++) out.push(b[pos]!);
    const region = (side: 0 | 1): string[] => {
      const lines: string[] = [];
      let p = gs;
      for (const h of group)
        if (h.side === side) {
          lines.push(...b.slice(p, h.s), ...sides[side]!.slice(h.ss, h.se));
          p = h.e;
        }
      return lines.concat(b.slice(p, ge));
    };
    const mine = region(0);
    const other = region(1);
    let lines: string[];
    if (!group.some((h) => h.side === 1) || same(mine, other)) lines = mine;
    else if (!group.some((h) => h.side === 0)) lines = other;
    else if (!strict) {
      // Changes that only meet: both, one after the other; lines the two have alike where they meet stay once —
      // one side already had the other's added lines (two editors of one note, two devices that added the same).
      lines = [];
      let p = gs;
      let last: string[] = [];
      for (const h of group) {
        if (h.s > p) {
          lines.push(...b.slice(p, h.s));
          last = [];
        }
        const put = sides[h.side]!.slice(h.ss, h.se);
        const fresh = put.slice(overlap(last, put));
        lines.push(...fresh);
        if (put.length) last = put;
        p = Math.max(p, h.e);
      }
      lines.push(...b.slice(p, ge));
    } else if (!mine.length) lines = other;
    else if (!other.length) lines = mine;
    else if (holds(other, mine) || (worded(mine) && holds(th, mine.map(quote)))) lines = other;
    else if (holds(mine, other) || (worded(other) && holds(o, other.map(quote)))) lines = mine;
    else if (gs === ge) lines = [...mine, ...other.slice(overlap(mine, other))];
    else {
      // The same lines changed differently: ours in place, theirs right below — only the lines that differ.
      let head = 0;
      while (head < mine.length && head < other.length && mine[head] === other[head]) head++;
      let tail = 0;
      while (
        tail < mine.length - head &&
        tail < other.length - head &&
        mine[mine.length - 1 - tail] === other[other.length - 1 - tail]
      )
        tail++;
      header ??= `> [!warning] ${title()}`;
      lines = [
        ...mine.slice(0, mine.length - tail),
        '',
        header,
        ...other.slice(head, other.length - tail).map(quote),
        '',
        ...mine.slice(mine.length - tail),
      ];
      both++;
    }
    out.push(...lines);
    // The step touches only the lines that differ from ours: a cursor on a line of ours keeps its place.
    let head = 0;
    while (head < mine.length && head < lines.length && mine[head] === lines[head]) head++;
    let tail = 0;
    while (
      tail < mine.length - head &&
      tail < lines.length - head &&
      mine[mine.length - 1 - tail] === lines[lines.length - 1 - tail]
    )
      tail++;
    if (head < mine.length - tail || head < lines.length - tail)
      steps.push({
        from: at + head,
        to: at + mine.length - tail,
        lines: lines.slice(head, lines.length - tail),
      });
    at += mine.length;
    pos = ge;
  }
  for (; pos < b.length; pos++) out.push(b[pos]!);
  return { text: out.join('\n'), both, steps, compared: spend.used, coarse: spend.coarse };
}

/** Whether lines added by one side sit right where the other side's change of base lines starts or ends. */
function meet(x: Hunk, y: Hunk): boolean {
  if (x.s === x.e && y.s < y.e) return x.s === y.s || x.s === y.e;
  if (y.s === y.e && x.s < x.e) return y.s === x.s || y.s === x.e;
  return false;
}

/** How many lines at the end of `x` are the lines at the start of `y`. */
function overlap(x: string[], y: string[]): number {
  for (let k = Math.min(x.length, y.length); k > 0; k--) {
    let all = true;
    for (let j = 0; j < k && all; j++) all = x[x.length - k + j] === y[j];
    if (all) return k;
  }
  return 0;
}

/** Whether two changes of different sides touch the same base lines or add at the same place. */
function clash(x: Hunk, y: Hunk): boolean {
  if (x.s === x.e && y.s === y.e) return x.s === y.s;
  if (x.s === x.e) return y.s < x.s && x.s < y.e;
  if (y.s === y.e) return x.s < y.s && y.s < x.e;
  return x.s < y.e && y.s < x.e;
}

const same = (x: string[], y: string[]): boolean => x.length === y.length && x.every((l, i) => l === y[i]);

/** A line of the other version in the block: `> ` before it, an empty one is `>`. */
const quote = (line: string): string => (line === '' ? '>' : `> ${line}`);

/** Lines with words: a run of empty lines is found anywhere and proves nothing. */
const worded = (lines: string[]): boolean => lines.some((l) => l.trim() !== '');

/** Whether `hay` has the lines of `needle` in a row. */
function holds(hay: string[], needle: string[]): boolean {
  if (!needle.length) return true;
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/** The changes of one side against the base: its common start and end cut off, the middle by Myers' diff. */
function changes(a: number[], c: number[], side: 0 | 1, spend: Spend): Hunk[] {
  let head = 0;
  while (head < a.length && head < c.length && (spend.used++, a[head] === c[head])) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < c.length - head &&
    (spend.used++, a[a.length - 1 - tail] === c[c.length - 1 - tail])
  )
    tail++;
  const ae = a.length - tail;
  const ce = c.length - tail;
  if (head === ae && head === ce) return [];
  const whole: Hunk[] = [{ s: head, e: ae, ss: head, se: ce, side }];
  if (head === ae || head === ce) return whole;
  if (a.length > MERGE_MAX_LINES || c.length > MERGE_MAX_LINES) {
    spend.coarse = true;
    return whole;
  }
  const pairs = myers(a, head, ae, c, head, ce, spend);
  if (!pairs) {
    spend.coarse = true;
    return whole;
  }
  const out: Hunk[] = [];
  let pa = head;
  let pc = head;
  for (const [x, y] of pairs) {
    if (x > pa || y > pc) out.push({ s: pa, e: x, ss: pc, se: y, side });
    pa = x + 1;
    pc = y + 1;
  }
  if (pa < ae || pc < ce) out.push({ s: pa, e: ae, ss: pc, se: ce, side });
  return out;
}

/**
 * Myers' O(ND) diff of `a[a0, a1)` and `c[c0, c1)`: the matched pairs of line numbers, in order; `null` when the
 * comparisons of `spend` ran out first. Each diagonal visited counts as one comparison, each line matched as one
 * more. Every point kept is on the grid: a move off its edge is never taken, so the end is met exactly.
 */
function myers(
  a: number[],
  a0: number,
  a1: number,
  c: number[],
  c0: number,
  c1: number,
  spend: Spend,
): [number, number][] | null {
  const n = a1 - a0;
  const m = c1 - c0;
  const max = n + m;
  const off = max + 1;
  /** The furthest `x` reached on each diagonal `k = x - y` (at `off + k`); -1: not reached. */
  const v = new Int32Array(2 * max + 3).fill(-1);
  /** `v` before each round `d`, on the diagonals `-d - 1 … d + 1`. */
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = 0;
      if (d > 0) {
        const step = from(d, k, n, m, (j) => v[off + j]!);
        if (step === null) {
          v[off + k] = -1;
          continue;
        }
        x = step[1];
      }
      let y = x - k;
      spend.used++;
      while (x < n && y < m && a[a0 + x] === c[c0 + y]) {
        x++;
        y++;
        spend.used++;
      }
      v[off + k] = x;
      if (x === n && y === m) return path(trace, d, n, m, a0, c0);
    }
    if (spend.used > spend.limit) return null;
  }
  return null;
}

/**
 * Where round `d` comes to diagonal `k` from: `[the diagonal before, x after the move]` — down from `k + 1` (a line
 * of the side added) or right from `k - 1` (a line of the base removed), whichever reaches further and stays on the
 * grid; `null` when neither does. `at(j)` is the furthest `x` of diagonal `j` after round `d - 1`.
 */
function from(
  d: number,
  k: number,
  n: number,
  m: number,
  at: (j: number) => number,
): [number, number] | null {
  const down = k + 1 <= d - 1 ? at(k + 1) : -1;
  const right = k - 1 >= 1 - d ? at(k - 1) : -1;
  const dx = down >= 0 && down - k <= m ? down : -1;
  const rx = right >= 0 && right + 1 <= n ? right + 1 : -1;
  if (dx < 0 && rx < 0) return null;
  return dx >= rx ? [k + 1, dx] : [k - 1, rx];
}

/** The matched pairs of the shortest path found in `d` rounds, walked back from the end. */
function path(
  trace: Int32Array[],
  d: number,
  n: number,
  m: number,
  a0: number,
  c0: number,
): [number, number][] {
  const pairs: [number, number][] = [];
  let x = n;
  let y = m;
  for (; d > 0; d--) {
    const v = trace[d]!;
    const k = x - y;
    const [prev] = from(d, k, n, m, (j) => v[j + d + 1]!)!;
    const px = v[prev + d + 1]!;
    const py = px - prev;
    // The snake back to the point right after the move.
    const sx = prev === k + 1 ? px : px + 1;
    while (x > sx) pairs.push([a0 + --x, c0 + --y]);
    x = px;
    y = py;
  }
  while (x > 0) pairs.push([a0 + --x, c0 + --y]);
  return pairs.reverse();
}

/**
 * The steps of a merge as edits of our text: `text` is our text, `at` where it starts in the editor. Each edit
 * covers only the lines its step replaces; they go from the end to the start.
 */
export function lineEdits(text: string, steps: LineStep[], at = 0): TextEdit[] {
  const lines = text.split('\n');
  const starts: number[] = [];
  for (let i = 0, p = 0; i < lines.length; p += lines[i]!.length + 1, i++) starts.push(p);
  const end = (i: number): number => starts[i]! + lines[i]!.length;
  const edits: TextEdit[] = [];
  // Steps that touch are one edit: a removal and an addition at its end must not leave a line break between.
  const joined: LineStep[] = [];
  for (const step of steps) {
    const last = joined[joined.length - 1];
    if (last && last.to === step.from)
      joined[joined.length - 1] = { ...last, to: step.to, lines: [...last.lines, ...step.lines] };
    else joined.push(step);
  }
  for (const { from, to, lines: put } of joined) {
    let edit: TextEdit;
    if (to > from && put.length) edit = { from: starts[from]!, to: end(to - 1), insert: put.join('\n') };
    else if (put.length)
      edit =
        from < lines.length
          ? { from: starts[from]!, to: starts[from]!, insert: `${put.join('\n')}\n` }
          : { from: text.length, to: text.length, insert: `\n${put.join('\n')}` };
    else if (to < lines.length) edit = { from: starts[from]!, to: starts[to]!, insert: '' };
    else if (from > 0) edit = { from: starts[from]! - 1, to: text.length, insert: '' };
    else edit = { from: 0, to: text.length, insert: '' };
    edits.push({ from: at + edit.from, to: at + edit.to, insert: edit.insert });
  }
  return edits.reverse();
}
