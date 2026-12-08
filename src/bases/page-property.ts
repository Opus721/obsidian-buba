import type { PageLayout } from '../core/bases/page.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { propIcon, revealPropertyName } from '../platform/bases/ui/menus.ts';

/** Names, icons and pinned cell geometry are shared by a saved row and its creation page. */
export function renderPagePropertyLabel(parent: HTMLElement, db: Db, prop: string, cls: string): HTMLElement {
  const label = parent.createDiv({ cls, attr: { 'data-label-prop': prop } });
  propIcon(label.createSpan({ cls: 'buba-base-head-icon buba-base-page-prop-icon' }), db, prop);
  const name = db.displayName(prop);
  const text = label.createSpan({
    cls: 'buba-base-page-prop-name',
    text: name,
    attr: { 'aria-label': name },
  });
  revealPropertyName(label, text);
  return label;
}

export function createPinnedPropertyValue(
  item: HTMLElement,
  db: Db,
  prop: string,
  layout: PageLayout,
): HTMLElement {
  const chip = item.createDiv({ cls: 'buba-base-pin-chip' });
  const schema = db.schema(prop);
  if (schema.type === 'date') item.addClass('is-date');
  if (
    (layout.pinnedLayout === 'wrap' || !layout.labels) &&
    layout.propIcons &&
    !schema.people &&
    (schema.type !== 'checkbox' || !!schema.icon) &&
    !['status', 'priority', 'relation', 'tags', 'select', 'multi'].includes(schema.type)
  ) {
    propIcon(
      chip.createSpan({ cls: 'buba-base-head-icon buba-base-page-hicon', attr: { 'aria-hidden': 'true' } }),
      db,
      prop,
    );
  }
  return chip.createDiv({ cls: 'buba-base-page-hvalue', attr: { 'data-prop': prop } });
}
