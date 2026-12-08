//                                                                                                                
//                                                                                                               
//                                                                                                            
//                                                                                                               
//                                                                                                             
//                                                                                                            
//                                                                                                          
//                                                                                                            
//                                                     
import { setIcon } from 'obsidian';
import { t } from '../../core/i18n/dict/tree.ts';
import { dragExpander } from '../../platform/drag-expand.ts';
import { iconButton } from '../../platform/ui/icon-button.ts';
import '../../platform/ui/tab.css';
import './tabs.css';

/** What a tab shows: its icon, and its title while it is chosen. */
export interface TabLook {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
}

interface DrawnTab {
  readonly el: HTMLElement;
  readonly iconEl: HTMLElement;
  readonly label: HTMLElement;
  icon: string;
}

/** The label's width for the move, a CSS variable on the label (tabs.css). */
const WIDTH = '--buba-tab-label';

/* 
                                                                                                                   
                                                                                               
 */
function textWidth(label: HTMLElement): number {
  // Without a document (the tests' fake elements) the whole-pixel width is all there is.
  const range = label.doc?.createRange();
  if (!range) return label.scrollWidth;
  range.selectNodeContents(label);
  return range.getBoundingClientRect().width;
}

export class TreeTabs {
  readonly el: HTMLElement;
  readonly #tabs = new Map<string, DrawnTab>();
  #order: string[] = [];
  #active: string | null = null;
  readonly #pick: (id: string) => void;

  /** The strip in `parent`; `pick` gets the tab pressed, chosen with a key or held under a drag. */
  constructor(parent: HTMLElement, pick: (id: string) => void) {
    this.#pick = pick;
    this.el = parent.createDiv({
      cls: 'buba-tree-tabs buba-pill-icon-tabs',
      attr: { role: 'tablist', 'aria-label': t('tabs') },
    });
    this.el.addEventListener('keydown', (evt: KeyboardEvent) => this.#key(evt));
    const expander = dragExpander();
    this.el.addEventListener('dragover', (evt: DragEvent) => {
      const id = this.#tabOf(evt.target);
      if (id === null) return expander.clear();
      expander.over(this.el.win, id, id !== this.#active, () => this.#pick(id));
    });
    this.el.addEventListener('dragleave', (evt: DragEvent) => {
      if (!this.el.contains(evt.relatedTarget as Node | null)) expander.clear();
    });
    this.el.addEventListener('drop', () => expander.clear());
    this.el.addEventListener('dragend', () => expander.clear());
  }

  /** The chosen tab. */
  get active(): string | null {
    return this.#active;
  }

  /** Draws `tabs` left to right with `active` chosen; known tabs keep their nodes. `instant`: without the move. */
  set(tabs: readonly TabLook[], active: string, instant = false): void {
    const ids = tabs.map((tab) => tab.id);
    for (const [id, drawn] of this.#tabs)
      if (!ids.includes(id)) {
        drawn.el.remove();
        this.#tabs.delete(id);
      }
    for (const tab of tabs) {
      const drawn = this.#tabs.get(tab.id) ?? this.#draw(tab);
      if (drawn.icon !== tab.icon) {
        setIcon(drawn.iconEl, tab.icon);
        drawn.icon = tab.icon;
      }
      drawn.label.setText(tab.title);
      drawn.el.setAttribute('aria-label', tab.title);
    }
    if (ids.join('\n') !== this.#order.join('\n')) {
      // Appending a node moves it: the tabs end up in the given order without new nodes.
      if (this.#order.length) for (const id of ids) this.el.appendChild(this.#tabs.get(id)!.el);
      this.#order = ids;
    }
    this.#choose(active, instant);
  }

  #draw(tab: TabLook): DrawnTab {
    const el = iconButton(
      this.el.createDiv({
        cls: 'clickable-icon buba-tree-tab buba-pill-icon-tab',
        attr: { role: 'tab', 'data-tab': tab.id, 'aria-selected': 'false', tabindex: '-1' },
      }),
    );
    const iconEl = el.createDiv({ cls: 'buba-tree-tab-icon' });
    const label = el.createSpan({ cls: 'buba-tree-tab-label buba-pill-icon-tab-label' });
    el.addEventListener('click', () => this.#pick(tab.id));
    const drawn = { el, iconEl, label, icon: '' };
    this.#tabs.set(tab.id, drawn);
    return drawn;
  }

  /**
   * Moves the choice to `id`. Both titles first get their own width as the variable the move runs to or from
   * (`textWidth` counts the cut text too); the layout is read once before the classes change, so the move
   * starts from where the titles are.
   */
  #choose(id: string, instant: boolean): void {
    if (id === this.#active) return;
    const before = this.#active === null ? undefined : this.#tabs.get(this.#active);
    const after = this.#tabs.get(id);
    this.#active = id;
    const shown = !instant && before !== undefined && this.el.isShown?.() === true;
    for (const drawn of [before, after]) {
      if (!drawn) continue;
      const width = shown ? textWidth(drawn.label) : 0;
      drawn.label.setCssProps({ [WIDTH]: shown && width > 0 ? `${width}px` : 'none' });
    }
    if (!shown) this.el.toggleClass('is-instant', true);
    // Reads the layout with the widths set, so the move starts from the drawn place.
    else void this.el.offsetWidth;
    for (const [each, drawn] of this.#tabs) {
      const on = each === id;
      drawn.el.toggleClass('is-active', on);
      drawn.el.setAttribute('aria-selected', String(on));
      drawn.el.setAttribute('tabindex', on ? '0' : '-1');
    }
    if (!shown) {
      void this.el.offsetWidth;
      this.el.toggleClass('is-instant', false);
    }
  }

  /** ← and → go to the tab beside, Home and End to the first and the last, as in a tablist. */
  #key(evt: KeyboardEvent): void {
    const at = this.#order.indexOf(this.#active ?? '');
    const last = this.#order.length - 1;
    const to =
      evt.key === 'ArrowLeft'
        ? Math.max(0, at - 1)
        : evt.key === 'ArrowRight'
          ? Math.min(last, at + 1)
          : evt.key === 'Home'
            ? 0
            : evt.key === 'End'
              ? last
              : -1;
    if (to < 0) return;
    evt.preventDefault();
    const id = this.#order[to];
    if (id === undefined || id === this.#active) return;
    this.#pick(id);
    this.#tabs.get(id)?.el.focus();
  }

  #tabOf(target: EventTarget | null): string | null {
    const el = (target as Element | null)?.closest?.<HTMLElement>('.buba-tree-tab');
    return el ? (el.dataset.tab ?? null) : null;
  }
}
