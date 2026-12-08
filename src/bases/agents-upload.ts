//                                                                                                                    
// and «Open to agents» in the base's settings. Nothing runs before this device is paired and its link is on: the
// schedule starts once the bases are read and Sync has settled after start (`afterOtherDevices`), and stops when the
// pair goes or its switch is turned off. A round is poked when this device writes a base's log, a record of the switch
// or a `base.json` changes, a comment of a row changes, and when Obsidian comes back on screen.
//
//                                                                                                                   
// answer, and its confirmations go first with each row's fresh snapshot built here (`VaultRows.snapshot`). It applies
// only into a base open by the same rule as the sending (the person's act, not a copied `base.json`), and its links go
// as the sending's.
//
//                                                                                                                    
// the exchange starts and every few hours; «Revert everything that came from the service after…» is a command while
// the vault is paired (`agents-revert.ts`).
import type { Plugin } from 'obsidian';
import { AGENT_BACKUP_DIR } from '../core/bases/agent-backup.ts';
import { BASES_DIR, locateIn } from '../core/bases/paths.ts';
import type { BubaStorage } from '../core/storage/types.ts';
import { deviceId } from '../platform/device.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { afterOtherDevices, syncBusy } from '../platform/bases/start-wait.ts';
import { adapterOpenFiles, OPEN_DIR, readOpenRecords } from '../platform/bases/service/opened.ts';
import type { VaultRows } from '../platform/bases/service/snapshot.ts';
import { Applier, syncCaughtUp, type RowSnapshotter } from '../platform/bases/service/applier.ts';
import { AGENTS_FILE, checkVault, vaultFiles } from '../platform/bases/service/state.ts';
import { UploadSchedule, Uploader } from '../platform/bases/service/uploader.ts';
import { vaultUploadSource } from '../platform/bases/service/vault-source.ts';
import { DeviceFeatureSession } from '../platform/bases/service/feature-session.ts';
import { DeviceGitHubReads } from '../platform/bases/service/github-reads.ts';
import { DeviceGitHubStatus } from '../platform/bases/service/github-status-device.ts';
import { createNativeDeviceImages, type NativeDeviceImages } from '../platform/bases/service/media-device.ts';
import { ROWS_FORMAT } from '../core/bases/row-format.ts';
import { DeviceMilestones } from '../platform/bases/service/milestone-device.ts';
import { KNOWN_CAPABILITIES } from '../core/link/features.ts';
import { MILESTONE_CAPABILITY } from '../core/link/milestone-wire.ts';
import { stableJson } from '../core/link/wire.ts';
import { registerGithubBaseSettings } from './github-base-settings.ts';
import { registerRevertCommand } from './agents-revert.ts';
import { agentsRows } from './agents-switch.ts';
import { STATUS_TICK_MS } from './service-watch.ts';
import type { AgentsService } from './service-settings.ts';

export interface AgentsUpload {
  uploader: Uploader;
  schedule: UploadSchedule;
  rows: VaultRows;
  applier: Applier;
  features: DeviceFeatureSession;
  githubReads: DeviceGitHubReads;
  ready: Promise<void>;
  stopImages(base: string): void;
}

export function registerAgentsUpload(
  plugin: Plugin,
  store: BasesStore,
  service: AgentsService,
): AgentsUpload {
  const { app } = plugin;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  plugin.register(() => lifetime.abort());
  let markReady!: () => void;
  const whenReady = new Promise<void>((resolve) => {
    markReady = resolve;
  });
  const device = deviceId(app);
  const files = adapterOpenFiles(app.vault.adapter);
  const bindings = vaultFiles(app);
  let activePair: string | null = null;
  service.watch.setBaseNameLookup((id) => store.baseName(id));
  const comments = () => (plugin as Plugin & { storage?: BubaStorage }).storage;
  const source = vaultUploadSource(app, store, comments, files, device);
  let nativeStatus: DeviceGitHubStatus | null = null;
  let nativeImages: NativeDeviceImages | null = null;
  let nativeMilestones: DeviceMilestones | null = null;
  const features = new DeviceFeatureSession(service.pairs, () => [
    'linear-source-v1',
    ...(nativeStatus ? ['github-v1' as const] : []),
    ...(nativeStatus ? ['github-history-witness-v1' as const] : []),
    ...(nativeStatus || nativeImages || nativeMilestones ? ['op-v2' as const] : []),
    ...(nativeImages ? ['images-v1' as const] : []),
    // Recognition alone cannot advertise this feature; its shared gate is opened only with the complete reader.
    ...(nativeMilestones ? KNOWN_CAPABILITIES.filter((cap: string) => cap === MILESTONE_CAPABILITY) : []),
  ]);
  const stopImages = (base: string) => {
    features.stopImages(base);
    nativeImages?.stop(base);
  };
  plugin.register(() => features.dispose());
  let resolutionPending = true;
  const uploader = new Uploader({
    source,
    features,
    client: {
      call: async (path, body, method, options) => {
        const state = service.pairs.get();
        if (!state?.on || activePair !== state.pair) return { ok: false, error: 'off' };
        return service.client.call(path, body, method, options);
      },
    },
    pairs: service.pairs,
    local: {
      load: (key) => app.loadLocalStorage(key) as unknown,
      save: (key, value) => app.saveLocalStorage(key, value),
    },
    // A round lets the interface draw between rows.
    yieldNow: () => new Promise((done) => window.setTimeout(done, 0)),
  });
  const schedule = new UploadSchedule({
    run: async () => {
      const state = service.pairs.get();
      if (!state?.on) return { kind: 'off' };
      const binding = await checkVault(bindings, state.space).catch(() => 'unreadable' as const);
      const live = service.pairs.get();
      if (!live?.on || live.pair !== state.pair) return { kind: 'off' };
      if (binding !== 'same') {
        activePair = null;
        service.watch.setVaultBinding(binding === 'other' ? binding : 'unreadable');
        return { kind: 'idle' };
      }
      activePair = state.pair;
      service.watch.setVaultBinding(null);
      const out = await uploader.round().catch((error: unknown) => {
        service.watch.round({ kind: 'fail', error: 'thrown', requests: 0, bytes: 0 });
        throw error;
      });
      if (activePair !== state.pair || service.pairs.get()?.pair !== state.pair) return { kind: 'idle' };
      service.watch.round(out);
      return out;
    },
    quiet: () => !syncBusy(app),
    visible: () => document.visibilityState !== 'hidden',
  });
  plugin.register(() => schedule.stop());

  // The records of the switch, read again when one changes; and whether the vault is paired at all.
  let opened: ReadonlyMap<string, boolean> = new Map();
  let newer: ReadonlySet<string> = new Set();
  let vaultPaired = false;
  // This vault is paired with a service (this device or another): the revert command and the switch are there.
  const paired = () => vaultPaired || service.pairs.get() !== null;
  registerRevertCommand(plugin, store, paired, comments);

  //                                                                                                 
  const isOpen = (baseId: string) =>
    store.base(baseId)?.agents === true && opened.get(baseId) === true && !newer.has(baseId);
  const githubReads = new DeviceGitHubReads(service.client, features, service.pairs, {
    current: () => ready && !syncBusy(app) && activePair !== null && activePair === service.pairs.get()?.pair,
    open: isOpen,
  });
  plugin.register(() => githubReads.dispose());
  const openSet = () =>
    new Set(
      store
        .bases()
        .filter((b) => isOpen(b.id))
        .map((b) => b.id),
    );
  const rows = source.vaultRows;
  const snapshot: RowSnapshotter = async (baseId, rowId, _sight, fresh) => {
    const snap = await rows.snapshot(baseId, rowId, openSet());
    if (!snap) return null;
    if (store.fields(baseId).some((field) => field.type === 'status'))
      snap.row.statusAnchor = nativeStatus?.currentAnchor(baseId, rowId) ?? null;
    return {
      row: snap.row,
      texts: fresh.text && snap.text ? [snap.text] : [],
      comments: snap.comments.filter((c) => fresh.comments.has(c.comment.id)),
    };
  };
  const applier = new Applier({
    app,
    store,
    comments,
    on: () => {
      const state = service.pairs.get();
      return !!state?.on && activePair === state.pair;
    },
    synced: syncCaughtUp(
      app,
      (ref) => plugin.registerEvent(ref),
      (stop) => plugin.register(stop),
    ),
    svc: () => service.pairs.get()?.svc ?? null,
    nativeStatus: () => nativeStatus,
    nativeImages: () => nativeImages,
    nativeMilestones: () => nativeMilestones,
    open: isOpen,
    sight: () => rows.sight(openSet()),
    sightGeneration: () => source.sightGeneration(),
    historyGeneration: () => source.historyGeneration(),
    snapshot,
  });
  plugin.register(() => applier.stop());
  uploader.setHooks({
    wantsOps: () => applier.wantsOps(),
    reportInput: () => applier.reportInput(),
    prepareReports: async (oids) => {
      await nativeImages?.prepareApplications(oids);
      await applier.prepareReports(oids);
    },
    reportCurrent: (oid) => applier.reportCurrent(oid),
    imageApplications: () => nativeImages?.pendingApplications() ?? [],
    // Applied: its confirmations go at once, not at the next tick.
    take: (answer, later, sent, delivery) =>
      applier.take(answer, later, sent, delivery).finally(() => {
        if (applier.follow() && applier.reportInput().acks.length) schedule.poke();
      }),
    sent: async (acked, applications) => {
      await nativeStatus?.acknowledge(acked);
      const binding = nativeImages?.binding();
      if (nativeImages && binding) {
        const ids = (applications ?? [])
          .filter(
            (application) =>
              acked.includes(application.oid) &&
              application.space === binding.space &&
              application.epoch === binding.epoch &&
              application.recipient === binding.recipient,
          )
          .map((application) => application.oid);
        if (ids.length) await nativeImages.acknowledge(binding, ids);
      }
      applier.sent(acked);
    },
    //                                                                                                               
    //                                                                                                         
    follow: () => applier.follow(),
  });
  const refresh = async () => {
    const read = await readOpenRecords(files);
    opened = read.opened;
    newer = read.newer;
    vaultPaired = await app.vault.adapter.exists(AGENTS_FILE);
    source.invalidateSight();
  };
  registerGithubBaseSettings(plugin, {
    store,
    device,
    whenReady,
    canObserve: () => !syncBusy(app),
    scope: () => {
      const current = features.current();
      return current
        ? { identity: stableJson(current.binding), space: current.binding.space, epoch: current.epoch }
        : null;
    },
    runtime: (base) => {
      const current = features.current();
      return {
        scope: current
          ? { identity: stableJson(current.binding), space: current.binding.space, epoch: current.epoch }
          : null,
        online: features.online(),
        enabled: !!service.pairs.get()?.on && activePair === service.pairs.get()?.pair,
        capabilities: current?.capabilities ?? [],
        configAck: features.acknowledgement(base),
        policyAck: features.configurationAcknowledgement(base),
        expectedConfigAck: features.revocationAcknowledgement(base),
      };
    },
    compatibleReaders: () => ROWS_FORMAT >= 3 && nativeStatus !== null,
    stopImages,
    beginImagesChoice: (base, policy) => features.beginImagesChoice(base, policy),
    finishImagesChoice: (base, token, policy) => {
      features.finishImagesChoice(base, token, policy);
    },
    now: () => new Date().toISOString(),
    onChange: (base, listener) => {
      const feature = features.subscribe(listener),
        schema = store.onChange((changed) => {
          if (changed === base) listener();
        });
      return () => {
        feature();
        schema();
      };
    },
    agentRows: (controller) =>
      agentsRows({
        files,
        device,
        opened: () => opened,
        newerRecord: (baseId) => newer.has(baseId),
        refresh,
        paired,
        serviceUrl: () => service.pairs.get()?.url ?? null,
        features: controller,
      }),
  });

  let ready = false;
  const begin = () => {
    if (signal.aborted || !ready) return;
    if (service.pairs.get()?.on) {
      schedule.start();
      void service.watch.ask();
    } else schedule.stop();
  };
  //                                                                                                 
  plugin.registerInterval(window.setInterval(() => void service.watch.tick(), STATUS_TICK_MS));
  plugin.register(service.pairs.onChange(() => begin()));

  // The applier writes verified text preimages before it writes rows. Those backup files are outside the row
  // projection, so creating them must not invalidate the very operation they protect.
  const inAgentBackup = (path: string) =>
    path === AGENT_BACKUP_DIR || path.startsWith(`${AGENT_BACKUP_DIR}/`);
  const touched = (path: string) => {
    if (path === AGENTS_FILE) {
      source.invalidateSight();
      activePair = null;
      schedule.poke();
      return;
    }
    if (path.startsWith(`${OPEN_DIR}/`)) {
      source.invalidateSight();
      void refresh().catch(() => undefined);
      schedule.poke();
      return;
    }
    const located = locateIn(store.root, path);
    if (!located) return;
    if (located.kind === 'log') {
      source.invalidateHistory();
      schedule.poke();
      return;
    }
    if (located.kind === 'json' || located.kind === 'schema') {
      source.invalidateSight();
      schedule.poke();
    }
  };
  plugin.registerEvent(app.vault.on('modify', (f) => touched(f.path)));
  plugin.registerEvent(
    app.vault.on('create', (f) => {
      if (inAgentBackup(f.path)) return;
      resolutionPending = true;
      source.invalidateSight();
      touched(f.path);
    }),
  );
  plugin.registerEvent(
    app.vault.on('rename', (f, oldPath) => {
      if (inAgentBackup(f.path) && inAgentBackup(oldPath)) return;
      resolutionPending = true;
      const old = locateIn(store.root, oldPath),
        current = locateIn(store.root, f.path);
      if (
        oldPath === store.root ||
        f.path === store.root ||
        store.root.startsWith(`${oldPath}/`) ||
        store.root.startsWith(`${f.path}/`) ||
        old?.kind === 'log' ||
        old?.kind === 'dir' ||
        current?.kind === 'log' ||
        current?.kind === 'dir'
      )
        source.invalidateHistory();
      source.invalidateSight();
      touched(f.path);
      schedule.poke();
    }),
  );
  plugin.registerEvent(
    app.metadataCache.on('resolved', () => {
      if (!resolutionPending) return;
      resolutionPending = false;
      source.invalidateSight();
      schedule.poke();
    }),
  );
  plugin.registerEvent(
    app.vault.on('delete', (f) => {
      if (inAgentBackup(f.path)) return;
      resolutionPending = true;
      const located = locateIn(store.root, f.path);
      if (
        f.path === store.root ||
        store.root.startsWith(`${f.path}/`) ||
        located?.kind === 'log' ||
        located?.kind === 'dir'
      )
        source.invalidateHistory();
      source.invalidateSight();
      schedule.poke();
      if (f.path === AGENTS_FILE) touched(f.path);
    }),
  );
  plugin.registerDomEvent(document, 'visibilitychange', () => {
    if (document.visibilityState !== 'hidden') schedule.poke();
  });

  app.workspace.onLayoutReady(() => {
    if (signal.aborted) return;
    void (async () => {
      await store.ready();
      if (signal.aborted) return;
      await refresh().catch((error: unknown) =>
        console.error('Buba: the records of «Open to agents» were not read', error),
      );
      if (signal.aborted) return;
      // A comment of a row is news for the service too.
      const storage = comments();
      if (storage)
        plugin.register(
          storage.onChange((paths) => {
            if (paths.some((p) => p.startsWith(`${BASES_DIR}/`))) schedule.poke();
          }),
        );
      // Not before the device has the other devices' changes: Sync's first pass over, or a quiet minute.
      await afterOtherDevices(app, signal);
      if (signal.aborted) return;
      if (ROWS_FORMAT >= 3 && store.history) {
        nativeStatus = new DeviceGitHubStatus({
          app,
          store,
          device,
          pairs: service.pairs,
          client: service.client,
          features,
          reads: githubReads,
          source,
          rows,
          open: isOpen,
        });
        plugin.register(() => nativeStatus?.dispose());
      }
      nativeImages = createNativeDeviceImages({
        app,
        store,
        device,
        pairs: service.pairs,
        client: service.client,
        features,
        source,
        rows,
        comments,
        open: isOpen,
        current: () =>
          ready && !syncBusy(app) && activePair !== null && activePair === service.pairs.get()?.pair,
      });
      plugin.register(() => nativeImages?.dispose());
      if (ROWS_FORMAT >= 4 && store.history && typeof store.writeAuthorizedMilestone === 'function') {
        let dispose = () => {};
        try {
          const controller = new DeviceMilestones({
            app,
            store,
            device,
            features,
            source,
            rows,
            open: isOpen,
            current: () =>
              ready && !syncBusy(app) && activePair !== null && activePair === service.pairs.get()?.pair,
          });
          dispose = () => {
            dispose = () => {};
            controller.dispose();
          };
          plugin.register(() => dispose());
          await controller.ready();
          if (signal.aborted) return;
          nativeMilestones = controller;
        } catch {
          dispose();
        }
      }
      if (signal.aborted) return;
      ready = true;
      markReady();
      begin();
    })().catch((error: unknown) =>
      console.error('Buba: sending to the agents’ service did not start', error),
    );
  });
  return {
    uploader,
    schedule,
    rows,
    applier,
    features,
    githubReads,
    ready: whenReady,
    stopImages,
  };
}
