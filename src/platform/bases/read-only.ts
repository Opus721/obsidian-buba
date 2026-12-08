//                                                                                                                   
// its `base.json`, field files, `.base` views, rows, row files, log and every other file in its folder are read and
// never written, moved or trashed. The store knows which bases those are (`BasesStore.newer`); this is where a writer
// that holds only the vault — the `.base` helpers, a row set aside, a link rewritten in another note — asks by path.
import type { App } from 'obsidian';
import type { BaseAction, BaseRefusal } from '../../core/bases/access.ts';

/** Format compatibility or the local write-safety check could not be established. */
export class NewerBase extends Error {
  constructor(name: string) {
    super(
      `Buba: base «${name}» is read-only. This build could not verify that it is safe to change. A newer Buba may have saved it.`,
    );
    this.name = 'NewerBase';
  }
}

export class BaseLocked extends Error {
  readonly reason: Exclude<BaseRefusal, 'newer-format'>;

  constructor(reason: Exclude<BaseRefusal, 'newer-format'>, name: string) {
    super(`Buba: base «${name}» is locked`);
    this.name = 'BaseLocked';
    this.reason = reason;
  }
}

export function refuseBase(reason: BaseRefusal | null, name: string): void {
  if (reason === 'newer-format') throw new NewerBase(name);
  if (reason) throw new BaseLocked(reason, name);
}

type Refusal = { reason: BaseRefusal; name: string };
type Check = (path: string, action: BaseAction, viewText?: string) => Refusal | null;
const checks = new WeakMap<object, Set<Check>>();
const commitChecks = new WeakMap<object, Set<() => boolean>>();
const retired = new WeakSet<object>();

/** A closed persistence owner leaves no callable bundle reference, but never makes an empty registry writable. */
export function retireFormatCommit(app: App): void {
  retired.add(app);
}

export function resumeFormatCommit(app: App): void {
  retired.delete(app);
}

/** The async persistence owner registers its synchronous mutation witness without importing Obsidian here. */
export function watchFormatCommit(app: App, check: () => boolean): () => void {
  let set = commitChecks.get(app);
  if (!set) commitChecks.set(app, (set = new Set()));
  set.add(check);
  return () => void set.delete(check);
}

export function watchBaseAccess(app: App, check: Check): () => void {
  let set = checks.get(app);
  if (!set) checks.set(app, (set = new Set()));
  set.add(check);
  return () => void set.delete(check);
}

/** The refusal at a path or in a base that the view shows. Newer format takes precedence. */
export function baseRefusalAt(app: App, path: string, action: BaseAction, viewText?: string): Refusal | null {
  let first: Refusal | null = null;
  for (const check of checks.get(app) ?? []) {
    const found = check(path, action, viewText);
    if (found?.reason === 'newer-format') return found;
    first ??= found;
  }
  return first;
}

export function refuseBaseAt(app: App, path: string, action: BaseAction, viewText?: string): void {
  const coherent = !retired.has(app) && [...(commitChecks.get(app) ?? [])].every((check) => check());
  const found = baseRefusalAt(app, path, action, viewText);
  if (found) refuseBase(found.reason, found.name);
  if (!coherent) throw new NewerBase(path);
}

export function newerAt(app: App, path: string): string | null {
  return baseRefusalAt(app, path, 'lock-change')?.name ?? null;
}

export function refuseNewerAt(app: App, ...paths: (string | null | undefined)[]): void {
  for (const path of paths) if (path) refuseBaseAt(app, path, 'lock-change');
}

export const isNewerBase = (error: unknown): boolean => error instanceof Error && error.name === 'NewerBase';
