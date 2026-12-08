//                                                                                                         
// 50 000 rows costs the same as one of 50. This file is the arithmetic, without the DOM: the height of every item
// (estimated until it has been drawn and measured), where each item starts, and which items a window of the
// scroll area shows. No `obsidian` import.

/** Heights of a list of items and their start offsets; prefix sums are rebuilt lazily after a change. */
export class ItemHeights {
  readonly #sizes: Float64Array;
  readonly #starts: Float64Array;
  #dirty = true;

  constructor(sizes: ArrayLike<number>) {
    this.#sizes = Float64Array.from(sizes);
    this.#starts = new Float64Array(this.#sizes.length + 1);
  }

  get count(): number {
    return this.#sizes.length;
  }

  size(i: number): number {
    return this.#sizes[i] ?? 0;
  }

  /** Sets a measured height; `true` when it changed by half a pixel or more (then later items move). */
  set(i: number, height: number): boolean {
    if (i < 0 || i >= this.#sizes.length || !Number.isFinite(height)) return false;
    if (Math.abs(this.#sizes[i]! - height) < 0.5) return false;
    this.#sizes[i] = height;
    this.#dirty = true;
    return true;
  }

  #build(): void {
    if (!this.#dirty) return;
    let sum = 0;
    for (let i = 0; i < this.#sizes.length; i++) {
      this.#starts[i] = sum;
      sum += this.#sizes[i]!;
    }
    this.#starts[this.#sizes.length] = sum;
    this.#dirty = false;
  }

  /** Offset of the top of item `i`; `start(count)` is the total height. */
  start(i: number): number {
    this.#build();
    return this.#starts[Math.max(0, Math.min(i, this.#sizes.length))]!;
  }

  total(): number {
    return this.start(this.#sizes.length);
  }

  /** Index of the item that contains offset `y` (the last one for `y` at or past the end). */
  indexAt(y: number): number {
    this.#build();
    const n = this.#sizes.length;
    if (!n) return 0;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.#starts[mid]! <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * Items that intersect the window `[top, bottom)` widened by `overscan` pixels on both sides: `start` is the
   * first, `end` one past the last. An empty window or list gives an empty range.
   */
  range(top: number, bottom: number, overscan = 0): { start: number; end: number } {
    const n = this.#sizes.length;
    const total = this.total();
    const from = Math.max(0, top - overscan);
    const to = Math.min(total, bottom + overscan);
    if (!n || to <= from || from >= total) return { start: 0, end: 0 };
    const start = this.indexAt(from);
    let end = this.indexAt(Math.max(from, to - 0.001)) + 1;
    end = Math.min(n, Math.max(end, start + 1));
    return { start, end };
  }
}

/** Running average of measured heights, used as the estimate of items not drawn yet. */
export class HeightEstimate {
  #sum = 0;
  #count = 0;
  readonly #fallback: number;

  constructor(fallback: number) {
    this.#fallback = fallback;
  }

  add(height: number): void {
    if (!Number.isFinite(height) || height <= 0) return;
    this.#sum += height;
    this.#count++;
  }

  get value(): number {
    return this.#count ? this.#sum / this.#count : this.#fallback;
  }
}
