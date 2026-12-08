//                                                                                                                 
// name is prefilled with it, as from the "+" of the «All tags» row. One per plugin instance, keyed by the assets
// connection object (a plugin reload starts clean); without the obsidian import.

const searches = new WeakMap<object, () => string>();

/** The tag list of the plugin whose connection object is `assets` reads its search text with `read`. */
export function setTagSearchText(assets: object, read: () => string): void {
  searches.set(assets, read);
}

/** The search text, trimmed; empty before the tag list registers. */
export function tagSearchText(assets: object): string {
  return searches.get(assets)?.().trim() ?? '';
}
