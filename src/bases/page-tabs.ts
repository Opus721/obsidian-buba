//                                                                                                            
//                                                                                                             
//                                                                                                         
//                                                                                                            
//                                                                                  
import { MarkdownRenderer, type App, type Component, type TFile } from 'obsidian';
import { propName, TITLE_PROP } from '../core/bases/fields.ts';
import { tabBaseYaml, tabBinding, tabPath, type BaseTab } from '../core/bases/page.ts';
import { VIEW_TYPE } from '../core/bases/paths.ts';
import { t } from '../core/i18n/dict/bases.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { lockNotice } from '../platform/bases/ui/refused.ts';
import { keepBaseFile, readBaseOutline } from '../platform/bases/yaml.ts';

/** The name a tab shows: its own, else the other base's current name. */
export function tabName(store: BasesStore, tab: BaseTab): string {
  return tab.name ?? store.baseName(tab.base);
}

/** Draws the tab's view into `el` for the page of `row`; `owner` unloads it when the tab is left. */
export async function drawBaseTab(
  app: App,
  store: BasesStore,
  el: HTMLElement,
  row: TFile,
  thisBase: string,
  tab: BaseTab,
  owner: Component,
): Promise<void> {
  if (!store.base(tab.base)) {
    el.createDiv({ cls: 'buba-base-empty-state', text: t('pageTabFailed', { error: tab.base }) });
    return;
  }
  const binding = tabBinding(thisBase, tab, (id) => store.fields(id));
  if (binding !== 'valid') {
    el.createDiv({ cls: 'buba-base-empty-state', text: t('pageTabRepairHint') });
    return;
  }
  let live = true;
  owner.register(() => {
    live = false;
  });
  const outline = await readBaseOutline(app, store.baseFile(tab.base));
  if (!live) return;
  const order = outline.order.map((p) =>
    p === TITLE_PROP ? 'title' : p.startsWith('note.') ? propName(p) : p,
  );
  const path = tabPath(thisBase, tab.id);
  // The tab's file lies in this base's folder: a base of a newer Buba shows it as that Buba wrote it, and makes
  //                 
  const refusal = store.refusal(thisBase, 'view-write') ?? store.refusal(tab.base, 'view-write');
  if (refusal) {
    if (!app.vault.getFileByPath(path)) {
      el.createDiv({ cls: 'buba-base-empty-state', text: lockNotice(refusal) });
      return;
    }
  } else
    await keepBaseFile(
      app,
      path,
      () => tabBaseYaml(tab, VIEW_TYPE, store.baseName(tab.base), order),
      (yaml) => yaml,
    );
  // A rapid switch can unload this tab while its own .base file is being read or initialized.
  if (!live) return;
  await MarkdownRenderer.render(app, `![[${path}]]`, el, row.path, owner);
}
