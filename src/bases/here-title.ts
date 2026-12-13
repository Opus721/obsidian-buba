import type { App, TFile } from 'obsidian';
import { isHerePath } from '../core/bases/embed-here.ts';
import { basePaths, locate } from '../core/bases/paths.ts';
import { readBaseYaml } from '../platform/bases/yaml.ts';
import { t } from '../core/i18n/dict/bases.ts';

const labels = new WeakMap<TFile, { version: string; value: string; ready: Promise<void> | null }>();

/** Local view files have a storage id for a basename. Keep it out of page titles and menus. */
export function hereTitle(app: App, file: TFile, refresh: () => void) {
  if (!isHerePath(file.path)) return '';
  const at = locate(file.path);
  if (at?.kind !== 'tab') return '';
  const base = app.vault.getFileByPath(basePaths(at.baseId).json);
  const version = String(file.stat.mtime) + '/' + String(base?.stat.mtime);
  let state = labels.get(file);
  if (!state || state.version !== version) {
    const next: { version: string; value: string; ready: Promise<void> | null } = {
      version,
      value: t('insBaseView'),
      ready: null,
    };
    labels.set(file, next);
    next.ready = Promise.all([base ? app.vault.cachedRead(base) : '{}', readBaseYaml(app, file)])
      .then(([raw, yaml]) => {
        const name = (item: unknown) =>
          item && typeof item === 'object' && 'name' in item ? item.name : null;
        const title = name(JSON.parse(raw));
        const view = Array.isArray(yaml.views) ? name(yaml.views[0]) : null;
        next.value = [title, view].filter((v) => typeof v === 'string' && v).join(' — ') || next.value;
      })
      .catch(() => {})
      .finally(() => {
        next.ready = null;
      });
    state = next;
  }
  void state.ready?.then(refresh);
  return state.value;
}
