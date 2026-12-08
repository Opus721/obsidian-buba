//                                                                                                                
// row. The device applies an answer's operations a row at a time and writes each row's note once (`apply.ts`), so a
// row whose operations came in two answers is written twice. A week of agents' work changes rows in turn — 5 000 operations over
// 1 000 rows ran to five writes of a note per row, answer after answer. Lent by row, a row's operations go in one
// answer, and a note is written once for all of them.
//
// - Rows go in the order of their oldest operation waiting; a row's operations in theirs.
// - A row that names a row made by an operation waiting — a link to it in a value, a list's items, a new row's values
//   — goes after that row: a link is applied only to a row the device has (`apply.ts` checks the value), so the row it
//   leads to must come in the same answer or one before. A loop of such rows (each made here and naming the other)
//   keeps the order of their oldest operations.
// Pure: no I/O.

/** What the order reads of an operation: its row and its steps. */
export interface LentOp {
  base: string;
  row: string;
  do: readonly unknown[];
}

/** The ids a step names as links: `[[id|Title]]` or `[[id]]`, in any value of it. */
const LINK = /\[\[([^|\]\\"]+)/g;

const keyOf = (op: LentOp) => `${op.base}\u0000${op.row}`;

/** The operations by row, rows in the order above; each row's operations in their own order. */
export function byRows<T extends LentOp>(ops: readonly T[]): T[][] {
  const rows = new Map<string, T[]>();
  for (const op of ops) {
    const key = keyOf(op);
    const own = rows.get(key);
    if (own) own.push(op);
    else rows.set(key, [op]);
  }
  // Rows an operation waiting makes, by id: the ones a link may lead to here.
  const made = new Map<string, string[]>();
  for (const op of ops)
    if (op.do.some((s) => (s as { k?: unknown }).k === 'new')) {
      const keys = made.get(op.row) ?? [];
      if (!keys.includes(keyOf(op))) keys.push(keyOf(op));
      made.set(op.row, keys);
    }
  const after = (list: readonly T[]): string[] => {
    if (!made.size) return [];
    const out: string[] = [];
    for (const op of list)
      for (const m of JSON.stringify(op.do).matchAll(LINK))
        for (const key of made.get(m[1]!) ?? []) if (!out.includes(key)) out.push(key);
    return out;
  };
  const out: T[][] = [];
  const done = new Set<string>();
  const on = new Set<string>();
  const visit = (key: string) => {
    if (done.has(key) || on.has(key)) return;
    on.add(key);
    for (const first of after(rows.get(key)!)) if (first !== key) visit(first);
    on.delete(key);
    done.add(key);
    out.push(rows.get(key)!);
  };
  for (const key of rows.keys()) visit(key);
  return out;
}
