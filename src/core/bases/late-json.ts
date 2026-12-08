// A base's description files (`base.json`, `schema/<fieldId>.json`) may still be arriving when they are read:
// Sync and other copiers create the file empty and write its content a moment later (review RG-3). An empty or
// cut-off file is not an error yet: its next change reads it again. Only a file that still does not read after
// `UNREADABLE_GRACE_MS` of quiet is reported. Core rule, no `obsidian` import; the reading is
// src/platform/bases/store.ts.

/** How long an unreadable description file may stay so before it is reported: Sync writes it within seconds. */
export const UNREADABLE_GRACE_MS = 10_000;

/** The text of a description file as JSON, or why it is not. */
export type JsonText = { ok: true; value: unknown } | { ok: false; error: unknown };

export function jsonText(text: string): JsonText {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Timers as the window has them, passed in so tests run them by hand. */
export interface Timers {
  set(run: () => void, ms: number): number;
  clear(id: number): void;
}

/**
 * Files read as not JSON, each waiting for its last read plus the grace; reading it well, or its deletion,
 * forgets it. When the grace ends, `retry` reads the file once more as the final read: a failure then is
 * reported.
 */
export class LateFiles {
  readonly #waiting = new Map<string, number>();
  readonly #retry: (path: string) => void;
  readonly #timers: Timers;
  readonly #graceMs: number;

  constructor(retry: (path: string) => void, timers: Timers, graceMs = UNREADABLE_GRACE_MS) {
    this.#retry = retry;
    this.#timers = timers;
    this.#graceMs = graceMs;
  }

  /** The file did not read: wait for its next change, and read it again after the grace. */
  failed(path: string): void {
    this.forget(path);
    this.#waiting.set(
      path,
      this.#timers.set(() => {
        this.#waiting.delete(path);
        this.#retry(path);
      }, this.#graceMs),
    );
  }

  /** The file read, or is gone: nothing to wait for. */
  forget(path: string): void {
    const id = this.#waiting.get(path);
    if (id === undefined) return;
    this.#timers.clear(id);
    this.#waiting.delete(path);
  }

  waiting(path: string): boolean {
    return this.#waiting.has(path);
  }

  dispose(): void {
    for (const id of this.#waiting.values()) this.#timers.clear(id);
    this.#waiting.clear();
  }
}
