//                                                                                                                     
//                                                                                                                 
//                                                                                                                     
//                                                                                                   
//
//                                                                                                             
//                                                                                                                  
//                                                                                                                      
//                                                                                                                   
//               
import { Notice, Platform, type Plugin, type SettingGroupItem } from 'obsidian';
import { t } from '../core/i18n/dict/bases-agents.ts';
import { t as tw } from '../core/i18n/dict/bases-revert.ts';
import { formatDateTime } from '../core/inspector/date.ts';
import { readPairParams, type PairLink } from '../core/link/pair-link.ts';
import { deviceId } from '../platform/device.ts';
import { obsidianLanguage } from '../platform/locale.ts';
import {
  nestedSettingItems,
  registerSettingItems,
  settingItemsChanged,
  settingsOf,
} from '../platform/settings.ts';
import { confirm } from '../platform/bases/ui/confirm.ts';
import { LinkClient, obsidianNet, type Net } from '../platform/bases/service/client.ts';
import { deviceKeyStore, type KeyStore } from '../platform/bases/service/keys.ts';
import { pairDevice, unpairDevice, type PairResult } from '../platform/bases/service/pairing.ts';
import {
  AGENTS_FILE,
  BindingRecovery,
  PairStore,
  readAgentsFile,
  vaultFiles,
  type LocalStore,
  type PairState,
  type VaultFiles,
} from '../platform/bases/service/state.ts';
import { PairModal } from './pair-modal.ts';
import { ServiceWatch } from './service-watch.ts';
import { registerGithubConnectionSettings } from './github-settings.ts';

/** The action of the pairing link: `obsidian://buba-pair?…`. */
export const PAIR_ACTION = 'buba-pair';

/** What the plugin passes; tests give their own network, key store, files and local storage. */
export interface ServiceOptions {
  /** The bases module runs: off, a pairing link only says to turn it on. */
  enabled: boolean;
  net?: Net;
  keys?: KeyStore;
  files?: VaultFiles;
  local?: LocalStore;
  /** Shows the window of a link, whose «Connect» calls `connect`; the plugin's is `PairModal`. */
  openWindow?: (link: PairLink, connect: () => Promise<PairResult>) => void;
}

export interface AgentsService {
  pairs: PairStore;
  keys: KeyStore;
  client: LinkClient;
  /** The owner's warnings about the service: the exchange tells it how its rounds go. */
  watch: ServiceWatch;
}

/** The device's name in the service's list of devices. */
function deviceName(id: string): string {
  if (Platform.isPhone) return t('devicePhone', { id });
  if (Platform.isTablet) return t('deviceTablet', { id });
  return t('deviceComputer', { id });
}

/**
 * Registers the pairing link's handler and, with the bases on, the settings page. Returns the service's pieces, or
 * `null` when the bases module is off.
 */
export function registerAgentsService(plugin: Plugin, options: ServiceOptions): AgentsService | null {
  const { app } = plugin;
  if (!options.enabled) {
    plugin.registerObsidianProtocolHandler(PAIR_ACTION, () => new Notice(t('pairBasesOff'), 0));
    return null;
  }
  const net = options.net ?? obsidianNet;
  const keys = options.keys ?? deviceKeyStore(app);
  const files = options.files ?? vaultFiles(app);
  const local: LocalStore = options.local ?? {
    load: (key) => app.loadLocalStorage(key) as unknown,
    save: (key, value) => app.saveLocalStorage(key, value),
  };
  const pairs = new PairStore(local);
  const client = new LinkClient({ net, pairs, keys });
  plugin.register(() => client.dispose());
  const formatTime = (ms: number) => formatDateTime(ms, obsidianLanguage(), settingsOf(plugin));
  const watch = new ServiceWatch({ pairs, status: () => client.status(), format: formatTime });
  const service: AgentsService = { pairs, keys, client, watch };
  registerGithubConnectionSettings(plugin, service);

  plugin.registerObsidianProtocolHandler(PAIR_ACTION, async (params) => {
    const read = readPairParams(params);
    if (!read.ok) {
      new Notice(
        read.error === 'version'
          ? t('pairLinkVersion')
          : read.error === 'address'
            ? t('pairLinkAddress')
            : t('pairLinkDamaged'),
        0,
      );
      return;
    }
    if (pairs.get()) {
      new Notice(t('pairAlready'), 0);
      return;
    }
    const id = deviceId(app);
    const deps = { net, pairs, keys, files, device: { id, name: deviceName(id) } };
    if (options.openWindow) {
      options.openWindow(read.link, () => pairDevice(read.link, deps));
      return;
    }
    // Offer replacement only for a readable old binding, without making a request.
    let current: string | null;
    try {
      current = await files.read(AGENTS_FILE);
    } catch (error) {
      new Notice(
        error instanceof BindingRecovery
          ? t('pairBindingRecovery', { path: error.path })
          : t('pairUnreadable', { path: AGENTS_FILE }),
        0,
      );
      return;
    }
    if (current !== null) {
      const binding = readAgentsFile(current);
      if (!binding.ok) {
        new Notice(t('pairUnreadable', { path: AGENTS_FILE }), 0);
        return;
      }
      if (binding.space !== read.link.address.space) {
        const replace = current;
        new PairModal(
          app,
          read.link,
          () => pairDevice(read.link, { ...deps, replace }),
          binding.space,
        ).open();
        return;
      }
    }
    new PairModal(app, read.link, () => pairDevice(read.link, deps)).open();
  });

  const items = (): SettingGroupItem[] => {
    const state = pairs.get();
    return state ? [servicePage(plugin, state, pairs, keys, client, watch)] : [];
  };
  plugin.register(registerSettingItems(plugin, 'bases', items));
  // The page is drawn again only when what it is changes — paired or not, the pair, its switch — never for the time
  //                                                                                     
  let drawn = pageKey(pairs.get(), watch);
  const redraw = () => {
    const next = pageKey(pairs.get(), watch);
    if (next === drawn) return;
    drawn = next;
    settingItemsChanged(plugin);
  };
  plugin.register(pairs.onChange(redraw));
  plugin.register(watch.onChange(redraw));
  return service;
}

/** What the page shows apart from the times: a change of it draws the page again. */
function pageKey(state: PairState | null, watch: ServiceWatch): string {
  return state
    ? `${state.url}\n${state.pair}\n${state.device}\n${state.serviceKey}\n${state.on ? 'on' : 'off'}\n${watch.key()}`
    : '';
}

/** The page «Agents' service»: what the pair is, and the two things a person does with it. */
function servicePage(
  plugin: Plugin,
  state: PairState,
  pairs: PairStore,
  keys: KeyStore,
  client: LinkClient,
  watch: ServiceWatch,
): SettingGroupItem {
  const { app } = plugin;
  //                                                                                         
  const warnings = watch.warnings();
  const warning: SettingGroupItem[] = warnings.length
    ? [
        {
          name: tw('warnTitle'),
          desc: createFragment((f) => {
            const list = f.createEl('ul', { cls: 'buba-service-warnings' });
            for (const w of warnings) list.createEl('li', { cls: 'mod-warning', text: watch.describe(w) });
          }),
        },
      ]
    : [];
  const stateText = () =>
    !state.on
      ? t('serviceOff')
      : warnings.some((warning) => warning.kind === 'vault-binding')
        ? t('serviceBindingPaused')
        : watch.refused()
          ? t('serviceRefused')
          : t('serviceOn');
  const contactText = (at: number | undefined) =>
    at ? formatDateTime(at, obsidianLanguage(), settingsOf(plugin)) : t('serviceNever');
  return {
    type: 'page',
    name: t('settingService'),
    desc: t('settingServiceDesc'),
    displayValue: stateText,
    items: [
      ...warning,
      { name: t('serviceState'), render: (s) => void s.controlEl.createSpan({ text: stateText() }) },
      { name: t('pairService'), render: (s) => void s.controlEl.createSpan({ text: state.url }) },
      {
        name: t('serviceLastContact'),
        // Read when the page is drawn and set in place while it is shown: the page is not drawn again for it.
        render: (s) => {
          const span = s.controlEl.createSpan({ text: contactText(pairs.get()?.contactAt) });
          const off = pairs.onChange((now) => {
            if (!span.isConnected) return void off();
            span.setText(contactText(now?.contactAt));
          });
        },
      },
      {
        name: t('serviceSwitch'),
        desc: t('serviceSwitchDesc'),
        render: (s) => void s.addToggle((tg) => tg.setValue(state.on).onChange((on) => pairs.update({ on }))),
      },
      {
        name: t('serviceDisconnect'),
        desc: t('serviceDisconnectDesc'),
        render: (s) =>
          void s.addButton((b) =>
            b
              .setButtonText(t('serviceDisconnect'))
              .setDestructive()
              .setCta()
              .onClick(() =>
                confirm(
                  app,
                  t('serviceDisconnectTitle'),
                  [t('serviceDisconnectText')],
                  t('serviceDisconnect'),
                  () =>
                    void unpairDevice({ pairs, keys, client }).then(
                      ({ told }) =>
                        told
                          ? new Notice(t('serviceDisconnected'))
                          : new Notice(t('serviceOldUnreachable'), 0),
                      (error: unknown) => console.error('Buba: the device key was not dropped', error),
                    ),
                ),
              ),
          ),
      },
      ...nestedSettingItems(client),
    ],
  };
}
