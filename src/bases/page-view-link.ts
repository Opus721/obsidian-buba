import type { App, TFile } from 'obsidian';
import { herePath, hereYaml, isHerePath } from '../core/bases/embed-here.ts';
import { newId } from '../core/bases/ids.ts';
import { compactBaseLink } from '../core/bases/page-block.ts';
import { locate } from '../core/bases/paths.ts';
import { reachable } from '../core/bases/view-list.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { createBaseYaml, readBaseYaml } from '../platform/bases/yaml.ts';

/** Resolve a selected view without changing the source. Only ambiguous or unrepresentable
 * view names need a local view definition. Its single view can subsequently use the bare path. */
export async function pageViewLink(
  app: App,
  file: TFile,
  name: string | undefined,
  index: number,
  title: string,
  current: () => boolean,
) {
  const yaml = await readBaseYaml(app, file);
  const views: unknown[] = Array.isArray(yaml.views) ? yaml.views : [];
  const names = views.map((v) => {
    const label = (v as { name?: unknown } | null)?.name;
    return typeof label === 'string' && label ? label : t('untitled');
  });
  if (!current() || app.vault.getFileByPath(file.path) !== file || names[index] !== name)
    throw new Error(t('insertPlaceChanged'));
  const direct = compactBaseLink(file.path, title, name);
  if (direct && (!name || reachable(names, index))) return direct;
  const location = locate(file.path);
  const local = location?.kind === 'tab' && isHerePath(file.path);
  if (!location || !(location.kind === 'base' || local) || !name) throw new Error(t('insertPlaceChanged'));
  // A single local view already has an unambiguous address, even with punctuation in its title.
  if (local && index === 0) {
    const existing = compactBaseLink(file.path, title);
    if (existing) return existing;
  }
  const path = herePath(location.baseId, newId(Date.now()));
  const link = compactBaseLink(path, title);
  if (!link) throw new Error(t('insertPlaceChanged'));
  // A local view can carry its own "this page" filter. Preserve it verbatim.
  const settings = local
    ? { ...yaml, views: [views[index]] }
    : hereYaml(yaml, index, location.baseId, undefined);
  await createBaseYaml(app, path, settings);
  return link;
}
