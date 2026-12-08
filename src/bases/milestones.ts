// One native source for the ordinary Bases lifetime, published readonly while its existing index starts.
import type { Plugin } from 'obsidian';
import { Milestones, milestoneRestoreWriter } from '../platform/bases/milestones.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { registerMilestoneService } from '../platform/bases/ui/milestone-ui.ts';
import { registerMilestoneRestore } from '../platform/bases/milestone-restore-admission.ts';

export function registerMilestones(plugin: Pick<Plugin, 'register'>, store: BasesStore): Promise<void> {
  const source = new Milestones(store);
  const unregister = registerMilestoneService(store, source);
  let live = true;
  let ready = false;
  const stopRestore = registerMilestoneRestore(store, () => live && ready, milestoneRestoreWriter(source));
  const stop = (): void => {
    if (!live) return;
    live = false;
    unregister();
    stopRestore();
    source.dispose();
  };
  plugin.register(stop);
  return source
    .ready()
    .then(() => {
      ready = true;
    })
    .catch((error: unknown) => {
      stop();
      throw error;
    });
}
