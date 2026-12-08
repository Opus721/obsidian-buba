// When Obsidian's link resolver counts as stopped (review 5, N1; review 6, M1; review 5B): files wait in its
// queue, its loop says it runs, and no file was resolved for a while. Core rule, no `obsidian` import; the watch
// that reads the queue and starts the resolver again is src/platform/bases/environment.ts.

/** What the watch remembers between its checks. */
export interface ResolverWatch {
  /** When a file was last resolved, or the resolver last had nothing to do. */
  moved: number;
  /** When the watch last looked. */
  tick: number;
}

/**
 * One check of the watch, every `checkMs`: `true` — the resolver has stood still for `stallMs` with files
 * waiting. A check that comes much later than due means the timers were paused — the computer slept, the app
 * was in the background, the window was frozen — and not one file could be resolved meanwhile: that time does
 * not count (review 5B: no restart right after waking up).
 */
export function resolverStalled(
  w: ResolverWatch,
  now: number,
  busy: { running: boolean; waiting: number },
  stallMs: number,
  checkMs: number,
): boolean {
  const paused = now - w.tick > checkMs * PAUSE_CHECKS;
  w.tick = now;
  if (paused || !busy.running || !busy.waiting) w.moved = now;
  if (now - w.moved < stallMs) return false;
  w.moved = now;
  return true;
}

/** A check this many periods late means the timers were paused. */
const PAUSE_CHECKS = 3;
