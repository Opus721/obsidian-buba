//                                                                                                       
// `buba-base` view type, reads bases from `__buba-data/bases/`, moves the "Buba Bases" prototype data there
// once, and tells the person when the core plugin is off or the prototype plugin is still on. Other plugins are
// never turned on or off from here.
import { addIcon, Notice, Platform, removeIcon, type Plugin } from 'obsidian';
import { BASES_DIR, VIEW_TYPE } from '../core/bases/paths.ts';
import { BASES_ENABLED_KEY, basesSettings, basesSwitch, fileLimitBytes } from '../core/bases/settings.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { registerBaseView } from '../platform/bases/api.ts';
import { registerPriorityIcon } from '../platform/ui/priority-mark.ts';
import { joinRelations, startEngine } from '../platform/bases/engine.ts';
import {
  basesCoreOn,
  cleanCache,
  communityPluginOn,
  hasBasesData,
  PROTOTYPE_PLUGIN_ID,
} from '../platform/bases/environment.ts';
import { repairCopiedBases, repairCreated } from '../platform/bases/repair.ts';
import { RowAdopter } from '../platform/bases/adopt.ts';
import { hasPrototype, migratePrototype, MigrationStopped } from '../platform/bases/migrate-run.ts';
import { PeopleStore } from '../platform/bases/people.ts';
import { attachHistory } from '../platform/bases/row-history.ts';
import { isWord } from '../core/bases/words.ts';
import { adoptPeople } from './people-settings.ts';
import { registerAgentsService } from './service-settings.ts';
import { registerAgentsUpload } from './agents-upload.ts';
import { moveTagsFields } from './labels.ts';
import { addTemplatesButton, moveRepeatFields, registerTemplateStrip } from './row-templates-ui.ts';
import { runSchedules } from '../platform/bases/row-templates.ts';
import { afterOtherDevices, syncBusy } from '../platform/bases/start-wait.ts';

/** How often the repeating templates are looked at while Obsidian is open: a minute, the finest time they take. */
const SCHEDULE_TICK_MS = 60_000;
/** How long the owed stamps of a reload wait for the cache to read the vault again; then they go by the files. */
const OWED_WAIT_MS = 120_000;
import { BasesStore } from '../platform/bases/store.ts';
import { onSettingsChange, saveSettings, settingsOf } from '../platform/settings.ts';
import { setNumberSigns } from '../core/bases/values.ts';
import { datesChanged } from '../platform/bases/ui/cells.ts';
import { closeAllPopovers } from '../platform/bases/ui/popover.ts';
import { oneStartupNotice } from '../platform/bases/ui/mass-edit.ts';
import { setFileLimit } from '../platform/bases/ui/files.ts';
import { SectionService } from '../platform/bases/section.ts';
import type { SectionHost } from '../platform/sections.ts';
import { registerBaseLinks, watchDeletedEmbeds } from './deleted-embed.ts';
import {
  openAnyRow,
  openPage,
  openRow,
  openRowBodyLink,
  registerMiddleClickOpen,
  registerRowPages,
} from './row-open.ts';
import {
  flushTextStamps,
  disposeAfterTextStamps,
  keepOwedStamps,
  OWED_STAMPS_KEY,
  payOwedStamps,
} from './note-body.ts';
import { writtenStamp } from '../core/bases/stamps.ts';
import { EDITED_KEY } from '../core/bases/row.ts';
import { sweepDeleted } from '../platform/bases/ui/row-delete.ts';
import { BackupFailed, Backups, type Backup } from '../platform/bases/backup.ts';
import { registerRestore } from './backup-ui.ts';
import { retireBasesPanel } from './panel.ts';
import { registerSection } from './section.ts';
import { SavedTaskViews } from '../platform/bases/saved-task-views.ts';
import { registerScreens } from './screens.ts';
import { registerMilestones } from './milestones.ts';
import { registerPageInsert } from './page-insert.ts';
import { BubaBaseView, markOwnBaseTabs, type ViewHooks } from '../platform/bases/ui/view.ts';
import { setRowHooks } from '../platform/bases/ui/db.ts';
import { QuickAddModal } from './quick-add.ts';
import { openEmbedMenu } from './embed-menu.ts';
import { isTaskBase } from '../core/bases/screens.ts';
import { openBaseTaskDraft } from './new-mine-task.ts';
import { newRowIn, quickTask, registerBaseCommands } from './commands.ts';

/** What the shared view asks of Bases (engine.md E5): their row page, quick add, row templates, the inline menu. */
const VIEW_HOOKS: Omit<ViewHooks, 'taskDraft'> = {
  openRow,
  openAnyRow,
  quickAdd: {
    shows: (store, baseId) => store.base(baseId)?.template === 'tasks',
    open: (h) => new QuickAddModal(h.app, h.store, h.db, h.made, h.preset).open(),
  },
  templatesButton: addTemplatesButton,
  embedMenu: openEmbedMenu,
};

/** Notices that explain something to do stay until clicked away. */
const STICKY = 0;
/** Local storage key: the person was told to turn the prototype plugin off. */
const PROTOTYPE_TOLD = 'buba-bases-prototype-told';
/** Local storage key: ids of the bases whose move from the prototype this device has announced. */
const MIGRATION_TOLD = 'buba-bases-migration-told';
/**
 * How long "Moved N prototype bases" stays: it reports, asks nothing, and a sticky one covered the view's "New"
 * and menu buttons for the whole session (review 3, P-15).
 */
const MIGRATION_NOTICE_MS = 6_000;
/** How long the migration waits for Obsidian's first index of the vault before putting itself off. */
const MIGRATION_WAIT_MS = 600_000;
/** A base folder copied in is repaired after this long without new files in the bases folder. */
const COPY_QUIET_MS = 2_000;

/**
 * Whether the module runs in this vault. Off by default (spec: the catalog's users turn the bases on); a vault
 * whose switch was never set but which already holds the module's data (bases, pages, the prototype's folder:
 * made before the default was "off") keeps it on, and the switch is written on once so the settings page shows it.
 */
async function moduleOn(plugin: Plugin, signal: AbortSignal): Promise<boolean> {
  const stored = basesSwitch(settingsOf(plugin));
  if (stored !== null) return stored;
  if (!(await hasBasesData(plugin.app)) || signal.aborted) return false;
  try {
    await saveSettings(plugin, { [BASES_ENABLED_KEY]: true });
  } catch (error) {
    console.error('Buba: bases switch not written', error);
  }
  return true;
}

export async function registerBasesModule(
  plugin: Plugin,
  tree: SectionHost | null = null,
  build = 'dev',
): Promise<BasesStart> {
  const start: BasesStart = { done: false };
  const { app } = plugin;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  plugin.register(() => {
    lifetime.abort();
    start.done = true;
  });
  // The switch is read once: turning the module on or off takes effect after Obsidian restarts.
  const enabled = await moduleOn(plugin, signal);
  if (signal.aborted) return start;
  const store = new BasesStore(app);
  const savedViews = new SavedTaskViews(app);
  const hooks: ViewHooks = {
    ...VIEW_HOOKS,
    taskDraft: {
      shows: (s, id) => isTaskBase(s.base(id)),
      open: (host) => openBaseTaskDraft(host, savedViews),
    },
  };
  // A copy before the module rewrites data by itself (data safety before the move from Notion).
  const backups = new Backups(app, build);
  store.backups = backups;
  // A restore on another device holds the start-up changes here too, as soon as Sync brings its copy.
  backups.watch((ref) => plugin.registerEvent(ref));
  // Registered even when the module is off: a `buba-base` view then says where to turn it on instead of
  // Obsidian's "unknown view" message. The views do not outlive the plugin: turned off or updated, their tabs are
  //                                                                                  
  let gone = false;
  registerPriorityIcon(plugin);
  // Obsidian scales this 100-unit outline to every field icon size. The letters remain legible at 14px.
  addIcon(
    'buba-uid',
    '<path d="M10 22h24m-12 0v56m-12 0h24m16-56v56h13c17 0 27-11 27-28S80 22 63 22Z" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>',
  );
  plugin.register(() => removeIcon('buba-uid'));
  const registered = registerBaseView(plugin, VIEW_TYPE, {
    name: t('viewName'),
    icon: 'table-2',
    factory: (controller, containerEl) =>
      new BubaBaseView(controller, containerEl, {
        store,
        enabled: () => enabled,
        viewType: VIEW_TYPE,
        root: BASES_DIR,
        hooks,
        gone: () => gone,
      }),
    owns: (view) => view instanceof BubaBaseView,
    gone: () => {
      gone = true;
    },
  });
  //                                                                                                       
  // `quickTransition`: the engine's default is theirs).
  setRowHooks(store, { countsTasks: (db, baseId) => db.store.base(baseId)?.template === 'tasks' });
  // The old "Bases" panel, if a layout still holds it, is closed (D-2: one tree, not two views).
  retireBasesPanel(plugin, signal);
  if (!enabled) {
    plugin.register(() => store.dispose());
    // Off: nothing of the module runs — no migration, no listeners, no tree section, no commands. Only its views
    // are there, so a row tab left from when it was on says where to turn it on.
    registerRowPages(plugin, store, () => false, signal);
    // A pairing link with the module off says where to turn it on; nothing else of the service runs.
    registerAgentsService(plugin, { enabled: false });
    return { done: true };
  }
  // What every module's views read the same way — dates, pinned colors, previews, the comment journals — is the
  // engine's, started once by whichever module runs (engine.md E7).
  startEngine(plugin);
  plugin.register(setFileLimit(BASES_DIR, () => fileLimitBytes(basesSettings(settingsOf(plugin)).fileLimit)));
  //                                                                                                           
  // when they change, as dates are.
  let signsNow = '';
  const applySigns = (all: Readonly<Record<string, unknown>>): void => {
    const b = basesSettings(all);
    const next = `${b.decimalSign}|${b.groupSign}`;
    if (next === signsNow) return;
    const first = !signsNow;
    signsNow = next;
    setNumberSigns(b.decimalSign, b.groupSign);
    if (!first) datesChanged();
  };
  applySigns(settingsOf(plugin));
  plugin.register(onSettingsChange(plugin, (all) => applySigns(all)));
  plugin.register(() => setNumberSigns('auto', 'auto'));
  store.watch((ref) => plugin.registerEvent(ref));
  // The text typed on an open row page owes its «Last edited» (G22): stamped before the module goes, while the
  // store still runs; Obsidian quitting waits for those writes; a reload of the window, which waits for nothing,
  // keeps the times to be stamped at the next start (after Obsidian's own handler, which runs `quit` first).
  plugin.registerEvent(app.workspace.on('quit', (tasks) => tasks.add(flushTextStamps)));
  plugin.registerDomEvent(window, 'beforeunload', () =>
    keepOwedStamps((owed) => {
      const pending: unknown = app.loadLocalStorage(OWED_STAMPS_KEY);
      const previous: readonly unknown[] = Array.isArray(pending) ? pending : [];
      app.saveLocalStorage(OWED_STAMPS_KEY, [...previous, ...owed]);
    }),
  );
  plugin.register(() => {
    void disposeAfterTextStamps(store).catch((error: unknown) =>
      console.error('Buba: row text not saved before unload', error),
    );
  });
  //                                                                                                      
  // One index for the vault, joined by every module's store (engine.md E6).
  const relations = joinRelations(plugin, store);
  // The vault's people (D-4): one list, which every «People» field picks from.
  const people = new PeopleStore(app);
  people.watch((ref) => plugin.registerEvent(ref));
  const detachPeople = store.setPeople(people);
  plugin.register(() => {
    void store.released.then(detachPeople);
  });
  //                                                                                                                  
  attachHistory(plugin, store, true);
  void registerMilestones(plugin, store).catch(startFailed('milestones not started', signal));
  //                                                                                                     
  //                                                                                                              
  //               
  backups.writing = (paths) => store.history?.writing(paths, { by: store.author().by, via: 'auto' });
  plugin.register(() => (backups.writing = null));
  //                                                                                                 
  // device until a person connects it from the window of a pairing link.
  const agents = registerAgentsService(plugin, { enabled: true });
  //                                                                                          
  if (agents) registerAgentsUpload(plugin, store, agents);
  if (enabled) registerTemplateStrip(plugin, store, signal);
  // The section "Bases and pages" in the Buba tree: pages in `__buba-data/pages/`, the bases, their order.
  const section = new SectionService(app, store);
  plugin.register(section.watch((ref) => plugin.registerEvent(ref)));
  // The row page as a full page or at the side, and rows opened as notes from links turned into their page.
  registerRowPages(plugin, store, () => enabled, signal, section);
  //                                                                                          
  const screens = enabled ? registerScreens(plugin, store, savedViews) : null;
  registerSection(plugin, tree, section, {
    screens,
    openPage: (file, o) => openPage(app, file, o),
    // The tree uses the same row permissions and default template as the base's «New» button.
    openNewRow: (baseId) => newRowIn(app, store, baseId, t('cmdNoBase'), savedViews),
  });
  // The text of a page or a row: «/» and the long context menu insert pages, bases and blocks (E6, E8).
  registerPageInsert(plugin, store, section);
  // Quick add of a task (stage 6): into the tasks base open now, else the first one made from the template.
  if (enabled)
    plugin.addCommand({
      id: 'bases-quick-task',
      name: t('quickAddCommand'),
      callback: () => quickTask(app, store),
    });
  // Commands for the frequent actions, to put on keys (commands.ts); no hotkey of their own.
  if (enabled) registerBaseCommands(plugin, store, savedViews);
  if (enabled) registerRestore(plugin, backups);
  // An embed of a deleted base says so instead of Obsidian's "not created" box.
  watchDeletedEmbeds(plugin, signal);
  registerBaseLinks(plugin, (path, sourcePath, subpath, newTab) =>
    enabled ? openRowBodyLink(app, path, sourcePath, subpath, newTab) : null,
  );
  plugin.register(() => closeAllPopovers());
  // The middle button on a link in a note opens the row as its page, and «Open in new tab» is in the menu of what
  // the module draws; the middle button on what it draws is the engine's (`startEngine`).
  plugin.register(registerMiddleClickOpen(app));
  //                                                                                              
  plugin.registerEvent(
    app.workspace.on('window-open', (win) => {
      const off = registerMiddleClickOpen(app, win.doc);
      plugin.register(off);
      win.win.addEventListener('unload', off, { once: true });
    }),
  );

  // A base of the module in its own tab is titled by its name alone on a phone, from the moment the tab shows it.
  const mark = () => {
    if (!signal.aborted) markOwnBaseTabs(app);
  };
  plugin.registerEvent(app.workspace.on('layout-change', mark));
  plugin.registerEvent(app.workspace.on('file-open', mark));
  app.workspace.onLayoutReady(mark);

  app.workspace.onLayoutReady(() => {
    if (signal.aborted) return;
    let moves: Promise<void> = Promise.resolve();
    void (async () => {
      void store
        .ready()
        .then(() => (signal.aborted ? undefined : relations.ready()))
        .catch(startFailed('relations not started', signal));
      void section.ready().catch(startFailed('section not started', signal));
      const coreOn = registered && (await basesCoreOn(app));
      if (signal.aborted) return;
      if (!coreOn) new Notice(t('basesOff'), STICKY);
      // Said once per device and not sticky: on every start it covered the view's "New" and settings buttons.
      const prototypeOn =
        !app.loadLocalStorage(PROTOTYPE_TOLD) && (await communityPluginOn(app, PROTOTYPE_PLUGIN_ID));
      if (signal.aborted) return;
      if (prototypeOn) {
        app.saveLocalStorage(PROTOTYPE_TOLD, true);
        new Notice(t('prototypeOn'), 15_000);
      }
      await store.ready();
      if (signal.aborted) return;
      // «Last edited» owed when the window last reloaded (G22): stamped once, with the time of its save — after the
      // cache has read again what Sync changed while Obsidian was closed, and only over an older stamp in the file
      // itself (an edit synced meanwhile stays).
      const owed: unknown = app.loadLocalStorage(OWED_STAMPS_KEY);
      if (owed) {
        void cleanCache(app, OWED_WAIT_MS, signal)
          .then(async () => {
            if (signal.aborted) return;
            await payOwedStamps(
              owed,
              (path) => app.vault.getFileByPath(path),
              async (file) => writtenStamp(await app.vault.read(file), EDITED_KEY),
              (file, at) => store.stampEdited(file, at),
              signal,
            );
            if (
              !signal.aborted &&
              JSON.stringify(app.loadLocalStorage(OWED_STAMPS_KEY)) === JSON.stringify(owed)
            )
              app.saveLocalStorage(OWED_STAMPS_KEY, null);
          })
          .catch(startFailed('owed text stamps not paid', signal));
      }
      //                                                                                                         
      //                                                                                                           
      //                                                                                     
      await backups.ready();
      if (signal.aborted) return;
      const heldNote = backups.heldNote();
      if (heldNote) new Notice(heldNote, 15_000);
      // The options of fields that showed them as people become the vault's people, once (D-4).
      await people.ready();
      if (signal.aborted) return;
      if (!backups.held('people'))
        void adoptPeople(store, people, (name) => isWord('tplAgent', name)).catch(
          startFailed('people not adopted', signal),
        );
      // Rows deleted while the last session closed within their «Undo» go on to the trash.
      void sweepDeleted(app).catch(startFailed('deleted rows not swept', signal));
      //                                                                                                       
      //                                       
      //                                                                                                         
      //                                                                                           
      //                                                                                                         
      //                                                                                                            
      //                                           
      moves = cleanCache(app, MIGRATION_WAIT_MS, signal)
        .then(async (clean) => {
          // Asked again after each wait, not only at start: a restore made while it waited holds the moves at once
          // (recheck of 03.11, r2 — a «repeat» restored in the first minute was made again).
          if (signal.aborted || !clean) return;
          await afterOtherDevices(app, signal);
          if (signal.aborted) return;
          // The copies Sync brought meanwhile are read: another device's restore holds the moves here too.
          await backups.ready();
          if (signal.aborted) return;
          // Old copies to the trash (30 days, the 20 newest beyond), once the other devices' copies are here.
          void backups.prune().catch(startFailed('old copies not pruned', signal));
          // One notice for every move, whatever the number of bases (G02 review F8).
          if (Platform.isDesktopApp)
            await oneStartupNotice(async () => {
              await moveTagsFields(app, store).catch(startFailed('tags fields not moved', signal));
              if (signal.aborted) return;
              await moveRepeatFields(app, store).catch(startFailed('repeat fields not moved', signal));
            }, signal);
          if (signal.aborted) return;
          let running = false;
          const tick = () => {
            // Sync pulling or pushing right now: the next minute. Held after a restore: not until the next build.
            if (signal.aborted || running || syncBusy(app) || backups.held('schedule')) return;
            running = true;
            void runSchedules(app, store)
              .catch((error: unknown) => console.error('Buba: repeating templates not run', error))
              .finally(() => (running = false));
          };
          tick();
          plugin.registerInterval(window.setInterval(tick, SCHEDULE_TICK_MS));
        })
        .catch((error: unknown) => console.error('Buba: start migrations failed', error));
      if (hasPrototype(app) && !backups.held('prototype')) {
        // After Obsidian's first full index and link resolve: a migration racing it could stop Obsidian's link
        // resolver for good (review 5, N1). Without a clean cache in time it waits for the next start.
        const clean = await cleanCache(app, MIGRATION_WAIT_MS, signal);
        if (signal.aborted) return;
        if (!clean) {
          console.warn('Buba: prototype migration put off: Obsidian has not finished indexing');
          new Notice(t('migrationPutOff'), MIGRATION_NOTICE_MS);
          return;
        }
        await backups.ready();
        if (signal.aborted || backups.held('prototype')) return;
        const progress: { notice?: Notice } = {};
        const hideProgress = () => progress.notice?.hide();
        signal.addEventListener('abort', hideProgress, { once: true });
        try {
          const migrate = (backup: Backup) =>
            migratePrototype(
              app,
              store,
              () => {
                if (!signal.aborted) progress.notice = new Notice(t('migrationStart'), 0);
              },
              backup,
            );
          //                                                                                                      
          //                                                                              
          const moved = store.backups
            ? await store.backups.around('prototype', t('backupPrototype'), [BASES_DIR], migrate)
            : [];
          hideProgress();
          if (signal.aborted) return;
          const told = app.loadLocalStorage(MIGRATION_TOLD) as unknown;
          const seen = new Set(Array.isArray(told) ? told.filter((x) => typeof x === 'string') : []);
          const fresh = moved.filter((b) => !seen.has(b.id));
          if (fresh.length) {
            app.saveLocalStorage(MIGRATION_TOLD, [...seen, ...fresh.map((b) => b.id)]);
            new Notice(
              // The folders the rows were read from, not the prototype's: the owner's were moved to the root
              // (review 5B, R5B-6); they stay as copies the bases no longer follow.
              t('migrationDone', {
                count: fresh.length,
                folders: [...new Set(fresh.map((b) => b.source))].map((f) => `«${f}»`).join(', '),
              }),
              MIGRATION_NOTICE_MS,
            );
          }
        } catch (error) {
          hideProgress();
          if (signal.aborted) return;
          // Its half-written rows wait for the next run, not for adoption.
          if (error instanceof MigrationStopped) {
            console.warn(error.message);
            new Notice(t('migrationPutOff'), MIGRATION_NOTICE_MS);
            return;
          }
          console.error('Buba: prototype bases migration failed', error);
          new Notice(t('migrationFailed', { error: String(error) }), STICKY);
          return;
        } finally {
          signal.removeEventListener('abort', hideProgress);
        }
      }
      await repairCreated(app, store);
      if (signal.aborted) return;
      const repairCopies = async () => {
        if (signal.aborted || backups.held('copies')) return;
        const copies = await repairCopiedBases(app, store);
        if (!signal.aborted && copies.length)
          new Notice(t('copiedBasesRepaired', { count: copies.length, names: copies.join(', ') }), 10_000);
      };
      await repairCopies();
      if (signal.aborted) return;
      // A base folder copied in while Obsidian runs (a file manager, a backup put back): repaired once its
      // files stop arriving, not only at the next start (review 5).
      let copyTimer = 0;
      plugin.register(() => window.clearTimeout(copyTimer));
      plugin.registerEvent(
        app.vault.on('create', (f) => {
          if (signal.aborted || !f.path.startsWith(`${BASES_DIR}/`)) return;
          window.clearTimeout(copyTimer);
          copyTimer = window.setTimeout(
            () => void repairCopies().catch(startFailed('copied bases not repaired', signal)),
            COPY_QUIET_MS,
          );
        }),
      );
      // Notes put in `rows/` without an id (Obsidian's own "New", a hand move) become rows. Only after the
      // migration: a row a stopped run wrote without its id yet is finished by the migration, not adopted.
      const adopter = new RowAdopter(app, backups, (baseId) => store.newer(baseId));
      adopter.watch((ref) => plugin.registerEvent(ref));
      plugin.register(() => adopter.stop());
      adopter.scan();
    })()
      .catch(startFailed('bases not started', signal))
      .finally(() => void moves.finally(() => (start.done = true)));
  });
  return start;
}

/*                                                                                                                 */
export interface BasesStart {
  done: boolean;
}

/** A start-up change that failed: in the console, and in a notice when its copy was not written (it wrote nothing). */
function startFailed(what: string, signal?: AbortSignal): (error: unknown) => void {
  return (error) => {
    console.error(`Buba: ${what}`, error);
    if (!signal?.aborted && error instanceof BackupFailed)
      new Notice(t('backupFailed', { label: what, error: error.message }), 0);
  };
}
