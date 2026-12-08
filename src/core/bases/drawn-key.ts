//                                                                                                                    
// same rows again after the view's own redraw of a checkbox, or for an event in another folder — the view does not
// draw them a second time. The view builds the key (src/platform/bases/ui/view.ts `#drawKey`); this holds the rule
// and the numbers that stand for a row's values in it.

/** The view draws: there is no key to compare (`null` — something else may change the drawing), or it is new. */
export function drawingChanged(key: string | null, drawn: string | null): boolean {
  return key === null || key !== drawn;
}

/**
 * A row's values as a number that changes only when they do. One write reaches a row three times: the module's own
 * copy of the values, the relation index's recount and the metadata cache's read — new objects, a new relation
 * version, the same values. The values are read as text only when the object or the version is new; the same text
 * keeps the number.
 */
export class ValueIds {
  readonly #values = new Map<string, { fm: object; rel: number; text: string; id: number }>();
  #next = 1;

  /** The number of `path`'s values: `fm` — its frontmatter object, `rel` — its relation version, `text` — both read. */
  id(path: string, fm: object, rel: number, text: () => string): number {
    const was = this.#values.get(path);
    if (was && was.fm === fm && was.rel === rel) return was.id;
    let read: string;
    try {
      read = text();
    } catch {
      // Not readable as text (a cycle): a number of its own, never the same as another.
      read = `\u0000${this.#next}`;
    }
    const id = was && was.text === read ? was.id : this.#next++;
    this.#values.set(path, { fm, rel, text: read, id });
    return id;
  }
}
