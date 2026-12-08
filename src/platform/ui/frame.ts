//                                                                                                                     
// its bar, title and pinned properties — and lets that frame reach the screen before the rest (its properties, tabs,
// the text editor, the discussion) is built; the title's height is fitted once a frame, not once a call. No `obsidian`
//                                                               

/** The part of a window the timing reads: its frames and its timers. */
export interface FrameWin {
  requestAnimationFrame(fn: () => void): number;
  cancelAnimationFrame(id: number): void;
  setTimeout(fn: () => void, ms?: number): number;
  clearTimeout(id: number): void;
}

/** How long `afterPaint` waits for a frame before it runs anyway: a hidden window draws none. */
export const NO_FRAME_MS = 100;

/**
 * Runs `fn` once the frame being drawn now is on the screen: the frame's callback comes before its paint, so the work
 * goes to a task after it. A window that draws no frame (hidden, minimized) runs it after `NO_FRAME_MS`, so nothing waits
 * for the window to be seen. Runs once; returns the cancel.
 */
export function afterPaint(win: FrameWin, fn: () => void, wait = NO_FRAME_MS): () => void {
  let done = false;
  let frame = 0;
  let task = 0;
  const run = (): void => {
    if (done) return;
    done = true;
    win.cancelAnimationFrame(frame);
    win.clearTimeout(task);
    fn();
  };
  frame = win.requestAnimationFrame(() => {
    if (done) return;
    win.clearTimeout(task);
    task = win.setTimeout(run, 0);
  });
  task = win.setTimeout(run, wait);
  return () => {
    done = true;
    win.cancelAnimationFrame(frame);
    win.clearTimeout(task);
  };
}

/**
 * One run of `fn` a frame, however often it is asked for (`request`); `flush` runs it now and drops the ask (a draw
 * that must know the height before it puts the scroll back); `cancel` drops the ask.
 */
export class OncePerFrame {
  readonly #win: () => FrameWin;
  readonly #fn: () => void;
  #frame = 0;

  constructor(win: () => FrameWin, fn: () => void) {
    this.#win = win;
    this.#fn = fn;
  }

  get pending(): boolean {
    return this.#frame !== 0;
  }

  request(): void {
    if (this.#frame) return;
    this.#frame = this.#win().requestAnimationFrame(() => {
      this.#frame = 0;
      this.#fn();
    });
  }

  flush(): void {
    this.cancel();
    this.#fn();
  }

  cancel(): void {
    if (!this.#frame) return;
    this.#win().cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }
}
