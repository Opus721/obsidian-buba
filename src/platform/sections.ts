// What a module needs of the Buba tree to put its own section and tab there (the bases module's "Bases and
// pages"): the shape of src/assets/api.ts `TreeSection`, `TreeHeaderButton`, `TreeTab` and their registration,
// restated here so that a module reaches the tree through src/main.ts without importing src/assets. TypeScript checks that the assets
// connection object fits it where main.ts passes it.
import type { Menu } from 'obsidian';

export interface SectionAction {
  icon: string;
  title: string;
  run(evt: MouseEvent): void;
}

export interface SectionBlock {
  id: string;
  title: string;
  order?: number;
  actions?: readonly SectionAction[];
  menu?(menu: Menu): void;
  /** The menu of the header's "…" icon, always the rightmost; without it there is no "…". */
  more?(menu: Menu): void;
  render?(containerEl: HTMLElement): void | (() => void);
}

export interface SectionButton {
  id: string;
  icon: string;
  title: string;
  order?: number;
  /** The section whose header shows the button as an icon; the tree has no buttons of its own header. */
  section: string;
  run(evt: MouseEvent): void;
}

/** A tab of the tree: an icon in its header, the title while chosen; it shows the sections it names. */
export interface SectionTab {
  id: string;
  title: string;
  icon: string;
  /** Left first; the tree's own tabs stand at 0 ("All"), 10 ("Folders") and 20 ("Tags"). */
  order?: number;
  sections: readonly string[];
}

export interface SectionHost {
  registerTreeSection(section: SectionBlock): () => void;
  registerTreeButton(button: SectionButton): () => void;
  registerTreeTab(tab: SectionTab): () => void;
  /** Opens the tree (on a phone, the left drawer) on tab `id`. */
  showTreeTab(id: string): void;
  /** Unfolds the section `id` in the open trees; an unfolded one stays. */
  expandTreeItem(id: string): void;
}
