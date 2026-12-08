//                                                                                                            
// (core/bases/base-role.ts); this writes it with a copy: the fields the role adds, the base's `base.json`, and the
// numbers of the rows that were there before (this device becomes the holder). A person does it, never an update.
import type { TemplateKind } from '../../core/bases/base.ts';
import {
  planDev,
  planRole,
  prefixProblem,
  roleKind,
  roleName,
  takenPrefixes,
  withoutDev,
  withoutRole,
  withPrefix,
} from '../../core/bases/base-role.ts';
import { newId } from '../../core/bases/ids.ts';
import { basePaths } from '../../core/bases/paths.ts';
import type { BasesStore } from './store.ts';
import { showInFirstView } from './yaml.ts';

/** The kind of the copy made before a role is turned on (backup.ts). */
export const ROLE_KIND = 'role';

/** The bases of the vault and their fields, for the links between the roles. */
function context(store: BasesStore) {
  return { bases: store.bases().map((info) => ({ info, fields: store.fields(info.id) })) };
}

async function withCopy(
  store: BasesStore,
  baseId: string,
  label: string,
  change: () => Promise<void>,
): Promise<void> {
  if (!store.backups) return change();
  await store.backups.around(ROLE_KIND, label, [basePaths(baseId, store.root).schema], async (backup) => {
    await backup.keep([basePaths(baseId, store.root).json]);
    await change();
  });
}

/**
 * Turns a role on: the fields found are its parts, the missing ones are added; the history is on. With «ID», this
 * device holds the numbering and the rows already there get their numbers, oldest first.
 */
export async function enableRole(
  store: BasesStore,
  baseId: string,
  kind: TemplateKind,
  opts: { prefix?: string; dev?: boolean } = {},
): Promise<void> {
  const info = store.base(baseId);
  if (!info) throw new Error(`Buba: no base ${baseId}`);
  const had = new Set(store.fields(baseId).map((f) => f.id));
  await withCopy(store, baseId, `${info.name}: ${roleName(kind)}`, async () => {
    const plan = planRole(kind, info, store.fields(baseId), context(store), {
      id: () => newId(),
      prefix: opts.prefix,
    });
    for (const field of plan.add) await store.saveField(baseId, field);
    // An «ID» found in the base keeps its numbers and takes the letters chosen in the window.
    const uid = store.fields(baseId).find((f) => f.id === plan.info.role?.fields.number);
    if (uid && opts.prefix && uid.prefix !== opts.prefix)
      await store.saveField(baseId, withPrefix(uid, opts.prefix));
    let next = plan.info;
    if (opts.dev && kind === 'tasks') {
      const dev = planDev(next, store.fields(baseId), { id: () => newId() });
      if (dev.status) await store.saveField(baseId, dev.status);
      for (const field of dev.add) await store.saveField(baseId, field);
      next = dev.info;
    }
    await store.saveBase(next);
  });
  //                                                                                                       
  const number = store.base(baseId)?.role?.fields.number;
  const field = number ? store.fieldById(baseId, number) : undefined;
  const file = store.baseFile(baseId);
  if (field && file && !had.has(field.id))
    await showInFirstView(store.app, file, field.prop).catch((e: unknown) =>
      console.error('Buba: the number is not shown in the view', e),
    );
  if (store.numbers?.on(store, baseId)) {
    await store.numbers.hold(store, baseId, true);
    await store.numbers.duties(store, baseId);
  }
}

/** «For development» on a tasks base with its role: statuses and fields added, never taken away. */
export async function enableDev(store: BasesStore, baseId: string): Promise<void> {
  const info = store.base(baseId);
  if (!info?.role) throw new Error(`Buba: base ${baseId} has no role`);
  await withCopy(store, baseId, `${info.name}: dev`, async () => {
    const dev = planDev(info, store.fields(baseId), { id: () => newId() });
    if (dev.status) await store.saveField(baseId, dev.status);
    for (const field of dev.add) await store.saveField(baseId, field);
    await store.saveBase(dev.info);
  });
}

/** Turns a role off: only the key goes (fields, numbers, history and the log stay, the version is not lowered). */
export async function disableRole(store: BasesStore, baseId: string): Promise<void> {
  const info = store.base(baseId);
  if (!info?.role) return;
  await store.saveBase(withoutRole(info));
}

/*                                                                                           */
export async function disableDev(store: BasesStore, baseId: string): Promise<void> {
  const info = store.base(baseId);
  if (!info?.role?.dev) return;
  await store.saveBase(withoutDev(info));
}

/* 
                                                                                                                   
                                                                                                           
 */
export async function setHistory(store: BasesStore, baseId: string, on: boolean): Promise<void> {
  const info = store.base(baseId);
  if (!info || info.role || !!info.history === on) return;
  const next = { ...info };
  if (on) next.history = true;
  else delete next.history;
  await store.saveBase(next);
}

/** Letters every base of the vault holds now or held before. */
export const vaultPrefixes = (store: BasesStore): Set<string> =>
  takenPrefixes(store.bases().map((b) => ({ fields: store.fields(b.id) })));

/* 
                                                                                                               
                                                                                                                   
                                                          
 */
export async function setLetters(store: BasesStore, baseId: string, letters: string): Promise<void> {
  const field = store.fields(baseId).find((f) => f.type === 'uid');
  if (!field) return;
  const problem = prefixProblem(letters, vaultPrefixes(store), field);
  if (problem) throw new Error(problem);
  if (field.prefix === letters) return;
  await store.saveField(baseId, withPrefix(field, letters));
  if (store.numbers?.on(store, baseId)) await store.numbers.duties(store, baseId);
}

/** «Restore the field»: the role turned on again — the parts still there stay, the missing ones are added. */
export async function restoreRole(store: BasesStore, baseId: string): Promise<void> {
  const info = store.base(baseId);
  const kind = info ? roleKind(info) : null;
  if (!info || !kind) return;
  await enableRole(store, baseId, kind, { dev: !!info.role?.dev });
}

/** Who gives the numbers of a base: this device, another one, none yet; `null` — the base has no numbers. */
export async function numberHolder(
  store: BasesStore,
  baseId: string,
): Promise<'here' | 'there' | 'none' | null> {
  if (!store.numbers?.on(store, baseId)) return null;
  const state = await store.numbers.state(baseId);
  return state.holder === null ? 'none' : state.holder === store.numbers.device ? 'here' : 'there';
}

/*                                                                                           */
export async function holdNumbers(store: BasesStore, baseId: string): Promise<void> {
  if (!store.numbers?.on(store, baseId)) return;
  await store.numbers.hold(store, baseId);
  await store.numbers.duties(store, baseId);
}
