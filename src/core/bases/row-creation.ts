import { t } from '../i18n/dict/bases.ts';

/** User input, the active view, a template, then the localized default. */
export function initialRowTitle(entered: unknown, preset?: unknown, template?: string): string {
  const title = typeof entered === 'string' ? entered.trim() : '';
  const fromView = typeof preset === 'string' ? preset.trim() : '';
  return title || fromView || template?.trim() || t('newPage');
}

/** One local editor and one eventual file. Confirmations while a write runs join that same operation. */
export class RowCreation {
  static #next = 0;
  readonly id = `create-${++RowCreation.#next}`;
  text = '';
  from = 0;
  to = 0;
  composing = false;
  busy = false;
  ready = false;
  touched = false;
  done = false;
  error: unknown = null;
  path: string | null = null;
  readonly #listeners = new Set<() => void>();
  readonly initialTitle: string;
  #settled = '';
  confirmed = false;
  readonly submit: (draft: RowCreation) => Promise<void>;
  #save: ((text: string) => Promise<void>) | null = null;
  #saved = '';
  #saving: Promise<void> | null = null;

  constructor(submit: (draft: RowCreation) => Promise<void>, initialTitle = '') {
    this.submit = submit;
    this.initialTitle = this.text = this.#settled = initialTitle;
    this.to = initialTitle.length;
  }

  listen(changed: () => void): () => void {
    this.#listeners.add(changed);
    return () => this.#listeners.delete(changed);
  }

  update(text: string, from: number, to: number): void {
    if (this.done) return;
    if (text !== this.text) this.touched = true;
    this.text = text;
    this.from = from;
    this.to = to;
    if (!this.composing) {
      this.#settled = text;
      if (this.ready) void this.#flush();
    }
  }

  composition(active: boolean): void {
    this.composing = active;
    if (!active) {
      this.#settled = this.text;
      if (this.ready) void this.#flush();
    }
  }

  /** The current name without an unfinished composition. */
  get title(): string {
    return this.#settled.trim() || this.initialTitle;
  }

  bind(path: string, saved: string, save: (text: string) => Promise<void>): void {
    this.path = path;
    this.ready = true;
    this.#saved = saved;
    this.#save = save;
    if (!this.touched && !this.text && saved) {
      this.text = this.#settled = saved;
      this.from = this.to = saved.length;
    }
    this.#changed();
  }

  async commit(): Promise<void> {
    if (this.composing || this.done) return;
    this.confirmed = true;
    if (!this.ready) await this.start();
    if (this.ready) await this.#flush();
  }

  async start(): Promise<void> {
    if (this.busy || this.done || this.ready) return;
    this.busy = true;
    this.error = null;
    this.#changed();
    try {
      await this.submit(this);
    } catch (error) {
      this.error = error;
    } finally {
      this.busy = false;
      this.#changed();
    }
    if (this.ready) await this.#flush();
  }

  #flush(): Promise<void> {
    if (this.#saving) return this.#saving;
    if (!this.#save || this.composing || this.done) return Promise.resolve();
    this.#saving = Promise.resolve().then(async () => {
      try {
        while (!this.composing && this.#save) {
          const text = this.title;
          if (text !== this.#saved) {
            await this.#save(text);
            this.#saved = text;
          }
          if (this.composing || this.title !== text) continue;
          if (this.confirmed) this.done = true;
          this.error = null;
          break;
        }
      } catch (error) {
        this.error = error;
        this.confirmed = false;
      } finally {
        this.#saving = null;
        this.#changed();
      }
    });
    return this.#saving;
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
