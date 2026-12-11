// Buba settings for modules live in `Plugin.settings` (obsidian.d.ts 1.13: "Assign loaded data here in
// onload"), set from `data.json` by src/main.ts. Modules read the value at the moment of use, so a change
// applies at once. `obsidian` is a type-only import: other test suites load this file via
// src/assets/viewer/open.ts and src/assets/tags/selection.ts.
import type { Plugin, SettingGroupItem } from 'obsidian';
import { t } from '../core/i18n/dict/settings.ts';
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  unreadSettings,
  withUnreadSettings,
  type BubaSettings,
  type UnreadSettings,
} from '../core/settings/settings.ts';

/** Plugin settings, or the defaults when there are none (mock, Obsidian has not loaded them yet). */
export function settingsOf(plugin: Plugin): Readonly<BubaSettings> {
  return (plugin.settings as BubaSettings | undefined) ?? DEFAULT_SETTINGS;
}

/**
 * Reads `data.json` into `plugin.settings`: on load and when it changed externally (Sync, manual edit:
 * `onExternalSettingsChange`). A missing, broken or unreadable file gives the defaults; the file is not
 * written.
 */
const unreadable = new WeakSet<Plugin>();

export async function loadSettings(plugin: Plugin, warn?: (message: string) => void): Promise<BubaSettings> {
  let raw: unknown;
  try {
    raw = await plugin.loadData();
    // Obsidian returns null for ENOENT and undefined for invalid JSON or an I/O failure.
    const persistedNull =
      raw === null &&
      plugin.manifest?.dir &&
      (await plugin.app.vault.adapter.exists(`${plugin.manifest.dir}/data.json`));
    if (
      persistedNull ||
      raw === undefined ||
      (raw !== null && (typeof raw !== 'object' || Array.isArray(raw)))
    )
      throw new Error('Invalid settings document');
  } catch (error) {
    if (!unreadable.has(plugin)) warn?.(t('settingsReadOnly'));
    unreadable.add(plugin);
    console.error('Buba: settings not read; preserving data.json', error);
    const previous = plugin.settings as BubaSettings | undefined;
    return (plugin.settings = previous ?? normalizeSettings(null));
  }
  unreadable.delete(plugin);
  const settings = normalizeSettings(raw);
  plugin.settings = settings;
  unread.set(plugin, unreadSettings(raw, settings));
  settingsChanged(plugin);
  return settings;
}

/** What `data.json` held that this build did not read, per plugin, from the last read (`unreadSettings`). */
const unread = new WeakMap<Plugin, UnreadSettings>();

/* 
                                                                                                                     
                                                                                                              
 */
export function settingsToSave(plugin: Plugin, data: unknown): unknown {
  if (unreadable.has(plugin)) throw new Error(t('settingsReadOnly'));
  const kept = unread.get(plugin);
  if (!kept || !data || typeof data !== 'object' || Array.isArray(data)) return data;
  return withUnreadSettings(data as Record<string, unknown>, kept);
}

type SettingsListener = (settings: Readonly<BubaSettings>) => void;
const listeners = new WeakMap<Plugin, Set<SettingsListener>>();

/**
 * Notifies about settings changes at once, for views that do not read them at the moment of use (file panel
 * dates): a write from the settings page or a fresh read of `data.json`. The returned function unsubscribes.
 */
export function onSettingsChange(plugin: Plugin, listener: SettingsListener): () => void {
  let set = listeners.get(plugin);
  if (!set) listeners.set(plugin, (set = new Set()));
  set.add(listener);
  return () => set.delete(listener);
}

/**
 * Settings changed: the Obsidian 1.13+ settings page writes them itself (`setControlValue`) and calls this
 * after.
 */
export function settingsChanged(plugin: Plugin): void {
  const settings = settingsOf(plugin);
  for (const listener of listeners.get(plugin) ?? []) listener(settings);
}

/** Updates and writes the whole `data.json`, keeping unknown keys from other builds. */
export async function saveSettings(plugin: Plugin, patch: Partial<BubaSettings>): Promise<void> {
  if (unreadable.has(plugin)) throw new Error(t('settingsReadOnly'));
  const settings = normalizeSettings({ ...settingsOf(plugin), ...patch });
  plugin.settings = settings;
  // An explicit avatar choice or Appearance reset supersedes an unread future value, even when it
  // picks the fallback already shown here. Unrelated saves leave the original value alone.
  if (patch.personMarkStyle !== undefined) {
    const kept = unread.get(plugin);
    if (kept) delete kept.personMarkStyle;
  }
  // The UI follows `plugin.settings` at once, like hotkeys and menus: a failed write does not roll back
  // memory.
  settingsChanged(plugin);
  await plugin.saveData(settings);
}

/**
 * Rows a module adds to a group of Settings → Buba (the bases' «People» page, D-4): the settings tab is the assets
 * module's, so another module hands it rows here instead of importing it. `redraw` draws the page again after the
 * module changed what its rows show.
 */
export type SettingItems = (redraw: () => void) => SettingGroupItem[];
const extraItems = new WeakMap<Plugin, Map<string, SettingItems[]>>();
/** Native subpage extensions keyed by that page's owning runtime (never by a displayed name). */
const nestedItems = new WeakMap<object, Set<() => SettingGroupItem[]>>();
export function registerNestedSettingItems(
  plugin: Plugin,
  owner: object,
  rows: () => SettingGroupItem[],
): () => void {
  let existing = nestedItems.get(owner);
  if (!existing) nestedItems.set(owner, (existing = new Set()));
  existing.add(rows);
  settingItemsChanged(plugin);
  return () => {
    existing.delete(rows);
    settingItemsChanged(plugin);
  };
}
export function nestedSettingItems(owner: object): SettingGroupItem[] {
  return [...(nestedItems.get(owner) ?? [])].flatMap((rows) => rows());
}

const itemsListeners = new WeakMap<Plugin, Set<() => void>>();

/**
 * Adds a module's rows after the rows given to `group` before (the bases' «People», then their «Agents' service»); the
 * settings tab, which stores its definitions once (`PluginSettingTab.update`), is told to read them again.
 */
export function registerSettingItems(plugin: Plugin, group: string, items: SettingItems): () => void {
  let map = extraItems.get(plugin);
  if (!map) extraItems.set(plugin, (map = new Map<string, SettingItems[]>()));
  map.set(group, [...(map.get(group) ?? []), items]);
  const changed = () => itemsListeners.get(plugin)?.forEach((listener) => listener());
  changed();
  return () => {
    const list = map.get(group) ?? [];
    if (!list.includes(items)) return;
    const rest = list.filter((one) => one !== items);
    if (rest.length) map.set(group, rest);
    else map.delete(group);
    changed();
  };
}

/** What a module's rows show changed (a person added on another device): the tab reads them again. */
export function settingItemsChanged(plugin: Plugin): void {
  itemsListeners.get(plugin)?.forEach((listener) => listener());
}

/** Calls `listener` when a module adds or removes rows; returns the unsubscribe. */
export function onSettingItemsChange(plugin: Plugin, listener: () => void): () => void {
  let set = itemsListeners.get(plugin);
  if (!set) itemsListeners.set(plugin, (set = new Set()));
  set.add(listener);
  return () => set.delete(listener);
}

/** The rows modules added to `group`, drawn now. */
export function settingItems(plugin: Plugin, group: string, redraw: () => void): SettingGroupItem[] {
  return (extraItems.get(plugin)?.get(group) ?? []).flatMap((items) => items(redraw));
}
