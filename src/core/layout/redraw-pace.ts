//                                                                                                                
// the grid, the tree and the base view. A view asks for a redraw on every change it hears of; the pace decides when
// the redraw runs:
// - a single change is drawn at once (the next frame), but never sooner than twice the last draw after it, and
//   never sooner than `MIN_GAP_MS` — a view that takes 40 ms to draw is not drawn 25 times a second;
// - a burst (`BURST_ASKS` changes within `BURST_MS`, each of which would start a draw of its own: a sync, an import,
//   300 files deleted) is drawn once, when it has been quiet for `BURST_QUIET_MS`, and at the latest `BURST_MAX_MS`
//   after it began, so a long burst still shows progress; changes that find a draw waiting join it and do not count;
// - a view that is not on screen (a background tab, a closed drawer) does not draw at all: it remembers that it is
//   behind and draws once when it is shown (`shown`).
// The rule is the base view's `#rerender` (src/platform/bases/ui/view.ts), taken out so all views share it.

export const MIN_GAP_MS = 50;
export const BURST_ASKS = 12;
export const BURST_MS = 400;
export const BURST_QUIET_MS = 400;
export const BURST_MAX_MS = 3_000;
/** A wait shorter than this is the next frame: the frame is the soonest a draw is seen anyway. */
const FRAME_MS = 16;

/** Time and timers of the window; tests pass a fake clock. `later(run, 0)` may run in the next frame. */
export interface PaceClock {
  now(): number;
  later(run: () => void, ms: number): number;
  cancel(handle: number): void;
}

export interface PaceOptions {
  /** Draws the view; the pace times it. */
  draw: () => void;
  /** Whether the view is on screen now; without it the view counts as shown. */
  visible?: () => boolean;
  /** A longer least gap for now (a running batch of moves): `0` — none. */
  floor?: () => number;
  /**
   * The least gap between draws, `MIN_GAP_MS` by default. A view that drew once per frame before (the grid, the
   * tree) passes `0`: then only twice its last draw holds it back, and a wait shorter than a frame is the frame.
   */
  minGap?: number;
  clock: PaceClock;
}

export class RedrawPace {
  readonly #options: PaceOptions;
  /** A draw is owed: asked for and not yet drawn (also while the view is hidden). */
  #owed = false;
  #timer = 0;
  /** The waiting draw is the next frame's, not a timer's. */
  #frame = false;
  #drawnAt = Number.NEGATIVE_INFINITY;
  #gap: number;
  /**
   * Asks that started a draw in the current `BURST_MS` window, when the window began, and when the running burst
   * began (0 — none).
   */
  #asks = 0;
  #askedFrom = Number.NEGATIVE_INFINITY;
  #burstFrom = 0;
  #stopped = false;

  constructor(options: PaceOptions) {
    this.#options = options;
    this.#gap = this.#least();
  }

  /** Something the view shows changed: a redraw at the pace. */
  ask(): void {
    if (this.#stopped) return;
    this.#owed = true;
    if (!this.#visible()) {
      // Behind the screen nothing is timed: `shown` draws once.
      this.#clear();
      return;
    }
    const now = this.#options.clock.now();
    // In a burst every change puts the draw off until it is quiet, up to the burst's limit.
    if (this.#burstFrom) {
      this.#clear();
      this.#set(this.#quiet(now));
      return;
    }
    // A change that finds the next frame's draw waiting joins it, and is no sign of a burst: a loop of changes in
    // one task is one draw anyway.
    if (this.#timer && this.#frame) return;
    if (now - this.#askedFrom > BURST_MS) {
      this.#askedFrom = now;
      this.#asks = 0;
    }
    this.#asks++;
    if (this.#asks >= BURST_ASKS) {
      this.#burstFrom = now;
      this.#clear();
      this.#set(this.#quiet(now));
      return;
    }
    if (this.#timer) return;
    const gap = Math.max(this.#gap, this.#options.floor?.() ?? 0);
    const wait = this.#drawnAt + gap - now;
    this.#set(wait < FRAME_MS ? 0 : wait);
  }

  /** The wait in a burst: until `BURST_QUIET_MS` of quiet, at most `BURST_MAX_MS` after it began. */
  #quiet(now: number): number {
    return Math.min(BURST_QUIET_MS, Math.max(0, this.#burstFrom + BURST_MAX_MS - now));
  }

  /** The view came on screen (a tab chosen, a drawer opened, a width again): a draw it owes runs now, once. */
  shown(): void {
    if (this.#stopped || !this.#owed || this.#timer || !this.#visible()) return;
    this.#set(0);
  }

  /** A draw waits for the next frame (not a longer timer): what the view would do in that frame, the draw does. */
  drawsNextFrame(): boolean {
    return this.#timer !== 0 && this.#frame;
  }

  /** A draw is owed and not done yet. */
  owed(): boolean {
    return this.#owed;
  }

  /**
   * The view drew on its own (a place opened, a filter set — the person's step, not a change of data): what was owed
   * is drawn and a waiting timer is dropped. The gap stays as the pace's own draws set it: a change right after the
   * person's step is drawn in the next frame.
   */
  drawn(): void {
    this.#clear();
    this.#owed = false;
    this.#burstFrom = 0;
  }

  /**
   * The floor that timed a waiting draw is gone (Obsidian's indexing is over): the draw is timed again by the gap
   * alone. A burst keeps waiting for its quiet.
   */
  retime(): void {
    if (!this.#timer || this.#burstFrom) return;
    this.#clear();
    const wait = this.#drawnAt + this.#gap - this.#options.clock.now();
    this.#set(wait < FRAME_MS ? 0 : wait);
  }

  /** Runs a waiting draw now, if one waits (a batch of moves ended). */
  flush(): void {
    if (!this.#timer) return;
    this.#clear();
    this.#run();
  }

  /** The view closed: nothing more is drawn. */
  stop(): void {
    this.#stopped = true;
    this.#clear();
    this.#owed = false;
  }

  #visible(): boolean {
    return this.#options.visible?.() ?? true;
  }

  #set(ms: number): void {
    this.#frame = ms <= 0;
    this.#timer = this.#options.clock.later(() => {
      this.#timer = 0;
      this.#run();
    }, ms);
  }

  #clear(): void {
    if (this.#timer) this.#options.clock.cancel(this.#timer);
    this.#timer = 0;
  }

  #run(): void {
    if (this.#stopped || !this.#owed) return;
    // Hidden since the ask: it waits for `shown`.
    if (!this.#visible()) return;
    const { clock, draw } = this.#options;
    const started = clock.now();
    this.#owed = false;
    this.#burstFrom = 0;
    draw();
    const ended = clock.now();
    this.#drawnAt = ended;
    this.#gap = Math.max(this.#least(), 2 * (ended - started));
  }

  #least(): number {
    return this.#options.minGap ?? MIN_GAP_MS;
  }
}

/** The window's clock: a wait of 0 is the next frame, as a view redraws today; a longer one is a timer. */
export function windowClock(win: Window): PaceClock {
  // A window without a clock of its own is a test's fake that runs its frames by hand: its time is counted in those
  // frames, a second each, so a draw costs nothing and two rounds of a test are never a burst.
  const own = (win as Partial<Window>).performance;
  let frames = 0;
  // Frame and timer handles are both positive integers, but from different counters: frames are kept negative.
  return {
    now: () => (own ? own.now() : frames * 1000),
    later: (run, ms) =>
      ms <= 0
        ? -win.requestAnimationFrame(() => {
            frames++;
            run();
          })
        : win.setTimeout(run, ms),
    cancel: (handle) => {
      if (handle < 0) win.cancelAnimationFrame(-handle);
      else win.clearTimeout(handle);
    },
  };
}
