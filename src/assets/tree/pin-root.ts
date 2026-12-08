//                                                                                                             
// shows the «Folders» tab with that pin, else at the vault root. One holder per plugin instance, keyed by the
// assets connection object both the tree and the grid get (not a module variable: a plugin reload starts clean).
// A tree writes its root and becomes the last active one, whose root the grid reads; several open trees — the
// last active wins. Without the obsidian import, tested as is.

export interface PinRoot {
  /** The root of the last active tree: a pinned folder, or `null` for the vault root. */
  root(): string | null;
  /** Tree `owner` shows `root` and is the last active tree now. */
  set(owner: object, root: string | null): void;
  /** Tree `owner` closed: its root is forgotten; the last active is then the tree that wrote before it. */
  remove(owner: object): void;
  /** The root changed; returns the unsubscribe. */
  onChange(listener: () => void): () => void;
}

const holders = new WeakMap<object, PinRoot>();

/** The holder of the plugin whose connection object is `key`. */
export function pinRootOf(key: object): PinRoot {
  let holder = holders.get(key);
  if (!holder) {
    holder = createPinRoot();
    holders.set(key, holder);
  }
  return holder;
}

export function createPinRoot(): PinRoot {
  // Trees in order of their last write, the last active last.
  const roots = new Map<object, string | null>();
  const listeners = new Set<() => void>();
  const current = (): string | null => [...roots.values()].at(-1) ?? null;
  const notify = (before: string | null): void => {
    if (current() === before) return;
    for (const listener of [...listeners]) listener();
  };
  return {
    root: current,
    set(owner, root) {
      const before = current();
      roots.delete(owner);
      roots.set(owner, root);
      notify(before);
    },
    remove(owner) {
      const before = current();
      if (roots.delete(owner)) notify(before);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
