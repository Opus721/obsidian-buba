//                                                                                                                    
// Sections add up by «and», values inside a section by «or»; a section with nothing checked keeps every file. The
// grid knows no section's meaning: a section says which values the place has and whether a file fits a choice. No
// `obsidian` import.

/** A value of a section in the window: what is stored, what is shown, how many files of the place have it. */
export interface FilterOption {
  readonly value: string;
  readonly label: string;
  readonly count: number;
  /** A colour dot before the label (a mark's colour), as CSS. */
  readonly color?: string;
  /** Stored tag colour for a chip. Null gives a neutral chip; absent leaves a plain label. */
  readonly dot?: string | null;
  /*                                                                           */
  readonly stars?: number;
}

/** A section of the window, registered by a module (`BubaAssets.registerFilterSection`). */
export interface GridFilterSection {
  readonly id: string;
  readonly title: string;
  /** Lower is higher in the window; «Type» of the grid itself is above every section. */
  readonly order?: number;
  /** The values the files of the place have, with their counts, in the order the window shows them. */
  options(paths: readonly string[]): FilterOption[];
  /** A selected value that is absent from this place can still carry its usual presentation. */
  missingOption?(value: string): FilterOption;
  /** Whether the file fits any of `values`. */
  matches(path: string, values: ReadonlySet<string>): boolean;
  /** Shown in the caption above the grid for a checked value: by default its label as the window shows it. */
  caption?(value: string): string;
  /** What the section reads changed (a mark set, a tag removed): grids filtered by it filter again. */
  onChange?(listener: () => void): () => void;
}

/** Checked values by section id; a section without values is not in the choice. */
export type FilterChoice = ReadonlyMap<string, ReadonlySet<string>>;

export const NO_CHOICE: FilterChoice = new Map();

/** The choice with `values` for section `id`; an empty set takes the section out. */
export function withSection(choice: FilterChoice, id: string, values: ReadonlySet<string>): FilterChoice {
  const next = new Map(choice);
  if (values.size) next.set(id, new Set(values));
  else next.delete(id);
  return next;
}

/** Whether anything is checked. */
export const chosen = (choice: FilterChoice): boolean =>
  [...choice.values()].some((values) => values.size > 0);

/** The choice as one string, the same for the same choice in any order: tells a new choice from the last one. */
export function choiceKey(choice: FilterChoice): string {
  return JSON.stringify(
    [...choice]
      .filter(([, values]) => values.size > 0)
      .map(([id, values]) => [id, [...values].sort()])
      .sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0)),
  );
}

/**
 * The paths that fit every checked section (sections by «and», values by «or»), in their order. Checked sections that
 * are not registered (their module is off) keep every file: a filter must not hide files for a reason nobody sees.
 */
export function applySections(
  paths: readonly string[],
  sections: readonly GridFilterSection[],
  choice: FilterChoice,
): string[] {
  const active = sections.filter((section) => (choice.get(section.id)?.size ?? 0) > 0);
  if (!active.length) return [...paths];
  return paths.filter((path) => active.every((section) => section.matches(path, choice.get(section.id)!)));
}

/** The checked values as the caption above the grid names them, section by section in the window's order. */
export function choiceLabels(sections: readonly GridFilterSection[], choice: FilterChoice): string[] {
  const out: string[] = [];
  for (const section of sections) {
    const values = choice.get(section.id);
    if (!values?.size) continue;
    for (const value of values) out.push(section.caption?.(value) ?? value);
  }
  return out;
}

/** Sections by `order`, equal places in registration order. */
export function sectionsByOrder(sections: Iterable<GridFilterSection>): GridFilterSection[] {
  return [...sections].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
