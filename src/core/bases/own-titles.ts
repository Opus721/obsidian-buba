// The names this device gave rows itself, until Sync brings the row back (G02 R5). When Sync's merge of a row renamed
// on one device and changed on the other leaves two `title` lines, where the rename lands depends on the names
// themselves; the repair (stamps.ts `repairStampKeys`) keeps this device's own rename when it knows it. Kept in the
// device's local storage, like the owed stamps: a restart between the rename and Sync does not lose it. A record goes
// when the row comes back with another name or another «Last edited» than this device wrote — Sync brought something
// — when the repair used it, and `OWN_TITLE_HOURS` after this device wrote the name: Sync never writes back a file this
// device sent, so a rename that synced whole is never seen coming back, and a record kept longer would win a later
// merge over the other device's rename (G02 R6). Only a new name written here starts the time again. No `obsidian`
// import.
import { EDITED_KEY, TITLE_KEY } from './row.ts';

/** How long a name is kept after this device wrote it; a later edit of the row does not lengthen it. */
export const OWN_TITLE_HOURS = 12;
/** Rows kept at most: the oldest go first. */
export const OWN_TITLE_MAX = 500;
const HOUR_MS = 3_600_000;
const fresh = (at: number, now: number) => now - at <= OWN_TITLE_HOURS * HOUR_MS;

interface OwnTitle {
  /** The name this device wrote. */
  title: string;
  /** The «Last edited» it wrote with it, or with its last write to the row since. */
  edited: string;
  /** When it was written (ms). */
  at: number;
}

export class OwnTitles {
  readonly #rows = new Map<string, OwnTitle>();

  /** From what `toJSON` gave, as local storage keeps it: records too old or not well formed are left out. */
  constructor(saved: unknown = null, now = Date.now()) {
    if (!saved || typeof saved !== 'object') return;
    for (const [path, r] of Object.entries(saved as Record<string, unknown>)) {
      const { title, edited, at } = (r ?? {}) as Partial<OwnTitle>;
      if (typeof title !== 'string' || typeof edited !== 'string' || typeof at !== 'number') continue;
      if (!fresh(at, now)) continue;
      this.#rows.set(path, { title, edited, at });
    }
  }

  get size(): number {
    return this.#rows.size;
  }

  /** The name this device wrote into the row at `path` in the last `OWN_TITLE_HOURS`, while Sync has not brought it back. */
  title(path: string, now = Date.now()): string | undefined {
    const had = this.#rows.get(path);
    return had && fresh(had.at, now) ? had.title : undefined;
  }

  /**
   * This device writes `changes` into the row: a name is recorded with the «Last edited» it goes with; another write
   * to a recorded row moves its «Last edited» on. `true` — the record changed.
   */
  wrote(path: string, changes: Record<string, unknown>, now = Date.now()): boolean {
    const had = this.#rows.get(path);
    const stamp = changes[EDITED_KEY];
    const edited = typeof stamp === 'string' ? stamp : had?.edited;
    if (TITLE_KEY in changes) {
      const title = typeof changes[TITLE_KEY] === 'string' ? changes[TITLE_KEY].trim() : '';
      if (!title) return this.forget(path);
      this.#rows.delete(path);
      this.#rows.set(path, { title, edited: edited ?? '', at: now });
      while (this.#rows.size > OWN_TITLE_MAX) this.#rows.delete(this.#rows.keys().next().value!);
      return true;
    }
    if (!had || edited === undefined || edited === had.edited) return false;
    had.edited = edited;
    return true;
  }

  /**
   * The row was read with the properties `fm`, while no write of this device to it was running (`own`): another name
   * or another «Last edited» than this device wrote means Sync brought the row back, and the record goes. `true` — it
   * went.
   */
  read(path: string, fm: Record<string, unknown>, own: boolean): boolean {
    const had = this.#rows.get(path);
    if (!had || own) return false;
    const title = typeof fm[TITLE_KEY] === 'string' ? fm[TITLE_KEY].trim() : '';
    const stamp = fm[EDITED_KEY];
    const edited = typeof stamp === 'string' ? stamp : stamp == null ? '' : JSON.stringify(stamp);
    if (title === had.title && edited === had.edited) return false;
    return this.forget(path);
  }

  forget(path: string): boolean {
    return this.#rows.delete(path);
  }

  moved(from: string, to?: string): boolean {
    const had = this.#rows.get(from);
    if (!had) return false;
    this.#rows.delete(from);
    if (to) this.#rows.set(to, had);
    return true;
  }

  /** What local storage keeps; `null` for nothing. */
  toJSON(): Record<string, OwnTitle> | null {
    return this.#rows.size ? Object.fromEntries(this.#rows) : null;
  }
}
