import { t } from '../../../core/i18n/dict/bases.ts';
import { textButton } from '../../ui/text-button.ts';
import type { ViewCtx } from './ctx.ts';

/*                                                                                  */
export function searchEmptyState(ctx: ViewCtx, text: string, canCreate = !ctx.db.baseLocked()): HTMLElement {
  const el = createDiv({ cls: 'buba-base-empty-state mod-search' });
  el.createDiv({ cls: 'buba-base-empty-title', text: t('nothingFound') });
  const actions = el.createDiv({ cls: 'buba-base-empty-actions' });
  textButton(actions, t('clearSearch'), 'normal', { onClick: () => ctx.clearSearch() });
  if (canCreate) {
    textButton(actions, text ? t('createNamed', { name: text }) : t('newRow'), 'main', {
      onClick: () => {
        ctx.clearSearch();
        void ctx.newRow(text ? { title: text } : {}, { edit: !text });
      },
    });
  }
  return el;
}
