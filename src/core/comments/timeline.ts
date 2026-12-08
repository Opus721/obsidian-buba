//                                                                                                                 
// history — by time, a long run of pieces with no comment between them folded. No `obsidian` import.

/** A piece of the discussion: a comment thread or a history line, by time. */
export type Piece<C, H> = { kind: 'comment'; at: number; item: C } | { kind: 'history'; at: number; item: H };

/** What the discussion draws: a piece, or a fold of `count` history lines with the pieces it hides. */
export type Drawn<C, H> = Piece<C, H> | { kind: 'fold'; count: number; hidden: Piece<C, H>[] };

/* 
                                                                                                                  
                                                                                                                      
                    
 */
export function discussionLine<C, H>(
  comments: readonly { at: number; item: C }[],
  history: readonly { at: number; item: H }[],
  keep = 2,
  open: ReadonlySet<number> = new Set(),
): Drawn<C, H>[] {
  const all: Piece<C, H>[] = [
    ...comments.map((c) => ({ kind: 'comment' as const, at: c.at, item: c.item })),
    ...history.map((h) => ({ kind: 'history' as const, at: h.at, item: h.item })),
  ];
  // Stable by time: a comment and a change of the same moment keep the order they came in.
  all.sort((a, b) => a.at - b.at);
  const out: Drawn<C, H>[] = [];
  let run: Piece<C, H>[] = [];
  const flush = () => {
    if (run.length > keep + 1 && !open.has(run[0]!.at)) {
      out.push({ kind: 'fold', count: run.length - keep, hidden: run.slice(0, run.length - keep) });
      out.push(...run.slice(run.length - keep));
    } else out.push(...run);
    run = [];
  };
  for (const p of all) {
    if (p.kind === 'history') run.push(p);
    else {
      flush();
      out.push(p);
    }
  }
  flush();
  return out;
}
