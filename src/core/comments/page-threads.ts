//                                                                                                                  
// gathers dozens of threads, and drawing them all held the page's first frames for seconds on a phone. No `obsidian`.

/** Page threads drawn at once; the earlier ones wait for «Show N more». */
export const PAGE_THREADS = 10;

/**
 * The open page threads to draw: all of them when `all` (or when they are few), else the `limit` written in last —
 * the field under them answers the latest (`pageThreadFor`) — in the order they came; `hidden` — how many wait.
 */
export function pageThreadsShown<T extends { last: number }>(
  open: readonly T[],
  all: boolean,
  limit: number = PAGE_THREADS,
): { shown: T[]; hidden: number } {
  if (all || open.length <= limit) return { shown: [...open], hidden: 0 };
  const latest = new Set([...open].sort((a, b) => b.last - a.last).slice(0, limit));
  return { shown: open.filter((th) => latest.has(th)), hidden: open.length - limit };
}
