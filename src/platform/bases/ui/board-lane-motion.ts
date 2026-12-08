import { Platform } from 'obsidian';

/** A lane's clip moves; its virtual grid keeps its full geometry inside it. The model changes immediately,
 * so another click reverses the current motion without a delayed toggle or a rebuild of the whole board. */
export class BoardLaneMotion {
  #open: boolean;
  #animation: Animation | null = null;
  #frame: number | null = null;
  #target = 0;
  readonly clip: HTMLElement;
  readonly row: HTMLElement;
  readonly changed: () => void;

  constructor(clip: HTMLElement, row: HTMLElement, open: boolean, changed: () => void) {
    this.clip = clip;
    this.row = row;
    this.changed = changed;
    this.#open = open;
    clip.hidden = !open;
    clip.inert = !open;
  }

  get running(): boolean {
    return this.#animation !== null;
  }

  get open(): boolean {
    return this.#open;
  }

  setOpen(open: boolean): void {
    if (this.#open === open) return;
    this.#open = open;
    this.clip.inert = !open;
    this.#start();
  }

  #start(): void {
    const { clip, row } = this;
    // Read the painted position before cancelling an interrupted animation.
    const from = clip.hidden ? 0 : clip.getBoundingClientRect().height;
    const opacity = clip.hidden ? 0 : Number.parseFloat(clip.win.getComputedStyle(clip).opacity) || 0;
    this.stop();
    clip.hidden = false;
    const to = (this.#target = this.#open ? row.scrollHeight : 0);
    if (
      Platform.isMobile ||
      typeof clip.animate !== 'function' ||
      clip.win.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      from === to
    ) {
      clip.hidden = !this.#open;
      this.changed();
      return;
    }
    const animation = clip.animate(
      [
        { height: `${from}px`, opacity },
        { height: `${to}px`, opacity: this.#open ? 1 : 0 },
      ],
      {
        duration: Math.min(180 + Math.abs(to - from) * 0.08, 260),
        easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
        fill: 'both',
      },
    );
    this.#animation = animation;
    animation.onfinish = () => {
      if (this.#animation !== animation) return;
      // Establish the final layout before removing the effect: neither a last-frame flash nor a stale height.
      clip.hidden = !this.#open;
      this.stop();
      this.changed();
    };
    const frame = () => {
      this.#frame = null;
      if (this.#animation !== animation) return;
      this.changed();
      // Virtual card measurements and resizing can change the natural open height during motion.
      if (this.#open && this.row.scrollHeight !== this.#target) {
        this.#start();
        return;
      }
      this.#frame = clip.win.requestAnimationFrame(frame);
    };
    this.#frame = clip.win.requestAnimationFrame(frame);
  }

  stop(): void {
    if (this.#frame !== null) this.clip.win.cancelAnimationFrame(this.#frame);
    this.#frame = null;
    if (this.#animation) this.#animation.onfinish = null;
    this.#animation?.cancel();
    this.#animation = null;
  }
}
