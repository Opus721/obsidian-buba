/** File ownership separates equally named views in standalone files, embedded files and row-page tabs. */
export function itemDisclosureKey(base: string, owner: string, view: string): string {
  return `buba-base-item-disclosure:${JSON.stringify([base, owner, view])}`;
}

/** Local view decisions. Absence is distinct from an explicit close of a contextual ancestor. */
export class ItemDisclosure {
  readonly #choices = new Map<string, boolean>();

  constructor(saved: unknown) {
    const choices = Array.isArray(saved)
      ? saved.filter((path): path is string => typeof path === 'string').map((path) => [path, true])
      : saved &&
          typeof saved === 'object' &&
          'v' in saved &&
          saved.v === 1 &&
          'choices' in saved &&
          Array.isArray(saved.choices)
        ? saved.choices
        : [];
    for (const choice of choices) {
      if (
        Array.isArray(choice) &&
        typeof choice[0] === 'string' &&
        choice[0] &&
        typeof choice[1] === 'boolean'
      )
        this.#choices.set(choice[0], choice[1]);
    }
  }

  explicit(path: string): boolean | undefined {
    return this.#choices.get(path);
  }

  open(path: string, initial = false): boolean {
    return this.explicit(path) ?? initial;
  }

  set(path: string, open: boolean): void {
    this.#choices.delete(path);
    this.#choices.set(path, open);
    // Same bounded local history as the legacy list, now including explicit closes.
    while (this.#choices.size > 500) this.#choices.delete(this.#choices.keys().next().value!);
  }

  data(): { v: 1; choices: [string, boolean][] } {
    return { v: 1, choices: [...this.#choices] };
  }
}
