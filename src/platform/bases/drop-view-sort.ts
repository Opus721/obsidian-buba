import { parseYaml, type App, type TFile } from 'obsidian';
import { sameValue } from '../../core/bases/backup.ts';
import { refuseBaseAt } from './read-only.ts';

export interface DropView {
  file: TFile;
  path: string;
  name: string;
  type: string;
}

type Yaml = Record<string, unknown>;
const object = (v: unknown): Yaml | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Yaml) : null;
const dropContext = (yaml: Yaml, view: Yaml) => [
  yaml.filters,
  view.filters,
  view.bubaFilter,
  view.groupBy,
  view.groupOrder,
  view.groupPrefs,
  view.layout,
  view.limit,
];

export class DropChanged extends Error {}
export class DropViewLocked extends Error {}

async function readDropView(app: App, target: DropView, guard: () => void) {
  const text = await app.vault.read(target.file);
  guard();
  if (app.vault.getFileByPath(target.path) !== target.file || target.file.path !== target.path)
    throw new DropChanged();
  refuseBaseAt(app, target.path, 'row-write', text);
  refuseBaseAt(app, target.path, 'view-write', text);
  const yaml = object(parseYaml(text));
  const candidates = Array.isArray(yaml?.views)
    ? yaml.views.map(object).filter((v): v is Yaml => v?.name === target.name)
    : [];
  if (!yaml || candidates.length !== 1 || candidates[0]!.type !== target.type) throw new DropChanged();
  const view = candidates[0]!;
  if (view.locked === true) throw new DropViewLocked();
  return { context: dropContext(yaml, view), sort: view.sort, present: Object.hasOwn(view, 'sort') };
}

/** Observe the same saved view before and after the person's own edit. This path never writes a .base file. */
export async function watchDropSort(app: App, target: DropView, guard: () => void) {
  const before = await readDropView(app, target, guard);
  if (!Array.isArray(before.sort) || !before.sort.length) throw new DropChanged();
  return async () => {
    const now = await readDropView(app, target, guard);
    if (!sameValue(before.context, now.context)) throw new DropChanged();
    return !now.present || (Array.isArray(now.sort) && now.sort.length === 0);
  };
}

/** The native Save may finish after Settings closes. Observe the file, then detach on success/cancel/timeout. */
export async function waitForSortSave(
  app: App,
  file: TFile,
  signal: AbortSignal,
  ready: () => Promise<boolean>,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let done = false;
    let checking = false;
    let again = false;
    function finish(result: boolean, error?: unknown): void {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      app.vault.offref(ref);
      signal.removeEventListener('abort', abort);
      if (error)
        reject(error instanceof Error ? error : new Error('drop view sort failed', { cause: error }));
      else resolve(result);
    }
    const abort = () => finish(false);
    const check = async () => {
      if (done) return;
      if (checking) {
        again = true;
        return;
      }
      checking = true;
      try {
        do {
          again = false;
          if (await ready()) return finish(true);
        } while (again && !done);
      } catch (error) {
        finish(false, error);
      } finally {
        checking = false;
      }
    };
    const ref = app.vault.on('modify', (changed) => {
      if (changed === file) void check();
    });
    const timeout = setTimeout(abort, 5000);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    else void check();
  });
}
