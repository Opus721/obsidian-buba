import { Platform } from 'obsidian';
import { t } from '../../../core/i18n/dict/bases.ts';
import { setCrossIcon } from '../../ui/cross-icon.ts';

/** Apply rapid choices in order. A refused write leaves the next choice based on what was saved. */
export class PickerSelection {
  #pending: Promise<unknown> = Promise.resolve();
  values: string[];
  readonly #write: (values: string[], edit: (current: string[]) => string[]) => Promise<string[] | undefined>;
  readonly #read?: () => string[];
  #lastRead: string;

  constructor(
    initial: string[],
    write: (values: string[], edit: (current: string[]) => string[]) => Promise<string[] | undefined>,
    read?: () => string[],
  ) {
    this.#read = read;
    this.#lastRead = JSON.stringify(initial);
    this.values = initial;
    this.#write = write;
  }

  /** A mass edit changes selected names without going through the picker writer. */
  refresh(): void {
    const observed = this.#read?.();
    if (observed && JSON.stringify(observed) !== this.#lastRead) {
      this.values = observed;
      this.#lastRead = JSON.stringify(observed);
    }
  }

  change(edit: (current: string[]) => string[]): Promise<boolean> {
    const update = this.#pending.then(async () => {
      this.refresh();
      const next = edit(this.values);
      if (next.length === this.values.length && next.every((value, i) => this.values[i] === value))
        return true;
      try {
        const saved = await this.#write(next, edit);
        if (!saved) return false;
        this.values = saved;
        if (this.#read) this.#lastRead = JSON.stringify(this.#read());
        return true;
      } catch {
        // The writer reports the failure. Both parts of the picker keep the confirmed selection.
        return false;
      }
    });
    this.#pending = update.catch(() => {});
    return update;
  }
}

/** The remove button belongs to the selected chip. Keep the search and the other chips mounted. */
export function addChoiceRemove(
  chip: HTMLElement,
  name: string,
  input: HTMLInputElement,
  selection: PickerSelection,
  removed: () => void,
): void {
  const chosen = chip.parentElement!;
  chip.dataset.choice = name;
  const button = chip.createEl('button', {
    cls: 'buba-base-pill-x clickable-icon',
    type: 'button',
    attr: { 'aria-label': t('removeSelectedValue', { name }) },
  });
  setCrossIcon(button);
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    void selection
      .change((values) => values.filter((value) => value !== name))
      .then((saved) => {
        if (!saved || !input.isConnected) return;
        // Another selection may have redrawn the chosen chips during the pending write.
        const current = Array.from(chosen.children).find((el) => (el as HTMLElement).dataset.choice === name);
        const wasFocused = current?.contains(button.ownerDocument.activeElement);
        const neighbor = current?.nextElementSibling ?? current?.previousElementSibling;
        current?.remove();
        removed();
        if (!wasFocused) return;
        const fallback =
          Platform.isPhone && event.detail > 0 ? input.closest<HTMLElement>('.buba-base-pop') : input;
        (neighbor?.querySelector<HTMLElement>('.buba-base-pill-x') ?? fallback)?.focus({
          preventScroll: true,
        });
      });
  });
}
