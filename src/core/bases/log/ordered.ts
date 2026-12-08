//                                                                                                                      
//                                                                                                                      
//                                                                                                                      
//                                                                                                                
import { compareLines, type OrderedLine } from './fold.ts';
import { logLineText, type LogLine } from './line.ts';
import { isNumberLine } from './numbers.ts';

/** Merges two sorted lists into a new one. */
function merge(a: readonly OrderedLine[], b: readonly OrderedLine[]): OrderedLine[] {
  const out: OrderedLine[] = new Array<OrderedLine>(a.length + b.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < a.length && j < b.length) out[k++] = compareLines(a[i]!, b[j]!) <= 0 ? a[i++]! : b[j++]!;
  while (i < a.length) out[k++] = a[i++]!;
  while (j < b.length) out[k++] = b[j++]!;
  return out;
}

/** Adds sorted `more` to sorted `list`: appended when they all come after it, else merged. */
function addSorted(list: OrderedLine[], more: readonly OrderedLine[]): OrderedLine[] {
  if (!more.length) return list;
  const last = list[list.length - 1];
  if (!last || compareLines(last, more[0]!) < 0) {
    for (const l of more) list.push(l);
    return list;
  }
  return merge(list, more);
}

const rowOf = (line: LogLine): string | null =>
  'row' in line && typeof line.row === 'string' ? line.row : null;

export class LogLines {
  #all: OrderedLine[] = [];
  readonly #texts = new Set<string>();
  readonly #rows = new Map<string, OrderedLine[]>();
  #numbers: OrderedLine[] = [];

  /** Adds lines, each once; returns the lines that were new, in order. */
  add(lines: readonly LogLine[]): OrderedLine[] {
    const fresh: OrderedLine[] = [];
    for (const line of lines) {
      const text = logLineText(line);
      if (this.#texts.has(text)) continue;
      this.#texts.add(text);
      fresh.push({ line, text });
    }
    if (!fresh.length) return fresh;
    fresh.sort(compareLines);
    this.#all = addSorted(this.#all, fresh);
    const byRow = new Map<string, OrderedLine[]>();
    const numbers: OrderedLine[] = [];
    for (const l of fresh) {
      if (isNumberLine(l.line)) numbers.push(l);
      const row = rowOf(l.line);
      if (!row) continue;
      let list = byRow.get(row);
      if (!list) byRow.set(row, (list = []));
      list.push(l);
    }
    for (const [row, more] of byRow) this.#rows.set(row, addSorted(this.#rows.get(row) ?? [], more));
    this.#numbers = addSorted(this.#numbers, numbers);
    return fresh;
  }

  has(line: LogLine): boolean {
    return this.#texts.has(logLineText(line));
  }

  /** Every line in order. Shared: the caller does not change it. */
  all(): readonly OrderedLine[] {
    return this.#all;
  }

  /** The lines about one row, in order. */
  row(rowId: string): readonly OrderedLine[] {
    return this.#rows.get(rowId) ?? [];
  }

  /** The lines of the numbers (`num.*`, `svc.*`: `isNumberLine`), in order. */
  numbers(): readonly OrderedLine[] {
    return this.#numbers;
  }

  get size(): number {
    return this.#all.length;
  }

  clear(): void {
    this.#all = [];
    this.#texts.clear();
    this.#rows.clear();
    this.#numbers = [];
  }
}

/** `base` and the held lines (`extra`, not yet on disk) as one ordered list; `base` itself when nothing is held. */
export function withHeld(
  base: readonly OrderedLine[],
  extra: readonly LogLine[],
  has: (l: LogLine) => boolean,
) {
  const more = extra
    .filter((line) => !has(line))
    .map((line) => ({ line, text: logLineText(line) }))
    .sort(compareLines);
  if (!more.length) return base;
  const last = base[base.length - 1];
  if (!last || compareLines(last, more[0]!) < 0) return [...base, ...more];
  return merge(base, more);
}
