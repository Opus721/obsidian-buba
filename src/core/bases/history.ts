//                                                                                                           
//                                                                                                               
//                                                                                                              
//                                                                                                             
//                                                                                                             
//                                                                                                    

/** One step: the changes of one action, in the order they were made. */
export type Step<C> = readonly C[];

export interface HistoryOptions<C> {
  /** Steps kept; the oldest go first. */
  limit?: number;
  /** A step that can no longer be undone or redone (pushed out, or a redo dropped by a new action). */
  dropped?: (step: Step<C>, side: 'undo' | 'redo') => void;
}

/* 
                                                                                                               
                                                                                                                 
                                                                                                               
                                                                                                                
                                               
 */
export interface Recorder<C> {
  record(change: C): void;
}

/* 
                                                                                                                 
                                                                                                                
                                                                                    
 */
export class StepGone extends Error {}

/** The recorder of every stack's undo and redo writes: one, so a writer can tell them from an edit. */
const SILENT: Recorder<never> = { record: () => undefined };

/**
 * A write made by an undo or a redo (or a notice's «Undo»): it puts a value back as it was, so what an edit sets off
 * — a repeating task's «done» (review b1) — does not run.
 */
export function isSilent(step: unknown): boolean {
  return step === SILENT;
}

export class History<C> implements Recorder<C> {
  readonly #undo: Step<C>[] = [];
  readonly #redo: Step<C>[] = [];
  readonly #limit: number;
  readonly #dropped: HistoryOptions<C>['dropped'];
  /** While undoing or redoing. */
  #quiet = 0;
  /** Steps pushed so far: an undo that saw a new step pushed while it ran does not offer a redo. */
  #pushes = 0;
  /** Undos and redos run one after another: a press while one runs waits for it (audit 31.10). */
  #chain: Promise<unknown> = Promise.resolve();
  /** Keeps nothing: what an undo or a redo writes itself (`isSilent` tells it, whichever stack it came from). */
  readonly silent: Recorder<C> = SILENT;

  constructor(opts: HistoryOptions<C> = {}) {
    this.#limit = Math.max(1, opts.limit ?? 100);
    this.#dropped = opts.dropped;
  }

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /** Whether an undo or a redo is running. */
  get quiet(): boolean {
    return this.#quiet > 0;
  }

  /** A change made on its own: a step of its own, whatever else runs — another action, an undo. */
  record(change: C): void {
    this.#push([change]);
  }

  /**
   * Runs one action: every change it records through the recorder it is handed is one step. Inside another
   * action, `outer` — that action's recorder — joins them: its changes are the outer step's.
   */
  async batch<T>(run: (step: Recorder<C>) => Promise<T>, outer?: Recorder<C> | null): Promise<T> {
    if (outer) return run(outer);
    const changes: C[] = [];
    try {
      return await run({ record: (change) => void changes.push(change) });
    } finally {
      if (changes.length) this.#push(changes);
    }
  }

  /**
   * Undoes the last step with `apply` (its changes in reverse order are the caller's to make); the step goes to
   * redo. `false` — nothing to undo. A press while an undo or redo runs waits for it and then takes the next step,
   * as Notion does: Ctrl+Z pressed three times quickly undoes three steps, not one.
   */
  async undo(apply: (step: Step<C>) => Promise<void>): Promise<boolean> {
    return this.#move(this.#undo, this.#redo, apply);
  }

  /** Redoes the last undone step with `apply`; it goes back to undo. */
  async redo(apply: (step: Step<C>) => Promise<void>): Promise<boolean> {
    return this.#move(this.#redo, this.#undo, apply);
  }

  /** Whether the last step to undo holds `change`: an undo now takes it back. */
  isLast(change: C): boolean {
    return this.#undo.at(-1)?.includes(change) ?? false;
  }

  /**
   * Where the step holding `change` is: the last to undo, deeper among the steps to undo, undone (a redo would make
   * it again), or in neither stack (pushed out, forgotten).
   */
  whereIs(change: C): 'last' | 'undo' | 'redo' | null {
    if (this.isLast(change)) return 'last';
    if (this.#undo.some((s) => s.includes(change))) return 'undo';
    if (this.#redo.some((s) => s.includes(change))) return 'redo';
    return null;
  }

  /**
   * Takes the step holding `change` out of both stacks without `dropped`: it was undone another way (a notice's
   * «Undo» when other steps came after it), so neither Ctrl+Z nor a redo makes it again.
   */
  forget(change: C): void {
    for (const stack of [this.#undo, this.#redo]) {
      const i = stack.findIndex((s) => s.includes(change));
      if (i >= 0) stack.splice(i, 1);
    }
  }

  /** Every change in both stacks, the oldest first: a step taken back another way adjusts the ones after it. */
  changes(): C[] {
    return [...this.#undo, ...this.#redo].flat();
  }

  /** Forgets every step, as if none was made. */
  clear(): void {
    for (const s of this.#undo.splice(0)) this.#dropped?.(s, 'undo');
    for (const s of this.#redo.splice(0)) this.#dropped?.(s, 'redo');
  }

  #move(from: Step<C>[], to: Step<C>[], apply: (step: Step<C>) => Promise<void>): Promise<boolean> {
    const run = this.#chain.then(() => this.#moveNow(from, to, apply));
    this.#chain = run.catch(() => undefined);
    return run;
  }

  async #moveNow(from: Step<C>[], to: Step<C>[], apply: (step: Step<C>) => Promise<void>): Promise<boolean> {
    const step = from.pop();
    if (!step) return false;
    const pushes = this.#pushes;
    this.#quiet++;
    try {
      await apply(step);
    } catch (error) {
      // Can never be done: the step goes, the ones under it stay reachable. Not done for now (a note busy): it
      // stays where it was, a next press tries again.
      if (error instanceof StepGone) this.#dropped?.(step, from === this.#undo ? 'undo' : 'redo');
      else from.push(step);
      throw error;
    } finally {
      this.#quiet--;
    }
    // Undone while the person did something new: a new action drops the redo, this one too — a redo now would
    // write the old value over what was just typed.
    if (to === this.#redo && this.#pushes !== pushes) this.#dropped?.(step, 'redo');
    else to.push(step);
    return true;
  }

  #push(step: Step<C>): void {
    this.#pushes++;
    for (const s of this.#redo.splice(0)) this.#dropped?.(s, 'redo');
    this.#undo.push(step);
    while (this.#undo.length > this.#limit) this.#dropped?.(this.#undo.shift()!, 'undo');
  }
}
