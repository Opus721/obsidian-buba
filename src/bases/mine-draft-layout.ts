import type { App, Scope } from 'obsidian';
import { placeProps, type PageLayout } from '../core/bases/page.ts';
import { t } from '../core/i18n/dict/bases.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { mineDraftPropertyOrder, renderMineDraftFieldRows } from './mine-draft-fields.ts';
import type { MineTaskDraft } from './mine-task-draft.ts';
import { pageFoldHead } from './row-page-layout.ts';

/** Folds belong to the draft while it is open. Changing the destination must never edit a database. */
export function drawDraftProperties(
  app: App,
  draft: MineTaskDraft,
  db: Db,
  layout: PageLayout,
  heading: HTMLElement,
  block: HTMLElement,
  folds: Map<string, boolean>,
  scope: Scope,
): () => void {
  const placed = placeProps(layout, mineDraftPropertyOrder(draft, db));
  const offs: Array<() => void> = [];
  if (placed.heading.length) {
    const row = layout.pinnedLayout === 'row';
    heading.toggleClass('is-row', row);
    heading.toggleClass('is-wrap', !row);
    heading.toggleClass('has-labels', row && layout.labels);
    if (row) heading.setAttr('data-ignore-swipe', 'true');
    else heading.removeAttribute('data-ignore-swipe');
    offs.push(renderMineDraftFieldRows(app, heading, draft, db, placed.heading, layout, scope));
  }
  const groups = placed.groups.filter(({ props }) => props.length);
  if (groups.length) {
    const count = groups.reduce((total, group) => total + group.props.length, 0);
    const section = disclosure(
      block,
      t('pageProperties'),
      '',
      layout.propsCollapsed,
      'buba-base-page-props',
      count,
    );
    for (const { group, props } of groups) {
      const box = section.createDiv({ cls: 'buba-base-page-group' });
      const list = group
        ? disclosure(
            box,
            group.name || t('pageNoGroup'),
            group.id,
            !!group.collapsed,
            'buba-base-page-proplist',
          )
        : box.createDiv({ cls: 'buba-base-page-proplist' });
      offs.push(renderMineDraftFieldRows(app, list, draft, db, props, undefined, scope));
    }
  }
  return () => {
    for (const off of offs) off();
  };

  function disclosure(
    parent: HTMLElement,
    name: string,
    id: string,
    fallback: boolean,
    cls: string,
    count?: number,
  ) {
    const collapsed = folds.get(id) ?? fallback;
    const { head, arrow } = pageFoldHead(parent, collapsed, name, count);
    if (id) head.setAttr('data-group', id);
    const body = parent.createDiv({ cls });
    body.hidden = collapsed;
    const flip = () => {
      body.hidden = !body.hidden;
      folds.set(id, body.hidden);
      arrow.toggleClass('is-collapsed', body.hidden);
      head.setAttr('aria-expanded', String(!body.hidden));
    };
    head.addEventListener('click', flip);
    head.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      flip();
    });
    return body;
  }
}
